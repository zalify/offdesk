import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  useColorScheme: () => "dark",
}));

import { dispatcherMenuState } from "@/lib/assistantModel";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import { AssistantList, AssistantNewMenu } from "./AssistantPage.web";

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
});
