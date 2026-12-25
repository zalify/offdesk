import type { EmbedToolStep } from "./embedTranscript";

export type EmbedToolCategory =
  | "customer_history"
  | "team_consult"
  | "generate_output"
  | "web_search"
  | "read_files"
  | "data_processing"
  | "general";

export type EmbedToolStepState = "running" | "completed" | "failed";

export interface SemanticEmbedToolStep {
  toolCallId: string;
  category: EmbedToolCategory;
  state: EmbedToolStepState;
  /** Chinese business-readable action label (never contains raw tool names or local paths). */
  label: string;
  /** Optional sanitized short detail (e.g. safe filename or clean search keyword). */
  detail: string | null;
}

export interface EmbedToolProgressSummary {
  state: EmbedToolStepState;
  /** Single-line Chinese business-readable progress bar text (Level 0). */
  headline: string;
  totalCount: number;
  runningCount: number;
  completedCount: number;
  failedCount: number;
  /** Semantic Chinese step list (Level 1 — zero raw stdout / zero local paths). */
  steps: SemanticEmbedToolStep[];
}

const RUNNING_STATUSES = new Set([
  "running",
  "pending",
  "in_progress",
  "started",
  "queued",
]);

const FAILED_STATUSES = new Set([
  "failed",
  "error",
  "errored",
  "cancelled",
  "canceled",
  "timeout",
  "timed_out",
]);

export function resolveToolStepState(status: string): EmbedToolStepState {
  const normalized = (status || "").trim().toLowerCase();
  if (RUNNING_STATUSES.has(normalized)) return "running";
  if (FAILED_STATUSES.has(normalized)) return "failed";
  return "completed";
}

interface CategoryLabels {
  running: string;
  completed: string;
  failed: string;
}

const CATEGORY_LABELS: Record<EmbedToolCategory, CategoryLabels> = {
  customer_history: {
    running: "正在查阅客户档案与历史记录",
    completed: "已查阅客户档案与历史记录",
    failed: "查阅客户档案与历史记录失败",
  },
  team_consult: {
    running: "正在向内部团队协查",
    completed: "已完成内部团队协查",
    failed: "内部团队协查失败",
  },
  generate_output: {
    running: "正在生成图片/文件产出",
    completed: "已生成文件产出",
    failed: "生成文件产出失败",
  },
  web_search: {
    running: "正在检索外部资料与行情",
    completed: "已完成外部资料检索",
    failed: "外部资料检索失败",
  },
  read_files: {
    running: "正在查阅相关资料与文件",
    completed: "已查阅相关资料",
    failed: "查阅相关资料失败",
  },
  data_processing: {
    running: "正在执行数据整理与校验",
    completed: "已完成数据整理与校验",
    failed: "数据整理与校验失败",
  },
  general: {
    running: "正在处理中",
    completed: "已完成处理",
    failed: "处理未完成",
  },
};

const READ_ONLY_TOOL_NAMES = new Set([
  "read",
  "read_file",
  "read_many_files",
  "view_file",
  "view_image",
  "view_file_outline",
  "view_code_item",
  "cat",
  "head",
  "tail",
  "less",
  "ls",
  "list",
  "list_dir",
  "list_directory",
  "find",
  "find_by_name",
  "grep",
  "grep_search",
  "rg",
  "ripgrep",
  "glob",
  "search_file_content",
  "codebase_search",
  "stat",
  "file",
  "wc",
]);

const WRITE_TOOL_NAMES = new Set([
  "write",
  "write_file",
  "write_to_file",
  "create_file",
  "edit",
  "edit_file",
  "multiedit",
  "replace_file_content",
  "multi_replace_file_content",
  "apply_patch",
  "patch",
  "file_change",
]);

const COMMAND_TOOL_NAMES = new Set([
  "run_command",
  "bash",
  "sh",
  "zsh",
  "shell",
  "exec",
  "exec_command",
  "local_shell",
  "terminal",
  "command_execution",
  "run_shell_command",
  "run_terminal_command",
]);

const WEB_SEARCH_TOOL_NAMES = new Set([
  "search_web",
  "web_search",
  "websearch",
  "google_web_search",
]);

const WEB_TOOL_NAMES = new Set([
  ...WEB_SEARCH_TOOL_NAMES,
  "webfetch",
  "web_fetch",
  "read_url_content",
  "fetch_url",
  "browser",
]);

const SAFE_USER_FILE_EXT_RE =
  /\.(png|jpe?g|webp|gif|svg|pdf|docx?|xlsx?|csv|pptx?|md|txt|rtf)$/i;

const BLOCKED_FILENAME_RE =
  /^(package\.json|tsconfig\.json|agents\.md|claude\.md|skill\.md|readme\.md|dockerfile|makefile|\..+)$/i;

const OUTPUT_FILE_EXT_RE =
  /\.(png|jpe?g|webp|gif|svg|pdf|docx?|xlsx?|pptx?)(?:["'\s,;)]|$)/i;

/**
 * Strip workspace customer root prefix (e.g. `.../customers/<id>/`) so that
 * workspace directory names like `customers` don't falsely classify unrelated
 * file reads/writes as customer dossier lookups.
 */
function stripWorkspaceCustomerPrefix(text: string): string {
  return text.replace(
    /(?:\/[A-Za-z0-9._~-]+)*\/customers\/[^/\s"']+\//gi,
    "/",
  );
}

/**
 * Split a tool title like `Bash: python3 script.py` or `read_file: /path/to/a.md`
 * into normalized tool name and raw argument text.
 */
function parseRawToolTitle(title: string): {
  toolName: string;
  argText: string;
  raw: string;
} {
  const raw = (title || "").trim();
  const match = /^([A-Za-z][A-Za-z0-9_.-]*)\s*:\s*([\s\S]*)$/.exec(raw);
  if (match && !/^https?$/i.test(match[1])) {
    return {
      toolName: match[1].toLowerCase(),
      argText: match[2].trim(),
      raw,
    };
  }
  return {
    toolName: raw.toLowerCase(),
    argText: "",
    raw,
  };
}

/**
 * Detect the first shell executable token in a command string, stripping leading
 * env vars and absolute binary paths (e.g. `/usr/bin/env python3` -> `python3`).
 */
function extractLeadingCommand(command: string): string {
  const trimmed = command.trim();
  if (!trimmed) return "";
  const tokens = trimmed.split(/\s+/);
  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      idx += 1;
      continue;
    }
    const base = tok.split("/").pop()?.toLowerCase() ?? "";
    if (base === "env" || base === "sudo" || base === "nice" || base === "timeout") {
      idx += 1;
      continue;
    }
    return base;
  }
  return "";
}

/**
 * Defense-in-depth sanitizer for Level-0 / Level-1 text.
 * Returns `null` if the candidate contains any local paths, raw tool identifiers,
 * shell syntax, or multi-line log output.
 */
export function sanitizeSemanticDetail(
  candidate: string | null | undefined,
): string | null {
  if (!candidate) return null;
  const cleaned = candidate.trim().replace(/^["'`]|["'`]$/g, "").trim();
  if (!cleaned) return null;
  if (/[\r\n]/.test(cleaned)) return null;

  // Never allow filesystem paths or file:// URIs
  if (
    /(?:^|[\s"'`])(?:\/(?:home|users|root|usr|opt|var|tmp|etc|private|bin|sbin|mnt|srv|volumes)\b|~\/|file:\/\/|[a-z]:\\)/i.test(
      cleaned,
    )
  ) {
    return null;
  }
  if (cleaned.includes("/") || cleaned.includes("\\")) return null;

  // Never allow internal tool names, MCP identifiers, or CLI binaries
  if (
    /\b(?:run_command|read_file|write_file|edit_file|search_web|web_search|web_fetch|exec_command|local_shell|command_execution|tool_call|bash|zsh|python3?|node|curl|wget|offdesk|kitik|apify)\b/i.test(
      cleaned,
    )
  ) {
    return null;
  }
  if (/mcp__[a-z0-9_-]+/i.test(cleaned)) return null;

  // Never allow shell operators, glob wildcards, or CLI flags
  if (/[|&;<>`$*?[\]{}]/.test(cleaned) || /(?:^|\s)--?[a-z0-9]/i.test(cleaned)) {
    return null;
  }

  // Never allow opaque IDs like tc_1 / call_abc123
  if (/^(?:tc|call|tool|toolu)[_-][a-z0-9_-]+$/i.test(cleaned)) {
    return null;
  }

  if (cleaned.length <= 36) return cleaned;
  return `${cleaned.slice(0, 35)}…`;
}

/**
 * Extract a safe user-facing document or image basename (never directory paths
 * or internal code/config filenames) from tool arguments.
 */
function extractSafeUserFilename(argText: string): string | null {
  if (!argText) return null;
  // Find path-like or filename tokens in arguments
  const tokenRe = /[^\s"'`<>|&;()]+/g;
  let match: RegExpExecArray | null;
  const candidates: string[] = [];
  while ((match = tokenRe.exec(argText)) !== null) {
    const rawTok = match[0].replace(/^["'`([{]+|["'`)\]},.:;]+$/g, "");
    if (!rawTok || /^https?:\/\//i.test(rawTok)) continue;
    const base = rawTok.split(/[\\/]/).pop() ?? "";
    if (!base || /[*?[\]{}]/.test(base)) continue;
    if (!SAFE_USER_FILE_EXT_RE.test(base)) continue;
    if (BLOCKED_FILENAME_RE.test(base)) continue;
    if (/(?:secret|token|credential|password|\.env)/i.test(base)) continue;
    candidates.push(base);
  }
  if (candidates.length === 0) return null;
  // Prefer the last mentioned user-facing file (typically the output/target file)
  return sanitizeSemanticDetail(candidates[candidates.length - 1]);
}

export function classifyEmbedToolStep(
  step: Pick<EmbedToolStep, "title" | "kind" | "content">,
): { category: EmbedToolCategory; detail: string | null } {
  const { toolName, argText, raw } = parseRawToolTitle(step.title);
  const kind = (step.kind || "").trim().toLowerCase();
  const normalizedArg = stripWorkspaceCustomerPrefix(argText);
  const normalizedRaw = stripWorkspaceCustomerPrefix(raw);
  const combined = `${toolName} ${normalizedArg}`.trim();
  const leadingCmd = extractLeadingCommand(argText || raw);

  const isReadOnlyTool =
    READ_ONLY_TOOL_NAMES.has(toolName) ||
    (COMMAND_TOOL_NAMES.has(toolName) &&
      READ_ONLY_TOOL_NAMES.has(leadingCmd) &&
      !/(?:>>?|tee\b)/.test(argText)) ||
    (!argText && READ_ONLY_TOOL_NAMES.has(leadingCmd));

  // 1. Calling teammates / handoff / question / consult
  if (
    /\boffdesk\s+(?:question|handoff|item|bot|consult|ask)\b/i.test(normalizedRaw) ||
    /(?:^|[_-])(?:consult|handoff|subagent|swarm)(?:[_-]|$)/i.test(toolName) ||
    /^mcp__offdesk__(?:question|handoff|item|bot|consult)/i.test(toolName)
  ) {
    return { category: "team_consult", detail: null };
  }

  // 2. Reading/searching customer history / memory / dossier
  if (
    /\boffdesk\s+(?:memory|dossier|customer)\b/i.test(normalizedRaw) ||
    /\bkitik\b/i.test(normalizedRaw) ||
    /(?:^|[_-])(?:memory|dossier)(?:[_-]|$)/i.test(toolName) ||
    /^mcp__offdesk__(?:memory|dossier)/i.test(toolName) ||
    (isReadOnlyTool &&
      /(?:^|\/)(?:memory|memories|dossier|notes)(?:\/|$)|(?:memory|dossier|notes|history|profile)\.[a-z0-9]+|客户|档案|记忆|历史/i.test(
        normalizedArg || normalizedRaw,
      ))
  ) {
    return {
      category: "customer_history",
      detail: extractSafeUserFilename(argText),
    };
  }

  // 3. Generating images / visual sheets / PDF / DOCX / outputs
  if (
    /(?:image[-_]?generator|generate[-_]?image|imagen|playwright|puppeteer|chromium|chrome|wkhtmltopdf|weasyprint|ffmpeg|imagemagick|pandoc|libreoffice|soffice)/i.test(
      combined,
    ) ||
    /\b(?:convert|magick)\b/i.test(leadingCmd) ||
    (!isReadOnlyTool &&
      ((WRITE_TOOL_NAMES.has(toolName) &&
        (/(?:^|[\/\s"'`])outputs?\//i.test(normalizedArg) ||
          OUTPUT_FILE_EXT_RE.test(normalizedArg))) ||
        ((COMMAND_TOOL_NAMES.has(toolName) ||
          kind === "command" ||
          /^(?:python3?|node|tsx|ts-node|bash|sh)$/.test(leadingCmd)) &&
          (/(?:^|[\/\s"'`])outputs?\//i.test(normalizedArg) ||
            /\b(?:reportlab|pillow|matplotlib|cairosvg)\b/i.test(normalizedArg) ||
            (/(?:--out(?:put)?|-o\s+|>\s*)/i.test(normalizedArg) &&
              OUTPUT_FILE_EXT_RE.test(normalizedArg))))))
  ) {
    return {
      category: "generate_output",
      detail: extractSafeUserFilename(argText),
    };
  }

  // 4. Searching web / Apify / Douyin / external research
  if (
    WEB_TOOL_NAMES.has(toolName) ||
    /(?:web[-_]?search|web[-_]?fetch|apify|douyin|socialdatax|1688|alibaba|taobao)/i.test(
      combined,
    ) ||
    /\b(?:curl|wget|httpie)\b/i.test(leadingCmd) ||
    /\b(?:curl|wget)\b/i.test(normalizedArg) ||
    /https?:\/\//i.test(normalizedArg)
  ) {
    const queryDetail = WEB_SEARCH_TOOL_NAMES.has(toolName)
      ? sanitizeSemanticDetail(argText)
      : null;
    return { category: "web_search", detail: queryDetail };
  }

  // 5. Reading files / inspecting attachments / images
  if (
    isReadOnlyTool ||
    /^(?:read|view|list|find|grep|glob|search_file|codebase_search)/i.test(
      toolName,
    )
  ) {
    return {
      category: "read_files",
      detail: extractSafeUserFilename(argText),
    };
  }

  // 6. Running calculations / scripts / checks / edits
  if (
    COMMAND_TOOL_NAMES.has(toolName) ||
    WRITE_TOOL_NAMES.has(toolName) ||
    kind === "command" ||
    /^(?:python3?|node|tsx|ts-node|ruby|jq|awk|sed|bash|sh|zsh)$/.test(
      toolName,
    ) ||
    /^(?:python3?|node|tsx|ts-node|ruby|jq|awk|sed|bash|sh|zsh)$/.test(
      leadingCmd,
    )
  ) {
    return { category: "data_processing", detail: null };
  }

  // 7. Safe fallback (never leak raw tool names / mcp__... / paths)
  return { category: "general", detail: null };
}

export function mapEmbedToolStepToSemantic(
  step: EmbedToolStep,
): SemanticEmbedToolStep {
  const state = resolveToolStepState(step.status);
  const { category, detail } = classifyEmbedToolStep(step);
  const label = CATEGORY_LABELS[category][state];
  return {
    toolCallId: step.toolCallId,
    category,
    state,
    label,
    detail: sanitizeSemanticDetail(detail),
  };
}

/**
 * Summarize a group of tool steps into a 1-line Chinese business-readable progress bar
 * (Level 0) and a sanitized semantic Chinese step list (Level 1).
 */
export function summarizeEmbedToolSteps(
  steps: readonly EmbedToolStep[],
): EmbedToolProgressSummary {
  const semanticSteps = steps.map(mapEmbedToolStepToSemantic);
  const totalCount = semanticSteps.length;

  let runningCount = 0;
  let completedCount = 0;
  let failedCount = 0;
  let activeRunningIndex = -1;

  for (let i = 0; i < semanticSteps.length; i += 1) {
    const s = semanticSteps[i];
    if (s.state === "running") {
      runningCount += 1;
      activeRunningIndex = i;
    } else if (s.state === "failed") {
      failedCount += 1;
    } else {
      completedCount += 1;
    }
  }

  if (totalCount === 0) {
    return {
      state: "completed",
      headline: CATEGORY_LABELS.general.completed,
      totalCount: 0,
      runningCount: 0,
      completedCount: 0,
      failedCount: 0,
      steps: [],
    };
  }

  if (runningCount > 0 && activeRunningIndex >= 0) {
    const active = semanticSteps[activeRunningIndex];
    const stepOrdinal = activeRunningIndex + 1;
    const progressSuffix =
      stepOrdinal < totalCount
        ? `（${stepOrdinal}/${totalCount}）`
        : `（第 ${stepOrdinal} 步）`;
    return {
      state: "running",
      headline: `${active.label}${progressSuffix}`,
      totalCount,
      runningCount,
      completedCount,
      failedCount,
      steps: semanticSteps,
    };
  }

  if (totalCount === 1) {
    const only = semanticSteps[0];
    return {
      state: only.state,
      headline: only.label,
      totalCount,
      runningCount: 0,
      completedCount,
      failedCount,
      steps: semanticSteps,
    };
  }

  if (failedCount === 0) {
    return {
      state: "completed",
      headline: `已完成 ${totalCount} 个处理步骤`,
      totalCount,
      runningCount: 0,
      completedCount,
      failedCount: 0,
      steps: semanticSteps,
    };
  }

  if (failedCount === totalCount) {
    return {
      state: "failed",
      headline: `有 ${failedCount} 个处理步骤未完成`,
      totalCount,
      runningCount: 0,
      completedCount: 0,
      failedCount,
      steps: semanticSteps,
    };
  }

  return {
    state: "failed",
    headline: `已完成 ${completedCount}/${totalCount} 个处理步骤（${failedCount} 步异常）`,
    totalCount,
    runningCount: 0,
    completedCount,
    failedCount,
    steps: semanticSteps,
  };
}
