import type { RemoteGitProviderId } from './types'

/**
 * Public, non-secret deployment configuration for optional OAuth / Device Flow.
 *
 * Security invariant: NEVER add client secrets, GitHub App private keys, or
 * signing keys here. Only public client IDs and the optional stateless auth
 * worker URL are allowed.
 */
export interface PublicGitOAuthConfig {
  /** Optional Cloudflare Worker URL (e.g. https://auth.example.com). */
  authWorkerUrl: string
  github: {
    /** Public GitHub App Client ID (safe to expose in browser & desktop). */
    clientId: string
    /** Public GitHub App slug (used for installation management URL). */
    appSlug: string
  }
  gitee: {
    clientId: string
  }
  atomgit: {
    clientId: string
  }
}

const RUNTIME_OVERRIDE_KEY = 'markmap-plus-plus:oauth-public-config'

function readEnv(name: string): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    return (env?.[name] || '').trim()
  } catch {
    return ''
  }
}

export function loadPublicOAuthConfig(): PublicGitOAuthConfig {
  let override: Partial<PublicGitOAuthConfig> = {}
  try {
    if (typeof localStorage !== 'undefined') {
      override = JSON.parse(localStorage.getItem(RUNTIME_OVERRIDE_KEY) || '{}') as Partial<PublicGitOAuthConfig>
    }
  } catch {
    override = {}
  }

  return {
    authWorkerUrl: (override.authWorkerUrl || readEnv('VITE_GIT_AUTH_WORKER_URL')).replace(/\/+$/, ''),
    github: {
      clientId: override.github?.clientId || readEnv('VITE_GITHUB_APP_CLIENT_ID'),
      appSlug: override.github?.appSlug || readEnv('VITE_GITHUB_APP_SLUG'),
    },
    gitee: {
      clientId: override.gitee?.clientId || readEnv('VITE_GITEE_OAUTH_CLIENT_ID'),
    },
    atomgit: {
      clientId: override.atomgit?.clientId || readEnv('VITE_ATOMGIT_OAUTH_CLIENT_ID'),
    },
  }
}

export function savePublicOAuthConfigOverride(config: Partial<PublicGitOAuthConfig> | null): void {
  try {
    if (!config) localStorage.removeItem(RUNTIME_OVERRIDE_KEY)
    else localStorage.setItem(RUNTIME_OVERRIDE_KEY, JSON.stringify(config))
  } catch {
    /* ignore */
  }
}

export function isOAuthPkceConfigured(provider: RemoteGitProviderId, config = loadPublicOAuthConfig()): boolean {
  if (!config.authWorkerUrl) return false
  return Boolean(config[provider].clientId)
}

export function isGitHubDeviceFlowAvailable(config = loadPublicOAuthConfig()): boolean {
  if (!config.github.clientId) return false
  const hasDesktopBridge = typeof window !== 'undefined' && Boolean(window.markmapDesktop?.gitAuth)
  return hasDesktopBridge || Boolean(config.authWorkerUrl)
}

export function githubAppInstallUrl(config = loadPublicOAuthConfig()): string {
  if (config.github.appSlug) {
    return `https://github.com/apps/${encodeURIComponent(config.github.appSlug)}/installations/new`
  }
  return 'https://github.com/settings/installations'
}
