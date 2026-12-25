import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { I18nProvider } from "@/lib/i18n";
import { useOdkUiStore } from "@/lib/odkUiStore";
import {
  createLocalTaskRefStore,
  createMemoryStorage,
} from "@/lib/localTaskRefs";
import {
  formatThreadActivityAge,
  resolveThreadAgent,
} from "@/lib/precisionThreadGrouping";
import { resolveStableActiveThread } from "@/lib/precisionThreadGrouping";
import { resolveEffectiveActiveThread } from "@/lib/precisionLiveDerivations";
import { PrecisionConfirmCard } from "./PrecisionConfirmCard.web";
import { chatHeading } from "@/lib/chatHeading";
import { ChatMenuItems } from "./PrecisionChatMenuItems.web";
import { PrecisionLiveChatHeader } from "./PrecisionLiveChatHeader.web";
import { Menu } from "@/components/odk-ui";
import {
  PRECISION_CHAT_COLUMN_WIDTH,
  PRECISION_SIDEBAR_WIDTH,
  PRECISION_STAGE_TABS,
  effectiveStageTab,
  visibleStageTabs,
  PrecisionDesktopShell,
  createPrecisionShellState,
  formatThreadDisplayRef,
  isSplitChatLayout,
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
    expect(PRECISION_STAGE_TABS.map((tab) => tab.id)).toEqual([
      "doc",
      "task",
      "files",
      "terminal",
    ]);
  });

  it("lists Summary / Outputs / Files / Profile on the Desktop stage, Tasks when there are any, and hides duplicate Terminal by default", () => {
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

    expect(effectiveStageTab("summary", false)).toBe("summary");
    expect(visibleStageTabs("summary", true)).toEqual(["summary", "doc", "files", "agent"]);
    expect(visibleStageTabs("summary", false)).toEqual(["summary", "doc", "files"]);
    expect(visibleStageTabs("summary", true, true, 2)).toEqual([
      "summary",
      "doc",
      "files",
      "task",
      "agent",
    ]);
    // Opened from a link in the chat, its tab shows even with no open task
    expect(visibleStageTabs("task", false)).toContain("task");
    // Mobile/foldable passes hideTerminal=false so Terminal stays accessible in the sheet.
    expect(effectiveStageTab("terminal", true, false)).toBe("terminal");
    expect(visibleStageTabs("doc", false, false)).toEqual(["summary", "doc", "files", "terminal"]);
  });

  it("transitions nav, stage tab, and active thread state cleanly", () => {
    const initial = createPrecisionShellState();
    expect(initial).toEqual({
      activeNav: "chat",
      activeStageTab: "summary",
      activeThreadId: null,
    });
    expect(isSplitChatLayout(initial.activeNav)).toBe(true);
    expect(isSplitChatLayout("bots")).toBe(true);

    const onTasks = selectPrecisionNav(initial, "tasks");
    expect(onTasks.activeNav).toBe("tasks");
    expect(onTasks.activeStageTab).toBe("summary");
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
  });
});

describe("PrecisionDesktopShell SSR rendering", () => {
  it("renders the rail, the messages from the store, and the chat beside its side panel", () => {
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

    expect(html).toContain('data-testid="precision-feishu-rail"');
    expect(html).toContain('data-testid="precision-message-column"');
    expect(html).toContain('data-testid="precision-cmdk-trigger"');
    expect(html).toContain("⌘K");
    expect(html).toContain('data-testid="precision-nav-chat"');
    expect(html).toContain('data-testid="precision-nav-tasks"');
    expect(html).toContain('data-testid="precision-nav-docs"');
    expect(html).toContain('data-testid="precision-nav-files"');
    expect(html).toContain('data-testid="precision-chat-split"');
    expect(html).toContain('data-slot="chat">ODK-1');
    expect(html).toContain('data-slot="files">Wire desktop shell');
    // The side panel lists tasks only when there are any, and leaves the terminal to the header's switch
    expect(html).toContain('data-testid="precision-stage-tab-summary"');
    expect(html).toContain('data-testid="precision-stage-tab-doc"');
    expect(html).toContain('data-testid="precision-stage-tab-files"');
    expect(html).not.toContain('data-testid="precision-stage-tab-task"');
    expect(html).not.toContain('data-testid="precision-stage-tab-terminal"');
    expect(html).toContain('data-testid="detail-close"');

    const collapsedHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionDesktopShell, {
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
          heading: chatHeading({ thread, agent, displayRef: "CAN-45", isZh: true }),
          stageOpen: false,
          hideHeader: false,
          place: { density: "dense" },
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
  });

  it("does not duplicate agent name when thread title equals agent name", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionLiveChatHeader, {
          activeThread: { ...thread, id: "term-main", title: "app全栈工程师" },
          activeAgent: agent,
          heading: chatHeading({
            thread: { ...thread, title: "app全栈工程师" },
            agent,
            isZh: true,
          }),
          stageOpen: false,
          hideHeader: false,
          place: { density: "dense" },
          onSelectStageTab: () => {},
          onToggleStage: () => {},
        }),
      }),
    );

    expect(html).toContain("app全栈工程师");
    expect(html).not.toContain('data-testid="precision-header-agent-name"');
  });

  it("shows the logo of the organization, or of the space being looked at, in the rail", () => {
    const orgDataUrl = "data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=";
    const spaceUrl = "https://offdesk.so/api/logos/team/team-1/0123456789abcdef.webp";

    const orgHtml = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionDesktopShell, {
          activeNav: "tasks",
          threads: [],
          orgName: "Acme",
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
              orgName: "Acme",
              orgSlug: "acme",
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
          activeNav: "tasks",
          threads: [],
          orgName: "Acme",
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
              orgName: "Acme",
              orgSlug: "acme",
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

  it("counts the open tasks on their tab", () => {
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
    expect(html).toContain('data-testid="precision-stage-tab-count-task"');
    expect(html).toContain(">2<");
  });

  it("exposes Pin/Unpin in ChatMenuItems", () => {
    useOdkUiStore.getState().resetUiStore();
    const renderMenu = (isZh: boolean, isPinned?: boolean) =>
      renderToStaticMarkup(
        createElement(
          Menu,
          null,
          createElement(ChatMenuItems, { thread: alexThread, isZh, isPinned }),
        ),
      );

    expect(renderMenu(true)).toContain('data-testid="precision-chat-menu-toggle-pin"');
    expect(renderMenu(true)).toContain("置顶");
    expect(renderMenu(false)).toContain("Pin");

    expect(renderMenu(true, true)).toContain("取消置顶");
    expect(renderMenu(false, true)).toContain("Unpin");
    useOdkUiStore.getState().resetUiStore();
  });
});
