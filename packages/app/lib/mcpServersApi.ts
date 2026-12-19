// A machine's coding agents' own MCP servers (hub routes in routes/mcp_servers.rs):
// Claude Code's user scope and Codex's config.toml, read and changed by the node.

import type { RunAgent } from "@offdesk/shared";
import { orchRequest } from "./orchestrationApi";

export type McpAgent = Extract<RunAgent, "claude" | "codex">;
export type McpTransport = "stdio" | "http" | "sse";
export type McpServerHealth = "connected" | "needs_auth" | "failed" | "unknown";

export interface McpServerSpec {
  transport: McpTransport;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
}

/** One server; environment and header values never leave the machine, only their names. */
export interface McpServerEntry {
  name: string;
  transport: McpTransport;
  command?: string;
  args?: string[];
  url?: string;
  env_keys?: string[];
  header_keys?: string[];
  enabled: boolean;
  health?: McpServerHealth;
  detail?: string;
}

export interface McpAgentServers {
  agent: McpAgent;
  installed: boolean;
  servers: McpServerEntry[];
  error?: string;
}

/** A sign-in waiting for the browser (`claude mcp login` on the machine). */
export interface McpLoginStarted {
  login_id: string;
  /** The authorization page to open. */
  auth_url: string;
  /** Where the browser comes back: `http://localhost:<port>/callback`. */
  port: number;
  /** How long the machine waits, in seconds. */
  expires_in: number;
}

export interface McpServersSnapshot {
  agents: McpAgentServers[];
  checked: boolean;
  /** Only from `startMcpLogin`. */
  login?: McpLoginStarted;
}

const base = (machineId: string) => `/api/machines/${encodeURIComponent(machineId)}/mcp-servers`;

export function listMcpServers(
  machineId: string,
  check = false,
  signal?: AbortSignal,
): Promise<McpServersSnapshot> {
  return orchRequest("GET", `${base(machineId)}${check ? "?check=1" : ""}`, undefined, signal);
}

export function addMcpServer(
  machineId: string,
  agent: McpAgent,
  name: string,
  server: McpServerSpec,
): Promise<McpServersSnapshot> {
  return orchRequest("POST", base(machineId), { agent, name, server });
}

export function removeMcpServer(
  machineId: string,
  agent: McpAgent,
  name: string,
): Promise<McpServersSnapshot> {
  return orchRequest(
    "DELETE",
    `${base(machineId)}/${agent}/${encodeURIComponent(name)}`,
  );
}

/** Starts signing the machine's agent in to an OAuth server (the answer's `login`). */
export function startMcpLogin(
  machineId: string,
  agent: McpAgent,
  name: string,
): Promise<McpServersSnapshot> {
  return orchRequest("POST", `${base(machineId)}/${agent}/${encodeURIComponent(name)}/login`, {});
}

/** Hands the machine the address the browser came back to. */
export function finishMcpLogin(
  machineId: string,
  loginId: string,
  callbackUrl: string,
): Promise<McpServersSnapshot> {
  return orchRequest(
    "POST",
    `/api/machines/${encodeURIComponent(machineId)}/mcp-logins/${encodeURIComponent(loginId)}`,
    { callback_url: callbackUrl },
  );
}

/**
 * The sign-in's callback in some text (the clipboard, a pasted address): the first
 * `http://localhost:<port>/callback?…` on that port with a code or an error.
 */
export function findMcpCallback(text: string, port: number): string | null {
  const re = /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)\/callback\?[^\s"'<>]+/gi;
  for (const match of text.matchAll(re)) {
    if (Number(match[1]) !== port) continue;
    try {
      const url = new URL(match[0]);
      if (url.searchParams.has("code") || url.searchParams.has("error")) return match[0];
    } catch {
      /* not an address */
    }
  }
  return null;
}

/**
 * The hub's refusal text without the `503: ` status prefix ApiError adds. A hub from
 * before these routes answers a bare 404/405.
 */
export function mcpErrorText(error: unknown, isZh = false): string {
  const text = error instanceof Error ? error.message : String(error ?? "");
  if (/^40[45]:\s*(not found)?\s*$/i.test(text.trim())) {
    return isZh ? "升级 Hub 后才能在这里管理 MCP 服务" : "Update the Hub to manage MCP servers here";
  }
  return text.replace(/^\d{3}:\s*/, "").trim() || text;
}

export const MCP_SERVER_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Splits a command line as a shell would for plain words and quotes:
 * `npx -y "@scope/pkg" --dir 'a b'` → ["npx", "-y", "@scope/pkg", "--dir", "a b"].
 */
export function splitCommandLine(line: string): string[] {
  const words: string[] = [];
  let word = "";
  let inWord = false;
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (quote) {
      if (c === quote) quote = null;
      else if (c === "\\" && quote === '"' && i + 1 < line.length) word += line[++i];
      else word += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      inWord = true;
    } else if (c === "\\" && i + 1 < line.length) {
      word += line[++i];
      inWord = true;
    } else if (/\s/.test(c)) {
      if (inWord) words.push(word);
      word = "";
      inWord = false;
    } else {
      word += c;
      inWord = true;
    }
  }
  if (inWord) words.push(word);
  return words;
}

/** Joins words back into one line, quoting the ones that need it. */
export function joinCommandLine(words: readonly string[]): string {
  return words
    .map((w) => (w === "" || /[\s"'\\]/.test(w) ? `"${w.replace(/(["\\])/g, "\\$1")}"` : w))
    .join(" ");
}

/**
 * One pair per line: `KEY=value` (environment) or `Name: value` (headers). Blank lines
 * are skipped; a line without the separator is returned in `bad`.
 */
export function parsePairs(
  text: string,
  separator: "=" | ":",
): { pairs: Record<string, string>; bad: string[] } {
  const pairs: Record<string, string> = {};
  const bad: string[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf(separator);
    const key = at > 0 ? line.slice(0, at).trim() : "";
    if (!key || !/^[A-Za-z0-9_-]+$/.test(key)) {
      bad.push(line);
      continue;
    }
    pairs[key] = line.slice(at + 1).trim();
  }
  return { pairs, bad };
}

export interface ImportedMcpServer {
  name: string;
  spec: McpServerSpec;
}

/**
 * Reads the JSON MCP servers' READMEs give: `{"mcpServers": {"name": {...}}}`, the
 * inner map, or one `{"name": {...}}`. Only the first server is taken.
 */
export function importMcpJson(text: string): ImportedMcpServer | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const root = value as Record<string, unknown>;
  const map = (root.mcpServers ?? root.servers ?? root.mcp_servers ?? root) as Record<
    string,
    unknown
  >;
  if (!map || typeof map !== "object") return null;
  const entry = Object.entries(map).find(([, v]) => v && typeof v === "object");
  if (!entry) return null;
  const [name, raw] = entry as [string, Record<string, unknown>];
  const strings = (v: unknown): Record<string, string> =>
    v && typeof v === "object"
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, String(x ?? "")]),
        )
      : {};
  const url = typeof raw.url === "string" ? raw.url : typeof raw.serverUrl === "string" ? raw.serverUrl : "";
  if (url) {
    return {
      name,
      spec: {
        transport: raw.type === "sse" ? "sse" : "http",
        url,
        headers: strings(raw.headers ?? raw.http_headers),
      },
    };
  }
  if (typeof raw.command !== "string" || !raw.command.trim()) return null;
  return {
    name,
    spec: {
      transport: "stdio",
      command: raw.command,
      args: Array.isArray(raw.args) ? raw.args.map((a) => String(a)) : [],
      env: strings(raw.env),
    },
  };
}

/** What a server runs or reaches, for its row. */
export function mcpServerTarget(server: McpServerEntry): string {
  if (server.transport !== "stdio") return server.url ?? "";
  return joinCommandLine([server.command ?? "", ...(server.args ?? [])].filter(Boolean));
}
