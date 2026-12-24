import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { PrecisionCommandGrid } from "./PrecisionCommandGrid.web";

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

describe("PrecisionCommandGrid", () => {
  it("renders all 4 cells in grid-2x2 mode and invokes renderChat for populated slots and empty picker for null slots", () => {
    const t1 = makeThread("t1", "Alpha chat");
    const t2 = makeThread("t2", "Beta chat");
    const t3 = makeThread("t3", "Gamma chat");
    const renderedChatIds: string[] = [];

    const html = renderToStaticMarkup(
      React.createElement(PrecisionCommandGrid, {
        mode: "grid-2x2",
        slotIds: ["t1", "t2", null, "t3"],
        focusedSlot: 1,
        threads: [t1, t2, t3],
        pinnedThreadIds: ["t1"],
        agentByTerminalId: new Map(),
        activeStageTab: "doc",
        stageOpen: false,
        isZh: true,
        onFocusSlot: () => {},
        onAssignSlot: () => {},
        onSwapSlots: () => {},
        onMaximizeSlot: () => {},
        onTogglePinThread: () => {},
        onSelectStageTab: () => {},
        onToggleStageForThread: () => {},
        renderChat: ({ activeThread }) => {
          if (activeThread) renderedChatIds.push(activeThread.id);
          return React.createElement(
            "div",
            { "data-chat-id": activeThread?.id ?? "none" },
            activeThread?.title ?? "empty",
          );
        },
      }),
    );

    expect(renderedChatIds).toEqual(["t1", "t2", "t3"]);
    expect(html).toContain('data-testid="precision-command-grid"');
    expect(html).toContain('data-grid-mode="grid-2x2"');
    expect(html).toContain('data-testid="command-grid-cell-0"');
    expect(html).toContain('data-testid="command-grid-cell-1"');
    expect(html).toContain('data-testid="command-grid-cell-2"');
    expect(html).toContain('data-testid="command-grid-cell-3"');
    expect(html).toContain('data-testid="command-grid-cell-empty-2"');
    expect(html).toContain('data-chat-id="t1"');
    expect(html).toContain('data-chat-id="t2"');
    expect(html).toContain('data-chat-id="t3"');
  });

  it("renders 3 columns in cols-3 mode", () => {
    const t1 = makeThread("t1", "One");
    const t2 = makeThread("t2", "Two");
    const t3 = makeThread("t3", "Three");

    const html = renderToStaticMarkup(
      React.createElement(PrecisionCommandGrid, {
        mode: "cols-3",
        slotIds: ["t1", "t2", "t3"],
        focusedSlot: 0,
        threads: [t1, t2, t3],
        pinnedThreadIds: [],
        agentByTerminalId: new Map(),
        activeStageTab: "doc",
        stageOpen: false,
        isZh: false,
        onFocusSlot: () => {},
        onAssignSlot: () => {},
        onSwapSlots: () => {},
        onMaximizeSlot: () => {},
        onTogglePinThread: () => {},
        onSelectStageTab: () => {},
        onToggleStageForThread: () => {},
        renderChat: ({ activeThread }) =>
          React.createElement("div", null, activeThread?.title ?? ""),
      }),
    );

    expect(html).toContain('data-grid-mode="cols-3"');
    expect(html).toContain("grid-cols-3");
    expect(html).toContain('data-testid="command-grid-cell-2"');
    expect(html).not.toContain('data-testid="command-grid-cell-3"');
  });
});
