import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";
import {
  filterAgentsForFocusMode,
  partitionCompactAgentThreads,
  pickNextAttentionThread,
  resolvePinnedThreadEntries,
  summarizeAttentionTargets,
} from "./pinnedUnreadFocus";

let refSeq = 1;
const mkThread = (id: string, title: string, updatedAt = 1000): LocalAgentTaskRecord => ({
  id,
  ref: `ODK-${refSeq++}`,
  title,
  cwd: "/work",
  machineId: "m1",
  agentKind: "antigravity",
  status: "in-progress",
  createdAt: 100,
  updatedAt,
});

const mkAgent = (
  id: string,
  name: string,
  terminalId: string,
  over: Partial<PrecisionAgentMember> = {},
): PrecisionAgentMember => ({
  id,
  name,
  terminalId,
  machineId: "m1",
  status: "idle",
  ...over,
});

describe("pinnedUnreadFocus", () => {
  it("resolves pinned entries with unread & waiting states and prioritizes pinned unread in next-attention jump", () => {
    const tMain = mkThread("t1", "主线", 5000);
    const tPinUnread = mkThread("t2", "催款跟进", 6000);
    const tOtherWait = mkThread("t3", "客服", 9000);
    const agents = [
      mkAgent("a1", "webmux", "t1", { status: "working" }),
      mkAgent("a2", "催款跟进", "t2", { status: "idle", unread: true }),
      mkAgent("a3", "客服", "t3", { status: "waiting", waitingCount: 1 }),
    ];

    const entries = resolvePinnedThreadEntries({
      pinnedThreadIds: ["t1", "t2"],
      threads: [tMain, tPinUnread, tOtherWait],
      agents,
    });
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ label: "webmux · 主线", working: true, unread: false, dotTone: "run" });
    expect(entries[1]).toMatchObject({ label: "催款跟进", unread: true, dotTone: "idle" });

    // Pinned unread beats non-pinned waiting so main lines stay top-of-mind
    const next = pickNextAttentionThread({
      pinnedEntries: entries,
      agents,
      threads: [tMain, tPinUnread, tOtherWait],
      activeThreadId: "t1",
    });
    expect(next).toMatchObject({ thread: tPinUnread, kind: "unread", isPinned: true });

    // When already viewing t2, jumps to non-pinned waiting t3
    const next2 = pickNextAttentionThread({
      pinnedEntries: entries,
      agents,
      threads: [tMain, tPinUnread, tOtherWait],
      activeThreadId: "t2",
    });
    expect(next2).toMatchObject({ thread: tOtherWait, kind: "waiting", isPinned: false });

    const summary = summarizeAttentionTargets({
      pinnedEntries: entries,
      agents,
      threads: [tMain, tPinUnread, tOtherWait],
    });
    expect(summary).toEqual({
      total: 2,
      pinnedWaiting: 0,
      pinnedUnread: 1,
      otherWaiting: 1,
      otherUnread: 0,
    });
  });

  it("filters focus mode to pinned + unread + waiting agents with pinned main lines first", () => {
    const agents = [
      mkAgent("a1", "quiet-running", "t1", { status: "working" }),
      mkAgent("a2", "unread-bot", "t2", { unread: true }),
      mkAgent("a3", "pinned-bot", "t3", { status: "idle", sessionIds: ["t3-sub"] }),
      mkAgent("a4", "waiting-bot", "t4", { status: "waiting" }),
    ];

    const focused = filterAgentsForFocusMode({
      agents,
      pinnedThreadIds: ["t3-sub"],
    });
    expect(focused.map((a) => a.id)).toEqual(["a3", "a4", "a2"]);
  });

  it("partitions expanded mobile bot trees to primary + active/pinned + top 3 recent sessions", () => {
    const threads = Array.from({ length: 9 }, (_, i) =>
      mkThread(`t${i}`, `chat ${i}`, 10_000 - i * 1000),
    );
    const { visibleThreads, hiddenThreads } = partitionCompactAgentThreads({
      threads,
      primaryTerminalId: "t0",
      activeThreadId: "t1",
      pinnedThreadIds: ["t7"],
      maxVisible: 3,
    });
    // Keeps t0 (primary), t1 (active), t7 (pinned) -> 3 visible, 6 older folded
    expect(visibleThreads.map((t) => t.id)).toEqual(["t0", "t1", "t7"]);
    expect(hiddenThreads).toHaveLength(6);
  });
});
