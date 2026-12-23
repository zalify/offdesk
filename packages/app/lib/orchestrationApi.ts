import { ApiError, eventsWsUrl, getBaseUrl } from "./api";
import { isSecureConnection, secureFetch } from "./secureTransport";

export type NeedsYouKind =
  | "run_request"
  | "terminal_confirmation"
  | "bot_question"
  | "orchestration_question"
  | "bot_ask"
  | "bot_item"
  | "bot_rule"
  | "bot_soul";

/** Kinds this build can render; items of any other kind (a newer hub) are dropped. */
export const KNOWN_NEEDS_YOU_KINDS: readonly NeedsYouKind[] = [
  "run_request",
  "terminal_confirmation",
  "bot_question",
  "orchestration_question",
  "bot_ask",
  "bot_item",
  "bot_rule",
  "bot_soul",
];

export interface NeedsYouOption {
  id: string;
  label: string;
  detail?: string | null;
}

export interface NeedsYouItem {
  id: string;
  kind: NeedsYouKind;
  title: string;
  prompt?: string | null;
  options?: NeedsYouOption[];
  machine_id?: string | null;
  terminal_id?: string | null;
  run_id?: string | null;
  request_id?: string | null;
  bot_session_id?: string | null;
  orchestration_id?: string | null;
  mail_id?: string | null;
  agent?: string | null;
  cwd?: string | null;
  waiting_since_ms: number;
  /** Option id the asker recommends (question cards: run_request, bot_ask). */
  recommended?: string | null;
  /** Bot-sourced and terminal-derived items; null/absent is the Default Space. */
  space_id?: string | null;
  bot_id?: string | null;
  bot_name?: string | null;
  item_id?: string | null;
  item_number?: number | null;
  item_ref?: string | null;
  ask_id?: string | null;
  /** kind "bot_rule": the proposed rule. */
  rule_id?: string | null;
  allow_free_text?: boolean | null;
  stale?: boolean;
  waited_days?: number | null;
  /** An answered ask not yet typed into the Bot: "held_no_agent" or "failed". */
  delivery_status?: string | null;
  answer_text?: string | null;
}

export type OrchestrationStatus = "active" | "completed" | "cancelled" | "failed";

export type OrchestrationPhase =
  | "aligning"
  | "review"
  | "running"
  | "done"
  | "cancelled";

export interface GoalSpec {
  outcome: string;
  acceptance_criteria: string[];
  scope: string[];
  boundaries: string[];
  non_goals: string[];
  decisions: string[];
  open_questions: string[];
}

export type OrchestrationMailKind =
  | "status"
  | "question"
  | "handoff"
  | "reply"
  | "worker_done"
  | "escalation";

export interface OrchestrationInfo {
  id: string;
  title: string;
  root_run_id?: string | null;
  space_id?: string | null;
  status: OrchestrationStatus;
  phase?: OrchestrationPhase;
  spec?: GoalSpec | null;
  created_at_ms: number;
  updated_at_ms: number;
}

export interface OrchestrationRunSummary {
  id: string;
  machine_id: string;
  terminal_id?: string | null;
  agent: string;
  cwd: string;
  status: string;
  label?: string | null;
  title?: string | null;
  role?: string | null;
  parent_run_id?: string | null;
  orchestration_id?: string | null;
}

export interface OrchestrationMailInfo {
  id: string;
  orchestration_id: string;
  thread_id: string;
  kind: OrchestrationMailKind;
  from_run_id?: string | null;
  from_label: string;
  to_run_id?: string | null;
  to_label?: string | null;
  body: string;
  resolved_at_ms?: number | null;
  created_at_ms: number;
  wake_suppressed_reason?: string | null;
}

export interface OrchestrationDetail {
  orchestration: OrchestrationInfo;
  runs: OrchestrationRunSummary[];
  mail: OrchestrationMailInfo[];
}

export interface ReplyNeedsYouPayload {
  kind: NeedsYouKind;
  run_id?: string;
  request_id?: string;
  machine_id?: string;
  terminal_id?: string;
  bot_session_id?: string;
  mail_id?: string;
  approve?: boolean;
  option_id?: string;
  text?: string;
  device_id?: string;
  /** kind "bot_ask": which ask, and skip instead of answering. */
  ask_id?: string;
  skip?: boolean;
  /** kind "bot_rule": the proposed rule; "bot_soul": the Bot. option_id is confirm|accept or reject. */
  rule_id?: string;
  bot_id?: string;
}

function currentBearerToken(): string | null {
  try {
    const ws = eventsWsUrl();
    const parsed = new URL(ws, "http://localhost");
    return parsed.searchParams.get("token");
  } catch {
    return null;
  }
}

export async function orchRequest<T>(
  method: string,
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  const token = currentBearerToken();
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const res = isSecureConnection()
    ? await secureFetch(method, path, body ? JSON.stringify(body) : undefined, signal)
    : await fetch(`${getBaseUrl()}${path}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined,
        signal,
      });

  if (!res.ok) {
    const text = await res.text();
    throw new ApiError(res.status, text);
  }
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

/** Space filter: a Space id, "default" (the Default Space only), or undefined (all). */
export async function fetchNeedsYou(
  signal?: AbortSignal,
  space?: string | "default",
): Promise<NeedsYouItem[]> {
  const query =
    space === undefined
      ? ""
      : space === "default"
        ? "?unscoped=true"
        : `?space_id=${encodeURIComponent(space)}`;
  const items = await orchRequest<NeedsYouItem[]>(
    "GET",
    `/api/needs-you${query}`,
    undefined,
    signal,
  );
  return sortNeedsYouOldestFirst(
    (items ?? []).filter((item) => KNOWN_NEEDS_YOU_KINDS.includes(item.kind)),
  );
}

export async function replyNeedsYou(
  payload: ReplyNeedsYouPayload,
): Promise<{ ok: boolean; reply?: OrchestrationMailInfo }> {
  return orchRequest("POST", "/api/needs-you/reply", payload);
}

export async function listOrchestrations(
  status?: OrchestrationStatus,
  signal?: AbortSignal,
): Promise<OrchestrationInfo[]> {
  const qs = status ? `?status=${encodeURIComponent(status)}` : "";
  return orchRequest<OrchestrationInfo[]>("GET", `/api/orchestrations${qs}`, undefined, signal);
}

export async function getOrchestration(
  id: string,
  signal?: AbortSignal,
): Promise<OrchestrationDetail> {
  return orchRequest<OrchestrationDetail>(
    "GET",
    `/api/orchestrations/${encodeURIComponent(id)}`,
    undefined,
    signal,
  );
}

export async function updateOrchestrationSpec(
  id: string,
  spec: GoalSpec,
  phase?: OrchestrationPhase,
): Promise<OrchestrationInfo> {
  return orchRequest<OrchestrationInfo>(
    "PATCH",
    `/api/orchestrations/${encodeURIComponent(id)}/spec`,
    { spec, phase },
  );
}

export async function confirmOrchestration(id: string): Promise<OrchestrationInfo> {
  return orchRequest<OrchestrationInfo>(
    "POST",
    `/api/orchestrations/${encodeURIComponent(id)}/confirm`,
  );
}

export async function postOrchestrationMail(
  id: string,
  payload: {
    kind: OrchestrationMailKind;
    body: string;
    thread_id?: string;
    from_label?: string;
    to_run_id?: string;
    to_label?: string;
  },
): Promise<OrchestrationMailInfo> {
  return orchRequest<OrchestrationMailInfo>(
    "POST",
    `/api/orchestrations/${encodeURIComponent(id)}/mail`,
    payload,
  );
}

export function canConfirmPhase(phase?: OrchestrationPhase | null): boolean {
  return phase === "aligning" || phase === "review";
}

export function orchestrationPhaseLabel(phase?: OrchestrationPhase | null): string {
  switch (phase ?? "running") {
    case "aligning":
      return "Aligning";
    case "review":
      return "Review";
    case "running":
      return "Running";
    case "done":
      return "Done";
    case "cancelled":
      return "Cancelled";
  }
}

export interface GoalSpecSection {
  key: keyof Omit<GoalSpec, "outcome">;
  label: string;
  items: string[];
}

export function goalSpecSections(spec?: GoalSpec | null): GoalSpecSection[] {
  if (!spec) return [];
  return [
    { key: "acceptance_criteria", label: "Acceptance Criteria", items: spec.acceptance_criteria ?? [] },
    { key: "scope", label: "Scope", items: spec.scope ?? [] },
    { key: "boundaries", label: "Boundaries", items: spec.boundaries ?? [] },
    { key: "non_goals", label: "Non-Goals", items: spec.non_goals ?? [] },
    { key: "decisions", label: "Decisions", items: spec.decisions ?? [] },
    { key: "open_questions", label: "Open Questions", items: spec.open_questions ?? [] },
  ];
}

export function sortNeedsYouOldestFirst(items: NeedsYouItem[]): NeedsYouItem[] {
  return [...items].sort((a, b) => a.waiting_since_ms - b.waiting_since_ms);
}

export function needsYouKindLabel(kind: NeedsYouKind): string {
  switch (kind) {
    case "run_request":
      return "run";
    case "terminal_confirmation":
      return "confirm";
    case "bot_question":
      return "bot";
    case "orchestration_question":
      return "orch";
    case "bot_ask":
      return "ask";
    case "bot_item":
      return "item";
    case "bot_rule":
      return "rule";
    case "bot_soul":
      return "soul";
  }
}

export function formatWaitingDuration(waitingSinceMs: number, nowMs = Date.now()): string {
  const deltaSec = Math.max(0, Math.floor((nowMs - waitingSinceMs) / 1000));
  if (deltaSec < 60) return `${deltaSec}s`;
  const mins = Math.floor(deltaSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  return `${hours}h`;
}

export function buildReplyPayload(
  item: NeedsYouItem,
  opts: {
    text?: string;
    optionId?: string;
    approve?: boolean;
    deviceId?: string | null;
    /** kind "bot_ask": skip the question instead of answering it. */
    skip?: boolean;
  },
): ReplyNeedsYouPayload {
  const payload: ReplyNeedsYouPayload = {
    kind: item.kind,
  };
  if (item.run_id) payload.run_id = item.run_id;
  if (item.request_id) payload.request_id = item.request_id;
  if (item.machine_id) payload.machine_id = item.machine_id;
  if (item.terminal_id) payload.terminal_id = item.terminal_id;
  if (item.bot_session_id) payload.bot_session_id = item.bot_session_id;
  if (item.mail_id) payload.mail_id = item.mail_id;
  if (item.ask_id) payload.ask_id = item.ask_id;
  if (item.kind === "bot_rule" || item.kind === "bot_soul") {
    if (item.rule_id) payload.rule_id = item.rule_id;
    if (item.bot_id) payload.bot_id = item.bot_id;
  }
  if (opts.approve !== undefined) payload.approve = opts.approve;
  if (opts.optionId) payload.option_id = opts.optionId;
  if (opts.text !== undefined) payload.text = opts.text;
  if (opts.deviceId) payload.device_id = opts.deviceId;
  if (opts.skip) payload.skip = true;
  return payload;
}
