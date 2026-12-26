export type GitProviderId = 'github' | 'gitee' | 'atomgit' | 'local-git'

export type RemoteGitProviderId = Exclude<GitProviderId, 'local-git'>

export type GitAuthMethod = 'oauth_pkce' | 'device_flow' | 'pat' | 'local'

export type ProviderStability = 'stable' | 'experimental-readonly'

export type FileStatus = 'clean' | 'modified' | 'renamed' | 'added' | 'deleted'

export interface RepositoryIdentity {
  provider: GitProviderId
  owner: string
  repo: string
  branch: string
  /** Optional custom host (reserved for self-hosted compatibility). */
  host?: string
  /** Display name such as owner/repo. */
  fullName?: string
  /** Provider-scoped user ID or login for multi-account cache isolation. */
  accountId?: string
}

export interface RemoteUser {
  id: string
  login: string
  name: string
  avatarUrl?: string
  email?: string
  htmlUrl?: string
}

export interface RemoteRepositorySummary {
  id: string
  owner: string
  repo: string
  fullName: string
  defaultBranch: string
  private: boolean
  description?: string
  htmlUrl?: string
  cloneUrl?: string
  updatedAt?: string
  permissions?: {
    push: boolean
    pull: boolean
  }
}

export interface RemoteMarkdownFile {
  path: string
  sha: string
  size: number
}

export interface CachedMarkdownFile {
  id: string
  repoKey: string
  path: string
  originalPath: string
  content: string
  baseContent: string
  baseSha: string
  baseCommit: string
  status: FileStatus
  updatedAt: number
}

export interface PushResult {
  commitSha: string
  message: string
}

export interface RemoteFileCommit {
  sha: string
  message: string
  author: string
  date: string
}

export interface RemoteBranch {
  name: string
  sha: string
  protected: boolean
  default?: boolean
}

export interface RemoteRepositoryCommit {
  sha: string
  message: string
  author: string
  date: string
  parents: string[]
}

export interface RemoteCommitDiffFile {
  path: string
  status: string
  patch?: string
  additions?: number
  deletions?: number
}

export interface RemoteCommitDiff {
  sha: string
  files: RemoteCommitDiffFile[]
  raw?: string
}

export interface RemoteHeadChangeResult {
  changed: boolean
  expectedHead: string
  currentHead: string
}

export interface FileMutationEntry {
  action: 'create' | 'update' | 'delete' | 'move'
  path: string
  previousPath?: string
  content?: string
  /** Optional blob SHA or last commit SHA for conflict detection. */
  baseSha?: string
  baseCommit?: string
}

export interface AuthTokenBundle {
  accessToken: string
  tokenType?: string
  refreshToken?: string
  /** Epoch milliseconds when accessToken expires. Undefined for non-expiring PATs. */
  expiresAt?: number
  /** Epoch milliseconds when refreshToken expires, when reported by the provider. */
  refreshTokenExpiresAt?: number
  scope?: string
  authMethod: GitAuthMethod
  account?: RemoteUser
  createdAt: number
  /** Public client ID used to obtain the token (never a client secret). */
  clientId?: string
  /** Optional GitHub App installation ID hint. */
  installationId?: string
}

export interface AuthSessionState {
  accountId: string
  provider: RemoteGitProviderId
  authMethod: GitAuthMethod
  account?: RemoteUser
  expiresAt?: number
  refreshTokenExpiresAt?: number
  scope?: string
  status: 'connected' | 'expiring' | 'expired' | 'revoked'
  lastError?: string
}

export interface ProviderCapabilities {
  id: GitProviderId
  label: string
  stability: ProviderStability
  /** When true, remote mutations (multi-file push) are blocked for data consistency. */
  readOnly: boolean
  supportsOAuthPkce: boolean
  supportsDeviceFlow: boolean
  supportsPat: boolean
  supportsTokenRefresh: boolean
  supportsAtomicBatchCommit: boolean
  /** True when the remote ref update enforces expected HEAD (e.g. non-force Git Data API). */
  supportsExpectedHeadCas: boolean
  /** True when the provider accepts per-file version guards (e.g. Gitee last_commit_id). */
  supportsFileLevelCas: boolean
  supportsCreateRepository: boolean
  supportsRepoList: boolean
  supportsCommitDiff: boolean
  supportsRemoteHeadCheck: boolean
  /** True when OAuth grants broader access than single-repo installation scoping. */
  broadOAuthScope: boolean
  /** Localized warning key/message describing broad OAuth scope when applicable. */
  oauthScopeWarning?: string
  /** Localized note describing limitations (e.g. AtomGit read-only Web mode). */
  limitationNote?: string
  newRepositoryUrl?: string
  appManageUrl?: string
  tokenSettingsUrl?: string
  webOrigin: string
  apiBaseUrl?: string
  oauthAuthorizeUrl?: string
}

export interface CredentialStore {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

export interface RemoteRepositoryConfig {
  provider: RemoteGitProviderId
  owner: string
  repo: string
  branch: string
  /** Direct token kept in sync with authSession for legacy callers and PAT mode. */
  token: string
  authMethod: GitAuthMethod
  /** Provider-scoped account key used to isolate credentials and caches. */
  accountId?: string
  /** Optional full display name returned by the platform. */
  fullName?: string
  /** Optional private flag for badge display. */
  private?: boolean
  /** Optional auth lifecycle metadata (undefined/non-expiring for PAT). */
  authSession?: Omit<AuthTokenBundle, 'accessToken'>
  /** Optional token/credential store key reference. */
  credentialKey?: string
  /** Legacy migration marker. */
  migratedFromLegacy?: boolean
}

export interface RemoteRepositoryProfile {
  id: string
  config: RemoteRepositoryConfig
  updatedAt: number
  account?: RemoteUser
  lastAuthError?: string
}

export interface ListRepositoriesOptions {
  page?: number
  perPage?: number
  query?: string
}

export interface ListRepositoriesResult {
  repositories: RemoteRepositorySummary[]
  hasMore: boolean
  page: number
}

export interface CreateRepositoryInput {
  name: string
  description?: string
  private?: boolean
  autoInit?: boolean
}

export interface DeviceCodeResponse {
  deviceCode: string
  userCode: string
  verificationUri: string
  verificationUriComplete?: string
  expiresIn: number
  interval: number
}

export type DeviceFlowPollResult =
  | { status: 'pending'; interval?: number }
  | { status: 'slow_down'; interval: number }
  | { status: 'expired' }
  | { status: 'denied' }
  | { status: 'authorized'; tokens: AuthTokenBundle }

export interface OAuthAuthorizeResult {
  url: string
  state: string
  codeVerifier: string
  redirectUri: string
}

export interface AuthProvider {
  readonly providerId: RemoteGitProviderId
  /** Returns a valid access token, lazily refreshing only when missing or near expiry. */
  getValidToken(config: RemoteRepositoryConfig, options?: { forceRefresh?: boolean; signal?: AbortSignal }): Promise<string>
  /** Explicitly refreshes a token bundle using single-flight locking. */
  refresh(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<AuthTokenBundle>
  /** Clears stored credentials for the account without deleting local drafts or caches. */
  logout(config: RemoteRepositoryConfig): Promise<void>
}

export interface GitProvider {
  readonly id: GitProviderId
  readonly capabilities: ProviderCapabilities

  getCurrentUser(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<RemoteUser>
  listRepositories(config: RemoteRepositoryConfig, options?: ListRepositoriesOptions, signal?: AbortSignal): Promise<ListRepositoriesResult>
  createRepository?(config: RemoteRepositoryConfig, input: CreateRepositoryInput, signal?: AbortSignal): Promise<RemoteRepositorySummary>
  verifyRepository(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<{ branch: string; fullName: string; defaultBranch: string; private?: boolean }>
  listBranches(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<RemoteBranch[]>
  getHead(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<string>
  checkRemoteHeadChanged(config: RemoteRepositoryConfig, expectedHead: string, signal?: AbortSignal): Promise<RemoteHeadChangeResult>
  listFiles(config: RemoteRepositoryConfig, ref?: string, signal?: AbortSignal): Promise<{ head: string; files: RemoteMarkdownFile[] }>
  readFile(config: RemoteRepositoryConfig, path: string, ref?: string, signal?: AbortSignal): Promise<{ path: string; content: string; sha: string }>
  readFilesBatch(config: RemoteRepositoryConfig, files: RemoteMarkdownFile[], head: string, signal?: AbortSignal): Promise<CachedMarkdownFile[]>
  downloadMarkdown(config: RemoteRepositoryConfig, remote: RemoteMarkdownFile, head: string, signal?: AbortSignal): Promise<CachedMarkdownFile>
  downloadMarkdownAtCommit(config: RemoteRepositoryConfig, path: string, commitSha: string, signal?: AbortSignal): Promise<string>
  listCommits(config: RemoteRepositoryConfig, branch?: string, signal?: AbortSignal): Promise<RemoteRepositoryCommit[]>
  listFileCommits(config: RemoteRepositoryConfig, path: string, signal?: AbortSignal): Promise<RemoteFileCommit[]>
  getCommitDiff(config: RemoteRepositoryConfig, commitSha: string, signal?: AbortSignal): Promise<RemoteCommitDiff>
  applyFileMutations(config: RemoteRepositoryConfig, mutations: FileMutationEntry[], message: string, expectedHead: string, signal?: AbortSignal): Promise<PushResult>
  pushCachedChanges(config: RemoteRepositoryConfig, files: CachedMarkdownFile[], message?: string, signal?: AbortSignal): Promise<PushResult>
}
