import { beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetRateLimitsForTest, handleAuthRequest, type AuthWorkerEnv } from './index'

const env: AuthWorkerEnv = {
  ALLOWED_ORIGINS: 'https://jeoitim.github.io',
  ALLOWED_REDIRECT_URIS: 'https://jeoitim.github.io/markmap-pp/',
  GITHUB_CLIENT_ID: 'Iv1.test',
  GITHUB_CLIENT_SECRET: 'super-secret-gh',
  GITEE_CLIENT_ID: 'gitee-id',
  GITEE_CLIENT_SECRET: 'super-secret-gitee',
  ATOMGIT_CLIENT_ID: 'atom-id',
}

describe('markmap++ optional auth worker', () => {
  beforeEach(() => __resetRateLimitsForTest())

  it('rejects disallowed Origin headers', async () => {
    const req = new Request('https://auth.example.com/health', {
      headers: { Origin: 'https://evil.example.com' },
    })
    const res = await handleAuthRequest(req, env)
    expect(res.status).toBe(403)
  })

  it('exposes only boolean provider flags on /health (never secrets)', async () => {
    const req = new Request('https://auth.example.com/health', {
      headers: { Origin: 'https://jeoitim.github.io' },
    })
    const res = await handleAuthRequest(req, env)
    const body = await res.text()
    expect(res.status).toBe(200)
    expect(body).not.toContain('super-secret')
    expect(JSON.parse(body).providers).toEqual({
      github: true,
      githubOAuthSecret: true,
      gitee: true,
      atomgit: true,
    })
  })

  it('proxies GitHub Device Flow without sending client_secret', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      device_code: 'd1', user_code: '1234-5678', verification_uri: 'https://github.com/login/device', expires_in: 900, interval: 5,
    }), { status: 200 }))

    const req = new Request('https://auth.example.com/oauth/github/device/code', {
      method: 'POST',
      headers: { Origin: 'https://jeoitim.github.io', 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: 'Iv1.test' }),
    })
    const res = await handleAuthRequest(req, env, fetchMock)
    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://github.com/login/device/code')
    expect(String(init.body)).not.toContain('client_secret')
  })

  it('rejects non-allowlisted redirect_uri for OAuth code exchange', async () => {
    const req = new Request('https://auth.example.com/oauth/github/token', {
      method: 'POST',
      headers: { Origin: 'https://jeoitim.github.io', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: 'Iv1.test',
        code: 'code-123',
        redirect_uri: 'https://attacker.example/callback',
      }),
    })
    const res = await handleAuthRequest(req, env, vi.fn())
    expect(res.status).toBe(400)
  })

  it('targets https://atomgit.com/oauth/token and blocks arbitrary proxy paths', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ access_token: 'atom-tok', expires_in: 3600 }), { status: 200 }))
    const req = new Request('https://auth.example.com/oauth/atomgit/token', {
      method: 'POST',
      headers: { Origin: 'https://jeoitim.github.io', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: 'atom-id',
        code: 'abc',
        redirect_uri: 'https://jeoitim.github.io/markmap-pp/',
      }),
    })
    const res = await handleAuthRequest(req, env, fetchMock)
    expect(res.status).toBe(200)
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe('https://atomgit.com/oauth/token')

    const proxyAttempt = new Request('https://auth.example.com/proxy?url=https://evil.example', {
      method: 'POST',
      headers: { Origin: 'https://jeoitim.github.io', 'Content-Type': 'application/json' },
      body: '{}',
    })
    expect((await handleAuthRequest(proxyAttempt, env, fetchMock)).status).toBe(404)
  })

  it('relays valid desktop OAuth callbacks to markmap-pp:// with nonce CSP and fallback button', async () => {
    const req = new Request(
      'https://auth.example.com/oauth/desktop/callback?code=gh_code_123&state=abcdefghijklmnop123456&provider=github&installation_id=42&redirect=https://evil.example',
      {
        method: 'GET',
        // Simulate cross-site top-level browser redirect sending Origin: null
        headers: { Origin: 'null' },
      },
    )
    const res = await handleAuthRequest(req, env)
    expect(res.status).toBe(200)
    expect(res.headers.get('Content-Type')).toContain('text/html')
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(res.headers.get('Referrer-Policy')).toBe('no-referrer')
    expect(res.headers.get('X-Frame-Options')).toBe('DENY')
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff')
    const csp = res.headers.get('Content-Security-Policy') || ''
    expect(csp).toMatch(/script-src 'nonce-[0-9a-f]{32}'/)
    expect(csp).toContain("frame-ancestors 'none'")

    const html = await res.text()
    expect(html).toContain('打开 markmap++')
    expect(html).toContain(
      'href="markmap-pp://oauth/callback?code=gh_code_123&amp;state=abcdefghijklmnop123456&amp;provider=github&amp;installation_id=42"',
    )
    // Open redirect parameter must be dropped completely
    expect(html).not.toContain('evil.example')
    // Must not expose authorization code outside the href attribute
    const withoutHref = html.replace(/href="[^"]*"/g, '')
    expect(withoutHref).not.toContain('gh_code_123')
  })

  it('escapes XSS payloads in desktop callback error_description and rejects malformed params', async () => {
    const xssDesc = '<script>alert(1)</script>"><img src=x onerror=alert(1)>'
    const req = new Request(
      `https://auth.example.com/oauth/desktop/callback?error=access_denied&error_description=${encodeURIComponent(xssDesc)}&state=abcdefghijklmnop123456`,
    )
    const res = await handleAuthRequest(req, env)
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain('href="markmap-pp://oauth/callback?state=abcdefghijklmnop123456&amp;error=access_denied')

    // Reject missing state
    const noState = await handleAuthRequest(
      new Request('https://auth.example.com/oauth/desktop/callback?code=abc'),
      env,
    )
    expect(noState.status).toBe(400)
    expect(await noState.text()).not.toContain('markmap-pp://')

    // Reject missing code and error
    const emptyCallback = await handleAuthRequest(
      new Request('https://auth.example.com/oauth/desktop/callback?state=abcdefghijklmnop123456'),
      env,
    )
    expect(emptyCallback.status).toBe(400)
    expect(await emptyCallback.text()).not.toContain('markmap-pp://')

    // Reject tampered provider / XSS in code
    const badProvider = await handleAuthRequest(
      new Request('https://auth.example.com/oauth/desktop/callback?code=abc&state=abcdefghijklmnop123456&provider=javascript:alert(1)'),
      env,
    )
    expect(badProvider.status).toBe(400)

    const badCode = await handleAuthRequest(
      new Request(`https://auth.example.com/oauth/desktop/callback?code=${encodeURIComponent('"><script>')}&state=abcdefghijklmnop123456`),
      env,
    )
    expect(badCode.status).toBe(400)
  })

  it('allows packaged desktop origin and Worker desktop callback redirect_uri during token exchange', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ access_token: 'ghu_desktop', expires_in: 28800 }), { status: 200 }))
    const req = new Request('https://auth.example.com/oauth/github/token', {
      method: 'POST',
      headers: { Origin: 'markmap://app', 'Content-Type': 'application/json' },
      body: JSON.stringify({
        client_id: 'Iv1.test',
        code: 'code-desktop',
        code_verifier: 'verifier-123',
        redirect_uri: 'https://auth.example.com/oauth/desktop/callback',
      }),
    })
    const res = await handleAuthRequest(req, env, fetchMock)
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('markmap://app')

    // Reject desktop callback with extra query string or foreign origin
    const badQuery = await handleAuthRequest(
      new Request('https://auth.example.com/oauth/github/token', {
        method: 'POST',
        headers: { Origin: 'markmap://app', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: 'Iv1.test',
          code: 'code-desktop',
          redirect_uri: 'https://auth.example.com/oauth/desktop/callback?next=https://evil.example',
        }),
      }),
      env,
      fetchMock,
    )
    expect(badQuery.status).toBe(400)

    const customSchemeRedirect = await handleAuthRequest(
      new Request('https://auth.example.com/oauth/github/token', {
        method: 'POST',
        headers: { Origin: 'markmap://app', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: 'Iv1.test',
          code: 'code-desktop',
          redirect_uri: 'markmap-pp://oauth/callback',
        }),
      }),
      env,
      fetchMock,
    )
    expect(customSchemeRedirect.status).toBe(400)
  })
})
