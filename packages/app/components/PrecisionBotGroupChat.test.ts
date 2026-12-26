import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import { I18nProvider } from "@/lib/i18n";
import * as orchestrationApi from "@/lib/orchestrationApi";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  createBotGroup,
  createBotGroupThread,
  deleteBotGroupThread,
  getBotGroup,
  listBotGroups,
  postBotGroupMessage,
  stopBotGroup,
  updateBotGroupThread,
  type BotGroupDetail,
} from "@/lib/botGroupsApi";
import { type PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import {
  PrecisionBotGroupChat,
  formatBotGroupReplyModeLabel,
} from "./PrecisionBotGroupChat.web";

function makeAgent(
  id: string,
  name: string,
  handle: string,
): PrecisionAgentMember {
  return {
    id,
    terminalId: `term-${id}`,
    machineId: "m1",
    name,
    handle,
    role: "Engineer",
    status: "idle",
    unread: false,
    waitingCount: 0,
  };
}

function makeRichDetail(overrides?: Partial<BotGroupDetail>): BotGroupDetail {
  return {
    id: "grp-1",
    user_id: "u1",
    space_id: null,
    name: "Release War Room",
    reply_mode: "bot:b1",
    topic: "Coordinate weekly release verification and canary rollout.",
    isolate_sessions: true,
    active_thread_id: null,
    stopped_through_seq: 0,
    latest_seq: 2,
    created_at: 1700000000000,
    updated_at: 1700000001000,
    members: [
      {
        group_id: "grp-1",
        bot_id: "b1",
        bot_name: "Alice",
        bot_handle: "alice",
        bot_role: "Architect",
        sleep_state: "active",
        last_seen_seq: 2,
        added_at: 1700000000000,
        session_terminal_id: "grp-term-b1",
        stopped_through_seq: 0,
      },
      {
        group_id: "grp-1",
        bot_id: "b2",
        bot_name: "Bob",
        bot_handle: "bob",
        bot_role: "Builder",
        sleep_state: "active",
        last_seen_seq: 2,
        added_at: 1700000000000,
        session_terminal_id: "grp-term-b2",
        stopped_through_seq: 0,
      },
    ],
    messages: [
      {
        id: "m1",
        group_id: "grp-1",
        seq: 1,
        author_kind: "owner",
        author_bot_id: null,
        author_name: "Owner",
        text: "@alice please review release notes",
        root_message_id: null,
        mentioned_bot_ids: ["b1"],
        hop_depth: 0,
        status: "posted",
        created_at: 1700000000000,
        thread_id: null,
      },
      {
        id: "m2",
        group_id: "grp-1",
        seq: 2,
        author_kind: "bot",
        author_bot_id: "b1",
        author_name: "Alice",
        text: "Reviewed! @bob please deploy",
        root_message_id: "m1",
        mentioned_bot_ids: ["b2"],
        hop_depth: 1,
        status: "posted",
        created_at: 1700000001000,
        thread_id: null,
      },
    ],
    threads: [
      {
        id: "thr-1",
        group_id: "grp-1",
        title: "Canary Metrics",
        stopped_through_seq: 0,
        latest_seq: 3,
        message_count: 3,
        last_message: null,
        created_at: 1700000000000,
        updated_at: 1700000002000,
      },
    ],
    pending_asks: [],
    ...overrides,
  };
}

describe("PrecisionBotGroupChat V2 & botGroupsApi", () => {
  afterEach(() => {
    odkQueryClient.clear();
    vi.restoreAllMocks();
  });

  it("listBotGroups safely returns [] for non-array payloads ({}) and 404 responses from older Hubs", async () => {
    const spy = vi.spyOn(orchestrationApi, "orchRequest");
    spy.mockResolvedValueOnce({});
    expect(await listBotGroups()).toEqual([]);

    spy.mockResolvedValueOnce(null);
    expect(await listBotGroups("sp-1")).toEqual([]);

    spy.mockRejectedValueOnce(new ApiError(404, "Not Found"));
    expect(await listBotGroups()).toEqual([]);
  });

  it("listBotGroups and getBotGroup defensively normalize legacy Hub payloads missing V2 fields", async () => {
    const spy = vi.spyOn(orchestrationApi, "orchRequest");
    spy.mockResolvedValueOnce([
      {
        id: "grp-legacy",
        user_id: "u1",
        space_id: null,
        name: "Legacy Group",
        stopped_through_seq: 0,
        latest_seq: 0,
        created_at: 1,
        updated_at: 1,
      },
    ]);
    const list = await listBotGroups();
    expect(list).toHaveLength(1);
    expect(list[0].reply_mode).toBe("all");
    expect(list[0].topic).toBe("");
    expect(list[0].isolate_sessions).toBe(true);
    expect(list[0].thread_count).toBe(0);
    expect(list[0].members).toEqual([]);
    expect(list[0].last_message).toBeNull();

    spy.mockResolvedValueOnce({
      id: "grp-minimal",
      user_id: "u1",
      space_id: null,
      name: "Minimal",
      stopped_through_seq: 0,
      latest_seq: 0,
      created_at: 1,
      updated_at: 1,
    });
    const detail = await getBotGroup("grp-minimal");
    expect(detail.members).toEqual([]);
    expect(detail.messages).toEqual([]);
    expect(detail.threads).toEqual([]);
    expect(detail.pending_asks).toEqual([]);
    expect(detail.reply_mode).toBe("all");
    expect(detail.topic).toBe("");
    expect(detail.isolate_sessions).toBe(true);
    expect(detail.active_thread_id).toBeNull();
  });

  it("sends V2 parameters for threads, per-bot stop, reply_mode, topic, and isolate_sessions", async () => {
    const spy = vi.spyOn(orchestrationApi, "orchRequest");

    spy.mockResolvedValueOnce({
      id: "grp-1",
      user_id: "u1",
      space_id: null,
      name: "V2",
      stopped_through_seq: 0,
      latest_seq: 0,
      created_at: 1,
      updated_at: 1,
      members: [],
      last_message: null,
    });
    await createBotGroup({
      name: "V2",
      member_bot_ids: ["b1"],
      reply_mode: "mentions",
      topic: "Ship V2",
      isolate_sessions: true,
    });
    expect(spy).toHaveBeenLastCalledWith("POST", "/api/bot-groups", {
      name: "V2",
      member_bot_ids: ["b1"],
      reply_mode: "mentions",
      topic: "Ship V2",
      isolate_sessions: true,
    });

    spy.mockResolvedValueOnce({ id: "grp-1", members: [], messages: [] });
    await getBotGroup("grp-1", undefined, "thr-9");
    expect(spy).toHaveBeenLastCalledWith(
      "GET",
      "/api/bot-groups/grp-1?thread_id=thr-9",
      undefined,
      undefined,
    );

    spy.mockResolvedValueOnce({ message: { id: "m1" }, dispatched_bot_ids: [], halted: false });
    await postBotGroupMessage("grp-1", "hello thread", "thr-9");
    expect(spy).toHaveBeenLastCalledWith("POST", "/api/bot-groups/grp-1/messages", {
      text: "hello thread",
      thread_id: "thr-9",
    });

    spy.mockResolvedValueOnce({ stopped_through_seq: 5, canceled_deliveries: 1 });
    await stopBotGroup("grp-1");
    expect(spy).toHaveBeenLastCalledWith("POST", "/api/bot-groups/grp-1/stop", undefined);

    spy.mockResolvedValueOnce({ stopped_through_seq: 5, canceled_deliveries: 1 });
    await stopBotGroup("grp-1", { botId: "b2", threadId: "thr-9" });
    expect(spy).toHaveBeenLastCalledWith("POST", "/api/bot-groups/grp-1/stop", {
      bot_id: "b2",
      thread_id: "thr-9",
    });

    spy.mockResolvedValueOnce({ id: "thr-new", group_id: "grp-1", title: "Perf", stopped_through_seq: 0, latest_seq: 0, message_count: 0, last_message: null, created_at: 1, updated_at: 1 });
    await createBotGroupThread("grp-1", "Perf");
    expect(spy).toHaveBeenLastCalledWith("POST", "/api/bot-groups/grp-1/threads", {
      title: "Perf",
    });

    spy.mockResolvedValueOnce({ id: "thr-new", group_id: "grp-1", title: "Perf v2", stopped_through_seq: 0, latest_seq: 0, message_count: 0, last_message: null, created_at: 1, updated_at: 1 });
    await updateBotGroupThread("grp-1", "thr-new", { title: "Perf v2" });
    expect(spy).toHaveBeenLastCalledWith(
      "PATCH",
      "/api/bot-groups/grp-1/threads/thr-new",
      { title: "Perf v2" },
    );

    spy.mockResolvedValueOnce({ archived: true });
    await deleteBotGroupThread("grp-1", "thr-new");
    expect(spy).toHaveBeenLastCalledWith(
      "DELETE",
      "/api/bot-groups/grp-1/threads/thr-new",
    );

    expect(odkQueryKeys.hubBotGroup("grp-1")).toEqual(["odk", "hub", "bot-group", "grp-1"]);
    expect(odkQueryKeys.hubBotGroup("grp-1", "thr-9")).toEqual([
      "odk",
      "hub",
      "bot-group",
      "grp-1",
      "thr-9",
    ]);
  });

  it("formats reply mode labels for all, mentions, and bot:<id>", () => {
    const members = [{ bot_id: "b1", bot_name: "Alice" }];
    expect(formatBotGroupReplyModeLabel("all", members, true)).toBe("全群回复");
    expect(formatBotGroupReplyModeLabel("mentions", members, true)).toBe("仅 @ 时回复");
    expect(formatBotGroupReplyModeLabel("bot:b1", members, true)).toBe("默认 @Alice");
    expect(formatBotGroupReplyModeLabel("bot:b1", members, false)).toBe("Default @Alice");
  });

  it("renders Topic Threads bar, Reply Mode picker, Per-Bot Stop, Charter, Isolated badge, and Mobile back button", () => {
    const detail = makeRichDetail();
    odkQueryClient.setQueryData(odkQueryKeys.hubBotGroup("grp-1"), detail);

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionBotGroupChat, {
          groupId: "grp-1",
          agents: [
            makeAgent("b1", "Alice", "alice"),
            makeAgent("b2", "Bob", "bob"),
          ],
          compact: true,
          onBack: () => {},
          onPeekThread: () => {},
        }),
      }),
    );

    expect(html).toContain("Release War Room");
    expect(html).toContain('data-testid="bot-group-back-btn"');
    expect(html).toContain('data-testid="bot-group-stop-btn"');
    expect(html).toContain('data-testid="bot-group-topic"');
    expect(html).toContain("Coordinate weekly release verification and canary rollout.");
    expect(html).toContain('data-testid="bot-group-isolated-badge"');

    // Topic Threads bar
    expect(html).toContain('data-testid="bot-group-threads-bar"');
    expect(html).toContain('data-testid="bot-group-thread-main"');
    expect(html).toContain('data-testid="bot-group-thread-thr-1"');
    expect(html).toContain("Canary Metrics");
    expect(html).toContain('data-testid="bot-group-new-thread-btn"');

    // Member strip with clickable Peek + Per-Bot Stop
    expect(html).toContain('data-testid="bot-group-members-strip"');
    expect(html).toContain('data-testid="bot-group-member-peek-alice"');
    expect(html).toContain('data-testid="bot-group-stop-bot-b1"');
    expect(html).toContain('data-testid="bot-group-stop-bot-b2"');
    expect(html).toContain('data-testid="bot-group-msg-author-2"');

    // Reply Mode picker + Mention chips + Handoff badge
    expect(html).toContain('data-testid="bot-group-reply-mode-trigger"');
    expect(html).toContain("默认 @Alice");
    expect(html).toContain('data-testid="bot-group-handoff-2"');
    expect(html).toContain('data-testid="bot-group-mention-chip-alice"');
    expect(html).toContain('data-testid="bot-group-mention-chip-bob"');
    expect(html).toContain("Reviewed! @bob please deploy");
  });

  it("renders Group Needs-You Approval/Ask Dock with options, custom reply input, and multi-ask switcher", () => {
    const detail = makeRichDetail({
      pending_asks: [
        {
          id: "ask-1",
          bot_id: "b1",
          bot_name: "Alice",
          bot_handle: "alice",
          terminal_id: "grp-term-b1",
          kind: "approval",
          question: "Deploy v2.4.0 to 10% canary traffic now?",
          options: ["Approve canary", "Hold for QA"],
          created_at: 1700000002000,
        },
        {
          id: "ask-2",
          bot_id: "b2",
          bot_name: "Bob",
          bot_handle: "bob",
          terminal_id: "grp-term-b2",
          kind: "question",
          question: "Should we enable verbose telemetry?",
          options: [],
          created_at: 1700000003000,
        },
      ],
    });
    odkQueryClient.setQueryData(odkQueryKeys.hubBotGroup("grp-1"), detail);

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionBotGroupChat, {
          groupId: "grp-1",
          agents: [
            makeAgent("b1", "Alice", "alice"),
            makeAgent("b2", "Bob", "bob"),
          ],
        }),
      }),
    );

    expect(html).toContain('data-testid="bot-group-approval-dock"');
    expect(html).toContain('data-testid="bot-group-ask-switcher"');
    expect(html).toContain("Alice · 等你拍板");
    expect(html).toContain("1/2");
    expect(html).toContain("Deploy v2.4.0 to 10% canary traffic now?");
    expect(html).toContain('data-testid="bot-group-ask-option-0"');
    expect(html).toContain("Approve canary");
    expect(html).toContain('data-testid="bot-group-ask-option-1"');
    expect(html).toContain("Hold for QA");
    expect(html).toContain('data-testid="bot-group-ask-input"');
    expect(html).toContain('data-testid="bot-group-ask-submit"');
  });
});
