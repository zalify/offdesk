import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { PrecisionStackedPanes } from "./PrecisionStackedPanes.web";

let seq = 1;
function makeThread(id: string, title: string): LocalAgentTaskRecord {
  const num = seq++;
  return {
    id,
    ref: `ODK-${num}`,
    title,
    machineId: "m1",
    cwd: "/tmp",
    agentKind: "claude",
    status: "in-progress",
    updatedAt: Date.now(),
    createdAt: Date.now(),
  };
}

describe("PrecisionStackedPanes", () => {
  it("renders clean 50/50 full-height panes without vertical spines when 2 panes are open", () => {
    const t1 = makeThread("t1", "总控");
    const t2 = makeThread("t2", "嘉顺运营");
    const renderedIds: string[] = [];

    const html = renderToStaticMarkup(
      React.createElement(PrecisionStackedPanes, {
        slotIds: ["t1", "t2"],
        focusedSlot: 0,
        threads: [t1, t2],
        pinnedThreadIds: ["t1"],
        agentByTerminalId: new Map(),
        activeStageTab: "doc",
        stageOpen: false,
        isZh: true,
        onFocusPane: () => {},
        onOpenDroppedThread: () => {},
        onReorderPanes: () => {},
        onClosePane: () => {},
        onMaximizePane: () => {},
        onTogglePinThread: () => {},
        onSelectStageTab: () => {},
        onToggleStageForThread: () => {},
        renderChat: ({ activeThread }) => {
          if (activeThread) renderedIds.push(activeThread.id);
          return React.createElement(
            "div",
            { "data-chat-id": activeThread?.id ?? "" },
            activeThread?.title ?? "",
          );
        },
      }),
    );

    expect(renderedIds).toEqual(["t1", "t2"]);
    expect(html).toContain('data-testid="precision-stacked-panes"');
    expect(html).toContain('data-pane-count="2"');
    expect(html).toContain('data-testid="stacked-pane-0"');
    expect(html).toContain('data-testid="stacked-pane-1"');
    expect(html).not.toContain('data-testid="stacked-pane-spine-0"');
  });

  it("renders sticky 40px vertical spines when 3+ panes are stacked", () => {
    const t1 = makeThread("t1", "总控");
    const t2 = makeThread("t2", "嘉顺运营");
    const t3 = makeThread("t3", "金选运营");

    const html = renderToStaticMarkup(
      React.createElement(PrecisionStackedPanes, {
        slotIds: ["t1", "t2", "t3"],
        focusedSlot: 2,
        threads: [t1, t2, t3],
        pinnedThreadIds: [],
        agentByTerminalId: new Map(),
        activeStageTab: "doc",
        stageOpen: false,
        isZh: true,
        onFocusPane: () => {},
        onOpenDroppedThread: () => {},
        onReorderPanes: () => {},
        onClosePane: () => {},
        onMaximizePane: () => {},
        onTogglePinThread: () => {},
        onSelectStageTab: () => {},
        onToggleStageForThread: () => {},
        renderChat: ({ activeThread }) =>
          React.createElement("div", null, activeThread?.title ?? ""),
      }),
    );

    expect(html).toContain('data-pane-count="3"');
    expect(html).toContain('data-testid="stacked-pane-spine-0"');
    expect(html).toContain('data-testid="stacked-pane-spine-1"');
    expect(html).toContain('data-testid="stacked-pane-spine-2"');
    expect(html).toContain("position:sticky");
    expect(html).toContain("left:40px");
    expect(html).toContain("left:80px");
  });
});
