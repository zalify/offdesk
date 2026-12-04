// Client for terminal Bots and the work-item ledger (hub routes in terminal_bots.rs).

import { orchRequest } from "./orchestrationApi";
import { spaceScopeQuery, type SpaceScope } from "./botsModel";

export type WorkItemStatus =
  | "planned"
  | "working"
  | "waiting"
  | "needs_you"
  | "review"
  | "done"
  | "canceled";

export interface TerminalBot {
  id: string;
  /** null = the Default Space. */
  space_id: string | null;
  terminal_id: string;
  machine_id: string;
  name: string;
  handle: string;
  role: string;
  engine?: string | null;
  created_at: number;
  updated_at: number;
  archived_at?: number | null;
}

export interface WorkItem {
  id: string;
  /** Per-user number shown as #n. */
  number: number;
  space_id: string | null;
  bot_id: string;
  title: string;
  body: string;
  done_means: string;
  status: WorkItemStatus;
  waiting_on: string;
  close_note: string;
  canceled_by_owner: boolean;
  created_at: number;
  updated_at: number;
  closed_at?: number | null;
  stale: boolean;
  waited_days: number;
}

export interface WorkItemEvent {
  id: string;
  item_id: string;
  seq: number;
  kind: string;
  actor_kind: "bot" | "owner" | "system";
  actor_ref?: string | null;
  payload: Record<string, unknown> | null;
  at: number;
}

export interface WorkItemDetail extends WorkItem {
  events: WorkItemEvent[];
}

export interface AdoptBotInput {
  terminal_id: string;
  name: string;
  role?: string;
  /** Omit for the Default Space. */
  space_id?: string | null;
}

export interface PatchBotInput {
  name?: string;
  role?: string;
  /** null moves the Bot to the Default Space; omit to keep it. */
  space_id?: string | null;
}

export function listTerminalBots(
  scope: SpaceScope = { kind: "all" },
  signal?: AbortSignal,
): Promise<TerminalBot[]> {
  return orchRequest<TerminalBot[]>(
    "GET",
    `/api/terminal-bots${spaceScopeQuery(scope)}`,
    undefined,
    signal,
  );
}

export function adoptTerminalBot(input: AdoptBotInput): Promise<TerminalBot> {
  const body: AdoptBotInput = { ...input };
  if (!body.space_id) delete body.space_id;
  if (!body.role?.trim()) delete body.role;
  return orchRequest<TerminalBot>("POST", "/api/terminal-bots", body);
}

export function patchTerminalBot(id: string, patch: PatchBotInput): Promise<TerminalBot> {
  return orchRequest<TerminalBot>("PATCH", `/api/terminal-bots/${encodeURIComponent(id)}`, patch);
}

export function archiveTerminalBot(id: string): Promise<TerminalBot> {
  return orchRequest<TerminalBot>("DELETE", `/api/terminal-bots/${encodeURIComponent(id)}`);
}

export async function getBotByTerminal(
  terminalId: string,
  signal?: AbortSignal,
): Promise<TerminalBot | null> {
  const res = await orchRequest<{ bot: TerminalBot | null }>(
    "GET",
    `/api/terminal-bots/by-terminal/${encodeURIComponent(terminalId)}`,
    undefined,
    signal,
  );
  return res?.bot ?? null;
}

export function listWorkItems(
  opts: { scope?: SpaceScope; botId?: string | null; includeClosed?: boolean } = {},
  signal?: AbortSignal,
): Promise<WorkItem[]> {
  const query = spaceScopeQuery(opts.scope ?? { kind: "all" }, {
    bot_id: opts.botId ?? undefined,
    include_closed: opts.includeClosed === false ? undefined : "true",
  });
  return orchRequest<WorkItem[]>("GET", `/api/work-items${query}`, undefined, signal);
}

export function getWorkItem(id: string, signal?: AbortSignal): Promise<WorkItemDetail> {
  return orchRequest<WorkItemDetail>(
    "GET",
    `/api/work-items/${encodeURIComponent(id)}`,
    undefined,
    signal,
  );
}

export function patchWorkItem(
  id: string,
  patch: { status?: WorkItemStatus; waiting_on?: string; note?: string },
): Promise<WorkItem> {
  return orchRequest<WorkItem>("PATCH", `/api/work-items/${encodeURIComponent(id)}`, patch);
}

export function commentWorkItem(id: string, text: string): Promise<WorkItemEvent> {
  return orchRequest<WorkItemEvent>(
    "POST",
    `/api/work-items/${encodeURIComponent(id)}/comments`,
    { text },
  );
}
