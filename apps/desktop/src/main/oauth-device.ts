import type { DesktopDeviceCodeResponse } from '../shared/contracts.js';

const GITHUB_DEVICE_CODE_URL = 'https://github.com/login/device/code';
const GITHUB_ACCESS_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const MAX_PARAM_LENGTH = 512;

function assertValidClientId(clientId: unknown): string {
  if (typeof clientId !== 'string' || !/^[A-Za-z0-9._-]{4,128}$/.test(clientId.trim())) {
    throw new Error('GitHub App Client ID 格式无效');
  }
  return clientId.trim();
}

function assertBoundedToken(value: unknown, label: string): string {
  if (typeof value !== 'string') throw new Error(`${label} 无效`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_PARAM_LENGTH || /\s/.test(trimmed)) {
    throw new Error(`${label} 格式无效`);
  }
  return trimmed;
}

async function postGitHubForm<T>(url: string, body: Record<string, string>): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams(body).toString(),
  });
  const payload = (await response.json().catch(() => ({}))) as T & {
    error?: string;
    error_description?: string;
  };
  if (!response.ok && !payload.error) {
    throw new Error(`GitHub 授权请求失败（HTTP ${response.status}）`);
  }
  return payload;
}

/**
 * Initiates GitHub App Device Authorization Flow directly from Electron's main
 * process (bypasses browser CORS without needing any backend worker or secret).
 */
export async function startGitHubDeviceFlow(clientIdInput: unknown): Promise<DesktopDeviceCodeResponse> {
  const clientId = assertValidClientId(clientIdInput);
  const payload = await postGitHubForm<{
    device_code?: string;
    user_code?: string;
    verification_uri?: string;
    verification_uri_complete?: string;
    expires_in?: number;
    interval?: number;
    error?: string;
    error_description?: string;
  }>(GITHUB_DEVICE_CODE_URL, { client_id: clientId });

  if (payload.error || !payload.device_code || !payload.user_code || !payload.verification_uri) {
    throw new Error(payload.error_description || payload.error || '无法发起 GitHub 设备授权');
  }

  return {
    deviceCode: payload.device_code,
    userCode: payload.user_code,
    verificationUri: payload.verification_uri,
    verificationUriComplete: payload.verification_uri_complete,
    expiresIn: Number(payload.expires_in) || 900,
    interval: Number(payload.interval) || 5,
  };
}

/**
 * Polls GitHub's device token endpoint once. Returns the raw OAuth payload so
 * the renderer state machine handles `authorization_pending`, `slow_down`,
 * `expired_token`, and `access_denied` cleanly.
 */
export async function pollGitHubDeviceToken(
  clientIdInput: unknown,
  deviceCodeInput: unknown,
): Promise<Record<string, unknown>> {
  const clientId = assertValidClientId(clientIdInput);
  const deviceCode = assertBoundedToken(deviceCodeInput, '设备授权码');
  return postGitHubForm<Record<string, unknown>>(GITHUB_ACCESS_TOKEN_URL, {
    client_id: clientId,
    device_code: deviceCode,
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
  });
}

/**
 * Refreshes a GitHub App user access token issued via Device Flow.
 * Per GitHub's official docs, Device Flow refresh tokens do NOT require a
 * `client_secret` — keeping desktop builds completely secret-free.
 */
export async function refreshGitHubDeviceToken(
  clientIdInput: unknown,
  refreshTokenInput: unknown,
): Promise<Record<string, unknown>> {
  const clientId = assertValidClientId(clientIdInput);
  const refreshToken = assertBoundedToken(refreshTokenInput, '刷新令牌');
  return postGitHubForm<Record<string, unknown>>(GITHUB_ACCESS_TOKEN_URL, {
    client_id: clientId,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
}
