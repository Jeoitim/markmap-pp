import {
  decodeBase64Utf8,
  encodePathSegments,
  isFullCommitSha,
  isSupportedDocumentPath,
  repoKeyOf,
} from './encoding'
import { buildHttpProviderError, GitProviderError, isGitProviderError } from './errors'
import type {
  AuthProvider,
  CachedMarkdownFile,
  FileMutationEntry,
  GitProvider,
  ListRepositoriesOptions,
  ListRepositoriesResult,
  ProviderCapabilities,
  PushResult,
  RemoteBranch,
  RemoteCommitDiff,
  RemoteFileCommit,
  RemoteHeadChangeResult,
  RemoteMarkdownFile,
  RemoteRepositoryCommit,
  RemoteRepositoryConfig,
  RemoteRepositorySummary,
  RemoteUser,
} from './types'

/**
 * Verified directly against official AtomGit OpenAPI documentation
 * (`https://atomgit-api-doc.atomgit.com/`):
 * - API Base: `https://api.atomgit.com/api/v5`
 * - OAuth Token Endpoint: `POST https://atomgit.com/oauth/token` (NOT api.atomgit.com!)
 * - Auth Header: `Authorization: Bearer <token>` (never leak token in query string).
 * - Tree API is paginated (`page` / `per_page` max 100) with `recursive=1`.
 * - Write API limitation: Official docs ONLY provide single-file
 *   POST/PUT/DELETE `/contents/{path}`. There is NO `POST /commits` batch endpoint
 *   and NO Git Data API write endpoints (`POST /git/trees`, `POST /git/commits`).
 *   Therefore, to honor data-consistency guarantees, Web multi-file batch push is
 *   explicitly disabled (`stability: 'experimental-readonly'`, `readOnly: true`).
 *   Users who need atomic writes should use desktop `LocalGitProvider`.
 */
const ATOMGIT_API_BASE = 'https://api.atomgit.com/api/v5'

export const atomgitCapabilities: ProviderCapabilities = {
  id: 'atomgit',
  label: 'AtomGit',
  stability: 'experimental-readonly',
  readOnly: true,
  supportsOAuthPkce: true,
  supportsDeviceFlow: false,
  supportsPat: true,
  supportsTokenRefresh: true,
  supportsAtomicBatchCommit: false,
  supportsExpectedHeadCas: false,
  supportsFileLevelCas: false,
  supportsCreateRepository: false,
  supportsRepoList: true,
  supportsCommitDiff: true,
  supportsRemoteHeadCheck: true,
  broadOAuthScope: true,
  oauthScopeWarning: 'AtomGit OAuth 授权范围覆盖账号下可访问仓库，不等同于单仓库服务端权限隔离。',
  limitationNote: '实验性只读模式：AtomGit 官方 REST API 目前仅提供单文件写入接口，不支持批量原子提交与分支级 HEAD 锁定。为避免产生半成品提交或覆盖他人修改，网页端已禁用多文件推送；如需完整提交与推送，请在桌面端使用“本地 Git”。',
  newRepositoryUrl: 'https://atomgit.com/projects/new',
  tokenSettingsUrl: 'https://atomgit.com/-/profile/personal_access_tokens',
  webOrigin: 'https://atomgit.com',
  apiBaseUrl: ATOMGIT_API_BASE,
  oauthAuthorizeUrl: 'https://atomgit.com/oauth/authorize',
}

function repoPath(config: Pick<RemoteRepositoryConfig, 'owner' | 'repo'>): string {
  // AtomGit supports multi-segment group namespaces (e.g. `gh_mirrors/co`) where `/` must be encoded as `%2F`.
  return `/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`
}

export class AtomGitProvider implements GitProvider {
  readonly id = 'atomgit' as const
  readonly capabilities = atomgitCapabilities

  private readonly authProvider: AuthProvider

  constructor(authProvider: AuthProvider) {
    this.authProvider = authProvider
  }

  private async request<T>(
    config: RemoteRepositoryConfig,
    path: string,
    init?: RequestInit,
    allowRetryOn401 = true,
  ): Promise<T> {
    const token = await this.authProvider.getValidToken(config, { signal: init?.signal || undefined })
    const response = await fetch(`${ATOMGIT_API_BASE}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...init?.headers,
      },
    })

    if (response.status === 401 && allowRetryOn401 && config.authMethod !== 'pat') {
      try {
        const refreshedToken = await this.authProvider.getValidToken(config, {
          forceRefresh: true,
          signal: init?.signal || undefined,
        })
        const retry = await fetch(`${ATOMGIT_API_BASE}${path}`, {
          ...init,
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${refreshedToken}`,
            'Content-Type': 'application/json',
            ...init?.headers,
          },
        })
        if (retry.ok) return retry.json() as Promise<T>
        throw await buildHttpProviderError('atomgit', 'AtomGit', retry)
      } catch (error) {
        if (isGitProviderError(error)) throw error
        throw new GitProviderError('AtomGit 登录授权已失效，请重新连接（本地草稿与暂存修改已保留）', {
          code: 'unauthorized',
          provider: 'atomgit',
          status: 401,
          requiresReauth: true,
          cause: error,
        })
      }
    }

    if (!response.ok) {
      throw await buildHttpProviderError('atomgit', 'AtomGit', response, {
        unauthorized: 'AtomGit 凭据无效或已过期，请重新授权（本地草稿已保留）',
        forbidden: 'AtomGit 拒绝访问，请确认账号或令牌权限',
        not_found: '找不到 AtomGit 仓库、分支或文件，请检查地址与权限',
      })
    }
    return response.json() as Promise<T>
  }

  async getCurrentUser(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<RemoteUser> {
    const user = await this.request<{
      id: string | number
      login: string
      name?: string
      avatar_url?: string
      email?: string | null
      html_url?: string
    }>(config, '/user', { signal })
    return {
      id: String(user.id),
      login: user.login,
      name: user.name || user.login,
      avatarUrl: user.avatar_url,
      email: user.email || undefined,
      htmlUrl: user.html_url,
    }
  }

  async listRepositories(
    config: RemoteRepositoryConfig,
    options: ListRepositoriesOptions = {},
    signal?: AbortSignal,
  ): Promise<ListRepositoriesResult> {
    const page = options.page || 1
    const perPage = Math.min(Math.max(options.perPage || 30, 1), 100)
    const params = new URLSearchParams({
      sort: 'updated',
      direction: 'desc',
      repo_type: 'code',
      page: String(page),
      per_page: String(perPage),
    })
    if (options.query?.trim()) params.set('q', options.query.trim())

    const items = await this.request<
      Array<{
        id: number | string
        name: string
        path: string
        full_name: string
        default_branch?: string
        private?: boolean
        description?: string | null
        html_url?: string
        namespace?: { path?: string; full_path?: string }
        permissions?: { push?: boolean; pull?: boolean }
      }>
    >(config, `/user/repos?${params.toString()}`, { signal })

    const repositories: RemoteRepositorySummary[] = items.map((item) => {
      const parts = (item.full_name || '').split('/').filter(Boolean)
      const repo = item.path || parts[parts.length - 1] || item.name
      const owner = item.namespace?.full_path || item.namespace?.path || parts.slice(0, -1).join('/')
      return {
        id: String(item.id),
        owner,
        repo,
        fullName: item.full_name || `${owner}/${repo}`,
        defaultBranch: item.default_branch || 'main',
        private: Boolean(item.private),
        description: item.description || undefined,
        htmlUrl: item.html_url,
        permissions: item.permissions
          ? { push: Boolean(item.permissions.push), pull: Boolean(item.permissions.pull) }
          : undefined,
      }
    })

    return {
      repositories,
      hasMore: items.length >= perPage,
      page,
    }
  }

  async verifyRepository(config: RemoteRepositoryConfig, signal?: AbortSignal) {
    const repository = await this.request<{
      default_branch?: string
      full_name?: string
      private?: boolean
    }>(config, repoPath(config), { signal })
    const branch = config.branch.trim() || repository.default_branch || 'main'
    await this.getHead({ ...config, branch }, signal)
    return {
      branch,
      fullName: repository.full_name || `${config.owner}/${config.repo}`,
      defaultBranch: repository.default_branch || 'main',
      private: repository.private,
    }
  }

  async listBranches(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<RemoteBranch[]> {
    const result = await this.request<
      Array<{
        name: string
        commit: { sha: string }
        protected?: boolean
        default_branch?: boolean
      }>
    >(config, `${repoPath(config)}/branches?per_page=100`, { signal })
    return result
      .map((branch) => ({
        name: branch.name,
        sha: branch.commit.sha,
        protected: Boolean(branch.protected),
        default: Boolean(branch.default_branch),
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async getHead(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<string> {
    const result = await this.request<{ commit: { sha: string } }>(
      config,
      `${repoPath(config)}/branches/${encodePathSegments(config.branch)}`,
      { signal },
    )
    return result.commit.sha
  }

  async checkRemoteHeadChanged(
    config: RemoteRepositoryConfig,
    expectedHead: string,
    signal?: AbortSignal,
  ): Promise<RemoteHeadChangeResult> {
    const currentHead = await this.getHead(config, signal)
    return {
      changed: currentHead !== expectedHead,
      expectedHead,
      currentHead,
    }
  }

  async listFiles(
    config: RemoteRepositoryConfig,
    ref = config.branch,
    signal?: AbortSignal,
  ): Promise<{ head: string; files: RemoteMarkdownFile[] }> {
    const head = isFullCommitSha(ref) ? ref : await this.getHead({ ...config, branch: ref }, signal)
    const files: RemoteMarkdownFile[] = []
    const maxPages = 20
    const perPage = 100

    for (let page = 1; page <= maxPages; page += 1) {
      const result = await this.request<{
        tree?: Array<{ path: string; type: string; sha: string; size?: number }>
      }>(
        config,
        `${repoPath(config)}/git/trees/${encodeURIComponent(head)}?recursive=1&page=${page}&per_page=${perPage}`,
        { signal },
      )
      const entries = result.tree || []
      for (const item of entries) {
        if (item.type === 'blob' && isSupportedDocumentPath(item.path)) {
          files.push({ path: item.path, sha: item.sha, size: item.size || 0 })
        }
      }
      if (entries.length < perPage) break
    }

    files.sort((a, b) => a.path.localeCompare(b.path))
    return { head, files }
  }

  async readFile(
    config: RemoteRepositoryConfig,
    path: string,
    ref = config.branch,
    signal?: AbortSignal,
  ): Promise<{ path: string; content: string; sha: string }> {
    const result = await this.request<{ content: string; encoding: string; sha: string }>(
      config,
      `${repoPath(config)}/contents/${encodePathSegments(path)}?ref=${encodeURIComponent(ref)}`,
      { signal },
    )
    if (result.encoding !== 'base64') {
      throw new GitProviderError('该 AtomGit 文件暂不支持直接缓存', {
        code: 'unsupported',
        provider: 'atomgit',
      })
    }
    return {
      path,
      content: decodeBase64Utf8(result.content),
      sha: result.sha,
    }
  }

  async readFilesBatch(
    config: RemoteRepositoryConfig,
    files: RemoteMarkdownFile[],
    head: string,
    signal?: AbortSignal,
  ): Promise<CachedMarkdownFile[]> {
    const results: CachedMarkdownFile[] = []
    const concurrency = 4
    for (let index = 0; index < files.length; index += concurrency) {
      const chunk = files.slice(index, index + concurrency)
      const loaded = await Promise.all(chunk.map((file) => this.downloadMarkdown(config, file, head, signal)))
      results.push(...loaded)
    }
    return results
  }

  async downloadMarkdown(
    config: RemoteRepositoryConfig,
    remote: RemoteMarkdownFile,
    head: string,
    signal?: AbortSignal,
  ): Promise<CachedMarkdownFile> {
    const file = await this.readFile(config, remote.path, config.branch, signal)
    const repoKey = repoKeyOf(config)
    return {
      id: `${repoKey}:${remote.path}`,
      repoKey,
      path: remote.path,
      originalPath: remote.path,
      content: file.content,
      baseContent: file.content,
      baseSha: file.sha,
      baseCommit: head,
      status: 'clean',
      updatedAt: Date.now(),
    }
  }

  async downloadMarkdownAtCommit(
    config: RemoteRepositoryConfig,
    path: string,
    commitSha: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const result = await this.request<{ content: string; encoding: string }>(
      config,
      `${repoPath(config)}/contents/${encodePathSegments(path)}?ref=${encodeURIComponent(commitSha)}`,
      { signal },
    )
    if (result.encoding !== 'base64') {
      throw new GitProviderError('该历史版本暂不支持直接打开', {
        code: 'unsupported',
        provider: 'atomgit',
      })
    }
    return decodeBase64Utf8(result.content)
  }

  async listCommits(
    config: RemoteRepositoryConfig,
    branch = config.branch,
    signal?: AbortSignal,
  ): Promise<RemoteRepositoryCommit[]> {
    const result = await this.request<
      Array<{
        sha: string
        commit: {
          message: string
          author?: { name?: string; date?: string; login?: string } | null
          committer?: { name?: string; date?: string } | null
        }
        author?: { login?: string; name?: string } | null
        parents?: Array<{ sha: string }>
      }>
    >(config, `${repoPath(config)}/commits?sha=${encodeURIComponent(branch)}&per_page=80`, { signal })
    return result.map((item) => ({
      sha: item.sha,
      message: item.commit?.message || '',
      author:
        item.author?.login ||
        item.commit?.author?.login ||
        item.author?.name ||
        item.commit?.author?.name ||
        item.commit?.committer?.name ||
        '未知作者',
      date: item.commit?.author?.date || item.commit?.committer?.date || '',
      parents: item.parents?.map((parent) => parent.sha) || [],
    }))
  }

  async listFileCommits(
    config: RemoteRepositoryConfig,
    path: string,
    signal?: AbortSignal,
  ): Promise<RemoteFileCommit[]> {
    const result = await this.request<
      Array<{
        sha: string
        commit: {
          message: string
          author?: { name?: string; date?: string; login?: string } | null
          committer?: { name?: string; date?: string } | null
        }
        author?: { login?: string; name?: string } | null
      }>
    >(
      config,
      `${repoPath(config)}/commits?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(config.branch)}&per_page=50`,
      { signal },
    )
    return result.map((item) => ({
      sha: item.sha,
      message: item.commit?.message || '',
      author:
        item.author?.login ||
        item.commit?.author?.login ||
        item.author?.name ||
        item.commit?.author?.name ||
        item.commit?.committer?.name ||
        '未知作者',
      date: item.commit?.author?.date || item.commit?.committer?.date || '',
    }))
  }

  async getCommitDiff(
    config: RemoteRepositoryConfig,
    commitSha: string,
    signal?: AbortSignal,
  ): Promise<RemoteCommitDiff> {
    // Verified against AtomGit doc: GET /api/v5/repos/{owner}/{repo}/commit/{sha}/diff (singular `commit`!)
    const data = await this.request<unknown>(
      config,
      `${repoPath(config)}/commit/${encodeURIComponent(commitSha)}/diff`,
      { signal },
    )
    if (Array.isArray(data)) {
      return {
        sha: commitSha,
        files: data.map((entry: Record<string, unknown>) => ({
          path: String(entry.new_path || entry.filename || entry.path || ''),
          status: String(entry.status || (entry.new_file ? 'added' : entry.deleted_file ? 'deleted' : 'modified')),
          patch: typeof entry.diff === 'string' ? entry.diff : typeof entry.patch === 'string' ? entry.patch : undefined,
        })),
      }
    }
    return {
      sha: commitSha,
      files: [],
      raw: typeof data === 'string' ? data : JSON.stringify(data),
    }
  }

  async applyFileMutations(
    config: RemoteRepositoryConfig,
    mutations: FileMutationEntry[],
    message: string,
    expectedHead: string,
  ): Promise<PushResult> {
    void config
    void mutations
    void message
    void expectedHead
    throw new GitProviderError(
      'AtomGit 官方 REST API 暂不支持批量原子提交。为保护数据一致性，网页端已将 AtomGit 设为只读模式（可浏览、搜索、查看历史与本地草稿）；如需提交推送，请在桌面端使用“本地 Git”。',
      { code: 'unsupported', provider: 'atomgit' },
    )
  }

  async pushCachedChanges(
    config: RemoteRepositoryConfig,
    files: CachedMarkdownFile[],
  ): Promise<PushResult> {
    void config
    void files
    throw new GitProviderError(
      'AtomGit 官方 REST API 暂不支持批量原子提交。为保护数据一致性，网页端已将 AtomGit 设为只读模式；如需提交推送，请在桌面端使用“本地 Git”。',
      { code: 'unsupported', provider: 'atomgit' },
    )
  }
}
