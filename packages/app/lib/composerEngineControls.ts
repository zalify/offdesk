import { hubPrefsStorage, subscribeHubPrefs } from "./hubPrefs";
import type { AgentModelOption } from "@offdesk/shared";
import type { ConversationAgentBrand } from "@/components/PrecisionAgentIcon.web";

export interface EngineModelOption {
  id: string;
  label: string;
  shortLabel: string;
  efforts?: readonly string[];
  defaultEffort?: string;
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
    { id: "claude-opus-5-5", label: "Opus 5.5", shortLabel: "Opus 5.5", defaultEffort: "high" },
    { id: "claude-fable-5-2", label: "Fable 5.2", shortLabel: "Fable 5.2", defaultEffort: "high" },
    { id: "claude-sonnet-5-5", label: "Sonnet 5.5", shortLabel: "Sonnet 5.5", defaultEffort: "medium" },
    { id: "claude-haiku-5-5", label: "Haiku 5.5", shortLabel: "Haiku 5.5", defaultEffort: "low" },
  ],
  efforts: [
    { id: "low", label: "Low", shortLabel: "Low" },
    { id: "medium", label: "Medium", shortLabel: "Med" },
    { id: "high", label: "High", shortLabel: "High" },
    { id: "xhigh", label: "Extra High", shortLabel: "XHigh" },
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
    // Note: `/usage` is deliberately omitted from chat slash commands because
    // Claude Code opens a blocking interactive TUI modal (Settings/Usage) that
    // traps all subsequent chat prompts until Escape is pressed. Use the
    // dedicated Usage ring in the composer toolbar instead.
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
    { id: "gpt-6.3-astra", label: "GPT-6.3-Astra", shortLabel: "6.3 Astra", defaultEffort: "high" },
    { id: "gpt-6.2-sol", label: "GPT-6.2-Sol", shortLabel: "6.2 Sol", defaultEffort: "medium" },
    { id: "gpt-6.2-astra", label: "GPT-6.2-Astra", shortLabel: "6.2 Astra", defaultEffort: "high" },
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
    { id: "gemini-4-neon", label: "Gemini 4 Neon", shortLabel: "4 Neon" },
    { id: "gemini-4-carbon", label: "Gemini 4 Carbon", shortLabel: "4 Carbon" },
    { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen", shortLabel: "4 Hydrogen" },
    { id: "claude-opus-5-5", label: "Claude Opus 5.5", shortLabel: "Opus 5.5" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", shortLabel: "Sonnet 5.5" },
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

export function formatEffortOption(effortId: string): EngineEffortOption {
  const lower = effortId.trim().toLowerCase();
  switch (lower) {
    case "none":
      return { id: "none", label: "None", shortLabel: "None" };
    case "low":
      return { id: "low", label: "Low", shortLabel: "Low" };
    case "medium":
      return { id: "medium", label: "Medium", shortLabel: "Med" };
    case "high":
      return { id: "high", label: "High", shortLabel: "High" };
    case "xhigh":
      return { id: "xhigh", label: "Extra High", shortLabel: "XHigh" };
    case "max":
      return { id: "max", label: "Max", shortLabel: "Max" };
    case "ultra":
      return { id: "ultra", label: "Ultra", shortLabel: "Ultra" };
    default: {
      const cap = effortId.charAt(0).toUpperCase() + effortId.slice(1);
      return { id: effortId, label: cap, shortLabel: cap };
    }
  }
}

const MODEL_EFFORT_SUFFIXES = ["none", "low", "medium", "high", "xhigh", "max"] as const;

/**
 * Antigravity reports the running model with its effort attached
 * (`gemini-4-neon-high`), while the model list has the plain id (`gemini-4-neon`).
 */
export function splitModelEffort(rawModel: string | null | undefined): {
  modelId: string;
  effort: string | null;
} {
  const raw = (rawModel ?? "").trim();
  const colonIdx = raw.indexOf("::");
  if (colonIdx > 0 && colonIdx + 2 < raw.length) {
    const base = raw.slice(0, colonIdx).trim();
    const eff = raw.slice(colonIdx + 2).trim().toLowerCase();
    if (base && eff) {
      return { modelId: base, effort: eff };
    }
  }
  const lower = raw.toLowerCase();
  for (const suffix of MODEL_EFFORT_SUFFIXES) {
    if (lower.endsWith(`-${suffix}`) && raw.length > suffix.length + 1) {
      return { modelId: raw.slice(0, -(suffix.length + 1)), effort: suffix };
    }
  }
  return { modelId: raw, effort: null };
}

/**
 * The engine a conversation's controls are for. The running model wins over the
 * engine the conversation was listed with when the two can't go together: a
 * Gemini model only runs in Antigravity, a GPT model only in Codex. Claude models
 * run in both Claude Code and Antigravity, so they decide nothing (OFF-218).
 */
export function resolveComposerEngineBrand(
  brand: ConversationAgentBrand,
  liveModel: string | null | undefined,
): ConversationAgentBrand {
  if (brand === "terminal") return brand;
  const lower = (liveModel ?? "").trim().toLowerCase();
  if (!lower) return brand;
  if (lower.includes("gemini")) {
    return brand === "antigravity" || brand === "gemini" ? brand : "antigravity";
  }
  if (lower.startsWith("gpt-") || lower.includes("codex")) return "codex";
  return brand;
}

/** The name to show for a model the engine's list doesn't have. */
export function formatModelLabel(rawModel: string | null | undefined): string {
  const { modelId } = splitModelEffort(rawModel);
  const short = formatShortModelLabel(modelId);
  if (!short) return "";
  return modelId.toLowerCase().includes("gemini") && !/^gemini/i.test(short)
    ? `Gemini ${short}`
    : short;
}

export function getComposerEngineSpec(
  brand: ConversationAgentBrand,
  dynamicModels?: readonly AgentModelOption[] | null,
  selectedModelId?: string | null,
): ComposerEngineSpec | null {
  let base: ComposerEngineSpec | null;
  switch (brand) {
    case "claude":
      base = CLAUDE_SPEC;
      break;
    case "codex":
      base = CODEX_SPEC;
      break;
    case "antigravity":
      base = ANTIGRAVITY_SPEC;
      break;
    case "gemini":
      base = GEMINI_SPEC;
      break;
    case "terminal":
    default:
      base = null;
  }
  if (!base || !dynamicModels || dynamicModels.length === 0) {
    return base;
  }
  const models: EngineModelOption[] = dynamicModels.map((m) => ({
    id: m.id,
    label: m.label,
    shortLabel: m.short_label || formatShortModelLabel(m.label) || m.label,
    efforts: m.efforts,
    defaultEffort: m.default_effort,
  }));
  const selectedBaseId = splitModelEffort(selectedModelId).modelId;
  const active =
    (selectedModelId &&
      models.find((m) => m.id === selectedModelId || m.id === selectedBaseId)) ||
    models[0];
  const rawEfforts =
    active?.efforts && active.efforts.length > 0
      ? active.efforts
      : Array.from(new Set(models.flatMap((m) => m.efforts ?? [])));
  const efforts =
    rawEfforts.length > 0
      ? rawEfforts.map(formatEffortOption)
      : base.efforts;
  return { ...base, models, efforts };
}

/** The engine a new conversation with this Agent starts on. */
export function agentStartEngine(
  engine: string | null | undefined,
): "claude" | "codex" | "antigravity" {
  const raw = (engine ?? "").toLowerCase();
  if (raw.includes("codex")) return "codex";
  if (raw.includes("antigravity") || raw === "agy") return "antigravity";
  return "claude";
}

/**
 * Where the message box for a new thread keeps its draft, attachments and model choice.
 * Per engine too: a Claude model must not be passed to Codex after a runtime switch.
 */
export function newThreadComposerKey(
  agentId: string,
  engine: string | null | undefined,
): string {
  return `new:${agentId}:${agentStartEngine(engine)}`;
}

/** The model choice that leaves the CLI's own default in place. */
export const DEFAULT_MODEL_ID = "default";

/**
 * The controls for a thread that doesn't exist yet: the CLI's default model comes first
 * (which one that is isn't known until it runs), and there is no session for commands.
 */
export function newThreadEngineSpec(
  spec: ComposerEngineSpec,
  isZh: boolean,
): ComposerEngineSpec {
  const label = isZh ? "默认模型" : "Default model";
  return {
    ...spec,
    models: [
      { id: DEFAULT_MODEL_ID, label, shortLabel: label },
      ...spec.models.filter((m) => m.id !== DEFAULT_MODEL_ID),
    ],
    slashCommands: [],
  };
}

/** The saved choice as options for starting a conversation; nothing for the default. */
export function startOptionsFromPrefs(prefs: ThreadComposerPrefs): ThreadComposerPrefs {
  const model = prefs.model?.trim();
  const effort = prefs.effort?.trim();
  return {
    ...(model && model !== DEFAULT_MODEL_ID ? { model } : {}),
    ...(effort ? { effort } : {}),
  };
}

export function formatShortModelLabel(rawModel: string | null | undefined): string {
  const m = (rawModel ?? "").trim();
  if (!m) return "";
  const lower = m.toLowerCase();
  if (lower.includes("opus")) {
    const ver = m.match(/(\d+[\.-]\d+)/)?.[1]?.replace("-", ".");
    return ver ? `Opus ${ver}` : "Opus";
  }
  if (lower.includes("fable")) {
    const ver = m.match(/(\d+[\.-]\d+)/)?.[1]?.replace("-", ".");
    return ver ? `Fable ${ver}` : "Fable";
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

const INSTANT_CONTROL_SLASH_RE =
  /^\/(effort|model|plan|clear|new|cost|status|diff|boost)(?:\s|$)/i;

/**
 * Returns true for local CLI control slash commands (e.g. `/effort medium`,
 * `/model claude-fable-5-2`, `/clear`) that toggle agent state immediately
 * without producing an LLM assistant reply turn in the transcript.
 */
const DESTRUCTIVE_SLASH_RE = /^\/(clear|new)(?:\s|$)/i;

/**
 * Returns true for destructive slash commands (`/clear`, `/new`) that reset
 * conversation context and require an explicit confirmation step.
 */
export function isDestructiveSlashCommand(command: string | null | undefined): boolean {
  const trimmed = (command ?? "").trim();
  return DESTRUCTIVE_SLASH_RE.test(trimmed);
}

/**
 * Extract the inline slash-command search query when the user starts typing `/`
 * at the beginning of the composer (single line, no spaces yet). Returns `null`
 * if the composer text is not an active inline slash query.
 */
export function extractInlineSlashQuery(text: string): string | null {
  if (!text.startsWith("/") || text.includes("\n")) return null;
  if (text.includes(" ")) return null;
  return text.slice(1).toLowerCase();
}

export function filterSlashCommands(
  commands: readonly EngineSlashCommand[],
  query: string,
): EngineSlashCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...commands];
  return commands.filter(
    (cmd) =>
      cmd.command.slice(1).toLowerCase().includes(q) ||
      cmd.labelEn.toLowerCase().includes(q) ||
      cmd.labelZh.toLowerCase().includes(q) ||
      cmd.descEn.toLowerCase().includes(q) ||
      cmd.descZh.toLowerCase().includes(q),
  );
}

export interface ResolvedModelAndEffort {
  activeModelId: string;
  matchedModel: EngineModelOption | undefined;
  modelDisplay: string;
  /** The model's full name (`Gemini 4 Neon`), for where there is room. */
  modelLabel: string;
  modelSource: "pending" | "live" | "saved" | "default";
  activeEffortId: string;
  matchedEffort: EngineEffortOption | undefined;
  effortDisplay: string;
  effortSource: "pending" | "live" | "saved" | "default" | "none";
}

/**
 * Returns `false` when `rawModel` clearly belongs to a different agent engine than
 * `engine` (e.g. a stale `claude-opus-5-6` cached before switching to `codex`, or a
 * stale `gpt-6.3-astra` after switching to `claude` or `antigravity`).
 *
 * - `codex` runs OpenAI / GPT / Codex models — never Claude or Gemini models.
 * - `claude` runs Claude models — never GPT / Codex or Gemini models.
 * - `antigravity` / `gemini` runs both Gemini and Claude models — never GPT / Codex models.
 */
export function isModelCompatibleWithEngine(
  engine: ComposerEngineSpec["engine"],
  rawModel: string | null | undefined,
  knownModels?: readonly EngineModelOption[],
): boolean {
  const trimmed = (rawModel ?? "").trim();
  if (!trimmed) return true;
  if (trimmed === DEFAULT_MODEL_ID) return true;
  const lower = trimmed.toLowerCase();
  const baseLower = splitModelEffort(trimmed).modelId.toLowerCase();
  if (
    knownModels?.some(
      (m) => m.id.toLowerCase() === lower || m.id.toLowerCase() === baseLower,
    )
  ) {
    return true;
  }

  const isClaudeFamily =
    lower.startsWith("claude-") ||
    lower.includes("opus") ||
    lower.includes("sonnet") ||
    lower.includes("haiku") ||
    lower.includes("fable");
  const isGeminiFamily = lower.includes("gemini");
  const isCodexFamily =
    lower.startsWith("gpt-") ||
    lower.includes("codex") ||
    /^o[134](?:$|-)/.test(lower);

  switch (engine) {
    case "codex":
      return !isClaudeFamily && !isGeminiFamily;
    case "claude":
      return !isCodexFamily && !isGeminiFamily;
    case "antigravity":
    case "gemini":
      return !isCodexFamily;
    default:
      return true;
  }
}

/**
 * Resolve trustworthy model & effort state with strict priority:
 * - Model: pending switch > live CLI session model > saved local preference > spec default
 * - Effort: pending switch > effort the live model id carries (`gemini-4-neon-high`) >
 *   saved explicit choice > matched model's defaultEffort > fallback
 *
 * Models that belong to a different engine (e.g. a stale `claude-opus-5-6` carried over
 * right after switching a Bot from Claude to Codex) are ignored so the composer never
 * displays a cross-engine model pill.
 */
export function resolveEffectiveModelAndEffort(params: {
  spec: ComposerEngineSpec;
  liveModel?: string | null;
  pendingModel?: string | null;
  savedModel?: string | null;
  pendingEffort?: string | null;
  savedEffort?: string | null;
  isZh: boolean;
}): ResolvedModelAndEffort {
  const {
    spec,
    liveModel: rawLiveModel,
    pendingModel: rawPendingModel,
    savedModel: rawSavedModel,
    pendingEffort,
    savedEffort,
    isZh,
  } = params;

  const liveModel = isModelCompatibleWithEngine(
    spec.engine,
    rawLiveModel,
    spec.models,
  )
    ? rawLiveModel
    : null;
  const pendingModel = isModelCompatibleWithEngine(
    spec.engine,
    rawPendingModel,
    spec.models,
  )
    ? rawPendingModel
    : null;
  const savedModel = isModelCompatibleWithEngine(
    spec.engine,
    rawSavedModel,
    spec.models,
  )
    ? rawSavedModel
    : null;

  const inferModelId = (raw: string | null | undefined): string => {
    const lower = (raw ?? "").trim().toLowerCase();
    if (!lower) return "";
    const exact = spec.models.find((m) => m.id.toLowerCase() === lower);
    if (exact) return exact.id;
    const base = splitModelEffort(lower).modelId;
    const exactBase = spec.models.find((m) => m.id.toLowerCase() === base);
    if (exactBase) return exactBase.id;
    const partial = spec.models.find(
      (m) => m.id !== "default" && lower.includes(m.id.toLowerCase()),
    );
    return partial?.id ?? "";
  };

  const inferredLiveId = inferModelId(liveModel);
  const liveSplit = splitModelEffort(liveModel);

  let activeModelId = "";
  let modelSource: ResolvedModelAndEffort["modelSource"] = "default";
  if (pendingModel) {
    activeModelId = pendingModel;
    modelSource = "pending";
  } else if (inferredLiveId || (liveModel ?? "").trim()) {
    activeModelId = inferredLiveId || liveSplit.modelId;
    modelSource = "live";
  } else if (savedModel) {
    activeModelId = savedModel;
    modelSource = "saved";
  } else if (spec.models[0]) {
    activeModelId = spec.models[0].id;
    modelSource = "default";
  }

  const matchedModel = spec.models.find((m) => m.id === activeModelId);
  const modelDisplay =
    matchedModel?.shortLabel ||
    formatShortModelLabel(activeModelId) ||
    formatShortModelLabel(liveModel) ||
    (isZh ? "模型" : "Model");
  const modelLabel =
    matchedModel?.label || formatModelLabel(activeModelId) || modelDisplay;

  let activeEffortId = "";
  let effortSource: ResolvedModelAndEffort["effortSource"] = "none";
  if (pendingEffort) {
    activeEffortId = pendingEffort;
    effortSource = "pending";
  } else if (modelSource === "live" && liveSplit.effort) {
    activeEffortId = liveSplit.effort;
    effortSource = "live";
  } else if (savedEffort) {
    activeEffortId = savedEffort;
    effortSource = "saved";
  } else if (matchedModel?.defaultEffort) {
    activeEffortId = matchedModel.defaultEffort;
    effortSource = "default";
  }

  const matchedEffort = spec.efforts.find((e) => e.id === activeEffortId);
  const effortDisplay =
    matchedEffort?.shortLabel ||
    (activeEffortId ? formatEffortOption(activeEffortId).shortLabel : "") ||
    (isZh ? "默认" : "Default");

  return {
    activeModelId,
    matchedModel,
    modelDisplay,
    modelLabel,
    modelSource,
    activeEffortId,
    matchedEffort,
    effortDisplay,
    effortSource,
  };
}

export function isInstantControlSlashCommand(text: string | null | undefined): boolean {
  const trimmed = (text ?? "").trim();
  if (!trimmed.startsWith("/")) return false;
  return INSTANT_CONTROL_SLASH_RE.test(trimmed);
}

export function mergeSessionUsage(
  prev: SessionUsageSummary | null | undefined,
  next: SessionUsageSummary,
  opts?: { isIncremental?: boolean; hasNewMessages?: boolean },
): SessionUsageSummary {
  const isIncremental = Boolean(opts?.isIncremental);
  const hasNewMessages = Boolean(opts?.hasNewMessages);

  const pickLive = <T,>(
    nextVal: T | null | undefined,
    prevVal: T | null | undefined,
  ): T | null | undefined => (nextVal != null ? nextVal : prevVal);

  const pickCumulative = (
    nextVal: number | null | undefined,
    prevVal: number | null | undefined,
  ): number | null | undefined => {
    if (!isIncremental) {
      return nextVal != null ? nextVal : prevVal;
    }
    if (nextVal == null) {
      return prevVal;
    }
    if (!hasNewMessages && prevVal != null && prevVal > 0) {
      return prevVal;
    }
    if (prevVal != null && prevVal > nextVal) {
      return prevVal;
    }
    return nextVal;
  };

  return {
    model: pickLive(next.model, prev?.model),
    contextTokens: pickLive(next.contextTokens, prev?.contextTokens),
    contextWindow: pickLive(next.contextWindow, prev?.contextWindow),
    contextPercent: pickLive(next.contextPercent, prev?.contextPercent),
    totalInputTokens: pickCumulative(
      next.totalInputTokens,
      prev?.totalInputTokens,
    ),
    totalOutputTokens: pickCumulative(
      next.totalOutputTokens,
      prev?.totalOutputTokens,
    ),
    cacheReadTokens: pickCumulative(
      next.cacheReadTokens,
      prev?.cacheReadTokens,
    ),
    rateLimitPrimaryPercent: pickLive(
      next.rateLimitPrimaryPercent,
      prev?.rateLimitPrimaryPercent,
    ),
    rateLimitSecondaryPercent: pickLive(
      next.rateLimitSecondaryPercent,
      prev?.rateLimitSecondaryPercent,
    ),
    rateLimitResetAt: pickLive(next.rateLimitResetAt, prev?.rateLimitResetAt),
  };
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

/** Calls back when the saved choices change under this page (the Hub's copy arrived). */
export function subscribeThreadComposerPrefs(fn: () => void): () => void {
  return subscribeHubPrefs((key) => {
    if (key === PREFS_STORAGE_KEY) fn();
  });
}

// Per conversation, in the Hub's settings (lib/hubPrefs.ts): the same on every device
export function readThreadComposerPrefs(threadKey: string): ThreadComposerPrefs {
  if (!threadKey) return {};
  try {
    const raw = hubPrefsStorage.getItem(PREFS_STORAGE_KEY);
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
  if (!threadKey) return next;
  try {
    const raw = hubPrefsStorage.getItem(PREFS_STORAGE_KEY);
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
    hubPrefsStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // A broken saved value: this choice still applies to this page
  }
  return next;
}
