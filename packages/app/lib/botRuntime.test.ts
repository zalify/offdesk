import { describe, expect, it } from "vitest";

import {
  botEngineLabel,
  defaultSwitchTarget,
  isBusySwitchError,
  normalizeBotEngine,
  runtimeOptionsForBot,
  shouldShowHookUpgrade,
} from "./botRuntime";

describe("normalizeBotEngine / botEngineLabel", () => {
  it("normalizes known engine names and aliases", () => {
    expect(normalizeBotEngine("claude")).toBe("claude");
    expect(normalizeBotEngine("Claude Code")).toBe("claude");
    expect(normalizeBotEngine("codex")).toBe("codex");
    expect(normalizeBotEngine("antigravity")).toBe("antigravity");
    expect(normalizeBotEngine("AGY")).toBe("antigravity");
    expect(normalizeBotEngine(null)).toBeNull();
    expect(normalizeBotEngine("unknown")).toBeNull();
  });

  it("formats display labels cleanly", () => {
    expect(botEngineLabel("claude")).toBe("Claude Code");
    expect(botEngineLabel("codex")).toBe("Codex");
    expect(botEngineLabel("agy")).toBe("Antigravity");
    expect(botEngineLabel("custom")).toBe("custom");
    expect(botEngineLabel(null)).toBe("未识别");
  });
});

describe("runtimeOptionsForBot / defaultSwitchTarget", () => {
  it("marks current and uninstalled engines as disabled with clear badges", () => {
    const opts = runtimeOptionsForBot("antigravity", [
      { agent: "antigravity" },
      { agent: "codex" },
    ]);
    expect(opts).toEqual([
      { id: "claude", label: "Claude Code", isCurrent: false, installed: false, disabled: true, badge: "未安装" },
      { id: "codex", label: "Codex", isCurrent: false, installed: true, disabled: false, badge: null },
      { id: "antigravity", label: "Antigravity", isCurrent: true, installed: true, disabled: true, badge: "当前" },
    ]);
    expect(defaultSwitchTarget("antigravity", [{ agent: "antigravity" }, { agent: "codex" }])).toBe("codex");
  });

  it("leaves non-current engines selectable when machine agent report is absent/empty", () => {
    const opts = runtimeOptionsForBot("claude", []);
    expect(opts.filter((o) => !o.disabled).map((o) => o.id)).toEqual(["codex", "antigravity"]);
    expect(defaultSwitchTarget("claude", null)).toBe("codex");
  });

  it("returns null target when no alternative engine is installed", () => {
    expect(defaultSwitchTarget("claude", [{ agent: "claude" }])).toBeNull();
  });
});

describe("isBusySwitchError", () => {
  it("recognizes busy 409 conflict errors", () => {
    expect(isBusySwitchError(Object.assign(new Error("Bot is currently working"), { status: 409 }))).toBe(true);
    expect(isBusySwitchError(Object.assign(new Error("machine is offline"), { status: 409 }))).toBe(false);
    expect(isBusySwitchError(new Error("network failed"))).toBe(false);
  });
});

describe("shouldShowHookUpgrade", () => {
  it("shows only for online unhooked Claude Bots that are not mid-transition", () => {
    expect(shouldShowHookUpgrade({ engine: "claude", run_reporting: false, machine_online: true, sleep_state: "active" })).toBe(true);
    expect(shouldShowHookUpgrade({ engine: "claude", run_reporting: true, machine_online: true, sleep_state: "active" })).toBe(false);
    expect(shouldShowHookUpgrade({ engine: "antigravity", run_reporting: false, machine_online: true, sleep_state: "active" })).toBe(false);
    expect(shouldShowHookUpgrade({ engine: "claude", run_reporting: false, machine_online: false, sleep_state: "active" })).toBe(false);
    expect(shouldShowHookUpgrade({ engine: "claude", run_reporting: false, machine_online: true, sleep_state: "waking" })).toBe(false);
  });
});
