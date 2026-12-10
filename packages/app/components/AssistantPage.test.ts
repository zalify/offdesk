import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  useColorScheme: () => "dark",
}));

import { composerBlock, dispatcherMenuState } from "@/lib/assistantModel";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import { AssistantComposer, AssistantList, AssistantNewMenu } from "./AssistantPage.web";
import { AssistantRail } from "./AssistantRail.web";
import { TeamRow } from "./TeamRows.web";

const noop = () => {};

function bot(patch: Partial<TerminalBot> & { id: string; name: string }): TerminalBot {
  return {
    space_id: "s1",
    terminal_id: `t-${patch.id}`,
    machine_id: "m1",
    handle: patch.name,
    role: "",
    created_at: 1,
    updated_at: 1,
    ...patch,
  };
}

function baseListProps(over: Partial<Parameters<typeof AssistantList>[0]> = {}) {
  return {
    spaces: [{ id: "s1", name: "Offdesk", sort_order: 0, created_at: 1, updated_at: 1 }],
    activeSpaceId: "s1",
    onSelectSpace: noop,
    allSpaces: false,
    onAllSpaces: noop,
    sections: null,
    dispatcher: bot({ id: "d1", name: "调度", is_manager: true, reachable: false, machine_online: true }),
    members: [bot({ id: "b1", name: "ann", reachable: true, machine_online: true })],
    selected: "dispatcher",
    onSelect: noop,
    onNew: noop,
    onNewBot: noop,
    dispatcherAction: dispatcherMenuState(
      bot({ id: "d1", name: "调度", is_manager: true, reachable: false, machine_online: true }),
      { onActiveDispatcher: true, hasMachine: true },
    ),
    onOpenWorkbench: noop,
    onOpenSettings: noop,
    todosCount: 0,
    todosOverdue: false,
    phone: false,
    ...over,
  };
}

describe("AssistantList header + button", () => {
  it("desktop: renders + as a menu trigger and omits the inline phone 新建 Bot button", () => {
    const html = renderToStaticMarkup(createElement(AssistantList, baseListProps({ phone: false })));
    const plusBtn = /<button[^>]*data-testid="assistant-new"[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    expect(plusBtn).toContain('aria-label="新建"');
    expect(plusBtn).toContain('aria-haspopup="menu"');
    expect(plusBtn).toContain('aria-expanded="false"');
    expect(html).not.toContain('data-testid="assistant-new-bot"');
    expect(html).not.toContain('data-testid="assistant-new-menu"');
  });

  it("phone: keeps inline 新建 Bot and + (新对话) without duplicating menus", () => {
    const html = renderToStaticMarkup(createElement(AssistantList, baseListProps({ phone: true })));
    const newBotMatches = html.match(/data-testid="assistant-new-bot"/g) ?? [];
    expect(newBotMatches).toHaveLength(1);
    const plusBtn = /<button[^>]*data-testid="assistant-new"[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    expect(plusBtn).toContain('aria-label="新对话"');
    expect(plusBtn).not.toContain("aria-haspopup");
    expect(html).not.toContain('data-testid="assistant-new-menu"');
  });
});

describe("AssistantNewMenu", () => {
  it("offers 新建 Bot and disables 找调度 with 离线 when already on an offline dispatcher", () => {
    const html = renderToStaticMarkup(
      createElement(AssistantNewMenu, {
        dispatcherAction: dispatcherMenuState(
          bot({ id: "d1", name: "调度", reachable: false, machine_online: true }),
          { onActiveDispatcher: true, hasMachine: true },
        ),
        onNewBot: noop,
        onNewDispatcher: noop,
      }),
    );
    expect(html).toContain('data-testid="assistant-new-menu"');
    expect(html).toContain('data-testid="assistant-new-bot"');
    expect(html).toContain("新建 Bot");
    const dispBtn = /<button[^>]*data-testid="assistant-new-dispatcher"[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    expect(dispBtn).toContain("disabled=");
    expect(dispBtn).toContain("离线");
    expect(dispBtn).toContain('title="它的终端已经离线，消息发不出去。"');
  });

  it("keeps 找调度 enabled (with 离线 tag) when viewing another Bot", () => {
    const html = renderToStaticMarkup(
      createElement(AssistantNewMenu, {
        dispatcherAction: dispatcherMenuState(
          bot({ id: "d1", name: "调度", reachable: false, machine_online: true }),
          { onActiveDispatcher: false, hasMachine: true },
        ),
        onNewBot: noop,
        onNewDispatcher: noop,
      }),
    );
    const dispBtn = /<button[^>]*data-testid="assistant-new-dispatcher"[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    expect(dispBtn).not.toContain("disabled=");
    expect(dispBtn).toContain("离线");
  });

  it("enables both 新建 Bot and 找调度 cleanly when dispatcher is online", () => {
    const html = renderToStaticMarkup(
      createElement(AssistantNewMenu, {
        dispatcherAction: dispatcherMenuState(
          bot({ id: "d1", name: "调度", reachable: true, machine_online: true }),
          { onActiveDispatcher: true, hasMachine: true },
        ),
        onNewBot: noop,
        onNewDispatcher: noop,
      }),
    );
    const botBtn = /<button[^>]*data-testid="assistant-new-bot"[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    const dispBtn = /<button[^>]*data-testid="assistant-new-dispatcher"[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    expect(botBtn).not.toContain("disabled=");
    expect(dispBtn).not.toContain("disabled=");
    expect(dispBtn).not.toContain("odk-as-menu-meta");
  });

  it("keeps 找调度 enabled with 休眠 hint when dispatcher is hibernated", () => {
    const html = renderToStaticMarkup(
      createElement(AssistantNewMenu, {
        dispatcherAction: dispatcherMenuState(
          bot({ id: "d1", name: "调度", reachable: false, machine_online: true, sleep_state: "hibernated" }),
          { onActiveDispatcher: true, hasMachine: true },
        ),
        onNewBot: noop,
        onNewDispatcher: noop,
      }),
    );
    const dispBtn = /<button[^>]*data-testid="assistant-new-dispatcher"[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    expect(dispBtn).not.toContain("disabled=");
    expect(dispBtn).toContain("休眠");
  });
});

describe("AssistantComposer hibernation states", () => {
  const baseComposer = {
    name: "调度",
    error: null,
    focusNonce: 0,
    onSubmit: async () => true,
    machineId: "m1",
    phone: false,
  };

  it("keeps input enabled with auto-wake placeholder when hibernated", () => {
    const b = bot({ id: "d1", name: "调度", reachable: false, machine_online: true, sleep_state: "hibernated" });
    const html = renderToStaticMarkup(
      createElement(AssistantComposer, {
        ...baseComposer,
        sleepState: b.sleep_state,
        block: composerBlock(b, true),
      }),
    );
    const input = /<textarea[^>]*data-testid="assistant-input"[^>]*>/.exec(html)?.[0] ?? "";
    expect(input).not.toContain("disabled=");
    expect(input).toContain('placeholder="给 调度 发消息（将自动唤醒）…"');
    expect(html).not.toContain('data-testid="assistant-composer-reason"');
  });

  it("shows subtle waking banner while waking and keeps input enabled", () => {
    const b = bot({ id: "d1", name: "调度", reachable: false, machine_online: true, sleep_state: "waking" });
    const html = renderToStaticMarkup(
      createElement(AssistantComposer, {
        ...baseComposer,
        sleepState: b.sleep_state,
        block: composerBlock(b, true),
      }),
    );
    expect(html).toContain('data-testid="assistant-composer-waking"');
    expect(html).toContain("正在唤醒 调度，消息将在就绪后送达…");
    const input = /<textarea[^>]*data-testid="assistant-input"[^>]*>/.exec(html)?.[0] ?? "";
    expect(input).not.toContain("disabled=");
  });

  it("shows retry wake and open terminal buttons when wake_failed", () => {
    const b = bot({ id: "d1", name: "调度", reachable: false, machine_online: true, sleep_state: "wake_failed" });
    const html = renderToStaticMarkup(
      createElement(AssistantComposer, {
        ...baseComposer,
        sleepState: b.sleep_state,
        block: composerBlock(b, true),
        onRetryWake: noop,
        onOpenTerminal: noop,
      }),
    );
    expect(html).toContain('data-testid="assistant-composer-reason"');
    expect(html).toContain('data-testid="assistant-composer-retry-wake"');
    expect(html).toContain("重试唤醒");
    expect(html).toContain('data-testid="assistant-composer-terminal"');
  });
});

describe("Hibernation controls in AssistantRail and TeamRow", () => {
  it("AssistantRail shows 休眠 + 保持常驻 toggle for active Bot and 唤醒 for hibernated/wake_failed Bot", () => {
    const activeHtml = renderToStaticMarkup(
      createElement(AssistantRail, {
        bot: bot({ id: "b1", name: "ann", reachable: true, machine_online: true, sleep_state: "active", keep_awake: false }),
        isDispatcher: false,
        fallbackId: "b1",
        library: [],
        machineName: "9950",
        onOpenArtifact: noop,
        onOpenTerminal: noop,
      }),
    );
    expect(activeHtml).toContain('data-testid="assistant-rail-hibernate"');
    expect(activeHtml).not.toContain('data-testid="assistant-rail-wake"');
    expect(activeHtml).toContain('data-testid="assistant-rail-keep-awake-toggle"');
    expect(activeHtml).toContain('aria-checked="false"');

    const hibernatedHtml = renderToStaticMarkup(
      createElement(AssistantRail, {
        bot: bot({ id: "b1", name: "ann", reachable: false, machine_online: true, sleep_state: "hibernated", keep_awake: true }),
        isDispatcher: false,
        fallbackId: "b1",
        library: [],
        machineName: "9950",
        onOpenArtifact: noop,
        onOpenTerminal: noop,
      }),
    );
    expect(hibernatedHtml).toContain('data-testid="assistant-rail-wake"');
    expect(hibernatedHtml).not.toContain('data-testid="assistant-rail-hibernate"');
    expect(hibernatedHtml).toContain('aria-checked="true"');
  });

  it("TeamRow menu renders 休眠/唤醒 and 保持常驻 based on sleep_state", () => {
    const common = {
      isManager: false,
      touch: false,
      menuOpen: true,
      onToggleMenu: noop,
      onOpen: noop,
      onMakeManager: noop,
      onDossier: noop,
      onHibernate: noop,
      onWake: noop,
      onToggleKeepAwake: noop,
      onCancel: noop,
    };
    const activeHtml = renderToStaticMarkup(
      createElement(TeamRow, {
        ...common,
        bot: bot({ id: "b1", name: "ann", reachable: true, machine_online: true, sleep_state: "active", keep_awake: false }),
      }),
    );
    expect(activeHtml).toContain('data-testid="team-hibernate-bot"');
    expect(activeHtml).not.toContain('data-testid="team-wake-bot"');
    expect(activeHtml).toContain('data-testid="team-keep-awake"');
    expect(activeHtml).toContain('aria-pressed="false"');

    const sleepingHtml = renderToStaticMarkup(
      createElement(TeamRow, {
        ...common,
        bot: bot({ id: "b1", name: "ann", reachable: false, machine_online: true, sleep_state: "hibernated", keep_awake: true }),
      }),
    );
    expect(sleepingHtml).toContain('data-testid="team-wake-bot"');
    expect(sleepingHtml).not.toContain('data-testid="team-hibernate-bot"');
    expect(sleepingHtml).toContain('aria-pressed="true"');
    expect(sleepingHtml).toContain("休眠");
  });
});
