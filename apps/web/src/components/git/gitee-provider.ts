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
  CreateRepositoryInput,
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
 * Verified directly against Gitee Open API v5.4.93 Swagger
 * (`https://gitee.com/api/v5/swagger_doc.json`):
 * - `POST /api/v5/repos/{owner}/{repo}/commits` supports atomic multi-file
 *   commits (`create` | `update` | `delete` | `move`) with `encoding: 'text' | 'base64'`.
 * - Conflict protection: Gitee exposes per-file `last_commit_id` rather than a
 *   branch-level `expected_head` CAS field, so we verify HEAD immediately before
 *   submitting and attach `last_commit_id` when available.
 * - CORS: `https://gitee.com/api/v5/*` returns `Access-Control-Allow-Origin: *`.
 */
const GITEE_API_BASE = 'https://gitee.com/api/v5'

export const giteeCapabilities: ProviderCapabilities = {
  id: 'gitee',
  label: 'Gitee',
  stability: 'stable',
  readOnly: false,
  supportsOAuthPkce: true,
  supportsDeviceFlow: false,
  supportsPat: true,
  supportsTokenRefresh: true,
  supportsAtomicBatchCommit: true,
  supportsExpectedHeadCas: false,
  supportsFileLevelCas: true,
  supportsCreateRepository: true,
  supportsRepoList: true,
  supportsCommitDiff: true,
  supportsRemoteHeadCheck: true,
  broadOAuthScope: true,
  oauthScopeWarning: 'Gitee OAuth 授权范围（user_info projects）覆盖账号下全部可访问仓库，不等同于单仓库服务端权限隔离；应用内仅操作你选中的仓库。',
  limitationNote: 'Gitee 通过官方 POST /commits 接口支持单次批量提交，但不提供分支级 expected_head 原子锁；同步前会校验远程 HEAD 并尽量携带文件级版本标识。',
  newRepositoryUrl: 'https://gitee.com/projects/new',
  tokenSettingsUrl: 'https://gitee.com/profile/personal_access_tokens/new',
  webOrigin: 'https://gitee.com',
  apiBaseUrl: GITEE_API_BASE,
  oauthAuthorizeUrl: 'https://gitee.com/oauth/authorize',
}

function repoPath(config: Pick<RemoteRepositoryConfig, 'owner' | 'repo'>): string {
  return `/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`
}

export class GiteeProvider implements GitProvider {
  readonly id = 'gitee' as const
  readonly capabilities = giteeCapabilities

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
    const response = await fetch(`${GITEE_API_BASE}${path}`, {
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
        const retry = await fetch(`${GITEE_API_BASE}${path}`, {
          ...init,
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${refreshedToken}`,
            'Content-Type': 'application/json',
            ...init?.headers,
          },
        })
        if (retry.ok) return retry.json() as Promise<T>
        throw await buildHttpProviderError('gitee', 'Gitee', retry)
      } catch (error) {
        if (isGitProviderError(error)) throw error
        throw new GitProviderError('Gitee 登录授权已失效，请重新连接（本地草稿与暂存修改已保留）', {
          code: 'unauthorized',
          provider: 'gitee',
          status: 401,
          requiresReauth: true,
          cause: error,
        })
      }
    }

    if (!response.ok) {
      throw await buildHttpProviderError('gitee', 'Gitee', response, {
        unauthorized: 'Gitee 凭据无效或已过期，请重新授权（本地草稿与暂存修改已保留）',
        forbidden: 'Gitee 拒绝访问，请确认账号或令牌具备 projects 读写权限',
        not_found: '找不到 Gitee 仓库、分支或文件，请检查地址与权限',
        conflict: 'Gitee 远程仓库已发生变化，请刷新后再推送',
      })
    }
    return response.json() as Promise<T>
  }

  async getCurrentUser(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<RemoteUser> {
    const user = await this.request<{
      id: number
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
      page: String(page),
      per_page: String(perPage),
    })
    if (options.query?.trim()) params.set('q', options.query.trim())

    const items = await this.request<
      Array<{
        id: number
        name: string
        path: string
        full_name: string
        default_branch?: string
        private: boolean
        description?: string | null
        html_url?: string
        clone_url?: string
        updated_at?: string
        namespace?: { path?: string }
        permission?: { push?: boolean; pull?: boolean }
      }>
    >(config, `/user/repos?${params.toString()}`, { signal })

    const repositories: RemoteRepositorySummary[] = items.map((item) => {
      const [ownerFromFull = '', repoFromFull = ''] = (item.full_name || '').split('/')
      return {
        id: String(item.id),
        owner: item.namespace?.path || ownerFromFull,
        repo: item.path || repoFromFull || item.name,
        fullName: item.full_name,
        defaultBranch: item.default_branch || 'master',
        private: Boolean(item.private),
        description: item.description || undefined,
        htmlUrl: item.html_url,
        cloneUrl: item.clone_url,
        updatedAt: item.updated_at,
        permissions: item.permission
          ? { push: Boolean(item.permission.push), pull: Boolean(item.permission.pull) }
          : undefined,
      }
    })

    return {
      repositories,
      hasMore: items.length >= perPage,
      page,
    }
  }

  async createRepository(
    config: RemoteRepositoryConfig,
    input: CreateRepositoryInput,
    signal?: AbortSignal,
  ): Promise<RemoteRepositorySummary> {
    const created = await this.request<{
      id: number
      name: string
      path: string
      full_name: string
      default_branch?: string
      private: boolean
      description?: string | null
      html_url?: string
      namespace?: { path?: string }
    }>(config, '/user/repos', {
      method: 'POST',
      body: JSON.stringify({
        name: input.name.trim(),
        description: input.description || 'markmap++ knowledge base',
        private: input.private !== false,
        auto_init: input.autoInit !== false,
      }),
      signal,
    })
    const [ownerFromFull = '', repoFromFull = ''] = (created.full_name || '').split('/')
    return {
      id: String(created.id),
      owner: created.namespace?.path || ownerFromFull || config.owner,
      repo: created.path || repoFromFull || created.name,
      fullName: created.full_name,
      defaultBranch: created.default_branch || 'master',
      private: Boolean(created.private),
      description: created.description || undefined,
      htmlUrl: created.html_url,
      permissions: { push: true, pull: true },
    }
  }

  async verifyRepository(config: RemoteRepositoryConfig, signal?: AbortSignal) {
    const repository = await this.request<{
      default_branch: string
      full_name: string
      private?: boolean
    }>(config, repoPath(config), { signal })
    const branch = config.branch.trim() || repository.default_branch || 'master'
    await this.getHead({ ...config, branch }, signal)
    return {
      branch,
      fullName: repository.full_name,
      defaultBranch: repository.default_branch || 'master',
      private: repository.private,
    }
  }

  async listBranches(config: RemoteRepositoryConfig, signal?: AbortSignal): Promise<RemoteBranch[]> {
    const result = await this.request<
      Array<{ name: string; commit: { sha: string }; protected?: boolean }>
    >(config, `${repoPath(config)}/branches`, { signal })
    return result
      .map((branch) => ({ name: branch.name, sha: branch.commit.sha, protected: Boolean(branch.protected) }))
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
    const result = await this.request<{
      tree: Array<{ path: string; type: string; sha: string; size?: number }>
      truncated?: boolean
    }>(config, `${repoPath(config)}/git/trees/${encodeURIComponent(head)}?recursive=1`, { signal })
    if (result.truncated) {
      throw new GitProviderError('仓库文件列表过大，Gitee 返回了不完整结果', {
        code: 'validation',
        provider: 'gitee',
      })
    }
    const files = (result.tree || [])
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
      throw new GitProviderError('该 Gitee 文件暂不支持直接缓存', {
        code: 'unsupported',
        provider: 'gitee',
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
        provider: 'gitee',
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
        author?: { login?: string; name?: string } | null
        parents?: Array<{ sha: string }>
      }>
    >(config, `${repoPath(config)}/commits?sha=${encodeURIComponent(branch)}&per_page=80`, { signal })
    return result.map((item) => ({
      sha: item.sha,
      message: item.commit.message,
      author: item.author?.login || item.author?.name || item.commit.author?.name || item.commit.committer?.name || '未知作者',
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
        author?: { login?: string; name?: string } | null
      }>
    >(
      config,
      `${repoPath(config)}/commits?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(config.branch)}&per_page=50`,
      { signal },
    )
    return result.map((item) => ({
      sha: item.sha,
      message: item.commit.message,
      author: item.author?.login || item.author?.name || item.commit.author?.name || item.commit.committer?.name || '未知作者',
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
      throw new GitProviderError('没有需要推送的修改', { code: 'validation', provider: 'gitee' })
    }
    // Pre-flight remote HEAD check because Gitee's POST /commits does not accept expected_head CAS.
    const head = await this.getHead(config, signal)
    if (head !== expectedHead) {
      throw new GitProviderError('远程分支在缓存后已有新提交。为避免覆盖其他设备的修改，请刷新仓库并重新下载相关文件。', {
        code: 'conflict',
        provider: 'gitee',
      })
    }

    const actions = mutations.map((mutation) => {
      if (mutation.action === 'delete') {
        return {
          action: 'delete',
          path: mutation.previousPath || mutation.path,
          ...(mutation.baseCommit ? { last_commit_id: mutation.baseCommit } : {}),
        }
      }
      if (mutation.action === 'move' && mutation.previousPath) {
        return {
          action: 'move',
          path: mutation.path,
          previous_path: mutation.previousPath,
          content: mutation.content ?? '',
          encoding: 'text',
          ...(mutation.baseCommit ? { last_commit_id: mutation.baseCommit } : {}),
        }
      }
      if (mutation.action === 'create') {
        return {
          action: 'create',
          path: mutation.path,
          content: mutation.content ?? '',
          encoding: 'text',
        }
      }
      return {
        action: 'update',
        path: mutation.path,
        content: mutation.content ?? '',
        encoding: 'text',
        ...(mutation.baseCommit ? { last_commit_id: mutation.baseCommit } : {}),
      }
    })

    const commit = await this.request<{ sha: string }>(config, `${repoPath(config)}/commits`, {
      method: 'POST',
      body: JSON.stringify({
        branch: config.branch,
        message,
        actions,
      }),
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
      throw new GitProviderError('没有需要推送的修改', { code: 'validation', provider: 'gitee' })
    }
    const baseCommits = new Set(changed.map((file) => file.baseCommit))
    if (baseCommits.size !== 1) {
      throw new GitProviderError('远程分支在缓存后已有新提交。为避免覆盖其他设备的修改，请刷新仓库并重新下载相关文件。', {
        code: 'conflict',
        provider: 'gitee',
      })
    }
    const expectedHead = changed[0].baseCommit
    const mutations: FileMutationEntry[] = changed.map((file) => {
      if (file.status === 'deleted') {
        return { action: 'delete', path: file.originalPath, previousPath: file.originalPath, baseCommit: file.baseCommit }
      }
      if (file.status === 'renamed' && file.originalPath !== file.path) {
        return { action: 'move', path: file.path, previousPath: file.originalPath, content: file.content, baseCommit: file.baseCommit }
      }
      if (file.status === 'added') {
        return { action: 'create', path: file.path, content: file.content }
      }
      return { action: 'update', path: file.path, content: file.content, baseCommit: file.baseCommit }
    })
    const message = customMessage?.trim() || generateCommitMessage(changed)
    return this.applyFileMutations(config, mutations, message, expectedHead, signal)
  }
}
