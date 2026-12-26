// Pure helpers behind the 助理 page: transcript -> render items, list order and previews,
// time labels and the avatar palette. No React, no network, so every rule is unit-tested.

import {
  parseSemanticTool,
  type ActivityStep,
  type SemanticToolDisplay,
} from "@/components/agentActivityModel";
import { parseRemoteFileHref } from "./artifactSegments";
import { stripOaiMemCitations } from "./precisionChatMarkdown";
import type { BotSleepState, TerminalBot, WorkItem } from "./terminalBotsApi";
import type { TerminalPlanStep, TerminalTranscriptMessage, TerminalTranscriptQuestion } from "./terminalTranscriptApi";
import { THEMES, type ThemeScheme } from "./themes";

// --- transcript -> thread items ------------------------------------------------------------

/** Two messages this far apart get a time separator between them. */
export const TIME_GAP_MS = 10 * 60 * 1000;

const OFFDESK_PREFIX = /^\s*\[Offdesk\]\s*/;
const OWNER_PREFIX = /^\s*\[Offdesk\]\s*(?:用户|主人)\s*[：:]\s*/;

export type SystemIcon = "handoff" | "info";

export type ThreadItem =
  | { kind: "time"; key: string; atMs: number }
  | { kind: "owner"; key: string; text: string; atMs?: number }
  | { kind: "assistant"; key: string; text: string; atMs?: number; artifacts: ArtifactRef[] }
  | { kind: "fold"; key: string; steps: ActivityStep[]; summary: string; artifacts: ArtifactRef[] }
  | { kind: "system"; key: string; text: string; /** One line: the clause before the first 「：」. */ lead: string; icon: SystemIcon; atMs?: number }
  | { kind: "progress"; key: string; text: string }
  | { kind: "plan"; key: string; steps: TerminalPlanStep[] }
  | { kind: "question"; key: string; questions: TerminalTranscriptQuestion[] };

/** The text of a user line typed by Offdesk ("[Offdesk] 用户：…"), or null when it is not one. */
export function stripOwnerPrefix(text: string): string | null {
  return OWNER_PREFIX.test(text) ? text.replace(OWNER_PREFIX, "").trim() : null;
}

/** Other "[Offdesk] …" lines (hand-offs, reminders, dossier notices): text without the tag. */
export function systemLineText(text: string): string | null {
  if (!OFFDESK_PREFIX.test(text)) return null;
  return text.replace(OFFDESK_PREFIX, "").trim();
}

/** How a fold reads: 「做了 5 步」, or 「改了 2 个文件」 when every step is an edit. Interim notes are not steps. */
export function foldSummary(steps: ActivityStep[]): string {
  const real = steps.filter((step) => !step.note);
  const semantic = real.map((step) => parseSemanticTool(step));
  if (semantic.length > 0 && semantic.every((s) => s.category === "edit")) {
    const files = new Set(semantic.map((s) => s.target).filter(Boolean));
    return `改了 ${Math.max(1, files.size || semantic.length)} 个文件`;
  }
  return `做了 ${real.length} 步`;
}

/** Machine-facing tails (「…用 offdesk item accept 1 --note …」) are for the Bot, not for the owner. */
export function stripCliHint(text: string): string {
  return text
    .replace(/\s*(?:(?:然后|再|并|或)?用\s*)?`?offdesk\s[\s\S]*$/i, "")
    .replace(/[\s，,、；;：:]+$/, "")
    .trim();
}

/**
 * `@bot-a1c1` -> `@调度`: a Bot's auto-generated handle becomes its name. Handles the Bots list does
 * not know are left alone.
 */
export function replaceHandles(text: string, bots: Array<Pick<TerminalBot, "handle" | "name">>): string {
  if (!text || !text.includes("@")) return text;
  const names = new Map<string, string>();
  for (const b of bots) if (b.handle && b.name) names.set(b.handle.toLowerCase(), b.name);
  if (names.size === 0) return text;
  const alt = [...names.keys()].sort((a, b) => b.length - a.length).map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(?<![\\w@])@(${alt.join("|")})(?![\\w-])`, "gi");
  return text.replace(re, (_m, h: string) => `@${names.get(h.toLowerCase())}`);
}

/** The one-line lead of a system line: up to the first 「：」 or the first sentence end, CLI hints removed. */
export function systemLead(text: string): string {
  const clean = stripCliHint(text.replace(/\s+/g, " ").trim());
  const colon = clean.search(/[：:]/);
  let lead = colon > 0 ? clean.slice(0, colon) : clean;
  const end = lead.search(/[。！？!?]|\.(?:\s|$)/);
  if (end > 0) lead = lead.slice(0, end);
  return lead.trim() || clean;
}

export interface BuildThreadOptions {
  /** The Bot is working right now: the turn's last text is progress, not an answer yet. */
  working?: boolean;
}

type TurnEntry =
  | { type: "tool"; msg: TerminalTranscriptMessage; step: ActivityStep }
  | { type: "text"; msg: TerminalTranscriptMessage }
  | { type: "plan"; msg: TerminalTranscriptMessage; plan: TerminalPlanStep[] };

/**
 * Turns the raw transcript into what the thread draws. Rules, in order:
 * - a user line starting 「[Offdesk] 用户：」 is the user; other 「[Offdesk] …」 lines are
 *   system lines (never shown as the owner's); a plain user line is the owner typing in the terminal;
 * - a turn runs from one such line to the next. Its tool calls and every agent text that is followed by
 *   more tool calls fold into ONE 「做了 N 步」 item (the texts as plain note rows); the agent texts at the
 *   end of the turn are the answer and stay prose;
 * - while the Bot is still working, the turn's last text is dim progress, not prose;
 * - a gap of 10 minutes or more between two timed messages inserts a time separator.
 */
export function buildThreadItems(messages: TerminalTranscriptMessage[], opts: BuildThreadOptions = {}): ThreadItem[] {
  const out: ThreadItem[] = [];
  let lastAt: number | undefined;
  let turn: TurnEntry[] = [];

  const stamp = (atMs: number | undefined, key: string) => {
    if (typeof atMs !== "number") return;
    if (typeof lastAt === "number" && atMs - lastAt >= TIME_GAP_MS) {
      out.push({ kind: "time", key: `time-${key}`, atMs });
    }
    lastAt = atMs;
  };

  const pushProse = (msg: TerminalTranscriptMessage) => {
    stamp(msg.at_ms, msg.id);
    out.push({
      kind: "assistant",
      key: msg.id,
      text: stripArtifactLines(msg.text),
      atMs: msg.at_ms,
      artifacts: extractArtifactRefs(msg.text).filter((r) => !r.embedded),
    });
  };

  const flush = (isLast: boolean) => {
    const all = turn;
    turn = [];
    if (all.length === 0) return;
    // Plan updates are bookkeeping: not steps, only the latest one is kept.
    let plan: TerminalPlanStep[] | null = null;
    for (const e of all) if (e.type === "plan") plan = e.plan;
    const entries = all.filter((e): e is Exclude<TurnEntry, { type: "plan" }> => e.type !== "plan");
    if (entries.length === 0 && !(isLast && opts.working === true && plan)) return;
    let lastTool = -1;
    entries.forEach((e, i) => {
      if (e.type === "tool") lastTool = i;
    });
    const working = isLast && opts.working === true;
    let tail = entries.slice(lastTool + 1) as Array<Extract<TurnEntry, { type: "text" }>>;
    let folded = entries.slice(0, lastTool + 1);
    let progress: string | null = null;
    if (working && tail.length > 0) {
      // The last text of a live turn may still be growing into the answer: show it as progress.
      folded = [...folded, ...tail.slice(0, -1)];
      progress = oneLine(stripArtifactLines(tail[tail.length - 1].msg.text));
      tail = [];
    }
    if (folded.length > 0) {
      const steps: ActivityStep[] = folded.map((e) =>
        e.type === "tool"
          ? e.step
          : {
              key: e.msg.id,
              kind: "tool",
              title: "",
              status: "completed",
              text: "",
              note: stripArtifactLines(e.msg.text),
            },
      );
      let artifacts: ArtifactRef[] = [];
      for (const e of folded) {
        artifacts = mergeArtifactRefs(
          artifacts,
          extractArtifactRefs(e.msg.text).filter((r) => !r.embedded),
        );
      }
      if (working && progress === null && !plan) {
        const notes = steps.filter((st) => st.note);
        if (notes.length > 0) progress = oneLine(notes[notes.length - 1].note!);
      }
      out.push({
        kind: "fold",
        key: `fold-${folded[0].msg.id}`,
        steps,
        summary: foldSummary(steps),
        artifacts,
      });
    }
    for (const e of tail) pushProse(e.msg);
    const current = plan?.find((st) => st.status === "in_progress") ?? plan?.find((st) => st.status === "pending");
    if (working && plan) {
      const key = all[all.length - 1].msg.id;
      out.push({ kind: "plan", key: `plan-${key}`, steps: plan });
      if (current) progress = oneLine(current.title);
      if (progress) out.push({ kind: "progress", key: `progress-${key}`, text: progress });
    } else if (working && progress) {
      out.push({ kind: "progress", key: `progress-${entries[entries.length - 1].msg.id}`, text: progress });
    }
  };

  for (const msg of messages) {
    if (msg.role === "tool") {
      if (msg.questions && msg.questions.length > 0) {
        flush(false);
        out.push({ kind: "question", key: msg.id, questions: msg.questions });
        continue;
      }
      if (msg.plan && msg.plan.length > 0) {
        turn.push({ type: "plan", msg, plan: msg.plan });
        continue;
      }
      turn.push({
        type: "tool",
        msg,
        step: { key: msg.id, kind: "tool", title: msg.text, status: "completed", text: "" },
      });
      continue;
    }

    if (msg.role === "user") {
      const owner = stripOwnerPrefix(msg.text);
      const system = owner === null ? systemLineText(msg.text) : null;
      if (owner === null && system === null && !msg.text.trim()) continue;
      flush(false);
      stamp(msg.at_ms, msg.id);
      if (owner !== null) {
        out.push({ kind: "owner", key: msg.id, text: owner, atMs: msg.at_ms });
      } else if (system !== null) {
        const full = stripCliHint(system);
        out.push({
          kind: "system",
          key: msg.id,
          text: full || system,
          lead: systemLead(system),
          icon: /移交|交给|handoff/i.test(system) ? "handoff" : "info",
          atMs: msg.at_ms,
        });
      } else {
        out.push({ kind: "owner", key: msg.id, text: msg.text.trim(), atMs: msg.at_ms });
      }
      continue;
    }

    // agent
    if (!msg.text.trim()) continue;
    turn.push({ type: "text", msg });
  }
  flush(true);
  return out;
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * The owner's words of each message, index-aligned with `messages`: `null` for anything that is not
 * an owner line. (Aligned on purpose: a filtered list drifts off the message index as soon as an
 * assistant message sits in between.)
 */
export function ownerTextByMessage(messages: TerminalTranscriptMessage[]): Array<string | null> {
  return messages.map((msg) =>
    msg.role === "user" ? normalizeOwnerText(stripOwnerPrefix(msg.text) ?? msg.text) : null,
  );
}

/** The owner's own words that the transcript already shows (to retire optimistic bubbles). */
export function deliveredOwnerTexts(messages: TerminalTranscriptMessage[]): string[] {
  return ownerTextByMessage(messages).filter((t): t is string => t !== null);
}

/** The hub types one sanitized line (control chars to spaces, 2000 chars): compare in that shape. */
export function normalizeOwnerText(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 2000);
}

export interface PendingSendLike {
  id: string;
  text: string;
  atMs: number;
  /** Last transcript message when it was sent: only later ones can deliver it. */
  afterId?: string;
}

/**
 * Split the optimistic sends into those the transcript already shows (`delivered`, to retire) and
 * those still on their way (`queued`). Each delivered owner line retires at most one send, so two
 * identical sends need two lines. A send whose `afterId` is in the window matches only lines after
 * it; otherwise it falls back to the clock (a line stamped up to 10s before the send still counts).
 * This also covers a send that sat queued for minutes: its line is there, so it retires.
 */
export function matchDeliveredSends<T extends PendingSendLike>(
  messages: TerminalTranscriptMessage[],
  pending: T[],
): { queued: T[]; delivered: string[] } {
  const texts = ownerTextByMessage(messages);
  const used = new Set<number>();
  const delivered: string[] = [];
  const queued: T[] = [];
  for (const p of pending) {
    const want = normalizeOwnerText(p.text);
    const after = p.afterId ? messages.findIndex((m) => m.id === p.afterId) : -1;
    const hit = messages.findIndex((m, i) => {
      if (used.has(i) || texts[i] === null || texts[i] !== want) return false;
      if (p.afterId && after >= 0) return i > after;
      return (m.at_ms ?? Number.POSITIVE_INFINITY) >= p.atMs - 10_000;
    });
    if (hit >= 0) {
      used.add(hit);
      delivered.push(p.id);
    } else {
      queued.push(p);
    }
  }
  return { queued, delivered };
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

export interface AssistantSection {
  /** null = the Default Space. */
  spaceId: string | null;
  name: string;
  dispatcher: TerminalBot | null;
  members: TerminalBot[];
  /** Bots in this Space that need the owner (open ask or a waiting run). */
  waiting: number;
  /** Newest activity across the Space's Bots. */
  lastAt: number;
}

/**
 * The 助理 list over every Space: one section per Space that has Bots. Spaces with someone waiting on
 * the owner come first, then the most recently active; inside a section the dispatcher leads (as in
 * `buildAssistantRows`). Archived Bots are left out.
 */
export function buildAssistantSections(
  bots: TerminalBot[],
  spaces: Array<{ id: string; name: string }>,
  /** This Space gets a section even when it has no Bots (its row starts a dispatcher). undefined = none. */
  alwaysSpaceId?: string | null,
): AssistantSection[] {
  const live = bots.filter((b) => !b.archived_at);
  const known = new Map<string | null, string>([[null, "Default"]]);
  for (const s of spaces) known.set(s.id, s.name);
  const ids = new Set<string | null>(live.map((b) => b.space_id ?? null));
  if (alwaysSpaceId !== undefined) ids.add(alwaysSpaceId);
  const sections: AssistantSection[] = [];
  for (const spaceId of ids) {
    const rows = buildAssistantRows(live, spaceId);
    const all = [...(rows.dispatcher ? [rows.dispatcher] : []), ...rows.members];
    sections.push({
      spaceId,
      // A Bot in a Space the list no longer knows still shows, under a neutral name.
      name: known.get(spaceId) ?? "未命名 Space",
      ...rows,
      waiting: all.filter((b) => (b.open_asks ?? 0) > 0 || b.run_status === "waiting").length,
      lastAt: all.reduce((max, b) => Math.max(max, activityAt(b)), 0),
    });
  }
  return sections.sort(
    (a, b) =>
      Number(b.waiting > 0) - Number(a.waiting > 0) ||
      b.lastAt - a.lastAt ||
      a.name.localeCompare(b.name, "zh"),
  );
}

export function activityAt(bot: Pick<TerminalBot, "last_at" | "updated_at" | "created_at">): number {
  return bot.last_at ?? bot.updated_at ?? bot.created_at ?? 0;
}

/** One quiet line for the list: markdown stripped, whitespace collapsed. */
export function plainPreview(text: string): string {
  const first = stripOaiMemCitations(text)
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

/**
 * The second line of a list row. The owner's last word is prefixed 「你：」; a machine line
 * (「[Offdesk] #1 被退回…」) is shown without its tag and without 「你：」.
 */
export function listPreview(bot: TerminalBot, isDispatcher: boolean): string {
  let text = bot.last_text ? plainPreview(bot.last_text) : "";
  if (!text) return isDispatcher ? DISPATCHER_EMPTY_PREVIEW : "还没有消息";
  if (bot.last_role !== "user") return text;
  const owner = stripOwnerPrefix(text);
  if (owner !== null) return `你：${owner}`;
  const system = systemLineText(text);
  if (system !== null) {
    text = systemLead(system);
    return text;
  }
  return `你：${text}`;
}

/**
 * A row's last activity as the open thread already knows it: the thread's newest agent text, when it is
 * newer than what the hub's (timer-driven) preview says. Null when the hub is up to date.
 */
export function liveRowActivity(
  bot: Pick<TerminalBot, "last_at">,
  messages: TerminalTranscriptMessage[],
): { id: string; text: string; atMs: number } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== "agent" || !msg.text.trim() || typeof msg.at_ms !== "number") continue;
    return msg.at_ms > (bot.last_at ?? 0) ? { id: msg.id, text: msg.text, atMs: msg.at_ms } : null;
  }
  return null;
}

export type RowMark = "waiting" | "working" | "unread" | "none";

/** The right-edge mark of a row; urgency order: waiting, working, unread. */
export function rowMark(statusKey: string | undefined, unread: boolean): RowMark {
  if (statusKey === "waiting") return "waiting";
  if (statusKey === "working" || statusKey === "starting" || statusKey === "waking") return "working";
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


// --- Chinese step verbs (the 助理 page's fold rows) -----------------------------------------------

/** 「读了 / 搜索 / 运行 / 改了 / 写了 / 查看网页 / 委派 / 思考」 for a step; the target text stays as it is. */
export function stepVerbZh(step: Pick<ActivityStep, "kind" | "title">, sem: SemanticToolDisplay): string {
  switch (sem.category) {
    case "read":
      return "读了";
    case "command":
      return "运行";
    case "edit": {
      const name = step.title.trim().split(":")[0]?.trim().toLowerCase() ?? "";
      return name.includes("write") ? "写了" : "改了";
    }
    case "search":
      return "搜索";
    case "web":
      return "查看网页";
    case "agent":
      return "委派";
    case "thought":
      return "思考";
    default:
      return sem.verb;
  }
}

// --- artifact references in a thread ---------------------------------------------------------------

export type ArtifactKind = "draft" | "database" | "file";

export interface ArtifactRef {
  kind: ArtifactKind;
  /** Dedup key: the same document, table or path is one artifact however often it is mentioned. */
  key: string;
  /** Draft or table: an id (8-character prefix or full) or a table name. File: the absolute path. */
  ref: string;
  title: string;
  /** File only: the machine named in `file://<host>/…`; null when the link has none. */
  host?: string | null;
  /** File only, when the CLI printed it: "2.1 MB". */
  sizeLabel?: string;
  /** A table written as `![[db:…]]` or a ```database fence: the message already shows it inline. */
  embedded?: boolean;
}

const ID_RE = "[0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?";
// `offdesk draft write`: saved draft 1a2b3c4d [group] "Title"
const DRAFT_SAVED_RE = new RegExp(`\\bsaved draft\\s+(${ID_RE})\\s+(?:\\[[^\\]\\n]*\\]\\s+)?"([^"\\n]+)"`, "gi");
// `offdesk artifact push`: artifact 1a2b3c4d "Title" (saved|presented)
const ARTIFACT_PUSH_RE = new RegExp(`\\bartifact\\s+(${ID_RE})\\s+"([^"\\n]+)"\\s+\\((?:saved|presented)\\)`, "gi");
// `offdesk db create`: database 1a2b3c4d [group] "Name" (3 columns)
const DB_CREATED_RE = new RegExp(`\\bdatabase\\s+(${ID_RE})\\s+\\[[^\\]\\n]*\\]\\s+"([^"\\n]+)"`, "gi");
const DB_EMBED_RE = /!\[\[db:([^\]|\n]+?)(?:\|[^\]\n]+?)?\]\]/g;
const DB_FENCE_RE = /```database[ \t]*\r?\n[ \t]*([^\r\n`]+?)[ \t]*\r?\n```/g;
// `offdesk fetch`: ⬇ report.pdf (1.2 MB)  /abs/path/report.pdf
const FETCH_LINE_RE = /⬇\s+(.+?)\s+\((\d+(?:\.\d+)?\s(?:B|KB|MB|GB|TB))\)\s+(\/[^\r\n]+)/g;
// A link ends at whitespace, a closing bracket or quote, or Chinese punctuation (「…见 file://x。」).
const FILE_URL_RE = /file:\/\/[^\s)\]>"'`\u001b\u0007。，、；：！？）】》」』]+/g;
const IS_ID = /^[0-9a-f]{8}(?:-[0-9a-f-]{4,})?$/i;

const baseNameOf = (path: string) => path.replace(/\/+$/, "").split("/").pop() || path;

function idKey(kind: "draft" | "database", ref: string): string {
  return IS_ID.test(ref) ? `${kind}:${ref.slice(0, 8).toLowerCase()}` : `${kind}:${ref.trim().toLowerCase()}`;
}

/**
 * The Offdesk drafts, tables and fetched files a piece of text points at: the CLI's own output lines
 * (`saved draft …`, `artifact … (saved)`, `database … [group] "…"`, `⬇ name (size)  /path`), table
 * embeds, and `file://host/path` links. Order of appearance, deduplicated.
 */
export function extractArtifactRefs(raw: string): ArtifactRef[] {
  if (!raw) return [];
  // The terminal's own escapes (OSC 8 hyperlinks, colours) are not part of the words.
  const withoutCitations = stripOaiMemCitations(raw);
  const text = withoutCitations.replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "").replace(/\u001b\[[0-9;]*m/g, "");
  const found: ArtifactRef[] = [];
  const add = (ref: ArtifactRef) => found.push(ref);

  for (const re of [DRAFT_SAVED_RE, ARTIFACT_PUSH_RE]) {
    for (const m of text.matchAll(re)) {
      add({ kind: "draft", key: idKey("draft", m[1]), ref: m[1], title: m[2].trim() });
    }
  }
  for (const m of text.matchAll(DB_CREATED_RE)) {
    add({ kind: "database", key: idKey("database", m[1]), ref: m[1], title: m[2].trim() });
  }
  for (const m of text.matchAll(DB_EMBED_RE)) {
    const name = m[1].trim();
    add({ kind: "database", key: idKey("database", name), ref: name, title: name, embedded: true });
  }
  for (const m of text.matchAll(DB_FENCE_RE)) {
    const ref = m[1].trim();
    add({ kind: "database", key: idKey("database", ref), ref, title: ref, embedded: true });
  }
  for (const m of text.matchAll(FETCH_LINE_RE)) {
    const path = m[3].trim();
    add({
      kind: "file",
      key: `file:${path}`,
      ref: path,
      host: null,
      title: m[1].trim() || baseNameOf(path),
      sizeLabel: m[2].replace(/\s+/, " "),
    });
  }
  for (const line of raw.split(/\r?\n/)) {
    // A fetched folder (📁) has nothing to preview.
    if (line.includes("📁")) continue;
    for (const m of line.matchAll(FILE_URL_RE)) {
      const parsed = parseRemoteFileHref(m[0].replace(/[.,;:!?]+$/, ""));
      if (!parsed || parsed.path.endsWith("/")) continue;
      add({
        kind: "file",
        key: `file:${parsed.path}`,
        ref: parsed.path,
        host: parsed.host,
        title: baseNameOf(parsed.path),
      });
    }
  }
  return mergeArtifactRefs([], found);
}

const CLI_LINE_RES = [
  new RegExp(`^\\s*saved draft\\s+${ID_RE}\\s+(?:\\[[^\\]\\n]*\\]\\s+)?"[^"\\n]+"\\s*$`, "i"),
  new RegExp(`^\\s*artifact\\s+${ID_RE}\\s+"[^"\\n]+"\\s+\\((?:saved|presented)\\)\\s*$`, "i"),
  new RegExp(`^\\s*database\\s+${ID_RE}\\s+\\[[^\\]\\n]*\\]\\s+"[^"\\n]+".*$`, "i"),
  /^\s*⬇\s+.+?\s+\(\d+(?:\.\d+)?\s(?:B|KB|MB|GB|TB)\)\s+\/.+$/,
];

/**
 * The text without the raw CLI output lines that became cards (`saved draft …`, `database … [group] "…"`,
 * `⬇ name (size)  /path`): the card replaces the line, the surrounding words stay.
 */
export function stripArtifactLines(raw: string): string {
  const clean = stripOaiMemCitations(raw)
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "")
    .replace(/\u001b\[[0-9;]*m/g, "");
  const kept = clean.split(/\r?\n/).filter((line) => !CLI_LINE_RES.some((re) => re.test(line)));
  return kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Same artifact once; the first mention wins but fills in what it lacks (host, size, a real title). */
export function mergeArtifactRefs(a: ArtifactRef[], b: ArtifactRef[]): ArtifactRef[] {
  const out: ArtifactRef[] = [];
  const index = new Map<string, number>();
  for (const ref of [...a, ...b]) {
    const at = index.get(ref.key);
    if (at === undefined) {
      index.set(ref.key, out.length);
      out.push({ ...ref });
      continue;
    }
    const cur = out[at];
    if (!cur.sizeLabel && ref.sizeLabel) cur.sizeLabel = ref.sizeLabel;
    if (cur.host == null && ref.host != null) cur.host = ref.host;
    if (cur.title === cur.ref && ref.title !== ref.ref) cur.title = ref.title;
    if (cur.embedded && !ref.embedded) cur.embedded = false;
  }
  return out;
}

/** The sub-line of a card: 「文档」「表格」「文件 · 2.1 MB」. */
export function artifactSubline(ref: ArtifactRef): string {
  if (ref.kind === "draft") return "文档";
  if (ref.kind === "database") return "表格";
  return ref.sizeLabel ? `文件 · ${ref.sizeLabel}` : "文件";
}

/** The rail's 资料库: every artifact the thread mentions, newest mention first, deduplicated. */
export function threadArtifacts(messages: TerminalTranscriptMessage[]): ArtifactRef[] {
  let all: ArtifactRef[] = [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role === "user") continue;
    all = mergeArtifactRefs(all, extractArtifactRefs(msg.text));
  }
  return all;
}

// --- detail rail ---------------------------------------------------------------------------------------

const OPEN_ITEM_STATES: ReadonlySet<string> = new Set(["planned", "working", "waiting", "needs_you", "review"]);

/** 「进行中 / 等你 / 待审核」 (and 「未开始」 for a planned one). */
export function itemStateWord(status: WorkItem["status"]): string {
  switch (status) {
    case "working":
      return "进行中";
    case "waiting":
    case "needs_you":
      return "等你";
    case "review":
      return "待审核";
    case "planned":
      return "未开始";
    case "done":
      return "已完成";
    default:
      return "已取消";
  }
}

/** A Bot's open items, newest change first (the rail shows the first few). */
export function openItemsOf(items: WorkItem[], botId: string): WorkItem[] {
  return items
    .filter((i) => i.bot_id === botId && OPEN_ITEM_STATES.has(i.status))
    .sort((a, b) => b.updated_at - a.updated_at);
}

// --- composer & header actions --------------------------------------------------------------------------

/** Why the composer cannot send to this Bot (or start a dispatcher); null when sending is allowed. */
export function composerBlock(
  bot: Pick<TerminalBot, "machine_online" | "reachable" | "sleep_state"> | null,
  hasMachine: boolean,
): string | null {
  if (!bot) return hasMachine ? null : "没有在线的电脑，暂时没法启动调度。";
  if (bot.machine_online === false) return "这台电脑断线了，消息暂时发不出去。";
  if (bot.sleep_state === "hibernated" || bot.sleep_state === "hibernating" || bot.sleep_state === "waking") {
    return null;
  }
  if (bot.sleep_state === "wake_failed") return "自动唤醒失败，点击重试唤醒或查看终端。";
  if (bot.reachable === false) return "它的终端已经离线，消息发不出去。";
  return null;
}

/** Composer placeholder text; lets the owner know sending to a hibernated Bot wakes it automatically. */
export function composerPlaceholder(name: string, sleepState?: BotSleepState | null): string {
  if (sleepState === "hibernated" || sleepState === "hibernating") {
    return `给 ${name} 发消息（将自动唤醒）…`;
  }
  return `跟 ${name} 说…`;
}

export type TranscriptFetchMode = "none" | "once" | "poll";

/**
 * How `useBotTranscript` should load messages for this Bot:
 * - `none`: no Bot, offline machine, or dead (non-hibernated) terminal.
 * - `once`: hibernated / wake_failed — one-shot offline transcript fetch (no 1.5s poll loop).
 * - `poll`: active reachable Bot or waking Bot — live 1.5s polling.
 */
export function transcriptFetchMode(
  bot: Pick<TerminalBot, "machine_online" | "reachable" | "sleep_state"> | null,
): TranscriptFetchMode {
  if (!bot || bot.machine_online === false) return "none";
  if (bot.sleep_state === "hibernated" || bot.sleep_state === "hibernating" || bot.sleep_state === "wake_failed") {
    return "once";
  }
  if (bot.sleep_state === "waking") return "poll";
  return bot.reachable !== false ? "poll" : "none";
}

export interface DispatcherMenuState {
  /** True when clicking 「找调度」 would be a no-op (already on it and its composer is blocked). */
  disabled: boolean;
  /** Short status suffix shown when the dispatcher has a notable state: 休眠 / 唤醒中 / 唤醒失败 / 离线 / 断线 / 无电脑. */
  meta: string | null;
  /** Tooltip explaining why sending is blocked, if any. */
  reason: string | null;
}

/**
 * State of 「找调度」 in the desktop `+` menu:
 * - Hibernated or waking dispatchers stay enabled (sending wakes them automatically).
 * - On another Bot (or another Space's dispatcher), stay enabled so the owner can jump to the active
 *   Space's dispatcher thread (still showing a muted status tag when offline).
 * - Already on the active Space's dispatcher while its composer is blocked, disable it with the
 *   reason so the menu never offers a no-op item.
 */
export function dispatcherMenuState(
  dispatcher: Pick<TerminalBot, "machine_online" | "reachable" | "sleep_state"> | null,
  opts: { onActiveDispatcher: boolean; hasMachine: boolean },
): DispatcherMenuState {
  const reason = composerBlock(dispatcher, opts.hasMachine);
  if (!reason) {
    const meta =
      dispatcher?.sleep_state === "waking"
        ? "唤醒中"
        : dispatcher?.sleep_state === "hibernated" || dispatcher?.sleep_state === "hibernating"
          ? "休眠"
          : null;
    return { disabled: false, meta, reason: null };
  }
  const meta = !dispatcher
    ? "无电脑"
    : dispatcher.machine_online === false
      ? "断线"
      : dispatcher.sleep_state === "wake_failed"
        ? "唤醒失败"
        : "离线";
  return {
    disabled: opts.onActiveDispatcher,
    meta,
    reason,
  };
}
