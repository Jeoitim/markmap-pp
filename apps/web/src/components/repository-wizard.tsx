import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { desktopApi } from './desktop-api'
import {
  ALL_PROVIDER_CAPABILITIES,
  clearPendingOAuthSession,
  createOAuthAuthorizeUrl,
  getGitProvider,
  getProviderCapabilities,
  githubAppInstallUrl,
  isGitHubDeviceFlowAvailable,
  isOAuthPkceConfigured,
  makeCredentialKey,
  parseRepositoryInput,
  pollGitHubDeviceFlow,
  ProviderIcon,
  runDeviceFlowPolling,
  saveTokenBundle,
  startGitHubDeviceFlow,
  type AuthTokenBundle,
  type DeviceCodeResponse,
  type GitAuthMethod,
  type RemoteBranch,
  type RemoteGitProviderId,
  type RemoteRepositoryConfig,
  type RemoteRepositoryProfile,
  type RemoteRepositorySummary,
  type RemoteUser,
} from './git'
import { useI18n } from '../i18n-hook'
import { GlassSelect } from './glass-select'
import './repository-wizard.css'

type WizardStep = 'platform' | 'auth' | 'repo' | 'branch' | 'done'

export interface PendingWizardAuth {
  provider: RemoteGitProviderId
  authMethod: GitAuthMethod
  tokenBundle: AuthTokenBundle
  account: RemoteUser
  credentialKey: string
  intent?: 'connect' | 'reauth' | 'switch-auth'
  targetRepo?: { owner: string; repo: string; branch: string }
}

interface RepositoryWizardProps {
  currentConfig: RemoteRepositoryConfig | null
  profiles: RemoteRepositoryProfile[]
  initialPendingAuth?: PendingWizardAuth | null
  onConsumePendingAuth?: () => void
  onSelectLocalGit: () => void
  onComplete: (config: RemoteRepositoryConfig, account?: RemoteUser) => Promise<void>
  onCancel?: () => void
  hasUnsavedChanges?: boolean
  initialProvider?: RemoteGitProviderId
  mode?: 'connect' | 'switch-auth'
}

const STEP_ORDER: WizardStep[] = ['platform', 'auth', 'repo', 'branch', 'done']

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

function authMethodLabel(method: GitAuthMethod): string {
  if (method === 'device_flow') return '设备授权'
  if (method === 'oauth_pkce') return '网页授权'
  if (method === 'local') return '本地 Git'
  return '访问令牌（PAT）'
}

function patCreateLinkLabel(provider: RemoteGitProviderId): string {
  if (provider === 'github') return '创建 GitHub Fine-grained PAT ↗'
  if (provider === 'gitee') return '前往创建 Gitee 私人令牌 ↗'
  return '前往创建 AtomGit 访问令牌 ↗'
}

function patGuidanceText(provider: RemoteGitProviderId): string {
  if (provider === 'github') {
    return '推荐选择 Fine-grained Token 并授予目标仓库 Contents（Read and write）权限，应用不设人为有效期。'
  }
  if (provider === 'gitee') {
    return '创建 Gitee 私人令牌并勾选 projects 权限即可长期稳定连接，应用不设人为有效期。'
  }
  return '网页端为只读浏览模式，创建具有仓库只读权限的个人访问令牌即可连接。'
}

export default function RepositoryWizard({
  currentConfig,
  profiles,
  initialPendingAuth,
  onConsumePendingAuth,
  onSelectLocalGit,
  onComplete,
  onCancel,
  hasUnsavedChanges = false,
  initialProvider,
  mode = 'connect',
}: RepositoryWizardProps) {
  const { t, locale } = useI18n()
  const desktop = desktopApi()
  const isDesktop = Boolean(desktop)
  const desktopOAuthAvailable = Boolean(desktop?.gitAuth?.startOAuthFlow)

  const [step, setStep] = useState<WizardStep>(() => {
    if (initialPendingAuth) return initialPendingAuth.targetRepo ? 'branch' : 'repo'
    if (mode === 'switch-auth' && currentConfig) return 'auth'
    return 'platform'
  })
  const [provider, setProvider] = useState<RemoteGitProviderId>(
    initialPendingAuth?.provider || initialProvider || currentConfig?.provider || 'github',
  )
  const [authMethod, setAuthMethod] = useState<GitAuthMethod>(
    initialPendingAuth?.authMethod || 'pat',
  )
  const [tokenInput, setTokenInput] = useState('')
  const [manualPatExpanded, setManualPatExpanded] = useState(false)
  const [tokenBundle, setTokenBundle] = useState<AuthTokenBundle | null>(
    initialPendingAuth?.tokenBundle || null,
  )
  const [credentialKey, setCredentialKey] = useState<string | undefined>(
    initialPendingAuth?.credentialKey,
  )
  const [account, setAccount] = useState<RemoteUser | null>(initialPendingAuth?.account || null)

  // Desktop system-browser OAuth relay state
  const [desktopOAuthPending, setDesktopOAuthPending] = useState<{ url: string; state: string } | null>(null)
  const desktopOAuthStateRef = useRef<string | null>(null)

  // Device flow state
  const [device, setDevice] = useState<DeviceCodeResponse | null>(null)
  const [qrState, setQrState] = useState<{ url: string; dataUrl: string }>({ url: '', dataUrl: '' })
  const qrDataUrl = device && qrState.url === (device.verificationUriComplete || device.verificationUri) ? qrState.dataUrl : ''
  const [deviceCountdown, setDeviceCountdown] = useState(0)
  const [deviceInterval, setDeviceInterval] = useState(5)
  const [deviceStatus, setDeviceStatus] = useState('')
  const [codeCopied, setCodeCopied] = useState(false)
  const deviceAbortRef = useRef<AbortController | null>(null)

  // Repository picker state
  const [repos, setRepos] = useState<RemoteRepositorySummary[]>([])
  const [repoQuery, setRepoQuery] = useState('')
  const [repoPage, setRepoPage] = useState(1)
  const [repoHasMore, setRepoHasMore] = useState(false)
  const [selectedRepo, setSelectedRepo] = useState<RemoteRepositorySummary | null>(() => {
    const target = initialPendingAuth?.targetRepo || (mode === 'switch-auth' && currentConfig ? currentConfig : null)
    if (!target) return null
    return {
      id: `${target.owner}/${target.repo}`,
      owner: target.owner,
      repo: target.repo,
      fullName: `${target.owner}/${target.repo}`,
      defaultBranch: target.branch,
      private: false,
    }
  })
  const [manualRepoInput, setManualRepoInput] = useState('')
  const [showManualRepo, setShowManualRepo] = useState(false)
  const [newRepoName, setNewRepoName] = useState('markmap-notes')
  const [showCreateRepo, setShowCreateRepo] = useState(false)

  // Branch picker state
  const [branches, setBranches] = useState<RemoteBranch[]>([])
  const [selectedBranch, setSelectedBranch] = useState(
    initialPendingAuth?.targetRepo?.branch || (mode === 'switch-auth' && currentConfig?.branch) || '',
  )

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const capabilities = useMemo(() => getProviderCapabilities(provider), [provider])
  const oauthAvailable = useMemo(() => isOAuthPkceConfigured(provider), [provider])
  const deviceAvailable = useMemo(
    () => provider === 'github' && isGitHubDeviceFlowAvailable(),
    [provider],
  )
  const hasRecommendedAuth = oauthAvailable || deviceAvailable
  const showPatForm = !hasRecommendedAuth || manualPatExpanded

  const buildTempConfig = useCallback(
    (overrides?: Partial<RemoteRepositoryConfig>): RemoteRepositoryConfig => ({
      provider,
      owner: selectedRepo?.owner || currentConfig?.owner || 'placeholder',
      repo: selectedRepo?.repo || currentConfig?.repo || 'placeholder',
      branch: selectedBranch || selectedRepo?.defaultBranch || 'main',
      token: tokenBundle?.accessToken || tokenInput.trim(),
      authMethod,
      accountId: account?.id || account?.login,
      fullName: selectedRepo?.fullName,
      private: selectedRepo?.private,
      credentialKey,
      authSession: tokenBundle
        ? {
            tokenType: tokenBundle.tokenType,
            refreshToken: tokenBundle.refreshToken,
            expiresAt: tokenBundle.expiresAt,
            refreshTokenExpiresAt: tokenBundle.refreshTokenExpiresAt,
            scope: tokenBundle.scope,
            authMethod: tokenBundle.authMethod,
            account: account || tokenBundle.account,
            createdAt: tokenBundle.createdAt,
            clientId: tokenBundle.clientId,
            installationId: tokenBundle.installationId,
          }
        : undefined,
      ...overrides,
    }),
    [account, authMethod, credentialKey, currentConfig, provider, selectedBranch, selectedRepo, tokenBundle, tokenInput],
  )

  const stopDeviceFlow = useCallback(() => {
    deviceAbortRef.current?.abort()
    deviceAbortRef.current = null
    setDevice(null)
    setQrState({ url: '', dataUrl: '' })
    setDeviceCountdown(0)
    setDeviceStatus('')
  }, [])

  const stopDesktopOAuth = useCallback(() => {
    const activeState = desktopOAuthStateRef.current
    desktopOAuthStateRef.current = null
    if (activeState) {
      clearPendingOAuthSession()
      void desktopApi()?.gitAuth?.cancelOAuthFlow?.(activeState)
    }
    setDesktopOAuthPending(null)
  }, [])

  useEffect(() => () => {
    stopDeviceFlow()
    stopDesktopOAuth()
  }, [stopDeviceFlow, stopDesktopOAuth])

  useEffect(() => {
    if (!device) return
    const targetUrl = device.verificationUriComplete || device.verificationUri
    let cancelled = false
    void QRCode.toDataURL(targetUrl, {
      margin: 1,
      width: 176,
      color: { dark: '#111827', light: '#ffffff' },
    })
      .then((dataUrl) => { if (!cancelled) setQrState({ url: targetUrl, dataUrl }) })
      .catch(() => { if (!cancelled) setQrState({ url: targetUrl, dataUrl: '' }) })
    return () => { cancelled = true }
  }, [device])

  const loadRepositories = useCallback(
    async (page = 1, query = repoQuery, overrideConfig?: RemoteRepositoryConfig) => {
      setBusy(true)
      setError('')
      try {
        const git = getGitProvider(overrideConfig?.provider || provider)
        const result = await git.listRepositories(overrideConfig || buildTempConfig(), {
          page,
          perPage: 20,
          query,
        })
        setRepos(result.repositories)
        setRepoPage(result.page)
        setRepoHasMore(result.hasMore)
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载仓库列表失败')
      } finally {
        setBusy(false)
      }
    },
    [buildTempConfig, provider, repoQuery],
  )

  const loadBranchesForRepo = useCallback(
    async (repo: RemoteRepositorySummary, overrideConfig?: RemoteRepositoryConfig) => {
      setBusy(true)
      setError('')
      try {
        const git = getGitProvider(overrideConfig?.provider || provider)
        const cfg = overrideConfig || buildTempConfig({ owner: repo.owner, repo: repo.repo, branch: repo.defaultBranch })
        const list = await git.listBranches(cfg)
        setBranches(list)
        const preferred =
          list.find((item) => item.name === (selectedBranch || repo.defaultBranch))?.name ||
          list.find((item) => item.default)?.name ||
          list[0]?.name ||
          repo.defaultBranch ||
          'main'
        setSelectedBranch(preferred)
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载分支列表失败')
      } finally {
        setBusy(false)
      }
    },
    [buildTempConfig, provider, selectedBranch],
  )

  useEffect(() => {
    if (!initialPendingAuth) return
    const pending = initialPendingAuth
    onConsumePendingAuth?.()
    desktopOAuthStateRef.current = null
    const tempCfg: RemoteRepositoryConfig = {
      provider: pending.provider,
      owner: pending.targetRepo?.owner || currentConfig?.owner || 'placeholder',
      repo: pending.targetRepo?.repo || currentConfig?.repo || 'placeholder',
      branch: pending.targetRepo?.branch || 'main',
      token: pending.tokenBundle.accessToken,
      authMethod: pending.authMethod,
      accountId: pending.account.id || pending.account.login,
      credentialKey: pending.credentialKey,
    }
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      setDesktopOAuthPending(null)
      setProvider(pending.provider)
      setAuthMethod(pending.authMethod)
      setTokenBundle(pending.tokenBundle)
      setCredentialKey(pending.credentialKey)
      setAccount(pending.account)
      setError('')
      if (pending.targetRepo) {
        const repoSummary: RemoteRepositorySummary = {
          id: `${pending.targetRepo.owner}/${pending.targetRepo.repo}`,
          owner: pending.targetRepo.owner,
          repo: pending.targetRepo.repo,
          fullName: `${pending.targetRepo.owner}/${pending.targetRepo.repo}`,
          defaultBranch: pending.targetRepo.branch,
          private: false,
        }
        setSelectedRepo(repoSummary)
        setSelectedBranch(pending.targetRepo.branch)
        setStep('branch')
        void loadBranchesForRepo(repoSummary, tempCfg)
      } else {
        setStep('repo')
        void loadRepositories(1, '', tempCfg)
      }
    })
    return () => { cancelled = true }
  }, [initialPendingAuth, onConsumePendingAuth, currentConfig, loadBranchesForRepo, loadRepositories])

  const openExternal = (url: string) => {
    const api = desktopApi()
    if (api) void api.openExternal(url)
    else window.open(url, '_blank', 'noopener,noreferrer')
  }

  const handleAuthorized = async (
    nextProvider: RemoteGitProviderId,
    nextMethod: GitAuthMethod,
    bundle: AuthTokenBundle,
  ) => {
    setBusy(true)
    setError('')
    try {
      const git = getGitProvider(nextProvider)
      const tempCfg: RemoteRepositoryConfig = {
        provider: nextProvider,
        owner: 'placeholder',
        repo: 'placeholder',
        branch: 'main',
        token: bundle.accessToken,
        authMethod: nextMethod,
      }
      const user = await git.getCurrentUser(tempCfg)
      const key = makeCredentialKey(nextProvider, user.id || user.login)
      const storedBundle: AuthTokenBundle = { ...bundle, account: user }
      await saveTokenBundle(key, storedBundle)

      setAccount(user)
      setTokenBundle(storedBundle)
      setCredentialKey(key)
      setAuthMethod(nextMethod)

      const authCfg: RemoteRepositoryConfig = {
        ...tempCfg,
        accountId: user.id || user.login,
        credentialKey: key,
      }

      if (mode === 'switch-auth' && currentConfig) {
        const repoSummary: RemoteRepositorySummary = {
          id: `${currentConfig.owner}/${currentConfig.repo}`,
          owner: currentConfig.owner,
          repo: currentConfig.repo,
          fullName: currentConfig.fullName || `${currentConfig.owner}/${currentConfig.repo}`,
          defaultBranch: currentConfig.branch,
          private: Boolean(currentConfig.private),
        }
        setSelectedRepo(repoSummary)
        setSelectedBranch(currentConfig.branch)
        await git.verifyRepository({ ...authCfg, owner: currentConfig.owner, repo: currentConfig.repo, branch: currentConfig.branch })
        await onComplete({
          ...authCfg,
          owner: currentConfig.owner,
          repo: currentConfig.repo,
          branch: currentConfig.branch,
          fullName: repoSummary.fullName,
          private: repoSummary.private,
          authSession: {
            tokenType: storedBundle.tokenType,
            refreshToken: storedBundle.refreshToken,
            expiresAt: storedBundle.expiresAt,
            refreshTokenExpiresAt: storedBundle.refreshTokenExpiresAt,
            scope: storedBundle.scope,
            authMethod: storedBundle.authMethod,
            account: user,
            createdAt: storedBundle.createdAt,
            clientId: storedBundle.clientId,
            installationId: storedBundle.installationId,
          },
        }, user)
        setStep('done')
        return
      }

      setStep('repo')
      await loadRepositories(1, '', authCfg)
    } catch (err) {
      setError(err instanceof Error ? err.message : '验证授权信息失败')
    } finally {
      setBusy(false)
    }
  }

  const handleStartOAuth = async () => {
    stopDeviceFlow()
    stopDesktopOAuth()
    setBusy(true)
    setError('')
    try {
      const api = desktopApi()
      const useDesktopRelay = Boolean(api?.gitAuth?.startOAuthFlow)
      const result = await createOAuthAuthorizeUrl(provider, {
        flow: useDesktopRelay ? 'desktop' : 'web',
        intent: mode === 'switch-auth' ? 'switch-auth' : 'connect',
        targetRepo: mode === 'switch-auth' && currentConfig
          ? { owner: currentConfig.owner, repo: currentConfig.repo, branch: currentConfig.branch }
          : undefined,
      })
      if (useDesktopRelay && api?.gitAuth?.startOAuthFlow) {
        await api.gitAuth.startOAuthFlow({
          provider,
          authorizeUrl: result.url,
          state: result.state,
        })
        desktopOAuthStateRef.current = result.state
        setDesktopOAuthPending({ url: result.url, state: result.state })
        setBusy(false)
        return
      }
      window.location.assign(result.url)
    } catch (err) {
      clearPendingOAuthSession()
      setError(err instanceof Error ? err.message : '无法发起网页授权')
      setBusy(false)
    }
  }

  const handleStartDeviceFlow = async () => {
    stopDesktopOAuth()
    stopDeviceFlow()
    setBusy(true)
    setError('')
    setDeviceStatus('正在请求设备授权码…')
    const controller = new AbortController()
    deviceAbortRef.current = controller
    try {
      const response = await startGitHubDeviceFlow({ signal: controller.signal })
      setDevice(response)
      setDeviceCountdown(response.expiresIn)
      setDeviceInterval(response.interval || 5)
      setDeviceStatus('等待你在浏览器中完成授权…')
      setBusy(false)

      const tokens = await runDeviceFlowPolling({
        device: response,
        signal: controller.signal,
        poll: (deviceCode, interval, signal) => pollGitHubDeviceFlow(deviceCode, interval, { signal }),
        onTick: (remaining, interval) => {
          setDeviceCountdown(remaining)
          setDeviceInterval(interval)
        },
        onSlowDown: (interval) => {
          setDeviceInterval(interval)
          setDeviceStatus(`已按 GitHub 要求调整轮询间隔为 ${interval} 秒…`)
        },
      })
      stopDeviceFlow()
      await handleAuthorized('github', 'device_flow', tokens)
    } catch (err) {
      if (controller.signal.aborted) return
      setDeviceStatus('')
      setError(err instanceof Error ? err.message : '设备授权失败')
      setBusy(false)
    }
  }

  const handleVerifyPat = async () => {
    const token = tokenInput.trim()
    if (!token) {
      setError('请输入有效的个人访问令牌（PAT）')
      return
    }
    stopDesktopOAuth()
    const bundle: AuthTokenBundle = {
      accessToken: token,
      authMethod: 'pat',
      createdAt: Date.now(),
    }
    await handleAuthorized(provider, 'pat', bundle)
  }

  const handleCopyUserCode = async () => {
    if (!device) return
    try {
      await navigator.clipboard.writeText(device.userCode)
      setCodeCopied(true)
      window.setTimeout(() => setCodeCopied(false), 1800)
    } catch {
      /* clipboard may be blocked */
    }
  }

  const handleSelectRepo = async (repo: RemoteRepositorySummary) => {
    setSelectedRepo(repo)
    setSelectedBranch(repo.defaultBranch || 'main')
    setStep('branch')
    await loadBranchesForRepo(repo)
  }

  const handleManualRepoContinue = async () => {
    const parsed = parseRepositoryInput(manualRepoInput, provider)
    if (!parsed) {
      setError('请输入有效的 owner/repo 或平台完整仓库地址')
      return
    }
    if (parsed.provider !== provider) setProvider(parsed.provider)
    setBusy(true)
    setError('')
    try {
      const git = getGitProvider(parsed.provider)
      const cfg = buildTempConfig({ provider: parsed.provider, owner: parsed.owner, repo: parsed.repo, branch: '' })
      const verified = await git.verifyRepository(cfg)
      const summary: RemoteRepositorySummary = {
        id: `${parsed.owner}/${parsed.repo}`,
        owner: parsed.owner,
        repo: parsed.repo,
        fullName: verified.fullName,
        defaultBranch: verified.defaultBranch,
        private: Boolean(verified.private),
      }
      setSelectedRepo(summary)
      setSelectedBranch(verified.branch)
      setStep('branch')
      await loadBranchesForRepo(summary, { ...cfg, branch: verified.branch })
    } catch (err) {
      setError(err instanceof Error ? err.message : '无法验证该仓库')
    } finally {
      setBusy(false)
    }
  }

  const handleCreatePrivateRepo = async () => {
    const name = newRepoName.trim()
    if (!name) {
      setError('请输入仓库名称')
      return
    }
    const git = getGitProvider(provider)
    if (!git.createRepository) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const created = await git.createRepository(buildTempConfig(), {
        name,
        private: true,
        autoInit: true,
        description: 'markmap++ knowledge base',
      })
      setShowCreateRepo(false)
      setNotice(`已创建私有仓库 ${created.fullName}`)
      await handleSelectRepo(created)
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建仓库失败')
    } finally {
      setBusy(false)
    }
  }

  const handleConfirmConnection = async () => {
    if (!selectedRepo || !selectedBranch) return
    setBusy(true)
    setError('')
    try {
      const finalConfig = buildTempConfig({
        owner: selectedRepo.owner,
        repo: selectedRepo.repo,
        branch: selectedBranch,
        fullName: selectedRepo.fullName,
        private: selectedRepo.private,
      })
      await onComplete(finalConfig, account || undefined)
      setStep('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : '完成连接失败')
    } finally {
      setBusy(false)
    }
  }

  const stepIndex = STEP_ORDER.indexOf(step)
  const recentProfiles = useMemo(
    () => profiles.filter((p) => p.config.provider === provider).slice(0, 4),
    [profiles, provider],
  )

  return (
    <div className="repo-wizard" aria-label={t('连接 Git 仓库向导')}>
      <ol className="repo-wizard-steps" aria-label={t('连接步骤')}>
        {([
          ['platform', '平台'],
          ['auth', '授权'],
          ['repo', '仓库'],
          ['branch', '分支'],
          ['done', '完成'],
        ] as Array<[WizardStep, string]>).map(([id, label], index) => (
          <li key={id} className={index === stepIndex ? 'active' : index < stepIndex ? 'done' : ''}>
            <span>{index + 1}</span>
            <small>{t(label)}</small>
          </li>
        ))}
      </ol>

      {hasUnsavedChanges && mode === 'connect' && (
        <div className="repo-wizard-banner warn" role="status">
          {t('当前仓库仍有未提交的本地草稿。切换或重新连接不会删除已保存的本地草稿。')}
        </div>
      )}

      {step === 'platform' && (
        <div className="repo-wizard-body repo-wizard-body-platform">
          <div className="repo-wizard-subhead">
            <h3>{t('选择 Git 托管平台')}</h3>
            {onCancel && (
              <button
                type="button"
                className="repo-wizard-link"
                onClick={() => {
                  stopDeviceFlow()
                  stopDesktopOAuth()
                  onCancel()
                }}
              >
                {t('返回')}
              </button>
            )}
          </div>
          <div className="repo-wizard-grid">
            {(['github', 'gitee', 'atomgit'] as RemoteGitProviderId[]).map((id) => {
              const cap = ALL_PROVIDER_CAPABILITIES[id]
              return (
                <button
                  key={id}
                  type="button"
                  className={`repo-wizard-card ${provider === id ? 'selected' : ''}`}
                  onClick={() => {
                    stopDeviceFlow()
                    stopDesktopOAuth()
                    setProvider(id)
                    setManualPatExpanded(false)
                    setTokenInput('')
                    setError('')
                    setStep('auth')
                  }}
                >
                  <span className={`repo-wizard-badge ${cap.stability === 'stable' ? 'ok' : 'exp'}`}>
                    {cap.stability === 'stable' ? t('稳定') : t('实验性 · 只读')}
                  </span>
                  <span className="repo-wizard-card-emblem" aria-hidden="true">
                    <ProviderIcon provider={id} size={32} className="repo-wizard-provider-icon" />
                  </span>
                  <strong className="repo-wizard-card-name">{cap.label}</strong>
                  <small>
                    {id === 'github'
                      ? t('支持 GitHub App 授权、设备授权与 PAT，一次同步对应一次原子提交。')
                      : id === 'gitee'
                        ? t('国内访问友好，支持 OAuth / PAT 与官方批量提交接口。')
                        : t('支持仓库浏览与历史查看；网页端因官方 API 限制为只读模式。')}
                  </small>
                </button>
              )
            })}
            <button
              type="button"
              className={`repo-wizard-card ${!isDesktop ? 'disabled' : ''}`}
              disabled={!isDesktop}
              onClick={onSelectLocalGit}
            >
              <span className="repo-wizard-badge">{isDesktop ? t('桌面端') : t('仅桌面端')}</span>
              <span className="repo-wizard-card-emblem" aria-hidden="true">
                <ProviderIcon provider="local-git" size={32} className="repo-wizard-provider-icon" />
              </span>
              <strong className="repo-wizard-card-name">{t('本地 Git')}</strong>
              <small>
                {isDesktop
                  ? t('直接使用系统 Git 命令管理 GitHub、Gitee、AtomGit 等任意仓库。')
                  : t('浏览器无法直接读写本地仓库，请在桌面版中使用。')}
              </small>
            </button>
          </div>
        </div>
      )}

      {step === 'auth' && (
        <div className="repo-wizard-body">
          <div className="repo-wizard-subhead">
            <h3 className="repo-wizard-title-with-icon">
              <ProviderIcon provider={provider} size={18} className="repo-wizard-provider-icon" />
              <span>
                {mode === 'switch-auth'
                  ? `${t('切换授权方式')} · ${capabilities.label}`
                  : `${t('连接')} ${capabilities.label}`}
              </span>
            </h3>
            {mode !== 'switch-auth' && (
              <button
                type="button"
                className="repo-wizard-link"
                onClick={() => {
                  stopDeviceFlow()
                  stopDesktopOAuth()
                  setManualPatExpanded(false)
                  setStep('platform')
                }}
              >
                {t('更换平台')}
              </button>
            )}
          </div>

          {capabilities.oauthScopeWarning && (
            <div className="repo-wizard-banner warn">{t(capabilities.oauthScopeWarning)}</div>
          )}
          {capabilities.limitationNote && (
            <div className="repo-wizard-banner info">{t(capabilities.limitationNote)}</div>
          )}

          {desktopOAuthPending ? (
            <div className="repo-wizard-desktop-wait" role="status">
              <div className="repo-wizard-desktop-wait-head">
                <ProviderIcon provider={provider} size={20} className="repo-wizard-provider-icon" />
                <div>
                  <strong>{t('等待浏览器完成授权…')}</strong>
                  <small>
                    {t('已在系统浏览器打开官方授权页，确认授权后将通过 markmap-pp:// 协议自动返回应用。')}
                  </small>
                </div>
              </div>
              <div className="repo-wizard-actions">
                <button
                  type="button"
                  className="repo-wizard-primary"
                  onClick={() => openExternal(desktopOAuthPending.url)}
                >
                  {t('重新打开授权页面')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    stopDesktopOAuth()
                    setError('')
                  }}
                >
                  {t('取消等待')}
                </button>
              </div>
              <small className="repo-wizard-desktop-wait-tip">
                {t('如果浏览器未自动拉起应用，可点击回调页上的“打开 markmap++”按钮；也可取消后改用设备授权或个人访问令牌（PAT）。')}
              </small>
            </div>
          ) : !device ? (
            <div className="repo-wizard-auth-options">
              {oauthAvailable && (
                <button
                  type="button"
                  className="repo-wizard-primary repo-wizard-btn-with-icon"
                  disabled={busy}
                  onClick={() => void handleStartOAuth()}
                >
                  <ProviderIcon provider={provider} size={16} />
                  <span>
                    {busy
                      ? t('正在跳转授权…')
                      : desktopOAuthAvailable
                        ? `${t('在浏览器中登录连接')} ${capabilities.label}`
                        : `${t('使用网页登录连接')} ${capabilities.label}`}
                  </span>
                </button>
              )}

              {deviceAvailable && (
                <button
                  type="button"
                  className={`${oauthAvailable ? 'repo-wizard-secondary' : 'repo-wizard-primary'} repo-wizard-btn-with-icon`}
                  disabled={busy}
                  onClick={() => void handleStartDeviceFlow()}
                >
                  {!oauthAvailable && <ProviderIcon provider={provider} size={16} />}
                  <span>{t('设备授权（扫码 / 验证码）')}</span>
                </button>
              )}

              {!hasRecommendedAuth && (
                <div className="repo-wizard-banner info">
                  {t('当前部署未配置官方 OAuth 授权服务。你仍可直接使用下方的个人访问令牌（PAT）长期稳定连接，或在桌面端使用本地 Git。')}
                </div>
              )}

              {hasRecommendedAuth && (
                <div className="repo-wizard-pat-toggle-row">
                  <button
                    type="button"
                    className="repo-wizard-pat-toggle"
                    aria-expanded={showPatForm}
                    aria-controls="repo-wizard-pat-panel"
                    onClick={() => setManualPatExpanded((v) => !v)}
                  >
                    <span>
                      {showPatForm
                        ? t('收起个人访问令牌（PAT）选项')
                        : t('高级选项：使用个人访问令牌（PAT）连接')}
                    </span>
                    <span className={`repo-wizard-pat-chevron ${showPatForm ? 'open' : ''}`} aria-hidden="true">▾</span>
                  </button>
                </div>
              )}

              <div
                id="repo-wizard-pat-panel"
                className={`repo-wizard-pat-collapse ${showPatForm ? 'open' : ''}`}
                aria-hidden={!showPatForm}
              >
                <div className="repo-wizard-pat-collapse-inner">
                  <div className="repo-wizard-pat-card">
                    <div className="repo-wizard-pat-head">
                      <span className="repo-wizard-pat-label">{`${capabilities.label} ${t('个人访问令牌（PAT）')}`}</span>
                      {capabilities.tokenSettingsUrl && (
                        <button
                          type="button"
                          className="repo-wizard-link"
                          tabIndex={showPatForm ? 0 : -1}
                          onClick={() => openExternal(capabilities.tokenSettingsUrl!)}
                        >
                          {t(patCreateLinkLabel(provider))}
                        </button>
                      )}
                    </div>
                    <p className="repo-wizard-pat-desc">{t(patGuidanceText(provider))}</p>
                    <label className="field">
                      <span className="sr-only">{`${capabilities.label} ${t('个人访问令牌')}`}</span>
                      <input
                        type="password"
                        value={tokenInput}
                        tabIndex={showPatForm ? 0 : -1}
                        onChange={(event) => setTokenInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && tokenInput.trim() && !busy) void handleVerifyPat()
                        }}
                        placeholder={provider === 'github' ? 'github_pat_...' : t('粘贴你的访问令牌')}
                        autoComplete="off"
                      />
                    </label>
                    <div className="repo-wizard-hint">
                      <span>{isDesktop ? t('令牌经操作系统安全加密后仅保存于本机。') : t('令牌仅保存在当前浏览器站点存储中。')}</span>
                    </div>
                    <button
                      type="button"
                      className="repo-wizard-primary"
                      tabIndex={showPatForm ? 0 : -1}
                      disabled={busy || !tokenInput.trim()}
                      onClick={() => void handleVerifyPat()}
                    >
                      {busy ? t('正在验证…') : t('验证并继续')}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="repo-wizard-device">
              <div className="repo-wizard-device-qr">
                {qrDataUrl && <img src={qrDataUrl} alt={t('官方授权页面二维码')} width={160} height={160} />}
                <small>
                  {device.verificationUriComplete
                    ? t('扫码打开官方授权页面并确认授权')
                    : t('扫码仅用于打开官方授权页面，请在页面中输入右侧验证码')}
                </small>
              </div>
              <div className="repo-wizard-device-info">
                <div className="repo-wizard-code-box">
                  <code>{device.userCode}</code>
                  <button type="button" onClick={() => void handleCopyUserCode()}>
                    {codeCopied ? t('已复制') : t('复制验证码')}
                  </button>
                </div>
                <p className="repo-wizard-status">
                  {t(deviceStatus || '等待授权…')} · {t('剩余')} {formatCountdown(deviceCountdown)} · {t('轮询')} {deviceInterval}s
                </p>
                <div className="repo-wizard-actions">
                  <button
                    type="button"
                    className="repo-wizard-primary"
                    onClick={() => openExternal(device.verificationUriComplete || device.verificationUri)}
                  >
                    {t('在浏览器中打开授权页面')}
                  </button>
                  <button type="button" onClick={() => { stopDeviceFlow(); setError('') }}>
                    {t('取消授权')}
                  </button>
                </div>
              </div>
            </div>
          )}

          {error && <div className="export-error" role="alert">{error}</div>}
        </div>
      )}

      {step === 'repo' && (
        <div className="repo-wizard-body">
          <div className="repo-wizard-subhead">
            <h3 className="repo-wizard-title-with-icon">
              <ProviderIcon provider={provider} size={17} className="repo-wizard-provider-icon" />
              <span>{t('选择仓库')}</span>
            </h3>
            <div className="repo-wizard-inline-actions">
              {capabilities.supportsCreateRepository ? (
                <button type="button" className="repo-wizard-link" onClick={() => setShowCreateRepo((v) => !v)}>
                  {t('+ 一键创建私有仓库')}
                </button>
              ) : (
                capabilities.newRepositoryUrl && (
                  <button type="button" className="repo-wizard-link" onClick={() => openExternal(capabilities.newRepositoryUrl!)}>
                    {t('新建仓库 ↗')}
                  </button>
                )
              )}
              <button type="button" className="repo-wizard-link" onClick={() => void loadRepositories(1, repoQuery)}>
                {t('刷新列表')}
              </button>
            </div>
          </div>

          {account && (
            <div className="repo-wizard-account">
              <span className="repo-wizard-inline-meta">
                <ProviderIcon provider={provider} size={14} className="repo-wizard-provider-icon" />
                <span>{t('当前账号')}{locale === 'en-US' ? ': ' : '：'}<strong>{account.name || account.login}</strong> ({t(authMethodLabel(authMethod))})</span>
              </span>
              {provider === 'github' && authMethod !== 'pat' && (
                <button type="button" className="repo-wizard-link" onClick={() => openExternal(githubAppInstallUrl())}>
                  {t('管理仓库授权范围 ↗')}
                </button>
              )}
            </div>
          )}

          {showCreateRepo && capabilities.supportsCreateRepository && (
            <div className="repo-wizard-create-box">
              <input
                type="text"
                value={newRepoName}
                onChange={(event) => setNewRepoName(event.target.value)}
                placeholder="markmap-notes"
              />
              <button type="button" className="repo-wizard-primary" disabled={busy} onClick={() => void handleCreatePrivateRepo()}>
                {t('创建私有仓库')}
              </button>
            </div>
          )}

          <div className="repo-wizard-search">
            <input
              type="search"
              value={repoQuery}
              onChange={(event) => setRepoQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') void loadRepositories(1, repoQuery) }}
              placeholder={t('搜索可访问的仓库…')}
            />
            <button type="button" disabled={busy} onClick={() => void loadRepositories(1, repoQuery)}>{t('搜索')}</button>
          </div>

          {recentProfiles.length > 0 && !repoQuery.trim() && (
            <div className="repo-wizard-recent">
              <small>{t('最近使用')}</small>
              <div>
                {recentProfiles.map((profile) => (
                  <button
                    key={profile.id}
                    type="button"
                    className="repo-wizard-recent-chip"
                    onClick={() => void handleSelectRepo({
                      id: profile.id,
                      owner: profile.config.owner,
                      repo: profile.config.repo,
                      fullName: profile.config.fullName || `${profile.config.owner}/${profile.config.repo}`,
                      defaultBranch: profile.config.branch,
                      private: Boolean(profile.config.private),
                    })}
                  >
                    <ProviderIcon provider={profile.config.provider || 'github'} size={13} className="repo-wizard-provider-icon" />
                    <span>{profile.config.owner}/{profile.config.repo}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="repo-wizard-list" role="listbox" aria-label={t('仓库列表')}>
            {repos.map((repo) => (
              <button
                key={repo.id}
                type="button"
                className="repo-wizard-repo-item"
                onClick={() => void handleSelectRepo(repo)}
              >
                <div>
                  <ProviderIcon provider={provider} size={15} className="repo-wizard-provider-icon" />
                  <strong>{repo.fullName}</strong>
                  {repo.private && <span className="repo-wizard-badge">{t('私有')}</span>}
                </div>
                <small>{repo.description || `${t('默认分支')}: ${repo.defaultBranch}`}</small>
              </button>
            ))}
            {!busy && repos.length === 0 && (
              <div className="repo-wizard-empty">{t('未找到匹配的仓库，可刷新列表或手动输入地址。')}</div>
            )}
          </div>

          <div className="repo-wizard-pager">
            <button type="button" disabled={busy || repoPage <= 1} onClick={() => void loadRepositories(repoPage - 1, repoQuery)}>
              {t('上一页')}
            </button>
            <span>{locale === 'en-US' ? `Page ${repoPage}` : `第 ${repoPage} 页`}</span>
            <button type="button" disabled={busy || !repoHasMore} onClick={() => void loadRepositories(repoPage + 1, repoQuery)}>
              {t('下一页')}
            </button>
          </div>

          <div className="repo-wizard-manual-toggle">
            <button type="button" className="repo-wizard-link" onClick={() => setShowManualRepo((v) => !v)}>
              {showManualRepo ? t('收起手动输入') : t('手动输入仓库地址（高级）')}
            </button>
          </div>

          {showManualRepo && (
            <div className="repo-wizard-create-box">
              <input
                type="text"
                value={manualRepoInput}
                onChange={(event) => setManualRepoInput(event.target.value)}
                placeholder={t('owner/repo 或 https://...')}
              />
              <button type="button" disabled={busy || !manualRepoInput.trim()} onClick={() => void handleManualRepoContinue()}>
                {t('下一步')}
              </button>
            </div>
          )}

          {notice && <div className="github-notice">{notice}</div>}
          {error && <div className="export-error" role="alert">{error}</div>}
        </div>
      )}

      {step === 'branch' && (
        <div className="repo-wizard-body">
          <div className="repo-wizard-subhead">
            <h3>{t('选择分支')}</h3>
            <button type="button" className="repo-wizard-link" onClick={() => setStep('repo')}>
              {t('更换仓库')}
            </button>
          </div>
          {selectedRepo && (
            <div className="repo-wizard-account">
              <span className="repo-wizard-inline-meta">
                <ProviderIcon provider={provider} size={16} className="repo-wizard-provider-icon" />
                <strong>{capabilities.label} · {selectedRepo.fullName}</strong>
              </span>
              {selectedRepo.private && <span className="repo-wizard-badge">{t('私有')}</span>}
            </div>
          )}
          <div className="field">
            <span>{t('目标分支')}</span>
            <GlassSelect
              ariaLabel={t('目标分支')}
              value={selectedBranch}
              disabled={busy}
              options={
                branches.length === 0 && selectedBranch
                  ? [{ value: selectedBranch, label: selectedBranch }]
                  : branches.map((branch) => ({
                    value: branch.name,
                    label: `${branch.name}${branch.name === selectedRepo?.defaultBranch ? ` (${t('默认')})` : ''}${branch.protected ? ` · ${t('受保护')}` : ''}`,
                  }))
              }
              onChange={(value) => setSelectedBranch(value)}
            />
          </div>
          {capabilities.readOnly && (
            <div className="repo-wizard-banner warn">{t(capabilities.limitationNote || '')}</div>
          )}
          {error && <div className="export-error" role="alert">{error}</div>}
          <div className="repo-wizard-actions">
            <button type="button" className="repo-wizard-primary" disabled={busy || !selectedBranch} onClick={() => void handleConfirmConnection()}>
              {busy ? t('正在连接…') : t('完成连接')}
            </button>
            {onCancel && <button type="button" onClick={onCancel}>{t('取消')}</button>}
          </div>
        </div>
      )}

      {step === 'done' && (
        <div className="repo-wizard-body repo-wizard-done">
          <h3>{t('连接已完成')}</h3>
          <dl className="repo-wizard-summary">
            <div>
              <dt>{t('平台')}</dt>
              <dd className="repo-wizard-inline-meta">
                <ProviderIcon provider={provider} size={15} className="repo-wizard-provider-icon" />
                <span>{capabilities.label}</span>
              </dd>
            </div>
            <div><dt>{t('账号')}</dt><dd>{account?.name || account?.login || '-'}</dd></div>
            <div><dt>{t('仓库')}</dt><dd>{selectedRepo?.fullName || '-'}</dd></div>
            <div><dt>{t('分支')}</dt><dd>{selectedBranch || '-'}</dd></div>
            <div><dt>{t('授权方式')}</dt><dd>{t(authMethodLabel(authMethod))}</dd></div>
          </dl>
          {onCancel && (
            <button type="button" className="repo-wizard-primary" onClick={onCancel}>
              {t('返回工作区')}
            </button>
          )}
        </div>
      )}

      {onCancel && step !== 'done' && step !== 'branch' && step !== 'platform' && (
        <div className="repo-wizard-footer">
          <button
            type="button"
            onClick={() => {
              stopDeviceFlow()
              stopDesktopOAuth()
              onCancel()
            }}
          >
            {t('取消')}
          </button>
        </div>
      )}
    </div>
  )
}
