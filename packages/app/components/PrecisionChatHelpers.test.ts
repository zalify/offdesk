import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  PrecisionChatHelpers,
  SwarmPopoverContent,
  activeHelpers,
  formatBoardPostTime,
  formatRelativeActivityTime,
  helpersLabel,
  sortBoardPostsNewestFirst,
  workingHelpers,
} from "./PrecisionChatHelpers.web";
import type { SwarmMemberInfo, SwarmOverview } from "@/lib/terminalTranscriptApi";

describe("PrecisionChatHelpers", () => {
  const now = 1_700_000_000_000;
  const sample: SwarmMemberInfo[] = [
    {
      name: "backend",
      conversation_id: "c-1",
      model: "gemini-3-pro",
      state: "working",
      task: "Implement Swarm overview endpoint",
      activity: "Running cargo test -p offdesk-hub",
      activity_at_ms: now - 12_000,
    },
    {
      name: "frontend",
      conversation_id: "c-2",
      model: "claude-opus-4-6",
      state: "working",
      task: "Upgrade live Swarm popover",
      activity: "Editing PrecisionChatHelpers.web.tsx",
      activity_at_ms: now - 120_000,
    },
    {
      name: "verifier",
      conversation_id: "c-3",
      state: "idle",
      task: "Wait for green builds",
    },
    {
      name: "old-helper",
      conversation_id: "c-4",
      state: "stopped",
    },
  ];

  const overview: SwarmOverview = {
    title: "Progress & Swarm Visibility",
    goal: "Surface live plan steps, latest tool action, and Swarm board updates.",
    recent_posts: [
      {
        seq: 1,
        agent: "coordinator",
        text: "Assigned backend and frontend workstreams.",
        time: "2026-12-27T11:40:00Z",
      },
      {
        seq: 2,
        agent: "backend",
        text: "Swarm overview JSON contract landed and tested.",
        time: "2026-12-27T11:45:00Z",
      },
    ],
  };

  it("counts working helpers first, then live idle helpers, ignoring stopped helpers", () => {
    expect(workingHelpers(sample)).toBe(2);
    expect(workingHelpers(undefined)).toBe(0);
    expect(helpersLabel(sample, true)).toBe("2 个帮手");
    expect(helpersLabel(sample, false)).toBe("2 helpers");
    const idleAndEnded = sample.slice(2);
    expect(helpersLabel(idleAndEnded, true)).toBe("1 个帮手");
    expect(helpersLabel(idleAndEnded, false)).toBe("1 helper");
    expect(activeHelpers(sample.slice(3))).toEqual([]);
  });

  it("keeps only live helpers (working before idle) and drops stopped history", () => {
    const live = activeHelpers([sample[2], sample[3], sample[0], sample[1]]);
    expect(live.map((m) => m.name)).toEqual(["backend", "frontend", "verifier"]);
  });

  it("formats relative activity times and board timestamps cleanly", () => {
    expect(formatRelativeActivityTime(now - 12_000, now, false)).toBe("12s ago");
    expect(formatRelativeActivityTime(now - 120_000, now, false)).toBe("2m ago");
    expect(formatRelativeActivityTime(now - 12_000, now, true)).toBe("12秒前");
    expect(formatRelativeActivityTime(now - 120_000, now, true)).toBe("2分钟前");
    expect(formatRelativeActivityTime(null, now, false)).toBeNull();
    expect(formatBoardPostTime("2026-12-27T11:45:00Z")).toBe("11:45");
    expect(formatBoardPostTime("09:12")).toBe("09:12");
  });

  it("renders Swarm header title/goal and member task, live activity, and relative times", () => {
    const html = renderToStaticMarkup(
      createElement(SwarmPopoverContent, {
        live: activeHelpers(sample),
        overview,
        isZh: false,
        initialTab: "members",
        nowMs: now,
      }),
    );

    expect(html).toContain('data-testid="chat-swarm-title"');
    expect(html).toContain("Progress &amp; Swarm Visibility");
    expect(html).toContain('data-testid="chat-swarm-goal"');
    expect(html).toContain("Surface live plan steps");
    expect(html).toContain('data-testid="chat-swarm-tab-members"');
    expect(html).toContain("Board (2)");
    expect(html).toContain('data-testid="chat-helper-task-backend"');
    expect(html).toContain("Implement Swarm overview endpoint");
    expect(html).toContain('data-testid="chat-helper-activity-backend"');
    expect(html).toContain("Running cargo test -p offdesk-hub");
    expect(html).toContain("12s ago");
    expect(html).toContain("2m ago");
  });

  it("renders Swarm board recent_posts newest-first with #seq, @agent, time, and text", () => {
    expect(sortBoardPostsNewestFirst(overview.recent_posts).map((p) => p.seq)).toEqual([2, 1]);

    const html = renderToStaticMarkup(
      createElement(SwarmPopoverContent, {
        live: activeHelpers(sample),
        overview,
        isZh: true,
        initialTab: "board",
        nowMs: now,
      }),
    );

    expect(html).toContain('data-testid="chat-swarm-board"');
    expect(html).toContain("动态 (2)");
    const pos2 = html.indexOf('data-testid="chat-swarm-post-2"');
    const pos1 = html.indexOf('data-testid="chat-swarm-post-1"');
    expect(pos2).toBeGreaterThan(-1);
    expect(pos1).toBeGreaterThan(pos2);
    expect(html).toContain("#2");
    expect(html).toContain("@backend");
    expect(html).toContain("11:45");
    expect(html).toContain("Swarm overview JSON contract landed and tested.");
  });

  it("renders cleanly when all live helpers are idle with board posts, and returns null with no live helpers", () => {
    const idleOnly = sample.filter((m) => m.state === "idle");
    const idleHtml = renderToStaticMarkup(
      createElement(PrecisionChatHelpers, {
        members: idleOnly,
        overview,
        isZh: false,
      }),
    );
    expect(idleHtml).toContain('data-testid="chat-helpers"');
    expect(idleHtml).toContain("1 helper");

    const stoppedOnly = sample.filter((m) => m.state === "stopped");
    const emptyHtml = renderToStaticMarkup(
      createElement(PrecisionChatHelpers, {
        members: stoppedOnly,
        overview,
        isZh: false,
      }),
    );
    expect(emptyHtml).toBe("");
  });
});
