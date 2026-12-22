/**
 * MCP revision 2026-07-28 (the "modern" revisions): no `initialize`. Every request carries its revision and the
 * client's capabilities in `params._meta`, the server says what it offers in `server/discover`, and every result says
 * `resultType`. On Streamable HTTP the request's revision, method and name are mirrored into headers, which the server
 * checks against the body.
 *
 * {@link serveMcp} answers such a request only for an endpoint that opts in (`McpEndpoint.modern`); everything else is
 * the `initialize` era, as before. No Node imports.
 */

import type { McpMessage } from './mcp.ts';

/** Modern revisions understood, newest first. */
export const MCP_MODERN_VERSIONS: readonly string[] = ['2026-07-28'];

/** `_meta` keys of the modern revisions. */
export const MCP_META = {
  protocolVersion: 'io.modelcontextprotocol/protocolVersion',
  clientCapabilities: 'io.modelcontextprotocol/clientCapabilities',
  clientInfo: 'io.modelcontextprotocol/clientInfo',
  serverInfo: 'io.modelcontextprotocol/serverInfo',
  subscriptionId: 'io.modelcontextprotocol/subscriptionId',
} as const;

/** Error codes the modern revisions define (`-32020` and on). */
export const MCP_MODERN_ERRORS = {
  /** A mirrored header is missing or does not match the body (HTTP 400). */
  headerMismatch: -32020,
  /** The request needs a client capability it did not declare (HTTP 400). */
  missingClientCapability: -32021,
  /** The request's revision is not served here (HTTP 400); `data: {supported, requested}`. */
  unsupportedVersion: -32022,
} as const;

/** Streamable HTTP headers of a modern request (lower case, as Node gives them). */
export const MCP_MODERN_HEADERS = {
  protocolVersion: 'mcp-protocol-version',
  method: 'mcp-method',
  name: 'mcp-name',
} as const;

/** Methods whose `Mcp-Name` header mirrors `params.name`. */
const NAMED_BY_NAME = new Set(['tools/call', 'prompts/get', 'events/poll', 'events/stream', 'events/subscribe', 'events/unsubscribe']);

/**
 * Which era a request is of: `modern` when its `_meta` names a revision that is not an `initialize`-era one (served or
 * not: `supported` says), else `legacy`. `legacyVersions` are the `initialize`-era revisions the server knows, so a
 * client that names one of those in `_meta` is served as before.
 */
export function requestEra(message: McpMessage | null | undefined, legacyVersions: readonly string[]): { era: 'legacy' } | { era: 'modern'; version: string; supported: boolean } {
  const meta = metaOf(message);
  const version = meta?.[MCP_META.protocolVersion];
  if (typeof version !== 'string' || !version || legacyVersions.includes(version)) return { era: 'legacy' };
  return { era: 'modern', version, supported: MCP_MODERN_VERSIONS.includes(version) };
}

/** A request's `params._meta`, or `undefined`. */
export function metaOf(message: McpMessage | null | undefined): Record<string, unknown> | undefined {
  const meta = message?.params?._meta as unknown;
  return meta && typeof meta === 'object' && !Array.isArray(meta) ? (meta as Record<string, unknown>) : undefined;
}

/** The client capabilities a modern request declares (`{}` when it declares none). */
export function clientCapabilitiesOf(message: McpMessage | null | undefined): Record<string, unknown> {
  const capabilities = metaOf(message)?.[MCP_META.clientCapabilities];
  return capabilities && typeof capabilities === 'object' && !Array.isArray(capabilities) ? (capabilities as Record<string, unknown>) : {};
}

/** Whether `capabilities` declare the extension `id` (`extensions[id]` is an object). */
export function declaresExtension(capabilities: unknown, id: string): boolean {
  const extensions = capabilities && typeof capabilities === 'object' ? (capabilities as { extensions?: unknown }).extensions : undefined;
  const settings = extensions && typeof extensions === 'object' ? (extensions as Record<string, unknown>)[id] : undefined;
  return !!settings && typeof settings === 'object' && !Array.isArray(settings);
}

/** The body value `Mcp-Name` mirrors for `method`: `params.name` or `params.uri`; `undefined` when it mirrors none. */
export function mcpNameOf(message: McpMessage | null | undefined): string | undefined {
  const method = message?.method ?? '';
  const value = NAMED_BY_NAME.has(method) ? message?.params?.name : method === 'resources/read' ? message?.params?.uri : undefined;
  return typeof value === 'string' ? value : undefined;
}

const SENTINEL = /^=\?base64\?(.*)\?=$/s;

/** A value as a header carries it: as it is when it is plain visible ASCII, else in the Base64 sentinel form. */
export function encodeHeaderValue(value: string): string {
  const plain = /^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(value) && !SENTINEL.test(value);
  if (plain) return value;
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `=?base64?${btoa(binary)}?=`;
}

/** A header value read back ({@link encodeHeaderValue}); `null` when its Base64 form is broken. */
export function decodeHeaderValue(value: string): string | null {
  const match = SENTINEL.exec(value);
  if (!match) return value;
  try {
    const binary = atob(match[1]!);
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** The headers a client sets on a modern request over Streamable HTTP (revision, method, and name where one is mirrored). */
export function modernRequestHeaders(message: McpMessage): Record<string, string> {
  const version = metaOf(message)?.[MCP_META.protocolVersion];
  const name = mcpNameOf(message);
  return {
    ...(typeof version === 'string' ? { 'MCP-Protocol-Version': version } : {}),
    ...(message.method ? { 'Mcp-Method': message.method } : {}),
    ...(name !== undefined ? { 'Mcp-Name': encodeHeaderValue(name) } : {}),
  };
}

/**
 * Why a modern request's headers do not match its body (`-32020`), or `null` when they do: `MCP-Protocol-Version` and
 * `Mcp-Method` are always required, `Mcp-Name` where the method mirrors a name. `header` reads one header by its lower
 * case name.
 */
export function modernHeaderMismatch(message: McpMessage, header: (name: string) => string | undefined): string | null {
  const version = metaOf(message)?.[MCP_META.protocolVersion];
  const sentVersion = header(MCP_MODERN_HEADERS.protocolVersion);
  if (sentVersion === undefined) return 'Header mismatch: the MCP-Protocol-Version header is missing';
  if (sentVersion !== version) return `Header mismatch: MCP-Protocol-Version header value '${sentVersion}' does not match body value '${String(version)}'`;
  const method = header(MCP_MODERN_HEADERS.method);
  if (method === undefined) return 'Header mismatch: the Mcp-Method header is missing';
  if (method !== message.method) return `Header mismatch: Mcp-Method header value '${method}' does not match body value '${String(message.method)}'`;
  const name = mcpNameOf(message);
  if (name === undefined) return null;
  const sentName = header(MCP_MODERN_HEADERS.name);
  if (sentName === undefined) return 'Header mismatch: the Mcp-Name header is missing';
  const decoded = decodeHeaderValue(sentName);
  if (decoded === null) return 'Header mismatch: the Mcp-Name header is not valid Base64';
  if (decoded !== name) return `Header mismatch: Mcp-Name header value '${decoded}' does not match body value '${name}'`;
  return null;
}

/** The HTTP status a modern answer goes with: 400 for the modern request errors, 404 for an unknown method, else 200. */
export function modernHttpStatus(reply: { error?: { code: number } } | null | undefined): number {
  const code = reply?.error?.code;
  if (code === MCP_MODERN_ERRORS.headerMismatch || code === MCP_MODERN_ERRORS.missingClientCapability || code === MCP_MODERN_ERRORS.unsupportedVersion) return 400;
  if (code === -32601) return 404;
  return 200;
}
