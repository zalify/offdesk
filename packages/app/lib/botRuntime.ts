// Pure helpers for Bot runtime display, availability, hook upgrade visibility, and switching.

import type { InstalledAgent } from "@offdesk/shared";

import type { BotRuntimeAgent, TerminalBot } from "./terminalBotsApi";

export interface BotRuntimeOption {
  id: BotRuntimeAgent;
  label: string;
}

export const BOT_RUNTIME_OPTIONS: ReadonlyArray<BotRuntimeOption> = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity" },
];

export interface ResolvedRuntimeOption extends BotRuntimeOption {
  isCurrent: boolean;
  installed: boolean;
  disabled: boolean;
  badge: "当前" | "未安装" | null;
}

/** Normalize raw engine strings (`"claude"`, `"codex"`, `"antigravity"`, `"agy"`) to a known runtime id. */
export function normalizeBotEngine(engine?: string | null): BotRuntimeAgent | null {
  const key = engine?.trim().toLowerCase();
  if (!key) return null;
  if (key === "claude" || key === "claude code") return "claude";
  if (key === "codex") return "codex";
  if (key === "antigravity" || key === "agy") return "antigravity";
  return null;
}

/** Human-friendly display label for a Bot's current engine. */
export function botEngineLabel(engine?: string | null): string {
  const normalized = normalizeBotEngine(engine);
  if (normalized) {
    return BOT_RUNTIME_OPTIONS.find((opt) => opt.id === normalized)!.label;
  }
  const trimmed = engine?.trim();
  return trimmed || "未识别";
}

/**
 * Resolve selectable runtime choices for a Bot given the machine's reported installed agents.
 * An empty or null `installedAgents` list means "not reported yet", keeping all non-current
 * engines selectable rather than falsely blocking the user.
 */
export function runtimeOptionsForBot(
  currentEngine: string | null | undefined,
  installedAgents: readonly Pick<InstalledAgent, "agent">[] | null,
): ResolvedRuntimeOption[] {
  const current = normalizeBotEngine(currentEngine);
  const hasReport = Boolean(installedAgents && installedAgents.length > 0);
  return BOT_RUNTIME_OPTIONS.map((opt) => {
    const isCurrent = opt.id === current;
    const installed = !hasReport || installedAgents!.some((a) => a.agent === opt.id);
    const disabled = isCurrent || !installed;
    const badge = isCurrent ? "当前" : !installed ? "未安装" : null;
    return { ...opt, isCurrent, installed, disabled, badge };
  });
}

/** Pick the first available non-current runtime as the initial selection in the switch dialog. */
export function defaultSwitchTarget(
  currentEngine: string | null | undefined,
  installedAgents: readonly Pick<InstalledAgent, "agent">[] | null,
): BotRuntimeAgent | null {
  return runtimeOptionsForBot(currentEngine, installedAgents).find((o) => !o.disabled)?.id ?? null;
}

/** True when a switch error indicates the Bot is busy (working/waiting) and can be force-switched. */
export function isBusySwitchError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const status = (err as { status?: unknown }).status;
  const message =
    err instanceof Error
      ? err.message
      : typeof (err as { message?: unknown }).message === "string"
        ? (err as { message: string }).message
        : "";
  const lower = message.toLowerCase();
  if (status === 409 && /(busy|working|waiting|not idle|idle|在做|忙碌|运行中)/.test(lower)) {
    return true;
  }
  return /(busy|working|waiting|not idle)/.test(lower);
}

/** True for an adopted Claude Bot without hooks (`run_reporting === false`) on an online machine. */
export function shouldShowHookUpgrade(
  bot: Pick<TerminalBot, "engine" | "run_reporting" | "machine_online" | "sleep_state">,
): boolean {
  if (bot.machine_online === false) return false;
  const sleep = bot.sleep_state ?? "active";
  if (sleep === "waking" || sleep === "hibernating") return false;
  return normalizeBotEngine(bot.engine) === "claude" && bot.run_reporting === false;
}
