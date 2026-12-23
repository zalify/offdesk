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
import { I18nProvider } from "@/lib/i18n";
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
        displayRef: "",
        dotVariant: "run",
        stageOpen: false,
        hideHeader: false,
        onSelectStageTab: () => {},
        onToggleStage: () => {},
        onRenameThread: () => {},
        onHandoffThread: () => {},
        onSwitchThreadRuntime: () => {},
        onReloadThread: () => {},
        reloadAvailabilityFor: () => ({ shown: true, disabledReason: null }),
        onBranchThread: () => {},
        onTogglePinThread: () => {},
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

describe("PrecisionLiveChatHeader icon buttons (OFF-221)", () => {
  const cases: [string, Partial<PrecisionLiveChatHeaderProps>][] = [
    ["foldable", {}],
    ["desktop with a terminal", { mainView: "chat", onSelectMainView: () => {} }],
    ["a chat with no agent", { activeAgent: null, mainView: "chat", onSelectMainView: () => {} }],
    ["a browser that needs you", { browserNeedsYou: true }],
  ];
  it.each(cases)("shows icons only, each with a name and a tooltip: %s", (_name, props) => {
    const found = buttons(renderHeader(props));
    expect(found.length).toBeGreaterThan(3);
    for (const { attrs, text } of found) {
      expect(text).toBe("");
      expect(attrs).toMatch(/aria-label="[^"]+"/);
      expect(attrs).toMatch(/title="[^"]+"/);
    }
  });

  it("keeps terminal and the side panel out, and the rest in the ⋯ menu", () => {
    const html = renderHeader();
    for (const id of [
      "precision-header-terminal-btn",
      "precision-header-more-menu",
      "precision-stage-expand",
    ]) {
      expect(html).toContain(`data-testid="${id}"`);
    }
    expect(SRC).toContain("<ChatMenuItems");
    expect(SRC).toContain('data-testid="precision-header-pin-item"');
    expect(SRC).toContain('data-testid="precision-header-handoff-item"');
  });

  it("has one button for the right workspace panel (Artifacts, Files, Tasks, Profile)", () => {
    const panelButtons = (props: Partial<PrecisionLiveChatHeaderProps>) =>
      buttons(renderHeader(props))
        .map(({ attrs }) => /data-testid="([^"]+)"/.exec(attrs)?.[1])
        .filter((id) => id === "precision-header-terminal-btn" || id === "precision-stage-expand");
    expect(renderHeader()).not.toContain('data-testid="precision-agent-dossier-btn"');
    expect(renderHeader()).toContain("打开工作台：产物、文件、任务、档案");
    // Foldable without mainView keeps terminal shortcut + workspace drawer button
    expect(panelButtons({ activeAgent: null })).toEqual([
      "precision-header-terminal-btn",
      "precision-stage-expand",
    ]);
    // Desktop switches Chat/Terminal in the left header, and opens the workspace panel on the right
    expect(
      panelButtons({ activeAgent: null, mainView: "chat", onSelectMainView: () => {} }),
    ).toEqual(["precision-stage-expand"]);
    // A new chat has no terminal button, only the workspace expand button
    expect(panelButtons({ activeAgent: null, activeThread: null })).toEqual([
      "precision-stage-expand",
    ]);
  });

  it("offers the runtime switch, reload and side chat once, in the menu phones share", () => {
    for (const id of ["switch-runtime", "reload", "branch"]) {
      expect(MENU_SRC.split(`data-testid="precision-chat-menu-${id}"`).length - 1).toBe(1);
    }
    expect(MOBILE_SRC).toContain("<ChatMenuItems");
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
