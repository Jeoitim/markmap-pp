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
})
