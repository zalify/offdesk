import type { BotRuntimeAgent } from "./terminalBotsApi";

export interface HandoffTranscriptTurn {
  role: "user" | "agent" | "assistant" | string;
  text: string;
}

const MAX_TURNS = 16;
const MAX_SNIPPET_CHARS = 240;
const MAX_PROMPT_CHARS = 4200;

export function formatRuntimeDisplayName(agent?: string | null): string {
  const lower = (agent ?? "").trim().toLowerCase();
  if (lower.includes("claude")) return "Claude Code";
  if (lower.includes("codex")) return "Codex";
  if (lower.includes("antigravity") || lower === "agy" || lower.includes("gemini")) {
    return "Antigravity";
  }
  return agent?.trim() || "Agent";
}

function clipText(raw: string, maxChars: number): string {
  const cleaned = raw.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars).trimEnd()}…`;
}

/**
 * What an agent in a side chat (支线对话) is told first: it's a branch for one thing,
 * names it short, hands it back with `offdesk chat done`, and never closes it itself.
 */
export function sideChatRules(isZh: boolean): string {
  return isZh
    ? [
        "[支线对话] 这是从主对话分出来的支线，用来顺手处理一件事。主对话还在继续，这里的工作不会影响它，也不要接着做主对话里的事。",
        "先用 `offdesk chat title <要做的事>` 起个短标题（12 个字以内，不带引号和表情）。",
        "做完后用 `offdesk chat done \"<一句话结果>\"` 交给我确认；不要自己关闭或删除对话。",
      ].join("\n")
    : [
        "[Side chat] This is a side chat branched off the main conversation to handle one thing. The main conversation goes on; nothing here changes it, and don't carry on its work here.",
        "First name it with `offdesk chat title <what it's for>` (24 letters at most, no quotes or emoji).",
        "When it's done, hand it back with `offdesk chat done \"<the result in one line>\"` for me to confirm; never close or delete the conversation yourself.",
      ].join("\n");
}

/** The first message of a forked side chat: it has the whole history already. */
export function buildSideChatIntro(isZh: boolean): string {
  return `${sideChatRules(isZh)}\n${isZh ? "请简短确认，然后等待我的问题。" : "Briefly confirm, then wait for my question."}`;
}

/**
 * Build a compact context-handoff prompt when switching a conversation's runtime
 * (used by the older-Hub fallback path that spawns a continuation session on the
 * target engine while keeping the Agent's default engine unchanged).
 */
export function buildConversationHandoffPrompt(opts: {
  fromAgent?: string | null;
  toAgent: BotRuntimeAgent;
  messages: readonly HandoffTranscriptTurn[];
  carryContext: boolean;
  isZh: boolean;
  /** `branch`: seeds a side chat (支线对话) instead of continuing the conversation. */
  purpose?: "switch" | "branch";
}): { prompt: string; carriedMessages: number } {
  const toLabel = formatRuntimeDisplayName(opts.toAgent);
  const fromLabel = opts.fromAgent
    ? formatRuntimeDisplayName(opts.fromAgent)
    : null;

  const cleanedTurns: Array<{ speaker: string; text: string }> = [];
  if (opts.carryContext) {
    for (const msg of opts.messages) {
      const role = msg.role.toLowerCase();
      if (role !== "user" && role !== "agent" && role !== "assistant") continue;
      const snippet = clipText(msg.text, MAX_SNIPPET_CHARS);
      if (!snippet) continue;
      cleanedTurns.push({
        speaker:
          role === "user"
            ? opts.isZh
              ? "用户"
              : "User"
            : opts.isZh
              ? "助手"
              : "Assistant",
        text: snippet,
      });
    }
  }

  const recent = cleanedTurns.slice(-MAX_TURNS);
  const branch = opts.purpose === "branch";
  const header = branch
    ? sideChatRules(opts.isZh)
    : opts.isZh
    ? fromLabel && fromLabel !== toLabel
      ? `[临时切换引擎] 本对话已从 ${fromLabel} 临时切换至 ${toLabel} 继续处理（原智能体默认引擎未修改）。`
      : `[临时切换引擎] 本对话已临时切换至 ${toLabel} 继续处理（原智能体默认引擎未修改）。`
    : fromLabel && fromLabel !== toLabel
      ? `[Temporary Runtime Switch] This conversation temporarily switched from ${fromLabel} to ${toLabel} (the agent's default runtime is unchanged).`
      : `[Temporary Runtime Switch] This conversation temporarily switched to ${toLabel} (the agent's default runtime is unchanged).`;

  if (recent.length === 0) {
    const tail = branch
      ? opts.isZh
        ? "请简短确认，然后等待我的问题。"
        : "Briefly confirm, then wait for my question."
      : opts.isZh
      ? "请简短确认已接管当前对话并等待我的下一步指令。"
      : "Please briefly confirm you are ready to continue this conversation and await my next instruction.";
    return { prompt: `${header}\n${tail}`, carriedMessages: 0 };
  }

  const footer = branch
    ? opts.isZh
      ? "以上是主对话的最近摘录。请简短确认已了解上下文，然后等待我的问题；不要接着做主对话里的事。"
      : "Above are the latest turns of the main conversation. Briefly confirm you have the context, then wait for my question; don't carry on the main conversation's work."
    : opts.isZh
    ? "以上是刚才的最近对话摘录。请简短确认已了解当前上下文，然后等待我的下一步指令（不要重复执行已完成的步骤）。"
    : "Above are the recent turns from this conversation. Briefly confirm you have the context and await my next instruction without redoing completed work.";

  const lines: string[] = [];
  let budget = MAX_PROMPT_CHARS - header.length - footer.length - 64;
  for (let i = recent.length - 1; i >= 0; i -= 1) {
    const turn = recent[i];
    const line = `- ${turn.speaker}: ${turn.text}`;
    if (lines.length > 0 && line.length + 1 > budget) break;
    lines.unshift(line);
    budget -= line.length + 1;
  }

  const intro = opts.isZh ? "最近对话上下文：" : "Recent conversation context:";
  return {
    prompt: `${header}\n\n${intro}\n${lines.join("\n")}\n\n${footer}`,
    carriedMessages: lines.length,
  };
}
