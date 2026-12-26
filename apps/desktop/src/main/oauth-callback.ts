import type {
  DesktopOAuthCallbackPayload,
  DesktopOAuthProvider,
  DesktopStartOAuthRequest,
} from '../shared/contracts.js';

export const DESKTOP_OAUTH_SCHEME = 'markmap-pp';
export const DESKTOP_OAUTH_HOST = 'oauth';
export const DESKTOP_OAUTH_PATH = '/callback';
export const MAX_DESKTOP_OAUTH_URL_LENGTH = 2048;
export const DESKTOP_OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_OAUTH_STATES = 10;

const STATE_RE = /^[A-Za-z0-9_-]{16,128}$/;
const CODE_RE = /^[A-Za-z0-9._~+/=-]{1,256}$/;
const ERROR_RE = /^[A-Za-z0-9._-]{1,64}$/;
const INSTALLATION_ID_RE = /^\d{1,32}$/;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001f\u007f]/;
// eslint-disable-next-line no-control-regex
const UNSAFE_URL_CHARS_RE = /[\u0000-\u0020\u007f]/;

const OFFICIAL_AUTHORIZE_ENDPOINTS: Record<DesktopOAuthProvider, string> = {
  github: 'https://github.com/login/oauth/authorize',
  gitee: 'https://gitee.com/oauth/authorize',
  atomgit: 'https://atomgit.com/oauth/authorize',
};

function isDesktopOAuthProvider(value: unknown): value is DesktopOAuthProvider {
  return value === 'github' || value === 'gitee' || value === 'atomgit';
}

interface PendingStateEntry {
  provider: DesktopOAuthProvider;
  createdAt: number;
}

export class DesktopOAuthStateStore {
  private readonly entries = new Map<string, PendingStateEntry>();
  private readonly ttlMs: number;

  constructor(ttlMs = DESKTOP_OAUTH_STATE_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  private prune(now: number) {
    for (const [key, entry] of this.entries.entries()) {
      if (now - entry.createdAt > this.ttlMs) {
        this.entries.delete(key);
      }
    }
  }

  register(state: string, provider: DesktopOAuthProvider, now = Date.now()): void {
    if (!STATE_RE.test(state)) {
      throw new Error('OAuth state 格式无效');
    }
    if (!isDesktopOAuthProvider(provider)) {
      throw new Error('不支持的 Git 托管平台');
    }
    this.prune(now);
    while (this.entries.size >= MAX_PENDING_OAUTH_STATES) {
      const oldestKey = this.entries.keys().next().value;
      if (!oldestKey) break;
      this.entries.delete(oldestKey);
    }
    this.entries.set(state, { provider, createdAt: now });
  }

  consume(state: string, now = Date.now()): PendingStateEntry | null {
    this.prune(now);
    const entry = this.entries.get(state);
    if (!entry) return null;
    this.entries.delete(state);
    return entry;
  }

  peek(state: string, now = Date.now()): PendingStateEntry | null {
    this.prune(now);
    return this.entries.get(state) ?? null;
  }

  cancel(state?: string): void {
    if (typeof state === 'string' && state) {
      this.entries.delete(state);
      return;
    }
    this.entries.clear();
  }
}

export function validateDesktopOAuthStartRequest(request: unknown): DesktopStartOAuthRequest {
  if (!request || typeof request !== 'object') {
    throw new Error('桌面端 OAuth 启动参数无效');
  }
  const candidate = request as Partial<DesktopStartOAuthRequest>;
  if (!isDesktopOAuthProvider(candidate.provider)) {
    throw new Error('不支持的 Git 托管平台');
  }
  if (typeof candidate.state !== 'string' || !STATE_RE.test(candidate.state)) {
    throw new Error('OAuth state 格式无效');
  }
  if (
    typeof candidate.authorizeUrl !== 'string' ||
    !candidate.authorizeUrl ||
    candidate.authorizeUrl.length > MAX_DESKTOP_OAUTH_URL_LENGTH ||
    UNSAFE_URL_CHARS_RE.test(candidate.authorizeUrl)
  ) {
    throw new Error('OAuth 授权地址无效或过长');
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate.authorizeUrl);
  } catch {
    throw new Error('OAuth 授权地址格式无效');
  }

  const expectedEndpoint = OFFICIAL_AUTHORIZE_ENDPOINTS[candidate.provider];
  if (`${parsed.origin}${parsed.pathname}` !== expectedEndpoint) {
    throw new Error('已阻止非官方 OAuth 授权地址');
  }
  if (parsed.searchParams.get('state') !== candidate.state) {
    throw new Error('OAuth state 与授权地址不匹配');
  }

  const redirectUriRaw = parsed.searchParams.get('redirect_uri') || '';
  let redirectUrl: URL;
  try {
    redirectUrl = new URL(redirectUriRaw);
  } catch {
    throw new Error('桌面端 OAuth 回调地址无效');
  }
  const allowedRedirectScheme =
    redirectUrl.protocol === 'https:' ||
    (redirectUrl.protocol === 'http:' &&
      (redirectUrl.hostname === 'localhost' || redirectUrl.hostname === '127.0.0.1'));
  if (
    !allowedRedirectScheme ||
    redirectUrl.pathname !== '/oauth/desktop/callback' ||
    redirectUrl.search ||
    redirectUrl.hash
  ) {
    throw new Error('桌面端 OAuth 回调地址不在允许的中转路径中');
  }

  return {
    provider: candidate.provider,
    authorizeUrl: parsed.toString(),
    state: candidate.state,
  };
}

export function extractOAuthCallbackUrlFromArgv(argv: readonly string[]): string | null {
  const prefix = `${DESKTOP_OAUTH_SCHEME}://`;
  for (const arg of argv) {
    if (typeof arg !== 'string') continue;
    const trimmed = arg.trim();
    if (
      trimmed.length <= MAX_DESKTOP_OAUTH_URL_LENGTH &&
      trimmed.toLowerCase().startsWith(prefix)
    ) {
      return trimmed;
    }
  }
  return null;
}

export type DesktopOAuthCallbackValidationResult =
  | { ok: true; payload: DesktopOAuthCallbackPayload }
  | { ok: false; reason: string };

export function parseAndValidateDesktopOAuthCallback(
  rawUrl: unknown,
  stateStore: DesktopOAuthStateStore,
  now = Date.now(),
): DesktopOAuthCallbackValidationResult {
  if (typeof rawUrl !== 'string' || !rawUrl) {
    return { ok: false, reason: 'empty_url' };
  }
  if (rawUrl.length > MAX_DESKTOP_OAUTH_URL_LENGTH) {
    return { ok: false, reason: 'url_too_long' };
  }
  if (UNSAFE_URL_CHARS_RE.test(rawUrl)) {
    return { ok: false, reason: 'unsafe_characters' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }

  if (
    parsed.protocol !== `${DESKTOP_OAUTH_SCHEME}:` ||
    parsed.hostname !== DESKTOP_OAUTH_HOST ||
    parsed.pathname !== DESKTOP_OAUTH_PATH ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    parsed.hash
  ) {
    return { ok: false, reason: 'invalid_protocol_or_path' };
  }

  const state = (parsed.searchParams.get('state') || '').trim();
  if (!state || !STATE_RE.test(state)) {
    return { ok: false, reason: 'invalid_state' };
  }

  const codeRaw = (parsed.searchParams.get('code') || '').trim();
  const errorRaw = (parsed.searchParams.get('error') || '').trim();
  if (!codeRaw && !errorRaw) {
    return { ok: false, reason: 'missing_code_or_error' };
  }
  if (codeRaw && !CODE_RE.test(codeRaw)) {
    return { ok: false, reason: 'invalid_code' };
  }
  if (errorRaw && !ERROR_RE.test(errorRaw)) {
    return { ok: false, reason: 'invalid_error' };
  }

  const errorDescParam = parsed.searchParams.get('error_description');
  let errorDescription: string | undefined;
  if (errorDescParam !== null && errorDescParam !== '') {
    const trimmed = errorDescParam.trim();
    if (trimmed.length > 256 || CONTROL_CHARS_RE.test(trimmed)) {
      return { ok: false, reason: 'invalid_error_description' };
    }
    errorDescription = trimmed;
  }

  const installationIdParam = parsed.searchParams.get('installation_id');
  let installationId: string | undefined;
  if (installationIdParam !== null && installationIdParam !== '') {
    const trimmed = installationIdParam.trim();
    if (!INSTALLATION_ID_RE.test(trimmed)) {
      return { ok: false, reason: 'invalid_installation_id' };
    }
    installationId = trimmed;
  }

  const providerParam = parsed.searchParams.get('provider');
  let explicitProvider: DesktopOAuthProvider | undefined;
  if (providerParam !== null && providerParam !== '') {
    const normalized = providerParam.trim().toLowerCase();
    if (!isDesktopOAuthProvider(normalized)) {
      return { ok: false, reason: 'invalid_provider' };
    }
    explicitProvider = normalized;
  }

  // Verify and atomically consume the single-use CSRF state to block CSRF & replay attacks.
  const expected = stateStore.consume(state, now);
  if (!expected) {
    return { ok: false, reason: 'state_mismatch_or_replayed' };
  }
  if (explicitProvider && explicitProvider !== expected.provider) {
    return { ok: false, reason: 'provider_mismatch' };
  }

  const payload: DesktopOAuthCallbackPayload = {
    code: codeRaw || undefined,
    state,
    provider: expected.provider,
    error: errorRaw || undefined,
    error_description: errorDescription,
    installation_id: installationId,
  };

  return { ok: true, payload };
}
