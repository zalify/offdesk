import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { I18nProvider, translate } from "@/lib/i18n";
import { useOdkUiStore } from "@/lib/odkUiStore";
import {
  createLocalTaskRefStore,
  createMemoryStorage,
} from "@/lib/localTaskRefs";
import {
  formatThreadActivityAge,
  parseRefSequence,
  sortThreadsByMode,
  resolveThreadAgent,
} from "@/lib/precisionThreadGrouping";
import { resolveStableActiveThread } from "@/lib/precisionThreadGrouping";
import { resolveEffectiveActiveThread } from "@/lib/precisionLiveDerivations";
import { PrecisionConfirmCard } from "./PrecisionConfirmCard.web";
import { ChatMenuItems, hasChatMenuItems } from "./PrecisionChatMenuItems.web";
import { PrecisionLiveChatHeader } from "./PrecisionLiveChatHeader.web";
import { Menu } from "@/components/odk-ui";
import { clampContextMenuPosition } from "./PrecisionSidebar.web";
import { PrecisionMobileShell } from "./PrecisionMobileShell.web";
import {
  PRECISION_CHAT_COLUMN_WIDTH,
  PRECISION_NAV_ITEMS,
  PRECISION_SIDEBAR_WIDTH,
  PRECISION_STAGE_TABS,
  effectiveStageTab,
  visibleStageTabs,
  PrecisionDesktopShell,
  createPrecisionShellState,
  formatRelayStatusLabel,
  formatThreadDisplayRef,
  getRelayDotVariant,
  groupThreadsByProject,
  isSplitChatLayout,
  shouldShowAgentFeedColumn,
  matchPrecisionGlobalShortcut,
  resolveActiveThread,
  resolveScopedActiveThread,
  resolveThreadDotVariant,
  selectPrecisionNav,
  selectPrecisionStageTab,
  selectPrecisionThread,
  sortActiveThreads,
} from "./PrecisionDesktopShell.web";

function makeRecord(
  overrides: Partial<LocalAgentTaskRecord> & Pick<LocalAgentTaskRecord, "id" | "ref">,
): LocalAgentTaskRecord {
  return {
    title: "Implement desktop shell",
    cwd: "/srv/offdesk",
    machineId: "mac-studio",
    agentKind: "claude",
    status: "in-progress",
    createdAt: 1_000,
    updatedAt: 2_000,
    ...overrides,
  };
}

describe("PrecisionDesktopShell pure state & layout helpers", () => {
  it("exposes Precision v3 geometry constants and nav/stage definitions", () => {
    expect(PRECISION_SIDEBAR_WIDTH).toBe(236);
    expect(PRECISION_CHAT_COLUMN_WIDTH).toBe(468);
    expect(PRECISION_NAV_ITEMS.map((item) => item.id)).toEqual([
      "chat",
      "bots",
      "tasks",
      "docs",
      "files",
    ]);
    expect(PRECISION_STAGE_TABS.map((tab) => tab.id)).toEqual([
      "doc",
      "task",
      "files",
      "terminal",
    ]);
  });

  it("exposes Artifacts / Files / Tasks / Profile on Desktop stage and hides duplicate Terminal by default", () => {
    // Desktop hides duplicate Terminal (terminal lives in the left chat header switch).
    expect(effectiveStageTab("doc", true)).toBe("doc");
    expect(effectiveStageTab("doc", false)).toBe("doc");
    expect(effectiveStageTab("canvas", true)).toBe("doc");
    expect(effectiveStageTab("terminal", true)).toBe("doc");
    expect(effectiveStageTab("terminal", false)).toBe("doc");
    expect(effectiveStageTab("agent", true)).toBe("agent");
    expect(effectiveStageTab("agent", false)).toBe("doc");
    expect(effectiveStageTab("files", true)).toBe("files");
    expect(effectiveStageTab("task", false)).toBe("task");

    expect(visibleStageTabs("doc", true)).toEqual(["doc", "files", "task", "agent"]);
    expect(visibleStageTabs("doc", false)).toEqual(["doc", "files", "task"]);
    // Mobile/foldable passes hideTerminal=false so Terminal stays accessible in the sheet.
    expect(effectiveStageTab("terminal", true, false)).toBe("terminal");
    expect(visibleStageTabs("doc", true, false)).toEqual([
      "doc",
      "files",
      "task",
      "agent",
      "terminal",
    ]);
    expect(visibleStageTabs("doc", false, false)).toEqual([
      "doc",
      "files",
      "task",
      "terminal",
    ]);
  });

  it("hides the side-by-side Agent thread-feed column when an Agent has 0 or 1 thread or is collapsed", () => {
    const base = {
      activeNav: "bots" as const,
      agentViewMode: "thread" as const,
      hasWorkspaceRenderer: true,
      stageOpen: false,
    };
    expect(shouldShowAgentFeedColumn({ ...base, threadCount: 0 })).toBe(false);
    expect(shouldShowAgentFeedColumn({ ...base, threadCount: 1 })).toBe(false);
    expect(shouldShowAgentFeedColumn({ ...base, threadCount: 2 })).toBe(true);
    expect(
      shouldShowAgentFeedColumn({ ...base, threadCount: 3, collapsed: true }),
    ).toBe(false);
    expect(
      shouldShowAgentFeedColumn({ ...base, threadCount: 3, stageOpen: true }),
    ).toBe(false);
    expect(
      shouldShowAgentFeedColumn({ ...base, activeNav: "chat", threadCount: 3 }),
    ).toBe(false);
  });

  it("transitions nav, stage tab, and active thread state cleanly", () => {
    const initial = createPrecisionShellState();
    expect(initial).toEqual({
      activeNav: "chat",
      activeStageTab: "doc",
      activeThreadId: null,
    });
    expect(isSplitChatLayout(initial.activeNav)).toBe(true);
    expect(isSplitChatLayout("bots")).toBe(true);

    const onTasks = selectPrecisionNav(initial, "tasks");
    expect(onTasks.activeNav).toBe("tasks");
    expect(onTasks.activeStageTab).toBe("doc");
    expect(isSplitChatLayout(onTasks.activeNav)).toBe(false);
    expect(selectPrecisionNav(onTasks, "tasks")).toBe(onTasks);

    const onTerminal = selectPrecisionStageTab(onTasks, "terminal");
    expect(onTerminal.activeStageTab).toBe("terminal");
    expect(onTerminal.activeNav).toBe("tasks");
    expect(selectPrecisionStageTab(onTerminal, "terminal")).toBe(onTerminal);

    // Selecting a thread jumps back into the chat-first split view.
    const onThread = selectPrecisionThread(onTerminal, "sess-2");
    expect(onThread).toEqual({
      activeNav: "chat",
      activeStageTab: "terminal",
      activeThreadId: "sess-2",
    });
    expect(selectPrecisionThread(onThread, "sess-2")).toBe(onThread);
  });

  it("sorts active threads by status priority, then updatedAt descending, then ref", () => {
    const done = makeRecord({ id: "s1", ref: "ODK-1", status: "done", updatedAt: 9_000 });
    const review = makeRecord({ id: "s2", ref: "ODK-2", status: "in-review", updatedAt: 4_000 });
    const runOlder = makeRecord({ id: "s3", ref: "ODK-3", status: "in-progress", updatedAt: 3_000 });
    const runNewer = makeRecord({ id: "s4", ref: "ODK-4", status: "in-progress", updatedAt: 5_000 });
    const todo = makeRecord({ id: "s5", ref: "ODK-5", status: "not-started", updatedAt: 8_000 });

    const sorted = sortActiveThreads([done, todo, runOlder, review, runNewer]);
    expect(sorted.map((r) => r.ref)).toEqual([
      "ODK-4",
      "ODK-3",
      "ODK-2",
      "ODK-5",
      "ODK-1",
    ]);
  });

  it("resolves display refs, status dots, and active thread fallbacks", () => {
    const localRec = makeRecord({ id: "s1", ref: "ODK-1", status: "in-progress" });
    const promotedRec = makeRecord({
      id: "s2",
      ref: "ODK-2",
      status: "in-review",
      cloudBinding: { listKey: "OFF", cloudRef: "OFF-166", taskId: "task-166" },
    });

    expect(formatThreadDisplayRef(localRec)).toBe("ODK-1");
    expect(formatThreadDisplayRef(promotedRec)).toBe("OFF-166");

    expect(resolveThreadDotVariant("in-progress")).toBe("run");
    expect(resolveThreadDotVariant("in-review")).toBe("wa");
    expect(resolveThreadDotVariant("done")).toBe("ok");
    expect(resolveThreadDotVariant("not-started")).toBe("idle");

    expect(resolveActiveThread([localRec, promotedRec], "ODK-2")?.id).toBe("s2");
    expect(resolveActiveThread([localRec, promotedRec], "missing")?.id).toBe("s1");
    expect(resolveActiveThread([], "s1")).toBeNull();

    // After an OTA reload (activeThreadId === null), LiveBridge and DesktopShell
    // must resolve the exact same newest sorted thread rather than unsorted records[0].
    const olderRec: LocalAgentTaskRecord = {
      ...localRec,
      id: "older",
      ref: "ODK-1",
      updatedAt: 100,
    };
    const newerRec: LocalAgentTaskRecord = {
      ...promotedRec,
      id: "newer",
      ref: "ODK-44",
      status: "in-progress",
      updatedAt: 900,
    };
    expect(resolveEffectiveActiveThread([olderRec, newerRec], null)?.id).toBe("newer");
    expect(resolveEffectiveActiveThread([olderRec, newerRec], null)?.id).toBe(
      resolveActiveThread(sortActiveThreads([olderRec, newerRec]), null)?.id,
    );

    // Flat sort modes: "recent" sorts strictly by last interaction freshness (updatedAt desc),
    // while "ref" sorts by numeric issue ID descending (ODK-44 > ODK-36 > ODK-9).
    const r9: LocalAgentTaskRecord = { ...localRec, id: "t9", ref: "ODK-9", updatedAt: 500 };
    const r36: LocalAgentTaskRecord = { ...localRec, id: "t36", ref: "ODK-36", updatedAt: 999 };
    const r44: LocalAgentTaskRecord = { ...localRec, id: "t44", ref: "ODK-44", updatedAt: 700 };
    expect(parseRefSequence("ODK-44")).toBe(44);
    expect(sortThreadsByMode([r9, r36, r44], "recent").map((r) => r.ref)).toEqual([
      "ODK-36",
      "ODK-44",
      "ODK-9",
    ]);
    expect(sortThreadsByMode([r9, r36, r44], "ref").map((r) => r.ref)).toEqual([
      "ODK-44",
      "ODK-36",
      "ODK-9",
    ]);
  });

  it("formats Relay status pill labels and dot variants across locales", () => {
    const enT = (key: Parameters<typeof translate>[1]) => translate("en-US", key);
    const zhT = (key: Parameters<typeof translate>[1]) => translate("zh-CN", key);

    expect(
      formatRelayStatusLabel(
        { machineName: "Mac Studio", mode: "direct", latencyMs: 12 },
        enT,
      ),
    ).toBe("Mac Studio · Direct 12ms");

    expect(
      formatRelayStatusLabel(
        { machineName: "Mac Studio", mode: "direct", latencyMs: 12 },
        zhT,
      ),
    ).toBe("Mac Studio · 直连 12ms");

    expect(
      formatRelayStatusLabel(
        { machineName: "Mac Studio", mode: "offline", latencyMs: 12 },
        enT,
      ),
    ).toBe("Mac Studio · Not Connected");

    expect(getRelayDotVariant("direct")).toBe("ok");
    expect(getRelayDotVariant("encrypted")).toBe("ok");
    expect(getRelayDotVariant("autoSwitch")).toBe("wa");
    expect(getRelayDotVariant("remoteApproval")).toBe("wa");
    expect(getRelayDotVariant("offline")).toBe("err");
  });

  it("groups threads by project and nested worktree while preserving recency order", () => {
    const t1 = makeRecord({
      id: "s1",
      ref: "ODK-10",
      cwd: "/Users/dev/workspaces/offdesk.dev/.worktrees/feat-sidebar",
      updatedAt: 5_000,
    });
    const t2 = makeRecord({
      id: "s2",
      ref: "ODK-9",
      cwd: "/Users/dev/workspaces/zalify-web",
      updatedAt: 4_000,
    });
    const t3 = makeRecord({
      id: "s3",
      ref: "ODK-8",
      cwd: "/Users/dev/workspaces/offdesk.dev/",
      updatedAt: 3_000,
    });
    const t4 = makeRecord({
      id: "s4",
      ref: "ODK-7",
      cwd: "/Users/dev/workspaces/offdesk.dev/worktrees/fix-relay",
      updatedAt: 2_000,
    });
    const t5 = makeRecord({
      id: "s5",
      ref: "ODK-6",
      cwd: "",
      updatedAt: 1_000,
    });

    const groups = groupThreadsByProject([t1, t2, t3, t4, t5]);
    expect(groups.map((g) => g.name)).toEqual([
      "offdesk.dev",
      "zalify-web",
      "~",
    ]);
    expect(groups[0].totalCount).toBe(3);
    expect(groups[0].cwd).toBe("/Users/dev/workspaces/offdesk.dev");
    expect(groups[0].worktrees.map((w) => w.name)).toEqual([
      "feat-sidebar",
      null,
      "fix-relay",
    ]);
    expect(groups[0].worktrees[0].threads.map((r) => r.ref)).toEqual(["ODK-10"]);
    expect(groups[0].worktrees[1].threads.map((r) => r.ref)).toEqual(["ODK-8"]);
    expect(groups[0].worktrees[2].threads.map((r) => r.ref)).toEqual(["ODK-7"]);
    expect(groups[1].worktrees).toHaveLength(1);
    expect(groups[1].worktrees[0].name).toBeNull();
    expect(groups[2].cwd).toBe("~");
  });
});

describe("PrecisionDesktopShell SSR rendering", () => {
  it("renders inset sidebar, ODK threads from store, Relay pill, and chat-first split stage", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    store.allocate({
      sessionId: "sess-1",
      title: "Wire desktop shell",
      cwd: "/srv/offdesk",
      machineId: "mac-studio",
      agentKind: "claude",
      status: "in-progress",
    });

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "chat",
          activeStageTab: "files",
          defaultStageOpen: true,
          renderChat: ({ activeThread }) =>
            createElement("div", { "data-slot": "chat" }, activeThread?.ref ?? "none"),
          renderFiles: ({ activeThread }) =>
            createElement("div", { "data-slot": "files" }, activeThread?.title ?? "empty"),
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-sidebar"');
    expect(html).toContain('data-testid="precision-cmdk-trigger"');
    expect(html).toContain("⌘K");
    expect(html).toContain('data-testid="precision-nav-chat"');
    expect(html).toContain('data-testid="precision-nav-tasks"');
    expect(html).toContain('data-testid="precision-nav-docs"');
    expect(html).toContain('data-testid="precision-nav-files"');
    expect(html).toContain('data-testid="precision-thread-ODK-1"');
    expect(html).toContain('data-testid="precision-threads-view-recent"');
    expect(html).toContain('data-testid="precision-threads-view-project"');
    expect(html).toContain("Mac Studio · Direct 12ms");
    expect(html).toContain('data-testid="precision-chat-split"');
    expect(html).toContain('data-slot="chat">ODK-1');
    expect(html).toContain('data-slot="files">Wire desktop shell');
    // Desktop stage exposes Artifacts / Files / Tasks (with optional count badges) and hides duplicate Terminal.
    expect(html).toContain('data-testid="precision-stage-tab-doc"');
    expect(html).toContain('data-testid="precision-stage-tab-files"');
    expect(html).toContain('data-testid="precision-stage-tab-task"');
    expect(html).not.toContain('data-testid="precision-stage-tab-terminal"');
    expect(html).toContain('data-testid="precision-stage-collapse"');

    const collapsedHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "chat",
          renderChat: ({ activeThread }) =>
            createElement("div", { "data-slot": "chat" }, activeThread?.ref ?? "none"),
        }),
      }),
    );
    expect(collapsedHtml).toContain("odk-shell-chat--expanded");
    expect(collapsedHtml).not.toContain('data-testid="precision-live-stage"');
  });

  it("renders full-panel slots for tasks, docs, files, and settings views", () => {
    const renderView = (activeNav: "tasks" | "docs" | "files" | "settings") =>
      renderToStaticMarkup(
        createElement(I18nProvider, {
          initialPreference: "en-US",
          children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
            threads: [],
            activeNav,
            renderMultiList: () => createElement("div", null, "slot-multilist"),
            renderTaskDoc: ({ mode }) => createElement("div", null, `slot-doc-${mode}`),
            renderFiles: ({ surface }) => createElement("div", null, `slot-files-${surface}`),
            renderSettings: () => createElement("div", null, "slot-settings"),
          }),
        }),
      );

    expect(renderView("tasks")).toContain("slot-multilist");
    expect(renderView("docs")).toContain("slot-doc-doc");
    expect(renderView("files")).toContain("slot-files-nav");
    expect(renderView("settings")).toContain("slot-settings");
  });
});

describe("matchPrecisionGlobalShortcut", () => {
  const keyEvt = (
    key: string,
    overrides: Partial<{
      metaKey: boolean;
      ctrlKey: boolean;
      altKey: boolean;
      shiftKey: boolean;
      repeat: boolean;
      isComposing: boolean;
      target: EventTarget | null;
    }> = {},
  ) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
    target: null,
    ...overrides,
  });

  it("matches Cmd+K, Cmd+N, and Cmd+T on macOS regardless of case", () => {
    expect(matchPrecisionGlobalShortcut(keyEvt("k", { metaKey: true }))).toBe(
      "command-palette",
    );
    expect(matchPrecisionGlobalShortcut(keyEvt("N", { metaKey: true }))).toBe(
      "new-chat",
    );
    expect(matchPrecisionGlobalShortcut(keyEvt("t", { metaKey: true }))).toBe(
      "new-task",
    );
  });

  it("opens search with Cmd+F / Ctrl+F, but leaves Ctrl+F to a terminal", () => {
    expect(matchPrecisionGlobalShortcut(keyEvt("f", { metaKey: true }))).toBe(
      "command-palette",
    );
    expect(matchPrecisionGlobalShortcut(keyEvt("F", { ctrlKey: true }))).toBe(
      "command-palette",
    );
    const terminalTarget = {
      classList: { contains: (cls: string) => cls === "xterm-helper-textarea" },
    } as unknown as EventTarget;
    expect(
      matchPrecisionGlobalShortcut(keyEvt("f", { ctrlKey: true, target: terminalTarget })),
    ).toBeNull();
    expect(
      matchPrecisionGlobalShortcut(keyEvt("f", { metaKey: true, target: terminalTarget })),
    ).toBe("command-palette");
    // Cmd+Shift+F is left alone
    expect(
      matchPrecisionGlobalShortcut(keyEvt("f", { metaKey: true, shiftKey: true })),
    ).toBeNull();
  });

  it("matches Ctrl+N and Ctrl+T outside terminal surfaces, but yields inside terminals", () => {
    expect(matchPrecisionGlobalShortcut(keyEvt("n", { ctrlKey: true }))).toBe(
      "new-chat",
    );
    expect(matchPrecisionGlobalShortcut(keyEvt("t", { ctrlKey: true }))).toBe(
      "new-task",
    );

    const terminalTarget = {
      classList: { contains: (cls: string) => cls === "xterm-helper-textarea" },
    } as unknown as EventTarget;

    expect(
      matchPrecisionGlobalShortcut(
        keyEvt("n", { ctrlKey: true, target: terminalTarget }),
      ),
    ).toBeNull();
    expect(
      matchPrecisionGlobalShortcut(
        keyEvt("t", { ctrlKey: true, target: terminalTarget }),
      ),
    ).toBeNull();
    // Cmd+N / Cmd+T still work even when focus is inside a terminal
    expect(
      matchPrecisionGlobalShortcut(
        keyEvt("n", { metaKey: true, target: terminalTarget }),
      ),
    ).toBe("new-chat");
    expect(
      matchPrecisionGlobalShortcut(
        keyEvt("t", { metaKey: true, target: terminalTarget }),
      ),
    ).toBe("new-task");
  });

  it("ignores modified, repeated, composing, or unmodified keys", () => {
    expect(matchPrecisionGlobalShortcut(keyEvt("n"))).toBeNull();
    expect(matchPrecisionGlobalShortcut(keyEvt("t"))).toBeNull();
    expect(
      matchPrecisionGlobalShortcut(keyEvt("n", { metaKey: true, shiftKey: true })),
    ).toBeNull();
    expect(
      matchPrecisionGlobalShortcut(keyEvt("t", { metaKey: true, altKey: true })),
    ).toBeNull();
    expect(
      matchPrecisionGlobalShortcut(keyEvt("n", { metaKey: true, ctrlKey: true })),
    ).toBeNull();
    expect(
      matchPrecisionGlobalShortcut(keyEvt("n", { metaKey: true, repeat: true })),
    ).toBeNull();
    expect(
      matchPrecisionGlobalShortcut(
        keyEvt("t", { metaKey: true, isComposing: true }),
      ),
    ).toBeNull();
  });
});

describe("PrecisionConfirmCard", () => {
  it("renders Coss UI confirmation markup with warning StatusDot and localized i18n actions", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionConfirmCard, {
          command: "pnpm --filter @offdesk/app test",
          onApprove: () => {},
          onDecline: () => {},
          onAllowSession: () => {},
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-confirm-card"');
    expect(html).toContain('data-testid="precision-confirm-card-command"');
    expect(html).toContain('data-slot="odk-status-dot"');
    expect(html).toContain('data-tone="wa"');
    expect(html).toContain("Approval required");
    expect(html).toContain("pnpm --filter @offdesk/app test");
    expect(html).toContain("Approve");
    expect(html).toContain("Decline");
    expect(html).toContain("Allow for this session");
  });
});

describe("formatThreadActivityAge", () => {
  const now = 1_700_000_000_000;

  it("formats compact relative ages in zh and en", () => {
    expect(formatThreadActivityAge(now - 20_000, now, true)).toBe("刚刚");
    expect(formatThreadActivityAge(now - 20_000, now, false)).toBe("now");
    expect(formatThreadActivityAge(now - 5 * 60_000, now, true)).toBe("5m");
    expect(formatThreadActivityAge(now - 3 * 3_600_000, now, false)).toBe("3h");
    expect(formatThreadActivityAge(now - 2 * 24 * 3_600_000, now, true)).toBe("2d");
  });

  it("returns null for missing or non-positive timestamps", () => {
    expect(formatThreadActivityAge(0, now, true)).toBeNull();
    expect(formatThreadActivityAge(null, now, false)).toBeNull();
    expect(formatThreadActivityAge(undefined, now, true)).toBeNull();
  });
});

describe("Agent-owned thread title & owner badge visibility", () => {
  const agent = {
    id: "bot-fullstack",
    name: "app全栈工程师",
    role: "负责 App 与插件全栈交付",
    status: "working" as const,
    machineId: "mac-1",
    terminalId: "term-main",
    sessionIds: ["term-main", "term-can45"],
  };

  const thread: LocalAgentTaskRecord = {
    id: "term-can45",
    ref: "ODK-45",
    title: "CAN-45 提取视频提示词",
    cwd: "/srv/zalify",
    machineId: "mac-1",
    agentKind: "claude",
    status: "in-progress",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
  };

  it("shows both thread title and owner agent in PrecisionLiveChatHeader", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionLiveChatHeader, {
          activeThread: thread,
          activeAgent: agent,
          displayRef: "CAN-45",
          dotVariant: "run",
          stageOpen: false,
          hideHeader: false,
          onSelectStageTab: () => {},
          onToggleStage: () => {},
          onRenameThread: () => {},
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-header-thread-title"');
    expect(html).toContain("CAN-45 提取视频提示词");
    expect(html).toContain('data-testid="precision-header-agent-name"');
    expect(html).toContain("app全栈工程师");
    expect(html).toContain('data-testid="precision-header-rename-btn"');
  });

  it("does not duplicate agent name when thread title equals agent name", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionLiveChatHeader, {
          activeThread: { ...thread, id: "term-main", title: "app全栈工程师" },
          activeAgent: agent,
          displayRef: "",
          dotVariant: "idle",
          stageOpen: false,
          hideHeader: false,
          onSelectStageTab: () => {},
          onToggleStage: () => {},
        }),
      }),
    );

    expect(html).toContain("app全栈工程师");
    expect(html).not.toContain('data-testid="precision-header-agent-name"');
  });

  it("renders compact @handle and live AI wave loader + marquee in Desktop sidebar", () => {
    const liveActivity = new Map([
      [
        thread.id,
        {
          state: "working" as const,
          summary: "正在运行全量单测并校验 OTA 镜像构建产物状态",
        },
      ],
    ]);
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          threads: [thread],
          agents: [agent],
          threadLiveActivityById: liveActivity,
          activeThreadId: thread.id,
          activeNav: "chat",
          renderChat: () => createElement("div", null, "chat"),
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-thread-ODK-45"');
    expect(html).toContain("CAN-45 提取视频提示词");
    expect(html).toContain('data-testid="precision-thread-agent-ODK-45"');
    expect(html).toContain("@app");
    expect(html).toContain('data-testid="ai-wave-loader"');
    expect(html).toContain('data-testid="ai-activity-marquee"');
    expect(html).toContain("正在运行全量单测并校验 OTA 镜像构建产物状态");
  });

  it("shows both thread title and owner agent in Mobile phone header", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionMobileShell, {
          defaultImMode: "classic",
          viewportWidth: 390,
          viewportHeight: 844,
          threads: [thread],
          agents: [agent],
          activeThreadId: thread.id,
          onSelectThread: () => {},
          onNewChat: () => {},
          renderChat: () => createElement("div", null, "chat"),
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-mobile-header-thread-title"');
    expect(html).toContain("CAN-45 提取视频提示词");
    expect(html).toContain('data-testid="precision-mobile-header-agent-name"');
    expect(html).toContain("app全栈工程师");
  });

  it("keeps the global Split Create button persistent across every nav tab with contextual labels", () => {
    const renderShell = (
      activeNav: "chat" | "bots" | "tasks" | "docs" | "files",
      artifactsMode?: "notes" | "docs" | "tables",
    ) =>
      renderToStaticMarkup(
        createElement(I18nProvider, {
          initialPreference: "zh-CN",
          children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
            activeNav,
            artifactsMode,
            threads: [],
            onNewChat: () => {},
            onNewTask: () => {},
            onNewMemo: () => {},
            onNewDoc: () => {},
            onNewTable: () => {},
            onNewAgent: () => {},
            onCreateSpace: async () => {},
          }),
        }),
      );

    const chatHtml = renderShell("chat");
    expect(chatHtml).toContain('data-testid="precision-global-create-split"');
    expect(chatHtml).toContain('data-testid="precision-global-create-menu-trigger"');
    expect(chatHtml).toContain("新对话");

    const tasksHtml = renderShell("tasks");
    expect(tasksHtml).toContain('data-testid="precision-global-create-split"');
    expect(tasksHtml).toContain("新建任务");

    const botsHtml = renderShell("bots");
    expect(botsHtml).toContain('data-testid="precision-global-create-split"');
    expect(botsHtml).toContain("新建智能体");

    const memosHtml = renderShell("docs", "notes");
    expect(memosHtml).toContain('data-testid="precision-global-create-split"');
    expect(memosHtml).toContain("记闪念");

    const docsHtml = renderShell("docs", "docs");
    expect(docsHtml).toContain('data-testid="precision-global-create-split"');
    expect(docsHtml).toContain("新建文档");

    const tablesHtml = renderShell("docs", "tables");
    expect(tablesHtml).toContain('data-testid="precision-global-create-split"');
    expect(tablesHtml).toContain("新建表格");

    const filesHtml = renderShell("files");
    expect(filesHtml).toContain('data-testid="precision-global-create-split"');
  });

  it("renders custom square Org and Space logos in the sidebar switcher", () => {
    const orgDataUrl = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
    const spaceUrl = "https://offdesk.so/api/logos/team/team-1/0123456789abcdef.webp";

    const orgHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          activeNav: "tasks",
          threads: [],
          orgName: "Zalify",
          orgLogo: orgDataUrl,
          onSelectSpace: () => {},
          unifiedSpaces: [
            {
              id: "cloud:team-1",
              name: "Videos",
              kind: "cloud",
              color: "#2563eb",
              logo: spaceUrl,
              localSpaceId: null,
              cloudListId: "team-1",
              cloudListKey: "VID",
              orgId: "org_1",
              orgName: "Zalify",
              orgSlug: "zalify",
              openTaskCount: 5,
            },
          ],
        }),
      }),
    );
    expect(orgHtml).toContain('data-testid="workspace-square-logo-org"');
    expect(orgHtml).toContain(orgDataUrl);

    const spaceHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          activeNav: "tasks",
          threads: [],
          orgName: "Zalify",
          orgLogo: orgDataUrl,
          activeSpaceId: "cloud:team-1",
          onSelectSpace: () => {},
          unifiedSpaces: [
            {
              id: "cloud:team-1",
              name: "Videos",
              kind: "cloud",
              color: "#2563eb",
              logo: spaceUrl,
              localSpaceId: null,
              cloudListId: "team-1",
              cloudListKey: "VID",
              orgId: "org_1",
              orgName: "Zalify",
              orgSlug: "zalify",
              openTaskCount: 5,
            },
          ],
        }),
      }),
    );
    expect(spaceHtml).toContain('data-testid="workspace-square-logo-space"');
    expect(spaceHtml).toContain(spaceUrl);
  });
});

describe("resolveThreadAgent", () => {
  const writer = { id: "bot-writer", name: "新媒体写手" };
  const coder = { id: "bot-coder", name: "ODK开发" };
  const byTerminal = new Map([["t-writer", writer]]);
  const agents = [writer, coder];

  it("labels a conversation only with the Agent that owns it", () => {
    expect(resolveThreadAgent({ id: "t-writer" }, byTerminal, agents, null)).toBe(writer);
  });

  it("never borrows the last selected Agent for a plain conversation", () => {
    // After promoting t-writer, the new Agent stays selected; other conversations stay unowned.
    expect(resolveThreadAgent({ id: "t-plain" }, byTerminal, agents, "bot-writer")).toBeNull();
  });

  it("falls back to the selected Agent only when there is no conversation", () => {
    expect(resolveThreadAgent(null, byTerminal, agents, "bot-coder")).toBe(coder);
    expect(resolveThreadAgent(null, byTerminal, agents, null)).toBeNull();
  });
});

describe("resolveScopedActiveThread", () => {
  const webmuxThread = makeRecord({
    id: "term-webmux",
    ref: "ODK-1",
    title: "webmux 开发 · New chat",
    updatedAt: 9_000,
  });
  const alexThread = makeRecord({
    id: "term-alex",
    ref: "ODK-2",
    title: "Alex · Audit",
    updatedAt: 5_000,
  });
  const alexAgent = {
    id: "bot-alex",
    terminalId: "term-alex",
    machineId: "mac-1",
    name: "Alex",
    status: "idle" as const,
    sessionIds: ["term-alex"],
  };
  const alexNoThreadYet = {
    ...alexAgent,
    terminalId: "term-alex-pending",
    sessionIds: ["term-alex-pending"],
  };

  it("never falls back to another Agent's top thread when the scoped Agent's thread is transiently absent", () => {
    expect(
      resolveScopedActiveThread([webmuxThread], "term-alex-pending", alexNoThreadYet),
    ).toBeNull();
  });

  it("falls back only to a thread owned by the scoped Agent", () => {
    expect(
      resolveScopedActiveThread([webmuxThread, alexThread], "term-alex-new", alexAgent)?.id,
    ).toBe("term-alex");
  });

  it("returns exact match when activeThreadId exists", () => {
    expect(
      resolveScopedActiveThread([webmuxThread, alexThread], "term-alex", alexAgent)?.id,
    ).toBe("term-alex");
  });

  it("omits the side-by-side Agent feed column for a single-thread Agent and renders it for 2+ threads", () => {
    const singleStore = createLocalTaskRefStore({ storage: createMemoryStorage() });
    singleStore.allocate({
      sessionId: "term-alex",
      title: "Alex · Audit",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "claude",
      status: "in-progress",
    });

    const singleHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: singleStore,
          activeNav: "bots",
          agents: [alexAgent],
          renderAgentWorkspace: ({ agent }) =>
            createElement("div", { "data-testid": `direct-ws-${agent.id}` }, agent.name),
        }),
      }),
    );

    expect(singleHtml).toContain('data-testid="precision-agents-list"');
    expect(singleHtml).toContain('data-testid="precision-chat-split"');
    expect(singleHtml).not.toContain('data-testid="agent-thread-feed-column"');
    expect(singleHtml).not.toContain('data-testid="direct-ws-bot-alex"');
    expect(singleHtml).not.toContain('data-testid="agents-workbench-roster"');

    const multiStore = createLocalTaskRefStore({ storage: createMemoryStorage() });
    multiStore.allocate({
      sessionId: "term-alex",
      title: "Alex · Audit",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "claude",
      status: "in-progress",
    });
    multiStore.allocate({
      sessionId: "term-alex-2",
      title: "Alex · Follow-up",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "claude",
      status: "in-progress",
    });
    const alexMulti = {
      ...alexAgent,
      sessionIds: ["term-alex", "term-alex-2"],
    };

    const multiHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: multiStore,
          activeNav: "bots",
          agents: [alexMulti],
          renderAgentWorkspace: ({ agent }) =>
            createElement("div", { "data-testid": `direct-ws-${agent.id}` }, agent.name),
        }),
      }),
    );

    expect(multiHtml).toContain('data-testid="precision-chat-split"');
    expect(multiHtml).toContain('data-testid="precision-agent-threads-bot-alex"');
    expect(multiHtml).toContain('data-testid="precision-agent-thread-term-alex"');
    expect(multiHtml).toContain('data-testid="precision-agent-thread-term-alex-2"');
    expect(multiHtml).not.toContain('data-testid="agent-thread-feed-column"');
    expect(multiHtml).toContain('data-testid="agent-thread-feed-toggle"');
    expect(multiHtml).not.toContain('data-testid="agents-workbench-roster"');
  });

  it("nests an Agent's active side chat directly under the Agent row in the left sidebar", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    store.allocate({
      sessionId: "term-alex",
      title: "Alex",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "antigravity",
      status: "in-progress",
    });
    store.allocate({
      sessionId: "term-alex-side",
      title: "Alex · side chat",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "antigravity",
      status: "in-progress",
    });
    store.allocate({
      sessionId: "term-alex-side-done",
      title: "Alex · done side chat",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "antigravity",
      status: "done",
    });

    const forks = new Map([
      [
        "term-alex-side",
        { parentId: "term-alex", kind: "branch" as const, state: "review" as const },
      ],
      [
        "term-alex-side-done",
        { parentId: "term-alex", kind: "branch" as const, state: "done" as const },
      ],
    ]);

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "bots",
          activeThreadId: "term-alex-side",
          agents: [alexAgent],
          threadForks: forks,
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-agent-threads-bot-alex"');
    expect(html).toContain('data-testid="precision-agent-thread-term-alex-side"');
    expect(html).toContain('data-side-chat="true"');
    expect(html).toContain('data-testid="precision-agent-side-chat-needs-you"');
    expect(html).toContain(">side chat<");
    expect(html).not.toContain('data-testid="precision-agent-thread-term-alex-side-done"');
    // Completed side chat is reachable via both per-Bot and Bots-sidebar archived toggles
    expect(html).toContain('data-testid="precision-agent-archived-toggle-bot-alex"');
    expect(html).toContain('data-testid="precision-bots-folded-done-toggle"');
    // Single-main-thread Agent does not repeat its main thread inside the nested side-chat group
    expect(html).not.toContain('data-testid="precision-agent-thread-term-alex"');
  });

  it("anchors Bot primary session first, strips Offdesk dossier prefixes, and marks task sessions", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    store.allocate({
      sessionId: "term-alex",
      title: "Alex 日常主会话",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "antigravity",
      status: "in-progress",
    });
    store.allocate({
      sessionId: "term-alex-handoff",
      title:
        "[Offdesk] 你是 Bot「Alex」。运行 offdesk dossier 读取你的档案（v7）\n\n[Offdesk] @agy 移交给你 #160：同步运营口径（验收标准：完成）",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "antigravity",
      status: "in-progress",
    });
    const alexMulti = {
      ...alexAgent,
      sessionIds: ["term-alex-handoff", "term-alex"],
      sessionTaskRefs: { "term-alex-handoff": "#160" },
    };

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "bots",
          activeThreadId: "term-alex",
          agents: [alexMulti],
        }),
      }),
    );

    const mainPos = html.indexOf('data-testid="precision-agent-thread-term-alex"');
    const handoffPos = html.indexOf('data-testid="precision-agent-thread-term-alex-handoff"');
    expect(mainPos).toBeGreaterThan(-1);
    expect(handoffPos).toBeGreaterThan(mainPos);
    expect(html).toContain('data-testid="precision-agent-main-badge-bot-alex"');
    expect(html).toContain('data-session-role="main"');
    expect(html).toContain('data-session-role="task"');
    expect(html).toContain("#160 同步运营口径");
    expect(html).not.toContain("你是 Bot「Alex」");
  });

  it("exposes expand and archived toggles when a Bot has only a completed side chat", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    store.allocate({
      sessionId: "term-alex",
      title: "Alex",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "antigravity",
      status: "in-progress",
    });
    store.allocate({
      sessionId: "term-alex-done-survey",
      title: "问卷调研复盘",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "antigravity",
      status: "done",
    });
    const forks = new Map([
      [
        "term-alex-done-survey",
        {
          parentId: "term-alex",
          kind: "branch" as const,
          state: "done" as const,
          summary: "已完成问卷汇总",
        },
      ],
    ]);

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "bots",
          activeThreadId: "term-alex",
          agents: [alexAgent],
          threadForks: forks,
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-agent-expand-bot-alex"');
    expect(html).toContain('data-testid="precision-bots-folded-done-toggle"');
  });

  it("falls back to Agent Workspace screen on Bots nav when the selected Agent has no threads yet", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "bots",
          agents: [alexAgent],
          renderAgentWorkspace: ({ agent }) =>
            createElement("div", { "data-testid": `direct-ws-${agent.id}` }, agent.name),
        }),
      }),
    );

    expect(html).toContain('data-testid="direct-ws-bot-alex"');
    expect(html).not.toContain('data-testid="precision-chat-split"');
  });

  it("resolveStableActiveThread holds lastResolvedThread instead of jumping to threads[0] on transient absence", () => {
    // User is viewing alexThread; a transient sync frame drops alexThread from threads
    const held = resolveStableActiveThread({
      threads: [webmuxThread],
      activeThreadId: alexThread.id,
      lastResolvedThread: alexThread,
    });
    expect(held?.id).toBe(alexThread.id);

    // Once user explicitly switches to webmuxThread, it switches immediately
    const switched = resolveStableActiveThread({
      threads: [webmuxThread, alexThread],
      activeThreadId: webmuxThread.id,
      lastResolvedThread: alexThread,
    });
    expect(switched?.id).toBe(webmuxThread.id);

    // If activeThreadId is cleared (e.g. after deleting the thread), falls back to threads[0]
    const fallback = resolveStableActiveThread({
      threads: [webmuxThread],
      activeThreadId: null,
      lastResolvedThread: alexThread,
    });
    expect(fallback?.id).toBe(webmuxThread.id);
  });

  it("renders top Pinned Sessions bar only when pinnedThreadIds has matching threads", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    store.allocate({
      sessionId: "term-webmux",
      title: "webmux 开发 · New chat",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "antigravity",
      status: "in-progress",
    });
    store.allocate({
      sessionId: "term-alex",
      title: "Alex · Audit",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "claude",
      status: "in-progress",
    });

    useOdkUiStore.getState().resetUiStore();
    const emptyHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "chat",
          agents: [alexAgent],
        }),
      }),
    );
    expect(emptyHtml).not.toContain('data-testid="precision-pinned-threads-bar"');

    useOdkUiStore.getState().togglePinThread("term-webmux");
    useOdkUiStore.getState().togglePinThread("term-alex");
    expect(useOdkUiStore.getState().pinnedThreadIds).toEqual([
      "term-webmux",
      "term-alex",
    ]);
    const pinnedHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "chat",
          agents: [alexAgent],
          pinnedThreadIds: useOdkUiStore.getState().pinnedThreadIds,
        }),
      }),
    );
    expect(pinnedHtml).toContain('data-testid="precision-pinned-threads-bar"');
    expect(pinnedHtml).toContain('data-testid="pinned-thread-tab-term-webmux"');
    expect(pinnedHtml).toContain('data-testid="pinned-thread-tab-term-alex"');
    expect(pinnedHtml).toContain('data-testid="pinned-thread-unpin-term-alex"');
    useOdkUiStore.getState().unpinThread("term-webmux");
    expect(useOdkUiStore.getState().pinnedThreadIds).toEqual(["term-alex"]);
    useOdkUiStore.getState().resetUiStore();
  });

  it("renders Workspace icons on the left of the top Pin bar when unifiedSpaces exist and omits them when empty", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });

    const withoutSpacesHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "chat",
          onSelectSpace: () => {},
          unifiedSpaces: [],
        }),
      }),
    );
    expect(withoutSpacesHtml).not.toContain('data-testid="precision-top-space-strip"');
    expect(withoutSpacesHtml).not.toContain('data-testid="precision-space-rail"');

    const withSpacesHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "chat",
          activeSpaceId: "sp-site",
          onSelectSpace: () => {},
          onOpenSpaceMembers: () => {},
          unifiedSpaces: [
            {
              id: "sp-site",
              name: "建站运营",
              kind: "local",
              color: "#2563eb",
              localSpaceId: "sp-site",
              cloudListId: null,
              cloudListKey: null,
              orgId: null,
              orgName: null,
              orgSlug: null,
              openTaskCount: 0,
              role: "owner",
              memberCount: 2,
            },
            {
              id: "sp-trade",
              name: "嘉顺贸易",
              kind: "local",
              color: "#16a34a",
              localSpaceId: "sp-trade",
              cloudListId: null,
              cloudListKey: null,
              orgId: null,
              orgName: null,
              orgSlug: null,
              openTaskCount: 0,
              role: "member",
              memberCount: 3,
            },
          ],
          onCreateSpace: async () => undefined,
        }),
      }),
    );
    expect(withSpacesHtml).not.toContain('data-testid="precision-space-rail"');
    expect(withSpacesHtml).toContain('data-testid="precision-top-space-strip"');
    expect(withSpacesHtml).toContain('data-testid="precision-top-space-all"');
    expect(withSpacesHtml).toContain('data-testid="precision-top-space-item-sp-site"');
    expect(withSpacesHtml).toContain('data-testid="precision-top-space-item-sp-trade"');
    expect(withSpacesHtml).toContain('data-testid="precision-top-space-shared-sp-site"');
    expect(withSpacesHtml).toContain('data-testid="precision-top-space-shared-sp-trade"');
    expect(withSpacesHtml).toContain('data-testid="precision-active-space-members-btn"');
  });

  it("renders live count badges on Desktop Workspace stage tabs when getStageTabCounts returns positive counts", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    store.allocate({
      sessionId: alexAgent.terminalId,
      title: "Alex · Audit",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "antigravity",
      status: "in-progress",
    });

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "chat",
          defaultStageOpen: true,
          agents: [alexAgent],
          renderAgentDossier: () => createElement("div", null, "profile"),
          getStageTabCounts: () => ({ doc: 4, task: 2 }),
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-stage-tab-doc"');
    expect(html).toContain('data-testid="precision-stage-tab-files"');
    expect(html).toContain('data-testid="precision-stage-tab-task"');
    expect(html).toContain('data-testid="precision-stage-tab-agent"');
    expect(html).not.toContain('data-testid="precision-stage-tab-terminal"');
    expect(html).toContain('data-testid="precision-stage-tab-count-doc"');
    expect(html).toContain(">4<");
    expect(html).toContain('data-testid="precision-stage-tab-count-task"');
    expect(html).toContain(">2<");
  });

  it("flips and clamps the sidebar context menu inside the viewport near bottom/right edges", () => {
    // Near bottom-left edge: flips cleanly above cursor instead of clipping off screen
    expect(
      clampContextMenuPosition(
        { x: 120, y: 780 },
        { width: 210, height: 300 },
        { width: 1280, height: 820 },
      ),
    ).toEqual({ left: 120, top: 480 });

    // Very short viewport: clamps to top/bottom padding without negative coordinates
    expect(
      clampContextMenuPosition(
        { x: 1200, y: 200 },
        { width: 220, height: 300 },
        { width: 1280, height: 280 },
      ),
    ).toEqual({ left: 1052, top: 8 });
  });

  it("shows unread count pill, unread filter, mark-all-read button, and cross-Space rail unread badges", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    const unreadSiteAgent = {
      ...alexAgent,
      id: "agent-site-unread",
      name: "营纯运营",
      spaceId: "sp-site",
      unread: true,
    };
    const unreadTradeAgent = {
      ...alexAgent,
      id: "agent-trade-unread",
      terminalId: "term-trade",
      name: "嘉顺外贸",
      spaceId: "sp-trade",
      unread: true,
    };
    const readSiteAgent = {
      ...alexAgent,
      id: "agent-site-read",
      terminalId: "term-site-read",
      name: "沃威运营",
      spaceId: "sp-site",
      unread: false,
    };

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "bots",
          activeSpaceId: "sp-site",
          onSelectSpace: () => {},
          onMarkAllAgentsRead: () => {},
          agents: [unreadSiteAgent, readSiteAgent, unreadTradeAgent],
          unifiedSpaces: [
            {
              id: "sp-site",
              name: "建站运营",
              kind: "local",
              color: "#2563eb",
              localSpaceId: "sp-site",
              cloudListId: null,
              cloudListKey: null,
              orgId: null,
              orgName: null,
              orgSlug: null,
              openTaskCount: 0,
            },
            {
              id: "sp-trade",
              name: "嘉顺贸易",
              kind: "local",
              color: "#16a34a",
              localSpaceId: "sp-trade",
              cloudListId: null,
              cloudListKey: null,
              orgId: null,
              orgName: null,
              orgSlug: null,
              openTaskCount: 0,
            },
          ],
        }),
      }),
    );

    expect(html).toContain('data-testid="precision-nav-bots-unread-count"');
    expect(html).toContain('data-testid="precision-agents-unread-filter"');
    expect(html).toContain('data-testid="precision-agents-mark-all-read"');
    expect(html).toContain('data-testid="precision-agent-unread-agent-site-unread"');
    expect(html).not.toContain('data-testid="precision-agent-unread-agent-site-read"');
    // Cross-Space unread badges on the top Workspace icon strip
    expect(html).toContain('data-testid="precision-top-space-unread-all"');
    expect(html).toContain('data-testid="precision-top-space-unread-sp-site"');
    expect(html).toContain('data-testid="precision-top-space-unread-sp-trade"');
  });

  it("highlights unread & waiting pinned tabs, shows Next unread jump button, and renders sidebar Pin icons & Focus labels", () => {
    const store = createLocalTaskRefStore({ storage: createMemoryStorage() });
    store.allocate({
      sessionId: "term-main",
      title: "Alex · Main",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "claude",
      status: "in-progress",
    });
    store.allocate({
      sessionId: "term-pinned-unread",
      title: "Ops · Alerts",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "claude",
      status: "in-progress",
    });
    store.allocate({
      sessionId: "term-pinned-waiting",
      title: "Deploy · Approval",
      cwd: "/srv/offdesk",
      machineId: "mac-1",
      agentKind: "claude",
      status: "in-progress",
    });

    const currentAgent = {
      ...alexAgent,
      id: "agent-current",
      terminalId: "term-main",
      sessionIds: ["term-main"],
      name: "Alex",
      unread: true,
    };
    const pinnedUnreadAgent = {
      ...alexAgent,
      id: "agent-ops",
      terminalId: "term-pinned-unread",
      sessionIds: ["term-pinned-unread"],
      name: "Ops",
      unread: true,
    };
    const pinnedWaitingAgent = {
      ...alexAgent,
      id: "agent-deploy",
      terminalId: "term-pinned-waiting",
      sessionIds: ["term-pinned-waiting"],
      name: "Deploy",
      status: "waiting" as const,
      waitingCount: 1,
      unread: false,
    };

    const htmlZh = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "bots",
          activeThreadId: "term-main",
          pinnedThreadIds: ["term-main", "term-pinned-unread", "term-pinned-waiting"],
          agents: [currentAgent, pinnedUnreadAgent, pinnedWaitingAgent],
        }),
      }),
    );

    // Pinned bar: non-current unread tab shows brand unread dot, current tab suppresses it
    expect(htmlZh).toContain('data-testid="pinned-thread-tab-term-pinned-unread"');
    expect(htmlZh).toContain('data-testid="pinned-thread-unread-term-pinned-unread"');
    expect(htmlZh).not.toContain('data-testid="pinned-thread-unread-term-main"');
    // Waiting pinned tab gets amber wa dot + highlight border
    expect(htmlZh).toContain('data-testid="pinned-thread-tab-term-pinned-waiting"');
    expect(htmlZh).toContain("border-amber-500/50");
    // Top bar renders Next unread jump button with total attention count (3)
    expect(htmlZh).toContain('data-testid="precision-next-attention-btn"');
    expect(htmlZh).toContain("下一条未读 (3)");
    // Sidebar renders Pin icon on pinned Bot rows and Focus label when pinned + unread
    expect(htmlZh).toContain('data-testid="precision-agent-pinned-agent-ops"');
    expect(htmlZh).toContain('data-testid="precision-agent-pinned-agent-deploy"');
    expect(htmlZh).toContain('data-testid="precision-agents-unread-filter"');
    expect(htmlZh).toContain("聚焦 2");

    // When unread === 0 but pinned agents exist, sidebar chip switches to "置顶 N" / "Pinned N"
    const pinnedOnlyHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "bots",
          activeThreadId: "term-main",
          pinnedThreadIds: ["term-pinned-unread"],
          agents: [
            { ...currentAgent, unread: false },
            { ...pinnedUnreadAgent, unread: false },
          ],
        }),
      }),
    );
    expect(pinnedOnlyHtml).toContain('data-testid="precision-agents-unread-filter"');
    expect(pinnedOnlyHtml).toContain("Pinned 1");
    expect(pinnedOnlyHtml).not.toContain('data-testid="precision-next-attention-btn"');

    // When no spaces and no pinned threads exist, an unread thread still renders the top bar with Next unread (N)
    const attentionOnlyHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionDesktopShell, {
          defaultDesktopShellMode: "classic",
          taskRefStore: store,
          activeNav: "chat",
          activeThreadId: "term-main",
          pinnedThreadIds: [],
          agents: [
            { ...currentAgent, unread: false },
            pinnedUnreadAgent,
          ],
        }),
      }),
    );
    expect(attentionOnlyHtml).toContain('data-testid="precision-top-workspace-bar"');
    expect(attentionOnlyHtml).toContain('data-testid="precision-next-attention-btn"');
    expect(attentionOnlyHtml).toContain("Next unread (1)");
  });

  it("exposes Pin/Unpin in ChatMenuItems and always reports hasChatMenuItems as true", () => {
    useOdkUiStore.getState().resetUiStore();
    expect(hasChatMenuItems({ thread: alexThread })).toBe(true);

    const renderMenu = (isZh: boolean, isPinned?: boolean) =>
      renderToStaticMarkup(
        createElement(
          Menu,
          null,
          createElement(ChatMenuItems, { thread: alexThread, isZh, isPinned }),
        ),
      );

    expect(renderMenu(true)).toContain('data-testid="precision-chat-menu-toggle-pin"');
    expect(renderMenu(true)).toContain("置顶主线");
    expect(renderMenu(false)).toContain("Pin main line");

    expect(renderMenu(true, true)).toContain("取消置顶");
    expect(renderMenu(false, true)).toContain("Unpin");
    useOdkUiStore.getState().resetUiStore();
  });
});
