// Client for Bot Autonomous Self-Learning Knowledge Base:
// lessons and feedback/history events
// (hub routes in crates/hub/src/routes/bot_learning.rs).

import { orchRequest } from "./orchestrationApi";

export type LessonStatus = "active" | "dismissed" | "superseded";

export type LessonSourceKind =
  | "study"
  | "web"
  | "feedback"
  | "work_item"
  | "owner";

export interface LessonRow {
  id: string;
  user_id?: string;
  bot_id: string;
  topic: string;
  title: string;
  summary: string;
  source_kind: LessonSourceKind | string;
  source_url: string | null;
  source_title: string | null;
  status: LessonStatus;
  confidence: number;
  helpful_count: number;
  unhelpful_count: number;
  score: number;
  superseded_by: string | null;
  dismiss_reason: string | null;
  created_at: number;
  updated_at: number;
  dismissed_at: number | null;
}

export interface LessonCounts {
  active: number;
  dismissed: number;
  superseded: number;
}

export interface ListLessonsResponse {
  lessons: LessonRow[];
  counts: LessonCounts;
}

export interface LessonEventRow {
  id: string;
  lesson_id: string;
  bot_id: string;
  actor: string;
  kind: string;
  note: string | null;
  ref_id: string | null;
  created_at: number;
}

export interface LessonDetailResponse {
  lesson: LessonRow;
  events: LessonEventRow[];
}

export interface ListBotLessonsOptions {
  status?: LessonStatus | "all";
  topic?: string;
  q?: string;
  limit?: number;
}

export interface CreateBotLessonInput {
  topic: string;
  title: string;
  summary: string;
  source_kind?: LessonSourceKind | string;
  source_url?: string | null;
  source_title?: string | null;
  confidence?: number;
  supersedes_id?: string | null;
}

export interface PatchBotLessonInput {
  topic?: string;
  title?: string;
  summary?: string;
  source_url?: string | null;
  source_title?: string | null;
}

export interface RecordLessonFeedbackInput {
  helpful: boolean;
  note?: string;
  ref_id?: string;
}

export const EMPTY_LESSON_COUNTS: LessonCounts = {
  active: 0,
  dismissed: 0,
  superseded: 0,
};

const botPath = (id: string) => `/api/terminal-bots/${encodeURIComponent(id)}`;

export async function listBotLessons(
  botId: string,
  opts?: ListBotLessonsOptions,
  signal?: AbortSignal,
): Promise<ListLessonsResponse> {
  const params = new URLSearchParams();
  if (opts?.status) {
    params.set("status", opts.status);
  }
  if (opts?.topic?.trim()) {
    params.set("topic", opts.topic.trim());
  }
  if (opts?.q?.trim()) {
    params.set("q", opts.q.trim());
  }
  if (opts?.limit !== undefined && Number.isFinite(opts.limit)) {
    params.set("limit", String(Math.max(1, Math.min(200, Math.floor(opts.limit)))));
  }
  const qs = params.toString();
  const res = await orchRequest<Partial<ListLessonsResponse>>(
    "GET",
    `${botPath(botId)}/lessons${qs ? `?${qs}` : ""}`,
    undefined,
    signal,
  );
  const lessons = Array.isArray(res?.lessons) ? res.lessons : [];
  const counts: LessonCounts = {
    active: res?.counts?.active ?? 0,
    dismissed: res?.counts?.dismissed ?? 0,
    superseded: res?.counts?.superseded ?? 0,
  };
  return { lessons, counts };
}

export function createBotLesson(
  botId: string,
  input: CreateBotLessonInput,
): Promise<LessonRow> {
  const body: CreateBotLessonInput = {
    topic: input.topic.trim(),
    title: input.title.trim(),
    summary: input.summary.trim(),
  };
  if (input.source_kind !== undefined) body.source_kind = input.source_kind;
  if (input.source_url !== undefined) body.source_url = input.source_url;
  if (input.source_title !== undefined) body.source_title = input.source_title;
  if (input.confidence !== undefined) body.confidence = input.confidence;
  if (input.supersedes_id !== undefined) body.supersedes_id = input.supersedes_id;
  return orchRequest<LessonRow>("POST", `${botPath(botId)}/lessons`, body);
}

export function getBotLessonDetail(
  botId: string,
  lessonId: string,
  signal?: AbortSignal,
): Promise<LessonDetailResponse> {
  return orchRequest<LessonDetailResponse>(
    "GET",
    `${botPath(botId)}/lessons/${encodeURIComponent(lessonId)}`,
    undefined,
    signal,
  );
}

export function patchBotLesson(
  botId: string,
  lessonId: string,
  patch: PatchBotLessonInput,
): Promise<LessonRow> {
  const body: PatchBotLessonInput = {};
  if (patch.topic !== undefined) body.topic = patch.topic;
  if (patch.title !== undefined) body.title = patch.title;
  if (patch.summary !== undefined) body.summary = patch.summary;
  if (patch.source_url !== undefined) body.source_url = patch.source_url;
  if (patch.source_title !== undefined) body.source_title = patch.source_title;
  return orchRequest<LessonRow>(
    "PATCH",
    `${botPath(botId)}/lessons/${encodeURIComponent(lessonId)}`,
    body,
  );
}

export function recordLessonFeedback(
  botId: string,
  lessonId: string,
  input: RecordLessonFeedbackInput,
): Promise<LessonRow> {
  const body: RecordLessonFeedbackInput = {
    helpful: input.helpful,
  };
  if (input.note !== undefined && input.note.trim() !== "") {
    body.note = input.note.trim();
  }
  if (input.ref_id !== undefined && input.ref_id.trim() !== "") {
    body.ref_id = input.ref_id.trim();
  }
  return orchRequest<LessonRow>(
    "POST",
    `${botPath(botId)}/lessons/${encodeURIComponent(lessonId)}/feedback`,
    body,
  );
}

export function dismissBotLesson(
  botId: string,
  lessonId: string,
  reason?: string,
): Promise<LessonRow> {
  const trimmed = reason?.trim();
  const body = trimmed ? { reason: trimmed } : {};
  return orchRequest<LessonRow>(
    "POST",
    `${botPath(botId)}/lessons/${encodeURIComponent(lessonId)}/dismiss`,
    body,
  );
}

export function restoreBotLesson(
  botId: string,
  lessonId: string,
): Promise<LessonRow> {
  return orchRequest<LessonRow>(
    "POST",
    `${botPath(botId)}/lessons/${encodeURIComponent(lessonId)}/restore`,
  );
}

/** True only for well-formed http:// or https:// URLs safe for external links. */
export function isSafeHttpUrl(url: string | null | undefined): url is string {
  const trimmed = url?.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Extracts a clean display hostname from an http/https source URL, or falls back
 * to `sourceTitle` or a friendly label for `sourceKind`.
 */
export function formatLessonSourceHost(
  url: string | null | undefined,
  sourceTitle?: string | null,
  sourceKind?: string,
  isZh = true,
): string {
  const trimmedUrl = url?.trim();
  if (trimmedUrl && isSafeHttpUrl(trimmedUrl)) {
    try {
      const host = new URL(trimmedUrl).hostname.replace(/^www\./i, "");
      if (host) return host;
    } catch {
      // fall through
    }
  }
  const trimmedTitle = sourceTitle?.trim();
  if (trimmedTitle) return trimmedTitle;

  switch ((sourceKind ?? "").trim().toLowerCase()) {
    case "web":
      return isZh ? "网页调研" : "Web research";
    case "feedback":
      return isZh ? "反馈沉淀" : "Feedback";
    case "work_item":
      return isZh ? "任务复盘" : "Work item";
    case "owner":
      return isZh ? "人工补充" : "Owner note";
    case "study":
    default:
      return isZh ? "自主学习" : "Self-study";
  }
}

/**
 * Client-side multi-term filter across lesson topic, title, summary, provenance,
 * and dismiss reason.
 */
export function filterLessonsClientSide(
  lessons: readonly LessonRow[],
  query: string,
): LessonRow[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...lessons];
  const terms = trimmed.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...lessons];
  return lessons.filter((lesson) => {
    const haystack = [
      lesson.topic,
      lesson.title,
      lesson.summary,
      lesson.source_title ?? "",
      lesson.source_url ?? "",
      lesson.dismiss_reason ?? "",
    ]
      .join("\n")
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
