import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./orchestrationApi", () => ({ orchRequest: vi.fn() }));

import { orchRequest } from "./orchestrationApi";
import {
  adoptTerminalBot,
  archiveTerminalBot,
  dispatcherPath,
  forkBotFromSession,
  getDispatcher,
  hibernateBot,
  listArchivedTerminalBots,
  sendToDispatcher,
  listMachineAgents,
  markBotSeen,
  normalizeBotRuntimeMode,
  normalizeBotStructuredSessionId,
  restartBot,
  restoreTerminalBot,
  sendToBot,
  patchTerminalBot,
  startAgentRun,
  startSideChat,
  switchBotRuntime,
  switchBotRuntimeMode,
  upgradeBotHooks,
  wakeBot,
} from "./terminalBotsApi";

const request = vi.mocked(orchRequest);

beforeEach(() => {
  request.mockReset();
  request.mockResolvedValue(undefined);
});

describe("adoptTerminalBot", () => {
  it("sends is_manager only when true and drops empty optional fields", async () => {
    await adoptTerminalBot({ terminal_id: "t1", name: "Boss", role: " ", space_id: null, is_manager: true });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots", {
      terminal_id: "t1",
      name: "Boss",
      is_manager: true,
    });
    await adoptTerminalBot({ terminal_id: "t2", name: "Worker", is_manager: false });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots", {
      terminal_id: "t2",
      name: "Worker",
    });
  });
});

describe("patchTerminalBot", () => {
  it("passes is_manager through, including false (clear)", async () => {
    await patchTerminalBot("b 1", { is_manager: false });
    expect(request).toHaveBeenLastCalledWith("PATCH", "/api/terminal-bots/b%201", { is_manager: false });
  });

  it("passes keep_awake and idle_ttl_minutes through", async () => {
    await patchTerminalBot("b1", { keep_awake: true, idle_ttl_minutes: 60 });
    expect(request).toHaveBeenLastCalledWith("PATCH", "/api/terminal-bots/b1", {
      keep_awake: true,
      idle_ttl_minutes: 60,
    });
    await patchTerminalBot("b1", { keep_awake: false, idle_ttl_minutes: null });
    expect(request).toHaveBeenLastCalledWith("PATCH", "/api/terminal-bots/b1", {
      keep_awake: false,
      idle_ttl_minutes: null,
    });
  });

  it("passes group (including null clear) and handle through", async () => {
    await patchTerminalBot("b1", { group: "核心中台", handle: "core-ops" });
    expect(request).toHaveBeenLastCalledWith("PATCH", "/api/terminal-bots/b1", {
      group: "核心中台",
      handle: "core-ops",
    });
    await patchTerminalBot("b1", { group: null });
    expect(request).toHaveBeenLastCalledWith("PATCH", "/api/terminal-bots/b1", {
      group: null,
    });
  });
});

describe("hibernateBot / wakeBot", () => {
  it("posts to /hibernate and unwraps the bot view", async () => {
    request.mockResolvedValueOnce({ bot: { id: "b/1", sleep_state: "hibernated" } });
    await expect(hibernateBot("b/1")).resolves.toEqual({ id: "b/1", sleep_state: "hibernated" });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b%2F1/hibernate");
  });

  it("posts to /wake and unwraps the bot view", async () => {
    request.mockResolvedValueOnce({ bot: { id: "b/1", sleep_state: "waking" } });
    await expect(wakeBot("b/1")).resolves.toEqual({ id: "b/1", sleep_state: "waking" });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b%2F1/wake");
  });

  it("posts to /restart with optional force/fresh flags and unwraps the bot view", async () => {
    request.mockResolvedValueOnce({ bot: { id: "b/1", sleep_state: "waking" } });
    await expect(restartBot("b/1")).resolves.toEqual({ id: "b/1", sleep_state: "waking" });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b%2F1/restart", {});

    request.mockResolvedValueOnce({ bot: { id: "b1", sleep_state: "waking" } });
    await expect(restartBot("b1", { force: false, fresh: true })).resolves.toEqual({
      id: "b1",
      sleep_state: "waking",
    });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b1/restart", {
      force: false,
      fresh: true,
    });

    request.mockResolvedValueOnce({ bot: { id: "b1", sleep_state: "waking" } });
    await expect(restartBot("b1", { force: true })).resolves.toEqual({
      id: "b1",
      sleep_state: "waking",
    });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b1/restart", {
      force: true,
    });
  });
});

describe("switchBotRuntime / upgradeBotHooks", () => {
  it("posts to /switch-runtime with only defined optional flags", async () => {
    request.mockResolvedValueOnce({ bot: { id: "b/1", engine: "codex" }, carried_messages: 6 });
    await expect(
      switchBotRuntime("b/1", { agent: "codex", carry_context: true, wake: false }),
    ).resolves.toEqual({ bot: { id: "b/1", engine: "codex" }, carried_messages: 6 });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b%2F1/switch-runtime", {
      agent: "codex",
      carry_context: true,
      wake: false,
    });

    request.mockResolvedValueOnce({ bot: { id: "b1", engine: "claude" }, carried_messages: 0 });
    await switchBotRuntime("b1", { agent: "claude", force: true });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b1/switch-runtime", {
      agent: "claude",
      force: true,
    });
  });

  it("posts to /upgrade-hooks and unwraps the bot view", async () => {
    request.mockResolvedValueOnce({ bot: { id: "b/1", sleep_state: "waking" } });
    await expect(upgradeBotHooks("b/1")).resolves.toEqual({ id: "b/1", sleep_state: "waking" });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b%2F1/upgrade-hooks");
  });
});

describe("switchBotRuntimeMode and runtime_mode defensive defaults", () => {
  it("defensively defaults missing/unknown runtime_mode to pty and blank structured_session_id to null", () => {
    expect(normalizeBotRuntimeMode(undefined)).toBe("pty");
    expect(normalizeBotRuntimeMode(null)).toBe("pty");
    expect(normalizeBotRuntimeMode("")).toBe("pty");
    expect(normalizeBotRuntimeMode("pty")).toBe("pty");
    expect(normalizeBotRuntimeMode("legacy")).toBe("pty");
    expect(normalizeBotRuntimeMode("structured")).toBe("structured");

    expect(normalizeBotStructuredSessionId(undefined)).toBeNull();
    expect(normalizeBotStructuredSessionId(null)).toBeNull();
    expect(normalizeBotStructuredSessionId("   ")).toBeNull();
    expect(normalizeBotStructuredSessionId("  sess-42  ")).toBe("sess-42");
  });

  it("posts to /api/terminal-bots/{id}/runtime-mode with only defined optional fields", async () => {
    const structuredRes = {
      bot: {
        id: "b/1",
        runtime_mode: "structured",
        structured_session_id: "sess-99",
      },
      structured_session_id: "sess-99",
      resumed_session_ref: "claude-abc",
    };
    request.mockResolvedValueOnce(structuredRes);
    await expect(
      switchBotRuntimeMode("b/1", {
        mode: "structured",
        carry_context: true,
      }),
    ).resolves.toEqual(structuredRes);
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/terminal-bots/b%2F1/runtime-mode",
      {
        mode: "structured",
        carry_context: true,
      },
    );

    const ptyRes = {
      bot: {
        id: "b1",
        runtime_mode: "pty",
        structured_session_id: null,
        terminal_id: "term-1",
      },
      structured_session_id: null,
    };
    request.mockResolvedValueOnce(ptyRes);
    await expect(
      switchBotRuntimeMode("b1", { mode: "pty", force: true }),
    ).resolves.toEqual(ptyRes);
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/terminal-bots/b1/runtime-mode",
      {
        mode: "pty",
        force: true,
      },
    );
  });
});

describe("startSideChat", () => {
  it("posts the conversation to branch from to /api/side-chats", async () => {
    await startSideChat({
      machine_id: "m1",
      agent: "codex",
      cwd: "/work",
      label: " ",
      device_id: "dev",
      fork_of: "t-main",
    });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/side-chats", {
      machine_id: "m1",
      agent: "codex",
      cwd: "/work",
      device_id: "dev",
      fork_of: "t-main",
    });
  });
});

describe("startAgentRun", () => {
  it("posts to /api/agent-runs and omits blank optional fields", async () => {
    await startAgentRun({
      machine_id: "m1",
      agent: "claude",
      cwd: "/work",
      space_id: "",
      label: "  ",
      device_id: "dev",
    });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/agent-runs", {
      machine_id: "m1",
      agent: "claude",
      cwd: "/work",
      device_id: "dev",
    });
  });

  it("sends bot only when true", async () => {
    const base = { machine_id: "m1", agent: "claude" as const, cwd: "/work", device_id: "dev" };
    await startAgentRun({ ...base, bot: true });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/agent-runs", { ...base, bot: true });
    await startAgentRun({ ...base, bot: false });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/agent-runs", base);
  });

  it("sends worktree and manager only when true", async () => {
    const base = { machine_id: "m1", agent: "claude" as const, cwd: "/work", device_id: "dev", bot: true };
    await startAgentRun({ ...base, worktree: true, manager: false });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/agent-runs", { ...base, worktree: true });
    await startAgentRun({ ...base, worktree: false, manager: true });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/agent-runs", { ...base, manager: true });
  });

  it("keeps space_id, label, prompt, external_ref and permission_mode when given", async () => {
    await startAgentRun({
      machine_id: "m1",
      agent: "codex",
      cwd: "~/proj",
      space_id: "s1",
      label: "Boss",
      prompt: "Please work on task ODK-2",
      external_ref: "ODK-2",
      permission_mode: "auto",
      device_id: "dev",
    });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/agent-runs", {
      machine_id: "m1",
      agent: "codex",
      cwd: "~/proj",
      space_id: "s1",
      label: "Boss",
      prompt: "Please work on task ODK-2",
      external_ref: "ODK-2",
      permission_mode: "auto",
      device_id: "dev",
    });
  });

  it("omits blank prompt and external_ref", async () => {
    await startAgentRun({
      machine_id: "m1",
      agent: "antigravity",
      cwd: "~/proj",
      prompt: "   ",
      external_ref: "",
      device_id: "dev",
    });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/agent-runs", {
      machine_id: "m1",
      agent: "antigravity",
      cwd: "~/proj",
      device_id: "dev",
    });
  });
});

describe("listMachineAgents", () => {
  it("encodes the machine id and returns an empty list for an empty body", async () => {
    expect(await listMachineAgents("m/1")).toEqual([]);
    expect(request).toHaveBeenLastCalledWith("GET", "/api/machines/m%2F1/agents", undefined, undefined);
    request.mockResolvedValueOnce([{ agent: "claude", version: "2.0" }]);
    expect(await listMachineAgents("m1")).toEqual([{ agent: "claude", version: "2.0" }]);
  });
});

describe("dispatcher helpers", () => {
  it("maps a null space to `default` and encodes ids", () => {
    expect(dispatcherPath(null)).toBe("/api/spaces/default/dispatcher");
    expect(dispatcherPath("s/1")).toBe("/api/spaces/s%2F1/dispatcher");
  });

  it("sends trimmed text with optional machine and device", async () => {
    await sendToDispatcher("s1", "  plan the week ", " m1 ", "dev");
    expect(request).toHaveBeenLastCalledWith("POST", "/api/spaces/s1/dispatcher/messages", {
      text: "plan the week",
      machine_id: "m1",
      device_id: "dev",
    });
    await sendToDispatcher(null, "hi");
    expect(request).toHaveBeenLastCalledWith("POST", "/api/spaces/default/dispatcher/messages", { text: "hi" });
  });

  it("reads the dispatcher bot or null", async () => {
    expect(await getDispatcher(null)).toBeNull();
    request.mockResolvedValueOnce({ bot: { id: "b1" } });
    expect(await getDispatcher("s1")).toEqual({ id: "b1" });
    expect(request).toHaveBeenLastCalledWith("GET", "/api/spaces/s1/dispatcher", undefined, undefined);
  });
});

describe("sendToBot", () => {
  it("posts the trimmed text to the Bot's messages route", async () => {
    request.mockResolvedValue({ queued: true, message_id: "m1" });
    await expect(sendToBot("b/1", "  查一下日志 \n")).resolves.toEqual({ queued: true, message_id: "m1" });
    expect(request).toHaveBeenLastCalledWith("POST", "/api/terminal-bots/b%2F1/messages", { text: "查一下日志" });
  });

  it("refuses an empty text without calling the hub", async () => {
    await expect(sendToBot("b1", "  \n ")).rejects.toThrow("消息不能为空");
    expect(request).not.toHaveBeenCalled();
  });
});

describe("markBotSeen", () => {
  it("puts to the Bot's seen route", async () => {
    request.mockResolvedValue({ seen_at: 5 });
    await expect(markBotSeen("b1")).resolves.toEqual({ seen_at: 5 });
    expect(request).toHaveBeenLastCalledWith("PUT", "/api/terminal-bots/b1/seen");
  });
});

describe("archiveTerminalBot / listArchivedTerminalBots / restoreTerminalBot", () => {
  it("deletes without query string by default and appends ?force=true when requested", async () => {
    request.mockResolvedValueOnce({ id: "b/1", archived_at: 100 });
    await expect(archiveTerminalBot("b/1")).resolves.toEqual({
      id: "b/1",
      archived_at: 100,
    });
    expect(request).toHaveBeenLastCalledWith("DELETE", "/api/terminal-bots/b%2F1");

    request.mockResolvedValueOnce({ id: "b/1", archived_at: 200 });
    await expect(archiveTerminalBot("b/1", { force: true })).resolves.toEqual({
      id: "b/1",
      archived_at: 200,
    });
    expect(request).toHaveBeenLastCalledWith(
      "DELETE",
      "/api/terminal-bots/b%2F1?force=true",
    );
  });

  it("lists archived bots with optional space scope", async () => {
    request.mockResolvedValueOnce([{ id: "b1", archived_at: 300 }]);
    await expect(listArchivedTerminalBots()).resolves.toEqual([
      { id: "b1", archived_at: 300 },
    ]);
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/terminal-bots/archived",
      undefined,
      undefined,
    );

    request.mockResolvedValueOnce([]);
    await listArchivedTerminalBots({ kind: "space", id: "sp/1" });
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/terminal-bots/archived?space_id=sp%2F1",
      undefined,
      undefined,
    );

    request.mockResolvedValueOnce([]);
    await listArchivedTerminalBots({ kind: "default" });
    expect(request).toHaveBeenLastCalledWith(
      "GET",
      "/api/terminal-bots/archived?unscoped=true",
      undefined,
      undefined,
    );
  });

  it("restores an archived bot via POST /restore", async () => {
    request.mockResolvedValueOnce({ id: "b/1", archived_at: null });
    await expect(restoreTerminalBot("b/1")).resolves.toEqual({
      id: "b/1",
      archived_at: null,
    });
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/terminal-bots/b%2F1/restore",
    );
  });
});

describe("forkBotFromSession", () => {
  it("posts trimmed fields to /api/terminal-bots/fork-from-session and omits blank optionals", async () => {
    const result = {
      bot: { id: "b-new", terminal_id: "t-clone", name: "SEO 专家" },
      source_bot: { id: "b-src", terminal_id: "", name: "原智能体" },
      copied_soul: true,
      copied_rules: 3,
    };
    request.mockResolvedValueOnce(result);
    await expect(
      forkBotFromSession({
        terminal_id: "t-clone",
        name: "  SEO 专家  ",
        handle: " @seo ",
        role: " 独立站 SEO ",
        group: "  ",
        space_id: "sp-1",
        inherit_soul: true,
        inherit_rules: true,
      }),
    ).resolves.toEqual(result);
    expect(request).toHaveBeenLastCalledWith(
      "POST",
      "/api/terminal-bots/fork-from-session",
      {
        terminal_id: "t-clone",
        name: "SEO 专家",
        handle: "seo",
        role: "独立站 SEO",
        space_id: "sp-1",
        inherit_soul: true,
        inherit_rules: true,
      },
    );
  });
});
