import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopAppInfo, DesktopDeviceCodeResponse, DesktopLocalGitCommit, DesktopLocalGitGraph, DesktopLocalGitRepository, DesktopLocalGitState, DesktopOAuthCallbackPayload, DesktopOpenedFile, DesktopPdfRequest, DesktopSaveRequest, DesktopSaveResult, DesktopStartOAuthRequest, DesktopUpdateState } from '../shared/contracts.js'

const desktopChannels = {
  appInfo: 'desktop:app-info',
  setNativeTheme: 'desktop:set-native-theme',
  setTitleBarMaterial: 'desktop:set-title-bar-material',
  nativeThemeChanged: 'desktop:native-theme-changed',
  openExternal: 'desktop:open-external',
  openMarkdown: 'desktop:open-markdown',
  openedMarkdown: 'desktop:opened-markdown',
  saveOpenedMarkdown: 'desktop:save-opened-markdown',
  saveFile: 'desktop:save-file',
  savePdf: 'desktop:save-pdf',
  windowCloseRequested: 'desktop:window-close-requested',
  windowRequestClose: 'desktop:window-request-close',
  windowClose: 'desktop:window-close',
  windowMinimize: 'desktop:window-minimize',
  windowToggleMaximize: 'desktop:window-toggle-maximize',
  windowGetMaximized: 'desktop:window-get-maximized',
  windowMaximizedChanged: 'desktop:window-maximized-changed',
  localGitGet: 'desktop:local-git-get',
  localGitOpen: 'desktop:local-git-open',
  localGitSelect: 'desktop:local-git-select',
  localGitForget: 'desktop:local-git-forget',
  localGitRead: 'desktop:local-git-read',
  localGitHistory: 'desktop:local-git-history',
  localGitFileHistory: 'desktop:local-git-file-history',
  localGitReadVersion: 'desktop:local-git-read-version',
  localGitWrite: 'desktop:local-git-write',
  localGitCreate: 'desktop:local-git-create',
  localGitInspect: 'desktop:local-git-inspect',
  localGitWatch: 'desktop:local-git-watch',
  localGitChanged: 'desktop:local-git-changed',
  localGitRefresh: 'desktop:local-git-refresh',
  localGitSync: 'desktop:local-git-sync',
  localGitMove: 'desktop:local-git-move',
  localGitRemove: 'desktop:local-git-remove',
  localGitDiscard: 'desktop:local-git-discard',
  localGitDiscardFile: 'desktop:local-git-discard-file',
  localGitGraph: 'desktop:local-git-graph',
  localGitSwitchBranch: 'desktop:local-git-switch-branch',
  localGitCommit: 'desktop:local-git-commit',
  localGitPush: 'desktop:local-git-push',
  secureCacheGet: 'desktop:secure-cache-get',
  secureCacheSet: 'desktop:secure-cache-set',
  secureCacheRemove: 'desktop:secure-cache-remove',
  gitAuthDeviceStart: 'desktop:git-auth-device-start',
  gitAuthDevicePoll: 'desktop:git-auth-device-poll',
  gitAuthDeviceRefresh: 'desktop:git-auth-device-refresh',
  gitAuthOAuthStart: 'desktop:git-auth-oauth-start',
  gitAuthOAuthCancel: 'desktop:git-auth-oauth-cancel',
  gitAuthOAuthCallback: 'desktop:git-auth-oauth-callback',
  updateGetState: 'desktop:update-get-state',
  updateCheck: 'desktop:update-check',
  updateInstall: 'desktop:update-install',
  updateStateChanged: 'desktop:update-state-changed',
} as const

const api = {
  getAppInfo: () => ipcRenderer.invoke(desktopChannels.appInfo) as Promise<DesktopAppInfo>,
  setNativeTheme: (theme: 'dark' | 'light' | 'system') => ipcRenderer.invoke(desktopChannels.setNativeTheme, theme) as Promise<{ shouldUseDarkColors: boolean }>,
  setTitleBarMaterial: (enabled: boolean) => ipcRenderer.invoke(desktopChannels.setTitleBarMaterial, enabled) as Promise<boolean>,
  onNativeThemeChanged: (listener: (state: { shouldUseDarkColors: boolean; themeSource: 'dark' | 'light' | 'system' }) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: { shouldUseDarkColors: boolean; themeSource: 'dark' | 'light' | 'system' }) => listener(state)
    ipcRenderer.on(desktopChannels.nativeThemeChanged, handler)
    return () => ipcRenderer.removeListener(desktopChannels.nativeThemeChanged, handler)
  },
  openExternal: (url: string) => ipcRenderer.invoke(desktopChannels.openExternal, url) as Promise<boolean>,
  openMarkdown: () => ipcRenderer.invoke(desktopChannels.openMarkdown) as Promise<DesktopOpenedFile | null>,
  saveOpenedMarkdown: (id: string, content: string) => ipcRenderer.invoke(desktopChannels.saveOpenedMarkdown, id, content) as Promise<DesktopOpenedFile>,
  saveFile: (request: DesktopSaveRequest) => ipcRenderer.invoke(desktopChannels.saveFile, request) as Promise<DesktopSaveResult>,
  savePdf: (request: DesktopPdfRequest) => ipcRenderer.invoke(desktopChannels.savePdf, request) as Promise<DesktopSaveResult>,
  onOpenedMarkdown: (listener: (file: DesktopOpenedFile) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, file: DesktopOpenedFile) => listener(file)
    ipcRenderer.on(desktopChannels.openedMarkdown, handler)
    return () => ipcRenderer.removeListener(desktopChannels.openedMarkdown, handler)
  },
  windowControl: {
    requestClose: () => ipcRenderer.invoke(desktopChannels.windowRequestClose) as Promise<boolean>,
    close: () => ipcRenderer.invoke(desktopChannels.windowClose) as Promise<boolean>,
    minimize: () => ipcRenderer.invoke(desktopChannels.windowMinimize) as Promise<boolean>,
    toggleMaximize: () => ipcRenderer.invoke(desktopChannels.windowToggleMaximize) as Promise<boolean>,
    getMaximized: () => ipcRenderer.invoke(desktopChannels.windowGetMaximized) as Promise<boolean>,
    onMaximizedChanged: (listener: (maximized: boolean) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, maximized: boolean) => listener(maximized)
      ipcRenderer.on(desktopChannels.windowMaximizedChanged, handler)
      return () => ipcRenderer.removeListener(desktopChannels.windowMaximizedChanged, handler)
    },
    onCloseRequested: (listener: () => void) => {
      const handler = () => listener()
      ipcRenderer.on(desktopChannels.windowCloseRequested, handler)
      return () => ipcRenderer.removeListener(desktopChannels.windowCloseRequested, handler)
    },
  },
  localGit: {
    get: () => ipcRenderer.invoke(desktopChannels.localGitGet) as Promise<DesktopLocalGitState>,
    open: () => ipcRenderer.invoke(desktopChannels.localGitOpen) as Promise<DesktopLocalGitState | null>,
    select: (id: string) => ipcRenderer.invoke(desktopChannels.localGitSelect, id) as Promise<DesktopLocalGitState>,
    forget: (id: string) => ipcRenderer.invoke(desktopChannels.localGitForget, id) as Promise<DesktopLocalGitState>,
    read: (id: string, relativePath: string) => ipcRenderer.invoke(desktopChannels.localGitRead, id, relativePath) as Promise<{ path: string; content: string }>,
    history: (id: string, relativePaths: string[]) => ipcRenderer.invoke(desktopChannels.localGitHistory, id, relativePaths) as Promise<string>,
    fileHistory: (id: string, relativePath: string) => ipcRenderer.invoke(desktopChannels.localGitFileHistory, id, relativePath) as Promise<DesktopLocalGitCommit[]>,
    readVersion: (id: string, relativePath: string, commitSha: string) => ipcRenderer.invoke(desktopChannels.localGitReadVersion, id, relativePath, commitSha) as Promise<{ path: string; commitSha: string; content: string }>,
    write: (id: string, relativePath: string, content: string, guard?: { expected: string | null; branch?: string }) => ipcRenderer.invoke(desktopChannels.localGitWrite, id, relativePath, content, guard) as Promise<{ path: string; repository: DesktopLocalGitRepository }>,
    create: (id: string, relativePath: string, kind: 'file' | 'folder', content: string) => ipcRenderer.invoke(desktopChannels.localGitCreate, id, relativePath, kind, content) as Promise<DesktopLocalGitRepository>,
    inspect: (id: string) => ipcRenderer.invoke(desktopChannels.localGitInspect, id) as Promise<DesktopLocalGitRepository>,
    watch: (id: string | null) => ipcRenderer.invoke(desktopChannels.localGitWatch, id) as Promise<boolean>,
    onChanged: (listener: (id: string) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, id: string) => listener(id)
      ipcRenderer.on(desktopChannels.localGitChanged, handler)
      return () => ipcRenderer.removeListener(desktopChannels.localGitChanged, handler)
    },
    refresh: (id: string) => ipcRenderer.invoke(desktopChannels.localGitRefresh, id) as Promise<DesktopLocalGitRepository>,
    sync: (id: string) => ipcRenderer.invoke(desktopChannels.localGitSync, id) as Promise<DesktopLocalGitRepository>,
    move: (id: string, sourcePath: string, destinationPath: string, kind: 'file' | 'folder') => ipcRenderer.invoke(desktopChannels.localGitMove, id, sourcePath, destinationPath, kind) as Promise<void>,
    remove: (id: string, relativePath: string, kind: 'file' | 'folder') => ipcRenderer.invoke(desktopChannels.localGitRemove, id, relativePath, kind) as Promise<DesktopLocalGitRepository>,
    discard: (id: string) => ipcRenderer.invoke(desktopChannels.localGitDiscard, id) as Promise<DesktopLocalGitRepository>,
    discardFile: (id: string, relativePath: string) => ipcRenderer.invoke(desktopChannels.localGitDiscardFile, id, relativePath) as Promise<DesktopLocalGitRepository>,
    graph: (id: string) => ipcRenderer.invoke(desktopChannels.localGitGraph, id) as Promise<DesktopLocalGitGraph>,
    switchBranch: (id: string, branch: string, remote?: boolean) => ipcRenderer.invoke(desktopChannels.localGitSwitchBranch, id, branch, remote) as Promise<DesktopLocalGitRepository>,
    commit: (id: string, message: string, scope?: { branch: string; files: { path: string; content: string }[] }) => ipcRenderer.invoke(desktopChannels.localGitCommit, id, message, scope) as Promise<DesktopLocalGitRepository>,
    push: (id: string) => ipcRenderer.invoke(desktopChannels.localGitPush, id) as Promise<DesktopLocalGitRepository>,
  },
  secureCache: {
    get: (key: string) => ipcRenderer.invoke(desktopChannels.secureCacheGet, key) as Promise<string | null>,
    set: (key: string, value: string) => ipcRenderer.invoke(desktopChannels.secureCacheSet, key, value) as Promise<void>,
    remove: (key: string) => ipcRenderer.invoke(desktopChannels.secureCacheRemove, key) as Promise<void>,
  },
  gitAuth: {
    startGitHubDeviceFlow: (clientId: string) => ipcRenderer.invoke(desktopChannels.gitAuthDeviceStart, clientId) as Promise<DesktopDeviceCodeResponse>,
    pollGitHubDeviceToken: (clientId: string, deviceCode: string) => ipcRenderer.invoke(desktopChannels.gitAuthDevicePoll, clientId, deviceCode) as Promise<Record<string, unknown>>,
    refreshGitHubDeviceToken: (clientId: string, refreshToken: string) => ipcRenderer.invoke(desktopChannels.gitAuthDeviceRefresh, clientId, refreshToken) as Promise<Record<string, unknown>>,
    startOAuthFlow: (request: DesktopStartOAuthRequest) => ipcRenderer.invoke(desktopChannels.gitAuthOAuthStart, request) as Promise<boolean>,
    cancelOAuthFlow: (state?: string) => ipcRenderer.invoke(desktopChannels.gitAuthOAuthCancel, state) as Promise<boolean>,
    onOAuthCallback: (listener: (payload: DesktopOAuthCallbackPayload) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, payload: DesktopOAuthCallbackPayload) => listener(payload)
      ipcRenderer.on(desktopChannels.gitAuthOAuthCallback, handler)
      return () => ipcRenderer.removeListener(desktopChannels.gitAuthOAuthCallback, handler)
    },
  },
  updates: {
    getState: () => ipcRenderer.invoke(desktopChannels.updateGetState) as Promise<DesktopUpdateState>,
    check: () => ipcRenderer.invoke(desktopChannels.updateCheck) as Promise<DesktopUpdateState>,
    install: () => ipcRenderer.invoke(desktopChannels.updateInstall) as Promise<boolean>,
    onStateChanged: (listener: (state: DesktopUpdateState) => void) => {
      const handler = (_event: Electron.IpcRendererEvent, state: DesktopUpdateState) => listener(state)
      ipcRenderer.on(desktopChannels.updateStateChanged, handler)
      return () => ipcRenderer.removeListener(desktopChannels.updateStateChanged, handler)
    },
  },
}

contextBridge.exposeInMainWorld('markmapDesktop', api)
