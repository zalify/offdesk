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
  text: string;
  updated_at: number;
}

export interface Dossier {
  bot_id: string;
  version: number;
  text: string;
}

const bot = (id: string) => `/api/terminal-bots/${encodeURIComponent(id)}`;

export const getDossier = (botId: string, signal?: AbortSignal) =>
  orchRequest<Dossier>("GET", `${bot(botId)}/dossier`, undefined, signal);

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

// Team rules: one text per user, shared by every Bot
export const getTeamRules = (signal?: AbortSignal) =>
  orchRequest<TeamRules>("GET", "/api/team-rules", undefined, signal);
export const putTeamRules = (text: string) =>
  orchRequest<TeamRules>("PUT", "/api/team-rules", { text });

// Memory (forget is a soft delete the owner can undo)
export const listMemories = (botId: string, includeForgotten = false, signal?: AbortSignal) =>
  orchRequest<MemoryRow[]>(
    "GET",
    `${bot(botId)}/memories${includeForgotten ? "?include_forgotten=true" : ""}`,
    undefined,
    signal,
  );
export const forgetMemory = (botId: string, memoryId: string) =>
  orchRequest<MemoryRow>("POST", `${bot(botId)}/memories/${encodeURIComponent(memoryId)}/forget`);
export const restoreMemory = (botId: string, memoryId: string) =>
  orchRequest<MemoryRow>("POST", `${bot(botId)}/memories/${encodeURIComponent(memoryId)}/restore`);

// Journal (newest first from the hub)
export const listJournal = (botId: string, limit = 100, signal?: AbortSignal) =>
  orchRequest<JournalRow[]>("GET", `${bot(botId)}/journal?limit=${limit}`, undefined, signal);
