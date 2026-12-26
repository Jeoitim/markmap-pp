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
const MAX_DESKTOP_CALLBACK_URL_LEN = 2048
const RATE_LIMIT_WINDOW_MS = 60 * 1000
const RATE_LIMIT_MAX_REQUESTS = 40
const DESKTOP_CALLBACK_PATH = '/oauth/desktop/callback'
const DESKTOP_APP_ORIGIN = 'markmap://app'
const DESKTOP_DEEP_LINK_BASE = 'markmap-pp://oauth/callback'

const STATE_RE = /^[A-Za-z0-9_-]{16,128}$/
const CODE_RE = /^[A-Za-z0-9._~+/=-]{1,256}$/
const ERROR_RE = /^[A-Za-z0-9._-]{1,64}$/
const INSTALLATION_ID_RE = /^\d{1,32}$/
const SETUP_ACTION_RE = /^[A-Za-z0-9_-]{1,64}$/
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/
const DESKTOP_PROVIDERS = new Set(['github', 'gitee', 'atomgit'])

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
  if (origin === DESKTOP_APP_ORIGIN) return true
  return allowed.includes(origin)
}

function isAllowedRedirectUri(redirectUri: string, env: AuthWorkerEnv, requestUrl: URL): boolean {
  try {
    const parsed = new URL(redirectUri)
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1'))) {
      return false
    }
    if (
      parsed.origin === requestUrl.origin &&
      parsed.pathname === DESKTOP_CALLBACK_PATH &&
      !parsed.search &&
      !parsed.hash
    ) {
      return true
    }
    const allowed = parseList(env.ALLOWED_REDIRECT_URIS)
    if (!allowed.length) return false
    const normalized = `${parsed.origin}${parsed.pathname}`
    return allowed.some((entry) => (entry.endsWith('/') ? normalized.startsWith(entry) : normalized === entry))
  } catch {
    return false
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function generateCspNonce(): string {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function htmlSecurityHeaders(nonce?: string): HeadersInit {
  const csp = nonce
    ? `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`
    : "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': csp,
  }
}

function renderDesktopCallbackErrorPage(message: string, status = 400): Response {
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>markmap++ 授权回调无效</title>
  <style>
    :root { color-scheme: light dark; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px; font: 14px/1.6 system-ui, -apple-system, sans-serif; background: #f4f5f7; color: #20232a; }
    @media (prefers-color-scheme: dark) { body { background: #0d0f13; color: #f4f5f7; } .card { background: #181b21; border-color: #303641; } .muted { color: #b1b7c2; } }
    .card { width: min(440px, 100%); padding: 24px; border: 1px solid #e3e5ea; border-radius: 14px; background: #fff; box-shadow: 0 12px 32px rgba(0, 0, 0, .08); }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0 0 10px; }
    .muted { color: #656d76; font-size: 13px; }
  </style>
</head>
<body>
  <main class="card">
    <h1>无法完成桌面端授权回调</h1>
    <p>${escapeHtml(message)}</p>
    <p class="muted">请关闭此页面并返回 markmap++ 重新发起授权，或改用「设备授权」/「个人访问令牌（PAT）」连接。</p>
  </main>
</body>
</html>`
  return new Response(html, { status, headers: htmlSecurityHeaders() })
}

type DesktopCallbackValidation =
  | { ok: true; deepLink: string; hasError: boolean; errorSummary?: string }
  | { ok: false; message: string }

function validateDesktopCallbackParams(searchParams: URLSearchParams): DesktopCallbackValidation {
  const state = (searchParams.get('state') || '').trim()
  if (!state || !STATE_RE.test(state)) {
    return { ok: false, message: '回调缺少有效的 state 参数，已阻止重定向。' }
  }

  const code = (searchParams.get('code') || '').trim()
  const error = (searchParams.get('error') || '').trim()
  if (!code && !error) {
    return { ok: false, message: '回调缺少授权码（code）或错误标识（error）。' }
  }
  if (code && !CODE_RE.test(code)) {
    return { ok: false, message: '授权码（code）格式无效。' }
  }
  if (error && !ERROR_RE.test(error)) {
    return { ok: false, message: '错误标识（error）格式无效。' }
  }

  const errorDescriptionRaw = searchParams.get('error_description')
  let errorDescription = ''
  if (errorDescriptionRaw !== null && errorDescriptionRaw !== '') {
    const trimmed = errorDescriptionRaw.trim()
    if (trimmed.length > 256 || CONTROL_CHARS_RE.test(trimmed)) {
      return { ok: false, message: '错误描述参数格式无效。' }
    }
    errorDescription = trimmed
  }

  const providerRaw = searchParams.get('provider')
  let provider = ''
  if (providerRaw !== null && providerRaw !== '') {
    const normalized = providerRaw.trim().toLowerCase()
    if (!DESKTOP_PROVIDERS.has(normalized)) {
      return { ok: false, message: '不支持的托管平台参数。' }
    }
    provider = normalized
  }

  const installationIdRaw = searchParams.get('installation_id')
  let installationId = ''
  if (installationIdRaw !== null && installationIdRaw !== '') {
    const trimmed = installationIdRaw.trim()
    if (!INSTALLATION_ID_RE.test(trimmed)) {
      return { ok: false, message: 'installation_id 参数格式无效。' }
    }
    installationId = trimmed
  }

  const setupActionRaw = searchParams.get('setup_action')
  let setupAction = ''
  if (setupActionRaw !== null && setupActionRaw !== '') {
    const trimmed = setupActionRaw.trim()
    if (!SETUP_ACTION_RE.test(trimmed)) {
      return { ok: false, message: 'setup_action 参数格式无效。' }
    }
    setupAction = trimmed
  }

  const out = new URLSearchParams()
  if (code) out.set('code', code)
  out.set('state', state)
  if (provider) out.set('provider', provider)
  if (error) out.set('error', error)
  if (errorDescription) out.set('error_description', errorDescription)
  if (installationId) out.set('installation_id', installationId)
  if (setupAction) out.set('setup_action', setupAction)

  return {
    ok: true,
    deepLink: `${DESKTOP_DEEP_LINK_BASE}?${out.toString()}`,
    hasError: Boolean(error),
    errorSummary: error ? (errorDescription || error) : undefined,
  }
}

function handleDesktopOAuthCallback(request: Request, url: URL): Response {
  const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown'
  if (!checkRateLimit(`${clientIp}:${DESKTOP_CALLBACK_PATH}`)) {
    return renderDesktopCallbackErrorPage('请求过于频繁，请稍后重试。', 429)
  }
  if (request.url.length > MAX_DESKTOP_CALLBACK_URL_LEN) {
    return renderDesktopCallbackErrorPage('回调链接过长，已拒绝处理。', 400)
  }

  const validated = validateDesktopCallbackParams(url.searchParams)
  if (!validated.ok) {
    return renderDesktopCallbackErrorPage('message' in validated ? validated.message : '回调参数无效。', 400)
  }

  const nonce = generateCspNonce()
  const escapedDeepLink = escapeHtml(validated.deepLink)
  const heading = validated.hasError ? '授权未完成，正在返回 markmap++' : '授权已完成，正在返回 markmap++'
  const description = validated.hasError
    ? `授权返回提示：${escapeHtml(validated.errorSummary || '已取消授权')}`
    : '正在通过安全协议拉起 markmap++ 桌面端完成连接。应用唤起后可直接关闭此浏览器标签页。'

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>返回 markmap++</title>
  <style>
    :root { color-scheme: light dark; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px; font: 14px/1.6 system-ui, -apple-system, sans-serif; background: #f4f5f7; color: #20232a; }
    @media (prefers-color-scheme: dark) { body { background: #0d0f13; color: #f4f5f7; } .card { background: #181b21; border-color: #303641; } .muted { color: #b1b7c2; } }
    .card { width: min(440px, 100%); padding: 24px; border: 1px solid #e3e5ea; border-radius: 14px; background: #fff; box-shadow: 0 12px 32px rgba(0, 0, 0, .08); }
    h1 { margin: 0 0 8px; font-size: 18px; }
    p { margin: 0 0 14px; }
    .btn { display: inline-flex; align-items: center; justify-content: center; height: 40px; padding: 0 18px; border-radius: 9px; background: #7056e8; color: #fff; text-decoration: none; font-weight: 600; }
    .btn:hover { background: #5e46d0; }
    .muted { margin-top: 14px; margin-bottom: 0; color: #656d76; font-size: 12px; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${heading}</h1>
    <p>${description}</p>
    <a id="open-app" class="btn" href="${escapedDeepLink}" rel="noreferrer">打开 markmap++</a>
    <p class="muted">若浏览器未自动弹窗拉起应用，请点击上方“打开 markmap++”按钮；如本机未注册协议，可返回 markmap++ 改用「设备授权」或「个人访问令牌（PAT）」连接。</p>
  </main>
  <script nonce="${nonce}">
    (function () {
      var link = document.getElementById('open-app');
      var href = link ? link.getAttribute('href') : '';
      if (href && href.indexOf('markmap-pp://oauth/callback?') === 0) {
        window.location.href = href;
      }
    })();
  </script>
</body>
</html>`
  return new Response(html, { status: 200, headers: htmlSecurityHeaders(nonce) })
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

  // Desktop OAuth HTTPS relay: top-level browser redirect target from GitHub/Gitee/AtomGit
  // returning an HTML bounce page to `markmap-pp://oauth/callback?...` (never a CORS API).
  if (request.method === 'GET' && url.pathname === DESKTOP_CALLBACK_PATH) {
    return handleDesktopOAuthCallback(request, url)
  }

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
    if (!code || !redirectUri || !isAllowedRedirectUri(redirectUri, env, url)) {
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
    if (!code || !redirectUri || !isAllowedRedirectUri(redirectUri, env, url)) {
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
    if (!code || !redirectUri || !isAllowedRedirectUri(redirectUri, env, url)) {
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
