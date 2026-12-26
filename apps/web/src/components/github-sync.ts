import {
  generateCommitMessage,
  getGitProvider,
  listCachedFiles,
  loadLocalSetting,
  loadStoredActiveRepositoryConfig,
  loadStoredRepositoryProfiles,
  putCachedFile,
  removeCachedFile,
  repoKeyOf,
  repositoryProfileId,
  saveActiveRepositoryConfig,
  saveLocalSetting,
  saveStoredRepositoryProfiles,
  type CachedMarkdownFile,
  type FileStatus,
  type PushResult,
  type RemoteBranch,
  type RemoteFileCommit,
  type RemoteGitProviderId,
  type RemoteMarkdownFile,
  type RemoteRepositoryCommit,
  type RemoteRepositoryConfig,
  type RemoteRepositoryProfile,
} from './git'

export type {
  CachedMarkdownFile,
  FileStatus,
  PushResult,
  RemoteMarkdownFile,
  RemoteRepositoryConfig,
  RemoteRepositoryProfile,
}

/**
 * Backward-compatible alias for the unified `RemoteRepositoryConfig`.
 * Legacy callers passing `{ owner, repo, branch, token }` are automatically
 * normalized as GitHub PAT bindings.
 */
export interface GitHubConfig {
  provider?: RemoteGitProviderId
  owner: string
  repo: string
  branch: string
  token: string
  authMethod?: RemoteRepositoryConfig['authMethod']
  accountId?: string
  fullName?: string
  private?: boolean
  authSession?: RemoteRepositoryConfig['authSession']
  credentialKey?: string
  migratedFromLegacy?: boolean
}

export interface GitHubRepositoryProfile {
  id: string
  config: GitHubConfig
  updatedAt: number
  account?: RemoteRepositoryProfile['account']
  lastAuthError?: string
}

export type GitHubFileCommit = RemoteFileCommit
export type GitHubBranch = RemoteBranch
export type GitHubRepositoryCommit = RemoteRepositoryCommit

export {
  generateCommitMessage,
  listCachedFiles,
  loadLocalSetting,
  putCachedFile,
  removeCachedFile,
  repoKeyOf,
  repositoryProfileId,
  saveLocalSetting,
}

function normalizeConfig(config: GitHubConfig): RemoteRepositoryConfig {
  return {
    provider: config.provider || 'github',
    owner: config.owner,
    repo: config.repo,
    branch: config.branch,
    token: config.token,
    authMethod: config.authMethod || 'pat',
    accountId: config.accountId,
    fullName: config.fullName || `${config.owner}/${config.repo}`,
    private: config.private,
    authSession: config.authSession,
    credentialKey: config.credentialKey,
    migratedFromLegacy: config.migratedFromLegacy,
  }
}

const LEGACY_CONFIG_KEY = 'markmap-plus-plus:github-config'

export function loadGitHubConfig(): GitHubConfig | null {
  try {
    const value = JSON.parse(localStorage.getItem(LEGACY_CONFIG_KEY) || 'null') as GitHubConfig | null
    if (!value?.owner || !value.repo || !value.branch) return null
    if ((value.authMethod || 'pat') === 'pat' && !value.token) return null
    return normalizeConfig(value)
  } catch {
    return null
  }
}

export function saveGitHubConfig(config: GitHubConfig | null) {
  void saveActiveRepositoryConfig(config ? normalizeConfig(config) : null)
}

export async function loadStoredGitHubConfig(): Promise<GitHubConfig | null> {
  return loadStoredActiveRepositoryConfig()
}

export async function loadStoredGitHubProfiles(): Promise<GitHubRepositoryProfile[]> {
  return loadStoredRepositoryProfiles()
}

export async function saveStoredGitHubProfiles(profiles: GitHubRepositoryProfile[]) {
  await saveStoredRepositoryProfiles(
    profiles.map((profile) => ({
      ...profile,
      config: normalizeConfig(profile.config),
    })),
  )
}

export async function verifyRepository(config: GitHubConfig) {
  const normalized = normalizeConfig(config)
  const provider = getGitProvider(normalized.provider)
  return provider.verifyRepository(normalized)
}

export async function getHead(config: GitHubConfig) {
  const normalized = normalizeConfig(config)
  return getGitProvider(normalized.provider).getHead(normalized)
}

export async function listRemoteMarkdown(config: GitHubConfig, ref = config.branch) {
  const normalized = normalizeConfig(config)
  return getGitProvider(normalized.provider).listFiles(normalized, ref)
}

export async function listRepositoryBranches(config: GitHubConfig) {
  const normalized = normalizeConfig(config)
  return getGitProvider(normalized.provider).listBranches(normalized)
}

export async function listRepositoryCommits(config: GitHubConfig, branch = config.branch) {
  const normalized = normalizeConfig(config)
  return getGitProvider(normalized.provider).listCommits(normalized, branch)
}

export async function listFileCommits(config: GitHubConfig, path: string) {
  const normalized = normalizeConfig(config)
  return getGitProvider(normalized.provider).listFileCommits(normalized, path)
}

export async function downloadMarkdown(config: GitHubConfig, remote: RemoteMarkdownFile, head: string) {
  const normalized = normalizeConfig(config)
  return getGitProvider(normalized.provider).downloadMarkdown(normalized, remote, head)
}

export async function downloadMarkdownAtCommit(config: GitHubConfig, path: string, commitSha: string) {
  const normalized = normalizeConfig(config)
  return getGitProvider(normalized.provider).downloadMarkdownAtCommit(normalized, path, commitSha)
}

export async function pushCachedChanges(config: GitHubConfig, files: CachedMarkdownFile[]): Promise<PushResult> {
  const normalized = normalizeConfig(config)
  return getGitProvider(normalized.provider).pushCachedChanges(normalized, files)
}
