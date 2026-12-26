import type { GitProviderId } from './types'

export type GitProviderErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'rate_limited'
  | 'not_found'
  | 'conflict'
  | 'unsupported'
  | 'validation'
  | 'network'
  | 'aborted'
  | 'app_uninstalled'
  | 'repo_access_revoked'
  | 'refresh_expired'
  | 'server_error'

export interface GitProviderErrorOptions {
  code: GitProviderErrorCode
  provider: GitProviderId
  status?: number
  retryAfterSeconds?: number
  /** When true, UI should prompt user to reconnect while preserving all local drafts/caches. */
  requiresReauth?: boolean
  cause?: unknown
}

export class GitProviderError extends Error {
  readonly code: GitProviderErrorCode
  readonly provider: GitProviderId
  readonly status?: number
  readonly retryAfterSeconds?: number
  readonly requiresReauth: boolean

  constructor(message: string, options: GitProviderErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined)
    this.name = 'GitProviderError'
    this.code = options.code
    this.provider = options.provider
    this.status = options.status
    this.retryAfterSeconds = options.retryAfterSeconds
    this.requiresReauth = Boolean(options.requiresReauth)
  }
}

export function isGitProviderError(error: unknown): error is GitProviderError {
  return error instanceof GitProviderError
}

export function isAuthFailure(error: unknown): boolean {
  if (!isGitProviderError(error)) return false
  return error.requiresReauth || error.code === 'unauthorized' || error.code === 'refresh_expired' || error.code === 'app_uninstalled'
}

export function parseRetryAfterSeconds(headers: Headers): number | undefined {
  const retryAfter = headers.get('retry-after')
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds)
    const dateMs = Date.parse(retryAfter)
    if (Number.isFinite(dateMs)) {
      const diff = Math.ceil((dateMs - Date.now()) / 1000)
      if (diff > 0) return diff
    }
  }
  const resetHeader = headers.get('x-ratelimit-reset')
  if (resetHeader) {
    const resetEpoch = Number(resetHeader)
    if (Number.isFinite(resetEpoch) && resetEpoch > 0) {
      const diff = Math.ceil(resetEpoch - Date.now() / 1000)
      if (diff > 0) return diff
    }
  }
  return undefined
}

export function isRateLimitedResponse(status: number, headers: Headers, bodyMessage = ''): boolean {
  if (status === 429) return true
  if (status === 403) {
    const remaining = headers.get('x-ratelimit-remaining')
    if (remaining === '0') return true
    if (/rate limit|secondary rate limit|too many requests|请求过于频繁/i.test(bodyMessage)) return true
  }
  return false
}

export function sanitizeSecretText(value: string): string {
  return value
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{20,})\b/g, '[redacted-token]')
    .replace(/\b(?:github_pat_[A-Za-z0-9_]{20,})\b/g, '[redacted-token]')
    .replace(/(access_token=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(refresh_token=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(client_secret=)[^&\s]+/gi, '$1[redacted]')
    .replace(/(Authorization:\s*(?:Bearer|token)\s+)[^\s,]+/gi, '$1[redacted]')
}

export async function buildHttpProviderError(
  provider: GitProviderId,
  providerLabel: string,
  response: Response,
  fallbackMessages?: Partial<Record<GitProviderErrorCode, string>>,
): Promise<GitProviderError> {
  let detail = `${response.status} ${response.statusText}`.trim()
  try {
    const payload = (await response.json()) as {
      message?: string
      error_description?: string
      errorMessage?: string
      error?: string
    }
    const candidate = payload?.message || payload?.error_description || payload?.errorMessage || payload?.error
    if (candidate) detail = sanitizeSecretText(String(candidate))
  } catch {
    /* non-JSON error body */
  }

  const retryAfterSeconds = parseRetryAfterSeconds(response.headers)
  if (isRateLimitedResponse(response.status, response.headers, detail)) {
    const waitHint = retryAfterSeconds ? `，请在约 ${retryAfterSeconds} 秒后重试` : ''
    return new GitProviderError(
      fallbackMessages?.rate_limited || `${providerLabel} 请求过于频繁或触发限流${waitHint}`,
      { code: 'rate_limited', provider, status: response.status, retryAfterSeconds },
    )
  }

  if (response.status === 401) {
    return new GitProviderError(
      fallbackMessages?.unauthorized || `${providerLabel} 凭据无效或已过期，请重新授权（本地草稿与暂存修改已保留）`,
      { code: 'unauthorized', provider, status: 401, requiresReauth: true },
    )
  }

  if (response.status === 403) {
    const isRevoked = /integration not accessible|installation.*suspend|resource not accessible/i.test(detail)
    return new GitProviderError(
      isRevoked
        ? `${providerLabel} 应用授权已被撤销或该仓库未在授权范围内（本地草稿已保留）`
        : fallbackMessages?.forbidden || `${providerLabel} 拒绝访问，请确认账号或令牌具备仓库读写权限`,
      {
        code: isRevoked ? 'repo_access_revoked' : 'forbidden',
        provider,
        status: 403,
        requiresReauth: isRevoked,
      },
    )
  }

  if (response.status === 404) {
    return new GitProviderError(
      fallbackMessages?.not_found || `找不到 ${providerLabel} 仓库、分支或文件，请检查地址与授权范围`,
      { code: 'not_found', provider, status: 404 },
    )
  }

  if (response.status === 409 || response.status === 422) {
    const isConflict = response.status === 409 || /not a fast forward|already exists|sha.*does not match|conflict/i.test(detail)
    if (isConflict) {
      return new GitProviderError(
        fallbackMessages?.conflict || '远程仓库已发生变化，请刷新后再推送',
        { code: 'conflict', provider, status: response.status },
      )
    }
  }

  if (response.status >= 500) {
    return new GitProviderError(
      fallbackMessages?.server_error || `${providerLabel} 服务暂时不可用（${response.status}）`,
      { code: 'server_error', provider, status: response.status },
    )
  }

  return new GitProviderError(detail || `${providerLabel} 请求失败`, {
    code: 'validation',
    provider,
    status: response.status,
  })
}
