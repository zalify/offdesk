export type EmbedThemePreference = "dark" | "light";

export type EmbedScopeType = "entity" | "workspace";

export type HostEntityStatusState = "open" | "done" | "reopened" | "unavailable";

export interface HostEntityStatusEntry {
  state: HostEntityStatusState;
  label?: string;
  updatedAt?: string;
}

export const DEFAULT_EMBED_ALLOWED_ORIGINS: readonly string[] = [
  "https://kitik.yunzhua.cc",
  "https://kitik-cn.yunzhua.cc",
  "https://console.kitik.ai",
];

export interface KitikContextMessage {
  type: "host:context" | "kitik:context" | "offdesk:context";
  customerId: string;
  customerName?: string;
  threadId?: string;
  channel?: string;
  theme?: EmbedThemePreference;
  customerAccessToken?: string;
  scopeType?: EmbedScopeType;
  entityType?: string;
  entityId?: string;
  partitionKey?: string;
  businessTimezone?: string;
}

export type HostContextMessage = KitikContextMessage;

/**
 * Hint-only host event indicating an entity may have changed in the host UI.
 * Consumers MUST NOT mutate card status directly from this hint; instead they
 * must re-query authoritative status via `sendEmbedQueryStatus`.
 */
export interface HostEntityUpdatedMessage {
  type: "host:entity_updated";
  entityType: string;
  entityId: string;
  event?: string;
  updatedAt: string;
}

export interface HostStatusResultMessage {
  type: "host:status_result";
  requestId: string;
  statuses: Record<string, HostEntityStatusEntry>;
}

export type HostInboundMessage =
  | KitikContextMessage
  | HostEntityUpdatedMessage
  | HostStatusResultMessage;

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
export const FORBIDDEN_MAGIC_ALL_ID = "__all__";

export interface ParsedKitikMessageUri {
  target: "message";
  messageId: string;
  channel?: string;
  threadId?: string;
}

export interface ParsedKitikCustomerUri {
  target: "customer";
  customerId: string;
  channel?: string;
  threadId?: string;
}

export type ParsedKitikUri = ParsedKitikMessageUri | ParsedKitikCustomerUri;

export interface EmbedNavigateMessagePayload {
  type: "offdesk:navigate";
  target: "message";
  messageId: string;
  customerId?: string;
  channel?: string;
  threadId?: string;
}

export interface EmbedNavigateCustomerPayload {
  type: "offdesk:navigate";
  target: "customer";
  customerId: string;
  targetType: "customer";
  targetId: string;
  channel?: string;
  threadId?: string;
}

export interface EmbedNavigateEntityPayload {
  type: "offdesk:navigate";
  target: "entity";
  targetType: string;
  targetId: string;
  customerId?: string;
  channel?: string;
  threadId?: string;
}

export type EmbedNavigatePayload =
  | EmbedNavigateMessagePayload
  | EmbedNavigateCustomerPayload
  | EmbedNavigateEntityPayload;

export interface EmbedNavigateMessageInput {
  target: "message";
  messageId: string;
  customerId?: string;
  channel?: string;
  threadId?: string;
}

export interface EmbedNavigateCustomerInput {
  target: "customer";
  customerId: string;
  threadId?: string;
  channel?: string;
  targetType?: "customer";
  targetId?: string;
}

export interface EmbedNavigateEntityInput {
  target: "entity";
  targetType: string;
  targetId: string;
  customerId?: string;
  threadId?: string;
  channel?: string;
}

export type EmbedNavigateInput =
  | EmbedNavigateMessageInput
  | EmbedNavigateCustomerInput
  | EmbedNavigateEntityInput;

export interface EmbedQueryStatusEntity {
  entityType: string;
  entityId: string;
  since?: string;
  issueVersion?: string;
}

export interface EmbedQueryStatusInput {
  requestId: string;
  entities: readonly EmbedQueryStatusEntity[];
}

export interface EmbedQueryStatusPayload {
  type: "offdesk:query_status";
  requestId: string;
  entities: EmbedQueryStatusEntity[];
}

export type EmbedOutboundMessage =
  | EmbedReadyMessage
  | EmbedAuthExpiredMessage
  | EmbedCustomerAccessExpiredMessage
  | EmbedNavigatePayload
  | EmbedQueryStatusPayload;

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
  scopeType: EmbedScopeType | null;
  entityType: string | null;
  entityId: string | null;
  partitionKey: string | null;
  businessTimezone: string | null;
}

const VALID_HOST_STATUS_STATES = new Set<HostEntityStatusState>([
  "open",
  "done",
  "reopened",
  "unavailable",
]);

const FORBIDDEN_RECORD_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export const MAX_QUERY_STATUS_ENTITIES = 50;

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

function parseSafeOptionalParam(value: unknown): string | undefined {
  const trimmed = parseOptionalNonEmptyString(value);
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return undefined;
  return trimmed;
}

function unwrapRawRecord(raw: unknown): Record<string, unknown> | null {
  let candidate: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return null;
  }
  return candidate as Record<string, unknown>;
}

/**
 * Parse and validate an extensible `kitik://<target>/<id>?...` deep link.
 * Supports `target === "message"` and `target === "customer"` with `<id>`
 * strictly matching `/^[A-Za-z0-9_-]{8,64}$/` (never `"__all__"`) plus optional
 * trimmed `channel` and `thread` (mapped to `threadId`) query parameters.
 */
export function parseKitikUri(rawUrl: string): ParsedKitikUri | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return null;

  const match = KITIK_URI_RE.exec(trimmed);
  if (!match) return null;

  const target = match[1].toLowerCase();
  if (target !== "message" && target !== "customer") {
    return null;
  }

  const rawId = match[2];
  if (rawId === FORBIDDEN_MAGIC_ALL_ID || !KITIK_MESSAGE_ID_RE.test(rawId)) {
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

  if (target === "customer") {
    return {
      target: "customer",
      customerId: rawId,
      ...(channel !== undefined ? { channel } : {}),
      ...(threadId !== undefined ? { threadId } : {}),
    };
  }

  return {
    target: "message",
    messageId: rawId,
    ...(channel !== undefined ? { channel } : {}),
    ...(threadId !== undefined ? { threadId } : {}),
  };
}

export function parseEmbedTheme(value: unknown): EmbedThemePreference | null {
  if (value === "dark" || value === "light") return value;
  return null;
}

export function parseEmbedScopeType(value: unknown): EmbedScopeType | null {
  if (value === "entity" || value === "workspace") return value;
  return null;
}

/**
 * Type-safe parser for inbound `Host -> Offdesk` `host:context` / `kitik:context` / `offdesk:context` postMessages.
 * - Rejects magic `"__all__"` for `customerId` or `entityId`.
 * - When `scopeType === "workspace"`: `customerId` is optional and normalized to `""`.
 * - When `scopeType === "entity"` (default): requires `customerId` or `entityId` (populating `customerId` from `entityId` when omitted).
 */
export function parseKitikContextMessage(data: unknown): KitikContextMessage | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return null;
  }
  const record = data as Record<string, unknown>;
  if (
    record.type !== "host:context" &&
    record.type !== "kitik:context" &&
    record.type !== "offdesk:context"
  ) {
    return null;
  }

  let scopeType: EmbedScopeType | undefined;
  if (record.scopeType !== undefined && record.scopeType !== null && record.scopeType !== "") {
    const parsedScope = parseEmbedScopeType(record.scopeType);
    if (!parsedScope) return null;
    scopeType = parsedScope;
  }

  const rawCustomerId = parseOptionalNonEmptyString(record.customerId);
  const rawEntityId = parseSafeOptionalParam(record.entityId);

  if (
    rawCustomerId === FORBIDDEN_MAGIC_ALL_ID ||
    rawEntityId === FORBIDDEN_MAGIC_ALL_ID
  ) {
    return null;
  }

  const entityType = parseSafeOptionalParam(record.entityType);
  const partitionKey = parseSafeOptionalParam(record.partitionKey);
  const businessTimezone = parseSafeOptionalParam(record.businessTimezone);

  let customerId: string;
  if (scopeType === "workspace") {
    customerId = "";
  } else {
    const resolved = rawCustomerId ?? rawEntityId;
    if (!resolved) {
      return null;
    }
    customerId = resolved;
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
    ...(scopeType !== undefined ? { scopeType } : {}),
    ...(entityType !== undefined ? { entityType } : {}),
    ...(rawEntityId !== undefined ? { entityId: rawEntityId } : {}),
    ...(partitionKey !== undefined ? { partitionKey } : {}),
    ...(businessTimezone !== undefined ? { businessTimezone } : {}),
  };
}

export const parseHostContextMessage = parseKitikContextMessage;

/**
 * Parse inbound `host:entity_updated` messages (object or JSON string for Native WebView).
 * NOTE: Hint only — consumers MUST re-query authoritative status via `sendEmbedQueryStatus`
 * rather than mutating local status directly.
 */
export function parseHostEntityUpdatedMessage(
  raw: unknown,
): HostEntityUpdatedMessage | null {
  const record = unwrapRawRecord(raw);
  if (!record || record.type !== "host:entity_updated") {
    return null;
  }
  const entityType = parseSafeOptionalParam(record.entityType);
  const entityId = parseSafeOptionalParam(record.entityId);
  const updatedAt = parseSafeOptionalParam(record.updatedAt);
  if (
    !entityType ||
    !entityId ||
    entityId === FORBIDDEN_MAGIC_ALL_ID ||
    !updatedAt
  ) {
    return null;
  }
  const event = parseSafeOptionalParam(record.event);
  return {
    type: "host:entity_updated",
    entityType,
    entityId,
    ...(event !== undefined ? { event } : {}),
    updatedAt,
  };
}

/**
 * Parse inbound `host:status_result` messages (object or JSON string for Native WebView).
 */
export function parseHostStatusResultMessage(
  raw: unknown,
): HostStatusResultMessage | null {
  const record = unwrapRawRecord(raw);
  if (!record || record.type !== "host:status_result") {
    return null;
  }
  const requestId = parseSafeOptionalParam(record.requestId);
  if (!requestId) return null;

  const rawStatuses = record.statuses;
  if (!rawStatuses || typeof rawStatuses !== "object" || Array.isArray(rawStatuses)) {
    return null;
  }

  const statuses: Record<string, HostEntityStatusEntry> = {};
  for (const [rawKey, rawVal] of Object.entries(
    rawStatuses as Record<string, unknown>,
  )) {
    const key = parseSafeOptionalParam(rawKey);
    if (!key || FORBIDDEN_RECORD_KEYS.has(key) || key === FORBIDDEN_MAGIC_ALL_ID) {
      continue;
    }
    if (!rawVal || typeof rawVal !== "object" || Array.isArray(rawVal)) {
      continue;
    }
    const entry = rawVal as Record<string, unknown>;
    if (
      typeof entry.state !== "string" ||
      !VALID_HOST_STATUS_STATES.has(entry.state as HostEntityStatusState)
    ) {
      continue;
    }
    const label = parseSafeOptionalParam(entry.label);
    const updatedAt = parseSafeOptionalParam(entry.updatedAt);
    statuses[key] = {
      state: entry.state as HostEntityStatusState,
      ...(label !== undefined ? { label } : {}),
      ...(updatedAt !== undefined ? { updatedAt } : {}),
    };
  }

  return {
    type: "host:status_result",
    requestId,
    statuses,
  };
}

/**
 * Unified discriminated union parser for inbound host messages:
 * `host:context` | `kitik:context` | `offdesk:context` | `host:entity_updated` | `host:status_result`.
 * Accepts both plain objects (Web postMessage) and JSON strings (Native WebView).
 */
export function parseHostInboundMessage(raw: unknown): HostInboundMessage | null {
  const record = unwrapRawRecord(raw);
  if (!record) return null;
  switch (record.type) {
    case "host:context":
    case "kitik:context":
    case "offdesk:context":
      return parseKitikContextMessage(record);
    case "host:entity_updated":
      return parseHostEntityUpdatedMessage(record);
    case "host:status_result":
      return parseHostStatusResultMessage(record);
    default:
      return null;
  }
}

export const parseNativeHostMessage = parseHostInboundMessage;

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
    __offdeskReceiveNativeMessage?: (raw: unknown) => void;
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
 * `window.__kitikReceiveNativeMessage(raw)` or `window.__offdeskReceiveNativeMessage(raw)`.
 * Accepts either an object or a JSON-encoded string, then validates strictly with `parseKitikContextMessage`.
 */
export function parseNativeKitikContextMessage(
  raw: unknown,
): KitikContextMessage | null {
  const record = unwrapRawRecord(raw);
  if (!record) return null;
  return parseKitikContextMessage(record);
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
  if (!normalizedCustomerId || normalizedCustomerId === FORBIDDEN_MAGIC_ALL_ID) {
    return false;
  }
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
 * Post `{ type: "offdesk:navigate", ... }` to a strictly validated parent origin
 * (never `"*"`), or via `ReactNativeWebView.postMessage` when top-level in native WebView.
 * Supports `target: "message"`, `target: "customer"` (always populating `targetType: "customer"`
 * and `targetId: customerId` alongside `customerId`), and generic `target: "entity"`.
 */
export function sendEmbedNavigate(
  input: EmbedNavigateInput,
  targetOrigin?: string | null,
  allowedOrigins: readonly string[] = buildAllowedEmbedOrigins(),
  targetWindow?: PostMessageTarget | null,
  hostWindow?: NativeWebViewHostLike | null,
): boolean {
  if (!input || typeof input !== "object") return false;

  let payload: EmbedNavigatePayload;

  if (input.target === "message") {
    const messageId = parseOptionalNonEmptyString(input.messageId);
    if (!messageId || !KITIK_MESSAGE_ID_RE.test(messageId)) {
      return false;
    }
    const customerId = parseSafeOptionalParam(input.customerId);
    if (customerId === FORBIDDEN_MAGIC_ALL_ID) return false;
    const channel = parseSafeOptionalParam(input.channel);
    const threadId = parseSafeOptionalParam(input.threadId);
    payload = {
      type: "offdesk:navigate",
      target: "message",
      messageId,
      ...(customerId !== undefined ? { customerId } : {}),
      ...(channel !== undefined ? { channel } : {}),
      ...(threadId !== undefined ? { threadId } : {}),
    };
  } else if (input.target === "customer") {
    const customerId = parseSafeOptionalParam(input.customerId);
    if (!customerId || customerId === FORBIDDEN_MAGIC_ALL_ID) {
      return false;
    }
    const channel = parseSafeOptionalParam(input.channel);
    const threadId = parseSafeOptionalParam(input.threadId);
    payload = {
      type: "offdesk:navigate",
      target: "customer",
      customerId,
      targetType: "customer",
      targetId: customerId,
      ...(channel !== undefined ? { channel } : {}),
      ...(threadId !== undefined ? { threadId } : {}),
    };
  } else if (input.target === "entity") {
    const targetType = parseSafeOptionalParam(input.targetType);
    const targetId = parseSafeOptionalParam(input.targetId);
    if (!targetType || !targetId || targetId === FORBIDDEN_MAGIC_ALL_ID) {
      return false;
    }
    const customerId = parseSafeOptionalParam(input.customerId);
    if (customerId === FORBIDDEN_MAGIC_ALL_ID) return false;
    const channel = parseSafeOptionalParam(input.channel);
    const threadId = parseSafeOptionalParam(input.threadId);
    payload = {
      type: "offdesk:navigate",
      target: "entity",
      targetType,
      targetId,
      ...(customerId !== undefined ? { customerId } : {}),
      ...(channel !== undefined ? { channel } : {}),
      ...(threadId !== undefined ? { threadId } : {}),
    };
  } else {
    return false;
  }

  return postValidatedEmbedMessage(
    payload,
    targetOrigin,
    allowedOrigins,
    targetWindow,
    hostWindow,
  );
}

/**
 * Post `{ type: "offdesk:query_status", requestId, entities }` to a strictly
 * validated parent origin (never `"*"`), or via `ReactNativeWebView.postMessage`
 * when top-level in native WebView.
 */
export function sendEmbedQueryStatus(
  input: EmbedQueryStatusInput,
  targetOrigin?: string | null,
  allowedOrigins: readonly string[] = buildAllowedEmbedOrigins(),
  targetWindow?: PostMessageTarget | null,
  hostWindow?: NativeWebViewHostLike | null,
): boolean {
  if (!input || typeof input !== "object" || !Array.isArray(input.entities)) {
    return false;
  }
  const requestId = parseSafeOptionalParam(input.requestId);
  if (!requestId) return false;

  const seen = new Set<string>();
  const entities: EmbedQueryStatusEntity[] = [];
  for (const raw of input.entities) {
    if (entities.length >= MAX_QUERY_STATUS_ENTITIES) break;
    if (!raw || typeof raw !== "object") continue;
    const entityType = parseSafeOptionalParam(raw.entityType);
    const entityId = parseSafeOptionalParam(raw.entityId);
    if (!entityType || !entityId || entityId === FORBIDDEN_MAGIC_ALL_ID) {
      continue;
    }
    const dedupeKey = `${entityType}:${entityId}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const since = parseSafeOptionalParam(raw.since);
    const issueVersion = parseSafeOptionalParam(raw.issueVersion);
    entities.push({
      entityType,
      entityId,
      ...(since !== undefined ? { since } : {}),
      ...(issueVersion !== undefined ? { issueVersion } : {}),
    });
  }

  if (entities.length === 0) return false;

  return postValidatedEmbedMessage(
    {
      type: "offdesk:query_status",
      requestId,
      entities,
    },
    targetOrigin,
    allowedOrigins,
    targetWindow,
    hostWindow,
  );
}

/**
 * Parse `?embed=chat&code=...&bot=...&customer=...&customerName=...&thread=...&channel=...&theme=...&scopeType=...&entityType=...&entityId=...&partitionKey=...&businessTimezone=...`.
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
    scopeType: parseEmbedScopeType(getTrimmed("scopeType")),
    entityType: getTrimmed("entityType"),
    entityId: getTrimmed("entityId"),
    partitionKey: getTrimmed("partitionKey"),
    businessTimezone: getTrimmed("businessTimezone"),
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
