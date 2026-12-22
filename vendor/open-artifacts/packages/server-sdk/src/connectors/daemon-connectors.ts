/**
 * The connectors of a type server that has a daemon: every call goes to the daemon's one {@link ConnectorsHost}
 * (Type API `mcp.tools` and `mcp.call`), so a connector runs once for the whole computer, whichever type and page uses
 * it. A daemon too old to answer those routes hands the calls to a host of the type server's own.
 */

import type { McpToolResult } from '@openartifactsai/runtime/capabilities';
import type { TypeApiMcpCallRequest, TypeApiMcpToolsResponse } from '@openartifactsai/protocol/page-mcp';
import { connectorsFile, type ConnectorServerEntry, type ConnectorsHost } from './connectors.ts';
import { McpError, type McpRequestControl } from './mcp-client.ts';

/** What a type server needs of its connectors: a {@link ConnectorsHost}, or one that asks the daemon. */
export interface ConnectorsLike {
  /** `connectors.json` (what sits beside it, such as the shares file, is found from it). */
  readonly file: string;
  listTools(server?: string): Promise<ConnectorServerEntry[]>;
  callTool(server: string, tool: string, args: Record<string, unknown>, control?: McpRequestControl): Promise<McpToolResult>;
  close(): Promise<void>;
}

/** The two Type API calls {@link DaemonConnectors} makes (`TypeApi.mcpTools`, `TypeApi.mcpCall`). */
export interface DaemonMcpApi {
  mcpTools(server?: string): Promise<TypeApiMcpToolsResponse>;
  mcpCall(body: TypeApiMcpCallRequest, signal?: AbortSignal): Promise<unknown>;
}

/** The daemon's connector calls, when it offers them (a Type API client that is connected); else null. */
export function daemonMcpApiOf(daemon: unknown): DaemonMcpApi | null {
  const api = daemon as (Partial<DaemonMcpApi> & { available?: boolean }) | null;
  if (!api || api.available === false) return null;
  return typeof api.mcpTools === 'function' && typeof api.mcpCall === 'function' ? (api as DaemonMcpApi) : null;
}

const codeOf = (error: unknown): string => String((error as { code?: unknown } | null)?.code ?? '');

/** A Type API failure as the connector failure it stands for. */
function connectorError(error: unknown): McpError {
  if (error instanceof McpError) return error;
  const code = codeOf(error);
  const message = error instanceof Error ? error.message : String(error);
  const retryable = (error as { retryable?: unknown } | null)?.retryable === true;
  if (code === 'server_not_connected' || code === 'needs_reauth' || code === 'not_granted' || code === 'rate_limited' || code === 'upstream_error') return new McpError(code, message, retryable);
  return new McpError('upstream_error', `The Open Artifacts daemon could not run the connector call: ${message}`, true);
}

/** Connectors through the daemon; {@link fallback} when the daemon does not know the routes (`not_found`). */
export class DaemonConnectors implements ConnectorsLike {
  readonly file: string;
  readonly #api: DaemonMcpApi;
  readonly #fallback: () => ConnectorsHost;
  #old = false;

  constructor(api: DaemonMcpApi, fallback: () => ConnectorsHost, file: string = connectorsFile()) {
    this.#api = api;
    this.#fallback = fallback;
    this.file = file;
  }

  async listTools(server?: string): Promise<ConnectorServerEntry[]> {
    if (this.#old) return this.#fallback().listTools(server);
    try {
      const answer = await this.#api.mcpTools(server);
      return Array.isArray(answer?.servers) ? (answer.servers as ConnectorServerEntry[]) : [];
    } catch (error) {
      if (codeOf(error) !== 'not_found') throw connectorError(error);
      this.#old = true;
      return this.#fallback().listTools(server);
    }
  }

  async callTool(server: string, tool: string, args: Record<string, unknown>, control: McpRequestControl = {}): Promise<McpToolResult> {
    if (this.#old) return this.#fallback().callTool(server, tool, args, control);
    const { signal } = control;
    if (signal?.aborted) throw signal.reason;
    try {
      const body: TypeApiMcpCallRequest = { server, tool, args, ...(control.timeoutMs === undefined ? {} : { timeoutMs: control.timeoutMs }) };
      return (await this.#api.mcpCall(body, signal)) as McpToolResult;
    } catch (error) {
      if (signal?.aborted) throw signal.reason;
      if (codeOf(error) !== 'not_found') throw connectorError(error);
      this.#old = true;
      return this.#fallback().callTool(server, tool, args, control);
    }
  }

  /** The connectors are the daemon's: nothing of this server's runs (a fallback host is closed by its owner). */
  async close(): Promise<void> {}
}
