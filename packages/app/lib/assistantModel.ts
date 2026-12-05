// Pure helpers behind the 助理 page: transcript -> render items, list order and previews,
// time labels and the avatar palette. No React, no network, so every rule is unit-tested.

import { parseSemanticTool, type ActivityStep } from "@/components/agentActivityModel";
import type { TerminalBot } from "./terminalBotsApi";
import type { TerminalTranscriptMessage, TerminalTranscriptQuestion } from "./terminalTranscriptApi";
import { THEMES, type ThemeScheme } from "./themes";

// --- transcript -> thread items ------------------------------------------------------------

/** Two messages this far apart get a time separator between them. */
export const TIME_GAP_MS = 10 * 60 * 1000;

const OFFDESK_PREFIX = /^\s*\[Offdesk\]\s*/;
const OWNER_PREFIX = /^\s*\[Offdesk\]\s*主人\s*[：:]\s*/;

export type SystemIcon = "handoff" | "info";

export type ThreadItem =
  | { kind: "time"; key: string; atMs: number }
  | { kind: "owner"; key: string; text: string; atMs?: number }
  | { kind: "assistant"; key: string; text: string; atMs?: number }
  | { kind: "fold"; key: string; steps: ActivityStep[]; summary: string }
  | { kind: "system"; key: string; text: string; icon: SystemIcon; atMs?: number }
  | { kind: "question"; key: string; questions: TerminalTranscriptQuestion[] };

/** The text of an owner line typed by Offdesk ("[Offdesk] 主人：…"), or null when it is not one. */
export function stripOwnerPrefix(text: string): string | null {
  return OWNER_PREFIX.test(text) ? text.replace(OWNER_PREFIX, "").trim() : null;
}

/** Other "[Offdesk] …" lines (hand-offs, reminders, dossier notices): text without the tag. */
export function systemLineText(text: string): string | null {
  if (!OFFDESK_PREFIX.test(text)) return null;
  return text.replace(OFFDESK_PREFIX, "").trim();
}

/** How a fold reads: 「做了 5 步」, or 「改了 2 个文件」 when every step is an edit. */
export function foldSummary(steps: ActivityStep[]): string {
  const semantic = steps.map((step) => parseSemanticTool(step));
  if (semantic.length > 0 && semantic.every((s) => s.category === "edit")) {
    const files = new Set(semantic.map((s) => s.target).filter(Boolean));
    return `改了 ${Math.max(1, files.size || semantic.length)} 个文件`;
  }
  return `做了 ${steps.length} 步`;
}

/**
 * Turns the raw transcript into what the thread draws. Rules, in order:
 * - a user line starting 「[Offdesk] 主人：」 is the owner; other 「[Offdesk] …」 lines are
 *   system lines (never shown as the owner's); a plain user line is the owner typing in the terminal;
 * - consecutive tool calls fold into one 「做了 N 步」 item;
 * - an agent message is assistant prose (empty ones are dropped);
 * - a gap of 10 minutes or more between two timed messages inserts a time separator.
 */
export function buildThreadItems(messages: TerminalTranscriptMessage[]): ThreadItem[] {
  const out: ThreadItem[] = [];
  let lastAt: number | undefined;

  const stamp = (atMs: number | undefined, key: string) => {
    if (typeof atMs !== "number") return;
    if (typeof lastAt === "number" && atMs - lastAt >= TIME_GAP_MS) {
      out.push({ kind: "time", key: `time-${key}`, atMs });
    }
    lastAt = atMs;
  };

  for (const msg of messages) {
    if (msg.role === "tool") {
      if (msg.questions && msg.questions.length > 0) {
        out.push({ kind: "question", key: msg.id, questions: msg.questions });
        continue;
      }
      const step: ActivityStep = {
        key: msg.id,
        kind: "tool",
        title: msg.text,
        status: "completed",
        text: "",
      };
      const prev = out[out.length - 1];
      if (prev && prev.kind === "fold") {
        prev.steps.push(step);
        prev.summary = foldSummary(prev.steps);
      } else {
        out.push({ kind: "fold", key: `fold-${msg.id}`, steps: [step], summary: foldSummary([step]) });
      }
      continue;
    }

    if (msg.role === "user") {
      const owner = stripOwnerPrefix(msg.text);
      if (owner !== null) {
        stamp(msg.at_ms, msg.id);
        out.push({ kind: "owner", key: msg.id, text: owner, atMs: msg.at_ms });
        continue;
      }
      const system = systemLineText(msg.text);
      if (system !== null) {
        stamp(msg.at_ms, msg.id);
        out.push({
          kind: "system",
          key: msg.id,
          text: system,
          icon: /移交|交给|handoff/i.test(system) ? "handoff" : "info",
          atMs: msg.at_ms,
        });
        continue;
      }
      if (!msg.text.trim()) continue;
      stamp(msg.at_ms, msg.id);
      out.push({ kind: "owner", key: msg.id, text: msg.text.trim(), atMs: msg.at_ms });
      continue;
    }

    // agent
    if (!msg.text.trim()) continue;
    stamp(msg.at_ms, msg.id);
    out.push({ kind: "assistant", key: msg.id, text: msg.text, atMs: msg.at_ms });
  }
  return out;
}

/** The owner's own words that the transcript already shows (to retire optimistic bubbles). */
export function deliveredOwnerTexts(messages: TerminalTranscriptMessage[]): string[] {
  const out: string[] = [];
  for (const msg of messages) {
    if (msg.role !== "user") continue;
    out.push((stripOwnerPrefix(msg.text) ?? msg.text).trim());
  }
  return out;
}

// --- list ------------------------------------------------------------------------------------

export const DISPATCHER_ROLE_LINE = "规划和安排一切事务";
export const DISPATCHER_EMPTY_PREVIEW = "跟我说第一件事，我来安排";

/** Bots of one Space (null = Default): the dispatcher first, the rest by latest activity. */
export function buildAssistantRows(
  bots: TerminalBot[],
  spaceId: string | null,
): { dispatcher: TerminalBot | null; members: TerminalBot[] } {
  const inSpace = bots.filter((b) => !b.archived_at && (b.space_id ?? null) === (spaceId ?? null));
  const dispatcher = inSpace.find((b) => b.is_manager) ?? null;
  const members = inSpace
    .filter((b) => b !== dispatcher)
    .sort(
      (a, b) =>
        activityAt(b) - activityAt(a) || a.name.localeCompare(b.name, "zh"),
    );
  return { dispatcher, members };
}

export function activityAt(bot: Pick<TerminalBot, "last_at" | "updated_at" | "created_at">): number {
  return bot.last_at ?? bot.updated_at ?? bot.created_at ?? 0;
}

/** One quiet line for the list: markdown stripped, whitespace collapsed. */
export function plainPreview(text: string): string {
  const first = text
    .replace(OWNER_PREFIX, "")
    .replace(/```[\s\S]*?```/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line.length > 0 && !/^[-*_]{3,}$/.test(line));
  if (!first) return "";
  return first
    .replace(/^#{1,6}\s+/, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The second line of a list row. The owner's last word is prefixed 「你：」. */
export function listPreview(bot: TerminalBot, isDispatcher: boolean): string {
  const text = bot.last_text ? plainPreview(bot.last_text) : "";
  if (!text) return isDispatcher ? DISPATCHER_EMPTY_PREVIEW : "还没有消息";
  return bot.last_role === "user" ? `你：${text}` : text;
}

export type RowMark = "waiting" | "working" | "unread" | "none";

/** The right-edge mark of a row; urgency order: waiting, working, unread. */
export function rowMark(statusKey: string | undefined, unread: boolean): RowMark {
  if (statusKey === "waiting") return "waiting";
  if (statusKey === "working" || statusKey === "starting") return "working";
  if (unread) return "unread";
  return "none";
}

// --- time labels --------------------------------------------------------------------------------

const pad2 = (n: number) => String(n).padStart(2, "0");

function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function clockLabel(ms: number): string {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** The list's time: `10:28` today, `昨天`, then `11/29` (`2025/11/29` from another year). */
export function listTimeLabel(ms: number | null | undefined, now = Date.now()): string {
  if (!ms) return "";
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days <= 0) return clockLabel(ms);
  if (days === 1) return "昨天";
  const d = new Date(ms);
  const md = `${d.getMonth() + 1}/${d.getDate()}`;
  return d.getFullYear() === new Date(now).getFullYear() ? md : `${d.getFullYear()}/${md}`;
}

/** The thread's separator: the clock today, 「昨天 10:28」, 「11/29 10:28」. */
export function threadTimeLabel(ms: number, now = Date.now()): string {
  const list = listTimeLabel(ms, now);
  const clock = clockLabel(ms);
  return list === clock ? clock : `${list} ${clock}`;
}

// --- avatar ----------------------------------------------------------------------------------

/** Five hue families, a light and a dark tuning each; white text stays at 4.5:1 or better. */
export const AVATAR_FILLS: Record<ThemeScheme, readonly string[]> = {
  light: ["#b8501f", "#2b7a6c", "#4c5fd0", "#b4417a", "#5a7a22"],
  dark: ["#a8532f", "#2a7566", "#5266cc", "#a8497b", "#627a2e"],
};

function hash32(input: string, seed = 2166136261): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Deterministic hue family (0-4) for an id. */
export function avatarFamily(id: string): number {
  return hash32(id) % AVATAR_FILLS.light.length;
}

export function avatarFill(id: string, scheme: ThemeScheme): string {
  return AVATAR_FILLS[scheme][avatarFamily(id)];
}

export function schemeOfTheme(themeId: keyof typeof THEMES): ThemeScheme {
  return THEMES[themeId].scheme;
}

/**
 * A soft blob as an SVG path in a 100x100 box: eight points around the centre with a
 * seeded radius each, joined with a closed Catmull-Rom spline. The same id, the same shape.
 */
export function avatarBlobPath(id: string): string {
  const points: Array<[number, number]> = [];
  const count = 8;
  const phase = ((hash32(id, 7) % 628) / 100) * 0.25;
  for (let i = 0; i < count; i++) {
    const r = 38 + (hash32(`${id}:${i}`, 31) % 1000) / 1000 * 11; // 38..49
    const angle = (i / count) * Math.PI * 2 + phase;
    points.push([50 + Math.cos(angle) * r, 50 + Math.sin(angle) * r]);
  }
  const f = (n: number) => n.toFixed(2);
  const at = (i: number) => points[(i + count) % count];
  let d = `M ${f(at(0)[0])} ${f(at(0)[1])}`;
  for (let i = 0; i < count; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const c1: [number, number] = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: [number, number] = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C ${f(c1[0])} ${f(c1[1])}, ${f(c2[0])} ${f(c2[1])}, ${f(p2[0])} ${f(p2[1])}`;
  }
  return `${d} Z`;
}

/** First visible character of the name, upper-cased. */
export function avatarInitial(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : "?";
}

// --- which page a device last had open ----------------------------------------------------------

export type AppPage = "assistant" | "workbench";
const PAGE_KEY = "offdesk:page";

/** null on a device that never chose: the first launch decides from the Space's Bots. */
export function readStoredPage(): AppPage | null {
  try {
    const raw = window.localStorage.getItem(PAGE_KEY);
    return raw === "assistant" || raw === "workbench" ? raw : null;
  } catch {
    return null;
  }
}

export function writeStoredPage(page: AppPage): void {
  try {
    window.localStorage.setItem(PAGE_KEY, page);
  } catch {
    // Storage blocked: the choice lasts this session only.
  }
}
