export const CLOUD_OAUTH_CLIENT_ID = "offdesk-app";
export const CLOUD_OAUTH_SCOPES = "openid profile email offline_access";
export const CLOUD_OAUTH_DESKTOP_REDIRECT = "dev.offdesk.odk:/oauth/callback";
export const CLOUD_OAUTH_IOS_REDIRECT = "dev.offdesk.odk:/oauth/callback";
const PKCE_STORAGE_KEY = "offdesk:cloud:oauth_pkce";

/**
 * What an access token is asked for: Cloud's JSON API, by the address Cloud itself goes
 * by. Offdesk's own Cloud is reached at app.offdesk.so but still issues tokens for
 * https://offdesk.so/api (its PUBLIC_ORIGIN), and refuses the sign-in outright
 * (`invalid_target`) when asked for app.offdesk.so/api. Any other Cloud goes by the
 * address it is reached at.
 */
export function cloudApiResource(baseUrl: string): string {
  const origin = baseUrl.replace(/\/+$/, "");
  return /^https:\/\/app\.offdesk\.so$/i.test(origin) ? "https://offdesk.so/api" : `${origin}/api`;
}

export interface CloudOAuthTokenResponse {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

interface PendingPkceState {
  baseUrl: string;
  verifier: string;
  state: string;
  redirectUri: string;
  createdAt: number;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function generateRandomUrlSafe(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function computeS256Challenge(verifier: string): Promise<string> {
  const encoded = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return base64UrlEncode(new Uint8Array(digest));
}

export function resolveCloudOAuthRedirectUri(opts?: { isIos?: boolean; webOrigin?: string }): string {
  if (opts?.isIos) return CLOUD_OAUTH_IOS_REDIRECT;
  if (opts?.webOrigin) return `${opts.webOrigin.replace(/\/+$/, "")}/oauth/callback`;
  return CLOUD_OAUTH_DESKTOP_REDIRECT;
}

export async function buildCloudAuthorizeUrl(params: {
  baseUrl: string;
  redirectUri?: string;
  verifier?: string;
  state?: string;
}): Promise<{ url: string; verifier: string; state: string; redirectUri: string }> {
  const origin = params.baseUrl.replace(/\/+$/, "");
  const verifier = params.verifier ?? generateRandomUrlSafe(32);
  const state = params.state ?? generateRandomUrlSafe(24);
  const redirectUri = params.redirectUri ?? CLOUD_OAUTH_DESKTOP_REDIRECT;
  const challenge = await computeS256Challenge(verifier);

  const authUrl = new URL(`${origin}/api/auth/oauth2/authorize`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("client_id", CLOUD_OAUTH_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", redirectUri);
  authUrl.searchParams.set("scope", CLOUD_OAUTH_SCOPES);
  authUrl.searchParams.set("code_challenge", challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("resource", cloudApiResource(origin));

  return {
    url: authUrl.toString(),
    verifier,
    state,
    redirectUri,
  };
}

export function savePendingPkce(pending: PendingPkceState): void {
  try {
    localStorage.setItem(PKCE_STORAGE_KEY, JSON.stringify(pending));
  } catch {
    // Best-effort storage
  }
}

export function loadPendingPkce(): PendingPkceState | null {
  try {
    const raw = localStorage.getItem(PKCE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingPkceState>;
    if (
      typeof parsed?.baseUrl === "string" &&
      typeof parsed?.verifier === "string" &&
      typeof parsed?.state === "string" &&
      typeof parsed?.redirectUri === "string"
    ) {
      return parsed as PendingPkceState;
    }
    return null;
  } catch {
    return null;
  }
}

export function clearPendingPkce(): void {
  try {
    localStorage.removeItem(PKCE_STORAGE_KEY);
  } catch {
    // Best-effort cleanup
  }
}

export function parseCloudOAuthCallback(rawUrl: string): {
  code: string;
  state: string | null;
} | null {
  try {
    const parsed = new URL(rawUrl);
    const code = parsed.searchParams.get("code")?.trim();
    if (!code) return null;
    const state = parsed.searchParams.get("state")?.trim() ?? null;
    return { code, state };
  } catch {
    return null;
  }
}

/**
 * What Cloud says when it sends the sign-in back without a code (`error`, and its own
 * words in `error_description`), or null when the address carries no refusal.
 */
export function parseCloudOAuthCallbackError(rawUrl: string): {
  error: string;
  description: string | null;
  state: string | null;
} | null {
  try {
    const parsed = new URL(rawUrl);
    const error = parsed.searchParams.get("error")?.trim();
    if (!error) return null;
    return {
      error,
      description: parsed.searchParams.get("error_description")?.trim() || null,
      state: parsed.searchParams.get("state")?.trim() ?? null,
    };
  } catch {
    return null;
  }
}

function parseTokenPayload(data: Record<string, unknown>): CloudOAuthTokenResponse {
  const accessToken = typeof data.access_token === "string" ? data.access_token.trim() : "";
  if (!accessToken) {
    throw new Error("Cloud OAuth token response missing access_token");
  }
  const refreshToken =
    typeof data.refresh_token === "string" && data.refresh_token.trim().length > 0
      ? data.refresh_token.trim()
      : undefined;
  const expiresIn =
    typeof data.expires_in === "number" && Number.isFinite(data.expires_in)
      ? data.expires_in
      : undefined;
  const expiresAt = expiresIn ? Date.now() + expiresIn * 1000 : undefined;
  return { accessToken, refreshToken, expiresAt };
}

export async function exchangeCloudOAuthCode(params: {
  baseUrl: string;
  code: string;
  verifier: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}): Promise<CloudOAuthTokenResponse> {
  const origin = params.baseUrl.replace(/\/+$/, "");
  const fetchFn = params.fetchImpl ?? fetch;
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: CLOUD_OAUTH_CLIENT_ID,
    code: params.code,
    code_verifier: params.verifier,
    redirect_uri: params.redirectUri,
    resource: cloudApiResource(origin),
  });
  const res = await fetchFn(`${origin}/api/auth/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: form.toString(),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err =
      typeof data.error_description === "string"
        ? data.error_description
        : typeof data.error === "string"
          ? data.error
          : `HTTP ${res.status}`;
    throw new Error(`Cloud OAuth code exchange failed: ${err}`);
  }
  return parseTokenPayload(data);
}

export async function refreshCloudAccessToken(params: {
  baseUrl: string;
  refreshToken: string;
  fetchImpl?: typeof fetch;
}): Promise<CloudOAuthTokenResponse> {
  const origin = params.baseUrl.replace(/\/+$/, "");
  const fetchFn = params.fetchImpl ?? fetch;
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: CLOUD_OAUTH_CLIENT_ID,
    refresh_token: params.refreshToken,
    resource: cloudApiResource(origin),
  });
  const res = await fetchFn(`${origin}/api/auth/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: form.toString(),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    const err =
      typeof data.error_description === "string"
        ? data.error_description
        : typeof data.error === "string"
          ? data.error
          : `HTTP ${res.status}`;
    throw new Error(`Cloud OAuth token refresh failed: ${err}`);
  }
  return parseTokenPayload(data);
}
