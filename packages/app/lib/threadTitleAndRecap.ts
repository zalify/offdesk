import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type {
  TerminalPlanStep,
  TerminalTranscriptMessage,
} from "./terminalTranscriptApi";

export interface ThreadRecap {
  /** Concise 1-2 line summary of the latest outcome or current focus. */
  summary: string;
  /** Up to 3 scannable bullet takeaways extracted from recent assistant replies. */
  highlights: string[];
  /** Number of user turns in the conversation. */
  turns: number;
}

interface SimpleChatMessage {
  role: "user" | "agent" | "tool" | "system";
  text: string;
}

const GENERIC_TITLE_TOKENS = new Set([
  "terminal",
  "shell",
  "bash",
  "zsh",
  "sh",
  "fish",
  "pwsh",
  "powershell",
  "cmd",
  "claude",
  "claude code",
  "codex",
  "antigravity",
  "agy",
  "odk",
  "new chat",
  "新对话",
  "untitled",
  "未命名",
]);

function stripLeadingDecorators(raw: string): string {
  return raw
    .replace(/^[\s\u2800-\u28FF✳✻✽✶✴●○◉•·▸▹▶⚡✨🤖💬📝]+/u, "")
    .trim();
}

function lastPathSegment(cwd?: string | null): string {
  if (!cwd) return "";
  const cleaned = cwd.trim().replace(/[\\/]+$/, "");
  if (!cleaned || cleaned === "~" || cleaned === "/") return cleaned;
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? cleaned;
}

/**
 * Returns true when a thread's current title is still an auto-generated
 * placeholder (e.g. `ODK-36`, `Zalify`, `Claude Code`, `Terminal`, `~/foo`),
 * meaning it is safe to replace with an auto-derived conversation title
 * without clobbering a user's explicit custom title.
 */
export function isGenericThreadTitle(
  title: string | null | undefined,
  record?: Pick<LocalAgentTaskRecord, "ref" | "cwd" | "agentKind"> | null,
): boolean {
  const raw = (title ?? "").trim();
  if (!raw) return true;

  const cleaned = stripLeadingDecorators(raw);
  if (!cleaned) return true;

  const lower = cleaned.toLowerCase();
  if (GENERIC_TITLE_TOKENS.has(lower)) return true;

  // Local ref like "ODK-36"
  if (/^odk-\d+$/i.test(cleaned)) return true;
  if (record?.ref && cleaned.toLowerCase() === record.ref.trim().toLowerCase()) {
    return true;
  }

  // Raw path or folder name matching cwd
  if (cleaned === "~" || cleaned.startsWith("/") || cleaned.startsWith("~/")) {
    return true;
  }
  const cwd = record?.cwd?.trim();
  if (cwd) {
    if (lower === cwd.toLowerCase()) return true;
    const base = lastPathSegment(cwd);
    if (base && lower === base.toLowerCase()) return true;
  }

  // Agent kind match (e.g. "antigravity", "claude", "codex")
  if (record?.agentKind && lower === record.agentKind.trim().toLowerCase()) {
    return true;
  }

  return false;
}

function cleanUserPromptText(raw: string): string {
  return raw
    // Strip inline attachment annotations
    .replace(/\[Attached\s+(?:image|file|video|audio):[^\]]*\]/gi, " ")
    .replace(/\[Canvas\s*·\s*[^\]]*\]/gi, " ")
    // Strip fenced code blocks
    .replace(/```[\s\S]*?```/g, " ")
    // Strip markdown links [label](url) -> label
    .replace(/\[([^\]]+)\]\((?:https?|file):\/\/[^)]+\)/g, "$1")
    // Strip bare URLs and long local file paths
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/(?:\/Users\/|\/tmp\/|\/var\/|\/home\/)\S+/g, " ")
    // Collapse whitespace
    .replace(/[`*_#>-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanMarkdownLine(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^#{1,6}\s+/, "")
    .replace(/^[-*+•]\s+/, "")
    .replace(/^\d+[.)]\s+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function countCjk(text: string): number {
  const matches = text.match(/[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/g);
  return matches ? matches.length : 0;
}

function truncateCleanly(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  // Prefer breaking at natural clause punctuation if it's at least half the budget
  const slice = text.slice(0, maxChars);
  const punctIdx = Math.max(
    slice.lastIndexOf("。"),
    slice.lastIndexOf("？"),
    slice.lastIndexOf("！"),
    slice.lastIndexOf("，"),
    slice.lastIndexOf("；"),
    slice.lastIndexOf(". "),
    slice.lastIndexOf("? "),
    slice.lastIndexOf(", "),
  );
  if (punctIdx >= Math.floor(maxChars * 0.45)) {
    return slice.slice(0, punctIdx).trim();
  }
  // For Latin text, avoid cutting mid-word
  if (countCjk(slice) === 0) {
    const spaceIdx = slice.lastIndexOf(" ");
    if (spaceIdx >= Math.floor(maxChars * 0.55)) {
      return `${slice.slice(0, spaceIdx).trim()}…`;
    }
  }
  return `${slice.trim()}…`;
}

/**
 * Derive a concise conversation title from a single prompt or text snippet.
 */
export function deriveThreadTitleFromText(raw: string): string | null {
  const cleaned = cleanUserPromptText(raw);
  if (!cleaned) return null;
  // Ignore trivial 1-2 character acks like "好", "ok", "hi"
  if (cleaned.length < 3 && !/[\u4E00-\u9FFF]{3,}/.test(cleaned)) {
    return null;
  }
  const hasCjk = countCjk(cleaned) >= 3;
  const maxChars = hasCjk ? 26 : 46;
  return truncateCleanly(cleaned, maxChars);
}

/**
 * Derive a concise conversation title from the transcript or fallback messages.
 * Prefers the first substantial user message, falling back to the first
 * assistant markdown heading or opening sentence.
 */
export function deriveThreadTitleFromMessages(
  messages: readonly SimpleChatMessage[],
): string | null {
  for (const msg of messages) {
    if (msg.role !== "user") continue;
    const candidate = deriveThreadTitleFromText(msg.text);
    if (candidate) return candidate;
  }
  for (const msg of messages) {
    if (msg.role !== "agent") continue;
    const lines = msg.text.split("\n").map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      if (line.startsWith("#")) {
        const heading = cleanMarkdownLine(line);
        if (heading.length >= 3) {
          const hasCjk = countCjk(heading) >= 3;
          return truncateCleanly(heading, hasCjk ? 26 : 46);
        }
      }
    }
    const candidate = deriveThreadTitleFromText(msg.text);
    if (candidate) return candidate;
  }
  return null;
}

function extractExplicitRecap(text: string): string | null {
  const match = text.match(/(?:^|\n)\s*(?:※\s*)?(?:recap|小结|进展摘要)\s*[:：]\s*(.+)/i);
  if (!match?.[1]) return null;
  const cleaned = cleanMarkdownLine(match[1]);
  return cleaned.length >= 4 ? cleaned : null;
}

function extractHighlightsFromAssistant(text: string): string[] {
  const lines = text.split("\n");
  const headings: string[] = [];
  const bullets: string[] = [];
  let inCodeBlock = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock || !trimmed) continue;

    if (/^#{2,4}\s+/.test(trimmed)) {
      const cleaned = cleanMarkdownLine(trimmed);
      if (cleaned.length >= 3 && !/^(验证|verification|summary|recap)$/i.test(cleaned)) {
        headings.push(truncateCleanly(cleaned, countCjk(cleaned) >= 3 ? 42 : 68));
      }
    } else if (/^(?:[-*+•]|\d+[.)])\s+/.test(trimmed)) {
      const cleaned = cleanMarkdownLine(trimmed);
      if (cleaned.length >= 6) {
        bullets.push(truncateCleanly(cleaned, countCjk(cleaned) >= 3 ? 48 : 76));
      }
    }
  }

  const chosen = headings.length >= 2 ? headings : bullets;
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of chosen) {
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
    if (unique.length >= 3) break;
  }
  return unique;
}

function extractOpeningSummary(text: string): string | null {
  const lines = text.split("\n");
  let inCodeBlock = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock || !trimmed || /^---+$/.test(trimmed)) continue;
    const cleaned = cleanMarkdownLine(trimmed);
    if (cleaned.length >= 6) {
      const hasCjk = countCjk(cleaned) >= 3;
      return truncateCleanly(cleaned, hasCjk ? 72 : 120);
    }
  }
  return null;
}

/**
 * Derive a live, scannable Recap for the Steps panel from the conversation's
 * transcript (and fallback messages) plus optional plan steps.
 */
export function deriveThreadRecap(
  transcriptMessages: readonly TerminalTranscriptMessage[],
  fallbackMessages: readonly { role: "user" | "agent" | "system"; text: string }[],
  steps: readonly TerminalPlanStep[],
  isZh: boolean,
): ThreadRecap | null {
  const source: SimpleChatMessage[] =
    transcriptMessages.length > 0
      ? transcriptMessages.map((m) => ({ role: m.role, text: m.text }))
      : fallbackMessages.map((m) => ({ role: m.role, text: m.text }));

  const turns = source.filter((m) => m.role === "user" && m.text.trim()).length;
  if (turns === 0 && source.length === 0) return null;

  // 1. Check latest agent replies for an explicit recap line or opening takeaway
  let latestAgentText: string | null = null;
  let explicitRecap: string | null = null;
  for (let i = source.length - 1; i >= 0; i--) {
    const msg = source[i];
    if (msg.role !== "agent" || !msg.text.trim()) continue;
    if (!latestAgentText) latestAgentText = msg.text;
    const found = extractExplicitRecap(msg.text);
    if (found) {
      explicitRecap = found;
      break;
    }
  }

  if (latestAgentText) {
    const summary = explicitRecap ?? extractOpeningSummary(latestAgentText);
    const highlights = extractHighlightsFromAssistant(latestAgentText).filter(
      (item) => item !== summary,
    );
    if (summary) {
      return { summary, highlights, turns };
    }
  }

  // 2. No agent reply yet — summarize the latest user goal
  for (let i = source.length - 1; i >= 0; i--) {
    const msg = source[i];
    if (msg.role !== "user") continue;
    const goal = deriveThreadTitleFromText(msg.text);
    if (goal) {
      return {
        summary: isZh ? `当前目标：${goal}` : `Goal: ${goal}`,
        highlights: [],
        turns,
      };
    }
  }

  // 3. Fallback when only steps exist
  if (steps.length > 0) {
    const done = steps.filter((s) => s.status === "completed").length;
    const active = steps.find((s) => s.status === "in_progress");
    return {
      summary: active
        ? active.title
        : isZh
          ? `已完成 ${done}/${steps.length} 个步骤`
          : `Completed ${done}/${steps.length} steps`,
      highlights: [],
      turns,
    };
  }

  return null;
}
