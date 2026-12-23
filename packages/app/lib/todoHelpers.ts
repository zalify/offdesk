// Pure helpers for Offdesk Todo v1: local YYYY-MM-DD helpers, inline quick-add
// parser (@today/@tmr/@+Nd/@YYYY-MM-DD, !1/!2/!3, #tag/subtag), view filters,
// sorting, local count calculation, and terminal prompt formatting.

import type { TodoCounts, TodoInfo, TodoPriority } from "@offdesk/shared";
import { isHexColorToken, localDateKey, matchesTag, normalizeTag } from "./draftTags";
import { isTaskEnded } from "./taskStatus";

export type TodoSmartView = "inbox" | "today" | "upcoming" | "open" | "done";

export function localTodayKey(now: number = Date.now()): string {
  return localDateKey(now);
}

export function offsetLocalDateKey(daysOffset: number, now: number = Date.now()): string {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + daysOffset);
  return localDateKey(d.getTime());
}

/** Strict calendar validation for `YYYY-MM-DD`. */
export function isValidDateKey(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  if (mo < 1 || mo > 12 || da < 1 || da > 31) return false;
  const check = new Date(y, mo - 1, da);
  return check.getFullYear() === y && check.getMonth() === mo - 1 && check.getDate() === da;
}

function parseLocalDate(dateKey: string): Date | null {
  if (!isValidDateKey(dateKey)) return null;
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

function diffDays(a: string, b: string): number {
  const da = parseLocalDate(a);
  const db = parseLocalDate(b);
  if (!da || !db) return 0;
  return Math.round((da.getTime() - db.getTime()) / 86_400_000);
}

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export interface DueBadge {
  text: string;
  tone: "overdue" | "today" | "upcoming";
}

export function formatDueLabel(dueDate: string | null, today: string): DueBadge | null {
  if (!dueDate) return null;
  if (dueDate === today) return { text: "Today", tone: "today" };
  const delta = diffDays(dueDate, today);
  if (delta < 0) {
    const days = Math.abs(delta);
    return { text: days === 1 ? "Overdue 1d" : `Overdue ${days}d`, tone: "overdue" };
  }
  if (delta === 1) return { text: "Tomorrow", tone: "upcoming" };
  const d = parseLocalDate(dueDate);
  if (!d) return { text: dueDate, tone: "upcoming" };
  const todayYear = Number(today.slice(0, 4));
  const label =
    d.getFullYear() === todayYear
      ? `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`
      : `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
  return { text: label, tone: "upcoming" };
}

/** Maps internal priority (3=high/P1, 2=med/P2, 1=low/P3, 0=none) to user-facing badge. */
export function priorityLabel(priority: TodoPriority): string | null {
  switch (priority) {
    case 3:
      return "P1";
    case 2:
      return "P2";
    case 1:
      return "P3";
    default:
      return null;
  }
}

export interface ParsedQuickTodo {
  title: string;
  due_date: string | null;
  priority: TodoPriority | null;
  tags: string[];
}

/**
 * Parses quick-add inline tokens from a single-line Todo input:
 * - Date: `@today`, `@tod`, `@tmr`, `@tomorrow`, `@+Nd`, `@+Nw`, `@YYYY-MM-DD`
 * - Priority: `!1`/`!p1` (P1=3), `!2`/`!p2` (P2=2), `!3`/`!p3` (P3=1), `!0` (0)
 * - Tags: `#tag/subtag` (extracted into `tags` cleanly while skipping hex colors)
 */
export function parseQuickTodoInput(raw: string, now: number = Date.now()): ParsedQuickTodo {
  const parts = raw.trim().split(/\s+/).filter(Boolean);
  const kept: string[] = [];
  let dueDate: string | null = null;
  let priority: TodoPriority | null = null;
  const tags: string[] = [];
  const seenTags = new Set<string>();

  for (const token of parts) {
    const lower = token.toLowerCase();

    // Date tokens (@today, @tmr, @tomorrow, @+Nd, @+Nw, @YYYY-MM-DD)
    if (lower === "@today" || lower === "@tod") {
      dueDate = localTodayKey(now);
      continue;
    }
    if (lower === "@tmr" || lower === "@tomorrow") {
      dueDate = offsetLocalDateKey(1, now);
      continue;
    }
    const relDays = /^@\+(\d+)d$/i.exec(token);
    if (relDays) {
      dueDate = offsetLocalDateKey(Number(relDays[1]), now);
      continue;
    }
    const relWeeks = /^@\+(\d+)w$/i.exec(token);
    if (relWeeks) {
      dueDate = offsetLocalDateKey(Number(relWeeks[1]) * 7, now);
      continue;
    }
    if (token.startsWith("@") && isValidDateKey(token.slice(1))) {
      dueDate = token.slice(1);
      continue;
    }

    // Priority tokens (!1/!p1 -> 3, !2/!p2 -> 2, !3/!p3 -> 1, !0 -> 0)
    if (lower === "!1" || lower === "!p1") {
      priority = 3;
      continue;
    }
    if (lower === "!2" || lower === "!p2") {
      priority = 2;
      continue;
    }
    if (lower === "!3" || lower === "!p3") {
      priority = 1;
      continue;
    }
    if (lower === "!0" || lower === "!p0") {
      priority = 0;
      continue;
    }

    // Tag tokens (#tag/subtag)
    if (token.startsWith("#") && token.length > 1) {
      const cleaned = token.slice(1).replace(/\/+$/, "");
      if (cleaned && !isHexColorToken(cleaned)) {
        const parsed = normalizeTag(cleaned);
        if (parsed.ok) {
          const key = parsed.tag.toLowerCase();
          if (!seenTags.has(key)) {
            seenTags.add(key);
            tags.push(parsed.tag);
          }
          continue;
        }
      }
    }

    kept.push(token);
  }

  const title = kept.join(" ").trim() || raw.trim();
  return { title, due_date: dueDate, priority, tags };
}

/**
 * The title as a row shows it: inline `#tag` tokens that the todo also carries
 * as tags are dropped (the chips already show them). Display only.
 */
export function displayTodoTitle(todo: Pick<TodoInfo, "title" | "tags">): string {
  const tags = new Set(todo.tags.map((tag) => tag.toLowerCase()));
  const parts = todo.title.split(/\s+/).filter(Boolean);
  const kept = parts.filter((token) => {
    if (!token.startsWith("#")) return true;
    const cleaned = token.slice(1).replace(/\/+$/, "");
    if (!cleaned || isHexColorToken(cleaned)) return true;
    const parsed = normalizeTag(cleaned);
    return !parsed.ok || !tags.has(parsed.tag.toLowerCase());
  });
  if (kept.length === parts.length || kept.length === 0) return todo.title;
  return kept.join(" ");
}

export function sortTodos(
  todos: TodoInfo[],
  view: TodoSmartView,
  today: string,
): TodoInfo[] {
  const copy = [...todos];
  if (view === "done") {
    return copy.sort((a, b) => {
      const cd = (b.completed_at ?? 0) - (a.completed_at ?? 0);
      if (cd !== 0) return cd;
      return b.updated_at - a.updated_at;
    });
  }
  if (view === "upcoming") {
    return copy.sort((a, b) => {
      const da = a.due_date ?? "9999-99-99";
      const db = b.due_date ?? "9999-99-99";
      if (da !== db) return da < db ? -1 : 1;
      if (b.priority !== a.priority) return b.priority - a.priority;
      return b.created_at - a.created_at;
    });
  }
  return copy.sort((a, b) => {
    const statusDiff = (isTaskEnded(a.status) ? 1 : 0) - (isTaskEnded(b.status) ? 1 : 0);
    if (statusDiff !== 0) return statusDiff;
    const aOpen = !isTaskEnded(a.status) && !a.archived_at;
    const bOpen = !isTaskEnded(b.status) && !b.archived_at;
    const aOverdue = aOpen && a.due_date !== null && a.due_date < today ? 0 : 1;
    const bOverdue = bOpen && b.due_date !== null && b.due_date < today ? 0 : 1;
    if (aOverdue !== bOverdue) return aOverdue - bOverdue;
    const da = a.due_date ?? "9999-99-99";
    const db = b.due_date ?? "9999-99-99";
    if (da !== db) return da < db ? -1 : 1;
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.created_at - a.created_at;
  });
}

export function matchesTodoView(todo: TodoInfo, view: TodoSmartView, today: string): boolean {
  const isOpen = !isTaskEnded(todo.status) && !todo.archived_at;
  switch (view) {
    case "inbox":
      return isOpen && todo.due_date === null;
    case "today":
      return isOpen && todo.due_date !== null && todo.due_date <= today;
    case "upcoming":
      return isOpen && todo.due_date !== null && todo.due_date > today;
    case "open":
      return isOpen;
    case "done":
      return todo.status === "done";
  }
}

export function filterTodos(
  todos: TodoInfo[],
  opts: {
    view: TodoSmartView;
    today: string;
    tag: string | null;
    query?: string;
  },
): TodoInfo[] {
  const tokens = (opts.query ?? "")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);

  const filtered = todos.filter((t) => {
    if (!matchesTodoView(t, opts.view, opts.today)) return false;
    if (opts.tag !== null && !matchesTag(t, opts.tag)) return false;
    if (tokens.length > 0) {
      const hay = `${t.title}\n${t.notes}\n${t.project_group}\n${t.tags.join(" ")}`.toLowerCase();
      for (const tok of tokens) {
        if (tok.startsWith("#") && tok.length > 1) {
          if (!matchesTag(t, tok.slice(1))) return false;
        } else if (!hay.includes(tok.toLowerCase())) {
          return false;
        }
      }
    }
    return true;
  });

  return sortTodos(filtered, opts.view, opts.today);
}

export function computeLocalTodoCounts(todos: TodoInfo[], today: string): TodoCounts {
  let inbox = 0;
  let todayCount = 0;
  let overdue = 0;
  let upcoming = 0;
  let open = 0;
  let doneToday = 0;

  for (const t of todos) {
    if (!isTaskEnded(t.status) && !t.archived_at) {
      open += 1;
      if (t.due_date === null) {
        inbox += 1;
      } else if (t.due_date <= today) {
        todayCount += 1;
        if (t.due_date < today) overdue += 1;
      } else {
        upcoming += 1;
      }
    } else if (t.completed_at !== null && localDateKey(t.completed_at) === today) {
      doneToday += 1;
    }
  }

  return {
    inbox,
    today: todayCount,
    overdue,
    upcoming,
    open,
    done_today: doneToday,
  };
}

export function formatTodoForTerminal(todo: TodoInfo): string {
  const lines = [todo.title.trim()];
  if (todo.notes.trim()) lines.push("", todo.notes.trim());
  const meta: string[] = [];
  const p = priorityLabel(todo.priority);
  if (p) meta.push(p);
  if (todo.due_date) meta.push(`due:${todo.due_date}`);
  if (todo.tags.length > 0) meta.push(...todo.tags.map((t) => `#${t}`));
  if (meta.length > 0) lines.push("", meta.join(" "));
  return lines.join("\n");
}
