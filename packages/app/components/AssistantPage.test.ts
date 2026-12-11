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
import { BotFormDialog, BotImportDialog, BotSwitchRuntimeDialog } from "./BotDialogHost.web";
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
        onImportTerminal: noop,
        onNewDispatcher: noop,
      }),
    );
    const dispBtn = /<button[^>]*data-testid="assistant-new-dispatcher"[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    expect(dispBtn).not.toContain("disabled=");
    expect(dispBtn).toContain("休眠");
    expect(html).toContain('data-testid="assistant-import-terminal"');
    expect(html).toContain("从已有终端导入…");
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

describe("Terminal-to-Bot dialogs (BotFormDialog & BotImportDialog)", () => {
  const spaces = [{ id: "s1", name: "Offdesk", sort_order: 0, created_at: 1, updated_at: 1 }];
  const machines = [{ id: "m1", name: "9950", os: "linux", home_dir: "/home/u" }];

  it("BotFormDialog (adopt) renders auto-SOUL checkbox checked and shows existing manager name", () => {
    const html = renderToStaticMarkup(
      createElement(BotFormDialog, {
        request: { kind: "adopt", terminalId: "t1", defaultName: "claude", defaultSpaceId: "s1" },
        spaces,
        bots: [bot({ id: "d1", name: "主调度", space_id: "s1", is_manager: true })],
      }),
    );
    expect(html).toContain('data-testid="bot-adopt-auto-soul"');
    expect(html).toContain('checked=""');
    expect(html).toContain("让 Bot 总结当前会话，自动写入初始 SOUL 和记忆");
    expect(html).toContain("将替换当前调度「主调度」");
  });

  it("BotFormDialog (edit) hides auto-SOUL checkbox", () => {
    const html = renderToStaticMarkup(
      createElement(BotFormDialog, {
        request: { kind: "edit", bot: bot({ id: "b1", name: "ann", space_id: "s1" }) },
        spaces,
        bots: [],
      }),
    );
    expect(html).not.toContain('data-testid="bot-adopt-auto-soul"');
  });

  it("BotImportDialog lists eligible non-Bot terminals with agent badges and auto-SOUL checkbox", () => {
    const html = renderToStaticMarkup(
      createElement(BotImportDialog, {
        spaces,
        defaultSpaceId: "s1",
        machines,
        machineOnline: { m1: true },
        workspaceGroups: [{ id: "g1", machine_id: "m1", name: "Main", sort_order: 0, space_id: "s1" }],
        agentRuns: [
          {
            id: "r1",
            machine_id: "m1",
            terminal_id: "t1",
            agent: "antigravity",
            cwd: "/srv/app",
            status: "idle",
            started_at_ms: 1,
            updated_at_ms: 1,
          },
        ],
        bots: [bot({ id: "b-existing", name: "ann", terminal_id: "t-bot", space_id: "s1" })],
        terminals: [
          { id: "t-bot", machine_id: "m1", title: "ann", cwd: "/srv/app", cols: 80, rows: 24, reachable: true, workspace_group_id: "g1" },
          { id: "t1", machine_id: "m1", title: "backend-refactor", cwd: "/srv/app", cols: 80, rows: 24, reachable: true, workspace_group_id: "g1" },
          { id: "t2", machine_id: "m1", title: "dead-shell", cwd: "/tmp", cols: 80, rows: 24, reachable: false, workspace_group_id: "g1" },
        ],
      }),
    );
    expect(html).toContain('data-testid="bot-import-dialog"');
    expect(html).not.toContain('data-testid="bot-import-item-t-bot"');
    expect(html).toContain('data-testid="bot-import-item-t1"');
    expect(html).toContain('data-testid="bot-import-item-t2"');
    expect(html).toContain("Agy");
    expect(html).toContain("离线");
    expect(html).toContain('value="backend-refactor"');
    expect(html).toContain('data-testid="bot-import-auto-soul"');
  });

  it("BotImportDialog renders fallback create button when no terminals can be imported", () => {
    const html = renderToStaticMarkup(
      createElement(BotImportDialog, {
        spaces,
        defaultSpaceId: "s1",
        machines,
        machineOnline: { m1: true },
        workspaceGroups: [],
        agentRuns: [],
        bots: [],
        terminals: [],
      }),
    );
    expect(html).toContain('data-testid="bot-import-empty"');
    expect(html).toContain('data-testid="bot-import-fallback-create"');
    expect(html).not.toContain('data-testid="bot-import-submit"');
  });
});

describe("Bot runtime switching UI", () => {
  it("BotSwitchRuntimeDialog shows current engine, disables current/uninstalled, and renders wake toggle for hibernated Bots", () => {
    const html = renderToStaticMarkup(
      createElement(BotSwitchRuntimeDialog, {
        bot: bot({
          id: "b1",
          name: "v3-dispatcher",
          engine: "antigravity",
          sleep_state: "hibernated",
          machine_online: true,
        }),
        initialInstalled: [
          { agent: "antigravity", version: "1.0" },
          { agent: "codex", version: "1.0" },
        ],
      }),
    );
    expect(html).toContain('data-testid="bot-switch-runtime-dialog"');
    expect(html).toContain("Antigravity");
    const claudeBtn = /<button[^>]*data-testid="bot-switch-engine-claude"[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    const codexBtn = /<button[^>]*data-testid="bot-switch-engine-codex"[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    const agyBtn = /<button[^>]*data-testid="bot-switch-engine-antigravity"[^>]*>.*?<\/button>/.exec(html)?.[0] ?? "";
    expect(claudeBtn).toContain("disabled=");
    expect(claudeBtn).toContain("未安装");
    expect(codexBtn).not.toContain("disabled=");
    expect(codexBtn).toContain('aria-checked="true"');
    expect(agyBtn).toContain("disabled=");
    expect(agyBtn).toContain("当前");
    expect(html).toContain('data-testid="bot-switch-carry-context"');
    expect(html).toContain('data-testid="bot-switch-wake"');
    expect(html).not.toContain('data-testid="bot-switch-force"');
  });

  it("BotSwitchRuntimeDialog offers force switch when Bot is busy and hides wake toggle when active", () => {
    const html = renderToStaticMarkup(
      createElement(BotSwitchRuntimeDialog, {
        bot: bot({
          id: "b1",
          name: "ann",
          engine: "claude",
          sleep_state: "active",
          run_status: "working",
          machine_online: true,
        }),
        initialInstalled: [
          { agent: "claude", version: "1.0" },
          { agent: "codex", version: "1.0" },
        ],
      }),
    );
    expect(html).toContain('data-testid="bot-switch-force"');
    expect(html).toContain("强制切换");
    expect(html).not.toContain('data-testid="bot-switch-wake"');
  });

  it("AssistantRail shows runtime + 切换引擎 + optional hook upgrade for unhooked Claude, while preserving machine-meta", () => {
    const html = renderToStaticMarkup(
      createElement(AssistantRail, {
        bot: bot({
          id: "b1",
          name: "ann",
          cwd: "/opt/offdesk",
          engine: "claude",
          run_reporting: false,
          reachable: true,
          machine_online: true,
          sleep_state: "active",
        }),
        isDispatcher: false,
        fallbackId: "b1",
        library: [],
        machineName: "9950",
        onOpenArtifact: noop,
        onOpenTerminal: noop,
      }),
    );
    expect(html).toContain('data-testid="assistant-rail-machine-meta"');
    expect(html).toContain("claude");
    expect(html).toContain('data-testid="assistant-rail-engine"');
    expect(html).toContain("Claude Code");
    expect(html).toContain('data-testid="assistant-rail-switch-runtime"');
    expect(html).toContain('data-testid="assistant-rail-upgrade-hooks"');
  });

  it("TeamRow renders 切换引擎… when online and hides it when disconnected", () => {
    const common = {
      isManager: false,
      touch: false,
      menuOpen: true,
      onToggleMenu: noop,
      onOpen: noop,
      onMakeManager: noop,
      onDossier: noop,
      onSwitchRuntime: noop,
      onHibernate: noop,
      onWake: noop,
      onToggleKeepAwake: noop,
      onCancel: noop,
    };
    const onlineHtml = renderToStaticMarkup(
      createElement(TeamRow, {
        ...common,
        bot: bot({ id: "b1", name: "ann", machine_online: true, sleep_state: "active" }),
      }),
    );
    expect(onlineHtml).toContain('data-testid="team-switch-runtime"');

    const offlineHtml = renderToStaticMarkup(
      createElement(TeamRow, {
        ...common,
        bot: bot({ id: "b1", name: "ann", machine_online: false, sleep_state: "active" }),
      }),
    );
    expect(offlineHtml).not.toContain('data-testid="team-switch-runtime"');
  });
});
