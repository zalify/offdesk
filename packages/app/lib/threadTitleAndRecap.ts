import { parseOrchestrationMail } from "./offdeskSystemMessages";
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

const OFFDESK_BOILERPLATE_LINE_RE =
  /^(?:\[Offdesk\]\s*(?:你是\s*Bot|你的运行引擎已)|\[(?:支线|分身)对话\]|\[(?:Side|Clone) chat\]|请简短确认，然后等待我的问题|Briefly confirm, then wait for my question|请先运行\s+offdesk\s+dossier)/i;

const DELEGATION_TAIL_MARKERS = [
  "（验收标准：",
  "(验收标准：",
  "。这是队友发来的消息",
  "。这是用户发来的消息",
  "。这是队友的消息",
  "。这是用户的提问",
  "做完用 offdesk item review",
  "做完用 offdesk task review",
  "用 offdesk reply ",
] as const;

function stripDelegationTail(text: string): string {
  let out = text.trim();
  for (const marker of DELEGATION_TAIL_MARKERS) {
    const idx = out.indexOf(marker);
    if (idx !== -1) {
      out = out.slice(0, idx).trim();
    }
  }
  return out.replace(/[。.；;]+$/, "").trim();
}

function unwrapOffdeskEnvelopeLine(line: string): string {
  const trimmed = line.trim();
  const mail = parseOrchestrationMail(trimmed);
  if (mail) return mail.body;
  if (!/^\[Offdesk\]/i.test(trimmed)) return trimmed;
  const rest = trimmed.replace(/^\[Offdesk\]\s*/i, "").trim();
  if (!rest) return "";

  // Handoff: `@agy 移交给你 #160：标题（验收标准：...）`
  const handoffIdx = rest.indexOf("移交给你");
  if (handoffIdx !== -1) {
    const after = stripDelegationTail(rest.slice(handoffIdx + "移交给你".length));
    const colonMatch = /^([^：:]+)[：:](.*)$/.exec(after);
    if (colonMatch) {
      const num = (colonMatch[1] ?? "").trim();
      const title = (colonMatch[2] ?? "").trim();
      if (num && title) return `${num} ${title}`;
      return title || num;
    }
    return after;
  }

  // Question: `@agy 问你（消息 abcd1234）：正文...` or `@agy 问你：正文`
  const questionIdx = rest.indexOf("问你");
  if (questionIdx !== -1) {
    const after = rest.slice(questionIdx + "问你".length).trim();
    const colonIdx = after.search(/[：:]/);
    const body = colonIdx !== -1 ? after.slice(colonIdx + 1) : after;
    return stripDelegationTail(body);
  }

  // Reply: `@agy 回复了你的问题：正文`
  const replyIdx = rest.indexOf("回复了你的问题");
  if (replyIdx !== -1) {
    return rest
      .slice(replyIdx + "回复了你的问题".length)
      .replace(/^\s*[：:]\s*/, "")
      .trim();
  }

  // Routine reminder: `定时提醒「名称」：正文`
  const routineMatch = /^定时提醒\s*「([^」]+)」\s*[：:]?\s*(.*)$/.exec(rest);
  if (routineMatch) {
    const name = (routineMatch[1] ?? "").trim();
    const body = (routineMatch[2] ?? "").trim();
    if (name && body) return `${name} · ${body}`;
    return name || body;
  }

  // Owner prefix: `[Offdesk] 主人：` / `[Offdesk] 用户：`
  const ownerMatch = /^(?:主人|用户)\s*[：:]\s*(.*)$/.exec(rest);
  if (ownerMatch) {
    return (ownerMatch[1] ?? "").trim();
  }

  return trimmed;
}

/**
 * Strip leading Offdesk Bot dossier injection lines (`[Offdesk] 你是 Bot「...」`),
 * engine-switch / side-chat boilerplate, and `[Offdesk] @xxx 移交给你 / 问你`
 * delegation wrappers so conversation titles show the real ticket title or
 * message summary. Returns `""` when the input contains only system boilerplate.
 */
export function stripOffdeskSystemTitlePrefix(raw: string): string {
  if (!raw) return "";
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let idx = 0;
  while (idx < lines.length && OFFDESK_BOILERPLATE_LINE_RE.test(lines[idx]!)) {
    idx += 1;
  }
  if (idx >= lines.length) return "";

  const first = unwrapOffdeskEnvelopeLine(lines[idx]!);
  if (first) return first;

  // If the first non-boilerplate line was an empty wrapper, try the next line
  for (let i = idx + 1; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (OFFDESK_BOILERPLATE_LINE_RE.test(line)) continue;
    const unwrapped = unwrapOffdeskEnvelopeLine(line);
    if (unwrapped) return unwrapped;
  }
  return "";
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

  // Pure Offdesk system injection / dossier / side-chat boilerplate titles
  // (e.g. "[Offdesk] 你是 Bot「xxx」。运行 offdesk dossier...") should be
  // treated as generic so auto-titling can replace them with the real topic.
  if (OFFDESK_BOILERPLATE_LINE_RE.test(cleaned)) {
    const stripped = stripOffdeskSystemTitlePrefix(cleaned);
    if (!stripped) return true;
  }

  const lower = cleaned.toLowerCase();
  if (GENERIC_TITLE_TOKENS.has(lower)) return true;

  // Local ref like "ODK-36"
  if (/^odk-\d+$/i.test(cleaned)) return true;
  if (record?.ref && cleaned.toLowerCase() === record.ref.trim().toLowerCase()) {
    return true;
  }

  // Raw launch wrapper commands like "env OFFDESK_RUN_ID=... codex -c"
  if (/^env\s+OFFDESK_/i.test(cleaned)) return true;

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
    // Collapse markdown punctuation while preserving ticket refs like `#160`
    .replace(/[`*_>-]+|#(?!\d)/g, " ")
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
  const unwrapped = stripOffdeskSystemTitlePrefix(raw);
  if (!unwrapped) return null;
  const cleaned = cleanUserPromptText(unwrapped);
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

  // 2. Fallback when only steps exist (avoid showing a noisy recap bar that
  // merely echoes the user's latest prompt before any AI reply or steps exist)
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
