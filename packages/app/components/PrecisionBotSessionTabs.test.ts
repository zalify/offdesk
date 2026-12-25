import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  buildBotSessionTabs,
  PrecisionBotSessionTabs,
} from "./PrecisionBotSessionTabs.web";

function makeThread(
  id: string,
  title: string,
  updatedAt: number,
): LocalAgentTaskRecord {
  return {
    id,
    ref: id,
    title,
    status: "in-progress",
    agentKind: "claude",
    machineId: "m1",
    cwd: "/tmp",
    updatedAt,
    createdAt: updatedAt,
  } as LocalAgentTaskRecord;
}

describe("buildBotSessionTabs", () => {
  it("puts primary session first as 主聊天/Main and follows with ordered sub-sessions", () => {
    const agent = {
      terminalId: "t-main",
      name: "Ops Bot",
      sessionIds: ["t-main", "t-sub-2", "t-sub-1"],
      sessionTaskRefs: { "t-sub-2": "OFF-102" },
      sessionStatuses: {
        "t-main": "idle" as const,
        "t-sub-1": "working" as const,
        "t-sub-2": "waiting" as const,
      },
    };
    const bot = {
      sessions: [
        { terminal_id: "t-sub-2", task_ref: "OFF-102", created_at: 200 },
        { terminal_id: "t-sub-1", created_at: 100, title: "Fix CI build" },
      ],
    };
    const threads = [
      makeThread("t-main", "Ops Bot", 300),
      makeThread("t-sub-1", "Fix CI build", 150),
      makeThread("t-sub-2", "Ops Bot", 250),
    ];

    const tabsZh = buildBotSessionTabs({
      agent,
      bot,
      threads,
      isZh: true,
    });
    expect(tabsZh).toEqual([
      { terminalId: "t-main", label: "主对话", isPrimary: true, tone: null },
      {
        terminalId: "t-sub-1",
        label: "Fix CI build",
        isPrimary: false,
        tone: "run",
      },
      {
        terminalId: "t-sub-2",
        label: "OFF-102",
        isPrimary: false,
        tone: "wa",
      },
    ]);

    const tabsEn = buildBotSessionTabs({
      agent: { terminalId: "t-main", name: "Ops Bot", sessionIds: ["t-main"] },
      threads: [makeThread("t-main", "Ops Bot", 100)],
      isZh: false,
    });
    expect(tabsEn).toEqual([
      { terminalId: "t-main", label: "Main chat", isPrimary: true, tone: null },
    ]);
  });

  it("falls back to numbered sub-session labels when title matches bot name and no task ref", () => {
    const tabs = buildBotSessionTabs({
      agent: {
        terminalId: "t-main",
        name: "Helper",
        sessionIds: ["t-main", "t-sub-a"],
      },
      threads: [
        makeThread("t-main", "Helper", 100),
        makeThread("t-sub-a", "Helper", 200),
      ],
      isZh: true,
    });
    expect(tabs[1]?.label).toBe("对话 1");
  });

  it("allows closing EVERY clone tab including the primary tab when onDeleteSession is provided", () => {
    const html = renderToStaticMarkup(
      createElement(PrecisionBotSessionTabs, {
        tabs: [
          { terminalId: "t-main", label: "主聊天", isPrimary: true, tone: null },
          { terminalId: "t-sub", label: "子会话 1", isPrimary: false, tone: "run" },
        ],
        activeTerminalId: "t-main",
        isZh: true,
        onSelectSession: () => {},
        onDeleteSession: () => {},
      }),
    );
    expect(html).toContain('data-testid="precision-bot-session-delete-t-main"');
    expect(html).toContain('data-testid="precision-bot-session-delete-t-sub"');
  });
});
