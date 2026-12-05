export type ActivityStepKind = "thought" | "tool";

export interface ActivityStep {
  key: string;
  kind: ActivityStepKind;
  title: string;
  status?: string;
  text: string;
  /** An in-between line the agent wrote while working: drawn as a plain row, not as a tool. */
  note?: string;
}

export type ToolCategory =
  | "read"
  | "command"
  | "edit"
  | "search"
  | "web"
  | "agent"
  | "thought"
  | "tool";

export interface SemanticToolDisplay {
  category: ToolCategory;
  verb: string;
  target: string;
  isCommand: boolean;
}

function shortenPath(raw: string): string {
  const trimmed = raw.trim().replace(/^["'`]|["'`]$/g, "");
  if (!trimmed.includes("/")) return trimmed;
  const parts = trimmed.split("/").filter(Boolean);
  if (parts.length <= 2) return trimmed;
  return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}

function truncateText(s: string, max: number): string {
  const clean = s.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

/**
 * Parse a raw agent tool call title (from Claude, Codex, Antigravity `agy`, or ACP)
 * into an Orca-style semantic verb + concise target + icon category.
 */
export function parseSemanticTool(step: Pick<ActivityStep, "kind" | "title">): SemanticToolDisplay {
  if (step.kind === "thought") {
    return { category: "thought", verb: "Thinking", target: "", isCommand: false };
  }

  const raw = (step.title || "").trim();
  const colonIdx = raw.indexOf(":");
  const toolName = (colonIdx > 0 ? raw.slice(0, colonIdx) : raw).trim();
  const arg = (colonIdx > 0 ? raw.slice(colonIdx + 1) : "").trim();
  const lower = toolName.toLowerCase();

  // Shell / command execution
  if (
    lower === "bash" ||
    lower === "shell" ||
    lower === "run_command" ||
    lower === "exec" ||
    lower === "terminal" ||
    lower.includes("command")
  ) {
    return {
      category: "command",
      verb: "Ran",
      target: truncateText(arg || toolName, 64),
      isCommand: true,
    };
  }

  // File reading / viewing
  if (
    lower === "read" ||
    lower === "read_file" ||
    lower === "view_file" ||
    lower === "view_file_outline" ||
    lower === "view_code_item" ||
    lower === "cat" ||
    lower.startsWith("read_") ||
    lower.startsWith("view_")
  ) {
    return {
      category: "read",
      verb: "Read",
      target: arg ? shortenPath(arg) : toolName,
      isCommand: false,
    };
  }

  // File writing / editing
  if (
    lower === "edit" ||
    lower === "edit_file" ||
    lower === "write" ||
    lower === "write_file" ||
    lower === "write_to_file" ||
    lower === "replace_file_content" ||
    lower === "multi_replace_file_content" ||
    lower === "notebookedit" ||
    lower.includes("edit") ||
    lower.includes("write") ||
    lower.includes("patch")
  ) {
    return {
      category: "edit",
      verb: "Edited",
      target: arg ? shortenPath(arg) : toolName,
      isCommand: false,
    };
  }

  // Search / grep / glob / list
  if (
    lower === "grep" ||
    lower === "grep_search" ||
    lower === "glob" ||
    lower === "find_by_name" ||
    lower === "list_dir" ||
    lower === "ripgrep" ||
    lower.includes("search") ||
    lower.includes("find") ||
    lower.includes("list")
  ) {
    if (lower.includes("web")) {
      return {
        category: "web",
        verb: "Web",
        target: truncateText(arg || toolName, 56),
        isCommand: false,
      };
    }
    return {
      category: "search",
      verb: "Searched",
      target: truncateText(arg || toolName, 56),
      isCommand: false,
    };
  }

  // Web / browser / URL fetch
  if (
    lower.includes("web") ||
    lower.includes("fetch") ||
    lower.includes("browser") ||
    lower.includes("url") ||
    lower.includes("http")
  ) {
    return {
      category: "web",
      verb: "Web",
      target: truncateText(arg || toolName, 56),
      isCommand: false,
    };
  }

  // Subagent / bot / orchestration
  if (
    lower.includes("agent") ||
    lower.includes("subagent") ||
    lower.includes("bot") ||
    lower.includes("swarm") ||
    lower.includes("task")
  ) {
    return {
      category: "agent",
      verb: "Delegated",
      target: truncateText(arg || toolName, 56),
      isCommand: false,
    };
  }

  // Generic fallback: still clean & readable
  if (arg) {
    return {
      category: "tool",
      verb: toolName.replace(/_/g, " "),
      target: truncateText(arg, 56),
      isCommand: false,
    };
  }

  return {
    category: "tool",
    verb: raw && raw.toLowerCase() !== "tool" ? raw.replace(/_/g, " ") : "Ran tool",
    target: "",
    isCommand: false,
  };
}

export interface ToolRunSummary {
  headline: string;
  failedCount: number;
  runningStep: ActivityStep | null;
  primaryCategory: ToolCategory;
}

/**
 * Summarize a contiguous run of tool/thought steps into an Orca-style semantic sentence,
 * e.g. "Read 3 files · Ran 2 commands" (plus separate failed count).
 */
export function summarizeToolRun(steps: readonly ActivityStep[], isLive: boolean): ToolRunSummary {
  const runningStep = steps.find((s) => s.status === "running") ?? null;
  const failedCount = steps.filter((s) => s.status === "error" || s.status === "failed").length;

  if (isLive && runningStep) {
    const sem = parseSemanticTool(runningStep);
    const liveVerb =
      sem.category === "read"
        ? "Reading"
        : sem.category === "command"
          ? "Running"
          : sem.category === "edit"
            ? "Editing"
            : sem.category === "search"
              ? "Searching"
              : sem.category === "web"
                ? "Fetching"
                : sem.category === "thought"
                  ? "Thinking"
                  : sem.verb;
    const headline = sem.target ? `${liveVerb} ${sem.target}` : `${liveVerb}…`;
    return { headline, failedCount, runningStep, primaryCategory: sem.category };
  }

  const counts: Record<ToolCategory, number> = {
    read: 0,
    command: 0,
    edit: 0,
    search: 0,
    web: 0,
    agent: 0,
    thought: 0,
    tool: 0,
  };

  let primaryCategory: ToolCategory = "tool";
  for (const s of steps) {
    const sem = parseSemanticTool(s);
    counts[sem.category] += 1;
    if (sem.category !== "thought") primaryCategory = sem.category;
  }

  const parts: string[] = [];
  if (counts.read > 0) parts.push(`Read ${counts.read} ${counts.read === 1 ? "file" : "files"}`);
  if (counts.edit > 0) parts.push(`Edited ${counts.edit} ${counts.edit === 1 ? "file" : "files"}`);
  if (counts.command > 0) {
    parts.push(`Ran ${counts.command} ${counts.command === 1 ? "command" : "commands"}`);
  }
  if (counts.search > 0) {
    parts.push(`${counts.search} ${counts.search === 1 ? "search" : "searches"}`);
  }
  if (counts.web > 0) parts.push(`Fetched ${counts.web} ${counts.web === 1 ? "page" : "pages"}`);
  if (counts.agent > 0) {
    parts.push(`Delegated ${counts.agent} ${counts.agent === 1 ? "task" : "tasks"}`);
  }
  if (counts.tool > 0) parts.push(`${counts.tool} ${counts.tool === 1 ? "tool" : "tools"}`);

  if (parts.length === 0 && counts.thought > 0) {
    return {
      headline: isLive ? "Thinking…" : "Thought",
      failedCount,
      runningStep,
      primaryCategory: "thought",
    };
  }

  if (steps.length === 1 && steps[0].kind === "tool") {
    const single = parseSemanticTool(steps[0]);
    const headline = single.target ? `${single.verb} ${single.target}` : single.verb;
    return { headline, failedCount, runningStep, primaryCategory: single.category };
  }

  return {
    headline: parts.slice(0, 3).join(" · ") || `${steps.length} steps`,
    failedCount,
    runningStep,
    primaryCategory,
  };
}
