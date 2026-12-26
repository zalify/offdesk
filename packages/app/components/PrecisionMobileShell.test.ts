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

describe("PrecisionMobileShell lists", () => {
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

  const renderShell = (
    props: Partial<Parameters<typeof PrecisionMobileShell>[0]> & { viewportWidth: number },
  ) =>
    renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionMobileShell, {
          viewportHeight: 900,
          threads: [pinnedThread, unreadThread, calmThread],
          agents: [pinnedAgent, unreadAgent, calmAgent],
          activeThreadId: "t-calm",
          onSelectThread: () => {},
          renderChat: () => createElement("div", null, "chat"),
          renderTaskDoc: () => createElement("div", null, "stage"),
          ...props,
        }),
      }),
    );

  it("puts search and 新建 over the phone's agent list, 新建 only where an agent can be made", () => {
    useOdkUiStore.setState({ activeNav: "bots", pinnedThreadIds: ["t-pin"] });
    const html = renderShell({ viewportWidth: 390, onNewAgent: () => {} });
    expect(html).toContain('data-testid="messages-list-header"');
    expect(html).toContain('data-testid="messages-search-toggle"');
    expect(html).toContain('aria-label="新建智能体"');
    expect(html).toContain('data-testid="agent-row-a-pin"');
    expect(html).toContain('data-testid="agent-row-a-calm"');
    expect(html).toContain('data-testid="precision-nav-bots"');
    expect(html).toContain("管理智能体");
    expect(renderShell({ viewportWidth: 390 })).not.toContain('aria-label="新建智能体"');
  });

  it("keeps the list beside the conversation on a foldable, and gives its room to an open side panel", () => {
    useOdkUiStore.setState({ activeNav: "chat", stageOpen: false, pinnedThreadIds: ["t-pin"] });
    const beside = renderShell({ viewportWidth: 840 });
    expect(beside).toContain('data-testid="foldable-master-pane"');
    expect(beside).toContain('data-testid="precision-foldable-dock"');

    useOdkUiStore.setState({ stageOpen: true });
    const withPanel = renderShell({ viewportWidth: 840 });
    // Out of sight, but still there with its scroll and search
    expect(withPanel).toMatch(/data-testid="foldable-master-pane" class="[^"]* hidden[ "]/);
    expect(beside).not.toMatch(/data-testid="foldable-master-pane" class="[^"]* hidden[ "]/);
    expect(withPanel).toContain('data-testid="foldable-detail-pane"');
  });
});
