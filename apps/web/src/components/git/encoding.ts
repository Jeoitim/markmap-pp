import type { CachedMarkdownFile, RemoteGitProviderId, RepositoryIdentity } from './types'

export const DOCUMENT_EXTENSION_RE = /\.(?:md|markdown|mmd|mermaid)$/i

export function isSupportedDocumentPath(filePath: string): boolean {
  return DOCUMENT_EXTENSION_RE.test(filePath)
}

export function decodeBase64Utf8(value: string): string {
  const binary = atob(value.replace(/\s/g, ''))
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

export function encodeBase64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value)
  let binary = ''
  const chunkSize = 0x8000
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize))
  }
  return btoa(binary)
}

export function encodePathSegments(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/')
}

/**
 * Generates an isolated cache key for a repository + branch (+ provider & accountId).
 *
 * Backward compatibility: for legacy GitHub bindings without an explicit accountId,
 * preserves the exact historical key format `owner/repo@branch` so existing IndexedDB
 * cached drafts, edits, and virtual folders remain intact on upgrade.
 */
export function repoKeyOf(identity: {
  provider?: RemoteGitProviderId | 'local-git'
  owner: string
  repo: string
  branch: string
  accountId?: string
}): string {
  const provider = identity.provider || 'github'
  const base = `${identity.owner}/${identity.repo}@${identity.branch}`
  if (provider === 'github' && !identity.accountId) return base
  if (identity.accountId) return `${provider}:${identity.accountId}:${base}`
  return `${provider}:${base}`
}

export function repositoryProfileId(identity: {
  provider?: RemoteGitProviderId | 'local-git'
  owner: string
  repo: string
  accountId?: string
}): string {
  const provider = identity.provider || 'github'
  const base = `${identity.owner}/${identity.repo}`.toLowerCase()
  if (provider === 'github' && !identity.accountId) return base
  if (identity.accountId) return `${provider}:${identity.accountId.toLowerCase()}:${base}`
  return `${provider}:${base}`
}

export function toRepositoryIdentity(config: {
  provider?: RemoteGitProviderId | 'local-git'
  owner: string
  repo: string
  branch: string
  fullName?: string
  accountId?: string
}): RepositoryIdentity {
  return {
    provider: config.provider || 'github',
    owner: config.owner,
    repo: config.repo,
    branch: config.branch,
    fullName: config.fullName || `${config.owner}/${config.repo}`,
    accountId: config.accountId,
  }
}

export function generateCommitMessage(files: CachedMarkdownFile[]): string {
  if (files.length === 1) {
    const file = files[0]
    if (file.status === 'renamed') return `update: rename ${file.originalPath} to ${file.path}`
    if (file.status === 'added') return `update: add ${file.path}`
    if (file.status === 'deleted') return `update: delete ${file.path}`
    return `update: edit ${file.path}`
  }
  return `update: change ${files.map((file) => file.path).join(', ')}`
}

export function isFullCommitSha(value: string): boolean {
  return /^[0-9a-f]{40}$/i.test(value)
}
