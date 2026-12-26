export type EmbedThemePreference = "dark" | "light";

export const DEFAULT_EMBED_ALLOWED_ORIGINS: readonly string[] = [
  "https://kitik.yunzhua.cc",
  "https://kitik-cn.yunzhua.cc",
  "https://console.kitik.ai",
];

export interface KitikContextMessage {
  type: "kitik:context" | "offdesk:context";
  customerId: string;
  customerName?: string;
  threadId?: string;
  channel?: string;
  theme?: EmbedThemePreference;
  customerAccessToken?: string;
}

export interface EmbedReadyMessage {
  type: "offdesk:ready";
}

export interface EmbedAuthExpiredMessage {
  type: "offdesk:auth_expired";
}

export interface EmbedCustomerAccessExpiredMessage {
  type: "offdesk:customer_access_expired";
  customerId: string;
}

export const KITIK_MESSAGE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export interface ParsedKitikMessageUri {
  target: "message";
  messageId: string;
  channel?: string;
  threadId?: string;
}

export type ParsedKitikUri = ParsedKitikMessageUri;

export interface EmbedNavigatePayload {
  type: "offdesk:navigate";
  target: "message";
  messageId: string;
  customerId?: string;
  channel?: string;
  threadId?: string;
}

export interface EmbedNavigateInput {
  target: "message";
  messageId: string;
  customerId?: string;
  channel?: string;
  threadId?: string;
}

export type EmbedOutboundMessage =
  | EmbedReadyMessage
  | EmbedAuthExpiredMessage
  | EmbedCustomerAccessExpiredMessage
  | EmbedNavigatePayload;

export interface EmbedUrlParams {
  embed: string | null;
  isEmbedChat: boolean;
  code: string | null;
  bot: string | null;
  customer: string | null;
  customerName: string | null;
  thread: string | null;
  channel: string | null;
  theme: EmbedThemePreference | null;
}

/**
 * Normalize an origin string (or full URL) to its canonical `scheme://host[:port]` origin.
 * Rejects wildcard `"*"`, `"null"`, non-http(s) schemes, and malformed values.
 */
export function normalizeEmbedOrigin(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "*" || trimmed.toLowerCase() === "null") {
    return null;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    if (!url.origin || url.origin === "null") {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Build the deduplicated embed origin allowlist:
 * defaults + Hub-provided `allowedOrigins` + current window origin (for local harness).
 */
export function buildAllowedEmbedOrigins(
  extraOrigins: readonly string[] = [],
  currentOrigin?: string | null,
): string[] {
  const seen = new Set<string>();
  const add = (candidate: string | null | undefined) => {
    const normalized = normalizeEmbedOrigin(candidate);
    if (normalized) seen.add(normalized);
  };
  for (const origin of DEFAULT_EMBED_ALLOWED_ORIGINS) add(origin);
  for (const origin of extraOrigins) add(origin);
  if (currentOrigin !== undefined) {
    add(currentOrigin);
  } else if (typeof window !== "undefined" && window.location?.origin) {
    add(window.location.origin);
  }
  return Array.from(seen);
}

/**
 * Strict origin allowlist validation. Never accepts `"*"`, `"null"`, or unlisted origins.
 */
export function isAllowedEmbedOrigin(
  origin: string | null | undefined,
  allowedOrigins: readonly string[] = buildAllowedEmbedOrigins(),
): boolean {
  const normalized = normalizeEmbedOrigin(origin);
  if (!normalized) return false;
  for (const allowed of allowedOrigins) {
    const normAllowed = normalizeEmbedOrigin(allowed);
    if (normAllowed && normAllowed === normalized) {
      return true;
    }
  }
  return false;
}

/**
 * Resolve the initial parent origin from `document.referrer`, only if it passes allowlist validation.
 * Never falls back to `"*"`.
 */
export function resolveInitialParentOrigin(
  allowedOrigins: readonly string[] = buildAllowedEmbedOrigins(),
  referrer?: string | null,
): string | null {
  const rawReferrer =
    referrer !== undefined
      ? referrer
      : typeof document !== "undefined"
        ? document.referrer
        : "";
  const refOrigin = normalizeEmbedOrigin(rawReferrer);
  if (!refOrigin) return null;
  return isAllowedEmbedOrigin(refOrigin, allowedOrigins) ? refOrigin : null;
}

function parseOptionalNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const KITIK_URI_RE =
  /^kitik:\/\/([a-z][a-z0-9_-]{0,31})\/([^/?#\s]+)(?:\?([^#\s]*))?(?:#[^\s]*)?$/i;

function parseSafeOptionalParam(value: string | null | undefined): string | undefined {
  const trimmed = parseOptionalNonEmptyString(value);
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * Parse and validate an extensible `kitik://<target>/<id>?...` deep link.
 * v1 accepts `target === "message"` with `<messageId>` strictly matching
 * `/^[A-Za-z0-9_-]{8,64}$/` plus optional trimmed `channel` and `thread`
 * (mapped to `threadId`) query parameters.
 */
export function parseKitikUri(rawUrl: string): ParsedKitikUri | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return null;

  const match = KITIK_URI_RE.exec(trimmed);
  if (!match) return null;

  const target = match[1].toLowerCase();
  if (target !== "message") {
    return null;
  }

  const messageId = match[2];
  if (!KITIK_MESSAGE_ID_RE.test(messageId)) {
    return null;
  }

  let channel: string | undefined;
  let threadId: string | undefined;
  const rawQuery = match[3];
  if (rawQuery) {
    const params = new URLSearchParams(rawQuery);
    channel = parseSafeOptionalParam(params.get("channel"));
    threadId = parseSafeOptionalParam(params.get("thread"));
  }

  return {
    target: "message",
    messageId,
    ...(channel !== undefined ? { channel } : {}),
    ...(threadId !== undefined ? { threadId } : {}),
  };
}

export function parseEmbedTheme(value: unknown): EmbedThemePreference | null {
  if (value === "dark" || value === "light") return value;
  return null;
}

/**
 * Type-safe parser for inbound `Kitik -> Offdesk` `kitik:context` / `offdesk:context` postMessages.
 */
export function parseKitikContextMessage(data: unknown): KitikContextMessage | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return null;
  }
  const record = data as Record<string, unknown>;
  if (record.type !== "kitik:context" && record.type !== "offdesk:context") {
    return null;
  }
  const customerId = parseOptionalNonEmptyString(record.customerId);
  if (!customerId) {
    return null;
  }
  const customerName = parseOptionalNonEmptyString(record.customerName);
  const threadId = parseOptionalNonEmptyString(record.threadId);
  const channel = parseOptionalNonEmptyString(record.channel);
  const theme = parseEmbedTheme(record.theme) ?? undefined;
  const customerAccessToken = parseOptionalNonEmptyString(
    record.customerAccessToken,
  );

  return {
    type: record.type,
    customerId,
    ...(customerName !== undefined ? { customerName } : {}),
    ...(threadId !== undefined ? { threadId } : {}),
    ...(channel !== undefined ? { channel } : {}),
    ...(theme !== undefined ? { theme } : {}),
    ...(customerAccessToken !== undefined ? { customerAccessToken } : {}),
  };
}

export interface PostMessageTarget {
  postMessage: (message: unknown, targetOrigin: string) => void;
}

export interface ReactNativeWebViewTarget {
  postMessage: (message: string) => void;
}

export interface NativeWebViewHostLike {
  parent?: unknown;
  ReactNativeWebView?: {
    postMessage?: unknown;
  } | null;
}

declare global {
  interface Window {
    ReactNativeWebView?: ReactNativeWebViewTarget;
    __kitikReceiveNativeMessage?: (raw: unknown) => void;
  }
}

/**
 * True ONLY when running at the top level inside a React Native WebView
 * (`window.parent === window && typeof window.ReactNativeWebView?.postMessage === "function"`).
 * Always returns `false` inside any Web iframe (`window.parent !== window`) so Web iframe
 * strict origin allowlist validation can never be bypassed.
 */
export function isReactNativeWebViewHost(
  win: NativeWebViewHostLike | null | undefined = typeof window !== "undefined"
    ? window
    : undefined,
): boolean {
  if (!win) return false;
  return (
    win.parent === win &&
    typeof win.ReactNativeWebView?.postMessage === "function"
  );
}

/**
 * Parse an inbound native WebView context payload delivered via
 * `window.__kitikReceiveNativeMessage(raw)`. Accepts either an object or a
 * JSON-encoded string, then validates strictly with `parseKitikContextMessage`.
 */
export function parseNativeKitikContextMessage(
  raw: unknown,
): KitikContextMessage | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      return parseKitikContextMessage(parsed);
    } catch {
      return null;
    }
  }
  return parseKitikContextMessage(raw);
}

function resolveReactNativeWebViewTarget(
  win: NativeWebViewHostLike | null | undefined = typeof window !== "undefined"
    ? window
    : undefined,
): ReactNativeWebViewTarget | null {
  if (!isReactNativeWebViewHost(win)) return null;
  return win!.ReactNativeWebView as ReactNativeWebViewTarget;
}

function resolveDefaultParentTarget(): PostMessageTarget | null {
  if (typeof window === "undefined") return null;
  if (!window.parent || window.parent === window) return null;
  return window.parent;
}

function postValidatedEmbedMessage(
  message: EmbedOutboundMessage,
  targetOrigin: string | null | undefined,
  allowedOrigins: readonly string[] = buildAllowedEmbedOrigins(),
  targetWindow?: PostMessageTarget | null,
  hostWindow?: NativeWebViewHostLike | null,
): boolean {
  // Native React Native WebView bridge (top-level only, never inside a Web iframe).
  if (targetWindow === undefined) {
    const rnTarget = resolveReactNativeWebViewTarget(
      hostWindow !== undefined
        ? hostWindow
        : typeof window !== "undefined"
          ? window
          : undefined,
    );
    if (rnTarget) {
      rnTarget.postMessage(JSON.stringify(message));
      return true;
    }
  }

  // Strict Web iframe origin-validated postMessage (zero weakening).
  const normalizedTarget = normalizeEmbedOrigin(targetOrigin);
  if (!normalizedTarget || !isAllowedEmbedOrigin(normalizedTarget, allowedOrigins)) {
    return false;
  }
  const target = targetWindow !== undefined ? targetWindow : resolveDefaultParentTarget();
  if (!target || typeof target.postMessage !== "function") {
    return false;
  }
  target.postMessage(message, normalizedTarget);
  return true;
}

/**
 * Post `{ type: "offdesk:ready" }` to a strictly validated parent origin (never `"*"`),
 * or via `window.ReactNativeWebView.postMessage(JSON.stringify(...))` when top-level in native WebView.
 */
export function sendEmbedReady(
  targetOrigin: string | null | undefined,
  allowedOrigins: readonly string[] = buildAllowedEmbedOrigins(),
  targetWindow?: PostMessageTarget | null,
  hostWindow?: NativeWebViewHostLike | null,
): boolean {
  return postValidatedEmbedMessage(
    { type: "offdesk:ready" },
    targetOrigin,
    allowedOrigins,
    targetWindow,
    hostWindow,
  );
}

/**
 * Post `{ type: "offdesk:auth_expired" }` to a strictly validated parent origin (never `"*"`),
 * or via `window.ReactNativeWebView.postMessage(JSON.stringify(...))` when top-level in native WebView.
 */
export function sendEmbedAuthExpired(
  targetOrigin: string | null | undefined,
  allowedOrigins: readonly string[] = buildAllowedEmbedOrigins(),
  targetWindow?: PostMessageTarget | null,
  hostWindow?: NativeWebViewHostLike | null,
): boolean {
  return postValidatedEmbedMessage(
    { type: "offdesk:auth_expired" },
    targetOrigin,
    allowedOrigins,
    targetWindow,
    hostWindow,
  );
}

/**
 * Post `{ type: "offdesk:customer_access_expired", customerId }` to a strictly
 * validated parent origin (never `"*"`), or via `ReactNativeWebView.postMessage`
 * when top-level in native WebView, so the host can refresh `customerAccessToken`.
 */
export function sendEmbedCustomerAccessExpired(
  customerId: string,
  targetOrigin: string | null | undefined,
  allowedOrigins: readonly string[] = buildAllowedEmbedOrigins(),
  targetWindow?: PostMessageTarget | null,
  hostWindow?: NativeWebViewHostLike | null,
): boolean {
  const normalizedCustomerId = parseOptionalNonEmptyString(customerId);
  if (!normalizedCustomerId) return false;
  return postValidatedEmbedMessage(
    {
      type: "offdesk:customer_access_expired",
      customerId: normalizedCustomerId,
    },
    targetOrigin,
    allowedOrigins,
    targetWindow,
    hostWindow,
  );
}

/**
 * Post `{ type: "offdesk:navigate", target: "message", messageId, ... }` to a
 * strictly validated parent origin (never `"*"`), or via `ReactNativeWebView.postMessage`
 * when top-level in native WebView. Only includes `customerId`, `channel`, and `threadId`
 * when non-empty.
 */
export function sendEmbedNavigate(
  input: EmbedNavigateInput,
  targetOrigin?: string | null,
  allowedOrigins: readonly string[] = buildAllowedEmbedOrigins(),
  targetWindow?: PostMessageTarget | null,
  hostWindow?: NativeWebViewHostLike | null,
): boolean {
  if (!input || input.target !== "message") return false;
  const messageId = parseOptionalNonEmptyString(input.messageId);
  if (!messageId || !KITIK_MESSAGE_ID_RE.test(messageId)) {
    return false;
  }

  const customerId = parseSafeOptionalParam(input.customerId);
  const channel = parseSafeOptionalParam(input.channel);
  const threadId = parseSafeOptionalParam(input.threadId);

  const payload: EmbedNavigatePayload = {
    type: "offdesk:navigate",
    target: "message",
    messageId,
    ...(customerId !== undefined ? { customerId } : {}),
    ...(channel !== undefined ? { channel } : {}),
    ...(threadId !== undefined ? { threadId } : {}),
  };

  return postValidatedEmbedMessage(
    payload,
    targetOrigin,
    allowedOrigins,
    targetWindow,
    hostWindow,
  );
}

/**
 * Parse `?embed=chat&code=...&bot=...&customer=...&customerName=...&thread=...&channel=...&theme=...`.
 */
export function parseEmbedUrlParams(search: string): EmbedUrlParams {
  const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  const getTrimmed = (key: string): string | null => {
    const val = params.get(key);
    if (val === null) return null;
    const trimmed = val.trim();
    return trimmed.length > 0 ? trimmed : null;
  };

  const embed = getTrimmed("embed");
  return {
    embed,
    isEmbedChat: embed === "chat",
    code: getTrimmed("code"),
    bot: getTrimmed("bot"),
    customer: getTrimmed("customer"),
    customerName: getTrimmed("customerName"),
    thread: getTrimmed("thread"),
    channel: getTrimmed("channel"),
    theme: parseEmbedTheme(getTrimmed("theme")),
  };
}

/**
 * Check whether the current page URL is in `?embed=chat` mode.
 */
export function isEmbedChatMode(search?: string): boolean {
  const raw =
    search !== undefined
      ? search
      : typeof window !== "undefined" && window.location
        ? window.location.search
        : "";
  return parseEmbedUrlParams(raw).isEmbedChat;
}

/**
 * Remove the one-time `?code=` parameter from the browser URL without reloading.
 */
export function stripEmbedCodeFromUrl(win?: Window): void {
  const target = win ?? (typeof window !== "undefined" ? window : undefined);
  if (!target || !target.location || !target.history) return;
  try {
    const url = new URL(target.location.href);
    if (!url.searchParams.has("code")) return;
    url.searchParams.delete("code");
    const nextSearch = url.searchParams.toString();
    const nextUrl = `${url.pathname}${nextSearch ? `?${nextSearch}` : ""}${url.hash}`;
    target.history.replaceState({}, "", nextUrl);
  } catch {
    // Ignore history restrictions in sandboxed environments
  }
}
