// @ts-ignore Vitest runs this in Node; app tsconfig omits @types/node.
import fs from "node:fs";
// @ts-ignore Vitest runs this in Node; app tsconfig omits @types/node.
import path from "node:path";
// @ts-ignore Vitest runs this in Node; app tsconfig omits @types/node.
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  configure,
  openAgentSessionTerminal,
  setAgentSessionModel,
} from "@/lib/api";
import { splitModelEffort } from "@/lib/composerEngineControls";
import { resolveStructuredLaunchModelId } from "@/lib/usePrecisionHubState";
import {
  OpenSessionTerminalDialog,
  openSessionTerminalCommandHint,
  PrecisionLiveChatHeader,
} from "./PrecisionLiveChatHeader.web";
import { BotRuntimeModeSwitchDialog } from "./PrecisionBotSettingsDrawer.web";
import { I18nProvider } from "@/lib/i18n";
import { chatHeading } from "@/lib/chatHeading";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const read = (file: string) => fs.readFileSync(path.join(DIR, file), "utf8") as string;

const HEADER_SRC = read("PrecisionLiveChatHeader.web.tsx");
const NEW_AGENT_SRC = read("PrecisionNewAgentDialog.web.tsx");
const NEW_CHAT_SRC = read("PrecisionNewChatPage.web.tsx");
const LIVE_BRIDGE_SRC = read("PrecisionLiveBridge.web.tsx");
const BOT_DRAWER_SRC = read("PrecisionBotSettingsDrawer.web.tsx");

const baseThread: LocalAgentTaskRecord = {
  id: "sess-struct-1",
  ref: "ODK-42",
  title: "Structured Codex Session",
  cwd: "/work/repo",
  machineId: "machine-1",
  agentKind: "codex",
  status: "in-progress",
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Structured Agent Session API helpers", () => {
  it("setAgentSessionModel posts model_id, effort, and device_id to /api/agent-sessions/{id}/model", async () => {
    configure("http://127.0.0.1:4317", "tok-test");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 204,
      text: async () => "",
    });
    vi.stubGlobal("fetch", fetchMock);

    await setAgentSessionModel("sess/1", "gpt-6.3-astra", "high", "dev-1");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:4317/api/agent-sessions/sess%2F1/model");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      model_id: "gpt-6.3-astra",
      effort: "high",
      device_id: "dev-1",
    });
  });

  it("openAgentSessionTerminal posts to /api/agent-sessions/{id}/open-terminal and returns terminal info", async () => {
    configure("http://127.0.0.1:4317", "tok-test");
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          terminal_id: "term-99",
          machine_id: "machine-1",
          agent_kind: "claude",
        }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const res = await openAgentSessionTerminal("sess-42", {
      deviceId: "dev-1",
      cols: 120,
      rows: 36,
    });

    expect(res).toEqual({
      terminal_id: "term-99",
      machine_id: "machine-1",
      agent_kind: "claude",
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:4317/api/agent-sessions/sess-42/open-terminal");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      device_id: "dev-1",
      cols: 120,
      rows: 36,
    });
  });

  it("splits and formats model::effort pairs cleanly for structured sessions", () => {
    expect(splitModelEffort("gpt-6.3-astra::high")).toEqual({
      modelId: "gpt-6.3-astra",
      effort: "high",
    });
    expect(splitModelEffort("claude-opus-5-5::max")).toEqual({
      modelId: "claude-opus-5-5",
      effort: "max",
    });
    expect(resolveStructuredLaunchModelId("codex", "gpt-6.3-astra", "high")).toBe(
      "gpt-6.3-astra::high",
    );
    expect(resolveStructuredLaunchModelId("claude", "default", "high")).toBeUndefined();
    expect(resolveStructuredLaunchModelId("antigravity", "gemini-4-neon", "high")).toBe(
      "gemini-4-neon-high",
    );
  });
});

describe("Open in Terminal secondary confirmation Dialog", () => {
  it("builds accurate resume command hints for Claude, Codex, and Antigravity", () => {
    expect(openSessionTerminalCommandHint("claude", "sess-c1")).toBe(
      "claude --resume sess-c1",
    );
    expect(openSessionTerminalCommandHint("codex", "thread-x2")).toBe(
      "codex resume thread-x2",
    );
    expect(openSessionTerminalCommandHint("antigravity", "conv-a3")).toBe(
      "agy --conversation conv-a3",
    );
  });

  it("renders confirmation dialog explaining raw PTY resume with working Cancel and Confirm actions", () => {
    // Walk the React element tree returned by OpenSessionTerminalDialog (Base UI Dialog portals in DOM)
    function collectElements(node: unknown, out: Array<{ type: unknown; props: Record<string, unknown> }> = []) {
      if (!node || typeof node !== "object") return out;
      if (Array.isArray(node)) {
        for (const item of node) collectElements(item, out);
        return out;
      }
      const el = node as { type?: unknown; props?: Record<string, unknown> };
      if (el.props) {
        out.push({ type: el.type, props: el.props });
        collectElements(el.props.children, out);
      }
      return out;
    }
    function collectText(node: unknown): string {
      if (typeof node === "string" || typeof node === "number") return String(node);
      if (!node || typeof node !== "object") return "";
      if (Array.isArray(node)) return node.map(collectText).join(" ");
      const el = node as { props?: { children?: unknown } };
      return collectText(el.props?.children);
    }

    const onClose = vi.fn();
    const onConfirm = vi.fn();
    const treeZh = OpenSessionTerminalDialog({
      target: baseThread,
      acpSessionId: "codex-thread-9",
      isZh: true,
      onClose,
      onConfirm,
    });
    const elements = collectElements(treeZh);
    const dialogEl = elements.find((e) => e.props["data-testid"] === "open-session-terminal-dialog");
    expect(dialogEl?.props.open).toBe(true);

    const textZh = collectText(treeZh);
    expect(textZh).toContain("claude --resume");
    expect(textZh).toContain("codex resume");
    expect(textZh).toContain("agy --conversation");
    expect(textZh).toContain("codex resume codex-thread-9");
    expect(textZh).toContain("取消");
    expect(textZh).toContain("确认在终端中打开");

    const cancelBtn = elements.find((e) => e.props["data-testid"] === "open-session-terminal-cancel");
    const confirmBtn = elements.find((e) => e.props["data-testid"] === "open-session-terminal-confirm");
    expect(cancelBtn).toBeDefined();
    expect(confirmBtn).toBeDefined();

    // Clicking Cancel closes the dialog without triggering takeover.
    (cancelBtn!.props.onClick as () => void)();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();

    // Clicking Confirm invokes onConfirm with the target session record.
    (confirmBtn!.props.onClick as () => void)();
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onConfirm).toHaveBeenCalledWith(baseThread);

    // English copy & closed state when target is null.
    const treeEn = OpenSessionTerminalDialog({
      target: { ...baseThread, agentKind: "claude" },
      acpSessionId: "claude-sess-7",
      isZh: false,
      onClose: () => {},
      onConfirm: () => {},
    });
    const textEn = collectText(treeEn);
    expect(textEn).toContain("claude --resume claude-sess-7");
    expect(textEn).toContain("Cancel");
    expect(textEn).toContain("Open in Terminal");

    const closedTree = OpenSessionTerminalDialog({
      target: null,
      isZh: true,
      onClose: () => {},
      onConfirm: () => {},
    });
    expect(
      collectElements(closedTree).find(
        (e) => e.props["data-testid"] === "open-session-terminal-dialog",
      )?.props.open,
    ).toBe(false);
    // Also verify SSR render doesn't throw when closed.
    expect(
      renderToStaticMarkup(
        createElement(OpenSessionTerminalDialog, {
          target: null,
          isZh: true,
          onClose: () => {},
          onConfirm: () => {},
        }),
      ),
    ).toBe("");
  });

  it("never triggers onOpenSessionTerminal directly on header or menu click without opening the confirmation dialog", () => {
    // Both header button and overflow menu item must route through setConfirmOpenTerminal
    const headerTriggerIdx = HEADER_SRC.indexOf('data-testid="precision-header-open-terminal"');
    const menuTriggerIdx = HEADER_SRC.indexOf('data-testid="precision-header-open-terminal-item"');
    expect(headerTriggerIdx).toBeGreaterThan(-1);
    expect(menuTriggerIdx).toBeGreaterThan(-1);

    const headerChunk = HEADER_SRC.slice(headerTriggerIdx, headerTriggerIdx + 220);
    const menuChunk = HEADER_SRC.slice(menuTriggerIdx, menuTriggerIdx + 220);
    expect(headerChunk).toContain("setConfirmOpenTerminal(activeThread)");
    expect(headerChunk).not.toContain("onOpenSessionTerminal(");
    expect(menuChunk).toContain("setConfirmOpenTerminal(activeThread)");
    expect(menuChunk).not.toContain("onOpenSessionTerminal(");
    expect(HEADER_SRC).toContain("<OpenSessionTerminalDialog");
  });
});

describe("Structured vs PTY mode selector and LiveBridge wiring", () => {
  it("exposes clear Structured Native vs Terminal PTY mode options in New Agent dialog and New Chat page", () => {
    expect(NEW_AGENT_SRC).toContain('data-testid="new-agent-session-mode"');
    expect(NEW_AGENT_SRC).toContain('data-testid="new-agent-mode-structured"');
    expect(NEW_AGENT_SRC).toContain('data-testid="new-agent-mode-pty"');
    expect(NEW_AGENT_SRC).toContain("原生结构化模式（免终端，秒切模型）");
    expect(NEW_AGENT_SRC).toContain("终端 PTY 模式");

    expect(NEW_CHAT_SRC).toContain('data-testid="new-chat-mode-structured"');
    expect(NEW_CHAT_SRC).toContain('data-testid="new-chat-mode-pty"');
    expect(NEW_CHAT_SRC).toContain("原生结构化模式（免终端，秒切模型）");
    expect(NEW_CHAT_SRC).toContain("终端 PTY 模式");
  });

  it("wires structured sessions to setAgentSessionModel and openAgentSessionTerminal in PrecisionLiveBridge", () => {
    expect(LIVE_BRIDGE_SRC).toContain("setAgentSessionModel(");
    expect(LIVE_BRIDGE_SRC).toContain("openAgentSessionTerminal(");
    expect(LIVE_BRIDGE_SRC).toContain("onOpenSessionTerminal={");
    expect(LIVE_BRIDGE_SRC).toContain("switchBotRuntimeMode(");
    expect(LIVE_BRIDGE_SRC).toContain("onSwitchRuntimeMode={handleSwitchBotRuntimeMode}");
  });

  it("follows the new structured session id after switchTerminalRuntime and switchBotRuntime in PrecisionLiveBridge", () => {
    expect(LIVE_BRIDGE_SRC).toContain("const nextThreadId = res.terminal_id?.trim() || thread.id;");
    expect(LIVE_BRIDGE_SRC).toContain("if (nextThreadId !== thread.id)");
    expect(LIVE_BRIDGE_SRC).toContain("setActiveThreadId(nextThreadId);");
    expect(LIVE_BRIDGE_SRC).toContain("const nextThreadId = resolveBotActiveThreadId(result.bot) || null;");
    expect(LIVE_BRIDGE_SRC).toContain("a.structuredSessionId === thread.id");
  });
});

describe("Wave 3: Bot runtime mode switching UI & structured Bot header", () => {
  function collectElements(
    node: unknown,
    out: Array<{ type: unknown; props: Record<string, unknown> }> = [],
  ) {
    if (!node || typeof node !== "object") return out;
    if (Array.isArray(node)) {
      for (const item of node) collectElements(item, out);
      return out;
    }
    const el = node as { type?: unknown; props?: Record<string, unknown> };
    if (el.props) {
      out.push({ type: el.type, props: el.props });
      collectElements(el.props.children, out);
    }
    return out;
  }

  function collectText(node: unknown): string {
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (!node || typeof node !== "object") return "";
    if (Array.isArray(node)) return node.map(collectText).join(" ");
    const el = node as { props?: { children?: unknown } };
    return collectText(el.props?.children);
  }

  it("exposes 运行通道 row, badges, and toggle buttons in PrecisionBotSettingsDrawer", () => {
    expect(BOT_DRAWER_SRC).toContain('data-testid="bot-drawer-runtime-mode-row"');
    expect(BOT_DRAWER_SRC).toContain('data-testid="bot-drawer-runtime-mode-badge"');
    expect(BOT_DRAWER_SRC).toContain('data-testid="bot-drawer-switch-runtime-mode"');
    expect(BOT_DRAWER_SRC).toContain("运行通道");
    expect(BOT_DRAWER_SRC).toContain("原生结构化（免终端）");
    expect(BOT_DRAWER_SRC).toContain("终端 PTY");
    expect(BOT_DRAWER_SRC).toContain("切到原生结构化模式");
    expect(BOT_DRAWER_SRC).toContain("切回终端 PTY");
  });

  it("BotRuntimeModeSwitchDialog explains reversible switch, defaults carry_context=true, and handles confirm/cancel/error", () => {
    const onOpenChange = vi.fn();
    const onCarryContextChange = vi.fn();
    const onConfirm = vi.fn();

    const treeToStructured = BotRuntimeModeSwitchDialog({
      open: true,
      onOpenChange,
      agentName: "Nova",
      targetMode: "structured",
      carryContext: true,
      onCarryContextChange,
      switching: false,
      error: null,
      isZh: true,
      onConfirm,
    });
    const elements = collectElements(treeToStructured);
    const text = collectText(treeToStructured);
    expect(text).toContain("切到原生结构化模式？");
    expect(text).toContain("携带当前对话上下文");
    expect(text).toContain("可逆");

    const checkbox = elements.find(
      (e) => e.props["data-testid"] === "bot-drawer-runtime-mode-carry-context",
    );
    expect(checkbox?.props.checked).toBe(true);
    (checkbox!.props.onCheckedChange as (v: boolean) => void)(false);
    expect(onCarryContextChange).toHaveBeenCalledWith(false);

    const cancelBtn = elements.find(
      (e) => e.props["data-testid"] === "bot-drawer-switch-runtime-mode-cancel",
    );
    (cancelBtn!.props.onClick as () => void)();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();

    const confirmBtn = elements.find(
      (e) => e.props["data-testid"] === "bot-drawer-switch-runtime-mode-confirm",
    );
    (confirmBtn!.props.onClick as () => void)();
    expect(onConfirm).toHaveBeenCalledTimes(1);

    // Structured -> PTY with inline error banner and loading lock
    const treeToPtyError = BotRuntimeModeSwitchDialog({
      open: true,
      onOpenChange,
      agentName: "Nova",
      targetMode: "pty",
      carryContext: true,
      onCarryContextChange,
      switching: true,
      error: "Machine offline",
      isZh: true,
      onConfirm,
    });
    const errElements = collectElements(treeToPtyError);
    expect(collectText(treeToPtyError)).toContain("切回终端 PTY 模式？");
    const errBanner = errElements.find(
      (e) => e.props["data-testid"] === "bot-drawer-runtime-mode-error-banner",
    );
    expect(errBanner?.props.title).toBe("Machine offline");
    const lockedConfirm = errElements.find(
      (e) => e.props["data-testid"] === "bot-drawer-switch-runtime-mode-confirm",
    );
    expect(lockedConfirm?.props.disabled).toBe(true);
  });

  it("shows subtle structured runtime badge on structured Bot header and keeps Open-in-Terminal confirmation intact", () => {
    const structuredAgent: PrecisionAgentMember = {
      id: "bot-1",
      terminalId: "sess-struct-1",
      machineId: "machine-1",
      name: "Nova",
      status: "idle",
      runtimeMode: "structured",
      structuredSessionId: "sess-struct-1",
    };
    const htmlStructured = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionLiveChatHeader, {
          activeThread: baseThread,
          activeAgent: structuredAgent,
          heading: chatHeading({
            thread: baseThread,
            agent: structuredAgent,
            isZh: true,
          }),
          stageOpen: false,
          hideHeader: false,
          place: { density: "dense" },
          onSelectStageTab: () => {},
          onToggleStage: () => {},
          onOpenSessionTerminal: () => {},
        }),
      }),
    );
    expect(htmlStructured).toContain('data-testid="precision-header-runtime-mode-badge"');
    expect(htmlStructured).toContain("结构化");
    expect(htmlStructured).toContain('data-testid="precision-header-open-terminal"');

    // Default PTY Bot does NOT render the structured badge
    const ptyAgent: PrecisionAgentMember = {
      ...structuredAgent,
      runtimeMode: "pty",
      structuredSessionId: null,
    };
    const htmlPty = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialPreference: "zh-CN",
        children: createElement(PrecisionLiveChatHeader, {
          activeThread: baseThread,
          activeAgent: ptyAgent,
          heading: chatHeading({
            thread: baseThread,
            agent: ptyAgent,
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
    expect(htmlPty).not.toContain('data-testid="precision-header-runtime-mode-badge"');
  });
});
