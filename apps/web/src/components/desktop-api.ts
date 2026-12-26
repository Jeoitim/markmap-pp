export interface DesktopOpenedFile {
  id: string
  name: string
  path: string
  content: string
}

export interface DesktopAppInfo {
  appVersion: string
  electronVersion: string
  platform: string
  arch: string
  packaged: boolean
}

export interface DesktopLocalGitFile {
  path: string
  size: number
  updatedAt: number
  gitStatus: 'M' | 'A' | 'D' | 'R' | 'U' | '?' | null
}

export interface DesktopLocalGitBranch {
  name: string
  sha: string
  current: boolean
  remote: boolean
  upstream: string | null
}

export interface DesktopLocalGitCommit {
  sha: string
  parents: string[]
  author: string
  date: string
  message: string
  refs: string[]
}

export interface DesktopLocalGitGraph {
  branches: DesktopLocalGitBranch[]
  commits: DesktopLocalGitCommit[]
}

export interface DesktopLocalGitRepository {
  id: string
  name: string
  root: string
  isGitRepository: boolean
  branch: string
  head: string
  changedCount: number
  markdownChangedCount: number
  remoteName: string | null
  remoteLabel: string | null
  upstream: string | null
  aheadCount: number
  behindCount: number
  files: DesktopLocalGitFile[]
  folders: string[]
  lastOpenedAt: number
}

export interface DesktopLocalGitState {
  activeId: string | null
  repositories: DesktopLocalGitRepository[]
}

export interface MarkmapDesktopApi {
  getAppInfo(): Promise<DesktopAppInfo>
  setNativeTheme(theme: 'dark' | 'light' | 'system'): Promise<{ shouldUseDarkColors: boolean }>
  setTitleBarMaterial(enabled: boolean): Promise<boolean>
  onNativeThemeChanged(listener: (state: { shouldUseDarkColors: boolean; themeSource: 'dark' | 'light' | 'system' }) => void): () => void
  openExternal(url: string): Promise<boolean>
  openMarkdown(): Promise<DesktopOpenedFile | null>
  saveOpenedMarkdown(id: string, content: string): Promise<DesktopOpenedFile>
  saveFile(request: { suggestedName: string; mimeType: string; bytes: Uint8Array }): Promise<{ canceled: boolean; path?: string }>
  savePdf(request: { suggestedName: string; html: string; width: number; height: number; pageSize?: 'A4' }): Promise<{ canceled: boolean; path?: string }>
  onOpenedMarkdown(listener: (file: DesktopOpenedFile) => void): () => void
  windowControl: {
    requestClose(): Promise<boolean>
    close(): Promise<boolean>
    minimize(): Promise<boolean>
    toggleMaximize(): Promise<boolean>
    getMaximized(): Promise<boolean>
    onMaximizedChanged(listener: (maximized: boolean) => void): () => void
    onCloseRequested(listener: () => void): () => void
  }
  localGit: {
    get(): Promise<DesktopLocalGitState>
    open(): Promise<DesktopLocalGitState | null>
    select(id: string): Promise<DesktopLocalGitState>
    forget(id: string): Promise<DesktopLocalGitState>
    read(id: string, relativePath: string): Promise<{ path: string; content: string }>
    history(id: string, relativePaths: string[]): Promise<string>
    fileHistory(id: string, relativePath: string): Promise<DesktopLocalGitCommit[]>
    readVersion(id: string, relativePath: string, commitSha: string): Promise<{ path: string; commitSha: string; content: string }>
    write(id: string, relativePath: string, content: string, guard?: { expected: string | null; branch?: string }): Promise<{ path: string; repository: DesktopLocalGitRepository }>
    create(id: string, relativePath: string, kind: 'file' | 'folder', content: string): Promise<DesktopLocalGitRepository>
    inspect(id: string): Promise<DesktopLocalGitRepository>
    watch(id: string | null): Promise<boolean>
    onChanged(listener: (id: string) => void): () => void
    refresh(id: string): Promise<DesktopLocalGitRepository>
    sync(id: string): Promise<DesktopLocalGitRepository>
    move(id: string, sourcePath: string, destinationPath: string, kind: 'file' | 'folder'): Promise<void>
    remove(id: string, relativePath: string, kind: 'file' | 'folder'): Promise<DesktopLocalGitRepository>
    discard(id: string): Promise<DesktopLocalGitRepository>
    discardFile(id: string, relativePath: string): Promise<DesktopLocalGitRepository>
    graph(id: string): Promise<DesktopLocalGitGraph>
    switchBranch(id: string, branch: string, remote?: boolean): Promise<DesktopLocalGitRepository>
    commit(id: string, message: string, scope?: { branch: string; files: { path: string; content: string }[] }): Promise<DesktopLocalGitRepository>
    push(id: string): Promise<DesktopLocalGitRepository>
  }
  secureCache: {
    get(key: string): Promise<string | null>
    set(key: string, value: string): Promise<void>
    remove(key: string): Promise<void>
  }
  gitAuth?: {
    startGitHubDeviceFlow(clientId: string): Promise<{
      deviceCode: string
      userCode: string
      verificationUri: string
      verificationUriComplete?: string
      expiresIn: number
      interval: number
    }>
    pollGitHubDeviceToken(clientId: string, deviceCode: string): Promise<Record<string, unknown>>
    refreshGitHubDeviceToken(clientId: string, refreshToken: string): Promise<Record<string, unknown>>
    startOAuthFlow?(request: {
      provider: 'github' | 'gitee' | 'atomgit'
      authorizeUrl: string
      state: string
    }): Promise<boolean>
    cancelOAuthFlow?(state?: string): Promise<boolean>
    onOAuthCallback?(listener: (payload: {
      code?: string
      state: string
      provider?: 'github' | 'gitee' | 'atomgit'
      error?: string
      error_description?: string
      installation_id?: string
    }) => void): () => void
  }
  updates: {
    getState(): Promise<{
      status: string
      currentVersion: string
      availableVersion?: string
      message?: string
    }>
    check(): Promise<{
      status: string
      currentVersion: string
      availableVersion?: string
      message?: string
    }>
    install(): Promise<boolean>
    onStateChanged(listener: (state: { status: string; currentVersion: string; availableVersion?: string; message?: string }) => void): () => void
  }
}

declare global {
  interface Window {
    markmapDesktop?: MarkmapDesktopApi
  }
}

export function desktopApi() {
  return window.markmapDesktop
}

export async function saveBlob(blob: Blob, suggestedName: string) {
  const desktop = desktopApi()
  if (desktop) {
    return desktop.saveFile({
      suggestedName,
      mimeType: blob.type || 'application/octet-stream',
      bytes: new Uint8Array(await blob.arrayBuffer()),
    })
  }
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = suggestedName
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return { canceled: false }
}
