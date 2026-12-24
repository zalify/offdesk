// Client for Shared Bot Group Chat Rooms (hub routes in crates/hub/src/routes/bot_groups.rs).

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

export function listBotGroups(
  spaceId?: string | null,
  signal?: AbortSignal,
): Promise<BotGroupSummary[]> {
  const query = spaceId?.trim()
    ? `?space_id=${encodeURIComponent(spaceId.trim())}`
    : "";
  return orchRequest<BotGroupSummary[]>(
    "GET",
    `/api/bot-groups${query}`,
    undefined,
    signal,
  );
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

export function getBotGroup(
  groupId: string,
  signal?: AbortSignal,
): Promise<BotGroupDetail> {
  return orchRequest<BotGroupDetail>(
    "GET",
    `/api/bot-groups/${encodeURIComponent(groupId)}`,
    undefined,
    signal,
  );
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
