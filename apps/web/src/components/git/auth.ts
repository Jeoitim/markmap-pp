import { GitProviderError } from './errors'
import { defaultCredentialStore, loadTokenBundle, saveTokenBundle } from './storage'
import type {
  AuthTokenBundle,
  CredentialStore,
  DeviceCodeResponse,
  DeviceFlowPollResult,
  OAuthAuthorizeResult,
  RemoteGitProviderId,
  RemoteRepositoryConfig,
} from './types'

const PENDING_OAUTH_KEY = 'markmap-plus-plus:oauth-pending'
const EXPIRY_SAFETY_WINDOW_MS = 2 * 60 * 1000
const DEFAULT_OAUTH_TTL_MS = 10 * 60 * 1000

export interface PendingOAuthSession {
  provider: RemoteGitProviderId
  state: string
  codeVerifier: string
  redirectUri: string
  returnUrl: string
  createdAt: number
  /** Distinguishes standard browser redirect from Electron desktop custom-protocol relay. */
  flow?: 'web' | 'desktop'
  /** Preserves UI intent (e.g. 'wizard' or 'reauth') when returning from OAuth redirect. */
  intent?: 'connect' | 'reauth' | 'switch-auth'
  /** Optional repo target when re-authenticating or switching auth mode. */
  targetRepo?: {
    owner: string
    repo: string
    branch: string
  }
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i])
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function generateRandomUrlSafeString(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength)
  crypto.getRandomValues(bytes)
  return base64UrlEncode(bytes)
}

export async function generatePkcePair(): Promise<{ codeVerifier: string; codeChallenge: string }> {
  const codeVerifier = generateRandomUrlSafeString(32)
  const data = new TextEncoder().encode(codeVerifier)
  const digest = await crypto.subtle.digest('SHA-256', data)
  const codeChallenge = base64UrlEncode(new Uint8Array(digest))
  return { codeVerifier, codeChallenge }
}

export const DESKTOP_OAUTH_CALLBACK_PATH = '/oauth/desktop/callback'

/**
 * Validates that a callback/return URL is strictly same-origin to prevent open redirects.
 */
export function isSafeSameOriginUrl(url: string, currentOrigin: string): boolean {
  try {
    const parsed = new URL(url, currentOrigin)
    return parsed.origin === currentOrigin && (parsed.protocol === 'https:' || parsed.protocol === 'http:')
  } catch {
    return false
  }
}

/**
 * Validates that a desktop OAuth redirect_uri matches the configured Auth Worker's
 * fixed HTTPS desktop relay route (`/oauth/desktop/callback`) with no extra query/hash.
 */
export function isSafeDesktopRedirectUri(redirectUri: string, authWorkerUrl: string): boolean {
  if (!redirectUri || !authWorkerUrl) return false
  try {
    const worker = new URL(authWorkerUrl)
    const parsed = new URL(redirectUri)
    const allowedScheme =
      parsed.protocol === 'https:' ||
      (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))
    return (
      allowedScheme &&
      parsed.origin === worker.origin &&
      parsed.pathname === DESKTOP_OAUTH_CALLBACK_PATH &&
      !parsed.search &&
      !parsed.hash
    )
  } catch {
    return false
  }
}

export function savePendingOAuthSession(session: PendingOAuthSession): void {
  sessionStorage.setItem(PENDING_OAUTH_KEY, JSON.stringify(session))
}

export function loadPendingOAuthSession(): PendingOAuthSession | null {
  try {
    const raw = sessionStorage.getItem(PENDING_OAUTH_KEY)
    if (!raw) return null
    const session = JSON.parse(raw) as PendingOAuthSession
    if (!session?.state || !session.codeVerifier || !session.provider) return null
    if (Date.now() - session.createdAt > DEFAULT_OAUTH_TTL_MS) {
      sessionStorage.removeItem(PENDING_OAUTH_KEY)
      return null
    }
    return session
  } catch {
    return null
  }
}

export function clearPendingOAuthSession(): void {
  try {
    sessionStorage.removeItem(PENDING_OAUTH_KEY)
  } catch {
    /* ignore */
  }
}

export function buildOAuthAuthorizeRequest(params: {
  authorizeEndpoint: string
  clientId: string
  redirectUri: string
  scope?: string
  state: string
  codeChallenge?: string
  codeChallengeMethod?: 'S256'
  codeVerifier: string
}): OAuthAuthorizeResult {
  const url = new URL(params.authorizeEndpoint)
  url.searchParams.set('client_id', params.clientId)
  url.searchParams.set('redirect_uri', params.redirectUri)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('state', params.state)
  if (params.scope) url.searchParams.set('scope', params.scope)
  if (params.codeChallenge) {
    url.searchParams.set('code_challenge', params.codeChallenge)
    url.searchParams.set('code_challenge_method', params.codeChallengeMethod || 'S256')
  }
  return {
    url: url.toString(),
    state: params.state,
    codeVerifier: params.codeVerifier,
    redirectUri: params.redirectUri,
  }
}

export interface ParsedOAuthCallback {
  code?: string
  state?: string
  provider?: RemoteGitProviderId
  error?: string
  errorDescription?: string
  installationId?: string
  setupAction?: string
}

export function parseOAuthCallbackParams(search: string): ParsedOAuthCallback {
  const params = new URLSearchParams(search)
  const providerRaw = params.get('provider')
  const provider: RemoteGitProviderId | undefined =
    providerRaw === 'github' || providerRaw === 'gitee' || providerRaw === 'atomgit'
      ? providerRaw
      : undefined
  return {
    code: params.get('code') || undefined,
    state: params.get('state') || undefined,
    provider,
    error: params.get('error') || undefined,
    errorDescription: params.get('error_description') || undefined,
    installationId: params.get('installation_id') || undefined,
    setupAction: params.get('setup_action') || undefined,
  }
}

export function validateOAuthCallback(
  callback: ParsedOAuthCallback,
  pending: PendingOAuthSession | null,
  currentOrigin: string,
  options?: { authWorkerUrl?: string },
): { ok: true; session: PendingOAuthSession; code: string } | { ok: false; error: string } {
  if (callback.error) {
    return { ok: false, error: callback.errorDescription || callback.error }
  }
  if (!pending) {
    return { ok: false, error: '授权会话已过期或不存在，请重新发起连接' }
  }
  if (!callback.code) {
    return { ok: false, error: '授权回调缺少授权码' }
  }
  if (!callback.state || callback.state !== pending.state) {
    return { ok: false, error: '授权状态校验失败（可能存在 CSRF 或重放风险），请重试' }
  }
  if (callback.provider && callback.provider !== pending.provider) {
    return { ok: false, error: '授权回调平台与发起会话不匹配，已阻止连接' }
  }
  if (pending.flow === 'desktop') {
    if (!isSafeDesktopRedirectUri(pending.redirectUri, options?.authWorkerUrl || '')) {
      return { ok: false, error: '桌面端回调中转地址校验失败，已阻止不安全的重定向' }
    }
    return { ok: true, session: pending, code: callback.code }
  }
  if (!isSafeSameOriginUrl(pending.redirectUri, currentOrigin) || !isSafeSameOriginUrl(pending.returnUrl, currentOrigin)) {
    return { ok: false, error: '回调地址校验失败，已阻止不安全的重定向' }
  }
  return { ok: true, session: pending, code: callback.code }
}

/**
 * Normalizes token responses across GitHub, Gitee, and AtomGit into a single bundle,
 * respecting server-returned `expires_in` and `refresh_token_expires_in` (never hardcoded).
 */
export function normalizeTokenResponse(
  payload: Record<string, unknown>,
  authMethod: AuthTokenBundle['authMethod'],
  previous?: Partial<AuthTokenBundle>,
  now = Date.now(),
): AuthTokenBundle {
  const accessToken = typeof payload.access_token === 'string' ? payload.access_token : ''
  if (!accessToken) {
    throw new Error('授权响应中缺少 access_token')
  }
  const expiresInRaw = Number(payload.expires_in)
  const expiresAt =
    Number.isFinite(expiresInRaw) && expiresInRaw > 0
      ? now + expiresInRaw * 1000
      : undefined
  const refreshExpiresInRaw = Number(payload.refresh_token_expires_in)
  const refreshTokenExpiresAt =
    Number.isFinite(refreshExpiresInRaw) && refreshExpiresInRaw > 0
      ? now + refreshExpiresInRaw * 1000
      : previous?.refreshTokenExpiresAt
  const refreshToken =
    typeof payload.refresh_token === 'string' && payload.refresh_token
      ? payload.refresh_token
      : previous?.refreshToken
  const scope =
    typeof payload.scope === 'string' ? payload.scope : previous?.scope
  const tokenType =
    typeof payload.token_type === 'string' ? payload.token_type : previous?.tokenType || 'bearer'

  return {
    accessToken,
    tokenType,
    refreshToken,
    expiresAt,
    refreshTokenExpiresAt,
    scope,
    authMethod,
    account: previous?.account,
    createdAt: now,
    clientId: previous?.clientId,
    installationId: previous?.installationId,
  }
}

export function isTokenExpiringSoon(
  bundle: Pick<AuthTokenBundle, 'expiresAt' | 'authMethod'>,
  now = Date.now(),
  safetyWindowMs = EXPIRY_SAFETY_WINDOW_MS,
): boolean {
  // PATs never have artificially imposed expiry.
  if (bundle.authMethod === 'pat' || bundle.expiresAt === undefined) return false
  return bundle.expiresAt - now <= safetyWindowMs
}

export function isRefreshTokenExpired(
  bundle: Pick<AuthTokenBundle, 'refreshToken' | 'refreshTokenExpiresAt'>,
  now = Date.now(),
): boolean {
  if (!bundle.refreshToken) return true
  if (bundle.refreshTokenExpiresAt === undefined) return false
  return bundle.refreshTokenExpiresAt <= now
}

/**
 * In-flight promise deduplication map + Web Locks API cross-tab synchronization
 * so concurrent requests or multiple browser tabs NEVER trigger duplicate
 * single-use refresh token rotation.
 */
const inFlightRefreshes = new Map<string, Promise<AuthTokenBundle>>()

async function withCrossTabLock<T>(lockName: string, task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return navigator.locks.request(lockName, task)
  }
  return task()
}

export type TokenRefreshExecutor = (
  current: AuthTokenBundle,
  signal?: AbortSignal,
) => Promise<AuthTokenBundle>

export interface LazyRefreshOptions {
  credentialKey: string
  provider: RemoteGitProviderId
  store?: CredentialStore
  executeRefresh: TokenRefreshExecutor
  onRotated?: (bundle: AuthTokenBundle) => void | Promise<void>
  forceRefresh?: boolean
  signal?: AbortSignal
  now?: () => number
}

/**
 * Implements Lazy Refresh with atomic Refresh Token Rotation:
 * - No background polling timers.
 * - Only refreshes when an actual remote call needs a token and it is near/past expiry.
 * - Re-reads credential store inside cross-tab lock so another tab's rotation is reused.
 * - Deduplicates concurrent refreshes inside the same tab.
 */
export async function ensureFreshAccessToken(
  fallbackToken: string,
  options: LazyRefreshOptions,
): Promise<{ token: string; bundle: AuthTokenBundle | null; refreshed: boolean }> {
  const store = options.store || defaultCredentialStore
  const now = options.now || Date.now
  const stored = await loadTokenBundle(options.credentialKey, store)
  if (!stored) {
    return { token: fallbackToken, bundle: null, refreshed: false }
  }
  if (stored.authMethod === 'pat') {
    return { token: stored.accessToken, bundle: stored, refreshed: false }
  }
  if (!options.forceRefresh && !isTokenExpiringSoon(stored, now())) {
    return { token: stored.accessToken, bundle: stored, refreshed: false }
  }

  const lockKey = `markmap-git-refresh:${options.credentialKey}`
  let pending = inFlightRefreshes.get(lockKey)
  if (!pending) {
    pending = withCrossTabLock(lockKey, async () => {
      // Re-check after acquiring cross-tab lock in case another tab just rotated the token.
      const latest = await loadTokenBundle(options.credentialKey, store)
      if (!latest) {
        throw new GitProviderError('授权凭据已丢失，请重新连接（本地草稿已保留）', {
          code: 'unauthorized',
          provider: options.provider,
          requiresReauth: true,
        })
      }
      if (!options.forceRefresh && !isTokenExpiringSoon(latest, now())) {
        return latest
      }
      if (!latest.refreshToken || isRefreshTokenExpired(latest, now())) {
        throw new GitProviderError('登录授权已过期，请重新授权连接（本地草稿与暂存修改已保留）', {
          code: 'refresh_expired',
          provider: options.provider,
          requiresReauth: true,
        })
      }
      const rotated = await options.executeRefresh(latest, options.signal)
      await saveTokenBundle(options.credentialKey, rotated, store)
      await options.onRotated?.(rotated)
      return rotated
    }).finally(() => {
      inFlightRefreshes.delete(lockKey)
    })
    inFlightRefreshes.set(lockKey, pending)
  }

  const rotated = await pending
  return { token: rotated.accessToken, bundle: rotated, refreshed: true }
}

/**
 * Evaluates a GitHub-style Device Flow token polling response payload according
 * to RFC 8628 / GitHub Device Flow rules.
 */
export function interpretDevicePollPayload(
  payload: Record<string, unknown>,
  currentIntervalSeconds: number,
  clientId?: string,
  now = Date.now(),
): DeviceFlowPollResult {
  if (typeof payload.access_token === 'string' && payload.access_token) {
    return {
      status: 'authorized',
      tokens: normalizeTokenResponse(payload, 'device_flow', { clientId }, now),
    }
  }
  const error = typeof payload.error === 'string' ? payload.error : ''
  if (error === 'authorization_pending') {
    return { status: 'pending', interval: currentIntervalSeconds }
  }
  if (error === 'slow_down') {
    const serverInterval = Number(payload.interval)
    const nextInterval =
      Number.isFinite(serverInterval) && serverInterval > currentIntervalSeconds
        ? serverInterval
        : currentIntervalSeconds + 5
    return { status: 'slow_down', interval: nextInterval }
  }
  if (error === 'expired_token') {
    return { status: 'expired' }
  }
  if (error === 'access_denied') {
    return { status: 'denied' }
  }
  const message =
    typeof payload.error_description === 'string'
      ? payload.error_description
      : error || '设备授权轮询失败'
  throw new GitProviderError(message, {
    code: 'unauthorized',
    provider: 'github',
    requiresReauth: true,
  })
}

export interface DeviceFlowRunnerOptions {
  device: DeviceCodeResponse
  poll: (deviceCode: string, intervalSeconds: number, signal?: AbortSignal) => Promise<DeviceFlowPollResult>
  onTick?: (remainingSeconds: number, intervalSeconds: number) => void
  onSlowDown?: (intervalSeconds: number) => void
  signal?: AbortSignal
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  now?: () => number
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Runs the RFC 8628 / GitHub Device Authorization polling loop cleanly with strict
 * adherence to `interval`, `slow_down`, `authorization_pending`, `expired_token`,
 * `access_denied`, and cancellation via AbortSignal.
 */
export async function runDeviceFlowPolling(options: DeviceFlowRunnerOptions): Promise<AuthTokenBundle> {
  const sleep = options.sleep || defaultSleep
  const now = options.now || Date.now
  const deadline = now() + options.device.expiresIn * 1000
  let intervalSeconds = Math.max(1, options.device.interval || 5)

  while (true) {
    if (options.signal?.aborted) {
      throw new GitProviderError('已取消设备授权', { code: 'aborted', provider: 'github' })
    }
    const remainingMs = deadline - now()
    if (remainingMs <= 0) {
      throw new GitProviderError('设备授权码已过期，请重新发起授权', { code: 'refresh_expired', provider: 'github' })
    }
    options.onTick?.(Math.ceil(remainingMs / 1000), intervalSeconds)

    await sleep(Math.min(intervalSeconds * 1000, remainingMs), options.signal)
    if (options.signal?.aborted) {
      throw new GitProviderError('已取消设备授权', { code: 'aborted', provider: 'github' })
    }
    if (now() >= deadline) {
      throw new GitProviderError('设备授权码已过期，请重新发起授权', { code: 'refresh_expired', provider: 'github' })
    }

    const result = await options.poll(options.device.deviceCode, intervalSeconds, options.signal)
    if (result.status === 'authorized') return result.tokens
    if (result.status === 'expired') {
      throw new GitProviderError('设备授权码已过期，请重新发起授权', { code: 'refresh_expired', provider: 'github' })
    }
    if (result.status === 'denied') {
      throw new GitProviderError('你已在浏览器中拒绝授权', { code: 'forbidden', provider: 'github' })
    }
    if (result.status === 'slow_down') {
      intervalSeconds = Math.max(intervalSeconds + 1, result.interval)
      options.onSlowDown?.(intervalSeconds)
    }
  }
}

export function resolveConfigCredentialKey(config: RemoteRepositoryConfig): string | null {
  return config.credentialKey || null
}
