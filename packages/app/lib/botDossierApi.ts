// Client for Bot dossiers: SOUL, rules, team rules, memory and journal
// (hub routes in crates/hub/src/routes/bot_dossier.rs).

import { orchRequest } from "./orchestrationApi";

export interface SoulRow {
  bot_id: string;
  text: string;
  version: number;
  /** A SOUL the Bot drafted, waiting for the owner's accept / reject. */
  proposed_text: string | null;
  proposed_at: number | null;
  updated_at: number;
}

export type RuleStatus = "active" | "proposed" | "rejected" | "removed";

export interface RuleRow {
  id: string;
  bot_id: string;
  text: string;
  status: RuleStatus;
  /** "ui" (the owner typed it) or "terminal" (the Bot proposed it). */
  source: string;
  created_at: number;
  decided_at: number | null;
}

export interface MemoryRow {
  id: string;
  bot_id: string;
  topic: string;
  text: string;
  created_at: number;
  updated_at: number;
  forgotten_at: number | null;
  /** null/absent = global Bot memory; e.g. `"c:alex"` = customer/entity-scoped memory. */
  scope_key?: string | null;
  /** e.g. `"note" | "profile" | "decision" | "preference"`. */
  kind?: string;
  /** e.g. `"owner" | "bot" | "extract" | "tidy"`. */
  source?: string;
  /** Verbatim source transcript quote for auto-extracted memories. */
  evidence?: string | null;
  /** Optional expiration timestamp (epoch ms) for time-bounded facts such as quotes. */
  valid_until?: number | null;
  /** Memory ID that superseded this record, if any. */
  superseded_by?: string | null;
  pinned?: boolean;
  use_count?: number;
  last_used_at?: number | null;
}

/** Alias for `MemoryRow` used by Memory v2 consumers. */
export type BotMemory = MemoryRow;

export interface BotMemoryScope {
  scope_key: string;
  label: string;
  aliases: string[];
  memory_count: number;
  created_at: number;
}

export interface CreateBotMemoryInput {
  topic: string;
  text: string;
  global?: boolean;
  scope_key?: string | null;
  kind?: string;
  valid_until?: number | null;
  pinned?: boolean;
}

export interface BindBotSessionScopeInput {
  scope_key: string | null;
  label?: string;
}

export interface BindBotSessionScopeResult {
  terminal_id: string;
  scope_key: string | null;
  binding_version: number;
}

export interface JournalRow {
  id: string;
  bot_id: string;
  item_id: string;
  line: string;
  link: string | null;
  at: number;
}

export interface TeamRules {
  space_id?: string | null;
  text: string;
  updated_at: number;
  bumped_bots?: number;
}

export interface Dossier {
  bot_id: string;
  version: number;
  text: string;
  /** Notes the text has a line for. Absent on hubs from before notes were picked per conversation. */
  memory_ids?: string[];
}

const bot = (id: string) => `/api/terminal-bots/${encodeURIComponent(id)}`;

export const getDossier = (botId: string, signal?: AbortSignal) =>
  orchRequest<Dossier>("GET", `${bot(botId)}/dossier`, undefined, signal);

/** The dossier one conversation is given (its notes depend on what it is about). */
export const getTerminalDossier = (terminalId: string, signal?: AbortSignal) =>
  orchRequest<Dossier>(
    "GET",
    `/api/terminal-bots/by-terminal/${encodeURIComponent(terminalId)}/dossier`,
    undefined,
    signal,
  );

// SOUL
export const getSoul = (botId: string, signal?: AbortSignal) =>
  orchRequest<SoulRow>("GET", `${bot(botId)}/soul`, undefined, signal);
export const putSoul = (botId: string, text: string) =>
  orchRequest<SoulRow>("PUT", `${bot(botId)}/soul`, { text });
export const acceptSoul = (botId: string) =>
  orchRequest<SoulRow>("POST", `${bot(botId)}/soul/accept`);
export const rejectSoul = (botId: string) =>
  orchRequest<SoulRow>("POST", `${bot(botId)}/soul/reject`);

// Rules (the owner's `create` is active at once; a Bot can only propose)
export const listRules = (botId: string, status?: RuleStatus, signal?: AbortSignal) =>
  orchRequest<RuleRow[]>(
    "GET",
    `${bot(botId)}/rules${status ? `?status=${encodeURIComponent(status)}` : ""}`,
    undefined,
    signal,
  );
export const createRule = (botId: string, text: string) =>
  orchRequest<RuleRow>("POST", `${bot(botId)}/rules`, { text });
export const updateRule = (botId: string, ruleId: string, text: string) =>
  orchRequest<RuleRow>("PATCH", `${bot(botId)}/rules/${encodeURIComponent(ruleId)}`, { text });
export const removeRule = (botId: string, ruleId: string) =>
  orchRequest<RuleRow>("DELETE", `${bot(botId)}/rules/${encodeURIComponent(ruleId)}`);
export const confirmRule = (botId: string, ruleId: string) =>
  orchRequest<RuleRow>("POST", `${bot(botId)}/rules/${encodeURIComponent(ruleId)}/confirm`);
export const rejectRule = (botId: string, ruleId: string) =>
  orchRequest<RuleRow>("POST", `${bot(botId)}/rules/${encodeURIComponent(ruleId)}/reject`);

// Team rules: per-Space or global default, shared by Bots in that Space
export function getTeamRules(
  spaceIdOrSignal?: string | null | AbortSignal,
  signal?: AbortSignal,
): Promise<TeamRules> {
  const isSignal =
    spaceIdOrSignal !== null &&
    typeof spaceIdOrSignal === "object" &&
    "aborted" in spaceIdOrSignal;
  const resolvedSpaceId =
    !isSignal && typeof spaceIdOrSignal === "string"
      ? spaceIdOrSignal.trim()
      : "";
  const resolvedSignal = isSignal ? spaceIdOrSignal : signal;
  const path = resolvedSpaceId
    ? `/api/spaces/${encodeURIComponent(resolvedSpaceId)}/team-rules`
    : "/api/team-rules";
  return orchRequest<TeamRules>("GET", path, undefined, resolvedSignal);
}

export function putTeamRules(
  text: string,
  spaceId?: string | null,
): Promise<TeamRules> {
  const trimmedSpaceId = spaceId?.trim() ?? "";
  const path = trimmedSpaceId
    ? `/api/spaces/${encodeURIComponent(trimmedSpaceId)}/team-rules`
    : "/api/team-rules";
  return orchRequest<TeamRules>("PUT", path, { text });
}

// Memory (forget is a soft delete the owner can undo)
export const listMemories = (botId: string, includeForgotten = false, signal?: AbortSignal) =>
  orchRequest<MemoryRow[]>(
    "GET",
    `${bot(botId)}/memories${includeForgotten ? "?include_forgotten=true" : ""}`,
    undefined,
    signal,
  );
export const createBotMemory = (botId: string, input: CreateBotMemoryInput) => {
  const body: CreateBotMemoryInput = {
    topic: input.topic,
    text: input.text,
  };
  if (input.global !== undefined) body.global = input.global;
  if (input.scope_key !== undefined) body.scope_key = input.scope_key;
  if (input.kind !== undefined) body.kind = input.kind;
  if (input.valid_until !== undefined) body.valid_until = input.valid_until;
  if (input.pinned !== undefined) body.pinned = input.pinned;
  return orchRequest<BotMemory>("POST", `${bot(botId)}/memories`, body);
};
/** A pinned note goes into every conversation of the Bot. */
export const setMemoryPinned = (botId: string, memoryId: string, pinned: boolean) =>
  orchRequest<MemoryRow>(
    "PATCH",
    `${bot(botId)}/memories/${encodeURIComponent(memoryId)}`,
    { pinned },
  );
export async function searchBotMemories(
  botId: string,
  query: string,
  opts?: { limit?: number; scope?: string | null },
  signal?: AbortSignal,
): Promise<BotMemory[]> {
  const params = new URLSearchParams();
  params.set("q", query.trim());
  if (opts?.limit !== undefined && Number.isFinite(opts.limit)) {
    params.set("limit", String(Math.max(1, Math.min(100, Math.floor(opts.limit)))));
  }
  if (opts?.scope !== undefined && opts.scope !== null && opts.scope.trim() !== "") {
    params.set("scope", opts.scope.trim());
  }
  const res = await orchRequest<{ memories?: BotMemory[] } | BotMemory[]>(
    "GET",
    `${bot(botId)}/memories/search?${params.toString()}`,
    undefined,
    signal,
  );
  if (Array.isArray(res)) return res;
  return Array.isArray(res?.memories) ? res.memories : [];
}
export async function listBotMemoryScopes(
  botId: string,
  signal?: AbortSignal,
): Promise<BotMemoryScope[]> {
  const res = await orchRequest<{ scopes?: BotMemoryScope[] } | BotMemoryScope[]>(
    "GET",
    `${bot(botId)}/scopes`,
    undefined,
    signal,
  );
  if (Array.isArray(res)) return res;
  return Array.isArray(res?.scopes) ? res.scopes : [];
}
export async function createBotMemoryScope(
  botId: string,
  input: { label: string; aliases?: string[] },
): Promise<BotMemoryScope> {
  const body: { label: string; aliases?: string[] } = { label: input.label.trim() };
  if (input.aliases && input.aliases.length > 0) {
    body.aliases = input.aliases;
  }
  const res = await orchRequest<{ scope?: BotMemoryScope } | BotMemoryScope>(
    "POST",
    `${bot(botId)}/scopes`,
    body,
  );
  if (res && typeof res === "object" && "scope" in res && res.scope) {
    return res.scope;
  }
  return res as BotMemoryScope;
}
export function bindBotSessionScope(
  botId: string,
  terminalId: string,
  input: BindBotSessionScopeInput,
): Promise<BindBotSessionScopeResult> {
  const body: BindBotSessionScopeInput = {
    scope_key: input.scope_key ?? null,
  };
  if (input.label?.trim()) {
    body.label = input.label.trim();
  }
  return orchRequest<BindBotSessionScopeResult>(
    "PUT",
    `${bot(botId)}/sessions/${encodeURIComponent(terminalId)}/scope`,
    body,
  );
}
export const forgetMemory = (botId: string, memoryId: string) =>
  orchRequest<MemoryRow>("POST", `${bot(botId)}/memories/${encodeURIComponent(memoryId)}/forget`);
export const restoreMemory = (botId: string, memoryId: string) =>
  orchRequest<MemoryRow>("POST", `${bot(botId)}/memories/${encodeURIComponent(memoryId)}/restore`);

// Journal (newest first from the hub)
export const listJournal = (botId: string, limit = 100, signal?: AbortSignal) =>
  orchRequest<JournalRow[]>("GET", `${bot(botId)}/journal?limit=${limit}`, undefined, signal);
