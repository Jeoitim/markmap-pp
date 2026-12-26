import { githubAppInstallUrl } from './config'
import {
  decodeBase64Utf8,
  encodePathSegments,
  generateCommitMessage,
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

const GITHUB_API_BASE = 'https://api.github.com'

export const githubCapabilities: ProviderCapabilities = {
  id: 'github',
  label: 'GitHub',
  stability: 'stable',
  readOnly: false,
  supportsOAuthPkce: true,
  supportsDeviceFlow: true,
  supportsPat: true,
  supportsTokenRefresh: true,
  supportsAtomicBatchCommit: true,
  supportsExpectedHeadCas: true,
  supportsFileLevelCas: false,
  supportsCreateRepository: false,
  supportsRepoList: true,
  supportsCommitDiff: true,
  supportsRemoteHeadCheck: true,
  broadOAuthScope: false,
  newRepositoryUrl: 'https://github.com/new',
  get appManageUrl() {
    return githubAppInstallUrl()
  },
  tokenSettingsUrl: 'https://github.com/settings/personal-access-tokens/new',
  webOrigin: 'https://github.com',
  apiBaseUrl: GITHUB_API_BASE,
  oauthAuthorizeUrl: 'https://github.com/login/oauth/authorize',
  limitationNote: 'GitHub App 遵循最小权限原则（Metadata 只读，Contents 读写），创建新仓库请前往 GitHub 页面完成后刷新列表。',
}

function repoPath(config: Pick<RemoteRepositoryConfig, 'owner' | 'repo'>): string {
  return `/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`
}

export class GitHubProvider implements GitProvider {
  readonly id = 'github' as const
  readonly capabilities = githubCapabilities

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
    const response = await fetch(`${GITHUB_API_BASE}${path}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        ...init?.headers,
      },
    })

    // Lazy retry once on 401 when using refreshable OAuth/Device tokens.
    if (response.status === 401 && allowRetryOn401 && config.authMethod !== 'pat') {
      try {
        const refreshedToken = await this.authProvider.getValidToken(config, {
          forceRefresh: true,
          signal: init?.signal || undefined,
        })
        const retry = await fetch(`${GITHUB_API_BASE}${path}`, {
          ...init,
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${refreshedToken}`,
            'X-GitHub-Api-Version': '2022-11-28',
            'Content-Type': 'application/json',
            ...init?.headers,
          },
        })
        if (retry.ok) return retry.json() as Promise<T>
        throw await buildHttpProviderError('github', 'GitHub', retry)
      } catch (error) {
        if (isGitProviderError(error)) throw error
        throw new GitProviderError('GitHub 登录授权已失效，请重新连接（本地草稿与暂存修改已保留）', {
          code: 'unauthorized',
          provider: 'github',
          status: 401,
          requiresReauth: true,
          cause: error,
        })
      }
    }

    if (!response.ok) {
      throw await buildHttpProviderError('github', 'GitHub', response, {
        unauthorized: 'GitHub 凭据无效或已过期，请重新授权（本地草稿与暂存修改已保留）',
        forbidden: 'GitHub 拒绝访问，请确认账号或令牌具有 Contents 读写权限',
        not_found: '找不到仓库、分支或文件，请检查绑定信息与授权范围',
        conflict: '远程仓库已发生变化，请刷新后再推送',
      })
    }
    return response.json() as Promise<T>
  }

  async getCurrentUser(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<RemoteUser> {
    const user = await this.request<{
      id: number
      login: string
      name?: string | null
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
    const items = await this.request<
      Array<{
        id: number
        name: string
        full_name: string
        default_branch: string
        private: boolean
        description?: string | null
        html_url?: string
        clone_url?: string
        updated_at?: string
        owner: { login: string }
        permissions?: { push?: boolean; pull?: boolean }
      }>
    >(config, `/user/repos?sort=updated&per_page=${perPage}&page=${page}`, { signal })

    const query = (options.query || '').trim().toLowerCase()
    const repositories: RemoteRepositorySummary[] = items
      .filter((item) => !query || item.full_name.toLowerCase().includes(query) || (item.description || '').toLowerCase().includes(query))
      .map((item) => ({
        id: String(item.id),
        owner: item.owner.login,
        repo: item.name,
        fullName: item.full_name,
        defaultBranch: item.default_branch || 'main',
        private: Boolean(item.private),
        description: item.description || undefined,
        htmlUrl: item.html_url,
        cloneUrl: item.clone_url,
        updatedAt: item.updated_at,
        permissions: item.permissions
          ? { push: Boolean(item.permissions.push), pull: Boolean(item.permissions.pull) }
          : undefined,
      }))

    return {
      repositories,
      hasMore: items.length >= perPage,
      page,
    }
  }

  async verifyRepository(config: RemoteRepositoryConfig, signal?: AbortSignal) {
    const repository = await this.request<{
      default_branch: string
      full_name: string
      private?: boolean
    }>(config, repoPath(config), { signal })
    const branch = config.branch.trim() || repository.default_branch
    await this.getHead({ ...config, branch }, signal)
    return {
      branch,
      fullName: repository.full_name,
      defaultBranch: repository.default_branch,
      private: repository.private,
    }
  }

  async listBranches(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<RemoteBranch[]> {
    const result = await this.request<
      Array<{ name: string; commit: { sha: string }; protected: boolean }>
    >(config, `${repoPath(config)}/branches?per_page=100`, { signal })
    return result
      .map((branch) => ({ name: branch.name, sha: branch.commit.sha, protected: branch.protected }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async getHead(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<string> {
    const result = await this.request<{ object: { sha: string } }>(
      config,
      `${repoPath(config)}/git/ref/heads/${encodePathSegments(config.branch)}`,
      { signal },
    )
    return result.object.sha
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
    const commit = await this.request<{ tree: { sha: string } }>(
      config,
      `${repoPath(config)}/git/commits/${encodeURIComponent(head)}`,
      { signal },
    )
    const result = await this.request<{
      tree: Array<{ path: string; type: string; sha: string; size?: number }>
      truncated: boolean
    }>(config, `${repoPath(config)}/git/trees/${encodeURIComponent(commit.tree.sha)}?recursive=1`, { signal })
    if (result.truncated) {
      throw new GitProviderError('仓库文件列表过大，GitHub 返回了不完整结果', {
        code: 'validation',
        provider: 'github',
      })
    }
    const files = result.tree
      .filter((item) => item.type === 'blob' && isSupportedDocumentPath(item.path))
      .map((item) => ({ path: item.path, sha: item.sha, size: item.size || 0 }))
      .sort((a, b) => a.path.localeCompare(b.path))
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
      throw new GitProviderError('该 Markdown 文件暂不支持直接缓存', {
        code: 'unsupported',
        provider: 'github',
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
        provider: 'github',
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
          author?: { name?: string; date?: string } | null
          committer?: { name?: string; date?: string } | null
        }
        author?: { login?: string } | null
        parents?: Array<{ sha: string }>
      }>
    >(config, `${repoPath(config)}/commits?sha=${encodeURIComponent(branch)}&per_page=80`, { signal })
    return result.map((item) => ({
      sha: item.sha,
      message: item.commit.message,
      author: item.author?.login || item.commit.author?.name || item.commit.committer?.name || '未知作者',
      date: item.commit.author?.date || item.commit.committer?.date || '',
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
          author?: { name?: string; date?: string } | null
          committer?: { name?: string; date?: string } | null
        }
        author?: { login?: string } | null
      }>
    >(
      config,
      `${repoPath(config)}/commits?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(config.branch)}&per_page=50`,
      { signal },
    )
    return result.map((item) => ({
      sha: item.sha,
      message: item.commit.message,
      author: item.author?.login || item.commit.author?.name || item.commit.committer?.name || '未知作者',
      date: item.commit.author?.date || item.commit.committer?.date || '',
    }))
  }

  async getCommitDiff(
    config: RemoteRepositoryConfig,
    commitSha: string,
    signal?: AbortSignal,
  ): Promise<RemoteCommitDiff> {
    const result = await this.request<{
      sha: string
      files?: Array<{
        filename: string
        status: string
        patch?: string
        additions?: number
        deletions?: number
      }>
    }>(config, `${repoPath(config)}/commits/${encodeURIComponent(commitSha)}`, { signal })
    return {
      sha: result.sha,
      files: (result.files || []).map((file) => ({
        path: file.filename,
        status: file.status,
        patch: file.patch,
        additions: file.additions,
        deletions: file.deletions,
      })),
    }
  }

  async applyFileMutations(
    config: RemoteRepositoryConfig,
    mutations: FileMutationEntry[],
    message: string,
    expectedHead: string,
    signal?: AbortSignal,
  ): Promise<PushResult> {
    if (!mutations.length) {
      throw new GitProviderError('没有需要推送的修改', { code: 'validation', provider: 'github' })
    }
    const head = await this.getHead(config, signal)
    if (head !== expectedHead) {
      throw new GitProviderError('远程分支在缓存后已有新提交。为避免覆盖其他设备的修改，请刷新仓库并重新下载相关文件。', {
        code: 'conflict',
        provider: 'github',
      })
    }

    const baseCommit = await this.request<{ tree: { sha: string } }>(
      config,
      `${repoPath(config)}/git/commits/${head}`,
      { signal },
    )
    const entries: Array<{ path: string; mode: '100644'; type: 'blob'; content?: string; sha?: null }> = []
    for (const mutation of mutations) {
      if (mutation.action === 'delete') {
        entries.push({ path: mutation.previousPath || mutation.path, mode: '100644', type: 'blob', sha: null })
        continue
      }
      if (mutation.action === 'move' && mutation.previousPath && mutation.previousPath !== mutation.path) {
        entries.push({ path: mutation.previousPath, mode: '100644', type: 'blob', sha: null })
      }
      entries.push({ path: mutation.path, mode: '100644', type: 'blob', content: mutation.content ?? '' })
    }

    const tree = await this.request<{ sha: string }>(config, `${repoPath(config)}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({ base_tree: baseCommit.tree.sha, tree: entries }),
      signal,
    })
    const commit = await this.request<{ sha: string }>(config, `${repoPath(config)}/git/commits`, {
      method: 'POST',
      body: JSON.stringify({ message, tree: tree.sha, parents: [head] }),
      signal,
    })
    await this.request(config, `${repoPath(config)}/git/refs/heads/${encodePathSegments(config.branch)}`, {
      method: 'PATCH',
      body: JSON.stringify({ sha: commit.sha, force: false }),
      signal,
    })
    return { commitSha: commit.sha, message }
  }

  async pushCachedChanges(
    config: RemoteRepositoryConfig,
    files: CachedMarkdownFile[],
    customMessage?: string,
    signal?: AbortSignal,
  ): Promise<PushResult> {
    const changed = files.filter((file) => file.status !== 'clean')
    if (!changed.length) {
      throw new GitProviderError('没有需要推送的修改', { code: 'validation', provider: 'github' })
    }
    const baseCommits = new Set(changed.map((file) => file.baseCommit))
    if (baseCommits.size !== 1) {
      throw new GitProviderError('远程分支在缓存后已有新提交。为避免覆盖其他设备的修改，请刷新仓库并重新下载相关文件。', {
        code: 'conflict',
        provider: 'github',
      })
    }
    const expectedHead = changed[0].baseCommit
    const mutations: FileMutationEntry[] = changed.map((file) => {
      if (file.status === 'deleted') {
        return { action: 'delete', path: file.originalPath, previousPath: file.originalPath, baseSha: file.baseSha, baseCommit: file.baseCommit }
      }
      if (file.status === 'renamed' && file.originalPath !== file.path) {
        return { action: 'move', path: file.path, previousPath: file.originalPath, content: file.content, baseSha: file.baseSha, baseCommit: file.baseCommit }
      }
      if (file.status === 'added') {
        return { action: 'create', path: file.path, content: file.content, baseCommit: file.baseCommit }
      }
      return { action: 'update', path: file.path, content: file.content, baseSha: file.baseSha, baseCommit: file.baseCommit }
    })
    const message = customMessage?.trim() || generateCommitMessage(changed)
    return this.applyFileMutations(config, mutations, message, expectedHead, signal)
  }
}
