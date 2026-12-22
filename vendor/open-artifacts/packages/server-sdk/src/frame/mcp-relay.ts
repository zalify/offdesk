/**
 * The `mcp` capability on frame-host's side: the inner shell's routes (`FRAME_MCP_ROUTES`), checked before anything
 * reaches the daemon, and the relay of a call's NDJSON stream back to the inner shell. The daemon checks every call
 * again and does the rest (the person's permission, the connector, the count).
 *
 * Platform-neutral, like core.ts (its only user): no Node-only module.
 */

import {
  FRAME_MCP_ROUTES,
  MCP_INPUT_MAX_BYTES,
  SAMPLE_STREAM_CONTENT_TYPE,
  declaredMcpServers,
  lineDecoder,
  mcpToolDeclared,
  type FrameMcpState,
  type McpDeclaredServer,
  type McpStreamEvent,
  type PageMcpError,
  type PageMcpErrorCode,
  type PageMcpListResult,
  type PageMcpToolDescription,
  type TypeApiMcpPageCallRequest,
  type TypeApiMcpPageDescribeRequest,
  type TypeApiMcpPageToolsRequest,
} from '@openartifactsai/protocol';
import type { FrameReply, FrameViewer } from './env.ts';

/**
 * A page's connector calls, as the daemon's Type API serves them (`mcp.page.*`). The core checks each request first
 * (declaration, view) and only then hands it on.
 */
export interface FrameMcpService {
  /** Starts one call: the daemon's NDJSON stream of `McpStreamEvent`s once it answered 200. Aborting cancels it. */
  start(body: TypeApiMcpPageCallRequest, signal: AbortSignal): Promise<AsyncIterable<Uint8Array>>;
  tools(body: TypeApiMcpPageToolsRequest): Promise<PageMcpListResult>;
  describe(body: TypeApiMcpPageDescribeRequest): Promise<PageMcpToolDescription>;
  state(id: string, view: string): Promise<FrameMcpState>;
}

/** What a declared `mcp` answers where nothing serves it (no daemon, or no usable declaration). */
export const MCP_UNSERVED: PageMcpErrorCode = 'server_not_connected';

/** The largest `POST /api/frame/mcp/*` body: the input at its largest, escaped, and the rest. */
export const MCP_BODY_MAX = MCP_INPUT_MAX_BYTES * 2 + 16 * 1024;

const STREAM_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Type': `${SAMPLE_STREAM_CONTENT_TYPE}; charset=utf-8`,
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
});

const EVENTS = new Set(['wait', 'ask', 'done', 'error']);
const NAME = /^[A-Za-z0-9_.:@/-]{1,128}$/;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const utf8 = new TextEncoder();

export function mcpError(code: PageMcpErrorCode, message: string, extra: Partial<PageMcpError> = {}): PageMcpError {
  return { code, message, ...extra };
}

/** One NDJSON line. */
export function mcpLine(event: McpStreamEvent): Uint8Array {
  return utf8.encode(`${JSON.stringify(event)}\n`);
}

/** A whole call stream that is one `error` line (HTTP 200, as the stream would be). */
export function mcpErrorReply(error: PageMcpError): FrameReply {
  const body = mcpLine({ t: 'error', ...error });
  return { status: 200, headers: { ...STREAM_HEADERS, 'Content-Length': body.length }, body };
}

/** What a call's body asks, checked as far as frame-host can, or the error it is answered with. */
export function checkMcpCall(body: Record<string, unknown>, declared: readonly McpDeclaredServer[]): { server: string; tool: string; input: Record<string, unknown>; watch: boolean } | PageMcpError {
  const server = body.server;
  const tool = body.tool;
  if (typeof server !== 'string' || !NAME.test(server) || typeof tool !== 'string' || !NAME.test(tool)) return mcpError('bad_request', 'callTool(server, tool, input): server and tool are names.');
  const input = body.input === undefined || body.input === null ? {} : body.input;
  if (!isObject(input)) return mcpError('bad_request', "callTool: input is an object of the tool's arguments.", { server, tool });
  if (utf8.encode(JSON.stringify(input)).length > MCP_INPUT_MAX_BYTES) return mcpError('bad_request', `callTool: input is larger than ${MCP_INPUT_MAX_BYTES} bytes.`, { server, tool });
  if (!mcpToolDeclared(declared, server, tool)) return mcpError('not_in_manifest', `The page does not declare ${tool} of ${server}: add it to capabilities.mcp.servers.`, { server, tool });
  return { server, tool, input, watch: body.watch === true };
}

function eventOf(line: string): McpStreamEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObject(value) || typeof value.t !== 'string' || !EVENTS.has(value.t)) return null;
  if (value.t === 'error' && (typeof value.code !== 'string' || typeof value.message !== 'string')) {
    return { t: 'error', code: 'upstream_error', message: typeof value.message === 'string' ? value.message : 'The connector call failed.', retryable: true };
  }
  return value as McpStreamEvent;
}

/**
 * The daemon's stream for one call, as the inner shell is answered: each event on its own line, nothing after `done`
 * or `error`, and an `upstream_error` line when the call could not start or the stream ended without either.
 */
export async function* relayMcp(service: FrameMcpService, request: TypeApiMcpPageCallRequest, signal: AbortSignal, log: (line: string) => void): AsyncGenerator<Uint8Array> {
  let source: AsyncIterable<Uint8Array>;
  try {
    source = await service.start(request, signal);
  } catch (error) {
    if (signal.aborted) return;
    const message = (error as Error)?.message ?? String(error);
    log(`mcp: not started: ${message}`);
    yield mcpLine({ t: 'error', code: 'upstream_error', message: `The connector call could not be started: ${message}`, server: request.server, tool: request.tool, retryable: true });
    return;
  }
  const decoder = lineDecoder();
  const events = function* (lines: string[]): Generator<McpStreamEvent> {
    for (const line of lines) {
      const text = line.trim();
      const event = text ? eventOf(text) : null;
      if (event) yield event;
    }
  };
  try {
    for await (const chunk of source) {
      for (const event of events(decoder.push(chunk))) {
        yield mcpLine(event);
        if (event.t === 'done' || event.t === 'error') return;
      }
    }
    for (const event of events(decoder.end())) {
      yield mcpLine(event);
      if (event.t === 'done' || event.t === 'error') return;
    }
  } catch (error) {
    if (signal.aborted) return;
    log(`mcp: the stream broke: ${(error as Error)?.message ?? error}`);
  }
  if (!signal.aborted) yield mcpLine({ t: 'error', code: 'upstream_error', message: 'The connector call ended without an answer.', server: request.server, tool: request.tool, retryable: true });
}

/** What {@link FrameMcp} reads of the core. */
export interface FrameMcpContext {
  id(): string;
  service(): FrameMcpService | undefined;
  /** The declared capabilities now. */
  capabilities(): Record<string, unknown>;
  /** The page's stub code for `mcp`, when it has one. */
  stub(): string | undefined;
  granted(viewer: FrameViewer): boolean;
  /** A snapshot's or the read-only token's view: granted, but not to be used. */
  disabled(viewer: FrameViewer): boolean;
  brokerGen(): number;
  validClient(client: string): boolean;
  log(line: string): void;
}

/** Whether frame-host serves `mcp` for these capabilities: a daemon to ask, and a declaration that names tools. */
export function mcpServed(service: FrameMcpService | undefined, capabilities: Record<string, unknown>): boolean {
  return !!service && declaredMcpServers(capabilities).length > 0;
}

/** frame-host's `mcp` routes. */
export class FrameMcp {
  readonly #c: FrameMcpContext;

  constructor(context: FrameMcpContext) {
    this.#c = context;
  }

  /** The routes this answers, beside the streamed call. */
  static handles(path: string): boolean {
    return path === FRAME_MCP_ROUTES.tools || path === FRAME_MCP_ROUTES.describe || path === FRAME_MCP_ROUTES.state;
  }

  #unusable(viewer: FrameViewer, forState = false): PageMcpError | null {
    const stub = this.#c.stub();
    if (stub) return mcpError(stub as PageMcpErrorCode, 'mcp is not available on this computer: no connectors are declared with their tools, or nothing here can run them.');
    if (!this.#c.granted(viewer)) return mcpError('not_granted', 'mcp: the version this view runs does not declare it.');
    if (!this.#c.service()) return mcpError(MCP_UNSERVED, 'mcp is not available on this computer.');
    if (!forState && this.#c.disabled(viewer)) return mcpError('capability_disabled', 'mcp is not available in this view (a snapshot of the page).');
    return null;
  }

  /** A call's body as the daemon is asked, or why it is refused first. */
  call(body: Record<string, unknown>, viewer: FrameViewer): TypeApiMcpPageCallRequest | PageMcpError {
    if (typeof body.brokerGen === 'number' && body.brokerGen !== this.#c.brokerGen()) return mcpError('capability_removed', 'not run: the artifact was updated');
    const unusable = this.#unusable(viewer);
    if (unusable) return unusable;
    const client = String(body.client ?? '');
    if (!this.#c.validClient(client)) return mcpError('bad_request', 'Not a client id.');
    const checked = checkMcpCall(body, declaredMcpServers(this.#c.capabilities()));
    if ('code' in checked) return checked;
    return { id: this.#c.id(), view: client, server: checked.server, tool: checked.tool, input: checked.input, ...(checked.watch ? { watch: true } : {}) };
  }

  /** `POST /api/frame/mcp/call` once its checks passed: the relayed stream; a refusal is one `error` line. */
  stream(body: Record<string, unknown>, viewer: FrameViewer, signal: AbortSignal): FrameReply | { status: 200; headers: Record<string, string | number>; stream: AsyncIterable<Uint8Array> } {
    const call = this.call(body, viewer);
    if ('code' in call) return mcpErrorReply(call);
    return { status: 200, headers: { ...STREAM_HEADERS }, stream: relayMcp(this.#c.service()!, call, signal, (line) => this.#c.log(line)) };
  }

  /** `tools`, `describe` (POST) and `state` (GET): `{result}` or `{error}`. */
  async answer(path: string, body: Record<string, unknown>, query: URLSearchParams, viewer: FrameViewer): Promise<{ result: unknown } | { error: PageMcpError }> {
    const unusable = this.#unusable(viewer, path === FRAME_MCP_ROUTES.state);
    if (unusable) return { error: unusable };
    const client = String((path === FRAME_MCP_ROUTES.state ? query.get('client') : body.client) ?? '');
    if (!this.#c.validClient(client)) return { error: mcpError('bad_request', 'Not a client id.') };
    const service = this.#c.service()!;
    try {
      if (path === FRAME_MCP_ROUTES.state) return { result: await service.state(this.#c.id(), client) };
      const server = body.server === undefined ? undefined : String(body.server);
      if (server !== undefined && !NAME.test(server)) return { error: mcpError('bad_request', 'server: a connector name.') };
      if (path === FRAME_MCP_ROUTES.tools) return { result: await service.tools({ id: this.#c.id(), view: client, ...(server === undefined ? {} : { server }) }) };
      const tool = String(body.tool ?? '');
      if (!server || !NAME.test(tool)) return { error: mcpError('bad_request', 'describeTool(server, tool): both are names.') };
      if (!mcpToolDeclared(declaredMcpServers(this.#c.capabilities()), server, tool)) return { error: mcpError('not_in_manifest', `The page does not declare ${tool} of ${server}.`, { server, tool }) };
      return { result: await service.describe({ id: this.#c.id(), view: client, server, tool }) };
    } catch (error) {
      const e = error as { code?: unknown; message?: unknown } | null;
      const code = typeof e?.code === 'string' ? (e.code as PageMcpErrorCode) : 'upstream_error';
      return { error: mcpError(code, typeof e?.message === 'string' ? e.message : String(error)) };
    }
  }
}
