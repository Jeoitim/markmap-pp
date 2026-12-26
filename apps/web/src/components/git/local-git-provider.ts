import { desktopApi } from '../desktop-api'
import { GitProviderError } from './errors'
import type {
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
  RemoteUser,
} from './types'

export const localGitCapabilities: ProviderCapabilities = {
  id: 'local-git',
  label: '本地 Git',
  stability: 'stable',
  readOnly: false,
  supportsOAuthPkce: false,
  supportsDeviceFlow: false,
  supportsPat: false,
  supportsTokenRefresh: false,
  supportsAtomicBatchCommit: true,
  supportsExpectedHeadCas: true,
  supportsFileLevelCas: false,
  supportsCreateRepository: false,
  supportsRepoList: true,
  supportsCommitDiff: false,
  supportsRemoteHeadCheck: true,
  broadOAuthScope: false,
  webOrigin: 'file://',
  limitationNote: '通过桌面端系统 Git 命令直接读写本地仓库，支持 GitHub、Gitee、AtomGit 等任意标准 Git 远程仓库。',
}

/**
 * Adapter exposing Electron's existing `window.markmapDesktop.localGit` IPC
 * through the unified `GitProvider` contract.
 */
export class LocalGitProvider implements GitProvider {
  readonly id = 'local-git' as const
  readonly capabilities = localGitCapabilities

  private requireDesktop() {
    const desktop = desktopApi()
    if (!desktop) {
      throw new GitProviderError('本地 Git 仅在 markmap++ 桌面版中可用', {
        code: 'unsupported',
        provider: 'local-git',
      })
    }
    return desktop
  }

  private repositoryId(config: RemoteRepositoryConfig): string {
    return config.repo
  }

  async getCurrentUser(): Promise<RemoteUser> {
    return { id: 'local', login: 'local', name: '本地工作区' }
  }

  async listRepositories(_config: RemoteRepositoryConfig, options: ListRepositoriesOptions = {}): Promise<ListRepositoriesResult> {
    const desktop = this.requireDesktop()
    const state = await desktop.localGit.get()
    const query = (options.query || '').trim().toLowerCase()
    const repositories = state.repositories
      .filter((repo) => !query || repo.name.toLowerCase().includes(query) || repo.root.toLowerCase().includes(query))
      .map((repo) => ({
        id: repo.id,
        owner: repo.remoteLabel || 'local',
        repo: repo.id,
        fullName: repo.name,
        defaultBranch: repo.branch || 'HEAD',
        private: true,
        description: repo.root,
        permissions: { push: true, pull: true },
      }))
    return { repositories, hasMore: false, page: options.page || 1 }
  }

  async verifyRepository(config: RemoteRepositoryConfig) {
    const desktop = this.requireDesktop()
    const repo = await desktop.localGit.inspect(this.repositoryId(config))
    return {
      branch: repo.branch || 'HEAD',
      fullName: repo.name,
      defaultBranch: repo.branch || 'HEAD',
      private: true,
    }
  }

  async listBranches(config: RemoteRepositoryConfig): Promise<RemoteBranch[]> {
    const desktop = this.requireDesktop()
    const graph = await desktop.localGit.graph(this.repositoryId(config))
    return graph.branches.map((branch) => ({
      name: branch.name,
      sha: branch.sha,
      protected: false,
      default: branch.current,
    }))
  }

  async getHead(config: RemoteRepositoryConfig): Promise<string> {
    const desktop = this.requireDesktop()
    const repo = await desktop.localGit.inspect(this.repositoryId(config))
    return repo.head
  }

  async checkRemoteHeadChanged(config: RemoteRepositoryConfig, expectedHead: string): Promise<RemoteHeadChangeResult> {
    const currentHead = await this.getHead(config)
    return { changed: currentHead !== expectedHead, expectedHead, currentHead }
  }

  async listFiles(config: RemoteRepositoryConfig): Promise<{ head: string; files: RemoteMarkdownFile[] }> {
    const desktop = this.requireDesktop()
    const repo = await desktop.localGit.inspect(this.repositoryId(config))
    return {
      head: repo.head,
      files: repo.files
        .filter((file) => file.gitStatus !== 'D')
        .map((file) => ({ path: file.path, sha: repo.head, size: file.size })),
    }
  }

  async readFile(config: RemoteRepositoryConfig, path: string): Promise<{ path: string; content: string; sha: string }> {
    const desktop = this.requireDesktop()
    const result = await desktop.localGit.read(this.repositoryId(config), path)
    return { path: result.path, content: result.content, sha: '' }
  }

  async readFilesBatch(config: RemoteRepositoryConfig, files: RemoteMarkdownFile[], head: string): Promise<CachedMarkdownFile[]> {
    return Promise.all(files.map((file) => this.downloadMarkdown(config, file, head)))
  }

  async downloadMarkdown(config: RemoteRepositoryConfig, remote: RemoteMarkdownFile, head: string): Promise<CachedMarkdownFile> {
    const file = await this.readFile(config, remote.path)
    const repoKey = `local-git:${this.repositoryId(config)}`
    return {
      id: `${repoKey}:${remote.path}`,
      repoKey,
      path: remote.path,
      originalPath: remote.path,
      content: file.content,
      baseContent: file.content,
      baseSha: remote.sha,
      baseCommit: head,
      status: 'clean',
      updatedAt: Date.now(),
    }
  }

  async downloadMarkdownAtCommit(config: RemoteRepositoryConfig, path: string, commitSha: string): Promise<string> {
    const desktop = this.requireDesktop()
    const result = await desktop.localGit.readVersion(this.repositoryId(config), path, commitSha)
    return result.content
  }

  async listCommits(config: RemoteRepositoryConfig): Promise<RemoteRepositoryCommit[]> {
    const desktop = this.requireDesktop()
    const graph = await desktop.localGit.graph(this.repositoryId(config))
    return graph.commits.map((commit) => ({
      sha: commit.sha,
      message: commit.message,
      author: commit.author,
      date: commit.date,
      parents: commit.parents,
    }))
  }

  async listFileCommits(config: RemoteRepositoryConfig, path: string): Promise<RemoteFileCommit[]> {
    const desktop = this.requireDesktop()
    const commits = await desktop.localGit.fileHistory(this.repositoryId(config), path)
    return commits.map((commit) => ({
      sha: commit.sha,
      message: commit.message,
      author: commit.author,
      date: commit.date,
    }))
  }

  async getCommitDiff(_config: RemoteRepositoryConfig, commitSha: string): Promise<RemoteCommitDiff> {
    return { sha: commitSha, files: [] }
  }

  async applyFileMutations(
    config: RemoteRepositoryConfig,
    mutations: FileMutationEntry[],
    message: string,
  ): Promise<PushResult> {
    const desktop = this.requireDesktop()
    const id = this.repositoryId(config)
    for (const mutation of mutations) {
      if (mutation.action === 'delete') {
        await desktop.localGit.remove(id, mutation.previousPath || mutation.path, 'file')
      } else if (mutation.action === 'move' && mutation.previousPath) {
        await desktop.localGit.move(id, mutation.previousPath, mutation.path, 'file')
        if (mutation.content !== undefined) await desktop.localGit.write(id, mutation.path, mutation.content)
      } else {
        await desktop.localGit.write(id, mutation.path, mutation.content ?? '')
      }
    }
    const repo = await desktop.localGit.commit(id, message)
    return { commitSha: repo.head, message }
  }

  async pushCachedChanges(config: RemoteRepositoryConfig, files: CachedMarkdownFile[], message?: string): Promise<PushResult> {
    const desktop = this.requireDesktop()
    const id = this.repositoryId(config)
    const repo = await desktop.localGit.commit(
      id,
      message || `docs: update ${files.length} markdown file(s)`,
    )
    if (repo.remoteName && repo.aheadCount > 0) {
      await desktop.localGit.push(id)
    }
    return { commitSha: repo.head, message: message || `docs: update ${files.length} markdown file(s)` }
  }
}
