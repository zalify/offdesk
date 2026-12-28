/**
 * Shared Bots (共享 Bot), the side of the person who owns the Bot: who may use it, with
 * what, and how much they used this month. Kept in the Hub (`/api/terminal-bots/:id/shares`,
 * `/api/bot-shares/:id`); the Hub tells Offdesk Cloud who may use which Bot.
 */
import { orchRequest } from "./orchestrationApi";

/** Built-in tools a share may grant beyond reading and editing files in the member's folder. */
export type ShareTool = "Bash" | "WebFetch" | "WebSearch";

export interface BotShareUsage {
  share_id: string;
  conversations: number;
  input_tokens: number;
  output_tokens: number;
  /** Estimated at API prices; a soft limit, not a bill. */
  est_usd: number;
  monthly_usd: number | null;
  since_ms: number;
}

export interface BotShare {
  id: string;
  bot_id: string;
  /** The member's Offdesk Cloud user id. */
  member_id: string;
  member_name: string;
  tools: ShareTool[];
  /** As saved: `{{vault:NAME}}` placeholders, never their values. */
  mcp_servers: Record<string, unknown>;
  network_domains: string[];
  instructions: string | null;
  monthly_usd: number | null;
  state: "active" | "paused";
  created_at: number;
  updated_at: number;
  /** The member's folder on the Bot's machine (`~/Offdesk/shared/<bot>/<member>`). */
  folder: string;
  usage: BotShareUsage | null;
}

export interface BotShareInput {
  member_id?: string;
  member_name?: string;
  tools?: ShareTool[];
  mcp_servers?: Record<string, unknown>;
  network_domains?: string[];
  instructions?: string | null;
  monthly_usd?: number | null;
  state?: "active" | "paused";
}

export function listBotShares(botId: string, signal?: AbortSignal): Promise<BotShare[]> {
  return orchRequest<BotShare[]>(
    "GET",
    `/api/terminal-bots/${encodeURIComponent(botId)}/shares`,
    undefined,
    signal,
  );
}

/** Every share of the person's Bots, with this month's usage. */
export function listAllBotShares(signal?: AbortSignal): Promise<BotShare[]> {
  return orchRequest<BotShare[]>("GET", "/api/bot-shares", undefined, signal);
}

export function createBotShare(botId: string, input: BotShareInput): Promise<BotShare> {
  return orchRequest<BotShare>("POST", `/api/terminal-bots/${encodeURIComponent(botId)}/shares`, input);
}

export function updateBotShare(id: string, input: BotShareInput): Promise<BotShare> {
  return orchRequest<BotShare>("PATCH", `/api/bot-shares/${encodeURIComponent(id)}`, input);
}

export function deleteBotShare(id: string): Promise<void> {
  return orchRequest<void>("DELETE", `/api/bot-shares/${encodeURIComponent(id)}`);
}

/** "$1.20 / $20" or "$1.20" with no limit. */
export function formatShareUsage(usage: BotShareUsage | null, monthly: number | null): string {
  const spent = `$${(usage?.est_usd ?? 0).toFixed(2)}`;
  return monthly == null ? spent : `${spent} / $${monthly.toFixed(0)}`;
}

/** Parses the hosts box: commas, spaces or new lines; lower case; no blanks or repeats. */
export function parseHosts(text: string): string[] {
  return [
    ...new Set(
      text
        .split(/[\s,，]+/)
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

/** Parses the MCP servers box: `{}` or empty is none; anything else must be a JSON object
 *  of servers (`{"name": {...}}`), optionally wrapped in `{"mcpServers": {...}}`. */
export function parseMcpServers(text: string): Record<string, unknown> | { error: string } {
  const trimmed = text.trim();
  if (!trimmed) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return { error: "not_json" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "not_object" };
  const record = parsed as Record<string, unknown>;
  const servers = (record.mcpServers && typeof record.mcpServers === "object" && !Array.isArray(record.mcpServers)
    ? record.mcpServers
    : record) as Record<string, unknown>;
  for (const [name, config] of Object.entries(servers)) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) return { error: "bad_name" };
    if (!config || typeof config !== "object" || Array.isArray(config)) return { error: "not_object" };
  }
  return servers;
}
