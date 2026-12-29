// Typed REST client & defensive normalizers for @botfather (Bot 调试工坊 v1)
// Hub routes live in crates/hub/src/routes/botfather.rs.

import { ApiError, eventsWsUrl, getAuthToken, getBaseUrl } from "./api";
import { isSecureConnection, secureFetch } from "./secureTransport";

export type BotFatherMode = "debug" | "tidy" | "create" | "ruminate";

export type FailureOrigin =
  | "infrastructure"
  | "engine"
  | "bot_mistake"
  | "user_config"
  | "unknown";

export type FailureScope = "system" | "space" | "bot" | "routine" | "session";

export type FailureRecoverability = "hard" | "recoverable" | "degrade";

export type RoutineIncidentStatus = "open" | "resolved" | (string & {});

export type ActionApprovalStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "expired"
  | "executed"
  | (string & {});

export interface RoutineIncidentSummary {
  id: string;
  space_id: string | null;
  bot_id: string;
  bot_name: string;
  bot_handle: string | null;
  routine_id: string;
  routine_name: string;
  status: RoutineIncidentStatus;
  consecutive_failures: number;
  failure_origin: FailureOrigin;
  failure_scope: FailureScope;
  failure_recoverability: FailureRecoverability;
  failure_code: string;
  latest_run_id: string | null;
  latest_error: string | null;
  first_failed_at: number;
  last_failed_at: number;
  notified_at: number | null;
  resolved_at: number | null;
}

export interface ActionApprovalView {
  id: string;
  space_id: string | null;
  bot_id: string;
  bot_name: string;
  bot_handle: string | null;
  action_kind: string;
  target_summary: string;
  payload_hash: string;
  expected_revision: number | null;
  status: ActionApprovalStatus;
  reason: string | null;
  created_at: number;
  expires_at: number;
  decided_at: number | null;
  decided_by: string | null;
  executed_at: number | null;
}

export interface BotFatherTranscriptSummary {
  session_id: string;
  title: string;
  message_count: number;
  updated_at: number;
  preview: string;
}

export interface BotFatherListTranscriptsResponse {
  transcripts: BotFatherTranscriptSummary[];
}

export interface ActionApprovalListResponse {
  approvals: ActionApprovalView[];
}

export interface SpaceMiseActiveBot {
  bot_id: string;
  name: string;
  handle: string | null;
  sleep_state: string;
  dossier_version: number;
  needs_tidy: boolean;
  open_incidents_count: number;
}

export interface SpaceMiseTopTaskItem {
  id: string;
  title: string;
  status: string;
  assignee_bot_id: string | null;
}

export interface SpaceMiseOpenTasksSummary {
  open_count: number;
  waiting_count: number;
  working_count: number;
  top_items: SpaceMiseTopTaskItem[];
}

export interface SpaceMiseRecentRoutineRun {
  run_id: string;
  routine_id: string;
  routine_name: string;
  bot_id: string;
  bot_name: string;
  kind: string;
  status: string;
  started_at: number;
  finished_at: number | null;
  failure_origin: FailureOrigin | null;
  failure_scope: FailureScope | null;
  failure_recoverability: FailureRecoverability | null;
  failure_code: string | null;
  result_preview: string;
}

export interface SpaceMiseSnapshot {
  space_id: string | null;
  space_name: string;
  generated_at: number;
  stale_after_ms: number;
  active_bots: SpaceMiseActiveBot[];
  open_tasks_summary: SpaceMiseOpenTasksSummary;
  recent_routine_runs: SpaceMiseRecentRoutineRun[];
  active_incidents: RoutineIncidentSummary[];
  pending_approvals: ActionApprovalView[];
  hygiene_alerts: BotHygieneSummary[];
  warnings: string[];
}

export type BotFatherSessionStatus =
  | "draft"
  | "frozen"
  | "evaluated"
  | "applied"
  | "rolled_back"
  | (string & {});

export type BotFatherRuleOpKind = "keep" | "add" | "edit" | "remove" | "merge";

export type BotFatherEvalCaseStatus =
  | "pass"
  | "fail"
  | "inconclusive"
  | "skipped"
  | (string & {});

export interface BotHygieneRulePair {
  rule_a_id: string;
  rule_b_id: string;
  rule_a_text: string;
  rule_b_text: string;
  reason: string;
}

export interface BotHygieneSummary {
  bot_id: string;
  bot_name: string;
  bot_handle: string | null;
  space_id: string | null;
  dossier_version: number;
  soul_chars: number;
  active_rules_count: number;
  patches_since_last_tidy: number;
  duplicate_pairs: BotHygieneRulePair[];
  conflict_pairs: BotHygieneRulePair[];
  needs_tidy: boolean;
  reasons: string[];
}

export interface BotFatherSessionSummary {
  id: string;
  target_bot_id: string | null;
  target_bot_name: string | null;
  target_bot_handle: string | null;
  mode: BotFatherMode;
  title: string;
  status: BotFatherSessionStatus;
  updated_at: number;
}

export interface BotFatherOverviewResponse {
  bot_hygiene: BotHygieneSummary[];
  recent_sessions: BotFatherSessionSummary[];
  needs_tidy_count: number;
  active_incidents: RoutineIncidentSummary[];
  pending_approvals: ActionApprovalView[];
  open_incidents_count: number;
  pending_approvals_count: number;
}

export interface BotFatherBaseRule {
  id: string;
  text: string;
  protected: boolean;
}

export interface BotFatherCandidateRuleOp {
  op: BotFatherRuleOpKind;
  rule_id: string | null;
  merged_from_ids: string[];
  before_text: string | null;
  after_text: string | null;
  reason: string | null;
  protected: boolean;
}

export interface BotFatherTestCase {
  id: string;
  title: string;
  prompt: string;
  expected_criteria: string;
  category: string;
  enabled: boolean;
  requires_live_tool: boolean;
  mock_fixture: string | null;
}

export interface BotFatherEvalCaseResult {
  case_id: string;
  title: string;
  baseline_status: BotFatherEvalCaseStatus;
  candidate_status: BotFatherEvalCaseStatus;
  baseline_output: string;
  candidate_output: string;
  notes: string | null;
}

export interface BotFatherEvalReport {
  suite_hash: string;
  baseline_passed: number;
  candidate_passed: number;
  total_evaluated: number;
  fixed_count: number;
  regression_count: number;
  inconclusive_count: number;
  soul_chars_before: number;
  soul_chars_after: number;
  rules_count_before: number;
  rules_count_after: number;
  cases: BotFatherEvalCaseResult[];
}

export interface BotFatherMessage {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  created_at: number;
}

export interface BotFatherPatchRecord {
  id: string;
  session_id: string;
  target_bot_id: string;
  mode: BotFatherMode;
  diff_hash: string;
  applied_at: number;
  rolled_back_at: number | null;
  summary: string | null;
}

export interface BotFatherSessionDetail {
  id: string;
  target_bot_id: string | null;
  target_bot_name: string | null;
  target_bot_handle: string | null;
  mode: BotFatherMode;
  title: string;
  status: BotFatherSessionStatus;
  base_dossier_version: number;
  current_dossier_version: number;
  revision_stale: boolean;
  base_soul: string;
  base_rules: BotFatherBaseRule[];
  candidate_soul: string;
  candidate_rules: BotFatherCandidateRuleOp[];
  draft_name: string | null;
  draft_handle: string | null;
  draft_role: string | null;
  diff_hash: string;
  frozen_suite: BotFatherTestCase[];
  frozen_suite_hash: string | null;
  frozen_at: number | null;
  eval_report: BotFatherEvalReport | null;
  messages: BotFatherMessage[];
  security_warnings: string[];
  diagnosis_findings: string[];
  applied_patch_id: string | null;
  patches: BotFatherPatchRecord[];
  created_at: number;
  updated_at: number;
}

export interface CreateBotFatherSessionInput {
  mode: BotFatherMode;
  target_bot_id?: string | null;
  prompt?: string;
  handoff_context?: string[];
  source_session_ids?: string[];
}

export interface ApplyBotFatherPatchInput {
  expected_dossier_version: number;
  expected_diff_hash: string;
  protected_rule_ids?: string[];
}

export interface ApplyBotFatherPatchResponse {
  session: BotFatherSessionDetail;
  patch: BotFatherPatchRecord;
  new_dossier_version: number;
}

export interface RollbackBotFatherPatchResponse {
  patch: BotFatherPatchRecord;
  new_dossier_version: number;
}

export interface BotFatherListSessionsResponse {
  sessions: BotFatherSessionSummary[];
}

// ---------------------------------------------------------------------------
// Transport helper (matches onepasswordApi.ts / orchestrationApi.ts)
// ---------------------------------------------------------------------------

function currentAuthToken(): string | null {
  const direct = getAuthToken();
  if (direct && direct.trim()) return direct.trim();
  try {
    const ws = eventsWsUrl();
    const qIdx = ws.indexOf("?");
    if (qIdx === -1) return null;
    const token = new URLSearchParams(ws.slice(qIdx + 1)).get("token");
    return token && token.trim() ? token.trim() : null;
  } catch {
    return null;
  }
}

async function botfatherRequest<T>(
  method: "GET" | "POST" | "PUT" | "DELETE",
  path: string,
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const headers: Record<string, string> = {};
  const token = currentAuthToken();
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  const serialized = body !== undefined ? JSON.stringify(body) : undefined;
  if (serialized !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = isSecureConnection()
    ? await secureFetch(method, path, serialized, signal)
    : await fetch(`${getBaseUrl()}${path}`, {
        method,
        headers,
        body: serialized,
        signal,
      });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let message = text || `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text) as { error?: unknown; code?: unknown };
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        message =
          typeof parsed.code === "string" && parsed.code.trim()
            ? `${parsed.code}: ${parsed.error}`
            : parsed.error;
      }
    } catch {
      // Keep raw error text
    }
    throw new ApiError(res.status, message);
  }

  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export function isBotFatherNotSupportedError(err: unknown): boolean {
  return err instanceof ApiError && (err.status === 404 || err.status === 405);
}

export function isBotFatherRevisionConflictError(err: unknown): boolean {
  return err instanceof ApiError && err.status === 409;
}

export function isBotFatherOwnerOnlyError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    err.status === 403 &&
    err.message.toLowerCase().includes("a_bot_cannot_invoke_botfather")
  );
}

// ---------------------------------------------------------------------------
// Defensive normalizers (resilient to empty `{}` or partial mocks)
// ---------------------------------------------------------------------------

function asRecord(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function asString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function asNullableString(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

function asNumber(v: unknown, fallback = 0): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

function asNullableNumber(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function asBool(v: unknown, fallback = false): boolean {
  return typeof v === "boolean" ? v : fallback;
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function normalizeMode(v: unknown): BotFatherMode {
  if (v === "debug" || v === "tidy" || v === "create" || v === "ruminate") {
    return v;
  }
  return "debug";
}

function normalizeFailureOrigin(v: unknown): FailureOrigin {
  if (
    v === "infrastructure" ||
    v === "engine" ||
    v === "bot_mistake" ||
    v === "user_config" ||
    v === "unknown"
  ) {
    return v;
  }
  return "unknown";
}

function normalizeFailureScope(v: unknown): FailureScope {
  if (
    v === "system" ||
    v === "space" ||
    v === "bot" ||
    v === "routine" ||
    v === "session"
  ) {
    return v;
  }
  return "routine";
}

function normalizeFailureRecoverability(v: unknown): FailureRecoverability {
  if (v === "hard" || v === "recoverable" || v === "degrade") {
    return v;
  }
  return "hard";
}

export function normalizeRoutineIncidentSummary(
  raw: unknown,
): RoutineIncidentSummary {
  const obj = asRecord(raw);
  return {
    id: asString(obj.id),
    space_id: asNullableString(obj.space_id),
    bot_id: asString(obj.bot_id),
    bot_name: asString(obj.bot_name),
    bot_handle: asNullableString(obj.bot_handle),
    routine_id: asString(obj.routine_id),
    routine_name: asString(obj.routine_name),
    status: asString(obj.status, "open"),
    consecutive_failures: asNumber(obj.consecutive_failures, 0),
    failure_origin: normalizeFailureOrigin(obj.failure_origin),
    failure_scope: normalizeFailureScope(obj.failure_scope),
    failure_recoverability: normalizeFailureRecoverability(
      obj.failure_recoverability,
    ),
    failure_code: asString(obj.failure_code),
    latest_run_id: asNullableString(obj.latest_run_id),
    latest_error: asNullableString(obj.latest_error),
    first_failed_at: asNumber(obj.first_failed_at, 0),
    last_failed_at: asNumber(obj.last_failed_at, 0),
    notified_at: asNullableNumber(obj.notified_at),
    resolved_at: asNullableNumber(obj.resolved_at),
  };
}

export function normalizeActionApprovalView(raw: unknown): ActionApprovalView {
  const obj = asRecord(raw);
  return {
    id: asString(obj.id),
    space_id: asNullableString(obj.space_id),
    bot_id: asString(obj.bot_id),
    bot_name: asString(obj.bot_name),
    bot_handle: asNullableString(obj.bot_handle),
    action_kind: asString(obj.action_kind),
    target_summary: asString(obj.target_summary),
    payload_hash: asString(obj.payload_hash),
    expected_revision: asNullableNumber(obj.expected_revision),
    status: asString(obj.status, "pending"),
    reason: asNullableString(obj.reason),
    created_at: asNumber(obj.created_at, 0),
    expires_at: asNumber(obj.expires_at, 0),
    decided_at: asNullableNumber(obj.decided_at),
    decided_by: asNullableString(obj.decided_by),
    executed_at: asNullableNumber(obj.executed_at),
  };
}

export function normalizeBotFatherTranscriptSummary(
  raw: unknown,
): BotFatherTranscriptSummary {
  const obj = asRecord(raw);
  return {
    session_id: asString(obj.session_id ?? obj.id),
    title: asString(obj.title),
    message_count: asNumber(obj.message_count, 0),
    updated_at: asNumber(obj.updated_at, 0),
    preview: asString(obj.preview),
  };
}

export function normalizeSpaceMiseSnapshot(raw: unknown): SpaceMiseSnapshot {
  const obj = asRecord(raw);
  const active_bots = Array.isArray(obj.active_bots)
    ? obj.active_bots
        .map((item): SpaceMiseActiveBot | null => {
          const b = asRecord(item);
          const bot_id = asString(b.bot_id);
          const name = asString(b.name);
          if (!bot_id && !name) return null;
          return {
            bot_id,
            name,
            handle: asNullableString(b.handle),
            sleep_state: asString(b.sleep_state, "awake"),
            dossier_version: asNumber(b.dossier_version, 0),
            needs_tidy: asBool(b.needs_tidy, false),
            open_incidents_count: asNumber(b.open_incidents_count, 0),
          };
        })
        .filter((x): x is SpaceMiseActiveBot => x !== null)
    : [];

  const rawTasks = asRecord(obj.open_tasks_summary);
  const top_items = Array.isArray(rawTasks.top_items)
    ? rawTasks.top_items
        .map((item): SpaceMiseTopTaskItem | null => {
          const t = asRecord(item);
          const id = asString(t.id);
          const title = asString(t.title);
          if (!id && !title) return null;
          return {
            id,
            title,
            status: asString(t.status, "open"),
            assignee_bot_id: asNullableString(t.assignee_bot_id),
          };
        })
        .filter((x): x is SpaceMiseTopTaskItem => x !== null)
    : [];

  const open_tasks_summary: SpaceMiseOpenTasksSummary = {
    open_count: asNumber(rawTasks.open_count, 0),
    waiting_count: asNumber(rawTasks.waiting_count, 0),
    working_count: asNumber(rawTasks.working_count, 0),
    top_items,
  };

  const recent_routine_runs = Array.isArray(obj.recent_routine_runs)
    ? obj.recent_routine_runs
        .map((item): SpaceMiseRecentRoutineRun | null => {
          const r = asRecord(item);
          const run_id = asString(r.run_id ?? r.id);
          const routine_id = asString(r.routine_id);
          if (!run_id && !routine_id) return null;
          return {
            run_id,
            routine_id,
            routine_name: asString(r.routine_name),
            bot_id: asString(r.bot_id),
            bot_name: asString(r.bot_name),
            kind: asString(r.kind),
            status: asString(r.status),
            started_at: asNumber(r.started_at, 0),
            finished_at: asNullableNumber(r.finished_at),
            failure_origin:
              r.failure_origin != null
                ? normalizeFailureOrigin(r.failure_origin)
                : null,
            failure_scope:
              r.failure_scope != null
                ? normalizeFailureScope(r.failure_scope)
                : null,
            failure_recoverability:
              r.failure_recoverability != null
                ? normalizeFailureRecoverability(r.failure_recoverability)
                : null,
            failure_code: asNullableString(r.failure_code),
            result_preview: asString(r.result_preview),
          };
        })
        .filter((x): x is SpaceMiseRecentRoutineRun => x !== null)
    : [];

  const active_incidents = Array.isArray(obj.active_incidents)
    ? obj.active_incidents
        .map(normalizeRoutineIncidentSummary)
        .filter((item) => item.id.length > 0 || item.routine_id.length > 0)
    : [];

  const pending_approvals = Array.isArray(obj.pending_approvals)
    ? obj.pending_approvals
        .map(normalizeActionApprovalView)
        .filter((item) => item.id.length > 0)
    : [];

  const hygiene_alerts = Array.isArray(obj.hygiene_alerts)
    ? obj.hygiene_alerts
        .map(normalizeBotHygieneSummary)
        .filter((item) => item.bot_id.length > 0 || item.bot_name.length > 0)
    : [];

  return {
    space_id: asNullableString(obj.space_id),
    space_name: asString(obj.space_name),
    generated_at: asNumber(obj.generated_at, 0),
    stale_after_ms: asNumber(obj.stale_after_ms, 60_000),
    active_bots,
    open_tasks_summary,
    recent_routine_runs,
    active_incidents,
    pending_approvals,
    hygiene_alerts,
    warnings: asStringArray(obj.warnings),
  };
}

function normalizeRuleOpKind(v: unknown): BotFatherRuleOpKind {
  if (
    v === "keep" ||
    v === "add" ||
    v === "edit" ||
    v === "remove" ||
    v === "merge"
  ) {
    return v;
  }
  return "keep";
}

function normalizeRulePair(raw: unknown): BotHygieneRulePair | null {
  if (Array.isArray(raw) && raw.length >= 2) {
    const a = asString(raw[0]);
    const b = asString(raw[1]);
    if (!a && !b) return null;
    return {
      rule_a_id: a,
      rule_b_id: b,
      rule_a_text: a,
      rule_b_text: b,
      reason: asString(raw[2]),
    };
  }
  const obj = asRecord(raw);
  const rule_a_id = asString(obj.rule_a_id ?? obj.a_id ?? obj.first_id);
  const rule_b_id = asString(obj.rule_b_id ?? obj.b_id ?? obj.second_id);
  const rule_a_text = asString(obj.rule_a_text ?? obj.a_text ?? obj.first_text);
  const rule_b_text = asString(obj.rule_b_text ?? obj.b_text ?? obj.second_text);
  if (!rule_a_id && !rule_b_id && !rule_a_text && !rule_b_text) return null;
  return {
    rule_a_id,
    rule_b_id,
    rule_a_text,
    rule_b_text,
    reason: asString(obj.reason),
  };
}

export function normalizeBotHygieneSummary(raw: unknown): BotHygieneSummary {
  const obj = asRecord(raw);
  const duplicate_pairs = Array.isArray(obj.duplicate_pairs)
    ? obj.duplicate_pairs
        .map(normalizeRulePair)
        .filter((x): x is BotHygieneRulePair => x !== null)
    : [];
  const conflict_pairs = Array.isArray(obj.conflict_pairs)
    ? obj.conflict_pairs
        .map(normalizeRulePair)
        .filter((x): x is BotHygieneRulePair => x !== null)
    : [];

  return {
    bot_id: asString(obj.bot_id),
    bot_name: asString(obj.bot_name),
    bot_handle: asNullableString(obj.bot_handle),
    space_id: asNullableString(obj.space_id),
    dossier_version: asNumber(obj.dossier_version, 0),
    soul_chars: asNumber(obj.soul_chars, 0),
    active_rules_count: asNumber(obj.active_rules_count, 0),
    patches_since_last_tidy: asNumber(obj.patches_since_last_tidy, 0),
    duplicate_pairs,
    conflict_pairs,
    needs_tidy: asBool(obj.needs_tidy, false),
    reasons: asStringArray(obj.reasons),
  };
}

export function normalizeBotFatherSessionSummary(
  raw: unknown,
): BotFatherSessionSummary {
  const obj = asRecord(raw);
  return {
    id: asString(obj.id),
    target_bot_id: asNullableString(obj.target_bot_id),
    target_bot_name: asNullableString(obj.target_bot_name),
    target_bot_handle: asNullableString(obj.target_bot_handle),
    mode: normalizeMode(obj.mode),
    title: asString(obj.title),
    status: asString(obj.status, "draft"),
    updated_at: asNumber(obj.updated_at, 0),
  };
}

export function normalizeBotFatherOverview(
  raw: unknown,
): BotFatherOverviewResponse {
  const obj = asRecord(raw);
  const bot_hygiene = Array.isArray(obj.bot_hygiene)
    ? obj.bot_hygiene
        .map(normalizeBotHygieneSummary)
        .filter((item) => item.bot_id.length > 0 || item.bot_name.length > 0)
    : [];
  const recent_sessions = Array.isArray(obj.recent_sessions)
    ? obj.recent_sessions
        .map(normalizeBotFatherSessionSummary)
        .filter((item) => item.id.length > 0)
    : [];
  const computedNeedsTidy = bot_hygiene.filter((b) => b.needs_tidy).length;
  const needs_tidy_count =
    typeof obj.needs_tidy_count === "number" &&
    Number.isFinite(obj.needs_tidy_count)
      ? obj.needs_tidy_count
      : computedNeedsTidy;

  const active_incidents = Array.isArray(obj.active_incidents)
    ? obj.active_incidents
        .map(normalizeRoutineIncidentSummary)
        .filter((item) => item.id.length > 0 || item.routine_id.length > 0)
    : [];
  const pending_approvals = Array.isArray(obj.pending_approvals)
    ? obj.pending_approvals
        .map(normalizeActionApprovalView)
        .filter((item) => item.id.length > 0)
    : [];

  const computedOpenIncidents = active_incidents.filter(
    (inc) => inc.status === "open",
  ).length;
  const open_incidents_count =
    typeof obj.open_incidents_count === "number" &&
    Number.isFinite(obj.open_incidents_count)
      ? obj.open_incidents_count
      : computedOpenIncidents;

  const computedPendingApprovals = pending_approvals.filter(
    (ap) => ap.status === "pending",
  ).length;
  const pending_approvals_count =
    typeof obj.pending_approvals_count === "number" &&
    Number.isFinite(obj.pending_approvals_count)
      ? obj.pending_approvals_count
      : computedPendingApprovals;

  return {
    bot_hygiene,
    recent_sessions,
    needs_tidy_count,
    active_incidents,
    pending_approvals,
    open_incidents_count,
    pending_approvals_count,
  };
}

function normalizeBaseRule(raw: unknown, idx: number): BotFatherBaseRule | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    return {
      id: `rule-${idx + 1}`,
      text: trimmed,
      protected:
        trimmed.startsWith("🔒") ||
        trimmed.startsWith("[锁定]") ||
        trimmed.startsWith("[LOCKED]"),
    };
  }
  const obj = asRecord(raw);
  const text = asString(obj.text);
  const id = asString(obj.id, `rule-${idx + 1}`);
  if (!text && !obj.id) return null;
  return {
    id,
    text,
    protected: asBool(
      obj.protected ?? obj.is_protected,
      text.startsWith("🔒") ||
        text.startsWith("[锁定]") ||
        text.startsWith("[LOCKED]"),
    ),
  };
}

function normalizeCandidateRuleOp(raw: unknown): BotFatherCandidateRuleOp | null {
  const obj = asRecord(raw);
  if (Object.keys(obj).length === 0) return null;
  const before_text = asNullableString(obj.before_text ?? obj.old_text);
  const after_text = asNullableString(obj.after_text ?? obj.new_text ?? obj.text);
  const textSample = after_text ?? before_text ?? "";
  return {
    op: normalizeRuleOpKind(obj.op ?? obj.action),
    rule_id: asNullableString(obj.rule_id ?? obj.target_rule_id ?? obj.id),
    merged_from_ids: asStringArray(obj.merged_from_ids ?? obj.source_rule_ids),
    before_text,
    after_text,
    reason: asNullableString(obj.reason),
    protected: asBool(
      obj.protected ?? obj.is_protected,
      textSample.startsWith("🔒") ||
        textSample.startsWith("[锁定]") ||
        textSample.startsWith("[LOCKED]"),
    ),
  };
}

function normalizeTestCase(raw: unknown, idx: number): BotFatherTestCase | null {
  const obj = asRecord(raw);
  if (Object.keys(obj).length === 0) return null;
  const prompt = asString(obj.prompt ?? obj.input);
  const title = asString(obj.title ?? obj.name, prompt.slice(0, 32) || `Case ${idx + 1}`);
  return {
    id: asString(obj.id, `case-${idx + 1}`),
    title,
    prompt,
    expected_criteria: asString(obj.expected_criteria ?? obj.expected ?? obj.criteria),
    category: asString(obj.category, "repro"),
    enabled: asBool(obj.enabled, true),
    requires_live_tool: asBool(obj.requires_live_tool, false),
    mock_fixture: asNullableString(obj.mock_fixture),
  };
}

function normalizeEvalCaseResult(
  raw: unknown,
  idx: number,
): BotFatherEvalCaseResult | null {
  const obj = asRecord(raw);
  if (Object.keys(obj).length === 0) return null;
  return {
    case_id: asString(obj.case_id ?? obj.id, `case-${idx + 1}`),
    title: asString(obj.title, `Case ${idx + 1}`),
    baseline_status: asString(obj.baseline_status ?? obj.before_status, "fail"),
    candidate_status: asString(obj.candidate_status ?? obj.after_status, "pass"),
    baseline_output: asString(obj.baseline_output ?? obj.before_output),
    candidate_output: asString(obj.candidate_output ?? obj.after_output),
    notes: asNullableString(obj.notes ?? obj.reason),
  };
}

export function normalizeBotFatherEvalReport(
  raw: unknown,
): BotFatherEvalReport | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (Object.keys(obj).length === 0) return null;
  const rawCases = Array.isArray(obj.cases)
    ? obj.cases
    : Array.isArray(obj.results)
      ? obj.results
      : [];
  const cases = rawCases
    .map((item, idx) => normalizeEvalCaseResult(item, idx))
    .filter((x): x is BotFatherEvalCaseResult => x !== null);

  return {
    suite_hash: asString(obj.suite_hash),
    baseline_passed: asNumber(obj.baseline_passed, 0),
    candidate_passed: asNumber(obj.candidate_passed, 0),
    total_evaluated: asNumber(obj.total_evaluated, cases.length),
    fixed_count: asNumber(obj.fixed_count, 0),
    regression_count: asNumber(obj.regression_count, 0),
    inconclusive_count: asNumber(obj.inconclusive_count, 0),
    soul_chars_before: asNumber(obj.soul_chars_before, 0),
    soul_chars_after: asNumber(obj.soul_chars_after, 0),
    rules_count_before: asNumber(obj.rules_count_before, 0),
    rules_count_after: asNumber(obj.rules_count_after, 0),
    cases,
  };
}

function normalizeMessage(raw: unknown, idx: number): BotFatherMessage | null {
  const obj = asRecord(raw);
  const text = asString(obj.text ?? obj.content);
  if (!text && !obj.id) return null;
  const roleRaw = obj.role;
  const role: BotFatherMessage["role"] =
    roleRaw === "user" || roleRaw === "assistant" || roleRaw === "system"
      ? roleRaw
      : "assistant";
  return {
    id: asString(obj.id, `msg-${idx + 1}`),
    role,
    text,
    created_at: asNumber(obj.created_at, 0),
  };
}

export function normalizeBotFatherPatchRecord(
  raw: unknown,
): BotFatherPatchRecord {
  const obj = asRecord(raw);
  return {
    id: asString(obj.id),
    session_id: asString(obj.session_id),
    target_bot_id: asString(obj.target_bot_id),
    mode: normalizeMode(obj.mode),
    diff_hash: asString(obj.diff_hash),
    applied_at: asNumber(obj.applied_at ?? obj.created_at, 0),
    rolled_back_at: asNullableNumber(obj.rolled_back_at),
    summary: asNullableString(obj.summary),
  };
}

export function normalizeBotFatherSession(
  raw: unknown,
): BotFatherSessionDetail {
  const obj = asRecord(raw);
  const base_rules = Array.isArray(obj.base_rules)
    ? obj.base_rules
        .map((item, idx) => normalizeBaseRule(item, idx))
        .filter((x): x is BotFatherBaseRule => x !== null)
    : [];
  const candidate_rules = Array.isArray(obj.candidate_rules)
    ? obj.candidate_rules
        .map(normalizeCandidateRuleOp)
        .filter((x): x is BotFatherCandidateRuleOp => x !== null)
    : [];
  const frozen_suite = Array.isArray(obj.frozen_suite)
    ? obj.frozen_suite
        .map((item, idx) => normalizeTestCase(item, idx))
        .filter((x): x is BotFatherTestCase => x !== null)
    : [];
  const messages = Array.isArray(obj.messages)
    ? obj.messages
        .map((item, idx) => normalizeMessage(item, idx))
        .filter((x): x is BotFatherMessage => x !== null)
    : [];
  const patches = Array.isArray(obj.patches)
    ? obj.patches
        .map(normalizeBotFatherPatchRecord)
        .filter((p) => p.id.length > 0)
    : [];

  const base_dossier_version = asNumber(obj.base_dossier_version, 0);
  const current_dossier_version = asNumber(
    obj.current_dossier_version,
    base_dossier_version,
  );
  const revision_stale = asBool(
    obj.revision_stale,
    current_dossier_version !== base_dossier_version,
  );

  return {
    id: asString(obj.id),
    target_bot_id: asNullableString(obj.target_bot_id),
    target_bot_name: asNullableString(obj.target_bot_name),
    target_bot_handle: asNullableString(obj.target_bot_handle),
    mode: normalizeMode(obj.mode),
    title: asString(obj.title),
    status: asString(obj.status, "draft"),
    base_dossier_version,
    current_dossier_version,
    revision_stale,
    base_soul: asString(obj.base_soul),
    base_rules,
    candidate_soul: asString(obj.candidate_soul),
    candidate_rules,
    draft_name: asNullableString(obj.draft_name),
    draft_handle: asNullableString(obj.draft_handle),
    draft_role: asNullableString(obj.draft_role),
    diff_hash: asString(obj.diff_hash),
    frozen_suite,
    frozen_suite_hash: asNullableString(obj.frozen_suite_hash),
    frozen_at: asNullableNumber(obj.frozen_at),
    eval_report: normalizeBotFatherEvalReport(obj.eval_report),
    messages,
    security_warnings: asStringArray(obj.security_warnings),
    diagnosis_findings: asStringArray(obj.diagnosis_findings),
    applied_patch_id: asNullableString(obj.applied_patch_id),
    patches,
    created_at: asNumber(obj.created_at, 0),
    updated_at: asNumber(obj.updated_at, 0),
  };
}

// ---------------------------------------------------------------------------
// REST API Methods
// ---------------------------------------------------------------------------

export async function getBotFatherOverview(
  signal?: AbortSignal,
): Promise<BotFatherOverviewResponse> {
  const raw = await botfatherRequest<unknown>(
    "GET",
    "/api/botfather/overview",
    undefined,
    signal,
  );
  return normalizeBotFatherOverview(raw);
}

export async function listBotFatherSessions(
  targetBotId?: string | null,
  signal?: AbortSignal,
): Promise<BotFatherListSessionsResponse> {
  const qs = targetBotId?.trim()
    ? `?target_bot_id=${encodeURIComponent(targetBotId.trim())}`
    : "";
  const raw = await botfatherRequest<unknown>(
    "GET",
    `/api/botfather/sessions${qs}`,
    undefined,
    signal,
  );
  const rawList = Array.isArray(raw)
    ? raw
    : Array.isArray(asRecord(raw).sessions)
      ? (asRecord(raw).sessions as unknown[])
      : [];
  return {
    sessions: rawList
      .map(normalizeBotFatherSessionSummary)
      .filter((s) => s.id.length > 0),
  };
}

export async function createBotFatherSession(
  input: CreateBotFatherSessionInput,
  signal?: AbortSignal,
): Promise<BotFatherSessionDetail> {
  const raw = await botfatherRequest<unknown>(
    "POST",
    "/api/botfather/sessions",
    input,
    signal,
  );
  return normalizeBotFatherSession(raw);
}

export async function getBotFatherSession(
  id: string,
  signal?: AbortSignal,
): Promise<BotFatherSessionDetail> {
  const raw = await botfatherRequest<unknown>(
    "GET",
    `/api/botfather/sessions/${encodeURIComponent(id)}`,
    undefined,
    signal,
  );
  return normalizeBotFatherSession(raw);
}

export async function sendBotFatherMessage(
  id: string,
  text: string,
  signal?: AbortSignal,
): Promise<BotFatherSessionDetail> {
  const raw = await botfatherRequest<unknown>(
    "POST",
    `/api/botfather/sessions/${encodeURIComponent(id)}/messages`,
    { text },
    signal,
  );
  return normalizeBotFatherSession(raw);
}

export async function updateBotFatherSuite(
  id: string,
  cases: readonly BotFatherTestCase[],
  unfreeze?: boolean,
  signal?: AbortSignal,
): Promise<BotFatherSessionDetail> {
  const payload: { cases: readonly BotFatherTestCase[]; unfreeze?: boolean } = {
    cases,
  };
  if (unfreeze !== undefined) {
    payload.unfreeze = unfreeze;
  }
  const raw = await botfatherRequest<unknown>(
    "PUT",
    `/api/botfather/sessions/${encodeURIComponent(id)}/suite`,
    payload,
    signal,
  );
  return normalizeBotFatherSession(raw);
}

export async function freezeBotFatherSuite(
  id: string,
  signal?: AbortSignal,
): Promise<BotFatherSessionDetail> {
  const raw = await botfatherRequest<unknown>(
    "POST",
    `/api/botfather/sessions/${encodeURIComponent(id)}/freeze`,
    {},
    signal,
  );
  return normalizeBotFatherSession(raw);
}

export async function evaluateBotFatherSession(
  id: string,
  signal?: AbortSignal,
): Promise<BotFatherSessionDetail> {
  const raw = await botfatherRequest<unknown>(
    "POST",
    `/api/botfather/sessions/${encodeURIComponent(id)}/evaluate`,
    {},
    signal,
  );
  return normalizeBotFatherSession(raw);
}

export async function applyBotFatherPatch(
  id: string,
  input: ApplyBotFatherPatchInput,
  signal?: AbortSignal,
): Promise<ApplyBotFatherPatchResponse> {
  const raw = await botfatherRequest<unknown>(
    "POST",
    `/api/botfather/sessions/${encodeURIComponent(id)}/apply`,
    input,
    signal,
  );
  const obj = asRecord(raw);
  const session = normalizeBotFatherSession(obj.session);
  const patch = normalizeBotFatherPatchRecord(obj.patch);
  return {
    session,
    patch,
    new_dossier_version: asNumber(
      obj.new_dossier_version,
      session.current_dossier_version,
    ),
  };
}

export async function rollbackBotFatherPatch(
  patchId: string,
  signal?: AbortSignal,
): Promise<RollbackBotFatherPatchResponse> {
  const raw = await botfatherRequest<unknown>(
    "POST",
    `/api/botfather/patches/${encodeURIComponent(patchId)}/rollback`,
    {},
    signal,
  );
  const obj = asRecord(raw);
  return {
    patch: normalizeBotFatherPatchRecord(obj.patch),
    new_dossier_version: asNumber(obj.new_dossier_version, 0),
  };
}

export async function runBotFatherTidyScan(
  botId?: string | null,
  signal?: AbortSignal,
): Promise<BotFatherOverviewResponse> {
  const payload = botId?.trim() ? { bot_id: botId.trim() } : {};
  const raw = await botfatherRequest<unknown>(
    "POST",
    "/api/botfather/tidy-scan",
    payload,
    signal,
  );
  return normalizeBotFatherOverview(raw);
}

export async function listBotFatherTranscripts(
  botId: string,
  signal?: AbortSignal,
): Promise<BotFatherListTranscriptsResponse> {
  const raw = await botfatherRequest<unknown>(
    "GET",
    `/api/botfather/bots/${encodeURIComponent(botId)}/transcripts`,
    undefined,
    signal,
  );
  const rawList = Array.isArray(raw)
    ? raw
    : Array.isArray(asRecord(raw).transcripts)
      ? (asRecord(raw).transcripts as unknown[])
      : [];
  return {
    transcripts: rawList
      .map(normalizeBotFatherTranscriptSummary)
      .filter((t) => t.session_id.length > 0),
  };
}

export async function listActionApprovals(
  opts?: { status?: string; botId?: string; spaceId?: string },
  signal?: AbortSignal,
): Promise<ActionApprovalListResponse> {
  const params = new URLSearchParams();
  if (opts?.status?.trim()) params.set("status", opts.status.trim());
  if (opts?.botId?.trim()) params.set("bot_id", opts.botId.trim());
  if (opts?.spaceId?.trim()) params.set("space_id", opts.spaceId.trim());
  const qs = params.toString();
  const raw = await botfatherRequest<unknown>(
    "GET",
    `/api/action-approvals${qs ? `?${qs}` : ""}`,
    undefined,
    signal,
  );
  const obj = asRecord(raw);
  const rawList = Array.isArray(raw)
    ? raw
    : Array.isArray(obj.approvals)
      ? (obj.approvals as unknown[])
      : Array.isArray(obj.items)
        ? (obj.items as unknown[])
        : [];
  return {
    approvals: rawList
      .map(normalizeActionApprovalView)
      .filter((item) => item.id.length > 0),
  };
}

export async function approveActionApproval(
  id: string,
  signal?: AbortSignal,
): Promise<ActionApprovalView> {
  const raw = await botfatherRequest<unknown>(
    "POST",
    `/api/action-approvals/${encodeURIComponent(id)}/approve`,
    {},
    signal,
  );
  const obj = asRecord(raw);
  return normalizeActionApprovalView(obj.approval ?? raw);
}

export async function rejectActionApproval(
  id: string,
  signal?: AbortSignal,
): Promise<ActionApprovalView> {
  const raw = await botfatherRequest<unknown>(
    "POST",
    `/api/action-approvals/${encodeURIComponent(id)}/reject`,
    {},
    signal,
  );
  const obj = asRecord(raw);
  return normalizeActionApprovalView(obj.approval ?? raw);
}

export async function getSpaceMise(
  spaceId: string,
  signal?: AbortSignal,
): Promise<SpaceMiseSnapshot> {
  const raw = await botfatherRequest<unknown>(
    "GET",
    `/api/spaces/${encodeURIComponent(spaceId)}/mise`,
    undefined,
    signal,
  );
  return normalizeSpaceMiseSnapshot(raw);
}
