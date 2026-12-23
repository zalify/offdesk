import { describe, expect, it } from "vitest";

import {
  actorLabel,
  ageLabel,
  botAvatarColor,
  botInitial,
  botStatus,
  ownerAttention,
  splitTeam,
  buildStatusPatch,
  deliveryStatusCopy,
  eventSummary,
  groupLedgerItems,
  isUndelivered,
  latestReviewEvidence,
  requestedByLabel,
  reviewDecisionNote,
  needsYouSpaceArg,
  ownerStatusTargets,
  requiredInputFor,
  scopeFor,
  spaceScopeQuery,
  staleLabel,
} from "./botsModel";
import type { WorkItem } from "./terminalBotsApi";

function item(over: Partial<WorkItem> & { number: number }): WorkItem {
  return {
    id: `id-${over.number}`,
    space_id: null,
    bot_id: "b1",
    title: `item ${over.number}`,
    body: "",
    done_means: "",
    status: "working",
    waiting_on: "",
    close_note: "",
    canceled_by_owner: false,
    created_at: 1000,
    updated_at: 1000,
    closed_at: null,
    stale: false,
    waited_days: 0,
    ...over,
  };
}

describe("space scope", () => {
  it("picks the scope from the current Space and the all toggle", () => {
    expect(scopeFor("s1", false)).toEqual({ kind: "space", id: "s1" });
    expect(scopeFor(null, false)).toEqual({ kind: "default" });
    expect(scopeFor("s1", true)).toEqual({ kind: "all" });
  });

  it("builds list query strings", () => {
    expect(spaceScopeQuery({ kind: "all" })).toBe("");
    expect(spaceScopeQuery({ kind: "default" })).toBe("?unscoped=true");
    expect(spaceScopeQuery({ kind: "space", id: "a b" })).toBe("?space_id=a%20b");
    expect(
      spaceScopeQuery({ kind: "space", id: "s1" }, { bot_id: "b1", include_closed: "true", x: undefined }),
    ).toBe("?space_id=s1&bot_id=b1&include_closed=true");
    expect(spaceScopeQuery({ kind: "all" }, { bot_id: "b1" })).toBe("?bot_id=b1");
  });

  it("maps to the Needs-you argument", () => {
    expect(needsYouSpaceArg({ kind: "all" })).toBeUndefined();
    expect(needsYouSpaceArg({ kind: "default" })).toBe("default");
    expect(needsYouSpaceArg({ kind: "space", id: "s1" })).toBe("s1");
  });
});

describe("avatars", () => {
  it("derives a stable color per name, ignoring case and padding", () => {
    expect(botAvatarColor("Ada")).toBe(botAvatarColor("  ada "));
    expect(botAvatarColor("Ada")).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("uses the first character as the initial", () => {
    expect(botInitial("ada")).toBe("A");
    expect(botInitial("  后端")).toBe("后");
    expect(botInitial("")).toBe("?");
  });
});

describe("delivery status copy", () => {
  it("explains held and failed deliveries", () => {
    expect(deliveryStatusCopy("held_typing")).toBe("已回答，等终端空闲后送达");
    expect(deliveryStatusCopy("pending")).toBe("已回答，等终端空闲后送达");
    expect(deliveryStatusCopy("held_no_agent")).toBe("终端里没有 agent，暂未送达");
    expect(deliveryStatusCopy("held_waking")).toBe("正在唤醒 Bot，就绪后自动送达");
    expect(deliveryStatusCopy("held_confirmation")).toContain("确认");
    expect(deliveryStatusCopy("failed")).toContain("送达失败");
  });

  it("says nothing once delivered or before an answer", () => {
    expect(deliveryStatusCopy("delivered")).toBeNull();
    expect(deliveryStatusCopy(null)).toBeNull();
    expect(isUndelivered("held_no_agent")).toBe(true);
    expect(isUndelivered("held_waking")).toBe(true);
    expect(isUndelivered("delivered")).toBe(false);
    expect(isUndelivered(undefined)).toBe(false);
  });
});

describe("groupLedgerItems", () => {
  it("orders sections and puts stale, then longest-quiet items first", () => {
    const groups = groupLedgerItems([
      item({ number: 1, status: "working", updated_at: 300 }),
      item({ number: 2, status: "working", updated_at: 100 }),
      item({ number: 3, status: "working", updated_at: 500, stale: true }),
      item({ number: 4, status: "needs_you" }),
      item({ number: 5, status: "waiting", waiting_on: "CI" }),
      item({ number: 6, status: "review" }),
      item({ number: 7, status: "planned" }),
    ]);
    expect(groups.map((g) => g.label)).toEqual([
      "需要你",
      "进行中",
      "等外部",
      "待审核",
      "未开始",
      "最近完成",
    ]);
    expect(groups[1].items.map((i) => i.number)).toEqual([3, 2, 1]);
    expect(groups[0].items.map((i) => i.number)).toEqual([4]);
    expect(groups[5].items).toEqual([]);
  });

  it("lists closed items newest first and caps them", () => {
    const closed = Array.from({ length: 25 }, (_, n) =>
      item({ number: n + 1, status: n % 2 ? "done" : "canceled", closed_at: 1000 + n }),
    );
    const last = groupLedgerItems(closed)[5].items;
    expect(last).toHaveLength(20);
    expect(last[0].number).toBe(25);
  });
});

describe("labels", () => {
  it("formats stale and age", () => {
    expect(staleLabel(4)).toBe("等了 4 天");
    expect(staleLabel(0)).toBe("等了 1 天");
    const now = 10_000_000_000;
    expect(ageLabel(now - 5_000, now)).toBe("刚刚");
    expect(ageLabel(now - 5 * 60_000, now)).toBe("5 分钟");
    expect(ageLabel(now - 3 * 3_600_000, now)).toBe("3 小时");
    expect(ageLabel(now - 2 * 86_400_000, now)).toBe("2 天");
  });

  it("names actors", () => {
    const bots = new Map([["b1", { name: "Ada" }]]);
    expect(actorLabel({ actor_kind: "owner", actor_ref: null }, bots)).toBe("用户");
    expect(actorLabel({ actor_kind: "system", actor_ref: null }, bots)).toBe("系统");
    expect(actorLabel({ actor_kind: "bot", actor_ref: "b1" }, bots)).toBe("Ada");
    expect(actorLabel({ actor_kind: "bot", actor_ref: "gone" }, bots)).toBe("Bot");
  });

  it("summarizes event payloads", () => {
    expect(eventSummary({ kind: "made", payload: { title: "T", status: "working" } })).toBe("创建：T");
    expect(
      eventSummary({ kind: "status", payload: { from: "waiting", to: "working" } }),
    ).toBe("等外部 → 进行中");
    expect(
      eventSummary({ kind: "status", payload: { from: "working", to: "waiting", waiting_on: "CI" } }),
    ).toBe("进行中 → 等外部（等：CI）");
    expect(eventSummary({ kind: "answered", payload: { question: "Q?", answer: "A" } })).toBe(
      "回答「Q?」：A",
    );
    expect(eventSummary({ kind: "commented", payload: { text: "hi" } })).toBe("hi");
    expect(eventSummary({ kind: "mystery", payload: null })).toBe("mystery");
  });
});

describe("owner status changes", () => {
  it("requires an input for waiting, done and canceled", () => {
    expect(requiredInputFor("waiting")).toBe("waiting_on");
    expect(requiredInputFor("done")).toBe("note");
    expect(requiredInputFor("canceled")).toBe("reason");
    expect(requiredInputFor("working")).toBeNull();
  });

  it("builds the patch only when the required input is present", () => {
    expect(buildStatusPatch("waiting", " ")).toBeNull();
    expect(buildStatusPatch("waiting", " CI ")).toEqual({ status: "waiting", waiting_on: "CI" });
    expect(buildStatusPatch("done", "shipped")).toEqual({ status: "done", note: "shipped" });
    expect(buildStatusPatch("canceled", "")).toBeNull();
    expect(buildStatusPatch("working", "")).toEqual({ status: "working" });
  });

  it("never offers the current status", () => {
    expect(ownerStatusTargets("working")).not.toContain("working");
    expect(ownerStatusTargets("needs_you")).toContain("working");
  });
});

describe("botStatus", () => {
  it("is offline when unreachable, even with asks", () => {
    expect(botStatus({ reachable: false, open_asks: 2 })?.key).toBe("offline");
  });
  it("is waiting for open asks or a waiting run", () => {
    expect(botStatus({ reachable: true, open_asks: 1 })?.label).toBe("等你");
    expect(botStatus({ run_status: "waiting" })?.key).toBe("waiting");
  });
  it("uses run status only when hooks are reporting", () => {
    expect(botStatus({ run_reporting: true, run_status: "working" })?.label).toBe("在做");
    expect(botStatus({ run_reporting: true, run_status: "starting" })?.key).toBe("working");
    expect(botStatus({ run_reporting: true, run_status: "idle" })?.label).toBe("空闲");
    expect(botStatus({ run_reporting: false, run_status: "working", agent_present: true })?.key).toBe("running");
  });
  it("says 启动中 for a launched agent not seen yet, never 无 agent", () => {
    expect(botStatus({ run_status: "starting", agent_present: false })?.label).toBe("启动中");
  });
  it("falls back to agent presence", () => {
    expect(botStatus({ agent_present: true })?.label).toBe("运行中");
    expect(botStatus({ agent_present: false })?.label).toBe("无 agent");
  });
  it("shows no chip when the hub gave nothing", () => {
    expect(botStatus({})).toBeNull();
  });
  it("says 断线 when the machine is offline, ahead of everything", () => {
    expect(
      botStatus({ machine_online: false, reachable: false, open_asks: 1, stuck_reason: "run_error" })?.key,
    ).toBe("disconnected");
    expect(botStatus({ machine_online: false })?.label).toBe("断线");
  });
  it("says 离线 for a gone terminal on an online machine", () => {
    expect(botStatus({ machine_online: true, reachable: false, open_asks: 1 })?.key).toBe("offline");
  });
  it("puts 等你 ahead of 卡住, and 卡住 ahead of 在做/空闲", () => {
    expect(botStatus({ machine_online: true, reachable: true, open_asks: 1, stuck_reason: "stale_item" })?.key).toBe(
      "waiting",
    );
    const stuck = botStatus({
      machine_online: true,
      reachable: true,
      stuck_reason: "stale_item",
      run_reporting: true,
      run_status: "working",
    });
    expect(stuck).toEqual({ key: "stuck", label: "卡住", detail: "有事项超过 24 小时没有进展" });
    expect(botStatus({ stuck_reason: "run_error", run_reporting: true, run_status: "idle" })).toEqual({
      key: "stuck",
      label: "卡住",
      detail: "上次运行出错",
    });
  });
  it("is not stuck when stuck_reason is null", () => {
    expect(botStatus({ stuck_reason: null, run_reporting: true, run_status: "idle" })?.key).toBe("idle");
  });
  it("orders hibernation states between disconnected and offline", () => {
    expect(
      botStatus({ machine_online: false, reachable: false, sleep_state: "hibernated" })?.key,
    ).toBe("disconnected");
    expect(
      botStatus({ machine_online: false, reachable: false, sleep_state: "waking" })?.key,
    ).toBe("disconnected");
    expect(
      botStatus({ machine_online: true, reachable: false, sleep_state: "waking", open_asks: 1 }),
    ).toEqual({ key: "waking", label: "唤醒中", detail: "正在恢复终端与会话…" });
    expect(
      botStatus({ machine_online: true, reachable: false, sleep_state: "hibernated", open_asks: 1 }),
    ).toEqual({ key: "hibernated", label: "休眠", detail: "空闲休眠中，发消息或打开终端自动唤醒" });
    expect(
      botStatus({ machine_online: true, reachable: true, sleep_state: "hibernating" })?.key,
    ).toBe("hibernated");
    expect(
      botStatus({ machine_online: true, reachable: false, sleep_state: "wake_failed" }),
    ).toEqual({ key: "wake_failed", label: "唤醒失败", detail: "自动唤醒超时，点击重试或查看终端" });
    expect(
      botStatus({ machine_online: true, reachable: false, sleep_state: "active" })?.key,
    ).toBe("offline");
  });
});

describe("splitTeam", () => {
  it("pins the manager and sorts members", () => {
    const mk = (name: string, is_manager = false) => ({ name, is_manager }) as never;
    const { manager, members } = splitTeam([mk("b"), mk("boss", true), mk("a")]);
    expect((manager as { name: string }).name).toBe("boss");
    expect(members.map((m) => m.name)).toEqual(["a", "b"]);
    expect(splitTeam([mk("a")]).manager).toBeNull();
  });
});

describe("delegation review", () => {
  it("reads the latest review evidence from the event log", () => {
    expect(latestReviewEvidence([{ kind: "made", seq: 1, payload: {} }])).toBeNull();
    const events = [
      { kind: "review", seq: 3, payload: { pr: "https://example.com/pr/2", note: "again" } },
      { kind: "review", seq: 1, payload: { diff: "+old" } },
      { kind: "status", seq: 2, payload: {} },
    ];
    expect(latestReviewEvidence(events)).toEqual({ pr: "https://example.com/pr/2", diff: "", note: "again" });
    expect(latestReviewEvidence([{ kind: "review", seq: 1, payload: { diff: "+x" } }])).toEqual({
      pr: "",
      diff: "+x",
      note: "",
    });
  });

  it("summarizes a review event", () => {
    expect(eventSummary({ kind: "review", payload: { pr: "https://e.com/1", note: "ok" } })).toBe(
      "交回审核：PR https://e.com/1（ok）",
    );
    expect(eventSummary({ kind: "review", payload: { diff: "+x" } })).toBe("交回审核：附了 diff");
    expect(eventSummary({ kind: "review", payload: { note: "done" } })).toBe("交回审核（done）");
  });

  it("labels the requester Bot", () => {
    expect(requestedByLabel({ requested_by_bot_id: null })).toBeNull();
    expect(requestedByLabel({})).toBeNull();
    expect(requestedByLabel({ requested_by_bot_id: "b2", requested_by_name: "经理" })).toBe("@经理 交办");
    expect(requestedByLabel({ requested_by_bot_id: "b2", requested_by_handle: "boss" })).toBe("@boss 交办");
    expect(requestedByLabel({ requested_by_bot_id: "b2" })).toBe("其他 Bot 交办");
  });

  it("needs a note to reject but defaults one for accept", () => {
    expect(reviewDecisionNote("accept", "  ")).toBe("通过");
    expect(reviewDecisionNote("accept", " ok ")).toBe("ok");
    expect(reviewDecisionNote("reject", " ")).toBeNull();
    expect(reviewDecisionNote("reject", "add a test")).toBe("add a test");
  });
});

describe("ownerAttention", () => {
  it("counts Bots that need the owner, then unread ones, across Spaces; skips archived", () => {
    expect(
      ownerAttention([
        { open_asks: 2 },
        { run_status: "waiting", unread: true },
        { unread: true },
        { open_asks: 1, archived_at: 9 },
        {},
      ]),
    ).toEqual({ waiting: 2, unread: 1 });
    expect(ownerAttention([])).toEqual({ waiting: 0, unread: 0 });
  });
});
