/**
 * A page's `mcp` capability: tools of the connectors (MCP servers) the person set up in `connectors.json`, and of the
 * agent apps that lend theirs (`host:<name>`, Harness feature `mcp.proxy`).
 *
 * - A page declares every tool it may call: `capabilities: {mcp: {servers: [{server, tools: [...]}]}}`. A call outside
 *   the declaration fails `not_in_manifest` before anything else is asked.
 * - The person allows each connector once per artifact, on the page's first `callTool` to it (`mcp/ask`). A tool
 *   marked `readOnlyHint: true` then runs; any other call is confirmed with its tool name and arguments, unless the
 *   person chose to remember it (`grants.answer`'s `remember`). Connector permissions live in `grants.json`, per
 *   artifact only: never per type or for every artifact.
 * - The daemon runs the connectors (one client per server for the whole computer), checks the declaration and the
 *   permissions, and counts each call (per connector and tool, never its arguments or result).
 *
 * The page API, the frame-host routes, the daemon's Type API bodies, the Library events and the Harness bodies are
 * here. Platform neutral: no Node or DOM APIs.
 */

/** A page server name for a tool an agent app lends (`host:github`): the app's own server is `github`. */
export const MCP_HOST_PREFIX = 'host:';

/** The shortest time between two polls of one `watchTool`, ms (a shorter `refetchInterval` is raised to it). */
export const MCP_WATCH_MIN_INTERVAL_MS = 30_000;

/** The longest `refetchInterval` of a `watchTool`, ms. */
export const MCP_WATCH_MAX_INTERVAL_MS = 86_400_000;

/** How many `watchTool`s one view may keep at once. */
export const MCP_WATCH_MAX = 64;

/** How long a read-only result stays cached after its last use, by default, ms. */
export const MCP_CACHE_GC_DEFAULT_MS = 300_000;

/** The longest `gcTime` a page may ask for, ms. */
export const MCP_CACHE_GC_MAX_MS = 7 * 86_400_000;

/** How long one tool call may run on the connector, ms. */
export const MCP_CALL_TIMEOUT_MS = 120_000;

/** The largest arguments object a page may send, in bytes of JSON. */
export const MCP_INPUT_MAX_BYTES = 256 * 1024;
/**
 * The largest arguments a call that needs the person's confirmation may carry, as the dialog shows them (indented
 * JSON, UTF-8 bytes): the dialog shows them whole. A larger one is refused `bad_request` before any dialog.
 */
export const MCP_CONFIRM_INPUT_MAX_BYTES = 64 * 1024;

/**
 * The arguments a confirmation shows, as its dialog draws them and {@link MCP_CONFIRM_INPUT_MAX_BYTES} measures them:
 * JSON indented by two spaces, with every control character but the newline (`\p{Cc}`) and every format character
 * (`\p{Cf}`: zero-width and direction marks) written as `\uXXXX`, so nothing in them hides or reorders what is shown.
 */
export function mcpConfirmArgumentsText(input: unknown): string {
  let text: string;
  try {
    text = JSON.stringify(input ?? {}, null, 2) ?? '{}';
  } catch {
    text = String(input);
  }
  return text.replace(/[\p{Cc}\p{Cf}]/gu, (ch) => (ch === '\n' ? ch : `\\u${ch.codePointAt(0)!.toString(16).padStart(4, '0')}`));
}
/** A page's connector calls that run at once, per artifact. */
export const MCP_PAGE_MAX_RUNNING = 4;
/** A page's connector calls that wait for a turn (or for an open confirmation), per artifact; past it `rate_limited`. */
export const MCP_PAGE_MAX_WAITING = 16;
/** A page's connector calls per artifact per hour that reach a connector; past it `rate_limited`. */
export const MCP_PAGE_PER_ARTIFACT_PER_HOUR = 3600;

/** How many connectors, and tools per connector, a declaration may name. */
export const MCP_DECLARED_SERVERS_MAX = 32;
export const MCP_DECLARED_TOOLS_MAX = 128;

/**
 * The codes a page's `mcp` call fails with:
 *
 * - `not_in_manifest`: the declaration does not name this connector and tool. Add it to `capabilities.mcp`.
 * - `server_not_found`: no connector of that name is set up on this computer (`connectors.json`).
 * - `server_not_connected`: a `host:` server no connected agent app lends.
 * - `server_unavailable`: the connector could not be started or reached, or is turned off. `retryable`.
 * - `needs_reauth`: the connector refused its credentials; the person fixes them in `connectors.json`.
 * - `consent_required`: the person has not allowed the connector yet, and nothing may ask now (`watchTool`,
 *   `describeTool`). A `callTool` asks.
 * - `approval_required`: a `watchTool` reached a tool that needs the person's confirmation for each call.
 * - `not_granted`: the person said no (to the connector, or to this one call), or closed the question.
 * - `tool_error`: the tool ran and failed (`isError`); `result` carries its whole answer.
 * - `bad_request`: the call itself is wrong: bad arguments, a duplicate or one watch too many.
 * - `cancelled`: the page aborted the call (its `signal`), or left.
 * - `rate_limited`: the agent app lending the tool refused for now (`retryAfterMs` when it said).
 * - `upstream_error`: the connector broke the protocol, timed out, or the call could not finish. `retryable` when
 *   trying again may help.
 * - `capability_disabled`: this view may not call connectors (a snapshot of the page).
 * - `capability_removed`: the page called a method this runtime does not have.
 */
export type PageMcpErrorCode =
  | 'not_in_manifest'
  | 'server_not_found'
  | 'server_not_connected'
  | 'server_unavailable'
  | 'needs_reauth'
  | 'consent_required'
  | 'approval_required'
  | 'not_granted'
  | 'tool_error'
  | 'bad_request'
  | 'cancelled'
  | 'rate_limited'
  | 'upstream_error'
  | 'capability_disabled'
  | 'capability_removed';

/** Every {@link PageMcpErrorCode}. */
export const PAGE_MCP_ERROR_CODES: readonly PageMcpErrorCode[] = Object.freeze([
  'not_in_manifest',
  'server_not_found',
  'server_not_connected',
  'server_unavailable',
  'needs_reauth',
  'consent_required',
  'approval_required',
  'not_granted',
  'tool_error',
  'bad_request',
  'cancelled',
  'rate_limited',
  'upstream_error',
  'capability_disabled',
  'capability_removed',
] as const);

/** How a page's `mcp` call fails (a rejection, or a `watchTool` error event). */
export interface PageMcpError {
  code: PageMcpErrorCode;
  message: string;
  server?: string;
  tool?: string;
  retryable?: boolean;
  retryAfterMs?: number;
  /** `tool_error`: the tool's whole answer. */
  result?: PageMcpToolResult;
}

// ---- the declaration -------------------------------------------------------------------------------------------------

/** One connector of a declaration and the tools the page may call on it. */
export interface McpDeclaredServer {
  /** The connector's key in `connectors.json` (case-sensitive), or `host:<name>`. */
  server: string;
  tools: string[];
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const NAME = /^[A-Za-z0-9_.:@/-]{1,128}$/;
const TOOL = /^[A-Za-z0-9_.:/-]{1,128}$/;

/**
 * What is wrong with `capabilities.mcp`, or null. It is `{servers: [{server, tools: [...]}]}`: each server named once,
 * each with a non-empty list of tool names. `true` alone declares nothing a page could call, so it is refused.
 */
export function mcpDeclarationProblem(config: unknown): string | null {
  const example = 'capabilities.mcp: {"servers": [{"server": "github", "tools": ["search_issues"]}]}, naming every tool the page calls.';
  if (!isObject(config) || !Array.isArray(config.servers)) return example;
  if (!config.servers.length) return `${example} servers is empty.`;
  if (config.servers.length > MCP_DECLARED_SERVERS_MAX) return `capabilities.mcp.servers: at most ${MCP_DECLARED_SERVERS_MAX}.`;
  const seen = new Set<string>();
  for (const [i, entry] of config.servers.entries()) {
    const at = `capabilities.mcp.servers[${i}]`;
    if (!isObject(entry)) return `${at}: {"server": "<name>", "tools": ["<tool>", ...]}.`;
    if (typeof entry.server !== 'string' || !NAME.test(entry.server)) return `${at}.server: the connector's name in connectors.json, or host:<name>.`;
    if (entry.server.startsWith(MCP_HOST_PREFIX) && entry.server.length === MCP_HOST_PREFIX.length) return `${at}.server: host: needs the app's server name after it.`;
    if (seen.has(entry.server)) return `${at}.server: ${entry.server} is named twice.`;
    seen.add(entry.server);
    if (!Array.isArray(entry.tools) || !entry.tools.length) return `${at}.tools: a non-empty list of the tool names the page calls.`;
    if (entry.tools.length > MCP_DECLARED_TOOLS_MAX) return `${at}.tools: at most ${MCP_DECLARED_TOOLS_MAX}.`;
    for (const tool of entry.tools) if (typeof tool !== 'string' || !TOOL.test(tool)) return `${at}.tools: tool names only (got ${JSON.stringify(tool)}).`;
  }
  return null;
}

/** The connectors a page's capabilities declare (none when `mcp` is missing or malformed), tools without repeats. */
export function declaredMcpServers(capabilities: Record<string, unknown> | null | undefined): McpDeclaredServer[] {
  const config = isObject(capabilities) ? capabilities.mcp : undefined;
  if (mcpDeclarationProblem(config)) return [];
  return ((config as { servers: Array<{ server: string; tools: string[] }> }).servers).map((s) => ({ server: s.server, tools: [...new Set(s.tools)] }));
}

/** Whether a declaration names `tool` of `server`. */
export function mcpToolDeclared(declared: readonly McpDeclaredServer[], server: string, tool: string): boolean {
  return declared.some((s) => s.server === server && s.tools.includes(tool));
}

/** `github` for `host:github`; null for a connector of `connectors.json`. */
export function hostServerName(server: string): string | null {
  return server.startsWith(MCP_HOST_PREFIX) && server.length > MCP_HOST_PREFIX.length ? server.slice(MCP_HOST_PREFIX.length) : null;
}

// ---- results ---------------------------------------------------------------------------------------------------------

/** One content block of a tool's answer (MCP `ContentBlock`: `text`, `image`, `audio`, `resource`, `resource_link`). */
export interface PageMcpContent {
  type: string;
  text?: string;
  [key: string]: unknown;
}

/** A tool's answer as the connector gave it (MCP `CallToolResult`). */
export interface PageMcpToolResult {
  content: PageMcpContent[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
}

/** What `callTool` resolves with: the answer, and `payload`, the part a page usually wants. */
export interface PageMcpCallResult extends PageMcpToolResult {
  /** {@link mcpPayloadOf}. */
  payload: unknown;
  /** Set when the answer came from this view's cache: when it was stored, and whether a fresh call runs behind it. */
  cache?: { storedAt: number; revalidating: boolean };
}

/** `structuredContent`; else the first text block, parsed when it is JSON; else that text; else null. */
export function mcpPayloadOf(result: Pick<PageMcpToolResult, 'content' | 'structuredContent'>): unknown {
  if (isObject(result.structuredContent)) return result.structuredContent;
  const text = Array.isArray(result.content) ? result.content.find((c) => isObject(c) && c.type === 'text' && typeof c.text === 'string') : undefined;
  if (!text) return null;
  try {
    return JSON.parse(text.text as string);
  } catch {
    return text.text;
  }
}

/** A tool's hints (MCP `ToolAnnotations`). Only `readOnlyHint: true` lets a call run without the person's confirmation. */
export interface PageMcpToolAnnotations {
  title?: string;
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/** One declared tool as `listTools` lists it. */
export interface PageMcpToolInfo {
  name: string;
  description?: string;
  annotations?: PageMcpToolAnnotations;
}

/** `describeTool`'s answer. */
export interface PageMcpToolDescription extends PageMcpToolInfo {
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

/**
 * Where a declared connector stands for the page: `connected` (allowed and answering), `needs_reauth`, or `unknown`
 * (not allowed yet, or not answering: only the declared names are listed).
 */
export type PageMcpAuthStatus = 'connected' | 'needs_reauth' | 'unknown';

/** One declared connector in `listTools`. */
export interface PageMcpServerInfo {
  server: string;
  /** `connector`: set up in `connectors.json`; `host`: lent by an agent app. */
  kind: 'connector' | 'host';
  authStatus: PageMcpAuthStatus;
  tools: PageMcpToolInfo[];
}

/** `listTools`'s answer: the declared connectors (or only one). */
export interface PageMcpListResult {
  servers: PageMcpServerInfo[];
}

// ---- the page API ----------------------------------------------------------------------------------------------------

/**
 * How a read-only result is cached in the view. `false`: not at all. `staleTime`: how long a stored answer is used as it
 * is, without calling (default 0: every call runs, and identical calls running at once share one). `gcTime`: how long
 * it is kept after its last use (default {@link MCP_CACHE_GC_DEFAULT_MS}, at most {@link MCP_CACHE_GC_MAX_MS}).
 * `refresh: true`: call now even when a fresh answer is stored. A tool not marked read-only is never cached.
 */
export type PageMcpCacheOptions = false | { staleTime?: number; gcTime?: number; refresh?: boolean };

export interface PageMcpCallOptions {
  cache?: PageMcpCacheOptions;
  /** Aborting rejects the call with `cancelled` and stops it on the connector. */
  signal?: AbortSignal;
}

export interface PageMcpWatchOptions {
  cache?: PageMcpCacheOptions;
  /** ms between polls; at least {@link MCP_WATCH_MIN_INTERVAL_MS} (the default), at most {@link MCP_WATCH_MAX_INTERVAL_MS}. */
  refetchInterval?: number;
}

/** What a `watchTool` handler hears: each answer, or each failure. */
export type PageMcpWatchEvent = { type: 'data'; result: PageMcpCallResult } | { type: 'error'; error: PageMcpError };

/** `mcp.server(name)`: its declared tools as methods resolving to `payload` (`await gh.search_issues({q})`). */
export type PageMcpServerHandle = Readonly<Record<string, (input?: Record<string, unknown>, options?: PageMcpCallOptions) => Promise<unknown>>>;

/** What `use("mcp")` resolves with. */
export interface PageMcp {
  /** Calls a declared tool. Rejects `tool_error` when the tool failed (the error's `result` has its answer). */
  callTool(server: string, tool: string, input?: Record<string, unknown>, options?: PageMcpCallOptions): Promise<PageMcpCallResult>;
  /** The declared connectors (or `server`) and their declared tools; before the person allowed one, names only. */
  listTools(server?: string): Promise<PageMcpListResult>;
  /** A declared tool's schema. Rejects `consent_required` until the person allowed the connector. */
  describeTool(server: string, tool: string): Promise<PageMcpToolDescription>;
  /** A handle whose methods call `server`'s tools. */
  server(name: string): PageMcpServerHandle;
  /**
   * Calls a declared tool now and again every `refetchInterval` while the page is visible; `handler` hears each answer
   * or failure. Never opens a dialog: a call that would need the person fails `consent_required` or
   * `approval_required`. Answers the function that stops it.
   */
  watchTool(server: string, tool: string, input: Record<string, unknown> | undefined, handler: (event: PageMcpWatchEvent) => void, options?: PageMcpWatchOptions): () => void;
  /** Drops cached answers (all, one connector's, one tool's, or one call's) and polls the matching watches now. */
  invalidate(server?: string, tool?: string, input?: Record<string, unknown>): void;
}

// ---- frame-host routes (the inner shell asks them) -------------------------------------------------------------------

/** The inner shell's routes for `mcp`, on frame-host. */
export const FRAME_MCP_ROUTES = Object.freeze({
  /** `POST` {@link FrameMcpCallRequest} → NDJSON of {@link McpStreamEvent}s, ended by `done` or `error`. */
  call: '/api/frame/mcp/call',
  /** `POST` {@link FrameMcpToolsRequest} → {@link PageMcpListResult} or `{error}`. */
  tools: '/api/frame/mcp/tools',
  /** `POST` {@link FrameMcpDescribeRequest} → {@link PageMcpToolDescription} or `{error}`. */
  describe: '/api/frame/mcp/describe',
  /** `GET ?client=` → {@link FrameMcpState}: what `permissions.state("mcp:<server>")` answers. */
  state: '/api/frame/mcp/state',
});

/** `POST /api/frame/mcp/call`. `watch`: a `watchTool` poll, which never asks the person. */
export interface FrameMcpCallRequest {
  server: string;
  tool: string;
  input?: Record<string, unknown>;
  client: string;
  brokerGen?: number;
  watch?: boolean;
}

/** `POST /api/frame/mcp/tools`. */
export interface FrameMcpToolsRequest {
  server?: string;
  client: string;
}

/** `POST /api/frame/mcp/describe`. */
export interface FrameMcpDescribeRequest {
  server: string;
  tool: string;
  client: string;
}

/** The permission state of each declared connector, as `permissions.state("mcp:<server>")` reads it. */
export interface FrameMcpState {
  servers: Record<string, 'granted' | 'prompt' | 'denied'>;
}

/**
 * One line of a call's stream: `wait` (the call waits on the person), `ask` (and no Shell shows the artifact: the
 * address where they can answer), then `done` with the tool's answer (and whether it may be cached) or `error`.
 */
export type McpStreamEvent =
  | { t: 'wait' }
  | { t: 'ask'; url: string }
  | { t: 'done'; result: PageMcpToolResult; payload: unknown; readOnly: boolean }
  | ({ t: 'error' } & PageMcpError);

// ---- the daemon's Type API -------------------------------------------------------------------------------------------

/** `POST type.mcp.page.call`: a page's call, streamed as {@link McpStreamEvent}s. `view`: the inner shell's client id. */
export interface TypeApiMcpPageCallRequest {
  id: string;
  view: string;
  server: string;
  tool: string;
  input?: Record<string, unknown>;
  watch?: boolean;
}

/** `POST type.mcp.page.tools` → {@link PageMcpListResult}. */
export interface TypeApiMcpPageToolsRequest {
  id: string;
  view: string;
  server?: string;
}

/** `POST type.mcp.page.describe` → {@link PageMcpToolDescription}. */
export interface TypeApiMcpPageDescribeRequest {
  id: string;
  view: string;
  server: string;
  tool: string;
}

/** `GET type.mcp.page.state?id=&view=` → {@link FrameMcpState}. */
export interface TypeApiMcpPageStateQuery {
  id: string;
  view: string;
}

/**
 * `POST type.mcp.call`: one tool call of a type's own editor (the Data editor, its snapshot refresh), on the daemon's
 * connectors, with no declaration or dialog: the type server checks its own viewer first. → the tool's answer, or an
 * error body `{code, message, retryable?}`.
 */
export interface TypeApiMcpCallRequest {
  server: string;
  tool: string;
  args?: Record<string, unknown>;
  timeoutMs?: number;
}

/** `GET type.mcp.tools[?server=]` → {@link TypeApiMcpToolsResponse}. */
export interface TypeApiMcpToolsResponse {
  servers: Array<{ server: string; kind: 'connector'; authStatus: 'connected' | 'needs_auth' | 'error' | 'disconnected'; tools?: Array<{ name: string; title?: string; description?: string; inputSchema?: Record<string, unknown>; annotations?: PageMcpToolAnnotations }>; error?: string }>;
}

// ---- the person's questions (Library events) -------------------------------------------------------------------------

/**
 * How the person allowed a confirmed call: `once` (this call only), `tool` (this tool from now on), `server` (every
 * tool the page declares for this connector).
 */
export type McpRemember = 'once' | 'tool' | 'server';

/** The choices a confirmation offers, in the order the dialog shows them. */
export const MCP_REMEMBER_CHOICES: readonly McpRemember[] = Object.freeze(['once', 'tool', 'server'] as const);

/**
 * `mcp/ask` on the Library event stream: a page waits for the person. Without `confirm`: may it use the connector at all
 * (it lists the declared tools). With `confirm`: may this call run, with these arguments (the connector is allowed
 * with it, when it was not yet). Answered with `grants.answer` (`ask`, `allow`, and `remember` with `confirm`).
 */
export interface McpAskEvent {
  type: 'mcp/ask';
  ask: string;
  artifactId: string;
  cap: 'mcp';
  title: string;
  typeNotice?: string;
  server: string;
  /** The connector is an agent app's (`host:<name>`). */
  host: boolean;
  /** The tools the page declares for it. */
  tools: string[];
  confirm?: { tool: string; input: Record<string, unknown>; destructive?: boolean };
  /** For a lent connector (`host`): the name of the agent app that lends it now. */
  lender?: string;
}

/** `mcp/answered`: a question was answered or dropped; Shells close its dialog. */
export interface McpAnsweredEvent {
  type: 'mcp/answered';
  ask: string;
  artifactId: string;
  allowed: boolean;
}

/** `mcp/used`: a page's connector call ended (the Shell's Connectors section reads its counts again). */
export interface McpUsedEvent {
  type: 'mcp/used';
  artifactId: string;
  server: string;
  tool: string;
  ok: boolean;
}

export type PageMcpLibraryEvent = McpAskEvent | McpAnsweredEvent | McpUsedEvent;

/** One artifact's calls of one connector tool (`usage.summary`'s `connectors`): counts only. */
export interface McpUsageCount {
  artifactId: string;
  server: string;
  tool: string;
  calls: number;
  errors: number;
  /** ISO time of the last call. */
  last: string;
}

// ---- the Harness API (feature `mcp.proxy`) ---------------------------------------------------------------------------

/** `mcp.listTools` params: the servers the app lends, all or one (without the `host:` prefix). */
export interface HarnessMcpListToolsParams {
  server?: string;
  /** The artifact whose page asks, when one does. */
  artifactId?: string;
}

/** One server an app lends, and its tools. */
export interface HarnessMcpServer {
  server: string;
  tools: Array<{ name: string; description?: string; inputSchema?: Record<string, unknown>; outputSchema?: Record<string, unknown>; annotations?: PageMcpToolAnnotations }>;
  /** `needs_reauth`: the app's connection to it needs signing in again. Default connected. */
  authStatus?: 'connected' | 'needs_reauth';
}

export interface HarnessMcpListToolsResult {
  servers: HarnessMcpServer[];
}

/**
 * `mcp.callTool` params: one call of a page the person allowed (the daemon checked the declaration and asked). `id`
 * names the call for `mcp.cancel`.
 */
export interface HarnessMcpCallToolParams {
  id: string;
  server: string;
  tool: string;
  arguments: Record<string, unknown>;
  artifactId: string;
}

/** `mcp.cancel` notification: stop call `id` and send no answer. */
export interface HarnessMcpCancel {
  id: string;
}

/** How long the daemon waits for an app's `mcp.callTool`, ms. */
export const HARNESS_MCP_CALL_TIMEOUT_MS = MCP_CALL_TIMEOUT_MS;
