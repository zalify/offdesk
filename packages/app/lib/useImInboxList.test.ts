import { describe, expect, it } from "vitest";
import { findInboxRowMatch, isRowOutOfListViewport } from "./useImInboxList";
import { useOdkUiStore } from "./odkUiStore";
import type { ImInboxRow } from "./imInboxModel";
import type { PrecisionAgentMember } from "@/components/PrecisionDesktopShell.web";

function makeRow(over: Partial<ImInboxRow> & { id: string }): ImInboxRow {
  return {
    kind: "thread",
    primary: false,
    title: over.id,
    subtitle: "",
    preview: "",
    previewIsLive: false,
    statusLabel: "",
    statusTone: "idle",
    unread: false,
    unreadCount: 0,
    needsApproval: false,
    working: false,
    pinned: false,
    spaceId: null,
    lastActivityMs: 1_000,
    ...over,
  };
}

describe("sidebar locate helpers (useImInboxList)", () => {
  const agent: PrecisionAgentMember = {
    id: "bot-auto",
    name: "Auto Reply",
    machineId: "m-1",
    terminalId: "term-auto",
    structuredSessionId: "sess-auto-main",
    runtimeMode: "structured",
    status: "idle",
  };

  const cloneRow = makeRow({ id: "sess-jj", title: "JJ", agent });
  const mainRow = makeRow({ id: "sess-auto-main", title: "Auto Reply", agent });
  const pinnedRow = makeRow({ id: "sess-pin", title: "Pinned Chat", pinned: true });
  const doneRow = makeRow({ id: "sess-done", title: "Finished Clone" });
  const filteredOutRow = makeRow({ id: "sess-other", title: "Hidden by Filter" });

  const view = {
    pins: [pinnedRow],
    rows: [cloneRow, mainRow],
    done: [doneRow],
  };
  const all = [pinnedRow, cloneRow, mainRow, doneRow, filteredOutRow];

  it("distinguishes a Bot's main chat from its clone rows and locates pins, done, and filtered-out rows", () => {
    expect(findInboxRowMatch(view, all, "sess-auto-main", true)).toEqual({
      row: mainRow,
      bucket: "rows",
    });
    expect(findInboxRowMatch(view, all, "sess-jj", true)).toEqual({
      row: cloneRow,
      bucket: "rows",
    });
    // Agent ID fallback resolves to the agent's primary chat, not an earlier clone row
    expect(findInboxRowMatch(view, all, "bot-auto", true)).toEqual({
      row: mainRow,
      bucket: "rows",
    });
    expect(findInboxRowMatch(view, all, "sess-pin", true)).toEqual({
      row: pinnedRow,
      bucket: "pins",
    });
    expect(findInboxRowMatch(view, all, "sess-done", true)).toEqual({
      row: doneRow,
      bucket: "done",
    });
    expect(findInboxRowMatch(view, all, "sess-other", true)).toEqual({
      row: filteredOutRow,
      bucket: "filtered_out",
    });
    expect(findInboxRowMatch(view, all, "missing", true)).toBeNull();
  });

  it("detects when a row lies outside the visible sidebar viewport", () => {
    const listRect = { top: 100, bottom: 500 };
    expect(isRowOutOfListViewport(listRect, { top: 120, bottom: 180 })).toBe(false);
    expect(isRowOutOfListViewport(listRect, { top: 60, bottom: 110 })).toBe(true);
    expect(isRowOutOfListViewport(listRect, { top: 470, bottom: 530 })).toBe(true);
  });

  it("bumps inboxLocateSeq and records target row id in odkUiStore", () => {
    useOdkUiStore.getState().resetUiStore();
    expect(useOdkUiStore.getState().inboxLocateSeq).toBe(0);
    useOdkUiStore.getState().locateInboxRow("sess-jj");
    expect(useOdkUiStore.getState().inboxLocateSeq).toBe(1);
    expect(useOdkUiStore.getState().inboxLocateRowId).toBe("sess-jj");
  });
});
