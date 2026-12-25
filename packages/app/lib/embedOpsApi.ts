// Client for Owner-facing Embed Team Ops Dashboard API
// (hub routes in crates/hub/src/routes/embed_ops.rs).

import type { MemoryRow } from "./botDossierApi";
import type { EmbedConsultationDto, EmbedSequencedEvent } from "./embedChatApi";
import { orchRequest } from "./orchestrationApi";

export interface EmbedOpsSummary {
  totalMembers: number;
  activeMembersToday: number;
  activeMembersPeriod: number;
  activeConcurrency: number;
  maxConcurrency: number;
  totalSessions: number;
  activeSessions24h: number;
  totalTurns: number;
  totalConsultations: number;
  repliedConsultations: number;
  customerScopeCount: number;
  customerMemoryCount: number;
}

export interface EmbedOpsMemberRow {
  externalUserId: string;
  displayName: string;
  tenantId: string;
  activeConcurrency: number;
  customerCount: number;
  sessionCount: number;
  turnCount: number;
  consultCount: number;
  repliedConsultCount: number;
  lastActiveAt: number | null;
}

export interface EmbedOpsDailyPoint {
  date: string;
  activeMembers: number;
  sessions: number;
  turns: number;
  consultations: number;
}

export interface EmbedOpsBotInfo {
  id: string;
  handle: string;
  name: string;
  role: string;
  spaceId: string | null;
  dossierVersion: number;
  machineId: string;
  machineOnline: boolean;
}

export interface EmbedOpsAutoReplyHandoff {
  id: string;
  botHandle: string;
  customerId: string;
  customerName: string;
  outcome: "replied" | "skipped" | "handoff" | string;
  summary: string;
  createdAt: number;
}

export interface EmbedOpsAutoReplySummary {
  botId: string | null;
  botHandle: string | null;
  botName: string | null;
  activeLocksCount: number;
  handoffsTotal: number;
  handoffsPeriod: number;
  repliedCount: number;
  skippedCount: number;
  recentHandoffs: EmbedOpsAutoReplyHandoff[];
}

export interface EmbedOpsOverviewResponse {
  spaceId: string | null;
  days: number;
  summary: EmbedOpsSummary;
  members: EmbedOpsMemberRow[];
  daily: EmbedOpsDailyPoint[];
  bots: EmbedOpsBotInfo[];
  autoReply?: EmbedOpsAutoReplySummary;
}

export interface EmbedActiveLockItem {
  tenantId: string;
  customerId: string;
  customerName: string;
  externalUserId: string;
  displayName: string;
  sessionId: string;
  botHandle: string;
  status: string;
  lastActivityAt: number;
  expiresAt: number;
}

export interface EmbedActiveLocksResponse {
  windowSecs: number;
  now: number;
  locked?: boolean;
  lockedCustomerIds: string[];
  locks: EmbedActiveLockItem[];
}

export interface EmbedOpsGapAction {
  id: string;
  actionType: "work_item" | "bot_rule" | "team_rule" | string;
  targetRef: string;
  summary: string;
  createdAt: number;
}

export interface EmbedOpsGapItem {
  fingerprint: string;
  topic: string;
  question: string;
  stage: string | null;
  category: string | null;
  totalCount: number;
  memberCount: number;
  reporters: string[];
  memberIds: string[];
  firstSeenAt: string;
  lastSeenAt: string;
  actions: EmbedOpsGapAction[];
}

export interface EmbedOpsGapsResponse {
  tenantSlug: string;
  scannedMembers: number;
  warnings: string[];
  gaps: EmbedOpsGapItem[];
}

export interface PromoteEmbedGapToWorkItemInput {
  botId: string;
  spaceId?: string | null;
  fingerprint: string;
  topic: string;
  question: string;
  stage?: string | null;
  category?: string | null;
  totalCount?: number;
  reporters?: string[];
  title?: string;
  doneMeans?: string;
}

export interface PromoteEmbedGapToWorkItemResponse {
  itemNumber: number;
  /** What the item is called. Absent from older hubs. */
  itemRef?: string;
  itemId: string;
  title: string;
  action: EmbedOpsGapAction;
}

export interface PromoteEmbedGapToRuleInput {
  target: "bot_rule" | "team_rule";
  botId?: string;
  spaceId?: string | null;
  fingerprint: string;
  ruleText: string;
}

export interface PromoteEmbedGapToRuleResponse {
  ok: boolean;
  target: "bot_rule" | "team_rule" | string;
  targetRef: string;
  dossierVersion?: number | null;
  bumpedBots?: number | null;
  action: EmbedOpsGapAction;
}

export interface EmbedOpsSessionSummary {
  sessionId: string;
  tenantId: string;
  externalUserId: string;
  displayName: string;
  customerId: string;
  customerName: string;
  threadId: string | null;
  channel: string | null;
  botId: string;
  botHandle: string;
  botName: string;
  status: string;
  turnCount: number;
  lastDossierVersion: number;
  consultCount: number;
  createdAt: number;
  updatedAt: number;
  lastTurnAt: number | null;
  lastUserPreview: string | null;
  lastAssistantPreview: string | null;
}

export interface EmbedOpsSessionTranscriptResponse {
  session: EmbedOpsSessionSummary;
  events: EmbedSequencedEvent[];
  consultations: EmbedConsultationDto[];
  customerScopeKey: string;
  customerMemories: MemoryRow[];
}

export interface EmbedConsultWhitelistBot {
  id: string;
  handle: string;
  name: string;
  role: string;
  allowed: boolean;
  denylisted: boolean;
  reason?: string | null;
}

export interface EmbedConsultWhitelistResponse {
  spaceId: string | null;
  defaultHandles: string[];
  denylistedHandles: string[];
  bots: EmbedConsultWhitelistBot[];
}

function appendSpaceId(params: URLSearchParams, spaceId?: string | null): void {
  const trimmed = spaceId?.trim();
  if (trimmed) {
    params.set("space_id", trimmed);
  }
}

export function getEmbedOpsOverview(
  opts?: { spaceId?: string | null; days?: number },
  signal?: AbortSignal,
): Promise<EmbedOpsOverviewResponse> {
  const params = new URLSearchParams();
  appendSpaceId(params, opts?.spaceId);
  if (opts?.days !== undefined && Number.isFinite(opts.days)) {
    params.set("days", String(Math.max(1, Math.min(90, Math.floor(opts.days)))));
  }
  const qs = params.toString();
  return orchRequest<EmbedOpsOverviewResponse>(
    "GET",
    `/api/embed-ops/overview${qs ? `?${qs}` : ""}`,
    undefined,
    signal,
  );
}

export function listEmbedOpsGaps(
  opts?: { spaceId?: string | null; tenant?: string },
  signal?: AbortSignal,
): Promise<EmbedOpsGapsResponse> {
  const params = new URLSearchParams();
  appendSpaceId(params, opts?.spaceId);
  if (opts?.tenant?.trim()) {
    params.set("tenant", opts.tenant.trim());
  }
  const qs = params.toString();
  return orchRequest<EmbedOpsGapsResponse>(
    "GET",
    `/api/embed-ops/gaps${qs ? `?${qs}` : ""}`,
    undefined,
    signal,
  );
}

export function promoteEmbedGapToWorkItem(
  input: PromoteEmbedGapToWorkItemInput,
): Promise<PromoteEmbedGapToWorkItemResponse> {
  return orchRequest<PromoteEmbedGapToWorkItemResponse>(
    "POST",
    "/api/embed-ops/gaps/promote-work-item",
    input,
  );
}

export function promoteEmbedGapToRule(
  input: PromoteEmbedGapToRuleInput,
): Promise<PromoteEmbedGapToRuleResponse> {
  return orchRequest<PromoteEmbedGapToRuleResponse>(
    "POST",
    "/api/embed-ops/gaps/promote-rule",
    input,
  );
}

export function listEmbedOpsSessions(
  opts?: {
    spaceId?: string | null;
    member?: string;
    customer?: string;
    limit?: number;
  },
  signal?: AbortSignal,
): Promise<{ sessions: EmbedOpsSessionSummary[] }> {
  const params = new URLSearchParams();
  appendSpaceId(params, opts?.spaceId);
  if (opts?.member?.trim()) {
    params.set("member", opts.member.trim());
  }
  if (opts?.customer?.trim()) {
    params.set("customer", opts.customer.trim());
  }
  if (opts?.limit !== undefined && Number.isFinite(opts.limit)) {
    params.set("limit", String(Math.max(1, Math.min(200, Math.floor(opts.limit)))));
  }
  const qs = params.toString();
  return orchRequest<{ sessions: EmbedOpsSessionSummary[] }>(
    "GET",
    `/api/embed-ops/sessions${qs ? `?${qs}` : ""}`,
    undefined,
    signal,
  );
}

export function getEmbedOpsSessionTranscript(
  sessionId: string,
  signal?: AbortSignal,
): Promise<EmbedOpsSessionTranscriptResponse> {
  return orchRequest<EmbedOpsSessionTranscriptResponse>(
    "GET",
    `/api/embed-ops/sessions/${encodeURIComponent(sessionId)}/transcript`,
    undefined,
    signal,
  );
}

export function getEmbedConsultWhitelist(
  spaceId?: string | null,
  signal?: AbortSignal,
): Promise<EmbedConsultWhitelistResponse> {
  const params = new URLSearchParams();
  appendSpaceId(params, spaceId);
  const qs = params.toString();
  return orchRequest<EmbedConsultWhitelistResponse>(
    "GET",
    `/api/embed-ops/consult-whitelist${qs ? `?${qs}` : ""}`,
    undefined,
    signal,
  );
}

export function putEmbedConsultWhitelist(input: {
  spaceId: string | null;
  allowedBotIds: string[];
}): Promise<EmbedConsultWhitelistResponse> {
  return orchRequest<EmbedConsultWhitelistResponse>(
    "PUT",
    "/api/embed-ops/consult-whitelist",
    input,
  );
}

export function revokeEmbedCustomerAccess(input: {
  tenantId: string;
  externalUserId: string;
  customerId: string;
}): Promise<{ ok: boolean; archivedSessions: number }> {
  return orchRequest<{ ok: boolean; archivedSessions: number }>(
    "POST",
    "/api/embed-ops/revoke-customer",
    input,
  );
}

export function getEmbedActiveLocks(
  opts?: {
    tenantId?: string;
    customerId?: string;
    spaceId?: string | null;
    windowSecs?: number;
  },
  signal?: AbortSignal,
): Promise<EmbedActiveLocksResponse> {
  const params = new URLSearchParams();
  if (opts?.tenantId?.trim()) {
    params.set("tenantId", opts.tenantId.trim());
  }
  if (opts?.customerId?.trim()) {
    params.set("customerId", opts.customerId.trim());
  }
  if (opts?.spaceId?.trim()) {
    params.set("spaceId", opts.spaceId.trim());
  }
  if (opts?.windowSecs !== undefined && Number.isFinite(opts.windowSecs)) {
    params.set(
      "windowSecs",
      String(Math.max(1, Math.min(86400, Math.floor(opts.windowSecs)))),
    );
  }
  const qs = params.toString();
  return orchRequest<EmbedActiveLocksResponse>(
    "GET",
    `/api/embed/active-locks${qs ? `?${qs}` : ""}`,
    undefined,
    signal,
  );
}

export * from "./embedOpsDebugApi";
