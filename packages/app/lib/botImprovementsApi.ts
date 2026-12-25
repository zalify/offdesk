// Client for Bot Self-Reflection / Improvement Registry
// (hub routes under /api/bot-improvements).

import { orchRequest } from "./orchestrationApi";

export type BotImprovementArea =
  | "platform"
  | "tool"
  | "skill"
  | "rule"
  | "knowledge"
  | "unknown";

export const BOT_IMPROVEMENT_AREAS: readonly BotImprovementArea[] = [
  "unknown",
  "rule",
  "tool",
  "skill",
  "knowledge",
  "platform",
];

export type BotImprovementStatus =
  | "open"
  | "linked"
  | "verifying"
  | "resolved"
  | "dismissed";

export type BotImprovementSeverity = "normal" | "urgent";

export type BotImprovementSource =
  | "bot"
  | "user"
  | "hub_reject"
  | "hub_delivery_fail"
  | "hub_routine_fail";

export interface BotImprovementRow {
  id: string;
  seq: number;
  ref_code: string;
  user_id?: string;
  space_id: string | null;
  area: BotImprovementArea;
  dedupe_key?: string;
  key_label: string | null;
  observation: string;
  status: BotImprovementStatus;
  severity: BotImprovementSeverity;
  occurrence_count: number;
  distinct_bots_count: number;
  distinct_tasks_count: number;
  linked_work_item_ref: string | null;
  maintainer_bot_id: string | null;
  resolution_note: string | null;
  last_notified_at: number | null;
  notified_occurrence_count?: number;
  first_seen_at: number;
  last_seen_at: number;
  updated_at: number;
}

export interface BotImprovementEventRow {
  id: string;
  improvement_id: string;
  source: BotImprovementSource | string;
  bot_id: string | null;
  bot_handle?: string | null;
  space_id?: string | null;
  terminal_id?: string | null;
  work_item_ref: string | null;
  evidence_ref: string | null;
  note: string;
  created_at: number;
}

export interface BotImprovementCounts {
  open: number;
  linked: number;
  verifying: number;
  resolved: number;
  dismissed: number;
  ready: number;
}

export const EMPTY_BOT_IMPROVEMENT_COUNTS: BotImprovementCounts = {
  open: 0,
  linked: 0,
  verifying: 0,
  resolved: 0,
  dismissed: 0,
  ready: 0,
};

export interface BotImprovementsListResponse {
  improvements: BotImprovementRow[];
  counts: BotImprovementCounts;
}

export interface BotImprovementDetail {
  improvement: BotImprovementRow;
  events: BotImprovementEventRow[];
}

export interface CreateBotImprovementInput {
  observation: string;
  area?: BotImprovementArea;
  key?: string;
  urgent?: boolean;
  bot_id?: string;
  space_id?: string;
  evidence_ref?: string;
  work_item_ref?: string;
  source?: BotImprovementSource;
}

export interface CreateBotImprovementResponse {
  improvement: BotImprovementRow;
  created: boolean;
  reopened: boolean;
}

export interface ListBotImprovementsOptions {
  status?: BotImprovementStatus | "all";
  area?: BotImprovementArea | "all";
  space_id?: string | null;
  bot_id?: string | null;
  q?: string;
  ready_only?: boolean;
  limit?: number;
}

export interface BotImprovementMaintainerConfig {
  default_maintainer: string | null;
  space_maintainers: Record<string, string>;
}

export interface UpdateBotImprovementConfigInput {
  default_maintainer?: string | null;
  space_maintainers?: Record<string, string | null>;
}

export interface ChatMessageImprovementPayloadInput {
  messageId: string;
  messagePreview: string;
  note?: string;
  area?: BotImprovementArea;
  botId?: string | null;
  spaceId?: string | null;
}

const BASE_PATH = "/api/bot-improvements";

function itemPath(idOrRef: string): string {
  return `${BASE_PATH}/${encodeURIComponent(idOrRef.trim())}`;
}

function unwrapImprovementRow(
  res: BotImprovementRow | { improvement: BotImprovementRow },
): BotImprovementRow {
  if (
    res &&
    typeof res === "object" &&
    "improvement" in res &&
    res.improvement &&
    typeof res.improvement === "object"
  ) {
    return res.improvement;
  }
  return res as BotImprovementRow;
}

export function createBotImprovement(
  input: CreateBotImprovementInput,
): Promise<CreateBotImprovementResponse> {
  const body: CreateBotImprovementInput = {
    observation: input.observation.trim(),
  };
  if (input.area !== undefined) body.area = input.area;
  if (input.key !== undefined && input.key.trim() !== "") {
    body.key = input.key.trim();
  }
  if (input.urgent !== undefined) body.urgent = input.urgent;
  if (input.bot_id !== undefined && input.bot_id.trim() !== "") {
    body.bot_id = input.bot_id.trim();
  }
  if (input.space_id !== undefined && input.space_id.trim() !== "") {
    body.space_id = input.space_id.trim();
  }
  if (input.evidence_ref !== undefined && input.evidence_ref.trim() !== "") {
    body.evidence_ref = input.evidence_ref.trim();
  }
  if (input.work_item_ref !== undefined && input.work_item_ref.trim() !== "") {
    body.work_item_ref = input.work_item_ref.trim();
  }
  if (input.source !== undefined) body.source = input.source;

  return orchRequest<CreateBotImprovementResponse>("POST", BASE_PATH, body);
}

export async function listBotImprovements(
  opts?: ListBotImprovementsOptions,
  signal?: AbortSignal,
): Promise<BotImprovementsListResponse> {
  const params = new URLSearchParams();
  if (opts?.status && opts.status !== "all") {
    params.set("status", opts.status);
  } else if (opts?.status === "all") {
    params.set("status", "all");
  }
  if (opts?.area && opts.area !== "all") {
    params.set("area", opts.area);
  }
  if (opts?.space_id?.trim()) {
    params.set("space_id", opts.space_id.trim());
  }
  if (opts?.bot_id?.trim()) {
    params.set("bot_id", opts.bot_id.trim());
  }
  if (opts?.q?.trim()) {
    params.set("q", opts.q.trim());
  }
  if (opts?.ready_only) {
    params.set("ready_only", "true");
  }
  if (opts?.limit !== undefined && Number.isFinite(opts.limit)) {
    params.set(
      "limit",
      String(Math.max(1, Math.min(200, Math.floor(opts.limit)))),
    );
  }
  const qs = params.toString();
  const res = await orchRequest<Partial<BotImprovementsListResponse>>(
    "GET",
    `${BASE_PATH}${qs ? `?${qs}` : ""}`,
    undefined,
    signal,
  );
  const improvements = Array.isArray(res?.improvements) ? res.improvements : [];
  const counts: BotImprovementCounts = {
    open: res?.counts?.open ?? 0,
    linked: res?.counts?.linked ?? 0,
    verifying: res?.counts?.verifying ?? 0,
    resolved: res?.counts?.resolved ?? 0,
    dismissed: res?.counts?.dismissed ?? 0,
    ready: res?.counts?.ready ?? 0,
  };
  return { improvements, counts };
}

export async function getBotImprovement(
  idOrRef: string,
  signal?: AbortSignal,
): Promise<BotImprovementDetail> {
  const res = await orchRequest<BotImprovementDetail>(
    "GET",
    itemPath(idOrRef),
    undefined,
    signal,
  );
  return {
    improvement: res.improvement,
    events: Array.isArray(res?.events) ? res.events : [],
  };
}

export async function linkBotImprovement(
  idOrRef: string,
  workItemRef: string,
): Promise<BotImprovementRow> {
  const res = await orchRequest<
    BotImprovementRow | { improvement: BotImprovementRow }
  >("POST", `${itemPath(idOrRef)}/link`, {
    work_item_ref: workItemRef.trim(),
  });
  return unwrapImprovementRow(res);
}

export async function verifyBotImprovement(
  idOrRef: string,
  note?: string,
): Promise<BotImprovementRow> {
  const trimmed = note?.trim();
  const body = trimmed ? { note: trimmed } : {};
  const res = await orchRequest<
    BotImprovementRow | { improvement: BotImprovementRow }
  >("POST", `${itemPath(idOrRef)}/verify`, body);
  return unwrapImprovementRow(res);
}

export async function resolveBotImprovement(
  idOrRef: string,
  note?: string,
): Promise<BotImprovementRow> {
  const trimmed = note?.trim();
  const body = trimmed ? { note: trimmed } : {};
  const res = await orchRequest<
    BotImprovementRow | { improvement: BotImprovementRow }
  >("POST", `${itemPath(idOrRef)}/resolve`, body);
  return unwrapImprovementRow(res);
}

export async function dismissBotImprovement(
  idOrRef: string,
  reason?: string,
): Promise<BotImprovementRow> {
  const trimmed = reason?.trim();
  const body = trimmed ? { reason: trimmed } : {};
  const res = await orchRequest<
    BotImprovementRow | { improvement: BotImprovementRow }
  >("POST", `${itemPath(idOrRef)}/dismiss`, body);
  return unwrapImprovementRow(res);
}

export function getBotImprovementConfig(
  signal?: AbortSignal,
): Promise<BotImprovementMaintainerConfig> {
  return orchRequest<BotImprovementMaintainerConfig>(
    "GET",
    `${BASE_PATH}/config`,
    undefined,
    signal,
  );
}

export function updateBotImprovementConfig(
  input: UpdateBotImprovementConfigInput,
): Promise<BotImprovementMaintainerConfig> {
  const body: UpdateBotImprovementConfigInput = {};
  if (input.default_maintainer !== undefined) {
    body.default_maintainer = input.default_maintainer;
  }
  if (input.space_maintainers !== undefined) {
    body.space_maintainers = input.space_maintainers;
  }
  return orchRequest<BotImprovementMaintainerConfig>(
    "PUT",
    `${BASE_PATH}/config`,
    body,
  );
}

export function formatImprovementAreaLabel(
  area: BotImprovementArea | string,
  isZh = true,
): string {
  switch ((area ?? "").trim().toLowerCase()) {
    case "platform":
      return isZh ? "平台问题" : "Platform";
    case "tool":
      return isZh ? "工具能力" : "Tool";
    case "skill":
      return isZh ? "Skill 流程" : "Skill";
    case "rule":
      return isZh ? "规则约束" : "Rule";
    case "knowledge":
      return isZh ? "知识记忆" : "Knowledge";
    case "unknown":
    default:
      return isZh ? "自动判断" : "Auto";
  }
}

export function formatImprovementStatusLabel(
  status: BotImprovementStatus | string,
  isZh = true,
): string {
  switch ((status ?? "").trim().toLowerCase()) {
    case "open":
      return isZh ? "待处理" : "Open";
    case "linked":
      return isZh ? "已关联" : "Linked";
    case "verifying":
      return isZh ? "待验证" : "Verifying";
    case "resolved":
      return isZh ? "已解决" : "Resolved";
    case "dismissed":
      return isZh ? "已忽略" : "Dismissed";
    default:
      return status;
  }
}

const MAX_MESSAGE_PREVIEW_CHARS = 220;

export function truncateMessagePreview(
  text: string,
  maxChars = MAX_MESSAGE_PREVIEW_CHARS,
): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  if (collapsed.length <= maxChars) return collapsed;
  return `${collapsed.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

export function buildChatMessageImprovementPayload({
  messageId,
  messagePreview,
  note,
  area = "unknown",
  botId,
  spaceId,
}: ChatMessageImprovementPayloadInput): CreateBotImprovementInput {
  const cleanNote = note?.trim() ?? "";
  const cleanPreview = truncateMessagePreview(messagePreview);
  let observation: string;
  if (cleanNote && cleanPreview) {
    observation = `${cleanNote}\n\n[原回复] ${cleanPreview}`;
  } else if (cleanNote) {
    observation = cleanNote;
  } else if (cleanPreview) {
    observation = `用户标记该回复需要改进：${cleanPreview}`;
  } else {
    observation = "用户标记该回复需要改进";
  }

  const payload: CreateBotImprovementInput = {
    observation,
    area,
    source: "user",
    urgent: true,
  };

  const cleanMsgId = messageId.trim();
  if (cleanMsgId) {
    payload.evidence_ref = `chat-msg:${cleanMsgId}`;
  }
  const cleanBotId = botId?.trim();
  if (cleanBotId) {
    payload.bot_id = cleanBotId;
  }
  const cleanSpaceId = spaceId?.trim();
  if (cleanSpaceId) {
    payload.space_id = cleanSpaceId;
  }

  return payload;
}
