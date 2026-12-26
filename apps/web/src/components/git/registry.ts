import { AtomGitProvider, atomgitCapabilities } from './atomgit-provider'
import { createRemoteAuthProvider } from './auth-providers'
import { GiteeProvider, giteeCapabilities } from './gitee-provider'
import { GitHubProvider, githubCapabilities } from './github-provider'
import { LocalGitProvider, localGitCapabilities } from './local-git-provider'
import type {
  AuthProvider,
  AuthTokenBundle,
  GitProvider,
  GitProviderId,
  ProviderCapabilities,
  RemoteGitProviderId,
  RemoteRepositoryConfig,
} from './types'

const defaultAuthListeners = new Set<(config: RemoteRepositoryConfig, bundle: AuthTokenBundle) => void>()

export function onTokenRotated(listener: (config: RemoteRepositoryConfig, bundle: AuthTokenBundle) => void): () => void {
  defaultAuthListeners.add(listener)
  return () => { defaultAuthListeners.delete(listener) }
}

function notifyRotated(config: RemoteRepositoryConfig, bundle: AuthTokenBundle) {
  for (const listener of defaultAuthListeners) {
    try { listener(config, bundle) } catch { /* ignore listener errors */ }
  }
}

const authProviders: Record<RemoteGitProviderId, AuthProvider> = {
  github: createRemoteAuthProvider('github', { onTokenRotated: notifyRotated }),
  gitee: createRemoteAuthProvider('gitee', { onTokenRotated: notifyRotated }),
  atomgit: createRemoteAuthProvider('atomgit', { onTokenRotated: notifyRotated }),
}

const providers: Record<GitProviderId, GitProvider> = {
  github: new GitHubProvider(authProviders.github),
  gitee: new GiteeProvider(authProviders.gitee),
  atomgit: new AtomGitProvider(authProviders.atomgit),
  'local-git': new LocalGitProvider(),
}

export const ALL_PROVIDER_CAPABILITIES: Record<GitProviderId, ProviderCapabilities> = {
  github: githubCapabilities,
  gitee: giteeCapabilities,
  atomgit: atomgitCapabilities,
  'local-git': localGitCapabilities,
}

export function getGitProvider(providerId: GitProviderId): GitProvider {
  return providers[providerId] || providers.github
}

export function getRemoteAuthProvider(providerId: RemoteGitProviderId): AuthProvider {
  return authProviders[providerId]
}

export function getProviderCapabilities(providerId: GitProviderId): ProviderCapabilities {
  return ALL_PROVIDER_CAPABILITIES[providerId] || githubCapabilities
}

/**
 * Parses `owner/repo` or full HTTPS URLs for GitHub, Gitee, and AtomGit.
 * Auto-detects provider from hostname when a full URL is pasted.
 */
export function parseRepositoryInput(
  input: string,
  preferredProvider: RemoteGitProviderId = 'github',
): { provider: RemoteGitProviderId; owner: string; repo: string } | null {
  const trimmed = input.trim().replace(/\.git$/i, '').replace(/\/+$/, '')
  if (!trimmed) return null

  const urlMatch = trimmed.match(/^https?:\/\/(?:www\.)?(github\.com|gitee\.com|atomgit\.com)\/(.+)$/i)
  if (urlMatch) {
    const host = urlMatch[1].toLowerCase()
    const provider: RemoteGitProviderId =
      host === 'gitee.com' ? 'gitee' : host === 'atomgit.com' ? 'atomgit' : 'github'
    const segments = urlMatch[2].split('/').filter(Boolean)
    if (segments.length < 2) return null
    // AtomGit supports multi-segment group namespaces (e.g. `gh_mirrors/co/repo`).
    if (provider !== 'atomgit' && segments.length > 2) return null
    const repo = segments[segments.length - 1]
    const owner = segments.slice(0, -1).join('/')
    return owner && repo ? { provider, owner, repo } : null
  }

  if (/^https?:\/\//i.test(trimmed)) return null
  const segments = trimmed.split('/').filter(Boolean)
  if (segments.length < 2) return null
  if (preferredProvider !== 'atomgit' && segments.length > 2) return null
  const repo = segments[segments.length - 1]
  const owner = segments.slice(0, -1).join('/')
  return owner && repo ? { provider: preferredProvider, owner, repo } : null
}

export function getProviderLabel(providerId: GitProviderId): string {
  return getProviderCapabilities(providerId).label
}
