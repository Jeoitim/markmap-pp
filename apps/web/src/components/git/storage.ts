import { repoKeyOf, repositoryProfileId } from './encoding'
import type {
  AuthTokenBundle,
  CachedMarkdownFile,
  CredentialStore,
  RemoteGitProviderId,
  RemoteRepositoryConfig,
  RemoteRepositoryProfile,
} from './types'

const LEGACY_CONFIG_KEY = 'markmap-plus-plus:github-config'
const DB_NAME = 'markmap-plus-plus-cache'
const STORE_NAME = 'markdown-files'
const SETTINGS_STORE_NAME = 'app-settings'
const DB_VERSION = 2

const ACTIVE_REPO_KEY = 'github-config'
const PROFILES_KEY = 'github-profiles'
const TOKEN_BUNDLE_PREFIX = 'git-auth-'

export interface LegacyGitHubConfig {
  owner: string
  repo: string
  branch: string
  token: string
}

interface LocalSetting<T = unknown> {
  id: string
  value: T
}

function openCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME, { keyPath: 'id' })
      }
      if (!request.result.objectStoreNames.contains(SETTINGS_STORE_NAME)) {
        request.result.createObjectStore(SETTINGS_STORE_NAME, { keyPath: 'id' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error || new Error('无法打开本地缓存'))
  })
}

async function localSettingTransaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, resolve: (value: T) => void, reject: (reason?: unknown) => void) => void,
): Promise<T> {
  const db = await openCacheDb()
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(SETTINGS_STORE_NAME, mode)
    let result!: T
    let settled = false
    const fail = (reason?: unknown) => {
      if (settled) return
      settled = true
      db.close()
      reject(reason || transaction.error || new Error('本地设置操作失败'))
    }
    run(transaction.objectStore(SETTINGS_STORE_NAME), (value) => { result = value }, fail)
    transaction.oncomplete = () => {
      if (settled) return
      settled = true
      db.close()
      resolve(result)
    }
    transaction.onerror = () => fail(transaction.error || new Error('本地设置操作失败'))
    transaction.onabort = () => fail(transaction.error || new Error('本地设置操作已取消'))
  })
}

export async function loadLocalSetting<T>(id: string): Promise<T | null> {
  return localSettingTransaction<T | null>('readonly', (store, resolve, reject) => {
    const request = store.get(id)
    request.onsuccess = () => resolve((request.result as LocalSetting<T> | undefined)?.value ?? null)
    request.onerror = () => reject(request.error)
  })
}

export async function saveLocalSetting<T>(id: string, value: T | null): Promise<void> {
  await localSettingTransaction<void>('readwrite', (store, resolve, reject) => {
    const request = value === null ? store.delete(id) : store.put({ id, value } satisfies LocalSetting<T>)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
  void navigator.storage?.persist?.()
}

async function cacheTransaction<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore, resolve: (value: T) => void, reject: (reason?: unknown) => void) => void,
): Promise<T> {
  const db = await openCacheDb()
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, mode)
    let result!: T
    let settled = false
    const fail = (reason?: unknown) => {
      if (settled) return
      settled = true
      db.close()
      reject(reason || transaction.error || new Error('本地缓存操作失败'))
    }
    run(transaction.objectStore(STORE_NAME), (value) => { result = value }, fail)
    transaction.oncomplete = () => {
      if (settled) return
      settled = true
      db.close()
      resolve(result)
    }
    transaction.onerror = () => fail(transaction.error || new Error('本地缓存操作失败'))
    transaction.onabort = () => fail(transaction.error || new Error('本地缓存操作已取消'))
  })
}

export async function listCachedFiles(repoKey: string): Promise<CachedMarkdownFile[]> {
  return cacheTransaction<CachedMarkdownFile[]>('readonly', (store, resolve, reject) => {
    const request = store.getAll()
    request.onsuccess = () => {
      resolve(
        (request.result as CachedMarkdownFile[])
          .filter((file) => file.repoKey === repoKey)
          .sort((a, b) => a.path.localeCompare(b.path)),
      )
    }
    request.onerror = () => reject(request.error)
  })
}

export async function putCachedFile(file: CachedMarkdownFile): Promise<void> {
  return cacheTransaction<void>('readwrite', (store, resolve, reject) => {
    const request = store.put(file)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
}

export async function removeCachedFile(id: string): Promise<void> {
  return cacheTransaction<void>('readwrite', (store, resolve, reject) => {
    const request = store.delete(id)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
  })
}

/**
 * Resolves the active credential store:
 * - Electron desktop: OS-encrypted `safeStorage` via IPC (`secureCache`).
 * - Web browser: IndexedDB (`app-settings` store).
 */
export function createCredentialStore(): CredentialStore {
  return {
    async get(key: string) {
      const secureCache = typeof window !== 'undefined' ? window.markmapDesktop?.secureCache : undefined
      if (secureCache) return secureCache.get(key)
      return loadLocalSetting<string>(key)
    },
    async set(key: string, value: string) {
      const secureCache = typeof window !== 'undefined' ? window.markmapDesktop?.secureCache : undefined
      if (secureCache) {
        await secureCache.set(key, value)
        return
      }
      await saveLocalSetting<string>(key, value)
    },
    async remove(key: string) {
      const secureCache = typeof window !== 'undefined' ? window.markmapDesktop?.secureCache : undefined
      if (secureCache) {
        await secureCache.remove(key)
        return
      }
      await saveLocalSetting<string>(key, null)
    },
  }
}

export const defaultCredentialStore = createCredentialStore()

/**
 * Produces a safe key compatible with Electron `secure-store.ts`'s regex `/^[a-z0-9:_-]{1,64}$/`.
 */
export function makeCredentialKey(provider: RemoteGitProviderId, accountId: string): string {
  const safeAccount = accountId
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '-')
    .slice(0, 36)
  return `${TOKEN_BUNDLE_PREFIX}${provider}:${safeAccount || 'default'}`
}

export async function saveTokenBundle(
  key: string,
  bundle: AuthTokenBundle | null,
  store: CredentialStore = defaultCredentialStore,
): Promise<void> {
  if (!bundle) {
    await store.remove(key)
    return
  }
  await store.set(key, JSON.stringify(bundle))
}

export async function loadTokenBundle(
  key: string,
  store: CredentialStore = defaultCredentialStore,
): Promise<AuthTokenBundle | null> {
  const raw = await store.get(key)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as AuthTokenBundle
    if (!parsed || typeof parsed.accessToken !== 'string' || !parsed.accessToken) return null
    return parsed
  } catch {
    return null
  }
}

/**
 * Normalizes a legacy `{ owner, repo, branch, token }` record or a partial
 * `RemoteRepositoryConfig` into a full `RemoteRepositoryConfig` without losing
 * any existing fields or changing the legacy cache key.
 */
export function migrateRepositoryConfig(raw: unknown): RemoteRepositoryConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const value = raw as Partial<RemoteRepositoryConfig & LegacyGitHubConfig>
  if (!value.owner || !value.repo || !value.branch) return null
  const provider: RemoteGitProviderId =
    value.provider === 'gitee' || value.provider === 'atomgit' || value.provider === 'github'
      ? value.provider
      : 'github'
  const isLegacy = !value.provider || !value.authMethod
  const authMethod =
    value.authMethod === 'oauth_pkce' || value.authMethod === 'device_flow' || value.authMethod === 'pat'
      ? value.authMethod
      : 'pat'
  if (authMethod === 'pat' && !value.token) return null
  if (authMethod !== 'pat' && !value.token && !value.credentialKey) return null

  return {
    provider,
    owner: value.owner,
    repo: value.repo,
    branch: value.branch,
    token: value.token || '',
    authMethod,
    accountId: value.accountId,
    fullName: value.fullName || `${value.owner}/${value.repo}`,
    private: value.private,
    authSession: value.authSession,
    credentialKey: value.credentialKey,
    migratedFromLegacy: value.migratedFromLegacy ?? (isLegacy ? true : undefined),
  }
}

export function loadLegacyLocalStorageConfig(): RemoteRepositoryConfig | null {
  try {
    const raw = JSON.parse(localStorage.getItem(LEGACY_CONFIG_KEY) || 'null') as unknown
    return migrateRepositoryConfig(raw)
  } catch {
    return null
  }
}

export async function saveActiveRepositoryConfig(config: RemoteRepositoryConfig | null): Promise<void> {
  const secureCache = typeof window !== 'undefined' ? window.markmapDesktop?.secureCache : undefined
  if (secureCache) {
    if (config) await secureCache.set(ACTIVE_REPO_KEY, JSON.stringify(config))
    else await secureCache.remove(ACTIVE_REPO_KEY)
    try { localStorage.removeItem(LEGACY_CONFIG_KEY) } catch { /* storage may be disabled */ }
    return
  }
  await saveLocalSetting<RemoteRepositoryConfig>(ACTIVE_REPO_KEY, config)
  try { localStorage.removeItem(LEGACY_CONFIG_KEY) } catch { /* storage may be disabled */ }
}

/**
 * Loads the active repository config from secure desktop storage or IndexedDB,
 * automatically migrating legacy `localStorage` and PAT-only records in place
 * while preserving the exact legacy IndexedDB cache key.
 */
export async function loadStoredActiveRepositoryConfig(): Promise<RemoteRepositoryConfig | null> {
  const secureCache = typeof window !== 'undefined' ? window.markmapDesktop?.secureCache : undefined
  if (secureCache) {
    const serialized = await secureCache.get(ACTIVE_REPO_KEY)
    if (serialized) {
      try {
        const migrated = migrateRepositoryConfig(JSON.parse(serialized))
        if (migrated) {
          if (migrated.migratedFromLegacy) {
            await secureCache.set(ACTIVE_REPO_KEY, JSON.stringify(migrated))
          }
          return migrated
        }
      } catch { /* fall through */ }
    }
  }
  const storedRaw = await loadLocalSetting<unknown>(ACTIVE_REPO_KEY)
  const stored = migrateRepositoryConfig(storedRaw)
  if (stored) {
    if (secureCache) {
      await secureCache.set(ACTIVE_REPO_KEY, JSON.stringify(stored))
      await saveLocalSetting(ACTIVE_REPO_KEY, null)
    } else if (stored.migratedFromLegacy) {
      await saveLocalSetting(ACTIVE_REPO_KEY, stored)
    }
    return stored
  }
  const legacy = loadLegacyLocalStorageConfig()
  if (!legacy) return null
  if (secureCache) await secureCache.set(ACTIVE_REPO_KEY, JSON.stringify(legacy))
  else await saveLocalSetting(ACTIVE_REPO_KEY, legacy)
  try { localStorage.removeItem(LEGACY_CONFIG_KEY) } catch { /* storage may be disabled */ }
  return legacy
}

export async function loadStoredRepositoryProfiles(): Promise<RemoteRepositoryProfile[]> {
  const secureCache = typeof window !== 'undefined' ? window.markmapDesktop?.secureCache : undefined
  const serialized = secureCache
    ? await secureCache.get(PROFILES_KEY)
    : await loadLocalSetting<string>(PROFILES_KEY)
  try {
    const rawProfiles = JSON.parse(serialized || '[]') as Array<Partial<RemoteRepositoryProfile>>
    const migrated: RemoteRepositoryProfile[] = []
    for (const item of rawProfiles) {
      const config = migrateRepositoryConfig(item?.config)
      if (!config) continue
      migrated.push({
        id: item.id || repositoryProfileId(config),
        config,
        updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : Date.now(),
        account: item.account,
        lastAuthError: item.lastAuthError,
      })
      if (migrated.length >= 20) break
    }
    return migrated
  } catch {
    return []
  }
}

export async function saveStoredRepositoryProfiles(profiles: RemoteRepositoryProfile[]): Promise<void> {
  const serialized = JSON.stringify(profiles.slice(0, 20))
  const secureCache = typeof window !== 'undefined' ? window.markmapDesktop?.secureCache : undefined
  if (secureCache) await secureCache.set(PROFILES_KEY, serialized)
  else await saveLocalSetting<string>(PROFILES_KEY, serialized)
}

/**
 * Exports a config object with all secret tokens stripped so ordinary config
 * exports never leak access tokens or refresh tokens.
 */
export function stripConfigSecrets(config: RemoteRepositoryConfig): Omit<RemoteRepositoryConfig, 'token' | 'authSession'> & {
  authMethod: RemoteRepositoryConfig['authMethod']
  repoKey: string
} {
  return {
    provider: config.provider,
    owner: config.owner,
    repo: config.repo,
    branch: config.branch,
    authMethod: config.authMethod,
    accountId: config.accountId,
    fullName: config.fullName,
    private: config.private,
    credentialKey: undefined,
    repoKey: repoKeyOf(config),
  }
}

/**
 * Checks whether switching between two configs keeps the same underlying repository
 * cache (e.g., switching auth method between OAuth and PAT on the same repo/branch).
 */
export function sharesSameRepositoryCache(
  current: RemoteRepositoryConfig,
  next: RemoteRepositoryConfig,
): boolean {
  return (
    current.provider === next.provider &&
    current.owner.toLowerCase() === next.owner.toLowerCase() &&
    current.repo.toLowerCase() === next.repo.toLowerCase() &&
    current.branch === next.branch
  )
}
