import { isDesktopShell } from "./desktopHub";
import { isTauri } from "./platform";

export type RuntimeMode = "desktop-hub" | "mobile-hub" | "cloud-web";

export interface OffdeskRuntimeGlobal {
  mode?: RuntimeMode;
  apiOrigin?: string;
  /** A private deployment's Cloud and website (see cloudEndpoints.ts). */
  cloudUrl?: string;
  siteUrl?: string;
}

declare global {
  interface Window {
    __OFFDESK_RUNTIME__?: OffdeskRuntimeGlobal;
  }
}

export interface RuntimeDetectInput {
  envMode?: string | null;
  envApiOrigin?: string | null;
  globalRuntime?: OffdeskRuntimeGlobal | null;
  search?: string;
  hostname?: string;
  origin?: string;
  isTauriApp?: boolean;
  isDesktop?: boolean;
}

const VALID_MODES = new Set<RuntimeMode>(["desktop-hub", "mobile-hub", "cloud-web"]);

function parseMode(raw: unknown): RuntimeMode | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim() as RuntimeMode;
  return VALID_MODES.has(trimmed) ? trimmed : null;
}

function isHostedCloudHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return lower === "offdesk.so" || lower.endsWith(".offdesk.so");
}

/**
 * Pure runtime mode resolver for the unified Offdesk UI:
 * 1. Explicit URL query override (`?mode=cloud-web`) for local preview / QA.
 * 2. Build-time `VITE_OFFDESK_MODE` (e.g. `pnpm build:cloud-web`).
 * 3. Server-injected `window.__OFFDESK_RUNTIME__.mode` (for private/self-hosted web deploys).
 * 4. Hosted web domain (`offdesk.so` / `*.offdesk.so`) when not inside Tauri.
 * 5. Fallback to existing Hub modes (`desktop-hub` vs `mobile-hub`).
 */
export function detectRuntimeMode(input: RuntimeDetectInput): RuntimeMode {
  if (input.search) {
    try {
      const params = new URLSearchParams(input.search);
      const fromQuery = parseMode(params.get("mode"));
      if (fromQuery) return fromQuery;
    } catch {
      // Ignore malformed query string
    }
  }

  const fromEnv = parseMode(input.envMode);
  if (fromEnv) return fromEnv;

  const fromGlobal = parseMode(input.globalRuntime?.mode);
  if (fromGlobal) return fromGlobal;

  if (!input.isTauriApp && input.hostname && isHostedCloudHostname(input.hostname)) {
    return "cloud-web";
  }

  return input.isDesktop ? "desktop-hub" : "mobile-hub";
}

function normalizeOrigin(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Resolves the Cloud API origin for `cloud-web` mode:
 * - Private/self-hosted deployments can set `VITE_OFFDESK_API_ORIGIN` or
 *   `window.__OFFDESK_RUNTIME__.apiOrigin`.
 * - Hosted `offdesk.so` defaults to same-origin (`""` relative paths / `window.location.origin`).
 */
export function detectCloudWebApiOrigin(input: Pick<RuntimeDetectInput, "envApiOrigin" | "globalRuntime" | "origin">): string {
  const fromGlobal = normalizeOrigin(input.globalRuntime?.apiOrigin);
  if (fromGlobal) return fromGlobal;

  const fromEnv = normalizeOrigin(input.envApiOrigin);
  if (fromEnv) return fromEnv;

  const fromOrigin = normalizeOrigin(input.origin);
  return fromOrigin ?? "";
}

export function resolveRuntimeMode(): RuntimeMode {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const win = typeof window !== "undefined" ? window : undefined;
  return detectRuntimeMode({
    envMode: env?.VITE_OFFDESK_MODE,
    globalRuntime: win?.__OFFDESK_RUNTIME__,
    search: win?.location?.search,
    hostname: win?.location?.hostname,
    isTauriApp: isTauri(),
    isDesktop: isDesktopShell(),
  });
}

export function resolveCloudWebApiOrigin(): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  const win = typeof window !== "undefined" ? window : undefined;
  return detectCloudWebApiOrigin({
    envApiOrigin: env?.VITE_OFFDESK_API_ORIGIN,
    globalRuntime: win?.__OFFDESK_RUNTIME__,
    origin: win?.location?.origin,
  });
}
