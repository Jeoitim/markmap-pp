import {
  buildOAuthAuthorizeRequest,
  DESKTOP_OAUTH_CALLBACK_PATH,
  ensureFreshAccessToken,
  generatePkcePair,
  generateRandomUrlSafeString,
  interpretDevicePollPayload,
  normalizeTokenResponse,
  savePendingOAuthSession,
  type PendingOAuthSession,
} from './auth'
import { githubAppInstallUrl, loadPublicOAuthConfig, type PublicGitOAuthConfig } from './config'
import { GitProviderError } from './errors'
import { defaultCredentialStore, makeCredentialKey, saveTokenBundle } from './storage'
import type {
  AuthProvider,
  AuthTokenBundle,
  CredentialStore,
  DeviceCodeResponse,
  DeviceFlowPollResult,
  OAuthAuthorizeResult,
  RemoteGitProviderId,
  RemoteRepositoryConfig,
} from './types'

async function postJson<T>(url: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  })
  const payload = (await response.json().catch(() => ({}))) as T & {
    error?: string
    error_description?: string
    error_message?: string
    message?: string
  }
  if (!response.ok) {
    const message = payload?.error_description || payload?.error_message || payload?.message || payload?.error || `HTTP ${response.status}`
    throw new GitProviderError(message, {
      code: response.status === 401 ? 'unauthorized' : response.status === 429 ? 'rate_limited' : 'network',
      provider: 'github',
      status: response.status,
      requiresReauth: response.status === 401,
    })
  }
  return payload
}

function getWorkerBaseUrl(publicConfig: PublicGitOAuthConfig): string {
  const url = publicConfig.authWorkerUrl.replace(/\/+$/, '')
  if (!url) {
    throw new GitProviderError('当前部署未配置 OAuth 授权服务，请使用手动访问令牌（PAT）连接或配置授权 Worker。', {
      code: 'unsupported',
      provider: 'github',
    })
  }
  return url
}

export interface CreateAuthProviderOptions {
  store?: CredentialStore
  getPublicConfig?: () => PublicGitOAuthConfig
  onTokenRotated?: (config: RemoteRepositoryConfig, bundle: AuthTokenBundle) => void | Promise<void>
}

export function getDesktopOAuthRedirectUri(publicConfig = loadPublicOAuthConfig()): string {
  const workerUrl = getWorkerBaseUrl(publicConfig)
  return `${workerUrl}${DESKTOP_OAUTH_CALLBACK_PATH}`
}

export function createOAuthAuthorizeUrl(
  provider: RemoteGitProviderId,
  options: {
    flow?: 'web' | 'desktop'
    redirectUri?: string
    returnUrl?: string
    intent?: PendingOAuthSession['intent']
    targetRepo?: PendingOAuthSession['targetRepo']
    publicConfig?: PublicGitOAuthConfig
  } = {},
): Promise<OAuthAuthorizeResult> {
  const config = options.publicConfig || loadPublicOAuthConfig()
  const clientId = config[provider].clientId
  if (!clientId) {
    throw new GitProviderError(`当前部署未配置 ${provider} 的公开 Client ID，请使用手动访问令牌连接。`, {
      code: 'unsupported',
      provider,
    })
  }
  const flow = options.flow || 'web'
  const redirectUri =
    options.redirectUri ||
    (flow === 'desktop'
      ? getDesktopOAuthRedirectUri(config)
      : typeof window !== 'undefined'
        ? `${window.location.origin}${window.location.pathname}`
        : '')
  const returnUrl = options.returnUrl || (typeof window !== 'undefined' ? window.location.href : redirectUri)

  return generatePkcePair().then(({ codeVerifier, codeChallenge }) => {
    const state = generateRandomUrlSafeString(24)
    const authorizeEndpoint =
      provider === 'github'
        ? 'https://github.com/login/oauth/authorize'
        : provider === 'gitee'
          ? 'https://gitee.com/oauth/authorize'
          : 'https://atomgit.com/oauth/authorize'
    // GitHub Apps derive permissions from App settings (Metadata:Read, Contents:R/W)
    // and do not require OAuth scope query parameters.
    const scope =
      provider === 'gitee'
        ? 'user_info projects'
        : provider === 'atomgit'
          ? 'user_info projects'
          : undefined

    const result = buildOAuthAuthorizeRequest({
      authorizeEndpoint,
      clientId,
      redirectUri,
      scope,
      state,
      codeChallenge,
      codeChallengeMethod: 'S256',
      codeVerifier,
    })

    savePendingOAuthSession({
      provider,
      state,
      codeVerifier,
      redirectUri,
      returnUrl,
      createdAt: Date.now(),
      flow,
      intent: options.intent || 'connect',
      targetRepo: options.targetRepo,
    })
    return result
  })
}

export async function exchangeOAuthCode(
  provider: RemoteGitProviderId,
  params: { code: string; codeVerifier: string; redirectUri: string; installationId?: string },
  options: { publicConfig?: PublicGitOAuthConfig; signal?: AbortSignal } = {},
): Promise<AuthTokenBundle> {
  const config = options.publicConfig || loadPublicOAuthConfig()
  const workerUrl = getWorkerBaseUrl(config)
  const payload = await postJson<Record<string, unknown>>(
    `${workerUrl}/oauth/${provider}/token`,
    {
      grant_type: 'authorization_code',
      code: params.code,
      code_verifier: params.codeVerifier,
      redirect_uri: params.redirectUri,
      client_id: config[provider].clientId,
    },
    options.signal,
  )
  return normalizeTokenResponse(payload, 'oauth_pkce', {
    clientId: config[provider].clientId,
    installationId: params.installationId,
  })
}

export async function startGitHubDeviceFlow(
  options: { publicConfig?: PublicGitOAuthConfig; signal?: AbortSignal } = {},
): Promise<DeviceCodeResponse> {
  const config = options.publicConfig || loadPublicOAuthConfig()
  const clientId = config.github.clientId
  if (!clientId) {
    throw new GitProviderError('当前部署未配置 GitHub App Client ID，请使用手动访问令牌连接。', {
      code: 'unsupported',
      provider: 'github',
    })
  }

  // Electron desktop calls GitHub Device Flow directly from the main process (no CORS, no Worker needed).
  const desktopAuth = typeof window !== 'undefined' ? window.markmapDesktop?.gitAuth : undefined
  if (desktopAuth) {
    return desktopAuth.startGitHubDeviceFlow(clientId)
  }

  // Web browser proxies only the CORS-blocked device code endpoint through the stateless Worker.
  const workerUrl = getWorkerBaseUrl(config)
  const payload = await postJson<{
    device_code: string
    user_code: string
    verification_uri: string
    verification_uri_complete?: string
    expires_in: number
    interval?: number
  }>(`${workerUrl}/oauth/github/device/code`, { client_id: clientId }, options.signal)

  return {
    deviceCode: payload.device_code,
    userCode: payload.user_code,
    verificationUri: payload.verification_uri,
    verificationUriComplete: payload.verification_uri_complete,
    expiresIn: Number(payload.expires_in) || 900,
    interval: Number(payload.interval) || 5,
  }
}

export async function pollGitHubDeviceFlow(
  deviceCode: string,
  currentIntervalSeconds: number,
  options: { publicConfig?: PublicGitOAuthConfig; signal?: AbortSignal } = {},
): Promise<DeviceFlowPollResult> {
  const config = options.publicConfig || loadPublicOAuthConfig()
  const clientId = config.github.clientId

  const desktopAuth = typeof window !== 'undefined' ? window.markmapDesktop?.gitAuth : undefined
  if (desktopAuth) {
    const payload = await desktopAuth.pollGitHubDeviceToken(clientId, deviceCode)
    return interpretDevicePollPayload(payload, currentIntervalSeconds, clientId)
  }

  const workerUrl = getWorkerBaseUrl(config)
  const payload = await postJson<Record<string, unknown>>(
    `${workerUrl}/oauth/github/device/token`,
    {
      client_id: clientId,
      device_code: deviceCode,
    },
    options.signal,
  )
  return interpretDevicePollPayload(payload, currentIntervalSeconds, clientId)
}

export async function refreshProviderToken(
  provider: RemoteGitProviderId,
  current: AuthTokenBundle,
  options: { publicConfig?: PublicGitOAuthConfig; signal?: AbortSignal } = {},
): Promise<AuthTokenBundle> {
  if (!current.refreshToken) {
    throw new GitProviderError('缺少刷新令牌，请重新授权连接（本地草稿已保留）', {
      code: 'refresh_expired',
      provider,
      requiresReauth: true,
    })
  }
  const config = options.publicConfig || loadPublicOAuthConfig()
  const clientId = current.clientId || config[provider].clientId

  // Device Flow refresh tokens do NOT require client_secret on GitHub!
  // On Electron desktop, we refresh directly from the main process with zero backend dependency.
  const desktopAuth = typeof window !== 'undefined' ? window.markmapDesktop?.gitAuth : undefined
  if (provider === 'github' && current.authMethod === 'device_flow' && desktopAuth && clientId) {
    const payload = await desktopAuth.refreshGitHubDeviceToken(clientId, current.refreshToken)
    if (typeof payload.error === 'string' && payload.error) {
      throw new GitProviderError(
        typeof payload.error_description === 'string' ? payload.error_description : 'GitHub 授权已失效，请重新连接',
        { code: 'refresh_expired', provider: 'github', requiresReauth: true },
      )
    }
    return normalizeTokenResponse(payload, 'device_flow', current)
  }

  const workerUrl = getWorkerBaseUrl(config)
  const endpoint =
    provider === 'github' && current.authMethod === 'device_flow'
      ? `${workerUrl}/oauth/github/device/refresh`
      : `${workerUrl}/oauth/${provider}/refresh`

  const payload = await postJson<Record<string, unknown>>(
    endpoint,
    {
      grant_type: 'refresh_token',
      refresh_token: current.refreshToken,
      client_id: clientId,
    },
    options.signal,
  )
  if (typeof payload.error === 'string' && payload.error) {
    throw new GitProviderError(
      typeof payload.error_description === 'string' ? payload.error_description : '登录授权已过期，请重新连接（本地草稿已保留）',
      { code: 'refresh_expired', provider, requiresReauth: true },
    )
  }
  return normalizeTokenResponse(payload, current.authMethod, current)
}

export function createRemoteAuthProvider(
  providerId: RemoteGitProviderId,
  options: CreateAuthProviderOptions = {},
): AuthProvider {
  const store = options.store || defaultCredentialStore
  const getPublicConfig = options.getPublicConfig || loadPublicOAuthConfig

  return {
    providerId,
    async getValidToken(config, callOptions) {
      if (config.authMethod === 'pat') return config.token
      const credentialKey = config.credentialKey || makeCredentialKey(providerId, config.accountId || `${config.owner}-${config.repo}`)
      const result = await ensureFreshAccessToken(config.token, {
        credentialKey,
        provider: providerId,
        store,
        forceRefresh: callOptions?.forceRefresh,
        signal: callOptions?.signal,
        executeRefresh: (current, signal) =>
          refreshProviderToken(providerId, current, { publicConfig: getPublicConfig(), signal }),
        onRotated: async (bundle) => {
          await options.onTokenRotated?.(config, bundle)
        },
      })
      return result.token
    },
    async refresh(config, signal) {
      const credentialKey = config.credentialKey || makeCredentialKey(providerId, config.accountId || `${config.owner}-${config.repo}`)
      const result = await ensureFreshAccessToken(config.token, {
        credentialKey,
        provider: providerId,
        store,
        forceRefresh: true,
        signal,
        executeRefresh: (current, innerSignal) =>
          refreshProviderToken(providerId, current, { publicConfig: getPublicConfig(), signal: innerSignal }),
        onRotated: async (bundle) => {
          await options.onTokenRotated?.(config, bundle)
        },
      })
      if (!result.bundle) {
        throw new GitProviderError('未找到可刷新的授权凭据，请重新授权连接', {
          code: 'refresh_expired',
          provider: providerId,
          requiresReauth: true,
        })
      }
      return result.bundle
    },
    async logout(config) {
      if (config.credentialKey) {
        await saveTokenBundle(config.credentialKey, null, store)
      }
    },
  }
}

export { githubAppInstallUrl }
