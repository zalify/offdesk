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
}

export interface BotGroupSummary {
  id: string;
  user_id: string;
  space_id: string | null;
  name: string;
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
  stopped_through_seq: number;
  latest_seq: number;
  created_at: number;
  updated_at: number;
  members: BotGroupMember[];
  messages: BotGroupMessage[];
}

export interface CreateBotGroupInput {
  name: string;
  space_id?: string | null;
  member_bot_ids: string[];
}

export interface UpdateBotGroupInput {
  name?: string;
  add_bot_ids?: string[];
  remove_bot_ids?: string[];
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
      .map((item) => ({
        ...item,
        members: Array.isArray(item.members) ? item.members : [],
        last_message: item.last_message ?? null,
      }));
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) {
      return [];
    }
    throw err;
  }
}

export function createBotGroup(
  input: CreateBotGroupInput,
): Promise<BotGroupSummary> {
  const body: CreateBotGroupInput = {
    name: input.name.trim(),
    member_bot_ids: input.member_bot_ids,
  };
  if (input.space_id?.trim()) {
    body.space_id = input.space_id.trim();
  }
  return orchRequest<BotGroupSummary>("POST", "/api/bot-groups", body);
}

export async function getBotGroup(
  groupId: string,
  signal?: AbortSignal,
): Promise<BotGroupDetail> {
  const raw = await orchRequest<Partial<BotGroupDetail>>(
    "GET",
    `/api/bot-groups/${encodeURIComponent(groupId)}`,
    undefined,
    signal,
  );
  if (!raw || typeof raw !== "object" || !raw.id) {
    throw new Error("Invalid bot group payload");
  }
  return {
    ...(raw as BotGroupDetail),
    members: Array.isArray(raw.members) ? raw.members : [],
    messages: Array.isArray(raw.messages)
      ? raw.messages.map((m) => ({
          ...m,
          mentioned_bot_ids: Array.isArray(m.mentioned_bot_ids)
            ? m.mentioned_bot_ids
            : [],
        }))
      : [],
  };
}

export function updateBotGroup(
  groupId: string,
  patch: UpdateBotGroupInput,
): Promise<BotGroupSummary> {
  return orchRequest<BotGroupSummary>(
    "PATCH",
    `/api/bot-groups/${encodeURIComponent(groupId)}`,
    patch,
  );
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
): Promise<PostBotGroupMessageResult> {
  const trimmed = text.trim();
  if (!trimmed) {
    return Promise.reject(new Error("Message text cannot be empty"));
  }
  return orchRequest<PostBotGroupMessageResult>(
    "POST",
    `/api/bot-groups/${encodeURIComponent(groupId)}/messages`,
    { text: trimmed },
  );
}

export function stopBotGroup(groupId: string): Promise<StopBotGroupResult> {
  return orchRequest<StopBotGroupResult>(
    "POST",
    `/api/bot-groups/${encodeURIComponent(groupId)}/stop`,
  );
}
