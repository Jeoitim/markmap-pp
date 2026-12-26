/**
 * Optional, minimal, stateless OAuth & Device Flow relay worker for markmap++.
 *
 * Strict scope guarantees:
 * - NO user notes proxying.
 * - NO AI API proxying.
 * - NO database, NO user accounts, NO billing, NO secret logging.
 * - Fixed upstream endpoints ONLY (cannot be used as an open HTTP proxy).
 * - Strict CORS Origin allowlist and redirect_uri allowlist.
 * - Server-side secrets are read solely from Worker Secrets (Env).
 */

export interface AuthWorkerEnv {
  /** Comma-separated allowed browser origins (e.g. "https://jeoitim.github.io,http://localhost:5173"). */
  ALLOWED_ORIGINS?: string
  /** Comma-separated allowed OAuth callback URLs (exact match or prefix match ending with '/'). */
  ALLOWED_REDIRECT_URIS?: string
  /** Optional public client IDs (if pinned server-side, requests with different client_id are rejected). */
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  GITEE_CLIENT_ID?: string
  GITEE_CLIENT_SECRET?: string
  ATOMGIT_CLIENT_ID?: string
  ATOMGIT_CLIENT_SECRET?: string
}

const MAX_BODY_BYTES = 8 * 1024
const RATE_LIMIT_WINDOW_MS = 60 * 1000
const RATE_LIMIT_MAX_REQUESTS = 40

const UPSTREAM = {
  githubDeviceCode: 'https://github.com/login/device/code',
  githubToken: 'https://github.com/login/oauth/access_token',
  giteeToken: 'https://gitee.com/oauth/token',
  atomgitToken: 'https://atomgit.com/oauth/token',
} as const

interface RateBucket {
  count: number
  resetAt: number
}

const rateBuckets = new Map<string, RateBucket>()

export function __resetRateLimitsForTest() {
  rateBuckets.clear()
}

function parseList(raw?: string): string[] {
  return (raw || '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function isAllowedOrigin(origin: string | null, env: AuthWorkerEnv): boolean {
  if (!origin) return true // non-browser health check / curl without Origin header
  const allowed = parseList(env.ALLOWED_ORIGINS)
  if (!allowed.length) return false
  return allowed.includes(origin)
}

function isAllowedRedirectUri(redirectUri: string, env: AuthWorkerEnv): boolean {
  const allowed = parseList(env.ALLOWED_REDIRECT_URIS)
  if (!allowed.length) return false
  try {
    const parsed = new URL(redirectUri)
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))) {
      return false
    }
    const normalized = `${parsed.origin}${parsed.pathname}`
    return allowed.some((entry) => (entry.endsWith('/') ? normalized.startsWith(entry) : normalized === entry))
  } catch {
    return false
  }
}

function corsHeaders(origin: string | null): HeadersInit {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept',
    'Access-Control-Max-Age': '600',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  }
  if (origin) headers['Access-Control-Allow-Origin'] = origin
  return headers
}

function jsonResponse(body: unknown, status: number, origin: string | null): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(origin),
    },
  })
}

function checkRateLimit(key: string, now = Date.now()): boolean {
  const bucket = rateBuckets.get(key)
  if (!bucket || now >= bucket.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS })
    return true
  }
  if (bucket.count >= RATE_LIMIT_MAX_REQUESTS) return false
  bucket.count += 1
  return true
}

function readStringField(payload: Record<string, unknown>, name: string, maxLen = 512): string {
  const value = payload[name]
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > maxLen) return ''
  return trimmed
}

function resolveClientId(payload: Record<string, unknown>, pinned?: string): string | null {
  const supplied = readStringField(payload, 'client_id', 160)
  if (pinned) {
    if (supplied && supplied !== pinned) return null
    return pinned
  }
  return supplied || null
}

async function readBoundedJson(request: Request): Promise<Record<string, unknown> | null> {
  const lengthHeader = Number(request.headers.get('content-length') || 0)
  if (lengthHeader > MAX_BODY_BYTES) return null
  const text = await request.text()
  if (text.length > MAX_BODY_BYTES) return null
  try {
    const parsed = JSON.parse(text) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return parsed as Record<string, unknown>
  } catch {
    return null
  }
}

async function forwardFormPost(
  fetchImpl: typeof fetch,
  upstreamUrl: string,
  params: Record<string, string>,
  origin: string | null,
): Promise<Response> {
  const upstreamResponse = await fetchImpl(upstreamUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(params).toString(),
  })
  const text = await upstreamResponse.text()
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    const fallbackParams = new URLSearchParams(text)
    if (fallbackParams.has('access_token') || fallbackParams.has('error')) {
      parsed = Object.fromEntries(fallbackParams.entries())
    } else {
      parsed = { error: 'upstream_invalid_response', error_description: '上游授权服务返回格式异常' }
    }
  }
  return jsonResponse(parsed, upstreamResponse.status, origin)
}

export async function handleAuthRequest(
  request: Request,
  env: AuthWorkerEnv,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url)
  const origin = request.headers.get('Origin')

  if (!isAllowedOrigin(origin, env)) {
    return jsonResponse({ error: 'origin_not_allowed', error_description: 'Origin 未在授权服务白名单中' }, 403, null)
  }

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) })
  }

  if (request.method === 'GET' && url.pathname === '/health') {
    return jsonResponse(
      {
        ok: true,
        service: 'markmap-pp-auth-worker',
        providers: {
          github: Boolean(env.GITHUB_CLIENT_ID),
          githubOAuthSecret: Boolean(env.GITHUB_CLIENT_SECRET),
          gitee: Boolean(env.GITEE_CLIENT_ID && env.GITEE_CLIENT_SECRET),
          atomgit: Boolean(env.ATOMGIT_CLIENT_ID),
        },
      },
      200,
      origin,
    )
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'method_not_allowed' }, 405, origin)
  }

  const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown'
  if (!checkRateLimit(`${clientIp}:${url.pathname}`)) {
    return jsonResponse({ error: 'rate_limited', error_description: '请求过于频繁，请稍后重试' }, 429, origin)
  }

  const payload = await readBoundedJson(request)
  if (!payload) {
    return jsonResponse({ error: 'invalid_request', error_description: '请求体无效或超过大小限制' }, 400, origin)
  }

  // --- GitHub Device Flow (NO client_secret required) ---
  if (url.pathname === '/oauth/github/device/code') {
    const clientId = resolveClientId(payload, env.GITHUB_CLIENT_ID)
    if (!clientId) return jsonResponse({ error: 'invalid_client', error_description: 'GitHub Client ID 未配置或不匹配' }, 400, origin)
    return forwardFormPost(fetchImpl, UPSTREAM.githubDeviceCode, { client_id: clientId }, origin)
  }

  if (url.pathname === '/oauth/github/device/token') {
    const clientId = resolveClientId(payload, env.GITHUB_CLIENT_ID)
    const deviceCode = readStringField(payload, 'device_code', 256)
    if (!clientId || !deviceCode) return jsonResponse({ error: 'invalid_request' }, 400, origin)
    return forwardFormPost(
      fetchImpl,
      UPSTREAM.githubToken,
      {
        client_id: clientId,
        device_code: deviceCode,
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      },
      origin,
    )
  }

  if (url.pathname === '/oauth/github/device/refresh') {
    const clientId = resolveClientId(payload, env.GITHUB_CLIENT_ID)
    const refreshToken = readStringField(payload, 'refresh_token', 512)
    if (!clientId || !refreshToken) return jsonResponse({ error: 'invalid_request' }, 400, origin)
    return forwardFormPost(
      fetchImpl,
      UPSTREAM.githubToken,
      {
        client_id: clientId,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      },
      origin,
    )
  }

  // --- GitHub App Authorization Code + PKCE ---
  if (url.pathname === '/oauth/github/token') {
    const clientId = resolveClientId(payload, env.GITHUB_CLIENT_ID)
    const code = readStringField(payload, 'code', 256)
    const codeVerifier = readStringField(payload, 'code_verifier', 256)
    const redirectUri = readStringField(payload, 'redirect_uri', 512)
    if (!clientId || !env.GITHUB_CLIENT_SECRET) return jsonResponse({ error: 'provider_not_configured' }, 501, origin)
    if (!code || !redirectUri || !isAllowedRedirectUri(redirectUri, env)) {
      return jsonResponse({ error: 'invalid_redirect_uri', error_description: '回调地址不在白名单中' }, 400, origin)
    }
    return forwardFormPost(
      fetchImpl,
      UPSTREAM.githubToken,
      {
        client_id: clientId,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: redirectUri,
        ...(codeVerifier ? { code_verifier: codeVerifier } : {}),
      },
      origin,
    )
  }

  if (url.pathname === '/oauth/github/refresh') {
    const clientId = resolveClientId(payload, env.GITHUB_CLIENT_ID)
    const refreshToken = readStringField(payload, 'refresh_token', 512)
    if (!clientId || !env.GITHUB_CLIENT_SECRET) return jsonResponse({ error: 'provider_not_configured' }, 501, origin)
    if (!refreshToken) return jsonResponse({ error: 'invalid_request' }, 400, origin)
    return forwardFormPost(
      fetchImpl,
      UPSTREAM.githubToken,
      {
        client_id: clientId,
        client_secret: env.GITHUB_CLIENT_SECRET,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      },
      origin,
    )
  }

  // --- Gitee OAuth2 ---
  if (url.pathname === '/oauth/gitee/token') {
    const clientId = resolveClientId(payload, env.GITEE_CLIENT_ID)
    const code = readStringField(payload, 'code', 256)
    const redirectUri = readStringField(payload, 'redirect_uri', 512)
    if (!clientId || !env.GITEE_CLIENT_SECRET) return jsonResponse({ error: 'provider_not_configured' }, 501, origin)
    if (!code || !redirectUri || !isAllowedRedirectUri(redirectUri, env)) {
      return jsonResponse({ error: 'invalid_redirect_uri', error_description: '回调地址不在白名单中' }, 400, origin)
    }
    return forwardFormPost(
      fetchImpl,
      UPSTREAM.giteeToken,
      {
        grant_type: 'authorization_code',
        client_id: clientId,
        client_secret: env.GITEE_CLIENT_SECRET,
        code,
        redirect_uri: redirectUri,
      },
      origin,
    )
  }

  if (url.pathname === '/oauth/gitee/refresh') {
    const clientId = resolveClientId(payload, env.GITEE_CLIENT_ID)
    const refreshToken = readStringField(payload, 'refresh_token', 512)
    if (!clientId || !env.GITEE_CLIENT_SECRET) return jsonResponse({ error: 'provider_not_configured' }, 501, origin)
    if (!refreshToken) return jsonResponse({ error: 'invalid_request' }, 400, origin)
    return forwardFormPost(
      fetchImpl,
      UPSTREAM.giteeToken,
      {
        grant_type: 'refresh_token',
        client_id: clientId,
        client_secret: env.GITEE_CLIENT_SECRET,
        refresh_token: refreshToken,
      },
      origin,
    )
  }

  // --- AtomGit OAuth2 (official endpoint: POST https://atomgit.com/oauth/token) ---
  if (url.pathname === '/oauth/atomgit/token') {
    const clientId = resolveClientId(payload, env.ATOMGIT_CLIENT_ID)
    const code = readStringField(payload, 'code', 256)
    const redirectUri = readStringField(payload, 'redirect_uri', 512)
    if (!clientId) return jsonResponse({ error: 'provider_not_configured' }, 501, origin)
    if (!code || !redirectUri || !isAllowedRedirectUri(redirectUri, env)) {
      return jsonResponse({ error: 'invalid_redirect_uri', error_description: '回调地址不在白名单中' }, 400, origin)
    }
    return forwardFormPost(
      fetchImpl,
      UPSTREAM.atomgitToken,
      {
        grant_type: 'authorization_code',
        client_id: clientId,
        ...(env.ATOMGIT_CLIENT_SECRET ? { client_secret: env.ATOMGIT_CLIENT_SECRET } : {}),
        code,
        redirect_uri: redirectUri,
      },
      origin,
    )
  }

  if (url.pathname === '/oauth/atomgit/refresh') {
    const clientId = resolveClientId(payload, env.ATOMGIT_CLIENT_ID)
    const refreshToken = readStringField(payload, 'refresh_token', 512)
    if (!clientId) return jsonResponse({ error: 'provider_not_configured' }, 501, origin)
    if (!refreshToken) return jsonResponse({ error: 'invalid_request' }, 400, origin)
    return forwardFormPost(
      fetchImpl,
      UPSTREAM.atomgitToken,
      {
        grant_type: 'refresh_token',
        client_id: clientId,
        ...(env.ATOMGIT_CLIENT_SECRET ? { client_secret: env.ATOMGIT_CLIENT_SECRET } : {}),
        refresh_token: refreshToken,
      },
      origin,
    )
  }

  return jsonResponse({ error: 'not_found' }, 404, origin)
}

export default {
  fetch(request: Request, env: AuthWorkerEnv): Promise<Response> {
    return handleAuthRequest(request, env)
  },
}
