/**
 * The MCP Events extension (`io.modelcontextprotocol/events`, defined on revision 2026-07-28): a server lists event
 * types (`events/list`), and a client receives their occurrences by polling (`events/poll`), on a long request whose
 * answer is a stream of notifications (`events/stream`), or as signed POSTs to a URL it subscribes
 * (`events/subscribe`, `events/unsubscribe`: webhook delivery).
 *
 * The types, the error codes, a check of a request's params, the stream's notifications, and webhook delivery's parts
 * that are no server's own: the subscribe and unsubscribe params, the signing secret's form, Standard Webhooks
 * signatures (HMAC-SHA256 with WebCrypto, on Node and Workers alike), and the control envelopes. No Node imports.
 */

import { MCP_META } from './mcp-modern.ts';

/** The extension's identifier, in `capabilities.extensions` of both sides. */
export const MCP_EVENTS_EXTENSION = 'io.modelcontextprotocol/events';

/** The extension's error codes; `-32602` (invalid params) is JSON-RPC's own. */
export const MCP_EVENTS_ERRORS = {
  invalidParams: -32602,
  /** An unknown event name; `data.kind: "event"`. */
  notFound: -32023,
  /** The caller may not subscribe to this. */
  forbidden: -32024,
  resourceExhausted: -32025,
  /** A delivery mode or option not offered; `data: {feature, value}`. */
  unsupported: -32026,
  callbackEndpoint: -32027,
} as const;

/** A delivery mode. */
export type McpEventDelivery = 'poll' | 'push' | 'webhook';

/** One event type, as `events/list` lists it. */
export interface McpEventType {
  name: string;
  description: string;
  delivery: McpEventDelivery[];
  /** JSON Schema of the subscription's `arguments`. */
  inputSchema: Record<string, unknown>;
  /** JSON Schema of an occurrence's `data`. */
  payloadSchema: Record<string, unknown>;
  _meta?: Record<string, unknown>;
}

/** One occurrence of an event. */
export interface McpEventOccurrence {
  eventId: string;
  name: string;
  /** When it happened (ISO 8601). */
  timestamp: string;
  data: Record<string, unknown>;
  /** The subscription's position after it (push only; a poll answers one cursor for the batch). */
  cursor?: string | null;
  _meta?: Record<string, unknown>;
}

/** `events/poll` params, checked ({@link eventsRequest}). */
export interface McpEventsRequest {
  name: string;
  arguments: Record<string, unknown>;
  /** `null`: from now. */
  cursor: string | null;
  maxAgeMs?: number;
  maxEvents?: number;
  /** `events/stream` only: the heartbeat the client suggests, ms. */
  heartbeatMs?: number;
}

/** `events/poll` result (without `resultType`, which the answer adds). */
export interface McpEventsPollResult {
  events: McpEventOccurrence[];
  cursor: string | null;
  truncated: boolean;
  hasMore: boolean;
  nextPollMs: number;
}

/** An error an `events/*` request is answered with (a JSON-RPC error: `code`, `message`, `data`). */
export class McpEventsError extends Error {
  readonly code: number;
  readonly data: Record<string, unknown> | undefined;
  constructor(code: number, message: string, data?: Record<string, unknown>) {
    super(message);
    this.name = 'McpEventsError';
    this.code = code;
    this.data = data;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** A non-negative whole number of `params[key]`, `undefined` when absent; throws invalid params when it is something else. */
function count(params: Record<string, unknown>, key: string): number | undefined {
  const value = params[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, `${key} must be a non-negative integer.`);
  return value;
}

/**
 * The params of an `events/poll` or `events/stream` request (`mode`: `poll` or `push`), checked against the event
 * types offered: an unknown name is NotFound, a mode the type does not list Unsupported, `arguments` its input schema
 * does not allow invalid params. An absent `cursor` is `null`, as the extension says.
 */
export function eventsRequest(params: unknown, types: readonly McpEventType[], mode: 'poll' | 'push'): McpEventsRequest {
  const given = isRecord(params) ? params : {};
  if (typeof given.name !== 'string' || !given.name) throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, 'name is required.');
  const type = types.find((t) => t.name === given.name);
  if (!type) throw new McpEventsError(MCP_EVENTS_ERRORS.notFound, `No event type ${given.name}.`, { kind: 'event' });
  if (!type.delivery.includes(mode)) throw new McpEventsError(MCP_EVENTS_ERRORS.unsupported, `${given.name} is not delivered by ${mode}.`, { feature: 'deliveryMode', value: mode });
  const args = given.arguments ?? {};
  if (!isRecord(args)) throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, 'arguments must be an object.');
  const properties = isRecord(type.inputSchema.properties) ? type.inputSchema.properties : {};
  if (type.inputSchema.additionalProperties === false) {
    const unknown = Object.keys(args).filter((key) => !(key in properties));
    if (unknown.length) throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, `${given.name} takes no argument ${unknown.join(', ')}.`);
  }
  const cursor = given.cursor ?? null;
  if (cursor !== null && typeof cursor !== 'string') throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, 'cursor must be a string or null.');
  const maxAgeMs = count(given, 'maxAgeMs');
  const maxEvents = count(given, 'maxEvents');
  const heartbeatMs = mode === 'push' ? count(given, 'heartbeatMs') : undefined;
  return {
    name: given.name,
    arguments: args,
    cursor,
    ...(maxAgeMs !== undefined ? { maxAgeMs } : {}),
    ...(maxEvents !== undefined ? { maxEvents } : {}),
    ...(heartbeatMs !== undefined ? { heartbeatMs } : {}),
  };
}

/** A JSON-RPC id. */
export type McpRequestId = string | number;

const note = (method: string, subscription: McpRequestId, params: Record<string, unknown>): Record<string, unknown> => ({
  jsonrpc: '2.0',
  method,
  params: { ...params, _meta: { [MCP_META.subscriptionId]: subscription } },
});

/** The notifications of an `events/stream` (each carries the request's id as its subscription id), and its final answer. */
export const mcpEventsStream = {
  /** First on the stream, and again after a gap: where delivery starts and the heartbeat granted. */
  active: (subscription: McpRequestId, cursor: string | null, truncated: boolean, heartbeatMs: number) =>
    note('notifications/events/active', subscription, { cursor, truncated, heartbeatMs }),
  event: (subscription: McpRequestId, occurrence: McpEventOccurrence) => note('notifications/events/event', subscription, { ...occurrence }),
  /** Nothing to send for a heartbeat's time: where the server has checked up to. */
  heartbeat: (subscription: McpRequestId, cursor: string | null) => note('notifications/events/heartbeat', subscription, { cursor }),
  /** A failure that leaves the subscription open. */
  error: (subscription: McpRequestId, code: number, message: string, data?: Record<string, unknown>) =>
    note('notifications/events/error', subscription, { error: { code, message, ...(data ? { data } : {}) } }),
  /** The subscription has ended. */
  terminated: (subscription: McpRequestId, code: number, message: string, data?: Record<string, unknown>) =>
    note('notifications/events/terminated', subscription, { error: { code, message, ...(data ? { data } : {}) } }),
  /** The empty result that closes a stream the server ends. */
  result: (subscription: McpRequestId) => ({ jsonrpc: '2.0', id: subscription, result: { resultType: 'complete', _meta: { [MCP_META.subscriptionId]: subscription } } }),
};

// ---- Webhook delivery ---------------------------------------------------------------------------------------------

/** Why a callback endpoint failed, as a server may say it (never the endpoint's own words: no oracle for its URL). */
export type McpWebhookErrorCategory = 'connection_refused' | 'timeout' | 'tls_error' | 'http_4xx' | 'http_5xx' | 'challenge_failed';

/** The categories of {@link McpWebhookErrorCategory}. */
export const MCP_WEBHOOK_ERROR_CATEGORIES: readonly McpWebhookErrorCategory[] = ['connection_refused', 'timeout', 'tls_error', 'http_4xx', 'http_5xx', 'challenge_failed'];

/** The headers of every webhook POST (Standard Webhooks', and the subscription's id). */
export const MCP_WEBHOOK_HEADERS = {
  id: 'webhook-id',
  timestamp: 'webhook-timestamp',
  signature: 'webhook-signature',
  subscription: 'X-MCP-Subscription-Id',
} as const;

/** `events/subscribe` params, checked ({@link webhookSubscribeRequest}). */
export interface McpWebhookSubscribeRequest {
  name: string;
  arguments: Record<string, unknown>;
  /** `delivery.url`: where events are POSTed (absolute; which schemes and hosts a server takes is its own rule). */
  url: string;
  /** `delivery.secret`: `whsec_` and the base64 of 24 to 64 bytes. */
  secret: string;
  /** `null`: from now. */
  cursor: string | null;
  maxAgeMs?: number;
  /** The lifetime the client suggests, ms; `null` asks for no expiry; absent, the server's default. */
  ttlMs?: number | null;
}

/** `events/unsubscribe` params, checked ({@link webhookUnsubscribeRequest}). */
export interface McpWebhookUnsubscribeRequest {
  name: string;
  arguments: Record<string, unknown>;
  url: string;
}

/** How a subscription's deliveries go, as a refresh answers it. */
export interface McpWebhookDeliveryStatus {
  /** False: delivery was suspended after failures (the refresh that says so has just resumed it). */
  active: boolean;
  lastDeliveryAt: string | null;
  lastError: McpWebhookErrorCategory | null;
  failedSince?: string;
}

/** `events/subscribe` result (without `resultType`, which the answer adds). */
export interface McpWebhookSubscribeResult {
  /** The subscription's handle, derived from its key; it is in `X-MCP-Subscription-Id` on every POST. */
  id: string;
  /** When it ends unless subscribed again (ISO 8601); `null`: never. */
  refreshBefore: string | null;
  /** A position everything at or before which the endpoint has acknowledged or the server has given up on. */
  cursor: string | null;
  truncated: boolean;
  deliveryStatus?: McpWebhookDeliveryStatus;
}

/** A webhook's signing secret's bytes, or null when it is not `whsec_` and the base64 of 24 to 64 bytes. */
export function webhookSecretBytes(secret: unknown): Uint8Array<ArrayBuffer> | null {
  if (typeof secret !== 'string' || !secret.startsWith('whsec_')) return null;
  const text = secret.slice('whsec_'.length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.replace(/=+$/, '').length % 4 === 1) return null;
  let binary: string;
  try {
    binary = atob(text.padEnd(Math.ceil(text.length / 4) * 4, '='));
  } catch {
    return null;
  }
  if (binary.length < 24 || binary.length > 64) return null;
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** `params.delivery` of a webhook request: `{mode: "webhook", url, secret?}`. */
function webhookDelivery(given: Record<string, unknown>): Record<string, unknown> {
  const delivery = given.delivery;
  if (!isRecord(delivery)) throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, 'delivery is required: {mode: "webhook", url, secret}.');
  if (delivery.mode !== undefined && delivery.mode !== 'webhook') {
    throw new McpEventsError(MCP_EVENTS_ERRORS.unsupported, `delivery.mode ${String(delivery.mode)} is not subscribed to: poll and push need no subscription.`, { feature: 'deliveryMode', value: String(delivery.mode) });
  }
  if (typeof delivery.url !== 'string' || !delivery.url) throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, 'delivery.url is required.');
  try {
    new URL(delivery.url);
  } catch {
    throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, 'delivery.url is not an absolute URL.');
  }
  return delivery;
}

/** The event type a webhook request names, and its checked `arguments` (as {@link eventsRequest} checks them). */
function webhookType(given: Record<string, unknown>, types: readonly McpEventType[]): { name: string; arguments: Record<string, unknown> } {
  if (typeof given.name !== 'string' || !given.name) throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, 'name is required.');
  const type = types.find((t) => t.name === given.name);
  if (!type) throw new McpEventsError(MCP_EVENTS_ERRORS.notFound, `No event type ${given.name}.`, { kind: 'event' });
  if (!type.delivery.includes('webhook')) throw new McpEventsError(MCP_EVENTS_ERRORS.unsupported, `${given.name} is not delivered by webhook.`, { feature: 'deliveryMode', value: 'webhook' });
  const args = given.arguments ?? {};
  if (!isRecord(args)) throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, 'arguments must be an object.');
  const properties = isRecord(type.inputSchema.properties) ? type.inputSchema.properties : {};
  if (type.inputSchema.additionalProperties === false) {
    const unknown = Object.keys(args).filter((key) => !(key in properties));
    if (unknown.length) throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, `${given.name} takes no argument ${unknown.join(', ')}.`);
  }
  return { name: given.name, arguments: args };
}

/**
 * The params of an `events/subscribe` request, checked against the event types offered: an unknown name is NotFound, a
 * type not delivered by webhook Unsupported; a missing or malformed `delivery.url`, or a `delivery.secret` that is not
 * `whsec_` and the base64 of 24 to 64 bytes, invalid params. An absent `cursor` is `null`; an absent `ttlMs` is left
 * absent (the server's default), a `null` one kept (no expiry asked for).
 */
export function webhookSubscribeRequest(params: unknown, types: readonly McpEventType[]): McpWebhookSubscribeRequest {
  const given = isRecord(params) ? params : {};
  const { name, arguments: args } = webhookType(given, types);
  const delivery = webhookDelivery(given);
  if (!webhookSecretBytes(delivery.secret)) throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, 'delivery.secret must be "whsec_" followed by the base64 of 24 to 64 random bytes.');
  const cursor = given.cursor ?? null;
  if (cursor !== null && typeof cursor !== 'string') throw new McpEventsError(MCP_EVENTS_ERRORS.invalidParams, 'cursor must be a string or null.');
  const maxAgeMs = count(given, 'maxAgeMs');
  let ttlMs: number | null | undefined;
  if (given.ttlMs === null) ttlMs = null;
  else ttlMs = count(given, 'ttlMs');
  return {
    name,
    arguments: args,
    url: delivery.url as string,
    secret: delivery.secret as string,
    cursor,
    ...(maxAgeMs !== undefined ? { maxAgeMs } : {}),
    ...(ttlMs !== undefined ? { ttlMs } : {}),
  };
}

/** The params of an `events/unsubscribe` request (`name`, `arguments`, `delivery.url`), checked as {@link webhookSubscribeRequest} checks them. */
export function webhookUnsubscribeRequest(params: unknown, types: readonly McpEventType[]): McpWebhookUnsubscribeRequest {
  const given = isRecord(params) ? params : {};
  const { name, arguments: args } = webhookType(given, types);
  const delivery = webhookDelivery(given);
  return { name, arguments: args, url: delivery.url as string };
}

/** JSON with object keys sorted at every level: equal values, equal text (a subscription key's `arguments`). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

const utf8 = new TextEncoder();

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function hmac(secret: Uint8Array<ArrayBuffer>, content: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, utf8.encode(content)));
}

/**
 * The `webhook-signature` of one POST (Standard Webhooks, symmetric): `v1,` and the base64 HMAC-SHA256, under each
 * secret's bytes, of `<id>.<timestamp>.<body>`; with several secrets (a rotation's grace), the signatures space
 * separated. Throws on a secret that is not one ({@link webhookSecretBytes}).
 */
export async function signWebhook(secrets: string | readonly string[], id: string, timestamp: number, body: string): Promise<string> {
  const content = `${id}.${timestamp}.${body}`;
  const out: string[] = [];
  for (const secret of typeof secrets === 'string' ? [secrets] : secrets) {
    const bytes = webhookSecretBytes(secret);
    if (!bytes) throw new Error('Not a webhook signing secret.');
    out.push(`v1,${base64(await hmac(bytes, content))}`);
  }
  return out.join(' ');
}

/** Whether two strings are equal, in time that depends on their length only. */
export function constantTimeEqual(a: string, b: string): boolean {
  const x = utf8.encode(a);
  const y = utf8.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/**
 * Whether a POST is signed by `secret` (a receiver's check): one of the `v1,` signatures in `signature` matches, and
 * `timestamp` is within `toleranceSec` of `nowSec` (default 5 minutes, as the extension recommends).
 */
export async function verifyWebhook(
  secret: string,
  headers: { id: string; timestamp: string; signature: string },
  body: string,
  options: { nowSec?: number; toleranceSec?: number } = {},
): Promise<boolean> {
  const timestamp = Number(headers.timestamp);
  if (!/^\d{1,12}$/.test(headers.timestamp)) return false;
  const now = options.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - timestamp) > (options.toleranceSec ?? 300)) return false;
  const expected = (await signWebhook(secret, headers.id, timestamp, body)).slice(3);
  return headers.signature
    .split(' ')
    .filter((part) => part.startsWith('v1,'))
    .some((part) => constantTimeEqual(part.slice(3), expected));
}

/** A `webhook-id`: `msg_`, the envelope's type for a control envelope, and random letters (unique per message, kept across its retries). */
export function webhookMessageId(type?: 'verification' | 'gap' | 'terminated'): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  const random = base64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return type ? `msg_${type}_${random}` : `msg_${random}`;
}

/** The control envelopes a server POSTs besides events (a body with a top-level `type`). */
export const mcpWebhookEnvelope = {
  /** Before delivery starts to a URL not yet verified: the endpoint answers 2xx with `{"challenge": <the same>}`. */
  verification: (challenge: string) => ({ type: 'verification', challenge }),
  /** Events were skipped between refreshes; the client keeps `cursor` and treats it as `truncated`. */
  gap: (cursor: string | null) => ({ type: 'gap', cursor }),
  /** The subscription no longer exists on the server. */
  terminated: (code: number, message: string, data?: Record<string, unknown>) => ({ type: 'terminated', error: { code, message, ...(data ? { data } : {}) } }),
};
