// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; the app tsconfig omits Node types.
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { chatHeading } from "@/lib/chatHeading";
import { I18nProvider } from "@/lib/i18n";
import { deleteChatLabel } from "./PrecisionDeleteChatDialog.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import {
  PrecisionLiveChatHeader,
  type PrecisionLiveChatHeaderProps,
} from "./PrecisionLiveChatHeader.web";

const read = (file: string) =>
  fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), file),
    "utf8",
  ) as string;

const SRC = read("PrecisionLiveChatHeader.web.tsx");
const MENU_SRC = read("PrecisionChatMenuItems.web.tsx");
const MOBILE_SRC = read("PrecisionMobileShell.web.tsx");

const thread: LocalAgentTaskRecord = {
  id: "term-221",
  ref: "ODK-221",
  title: "OFF-221 顶栏图标按钮",
  cwd: "/tmp",
  machineId: "m1",
  agentKind: "claude",
  status: "in-progress",
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
};

const agent: PrecisionAgentMember = {
  id: "agent-1",
  name: "ODK开发",
  terminalId: "term-221",
  machineId: "m1",
  status: "idle",
};

function renderHeader(props: Partial<PrecisionLiveChatHeaderProps> = {}): string {
  return renderToStaticMarkup(
    createElement(I18nProvider, {
      initialPreference: "zh-CN",
      children: createElement(PrecisionLiveChatHeader, {
        activeThread: thread,
        activeAgent: agent,
        heading: chatHeading({ thread, agent, isZh: true }),
        stageOpen: false,
        hideHeader: false,
        place: { density: "dense" },
        onSelectStageTab: () => {},
        onToggleStage: () => {},
        onRenameThread: () => {},
        onHandoffThread: () => {},
        onSwitchThreadRuntime: () => {},
        onReloadThread: () => {},
        reloadAvailabilityFor: () => ({ shown: true, disabledReason: null }),
        onBranchThread: () => {},
        browserCount: 2,
        onOpenBrowser: () => {},
        ...props,
      }),
    }),
  );
}

/** Every button in the markup: its attributes and its visible text. */
function buttons(html: string) {
  return [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/gs)].map(([, attrs, body]) => ({
    attrs,
    text: body.replace(/<[^>]*>/g, "").trim(),
  }));
}

const ids = (html: string) =>
  buttons(html).map(({ attrs }) => /data-testid="([^"]+)"/.exec(attrs)?.[1]);

describe("PrecisionLiveChatHeader (OFF-221, ODK-272)", () => {
  const desktop = { mainView: "chat" as const, onSelectMainView: () => {} };
  const foldable = { place: { density: "touch" as const, onToggleExpanded: () => {} } };
  const phone = { place: { density: "touch" as const, onBack: () => {}, waiting: 3 } };

  it.each([
    ["foldable", foldable],
    ["desktop", desktop],
    ["a chat with no agent", { ...desktop, activeAgent: null }],
  ] as [string, Partial<PrecisionLiveChatHeaderProps>][])(
    "shows icons only, each with a name and a tooltip: %s",
    (_name, props) => {
      const found = buttons(renderHeader(props));
      expect(found.length).toBeGreaterThan(1);
      for (const { attrs, text } of found) {
        expect(text).toBe("");
        expect(attrs).toMatch(/aria-label="[^"]+"/);
        expect(attrs).toMatch(/title="[^"]+"/);
      }
    },
  );

  it("has a button with its number to the task a chat is about, and says it once", () => {
    // One of the agent's other chats, not its own
    const heading = chatHeading({
      thread: { ...thread, id: "term-222", title: "Fix the cart" },
      agent,
      displayRef: "ACM-12",
      isZh: true,
    });
    const overview = {
      thread,
      agent,
      chats: [],
      threads: [],
      tasks: [{ ref: "ACM-12", title: "Fix the cart", taskId: "c-12", status: null }],
      onOpenTask: () => {},
    } as unknown as PrecisionLiveChatHeaderProps["overview"];
    for (const props of [desktop, phone]) {
      const html = renderHeader({ ...props, heading, overview });
      expect(html).toContain('data-testid="precision-chat-task"');
      expect(html).toContain('aria-label="打开任务 ACM-12"');
      // On touch the name needs the room: an icon, and the number under the name
      expect(html.replace(/<[^>]*>/g, " ").match(/ACM-12/g)).toHaveLength(1);
      expect(buttons(html).find(({ attrs }) => attrs.includes('"precision-chat-task"'))?.text).toBe(
        props === phone ? "" : "ACM-12",
      );
      expect(
        renderHeader({ ...props, heading, overview: { ...overview!, tasks: [] } }),
      ).not.toContain('data-testid="precision-chat-task"');
    }
  });

  it("counts an agent's open tasks under its name on its own chat, with no button beside it", () => {
    const tasks = ["ACM-1", "ACM-2", "ACM-3"].map((ref) => ({
      ref,
      title: ref,
      taskId: null,
      status: "working" as const,
    }));
    const overview = {
      thread,
      agent,
      chats: [],
      threads: [],
      tasks,
      onOpenTask: () => {},
    } as unknown as PrecisionLiveChatHeaderProps["overview"];
    const own = chatHeading({ thread: { ...thread, title: "claude" }, agent, isZh: true });
    expect(own.isPrimary).toBe(true);
    const words = (html: string) => html.replace(/<[^>]*>/g, " ");
    const html = renderHeader({ ...phone, heading: own, overview });
    expect(words(html)).toContain("3 个任务");
    expect(ids(html)).toEqual(["detail-back", "precision-chat-title", "precision-header-more-menu"]);
    // One is counted the same way, not turned into a button
    const one = renderHeader({ ...phone, heading: own, overview: { ...overview!, tasks: tasks.slice(0, 1) } });
    expect(words(one)).toContain("1 个任务");
    expect(one).not.toContain('data-testid="precision-chat-task"');
    expect(words(renderHeader({ ...phone, heading: own, overview: { ...overview!, tasks: [] } }))).not.toContain(
      "个任务",
    );
  });

  it("keeps only what is used all the time out of the ⋯ menu", () => {
    expect(ids(renderHeader(desktop))).toEqual([
      "precision-main-view-chat",
      "precision-main-view-terminal",
      "precision-stage-expand",
      "precision-header-more-menu",
    ]);
    // A plain shell has no chat to switch to
    expect(ids(renderHeader({ ...desktop, mainView: "terminal-only" }))).toEqual([
      "precision-stage-expand",
      "precision-header-more-menu",
    ]);
    // Beside the list on a foldable, the title needs the room more
    expect(ids(renderHeader(foldable))).toEqual(["detail-expand", "precision-header-more-menu"]);
    // On a phone the way back says how many others wait
    const onPhone = renderHeader(phone);
    expect(ids(onPhone)).toEqual(["detail-back", "precision-header-more-menu"]);
    expect(onPhone).toContain('aria-label="返回，3 个对话等你看"');
    expect(ids(renderHeader({ activeAgent: null, activeThread: null, heading: null }))).toEqual([]);
    for (const id of ["handoff", "browser", "agent-settings", "terminal", "profile", "side-by-side"]) {
      expect(SRC).toContain(`data-testid="precision-header-${id}-item"`);
    }
  });

  it("offers the runtime switch, reload and side chat once, in the one menu", () => {
    for (const id of ["switch-runtime", "reload", "branch"]) {
      expect(MENU_SRC.split(`data-testid="precision-chat-menu-${id}"`).length - 1).toBe(1);
    }
    // The shell has no bar of its own over a chat
    expect(MOBILE_SRC).not.toContain("ChatMenuItems");
  });

  it("offers a Terminal / Chat switch for the main view when the conversation has a terminal", () => {
    expect(SRC).toContain('data-testid="precision-main-view-switch"');
    expect(SRC).toContain('onSelectMainView("terminal")');
    expect(SRC).toContain('onSelectMainView("chat")');
  });
});

describe("重载对话 in the chat menu (OFF-197)", () => {
  it("shows only when the conversation can be reloaded", () => {
    expect(MENU_SRC).toContain("onReloadThread && reload?.shown ?");
  });

  it("is disabled while the agent answers or a reload runs, saying why", () => {
    expect(MENU_SRC).toContain("disabled={reloadRunning || Boolean(reload.disabledReason)}");
    expect(MENU_SRC).toContain("{reload.disabledReason}</span>");
  });
});

describe("Clone-as-Entity actions in chat header", () => {
  it("removes archive-agent, offers Fork into new Agent, New Clone button, and allows closing any Bot clone session", () => {
    expect(SRC).not.toContain("移除智能体");
    expect(SRC).not.toContain("precision-header-archive-agent-item");
    expect(SRC).toContain('data-testid="precision-header-fork-bot-item"');
    expect(SRC).toContain("独立分叉为新智能体…");
    expect(SRC).toContain('data-testid="precision-header-new-clone"');
    expect(MENU_SRC).toContain("新建分身");
    expect(MENU_SRC).not.toContain("开支线对话");
    expect(SRC).not.toContain("activeThread.id !== activeAgent.terminalId");
    expect(SRC).toContain("deleteChatLabel(activeAgent !== null, isZh)");
    expect(deleteChatLabel(true, true)).toBe("关闭此分身");
  });

  it("renders the icon-only New Clone header button when onStartAgentThread is provided", () => {
    const html = renderHeader({
      mainView: "chat",
      onSelectMainView: () => {},
      onStartAgentThread: () => {},
    });
    expect(ids(html)).toEqual([
      "precision-main-view-chat",
      "precision-main-view-terminal",
      "precision-header-new-clone",
      "precision-stage-expand",
      "precision-header-more-menu",
    ]);
  });

  it("renders the icon-only Open in Terminal button for structured sessions with aria-label and title", () => {
    const html = renderHeader({
      onOpenSessionTerminal: () => {},
    });
    expect(ids(html)).toEqual([
      "precision-header-open-terminal",
      "precision-stage-expand",
      "precision-header-more-menu",
    ]);
    for (const { attrs, text } of buttons(html)) {
      expect(text).toBe("");
      expect(attrs).toMatch(/aria-label="[^"]+"/);
      expect(attrs).toMatch(/title="[^"]+"/);
    }
  });

  it("offers one-click Upgrade to Native Structured in the chat menu for legacy PTY AI sessions", () => {
    expect(MENU_SRC).toContain('data-testid="precision-chat-menu-upgrade-structured"');
    expect(MENU_SRC).toContain("升级为 Structured（无 PTY）");
    expect(SRC).toContain("UpgradeToStructuredDialog");
    expect(SRC).toContain('data-testid="upgrade-to-structured-dialog"');
    expect(SRC).toContain('data-testid="upgrade-to-structured-confirm"');
    expect(SRC).toContain('data-testid="upgrade-to-structured-force-confirm"');
  });
});
