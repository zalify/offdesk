import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { I18nProvider } from "@/lib/i18n";

vi.mock("@/lib/odkUiStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/odkUiStore")>();
  const useOdkUiStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useOdkUiStore.getState>) => T) => {
      const state = actual.useOdkUiStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useOdkUiStore,
  );
  return { ...actual, useOdkUiStore };
});

import { useOdkUiStore } from "@/lib/odkUiStore";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { PrecisionMobileShell } from "./PrecisionMobileShell.web";

function makeThread(
  overrides: Partial<LocalAgentTaskRecord> & Pick<LocalAgentTaskRecord, "id" | "ref">,
): LocalAgentTaskRecord {
  return {
    title: "Main thread",
    cwd: "/srv/offdesk",
    machineId: "mac-studio",
    agentKind: "claude",
    status: "in-progress",
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_100_000,
    ...overrides,
  };
}

function makeAgent(
  overrides: Partial<PrecisionAgentMember> & Pick<PrecisionAgentMember, "id" | "name">,
): PrecisionAgentMember {
  return {
    terminalId: "",
    machineId: "mac-studio",
    status: "idle",
    ...overrides,
  };
}

const initialStoreState = {
  activeNav: useOdkUiStore.getState().activeNav,
  stageOpen: useOdkUiStore.getState().stageOpen,
  selectedAgentId: useOdkUiStore.getState().selectedAgentId,
  pinnedThreadIds: useOdkUiStore.getState().pinnedThreadIds,
  foldableArtifactSplitCount: useOdkUiStore.getState().foldableArtifactSplitCount,
};

beforeEach(() => {
  useOdkUiStore.setState({
    activeNav: "chat",
    stageOpen: false,
    selectedAgentId: null,
    pinnedThreadIds: [],
    foldableArtifactSplitCount: 0,
  });
});

afterEach(() => {
  useOdkUiStore.setState(initialStoreState);
});

describe("PrecisionMobileShell pinned main-line strip, focus filter, and phone bots header", () => {
  const pinnedThread = makeThread({
    id: "t-pin",
    ref: "ODK-101",
    title: "核心交付主线",
    updatedAt: 1_700_000_500_000,
  });
  const unreadThread = makeThread({
    id: "t-unread",
    ref: "ODK-102",
    title: "代码审查跟进",
    updatedAt: 1_700_000_400_000,
  });
  const calmThread = makeThread({
    id: "t-calm",
    ref: "ODK-103",
    title: "背景归档任务",
    updatedAt: 1_700_000_300_000,
  });

  const pinnedAgent = makeAgent({
    id: "a-pin",
    name: "架构师",
    terminalId: "t-pin",
    status: "waiting",
    unread: true,
    waitingCount: 1,
  });
  const unreadAgent = makeAgent({
    id: "a-unread",
    name: "前端开发",
    terminalId: "t-unread",
    status: "idle",
    unread: true,
  });
  const calmAgent = makeAgent({
    id: "a-calm",
    name: "文档助手",
    terminalId: "t-calm",
    status: "idle",
    unread: false,
  });

  it("populates the Phone Bots top bar with Search toggle + New button and renders the pinned strip above PixelOffice", () => {
    useOdkUiStore.setState({
      activeNav: "bots",
      pinnedThreadIds: ["t-pin"],
    });

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionMobileShell, {
          defaultImMode: "classic",
          viewportWidth: 390,
          viewportHeight: 844,
          threads: [pinnedThread, unreadThread, calmThread],
          agents: [pinnedAgent, unreadAgent, calmAgent],
          activeThreadId: "t-calm",
          onSelectThread: () => {},
          onNewAgent: () => {},
          renderChat: () => createElement("div", null, "chat"),
        }),
      }),
    );

    expect(html).toContain('data-testid="phone-bots-search-toggle"');
    expect(html).toContain('data-testid="phone-bots-new-agent"');
    expect(html).toContain('data-testid="mobile-pinned-threads-bar"');
    expect(html).toContain('data-placement="phone-roster"');
    expect(html).toContain('data-testid="mobile-pinned-tab-t-pin"');
    expect(html).toContain('data-testid="mobile-pinned-unread-t-pin"');
    expect(html).toContain('data-testid="mobile-next-attention-btn"');
    expect(html).toContain("下一条 (2)");
  });

  it("omits phone-bots-new-agent when onNewAgent is not provided and hides pinned strip when calm & unpinned", () => {
    useOdkUiStore.setState({
      activeNav: "bots",
      pinnedThreadIds: [],
    });

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionMobileShell, {
          defaultImMode: "classic",
          viewportWidth: 390,
          viewportHeight: 844,
          threads: [calmThread],
          agents: [calmAgent],
          activeThreadId: "t-calm",
          onSelectThread: () => {},
          renderChat: () => createElement("div", null, "chat"),
        }),
      }),
    );

    expect(html).toContain('data-testid="phone-bots-search-toggle"');
    expect(html).not.toContain('data-testid="phone-bots-new-agent"');
    expect(html).not.toContain('data-testid="mobile-pinned-threads-bar"');
  });

  it("renders pinned strip, Focus filter, and pinned agent icon in Foldable Master pane", () => {
    useOdkUiStore.setState({
      activeNav: "bots",
      stageOpen: false,
      pinnedThreadIds: ["t-pin"],
    });

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "en-US",
        children: createElement(PrecisionMobileShell, {
          defaultImMode: "classic",
          viewportWidth: 840,
          viewportHeight: 900,
          threads: [pinnedThread, unreadThread, calmThread],
          agents: [pinnedAgent, unreadAgent, calmAgent],
          activeThreadId: "t-calm",
          onSelectThread: () => {},
          onNewAgent: () => {},
          renderChat: () => createElement("div", null, "chat"),
        }),
      }),
    );

    expect(html).toContain('data-testid="foldable-master-pane"');
    expect(html).toContain('data-testid="mobile-pinned-threads-bar"');
    expect(html).toContain('data-placement="master"');
    expect(html).toContain('data-testid="mobile-pinned-tab-t-pin"');
    expect(html).toContain('data-testid="mobile-pinned-unread-t-pin"');
    expect(html).toContain('data-testid="mobile-next-attention-btn"');
    expect(html).toContain("Next (2)");
    expect(html).toContain('data-testid="mobile-agents-focus-filter"');
    expect(html).toContain('data-testid="mobile-agent-pinned-icon-a-pin"');
    expect(html).not.toContain('data-testid="mobile-agent-pinned-icon-a-calm"');
  });

  it("keeps the pinned strip visible above the Foldable detail pane when Master pane is collapsed", () => {
    useOdkUiStore.setState({
      activeNav: "chat",
      stageOpen: true,
      pinnedThreadIds: ["t-pin"],
    });

    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionMobileShell, {
          defaultImMode: "classic",
          viewportWidth: 840,
          viewportHeight: 900,
          threads: [pinnedThread, unreadThread, calmThread],
          agents: [pinnedAgent, unreadAgent, calmAgent],
          activeThreadId: "t-calm",
          onSelectThread: () => {},
          renderChat: () => createElement("div", null, "chat"),
          renderTaskDoc: () => createElement("div", null, "stage"),
        }),
      }),
    );

    expect(html).not.toContain('data-testid="foldable-master-pane"');
    expect(html).toContain('data-testid="foldable-detail-pane"');
    expect(html).toContain('data-testid="mobile-pinned-threads-bar"');
    expect(html).toContain('data-placement="detail"');
    expect(html).toContain('data-testid="mobile-pinned-tab-t-pin"');
    expect(html).toContain('data-testid="mobile-next-attention-btn"');
  });
});
