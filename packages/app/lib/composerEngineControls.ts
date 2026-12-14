import type { ConversationAgentBrand } from "@/components/PrecisionAgentIcon.web";

export interface EngineModelOption {
  id: string;
  label: string;
  shortLabel: string;
}

export interface EngineEffortOption {
  id: string;
  label: string;
  shortLabel: string;
}

export interface EngineSlashCommand {
  id: string;
  command: string;
  labelZh: string;
  labelEn: string;
  descZh: string;
  descEn: string;
}

export interface ComposerEngineSpec {
  engine: Exclude<ConversationAgentBrand, "terminal">;
  engineLabel: string;
  models: readonly EngineModelOption[];
  efforts: readonly EngineEffortOption[];
  slashCommands: readonly EngineSlashCommand[];
  formatModelCommand: (modelId: string) => string;
  formatEffortCommand: (effortId: string) => string;
}

export interface ThreadComposerPrefs {
  model?: string;
  effort?: string;
}

export interface SessionUsageSummary {
  model?: string | null;
  contextTokens?: number | null;
  contextWindow?: number | null;
  contextPercent?: number | null;
  totalInputTokens?: number | null;
  totalOutputTokens?: number | null;
  cacheReadTokens?: number | null;
  rateLimitPrimaryPercent?: number | null;
  rateLimitSecondaryPercent?: number | null;
  rateLimitResetAt?: number | null;
}

const CLAUDE_SPEC: ComposerEngineSpec = {
  engine: "claude",
  engineLabel: "Claude Code",
  models: [
    { id: "default", label: "Default", shortLabel: "Default" },
    { id: "opus", label: "Claude Opus", shortLabel: "Opus" },
    { id: "sonnet", label: "Claude Sonnet", shortLabel: "Sonnet" },
    { id: "haiku", label: "Claude Haiku", shortLabel: "Haiku" },
  ],
  efforts: [
    { id: "low", label: "Low", shortLabel: "Low" },
    { id: "medium", label: "Medium", shortLabel: "Med" },
    { id: "high", label: "High", shortLabel: "High" },
    { id: "max", label: "Max", shortLabel: "Max" },
  ],
  slashCommands: [
    {
      id: "compact",
      command: "/compact",
      labelZh: "压缩上下文",
      labelEn: "Compact context",
      descZh: "总结历史对话释放上下文窗口",
      descEn: "Summarize history to free context window",
    },
    {
      id: "plan",
      command: "/plan",
      labelZh: "规划模式",
      labelEn: "Plan mode",
      descZh: "先出方案再动手改代码",
      descEn: "Draft a plan before editing files",
    },
    {
      id: "usage",
      command: "/usage",
      labelZh: "查看额度用量",
      labelEn: "Check usage",
      descZh: "查询当前账户配额与使用率",
      descEn: "Inspect current quota and usage limits",
    },
    {
      id: "cost",
      command: "/cost",
      labelZh: "本会话费用",
      labelEn: "Session cost",
      descZh: "查看当前会话 Token 与费用明细",
      descEn: "Show token usage and cost breakdown",
    },
    {
      id: "clear",
      command: "/clear",
      labelZh: "清空上下文",
      labelEn: "Clear context",
      descZh: "开启全新上下文窗口",
      descEn: "Reset conversation context",
    },
  ],
  formatModelCommand: (modelId) => `/model ${modelId}`,
  formatEffortCommand: (effortId) => `/effort ${effortId}`,
};

const CODEX_SPEC: ComposerEngineSpec = {
  engine: "codex",
  engineLabel: "Codex",
  models: [
    { id: "gpt-5.4", label: "GPT-5.4", shortLabel: "GPT-5.4" },
    { id: "gpt-5.3-codex", label: "GPT-5.3 Codex", shortLabel: "5.3 Codex" },
    { id: "o3", label: "o3", shortLabel: "o3" },
  ],
  efforts: [
    { id: "low", label: "Low", shortLabel: "Low" },
    { id: "medium", label: "Medium", shortLabel: "Med" },
    { id: "high", label: "High", shortLabel: "High" },
    { id: "xhigh", label: "Extra High", shortLabel: "XHigh" },
  ],
  slashCommands: [
    {
      id: "compact",
      command: "/compact",
      labelZh: "压缩上下文",
      labelEn: "Compact context",
      descZh: "压缩长对话上下文",
      descEn: "Compact conversation history",
    },
    {
      id: "status",
      command: "/status",
      labelZh: "查看状态与用量",
      labelEn: "Status & usage",
      descZh: "查看模型、上下文窗口与 5h/7d 额度",
      descEn: "Show active model, context window, and rate limits",
    },
    {
      id: "diff",
      command: "/diff",
      labelZh: "查看代码改动",
      labelEn: "Show git diff",
      descZh: "查看当前工作区变更",
      descEn: "Inspect current workspace diff",
    },
    {
      id: "new",
      command: "/new",
      labelZh: "新建上下文",
      labelEn: "New context",
      descZh: "清空上下文开启新任务",
      descEn: "Start a fresh context",
    },
  ],
  formatModelCommand: (modelId) => `/model ${modelId}`,
  formatEffortCommand: (effortId) => `/effort ${effortId}`,
};

const ANTIGRAVITY_SPEC: ComposerEngineSpec = {
  engine: "antigravity",
  engineLabel: "Antigravity",
  models: [
    { id: "gemini-3.1-pro", label: "Gemini 3.1 Pro", shortLabel: "3.1 Pro" },
    { id: "gemini-3-flash", label: "Gemini 3 Flash", shortLabel: "3 Flash" },
    { id: "claude-opus-4-6", label: "Claude Opus 4.6", shortLabel: "Opus 4.6" },
    {
      id: "claude-sonnet-4-6",
      label: "Claude Sonnet 4.6",
      shortLabel: "Sonnet 4.6",
    },
  ],
  efforts: [
    { id: "low", label: "Low", shortLabel: "Low" },
    { id: "medium", label: "Medium", shortLabel: "Med" },
    { id: "high", label: "High", shortLabel: "High" },
  ],
  slashCommands: [
    {
      id: "compact",
      command: "/compact",
      labelZh: "压缩上下文",
      labelEn: "Compact context",
      descZh: "摘要前序对话以释放上下文窗口",
      descEn: "Compact conversation context",
    },
    {
      id: "plan",
      command: "/plan",
      labelZh: "规划模式",
      labelEn: "Plan mode",
      descZh: "复杂任务先分步规划再执行",
      descEn: "Step-by-step planning before execution",
    },
    {
      id: "boost",
      command: "/boost",
      labelZh: "深度思考",
      labelEn: "Boost mode",
      descZh: "启用更深入的多视角思考与校验",
      descEn: "Deep thinking and rigorous verification",
    },
  ],
  formatModelCommand: (modelId) => `/model ${modelId}`,
  formatEffortCommand: (effortId) => `/effort ${effortId}`,
};

const GEMINI_SPEC: ComposerEngineSpec = {
  ...ANTIGRAVITY_SPEC,
  engine: "gemini",
  engineLabel: "Gemini",
};

export function getComposerEngineSpec(
  brand: ConversationAgentBrand,
): ComposerEngineSpec | null {
  switch (brand) {
    case "claude":
      return CLAUDE_SPEC;
    case "codex":
      return CODEX_SPEC;
    case "antigravity":
      return ANTIGRAVITY_SPEC;
    case "gemini":
      return GEMINI_SPEC;
    case "terminal":
    default:
      return null;
  }
}

export function formatShortModelLabel(rawModel: string | null | undefined): string {
  const m = (rawModel ?? "").trim();
  if (!m) return "";
  const lower = m.toLowerCase();
  if (lower.includes("opus")) {
    const ver = m.match(/(\d+[\.-]\d+)/)?.[1]?.replace("-", ".");
    return ver ? `Opus ${ver}` : "Opus";
  }
  if (lower.includes("sonnet")) {
    const ver = m.match(/(\d+[\.-]\d+)/)?.[1]?.replace("-", ".");
    return ver ? `Sonnet ${ver}` : "Sonnet";
  }
  if (lower.includes("haiku")) {
    const ver = m.match(/(\d+[\.-]\d+)/)?.[1]?.replace("-", ".");
    return ver ? `Haiku ${ver}` : "Haiku";
  }
  if (lower.startsWith("gpt-")) return m.toUpperCase().replace("CODEX", "Codex");
  if (lower.includes("gemini")) {
    return m
      .replace(/^models\//i, "")
      .replace(/^gemini-/i, "")
      .replace(/-preview.*$/i, "")
      .replace(/-/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return m.length > 16 ? `${m.slice(0, 15)}…` : m;
}

export function formatCompactTokens(tokens: number | null | undefined): string {
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens < 0) {
    return "0";
  }
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(tokens >= 100_000 ? 0 : 1).replace(/\.0$/, "")}K`;
  }
  return String(Math.round(tokens));
}

const PREFS_STORAGE_KEY = "odk:composer-engine-prefs:v1";

export function readThreadComposerPrefs(threadKey: string): ThreadComposerPrefs {
  if (typeof window === "undefined" || !threadKey) return {};
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ThreadComposerPrefs>;
    return parsed[threadKey] ?? {};
  } catch {
    return {};
  }
}

export function writeThreadComposerPrefs(
  threadKey: string,
  patch: Partial<ThreadComposerPrefs>,
): ThreadComposerPrefs {
  const prev = readThreadComposerPrefs(threadKey);
  const next: ThreadComposerPrefs = { ...prev, ...patch };
  if (typeof window === "undefined" || !threadKey) return next;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    const all = raw
      ? (JSON.parse(raw) as Record<string, ThreadComposerPrefs>)
      : {};
    all[threadKey] = next;
    // Keep storage bounded to most recent 100 threads
    const keys = Object.keys(all);
    if (keys.length > 100) {
      for (const oldKey of keys.slice(0, keys.length - 100)) {
        delete all[oldKey];
      }
    }
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota / private mode errors
  }
  return next;
}
