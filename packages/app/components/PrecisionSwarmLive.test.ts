import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Sheet } from "@/components/odk-ui";
import {
  BackgroundWorkDrawerContent,
  BackgroundWorkPopoverContent,
  PrecisionBackgroundWorkTrigger,
  SwarmBoardDrawerContent,
  SwarmLiveTicker,
  collectSwarmBoardFilterAgents,
  filterSwarmBoardPosts,
  formatSwarmElapsed,
  hasBackgroundWorkContent,
  hasSwarmTickerContent,
  normalizeSwarmPlanThreads,
  parseSwarmPostSegments,
  summarizeBackgroundWorkKinds,
  summarizeBackgroundWorkStatuses,
  summarizeSwarmCounts,
} from "./PrecisionSwarmLive.web";
import type {
  BackgroundWorkItem,
  SwarmMemberInfo,
  SwarmOverview,
} from "@/lib/terminalTranscriptApi";
import {
  extractBackgroundWorkFromEvent,
  extractLatestBackgroundWorkFromEvents,
  reconcileBackgroundWorkFromSessionView,
} from "@/lib/usePrecisionTranscripts";

describe("PrecisionSwarmLive (Live Ticker + Swarm Board & Background Work Drawers)", () => {
  const now = 1_735_000_100_000;

  const members: SwarmMemberInfo[] = [
    {
      name: "backend-rust",
      conversation_id: "c-1",
      model: "gemini-3.1-pro",
      state: "working",
      task: "Wire BackgroundWork protocol & Hub persistence",
      activity: "cargo test -p offdesk-hub",
      activity_at_ms: now - 42_000,
    },
    {
      name: "ux-builder",
      conversation_id: "c-2",
      model: "claude-opus-4-6",
      state: "working",
      task: "Build Live Ticker & Board Drawer",
      activity: "Editing PrecisionSwarmLive.web.tsx",
      activity_at_ms: now - 135_000,
    },
    {
      name: "verifier",
      conversation_id: "c-3",
      model: "gemini-3-flash",
      state: "idle",
      task: "Wait for [done] handoff",
    },
    {
      name: "old-scout",
      conversation_id: "c-4",
      state: "stopped",
    },
  ];

  const overview: SwarmOverview = {
    title: "Swarm UX",
    goal: "Surface live 2-line Swarm ticker and interactive Board Drawer.",
    threads: [
      { title: "Protocol & Hub wire", status: "done", owner: "backend-rust" },
      { title: "Live Ticker & Drawer UI", status: "in_progress", owner: "ux-builder" },
      { title: "Final verification", status: "pending", owner: "verifier" },
    ],
    recent_posts: [
      {
        seq: 1,
        agent: "coordinator",
        text: "@all Goal is Swarm live UX. @backend-rust owns protocol, @ux-builder owns UI.",
        time: "2026-12-27T11:40:00Z",
      },
      {
        seq: 2,
        agent: "backend-rust",
        text: "@verifier [done] Protocol & Hub landed per #1. Contact dev@example.com if needed.",
        time: "2026-12-27T11:45:00Z",
      },
      {
        seq: 3,
        agent: "ux-builder",
        text: "@coordinator Building ticker + drawer now.",
        time: "2026-12-27T11:48:00Z",
      },
    ],
  };

  const bgItems: BackgroundWorkItem[] = [
    {
      id: "sub-1",
      kind: "subagent",
      label: "Audit auth routes",
      status: "running",
      started_at_ms: now - 42_000,
      detail: "Inspecting JWT verification paths",
    },
    {
      id: "sub-2",
      kind: "subagent",
      label: "Check SQL indexes",
      status: "running",
      started_at_ms: now - 18_000,
      detail: "Scanning migration v12",
    },
    {
      id: "task-1",
      kind: "task",
      label: "pnpm test",
      status: "running",
      started_at_ms: now - 65_000,
      detail: "Running vitest suite",
    },
    {
      id: "cron-1",
      kind: "cron",
      label: "CI status watcher",
      status: "idle",
      detail: "Every 5m",
    },
  ];

  it("formats elapsed durations, member counts, and parses @mentions / [done] / #seq cleanly", () => {
    expect(formatSwarmElapsed(now - 42_000, now)).toBe("42s");
    expect(formatSwarmElapsed(now - 135_000, now)).toBe("2m 15s");
    expect(formatSwarmElapsed(now - 3_900_000, now)).toBe("1h 05m");
    expect(formatSwarmElapsed(null, now)).toBeNull();

    expect(summarizeSwarmCounts(members, false)).toBe("2 working · 1 waiting");
    expect(summarizeSwarmCounts(members, true)).toBe("2 工作中 · 1 等待中");

    const tokens = parseSwarmPostSegments(overview.recent_posts![1].text);
    expect(tokens).toEqual([
      { kind: "mention", handle: "verifier", raw: "@verifier" },
      { kind: "text", value: " " },
      { kind: "done-tag", value: "[done]" },
      { kind: "text", value: " Protocol & Hub landed per " },
      { kind: "seq-ref", seq: 1, raw: "#1" },
      { kind: "text", value: ". Contact dev@example.com if needed." },
    ]);
  });

  it("computes plan thread progress and filters board posts by authored or mentioned member", () => {
    const plan = normalizeSwarmPlanThreads(overview);
    expect(plan.completed).toBe(1);
    expect(plan.total).toBe(3);
    expect(plan.pct).toBe(33);

    const filterOpts = collectSwarmBoardFilterAgents(members, overview.recent_posts);
    expect(filterOpts.map((o) => o.name)).toContain("coordinator");
    expect(filterOpts.map((o) => o.name)).toContain("backend-rust");
    expect(filterOpts.map((o) => o.name)).toContain("verifier");

    // Chronological order by default (#1, #2, #3)
    expect(
      filterSwarmBoardPosts(overview.recent_posts, null, "chronological").map(
        (p) => p.seq,
      ),
    ).toEqual([1, 2, 3]);

    // Filtering by `verifier` includes #1 (via @all) and #2 (via @verifier), excludes #3
    expect(
      filterSwarmBoardPosts(overview.recent_posts, "verifier", "chronological").map(
        (p) => p.seq,
      ),
    ).toEqual([1, 2]);
  });

  it("renders the compact 1-line docked SwarmLiveTicker with title, latest #seq board post, and counts", () => {
    expect(hasSwarmTickerContent(members, overview)).toBe(true);
    expect(hasSwarmTickerContent([], null)).toBe(false);

    const html = renderToStaticMarkup(
      createElement(SwarmLiveTicker, {
        members,
        overview,
        withSeat: true,
        isZh: false,
        onOpenBoard: () => {},
        nowMs: now,
      }),
    );

    expect(html).toContain('data-testid="swarm-live-ticker"');
    expect(html).toContain("Swarm(Swarm UX)");
    expect(html).toContain("#3");
    expect(html).toContain("ux-builder:");
    expect(html).toContain("Building ticker + drawer now.");
    expect(html).toContain("2 working · 1 waiting");
    expect(html).toContain("border-b");
  });

  it("renders SwarmBoardDrawerContent with Goal, Threads progress, member filter pills, @mention highlighting, and Roster", () => {
    const boardHtml = renderToStaticMarkup(
      createElement(
        Sheet,
        { open: true },
        createElement(SwarmBoardDrawerContent, {
          members,
          overview,
          backgroundWork: bgItems,
          isZh: false,
          initialTab: "board",
          nowMs: now,
        }),
      ),
    );

    expect(boardHtml).toContain('data-testid="swarm-drawer-title"');
    expect(boardHtml).toContain("Swarm(Swarm UX)");
    expect(boardHtml).toContain('data-testid="swarm-drawer-goal"');
    expect(boardHtml).toContain('data-testid="swarm-drawer-plan"');
    expect(boardHtml).toContain("1/3 (33%)");
    expect(boardHtml).toContain('data-testid="swarm-drawer-filter-pills"');
    expect(boardHtml).toContain('data-testid="swarm-filter-pill-backend-rust"');
    expect(boardHtml).toContain('data-testid="swarm-mention-verifier"');
    expect(boardHtml).toContain("[done]");
    expect(boardHtml).toContain('data-testid="swarm-drawer-tab-background"');

    // Chronological order: #1 appears before #3
    expect(boardHtml.indexOf('data-testid="swarm-drawer-post-1"')).toBeLessThan(
      boardHtml.indexOf('data-testid="swarm-drawer-post-3"'),
    );

    const rosterHtml = renderToStaticMarkup(
      createElement(
        Sheet,
        { open: true },
        createElement(SwarmBoardDrawerContent, {
          members,
          overview,
          isZh: true,
          initialTab: "roster",
          nowMs: now,
        }),
      ),
    );
    expect(rosterHtml).toContain('data-testid="swarm-drawer-roster"');
    expect(rosterHtml).toContain('data-testid="swarm-roster-member-backend-rust"');
    expect(rosterHtml).toContain("gemini-3.1-pro");
    expect(rosterHtml).toContain("工作中");
    expect(rosterHtml).toContain("等待中");
  });

  it("renders unified BackgroundWork seat trigger, popover, docked strip, and drawer cleanly", () => {
    expect(hasBackgroundWorkContent(bgItems)).toBe(true);
    expect(summarizeBackgroundWorkKinds(bgItems, false)).toBe(
      "2 subagents · 1 background task · 1 cron",
    );
    expect(summarizeBackgroundWorkStatuses(bgItems, false)).toBe(
      "3 running · 1 idle",
    );

    // Compact trigger embedded inside PrecisionChatSeat while working
    const seatTriggerHtml = renderToStaticMarkup(
      createElement(PrecisionBackgroundWorkTrigger, {
        items: bgItems,
        isZh: false,
        onOpenDrawer: () => {},
        nowMs: now,
      }),
    );
    expect(seatTriggerHtml).toContain('data-testid="chat-bg-work-trigger"');
    expect(seatTriggerHtml).toContain("4 background tasks");

    const singleKindTriggerHtml = renderToStaticMarkup(
      createElement(PrecisionBackgroundWorkTrigger, {
        items: bgItems.slice(0, 2),
        isZh: false,
        onOpenDrawer: () => {},
        nowMs: now,
      }),
    );
    expect(singleKindTriggerHtml).toContain("2 subagents");

    const popoverHtml = renderToStaticMarkup(
      createElement(BackgroundWorkPopoverContent, {
        items: bgItems,
        isZh: false,
        nowMs: now,
        onOpenDrawer: () => {},
      }),
    );
    expect(popoverHtml).toContain('data-testid="chat-bg-work-popover"');
    expect(popoverHtml).toContain("3 running · 1 idle");
    expect(popoverHtml).toContain("pnpm test");
    expect(popoverHtml).toContain("Audit auth routes");
    expect(popoverHtml).toContain('data-testid="chat-bg-work-open-drawer"');

    // Compact 1-line docked strip when main turn is idle; anchors on longest-running task (`pnpm test`, 1m 5s)
    const tickerHtml = renderToStaticMarkup(
      createElement(SwarmLiveTicker, {
        members: [],
        overview: null,
        backgroundWork: bgItems,
        isZh: false,
        onOpenBoard: () => {},
        nowMs: now,
      }),
    );
    expect(tickerHtml).toContain('data-testid="background-work-ticker"');
    expect(tickerHtml).toContain("2 subagents · 1 background task · 1 cron");
    expect(tickerHtml).toContain("pnpm test");
    expect(tickerHtml).toContain("1m 5s");
    expect(tickerHtml).not.toContain("BG Task");

    // Suppresses distracting `0s` on brand-new items
    const zeroSecHtml = renderToStaticMarkup(
      createElement(SwarmLiveTicker, {
        members: [],
        overview: null,
        backgroundWork: [
          {
            id: "fresh-1",
            kind: "task",
            label: "Building bundle",
            status: "running",
            started_at_ms: now,
          },
        ],
        isZh: false,
        onOpenBoard: () => {},
        nowMs: now,
      }),
    );
    expect(zeroSecHtml).toContain("1 background task");
    expect(zeroSecHtml).toContain("Building bundle");
    expect(zeroSecHtml).not.toContain('data-testid="background-work-ticker-elapsed"');

    const drawerHtml = renderToStaticMarkup(
      createElement(
        Sheet,
        { open: true },
        createElement(BackgroundWorkDrawerContent, {
          items: bgItems,
          isZh: false,
          nowMs: now,
        }),
      ),
    );
    expect(drawerHtml).toContain('data-testid="background-work-drawer-title"');
    expect(drawerHtml).toContain("Background Work");
    expect(drawerHtml).toContain('data-testid="bg-filter-pill-subagent"');
    expect(drawerHtml).toContain('data-testid="bg-filter-pill-task"');
    expect(drawerHtml).toContain('data-testid="bg-filter-pill-cron"');
    expect(drawerHtml).toContain('data-testid="background-work-item-sub-1"');
    expect(drawerHtml).toContain("Inspecting JWT verification paths");
    expect(drawerHtml).toContain("42s");
  });

  it("extracts unified background_work snapshots from live events and ordered event logs", () => {
    expect(extractBackgroundWorkFromEvent({ type: "turn_ended" })).toBeNull();
    const parsed = extractBackgroundWorkFromEvent({
      type: "background_work",
      items: [
        {
          id: "t-1",
          kind: "thread",
          label: "Codex child worker",
          status: "running",
          started_at_ms: now - 5_000,
          detail: "Applying patch",
        },
        { id: "", kind: "task", label: "invalid", status: "running" },
      ],
    });
    expect(parsed).toHaveLength(1);
    expect(parsed![0]).toMatchObject({
      id: "t-1",
      kind: "thread",
      label: "Codex child worker",
      status: "running",
      detail: "Applying patch",
    });

    const latest = extractLatestBackgroundWorkFromEvents([
      {
        seq: 1,
        event: {
          type: "background_work",
          items: [{ id: "a", kind: "task", label: "First", status: "running" }],
        },
      },
      { seq: 2, event: { type: "agent_message_chunk", text: "hi" } },
      {
        seq: 3,
        event: {
          type: "background_work",
          items: [{ id: "a", kind: "task", label: "First", status: "completed" }],
        },
      },
    ]);
    expect(latest).toEqual([
      { id: "a", kind: "task", label: "First", status: "completed" },
    ]);

    // Fenced sessionView reconciliation:
    // 1. Newer live WS snapshot (updated after requestStartedAtMs) is never clobbered
    expect(
      reconcileBackgroundWorkFromSessionView({
        currentUpdatedAtMs: now + 500,
        requestStartedAtMs: now,
        isStructured: true,
        found: true,
        items: undefined,
      }),
    ).toEqual({ action: "skip" });

    // 2. Omitted/empty background_work on a found structured sessionView clears stale items
    expect(
      reconcileBackgroundWorkFromSessionView({
        currentUpdatedAtMs: now - 1000,
        requestStartedAtMs: now,
        isStructured: true,
        found: true,
        items: undefined,
      }),
    ).toEqual({ action: "clear" });

    // 3. Non-empty background_work sets the items
    expect(
      reconcileBackgroundWorkFromSessionView({
        currentUpdatedAtMs: now - 1000,
        requestStartedAtMs: now,
        isStructured: true,
        found: true,
        items: bgItems,
      }),
    ).toEqual({ action: "set", items: bgItems });
  });
});
