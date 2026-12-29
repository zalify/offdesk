import { ApiError, eventsWsUrl, getAuthToken, getBaseUrl } from "./api";
import { isSecureConnection, secureFetch } from "./secureTransport";

export interface CachedOnePasswordVault {
  id: string;
  name: string;
}

export interface OnePasswordConfigStatus {
  connected: boolean;
  masked_preview: string | null;
  allowed_vaults: string[];
  allowed_machine_ids: string[];
  cached_vaults: CachedOnePasswordVault[];
  updated_at: number | null;
}

export interface SaveOnePasswordInput {
  service_account_token?: string;
  allowed_vaults?: string[];
  allowed_machine_ids?: string[];
  verify_machine_id?: string;
}

export interface TestOnePasswordResponse {
  ok: boolean;
  vaults: CachedOnePasswordVault[];
}

function currentAuthToken(): string | null {
  const direct = getAuthToken();
  if (direct) return direct;
  try {
    const ws = eventsWsUrl();
    const qIdx = ws.indexOf("?");
    if (qIdx === -1) return null;
    return new URLSearchParams(ws.slice(qIdx + 1)).get("token");
  } catch {
    return null;
  }
}

async function opRequest<T>(
  method: "GET" | "POST" | "DELETE",
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = {};
  const token = currentAuthToken();
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  const serialized = body !== undefined ? JSON.stringify(body) : undefined;
  if (serialized !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = isSecureConnection()
    ? await secureFetch(method, path, serialized, signal)
    : await fetch(`${getBaseUrl()}${path}`, {
        method,
        headers,
        body: serialized,
        signal,
      });

  if (!res.ok) {
    const text = await res.text();
    let message = text;
    try {
      const parsed = JSON.parse(text) as { error?: unknown };
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        message = parsed.error;
      }
    } catch {
      // Keep raw error text.
    }
    throw new ApiError(res.status, message);
  }
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export function isOnePasswordNotSupportedError(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 405);
}

export function getOnePasswordConfig(
  signal?: AbortSignal,
): Promise<OnePasswordConfigStatus> {
  return opRequest<OnePasswordConfigStatus>(
    "GET",
    "/api/integrations/1password",
    undefined,
    signal,
  );
}

export function saveOnePasswordConfig(
  input: SaveOnePasswordInput,
): Promise<OnePasswordConfigStatus> {
  return opRequest<OnePasswordConfigStatus>(
    "POST",
    "/api/integrations/1password",
    input,
  );
}

export function testOnePasswordConfig(
  machineId: string,
): Promise<TestOnePasswordResponse> {
  return opRequest<TestOnePasswordResponse>(
    "POST",
    "/api/integrations/1password/test",
    { machine_id: machineId },
  );
}

export function deleteOnePasswordConfig(): Promise<void> {
  return opRequest<void>("DELETE", "/api/integrations/1password");
}
