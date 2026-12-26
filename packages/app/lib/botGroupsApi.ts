// Client for Shared Bot Group Chat Rooms (hub routes in crates/hub/src/routes/bot_groups.rs).

import { ApiError } from "./api";
import { orchRequest } from "./orchestrationApi";

export interface BotGroupMember {
  group_id: string;
  bot_id: string;
  bot_name: string;
  bot_handle: string;
  bot_role: string;
  sleep_state: string;
  last_seen_seq: number;
  added_at: number;
  session_terminal_id?: string | null;
  stopped_through_seq?: number;
}

export interface BotGroupMessage {
  id: string;
  group_id: string;
  seq: number;
  author_kind: "owner" | "bot" | "system" | string;
  author_bot_id: string | null;
  author_name: string;
  text: string;
  root_message_id: string | null;
  mentioned_bot_ids: string[];
  hop_depth: number;
  status: "posted" | "stopped" | string;
  created_at: number;
  thread_id?: string | null;
}

export interface BotGroupThreadSummary {
  id: string;
  group_id: string;
  title: string;
  stopped_through_seq: number;
  latest_seq: number;
  message_count: number;
  last_message: BotGroupMessage | null;
  created_at: number;
  updated_at: number;
}

export interface BotGroupPendingAsk {
  id: string;
  bot_id: string;
  bot_name: string;
  bot_handle: string;
  terminal_id: string;
  kind: string;
  question: string;
  options: string[];
  created_at: number;
}

export interface BotGroupSummary {
  id: string;
  user_id: string;
  space_id: string | null;
  name: string;
  reply_mode?: string;
  topic?: string;
  isolate_sessions?: boolean;
  thread_count?: number;
  stopped_through_seq: number;
  latest_seq: number;
  created_at: number;
  updated_at: number;
  members: BotGroupMember[];
  last_message: BotGroupMessage | null;
}

export interface BotGroupDetail {
  id: string;
  user_id: string;
  space_id: string | null;
  name: string;
  reply_mode?: string;
  topic?: string;
  isolate_sessions?: boolean;
  active_thread_id?: string | null;
  stopped_through_seq: number;
  latest_seq: number;
  created_at: number;
  updated_at: number;
  members: BotGroupMember[];
  messages: BotGroupMessage[];
  threads?: BotGroupThreadSummary[];
  pending_asks?: BotGroupPendingAsk[];
}

export interface CreateBotGroupInput {
  name: string;
  space_id?: string | null;
  member_bot_ids: string[];
  reply_mode?: string;
  topic?: string;
  isolate_sessions?: boolean;
}

export interface UpdateBotGroupInput {
  name?: string;
  add_bot_ids?: string[];
  remove_bot_ids?: string[];
  reply_mode?: string;
  topic?: string;
  isolate_sessions?: boolean;
}

export interface PostBotGroupMessageResult {
  message: BotGroupMessage;
  dispatched_bot_ids: string[];
  halted: boolean;
  halt_reason?: string | null;
}

export interface StopBotGroupResult {
  stopped_through_seq: number;
  canceled_deliveries: number;
}

export interface StopBotGroupOptions {
  botId?: string;
  threadId?: string | null;
}

function normalizeMessage(m: BotGroupMessage): BotGroupMessage {
  return {
    ...m,
    thread_id: m.thread_id ?? null,
    mentioned_bot_ids: Array.isArray(m.mentioned_bot_ids)
      ? m.mentioned_bot_ids
      : [],
  };
}

function normalizeMember(m: BotGroupMember): BotGroupMember {
  return {
    ...m,
    session_terminal_id: m.session_terminal_id ?? null,
    stopped_through_seq:
      typeof m.stopped_through_seq === "number" ? m.stopped_through_seq : 0,
  };
}

function normalizeThread(t: BotGroupThreadSummary): BotGroupThreadSummary {
  return {
    ...t,
    title: typeof t.title === "string" ? t.title : "",
    stopped_through_seq:
      typeof t.stopped_through_seq === "number" ? t.stopped_through_seq : 0,
    latest_seq: typeof t.latest_seq === "number" ? t.latest_seq : 0,
    message_count: typeof t.message_count === "number" ? t.message_count : 0,
    last_message: t.last_message ? normalizeMessage(t.last_message) : null,
  };
}

function normalizePendingAsk(a: BotGroupPendingAsk): BotGroupPendingAsk {
  return {
    ...a,
    options: Array.isArray(a.options)
      ? a.options.filter((opt): opt is string => typeof opt === "string")
      : [],
  };
}

export function normalizeBotGroupSummary(
  item: BotGroupSummary,
): BotGroupSummary {
  return {
    ...item,
    reply_mode:
      typeof item.reply_mode === "string" && item.reply_mode.trim()
        ? item.reply_mode
        : "all",
    topic: typeof item.topic === "string" ? item.topic : "",
    isolate_sessions:
      typeof item.isolate_sessions === "boolean" ? item.isolate_sessions : true,
    thread_count: typeof item.thread_count === "number" ? item.thread_count : 0,
    members: Array.isArray(item.members)
      ? item.members.map(normalizeMember)
      : [],
    last_message: item.last_message ? normalizeMessage(item.last_message) : null,
  };
}

export async function listBotGroups(
  spaceId?: string | null,
  signal?: AbortSignal,
): Promise<BotGroupSummary[]> {
  const query = spaceId?.trim()
    ? `?space_id=${encodeURIComponent(spaceId.trim())}`
    : "";
  try {
    const data = await orchRequest<unknown>(
      "GET",
      `/api/bot-groups${query}`,
      undefined,
      signal,
    );
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (item): item is BotGroupSummary =>
          Boolean(item && typeof item === "object" && "id" in item),
      )
      .map(normalizeBotGroupSummary);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return [];
    }
    throw err;
  }
}

export async function createBotGroup(
  input: CreateBotGroupInput,
): Promise<BotGroupSummary> {
  const body: CreateBotGroupInput = {
    name: input.name.trim(),
    member_bot_ids: input.member_bot_ids,
  };
  if (input.space_id?.trim()) {
    body.space_id = input.space_id.trim();
  }
  if (input.reply_mode?.trim()) {
    body.reply_mode = input.reply_mode.trim();
  }
  if (input.topic !== undefined) {
    body.topic = input.topic.trim();
  }
  if (input.isolate_sessions !== undefined) {
    body.isolate_sessions = input.isolate_sessions;
  }
  const created = await orchRequest<BotGroupSummary>(
    "POST",
    "/api/bot-groups",
    body,
  );
  return normalizeBotGroupSummary(created);
}

export async function getBotGroup(
  groupId: string,
  signal?: AbortSignal,
  threadId?: string | null,
): Promise<BotGroupDetail> {
  const trimmedThread = threadId?.trim() || "";
  const query = trimmedThread
    ? `?thread_id=${encodeURIComponent(trimmedThread)}`
    : "";
  const raw = await orchRequest<Partial<BotGroupDetail>>(
    "GET",
    `/api/bot-groups/${encodeURIComponent(groupId)}${query}`,
    undefined,
    signal,
  );
  if (!raw || typeof raw !== "object" || !raw.id) {
    throw new Error("Invalid bot group payload");
  }
  return {
    ...(raw as BotGroupDetail),
    reply_mode:
      typeof raw.reply_mode === "string" && raw.reply_mode.trim()
        ? raw.reply_mode
        : "all",
    topic: typeof raw.topic === "string" ? raw.topic : "",
    isolate_sessions:
      typeof raw.isolate_sessions === "boolean" ? raw.isolate_sessions : true,
    active_thread_id: raw.active_thread_id ?? (trimmedThread || null),
    members: Array.isArray(raw.members)
      ? raw.members.map(normalizeMember)
      : [],
    messages: Array.isArray(raw.messages)
      ? raw.messages.map(normalizeMessage)
      : [],
    threads: Array.isArray(raw.threads)
      ? raw.threads.map(normalizeThread)
      : [],
    pending_asks: Array.isArray(raw.pending_asks)
      ? raw.pending_asks.map(normalizePendingAsk)
      : [],
  };
}

export async function updateBotGroup(
  groupId: string,
  patch: UpdateBotGroupInput,
): Promise<BotGroupSummary> {
  const updated = await orchRequest<BotGroupSummary>(
    "PATCH",
    `/api/bot-groups/${encodeURIComponent(groupId)}`,
    patch,
  );
  return normalizeBotGroupSummary(updated);
}

export function deleteBotGroup(
  groupId: string,
): Promise<{ archived: boolean }> {
  return orchRequest<{ archived: boolean }>(
    "DELETE",
    `/api/bot-groups/${encodeURIComponent(groupId)}`,
  );
}

export function postBotGroupMessage(
  groupId: string,
  text: string,
  threadId?: string | null,
): Promise<PostBotGroupMessageResult> {
  const trimmed = text.trim();
  if (!trimmed) {
    return Promise.reject(new Error("Message text cannot be empty"));
  }
  const trimmedThread = threadId?.trim() || "";
  const body: { text: string; thread_id?: string } = { text: trimmed };
  if (trimmedThread) {
    body.thread_id = trimmedThread;
  }
  return orchRequest<PostBotGroupMessageResult>(
    "POST",
    `/api/bot-groups/${encodeURIComponent(groupId)}/messages`,
    body,
  );
}

export function stopBotGroup(
  groupId: string,
  opts?: StopBotGroupOptions,
): Promise<StopBotGroupResult> {
  const body: { bot_id?: string; thread_id?: string } = {};
  if (opts?.botId?.trim()) {
    body.bot_id = opts.botId.trim();
  }
  if (opts?.threadId?.trim()) {
    body.thread_id = opts.threadId.trim();
  }
  const hasBody = Object.keys(body).length > 0;
  return orchRequest<StopBotGroupResult>(
    "POST",
    `/api/bot-groups/${encodeURIComponent(groupId)}/stop`,
    hasBody ? body : undefined,
  );
}

export async function createBotGroupThread(
  groupId: string,
  title?: string,
): Promise<BotGroupThreadSummary> {
  const trimmed = title?.trim();
  const created = await orchRequest<BotGroupThreadSummary>(
    "POST",
    `/api/bot-groups/${encodeURIComponent(groupId)}/threads`,
    trimmed ? { title: trimmed } : {},
  );
  return normalizeThread(created);
}

export async function updateBotGroupThread(
  groupId: string,
  threadId: string,
  patch: { title?: string },
): Promise<BotGroupThreadSummary> {
  const updated = await orchRequest<BotGroupThreadSummary>(
    "PATCH",
    `/api/bot-groups/${encodeURIComponent(groupId)}/threads/${encodeURIComponent(threadId)}`,
    patch,
  );
  return normalizeThread(updated);
}

export function deleteBotGroupThread(
  groupId: string,
  threadId: string,
): Promise<{ archived: boolean }> {
  return orchRequest<{ archived: boolean }>(
    "DELETE",
    `/api/bot-groups/${encodeURIComponent(groupId)}/threads/${encodeURIComponent(threadId)}`,
  );
}
