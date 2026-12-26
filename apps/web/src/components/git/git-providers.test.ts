import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AtomGitProvider,
  buildOAuthAuthorizeRequest,
  ensureFreshAccessToken,
  generatePkcePair,
  GiteeProvider,
  GitHubProvider,
  interpretDevicePollPayload,
  isAuthFailure,
  isSafeDesktopRedirectUri,
  isSafeSameOriginUrl,
  isTokenExpiringSoon,
  makeCredentialKey,
  migrateRepositoryConfig,
  normalizeTokenResponse,
  parseOAuthCallbackParams,
  parseRepositoryInput,
  repoKeyOf,
  repositoryProfileId,
  runDeviceFlowPolling,
  sanitizeSecretText,
  sharesSameRepositoryCache,
  stripConfigSecrets,
  validateOAuthCallback,
  type AuthProvider,
  type AuthTokenBundle,
  type CachedMarkdownFile,
  type CredentialStore,
  type RemoteRepositoryConfig,
} from './index'

import {
  DesktopOAuthStateStore,
  extractOAuthCallbackUrlFromArgv,
  parseAndValidateDesktopOAuthCallback,
  validateDesktopOAuthStartRequest,
} from '../../../../desktop/src/main/oauth-callback'

function makeMemoryStore(initial: Record<string, string> = {}): CredentialStore & { data: Map<string, string> } {
  const data = new Map<string, string>(Object.entries(initial))
  return {
    data,
    async get(key) { return data.get(key) ?? null },
    async set(key, value) { data.set(key, value) },
    async remove(key) { data.delete(key) },
  }
}

function makePatAuthProvider(providerId: 'github' | 'gitee' | 'atomgit'): AuthProvider {
  return {
    providerId,
    async getValidToken(config) { return config.token },
    async refresh() { throw new Error('unexpected refresh') },
    async logout() { /* no-op */ },
  }
}

function makeCached(
  repoKey: string,
  path: string,
  status: CachedMarkdownFile['status'],
  originalPath = path,
  baseCommit = 'base-commit',
): CachedMarkdownFile {
  return {
    id: `${repoKey}:${path}`,
    repoKey,
    path,
    originalPath,
    content: '# updated',
    baseContent: '# original',
    baseSha: 'blob-sha',
    baseCommit,
    status,
    updatedAt: 1,
  }
}

describe('Git provider URL parsing & cache isolation', () => {
  it('parses owner/repo and full URLs for GitHub, Gitee, and AtomGit', () => {
    expect(parseRepositoryInput('Jeoitim/markmap-pp')).toEqual({
      provider: 'github',
      owner: 'Jeoitim',
      repo: 'markmap-pp',
    })
    expect(parseRepositoryInput('https://gitee.com/team/notes.git')).toEqual({
      provider: 'gitee',
      owner: 'team',
      repo: 'notes',
    })
    expect(parseRepositoryInput('https://atomgit.com/gh_mirrors/co/my-notes')).toEqual({
      provider: 'atomgit',
      owner: 'gh_mirrors/co',
      repo: 'my-notes',
    })
    expect(parseRepositoryInput('https://evil.example.com/a/b')).toBeNull()
  })

  it('preserves legacy GitHub cache key and isolates multi-provider/multi-account keys', () => {
    const legacy = { provider: 'github' as const, owner: 'alice', repo: 'notes', branch: 'main' }
    const ghUser = { ...legacy, accountId: '101' }
    const ghOtherUser = { ...legacy, accountId: '202' }
    const giteeUser = { provider: 'gitee' as const, owner: 'alice', repo: 'notes', branch: 'main', accountId: '101' }

    expect(repoKeyOf(legacy)).toBe('alice/notes@main')
    expect(repoKeyOf(ghUser)).toBe('github:101:alice/notes@main')
    expect(repoKeyOf(ghOtherUser)).toBe('github:202:alice/notes@main')
    expect(repoKeyOf(giteeUser)).toBe('gitee:101:alice/notes@main')

    expect(repositoryProfileId(ghUser)).not.toBe(repositoryProfileId(ghOtherUser))
    expect(repositoryProfileId(ghUser)).not.toBe(repositoryProfileId(giteeUser))
  })

  it('migrates legacy PAT config without losing data or changing cache key', () => {
    const migrated = migrateRepositoryConfig({
      owner: 'Jeoitim',
      repo: 'notes',
      branch: 'main',
      token: 'ghp_legacytoken123456789012345678',
    })
    expect(migrated).toMatchObject({
      provider: 'github',
      owner: 'Jeoitim',
      repo: 'notes',
      branch: 'main',
      token: 'ghp_legacytoken123456789012345678',
      authMethod: 'pat',
      migratedFromLegacy: true,
    })
    expect(repoKeyOf(migrated!)).toBe('Jeoitim/notes@main')
  })

  it('recognizes switching auth method on the same repo keeps the same cache', () => {
    const patCfg: RemoteRepositoryConfig = {
      provider: 'github', owner: 'alice', repo: 'notes', branch: 'main', token: 'pat', authMethod: 'pat',
    }
    const appCfg: RemoteRepositoryConfig = {
      provider: 'github', owner: 'alice', repo: 'notes', branch: 'main', token: 'ghu', authMethod: 'device_flow',
    }
    expect(sharesSameRepositoryCache(patCfg, appCfg)).toBe(true)
    expect(sharesSameRepositoryCache(patCfg, { ...appCfg, branch: 'dev' })).toBe(false)
  })

  it('strips secrets from exported config and redacts token strings', () => {
    const cfg: RemoteRepositoryConfig = {
      provider: 'github',
      owner: 'alice',
      repo: 'notes',
      branch: 'main',
      token: 'github_pat_1234567890123456789012345',
      authMethod: 'pat',
      credentialKey: 'git-auth-github:alice',
    }
    const exported = stripConfigSecrets(cfg)
    expect('token' in exported).toBe(false)
    expect(exported.credentialKey).toBeUndefined()
    expect(sanitizeSecretText('error github_pat_1234567890123456789012345 access_token=secret123')).toBe(
      'error [redacted-token] access_token=[redacted]',
    )
  })

  it('builds electron-safe credential keys', () => {
    const key = makeCredentialKey('github', 'Alice/Org Account!')
    expect(key).toMatch(/^[a-z0-9:_-]{1,64}$/)
  })
})

describe('OAuth PKCE, callback validation, and Device Flow state machine', () => {
  it('generates valid S256 PKCE pairs and authorization URL', async () => {
    const pair = await generatePkcePair()
    expect(pair.codeVerifier.length).toBeGreaterThanOrEqual(40)
    expect(pair.codeChallenge).not.toBe(pair.codeVerifier)
    const req = buildOAuthAuthorizeRequest({
      authorizeEndpoint: 'https://github.com/login/oauth/authorize',
      clientId: 'Iv1.test',
      redirectUri: 'https://jeoitim.github.io/markmap-pp/',
      state: 'state-123',
      codeChallenge: pair.codeChallenge,
      codeVerifier: pair.codeVerifier,
    })
    const url = new URL(req.url)
    expect(url.searchParams.get('code_challenge_method')).toBe('S256')
    expect(url.searchParams.get('state')).toBe('state-123')
  })

  it('validates CSRF state and blocks open redirects', () => {
    const origin = 'https://jeoitim.github.io'
    expect(isSafeSameOriginUrl('https://jeoitim.github.io/markmap-pp/', origin)).toBe(true)
    expect(isSafeSameOriginUrl('https://evil.example/cb', origin)).toBe(false)

    const session = {
      provider: 'github' as const,
      state: 'expected',
      codeVerifier: 'ver',
      redirectUri: 'https://jeoitim.github.io/markmap-pp/',
      returnUrl: 'https://jeoitim.github.io/markmap-pp/',
      createdAt: Date.now(),
    }

    const badState = validateOAuthCallback(parseOAuthCallbackParams('?code=abc&state=wrong'), session, origin)
    expect(badState.ok).toBe(false)

    const ok = validateOAuthCallback(parseOAuthCallbackParams('?code=abc&state=expected'), session, origin)
    expect(ok.ok).toBe(true)
  })

  it('validates desktop OAuth redirect URI and custom protocol markmap-pp:// callback security', () => {
    const workerUrl = 'https://auth.jeoitim.cc.cd'
    expect(isSafeDesktopRedirectUri('https://auth.jeoitim.cc.cd/oauth/desktop/callback', workerUrl)).toBe(true)
    expect(isSafeDesktopRedirectUri('https://auth.jeoitim.cc.cd/oauth/desktop/callback?evil=1', workerUrl)).toBe(false)
    expect(isSafeDesktopRedirectUri('https://evil.example/oauth/desktop/callback', workerUrl)).toBe(false)
    expect(isSafeDesktopRedirectUri('markmap-pp://oauth/callback', workerUrl)).toBe(false)

    const desktopSession = {
      provider: 'gitee' as const,
      state: 'desktopState1234567890',
      codeVerifier: 'verifier-desktop',
      redirectUri: 'https://auth.jeoitim.cc.cd/oauth/desktop/callback',
      returnUrl: 'markmap://app/index.html',
      createdAt: Date.now(),
      flow: 'desktop' as const,
    }
    expect(
      validateOAuthCallback(
        { code: 'gitee-code', state: 'desktopState1234567890', provider: 'gitee' },
        desktopSession,
        'markmap://app',
        { authWorkerUrl: workerUrl },
      ).ok,
    ).toBe(true)
    expect(
      validateOAuthCallback(
        { code: 'gitee-code', state: 'desktopState1234567890', provider: 'github' },
        desktopSession,
        'markmap://app',
        { authWorkerUrl: workerUrl },
      ).ok,
    ).toBe(false)

    // Electron main-process protocol parser & anti-CSRF / anti-replay / anti-open-redirect checks
    const state = 'validDesktopState_1234567890'
    const startReq = validateDesktopOAuthStartRequest({
      provider: 'github',
      state,
      authorizeUrl: `https://github.com/login/oauth/authorize?client_id=Iv1.test&redirect_uri=${encodeURIComponent('https://auth.jeoitim.cc.cd/oauth/desktop/callback')}&response_type=code&state=${state}`,
    })
    expect(startReq.provider).toBe('github')

    expect(() =>
      validateDesktopOAuthStartRequest({
        provider: 'github',
        state,
        authorizeUrl: `https://evil.example/oauth/authorize?redirect_uri=https://auth.jeoitim.cc.cd/oauth/desktop/callback&state=${state}`,
      }),
    ).toThrow()
    expect(() =>
      validateDesktopOAuthStartRequest({
        provider: 'github',
        state,
        authorizeUrl: `https://github.com/login/oauth/authorize?redirect_uri=https://evil.example/callback&state=${state}`,
      }),
    ).toThrow()

    expect(
      extractOAuthCallbackUrlFromArgv(['markmap-plus-plus.exe', '--flag', `markmap-pp://oauth/callback?code=abc&state=${state}`]),
    ).toBe(`markmap-pp://oauth/callback?code=abc&state=${state}`)
    expect(extractOAuthCallbackUrlFromArgv(['markmap-plus-plus.exe', 'https://example.com'])).toBeNull()

    const store = new DesktopOAuthStateStore()
    store.register(state, 'github', 1000)

    // Reject wrong protocol/path/length/unknown state
    expect(parseAndValidateDesktopOAuthCallback(`https://oauth/callback?code=abc&state=${state}`, store, 2000).ok).toBe(false)
    expect(parseAndValidateDesktopOAuthCallback(`markmap-pp://evil/callback?code=abc&state=${state}`, store, 2000).ok).toBe(false)
    expect(parseAndValidateDesktopOAuthCallback(`markmap-pp://oauth/other?code=abc&state=${state}`, store, 2000).ok).toBe(false)
    expect(parseAndValidateDesktopOAuthCallback(`markmap-pp://oauth/callback?code=${'a'.repeat(2100)}&state=${state}`, store, 2000).ok).toBe(false)
    expect(parseAndValidateDesktopOAuthCallback('markmap-pp://oauth/callback?code=abc&state=unknownState1234567890', store, 2000).ok).toBe(false)

    // Valid callback succeeds once and returns strictly sanitized fields
    const first = parseAndValidateDesktopOAuthCallback(
      `markmap-pp://oauth/callback?code=gh_code&state=${state}&installation_id=99&evil=1`,
      store,
      2000,
    )
    expect(first).toEqual({
      ok: true,
      payload: {
        code: 'gh_code',
        state,
        provider: 'github',
        error: undefined,
        error_description: undefined,
        installation_id: '99',
      },
    })

    // Replaying the exact same callback URL must be rejected
    const replay = parseAndValidateDesktopOAuthCallback(
      `markmap-pp://oauth/callback?code=gh_code&state=${state}`,
      store,
      2001,
    )
    expect(replay).toEqual({ ok: false, reason: 'state_mismatch_or_replayed' })
  })

  it('interprets Device Flow responses and honors slow_down interval', async () => {
    expect(interpretDevicePollPayload({ error: 'authorization_pending' }, 5)).toEqual({
      status: 'pending',
      interval: 5,
    })
    expect(interpretDevicePollPayload({ error: 'slow_down', interval: 12 }, 5)).toEqual({
      status: 'slow_down',
      interval: 12,
    })
    expect(interpretDevicePollPayload({ error: 'expired_token' }, 5)).toEqual({ status: 'expired' })
    expect(interpretDevicePollPayload({ error: 'access_denied' }, 5)).toEqual({ status: 'denied' })

    const intervalsSeen: number[] = []
    let call = 0
    const tokens = await runDeviceFlowPolling({
      device: {
        deviceCode: 'dev-1',
        userCode: 'ABCD-1234',
        verificationUri: 'https://github.com/login/device',
        expiresIn: 300,
        interval: 5,
      },
      sleep: async (ms) => { intervalsSeen.push(ms / 1000) },
      poll: async () => {
        call += 1
        if (call === 1) return { status: 'pending' }
        if (call === 2) return { status: 'slow_down', interval: 10 }
        return {
          status: 'authorized',
          tokens: { accessToken: 'ghu_ok', authMethod: 'device_flow', createdAt: 1 },
        }
      },
    })
    expect(tokens.accessToken).toBe('ghu_ok')
    expect(intervalsSeen).toEqual([5, 5, 10])
  })

  it('handles Device Flow cancellation cleanly', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(runDeviceFlowPolling({
      device: { deviceCode: 'd', userCode: 'c', verificationUri: 'https://github.com/login/device', expiresIn: 60, interval: 5 },
      poll: async () => ({ status: 'pending' }),
      signal: controller.signal,
    })).rejects.toThrow('已取消设备授权')
  })
})

describe('Lazy Refresh & Refresh Token Rotation', () => {
  it('never expires or refreshes PATs', () => {
    expect(isTokenExpiringSoon({ authMethod: 'pat' })).toBe(false)
    expect(normalizeTokenResponse({ access_token: 't', expires_in: 3600 }, 'oauth_pkce', undefined, 1000).expiresAt).toBe(3601000)
  })

  it('deduplicates concurrent refreshes and atomically persists rotated refresh tokens', async () => {
    const now = 1_000_000
    const key = 'git-auth-github:alice'
    const initial: AuthTokenBundle = {
      accessToken: 'old-access',
      refreshToken: 'old-refresh',
      expiresAt: now + 30_000, // within 2-minute safety window
      refreshTokenExpiresAt: now + 86_400_000,
      authMethod: 'device_flow',
      createdAt: now - 10_000,
    }
    const store = makeMemoryStore({ [key]: JSON.stringify(initial) })
    const executeRefresh = vi.fn(async (current: AuthTokenBundle) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return {
        ...current,
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        expiresAt: now + 28_800_000,
        createdAt: now,
      }
    })

    const [a, b, c] = await Promise.all([
      ensureFreshAccessToken('old-access', { credentialKey: key, provider: 'github', store, executeRefresh, now: () => now }),
      ensureFreshAccessToken('old-access', { credentialKey: key, provider: 'github', store, executeRefresh, now: () => now }),
      ensureFreshAccessToken('old-access', { credentialKey: key, provider: 'github', store, executeRefresh, now: () => now }),
    ])

    expect(executeRefresh).toHaveBeenCalledTimes(1)
    expect(a.token).toBe('new-access')
    expect(b.token).toBe('new-access')
    expect(c.token).toBe('new-access')
    expect(JSON.parse(store.data.get(key)!)).toMatchObject({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
    })
  })

  it('throws refresh_expired with requiresReauth when refresh token expired', async () => {
    const now = 2_000_000
    const key = 'git-auth-github:bob'
    const expired: AuthTokenBundle = {
      accessToken: 'old',
      refreshToken: 'expired-refresh',
      expiresAt: now - 1000,
      refreshTokenExpiresAt: now - 500,
      authMethod: 'device_flow',
      createdAt: now - 10000,
    }
    const store = makeMemoryStore({ [key]: JSON.stringify(expired) })

    await expect(ensureFreshAccessToken('old', {
      credentialKey: key,
      provider: 'github',
      store,
      executeRefresh: vi.fn(),
      now: () => now,
    })).rejects.toSatisfy((error: unknown) => isAuthFailure(error))
  })
})

describe('GitHubProvider, GiteeProvider, and AtomGitProvider contracts', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('GitHubProvider transparently retries once after refreshing an expired OAuth token on 401', async () => {
    let token = 'stale-token'
    const auth: AuthProvider = {
      providerId: 'github',
      async getValidToken(_cfg, opts) {
        if (opts?.forceRefresh) token = 'fresh-token'
        return token
      },
      async refresh() { return { accessToken: 'fresh-token', authMethod: 'device_flow', createdAt: 1 } },
      async logout() { /* no-op */ },
    }
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const authHeader = (init?.headers as Record<string, string>)?.Authorization
      if (authHeader === 'Bearer stale-token') {
        return new Response(JSON.stringify({ message: 'Bad credentials' }), { status: 401 })
      }
      return new Response(JSON.stringify({ id: 7, login: 'alice', name: 'Alice' }), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const provider = new GitHubProvider(auth)
    const user = await provider.getCurrentUser({
      provider: 'github', owner: 'alice', repo: 'notes', branch: 'main', token, authMethod: 'device_flow',
    })
    expect(user).toEqual({ id: '7', login: 'alice', name: 'Alice', avatarUrl: undefined, email: undefined, htmlUrl: undefined })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('GiteeProvider performs atomic multi-file commit via POST /commits with actions', async () => {
    const replies = [
      { commit: { sha: 'base-commit' } },
      { sha: 'gitee-new-commit' },
    ]
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(replies.shift()), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)

    const provider = new GiteeProvider(makePatAuthProvider('gitee'))
    const config: RemoteRepositoryConfig = {
      provider: 'gitee', owner: 'team', repo: 'notes', branch: 'master', token: 'gitee-token', authMethod: 'pat',
    }
    const result = await provider.pushCachedChanges(config, [
      makeCached('gitee:team/notes@master', 'a.md', 'added'),
      makeCached('gitee:team/notes@master', 'b-new.md', 'renamed', 'b-old.md'),
      makeCached('gitee:team/notes@master', 'c.md', 'deleted'),
    ])

    expect(result.commitSha).toBe('gitee-new-commit')
    const commitCall = fetchMock.mock.calls[1] as unknown as [string, RequestInit]
    expect(commitCall[0]).toBe('https://gitee.com/api/v5/repos/team/notes/commits')
    expect(commitCall[1].method).toBe('POST')
    expect(JSON.parse(String(commitCall[1].body))).toEqual({
      branch: 'master',
      message: 'update: change a.md, b-new.md, c.md',
      actions: [
        { action: 'create', path: 'a.md', content: '# updated', encoding: 'text' },
        { action: 'move', path: 'b-new.md', previous_path: 'b-old.md', content: '# updated', encoding: 'text', last_commit_id: 'base-commit' },
        { action: 'delete', path: 'c.md', last_commit_id: 'base-commit' },
      ],
    })
    expect(provider.capabilities.broadOAuthScope).toBe(true)
    expect(provider.capabilities.supportsCreateRepository).toBe(true)
  })

  it('AtomGitProvider paginates recursive tree, uses Bearer header only, encodes multi-segment owner, and blocks fake batch commits', async () => {
    const page1 = {
      tree: Array.from({ length: 100 }, (_, i) => ({
        path: `notes/doc-${i}.md`,
        type: 'blob',
        sha: `sha-${i}`,
      })),
    }
    const page2 = {
      tree: [{ path: 'notes/last.md', type: 'blob', sha: 'sha-last' }],
    }
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/branches/')) return new Response(JSON.stringify({ commit: { sha: 'head-1' } }), { status: 200 })
      if (url.includes('page=1&')) return new Response(JSON.stringify(page1), { status: 200 })
      return new Response(JSON.stringify(page2), { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)

    const provider = new AtomGitProvider(makePatAuthProvider('atomgit'))
    const config: RemoteRepositoryConfig = {
      provider: 'atomgit',
      owner: 'gh_mirrors/co',
      repo: 'my-notes',
      branch: 'main',
      token: 'atom-secret-token',
      authMethod: 'pat',
    }
    const listing = await provider.listFiles(config)
    expect(listing.head).toBe('head-1')
    expect(listing.files).toHaveLength(101)

    for (const call of fetchMock.mock.calls as unknown as Array<[string, RequestInit]>) {
      expect(call[0]).not.toContain('access_token=')
      expect(call[0]).toContain('gh_mirrors%2Fco')
      expect((call[1].headers as Record<string, string>).Authorization).toBe('Bearer atom-secret-token')
    }

    expect(provider.capabilities.readOnly).toBe(true)
    expect(provider.capabilities.supportsAtomicBatchCommit).toBe(false)
    await expect(provider.pushCachedChanges(config, [makeCached('k', 'a.md', 'modified')])).rejects.toThrow('只读模式')
  })
})
