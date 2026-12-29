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

export function normalizeOnePasswordStatus(
  raw: unknown,
): OnePasswordConfigStatus {
  const obj =
    raw && typeof raw === "object"
      ? (raw as Record<string, unknown>)
      : {};
  const asStrings = (v: unknown): string[] =>
    Array.isArray(v)
      ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : [];
  const cached_vaults: CachedOnePasswordVault[] = Array.isArray(
    obj.cached_vaults,
  )
    ? obj.cached_vaults
        .filter(
          (v): v is Record<string, unknown> =>
            Boolean(v) && typeof v === "object",
        )
        .map((v) => ({
          id: typeof v.id === "string" ? v.id : "",
          name: typeof v.name === "string" ? v.name : "",
        }))
        .filter((v) => v.id.length > 0 || v.name.length > 0)
    : [];
  return {
    connected: obj.connected === true,
    masked_preview:
      typeof obj.masked_preview === "string" ? obj.masked_preview : null,
    allowed_vaults: asStrings(obj.allowed_vaults),
    allowed_machine_ids: asStrings(obj.allowed_machine_ids),
    cached_vaults,
    updated_at:
      typeof obj.updated_at === "number" && Number.isFinite(obj.updated_at)
        ? obj.updated_at
        : null,
  };
}

export async function getOnePasswordConfig(
  signal?: AbortSignal,
): Promise<OnePasswordConfigStatus> {
  const raw = await opRequest<unknown>(
    "GET",
    "/api/integrations/1password",
    undefined,
    signal,
  );
  return normalizeOnePasswordStatus(raw);
}

export async function saveOnePasswordConfig(
  input: SaveOnePasswordInput,
): Promise<OnePasswordConfigStatus> {
  const raw = await opRequest<unknown>(
    "POST",
    "/api/integrations/1password",
    input,
  );
  return normalizeOnePasswordStatus(raw);
}

export async function testOnePasswordConfig(
  machineId: string,
): Promise<TestOnePasswordResponse> {
  const raw = await opRequest<unknown>(
    "POST",
    "/api/integrations/1password/test",
    { machine_id: machineId },
  );
  const obj =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const normalized = normalizeOnePasswordStatus({ cached_vaults: obj.vaults });
  return {
    ok: obj.ok === true,
    vaults: normalized.cached_vaults,
  };
}

export function deleteOnePasswordConfig(): Promise<void> {
  return opRequest<void>("DELETE", "/api/integrations/1password");
}
