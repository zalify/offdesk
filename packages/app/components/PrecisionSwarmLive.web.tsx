import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  MessageSquareText,
  Users,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import type {
  BackgroundWorkItem,
  SwarmBoardPost,
  SwarmMemberInfo,
  SwarmMemberState,
  SwarmOverview,
  SwarmPlanThread,
  TerminalPlanStep,
} from "@/lib/terminalTranscriptApi";
import {
  Badge,
  Button,
  ComposerTrayStrip,
  MenuPopoverPopup,
  Popover,
  PopoverTrigger,
  SegmentedControl,
  SegmentedControlItem,
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
  StatusDot,
  type StatusDotTone,
  UnstyledAction,
} from "@/components/odk-ui";
import {
  formatBoardPostTime,
  formatRelativeActivityTime,
} from "./PrecisionChatHelpers.web";
import { useIsMobileViewport } from "./PrecisionComposerControls.web";

const MEMBER_STATE_META: Record<
  SwarmMemberState,
  { tone: StatusDotTone; zh: string; en: string }
> = {
  working: { tone: "run", zh: "工作中", en: "Working" },
  idle: { tone: "ok", zh: "等待中", en: "Waiting" },
  stopped: { tone: "offline", zh: "已结束", en: "Ended" },
};

const BG_STATUS_META: Record<
  string,
  { tone: StatusDotTone; zh: string; en: string }
> = {
  running: { tone: "run", zh: "运行中", en: "Running" },
  idle: { tone: "ok", zh: "等待中", en: "Idle" },
  completed: { tone: "offline", zh: "已完成", en: "Completed" },
  failed: { tone: "err", zh: "失败", en: "Failed" },
};

const BG_KIND_META: Record<
  string,
  { zh: string; en: string; singularEn: string; pluralEn: string }
> = {
  subagent: {
    zh: "子代理",
    en: "Subagent",
    singularEn: "subagent",
    pluralEn: "subagents",
  },
  task: {
    zh: "后台任务",
    en: "Task",
    singularEn: "background task",
    pluralEn: "background tasks",
  },
  cron: {
    zh: "定时任务",
    en: "Cron",
    singularEn: "cron",
    pluralEn: "crons",
  },
  timer: {
    zh: "计时器",
    en: "Timer",
    singularEn: "timer",
    pluralEn: "timers",
  },
  thread: {
    zh: "子线程",
    en: "Thread",
    singularEn: "thread",
    pluralEn: "threads",
  },
};

function bgKindMeta(kind: string): {
  zh: string;
  en: string;
  singularEn: string;
  pluralEn: string;
} {
  const key = kind.trim().toLowerCase();
  return (
    BG_KIND_META[key] ?? {
      zh: kind || "任务",
      en: kind || "Task",
      singularEn: (kind || "task").toLowerCase(),
      pluralEn: `${(kind || "task").toLowerCase()}s`,
    }
  );
}

function bgStatusMeta(status: string): {
  tone: StatusDotTone;
  zh: string;
  en: string;
} {
  const key = status.trim().toLowerCase();
  return BG_STATUS_META[key] ?? BG_STATUS_META.idle;
}

export interface SwarmCounts {
  working: number;
  waiting: number;
  ended: number;
  total: number;
}

export function countSwarmMembers(
  members: readonly SwarmMemberInfo[] | null | undefined,
): SwarmCounts {
  let working = 0;
  let waiting = 0;
  let ended = 0;
  if (members) {
    for (const member of members) {
      if (member.state === "working") working += 1;
      else if (member.state === "idle") waiting += 1;
      else ended += 1;
    }
  }
  return { working, waiting, ended, total: working + waiting + ended };
}

/** True when a chat thread has active or recent Swarm members or board posts worth surfacing. */
export function hasSwarmTickerContent(
  members: readonly SwarmMemberInfo[] | null | undefined,
  overview: SwarmOverview | null | undefined,
): boolean {
  const counts = countSwarmMembers(members);
  const postsCount = overview?.recent_posts?.length ?? 0;
  if (counts.working > 0 || counts.waiting > 0 || postsCount > 0) {
    return true;
  }
  return (
    counts.total > 0 &&
    Boolean(
      overview?.title?.trim() ||
        overview?.goal?.trim() ||
        (overview?.threads?.length ?? 0) > 0,
    )
  );
}

/** True when a chat thread has active or recent unified `BackgroundWork` items worth surfacing. */
export function hasBackgroundWorkContent(
  items: readonly BackgroundWorkItem[] | null | undefined,
): boolean {
  return Boolean(items && items.length > 0);
}

/** Order BackgroundWork items with `running` first, then `idle`, then `failed`, then `completed`. */
export function orderBackgroundWorkItems(
  items: readonly BackgroundWorkItem[] | null | undefined,
): BackgroundWorkItem[] {
  if (!items || items.length === 0) return [];
  const rank = (status: string) => {
    const s = status.trim().toLowerCase();
    if (s === "running") return 0;
    if (s === "idle") return 1;
    if (s === "failed") return 2;
    return 3;
  };
  return [...items].sort((a, b) => {
    const diff = rank(a.status) - rank(b.status);
    if (diff !== 0) return diff;
    const aStart = a.started_at_ms ?? Number.MAX_SAFE_INTEGER;
    const bStart = b.started_at_ms ?? Number.MAX_SAFE_INTEGER;
    if (aStart !== bStart) return aStart - bStart;
    return a.label.localeCompare(b.label);
  });
}

/** Summarize BackgroundWork items by kind (e.g. `2 subagents · 1 background task`). */
export function summarizeBackgroundWorkKinds(
  items: readonly BackgroundWorkItem[] | null | undefined,
  isZh: boolean,
): string {
  if (!items || items.length === 0) return "";
  const active = items.filter(
    (item) => item.status === "running" || item.status === "idle",
  );
  const source = active.length > 0 ? active : items;
  const counts = new Map<string, number>();
  for (const item of source) {
    const key = item.kind.trim().toLowerCase() || "task";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const order = ["subagent", "thread", "task", "cron", "timer"];
  const orderedKeys = [
    ...order.filter((k) => counts.has(k)),
    ...[...counts.keys()].filter((k) => !order.includes(k)),
  ];
  return orderedKeys
    .map((key) => {
      const n = counts.get(key) ?? 0;
      const meta = bgKindMeta(key);
      if (isZh) return `${n} 个${meta.zh}`;
      return n === 1
        ? `1 ${meta.singularEn}`
        : `${n} ${meta.pluralEn}`;
    })
    .join(" · ");
}

/** Summarize BackgroundWork status counts (e.g. `2 running · 1 idle`). */
export function summarizeBackgroundWorkStatuses(
  items: readonly BackgroundWorkItem[] | null | undefined,
  isZh: boolean,
): string {
  if (!items || items.length === 0) return "";
  let running = 0;
  let idle = 0;
  let completed = 0;
  let failed = 0;
  for (const item of items) {
    const s = item.status.trim().toLowerCase();
    if (s === "running") running += 1;
    else if (s === "idle") idle += 1;
    else if (s === "failed") failed += 1;
    else completed += 1;
  }
  const parts: string[] = [];
  if (running > 0) {
    parts.push(isZh ? `${running} 运行中` : `${running} running`);
  }
  if (idle > 0) {
    parts.push(isZh ? `${idle} 等待中` : `${idle} idle`);
  }
  if (failed > 0) {
    parts.push(isZh ? `${failed} 失败` : `${failed} failed`);
  }
  if (parts.length === 0 && completed > 0) {
    parts.push(isZh ? `${completed} 已完成` : `${completed} done`);
  }
  return parts.join(" · ");
}

/** Compact summary label for Swarm member counts (e.g. `3 working · 1 waiting`). */
export function summarizeSwarmCounts(
  members: readonly SwarmMemberInfo[] | null | undefined,
  isZh: boolean,
): string {
  const { working, waiting, ended } = countSwarmMembers(members);
  const parts: string[] = [];
  if (working > 0) {
    parts.push(isZh ? `${working} 工作中` : `${working} working`);
  }
  if (waiting > 0) {
    parts.push(isZh ? `${waiting} 等待中` : `${waiting} waiting`);
  }
  if (parts.length === 0 && ended > 0) {
    parts.push(isZh ? `${ended} 已结束` : `${ended} ended`);
  }
  return parts.join(" · ");
}

/** Compact live duration for an active worker/task (e.g. `42s`, `2m 15s`, `1h 05m`). */
export function formatSwarmElapsed(
  atMs: number | null | undefined,
  nowMs: number,
): string | null {
  if (typeof atMs !== "number" || !Number.isFinite(atMs) || atMs <= 0) {
    return null;
  }
  const totalSec = Math.max(0, Math.floor((nowMs - atMs) / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.floor(totalSec / 60);
  const remSec = totalSec % 60;
  if (totalMin < 60) {
    return remSec > 0 ? `${totalMin}m ${remSec}s` : `${totalMin}m`;
  }
  const hrs = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  return remMin > 0 ? `${hrs}h ${String(remMin).padStart(2, "0")}m` : `${hrs}h`;
}

export function sortBoardPostsChronological(
  posts: readonly SwarmBoardPost[] | null | undefined,
): SwarmBoardPost[] {
  if (!posts || posts.length === 0) return [];
  return [...posts].sort((a, b) => a.seq - b.seq);
}

export function latestSwarmBoardPost(
  overview: SwarmOverview | null | undefined,
): SwarmBoardPost | null {
  const posts = overview?.recent_posts;
  if (!posts || posts.length === 0) return null;
  let latest = posts[0];
  for (let i = 1; i < posts.length; i += 1) {
    if (posts[i].seq >= latest.seq) {
      latest = posts[i];
    }
  }
  return latest;
}

export type SwarmPostToken =
  | { kind: "text"; value: string }
  | { kind: "mention"; handle: string; raw: string }
  | { kind: "done-tag"; value: string }
  | { kind: "seq-ref"; seq: number; raw: string };

const BOARD_TOKEN_RE =
  /(\[done\])|(@[a-zA-Z0-9][a-zA-Z0-9_-]*)|(#\d+\b)/g;

/** Parse `@mentions`, `[done]` markers, and `#seq` references out of a board post body. */
export function parseSwarmPostSegments(text: string): SwarmPostToken[] {
  if (!text) return [];
  const tokens: SwarmPostToken[] = [];
  let cursor = 0;
  BOARD_TOKEN_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = BOARD_TOKEN_RE.exec(text)) !== null) {
    const start = match.index;
    const raw = match[0];

    // Avoid matching `@handle` inside emails (e.g. `user@example.com`).
    if (match[2] && start > 0 && /[a-zA-Z0-9._-]/.test(text[start - 1])) {
      continue;
    }
    // Avoid matching `#123` mid-word.
    if (match[3] && start > 0 && /[a-zA-Z0-9_-]/.test(text[start - 1])) {
      continue;
    }

    if (start > cursor) {
      tokens.push({ kind: "text", value: text.slice(cursor, start) });
    }
    if (match[1]) {
      tokens.push({ kind: "done-tag", value: raw });
    } else if (match[2]) {
      tokens.push({ kind: "mention", handle: raw.slice(1), raw });
    } else if (match[3]) {
      tokens.push({
        kind: "seq-ref",
        seq: Number.parseInt(raw.slice(1), 10),
        raw,
      });
    }
    cursor = start + raw.length;
  }

  if (cursor < text.length) {
    tokens.push({ kind: "text", value: text.slice(cursor) });
  }
  return tokens;
}

function postMentionsAgent(text: string, target: string): boolean {
  const targetLower = target.toLowerCase();
  for (const tok of parseSwarmPostSegments(text)) {
    if (tok.kind === "mention") {
      const h = tok.handle.toLowerCase();
      if (h === targetLower || h === "all") return true;
    }
  }
  return false;
}

export interface SwarmFilterAgentOption {
  name: string;
  count: number;
  state?: SwarmMemberState;
}

/** Collect unique board participants for filter pills, prioritizing coordinator & active members. */
export function collectSwarmBoardFilterAgents(
  members: readonly SwarmMemberInfo[] | null | undefined,
  posts: readonly SwarmBoardPost[] | null | undefined,
): SwarmFilterAgentOption[] {
  const safePosts = posts ?? [];
  const stateByName = new Map<string, SwarmMemberState>();
  const orderedNames: string[] = [];
  const seen = new Set<string>();

  const pushName = (raw: string | undefined) => {
    const clean = raw?.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    orderedNames.push(clean);
  };

  if (safePosts.some((p) => p.agent.toLowerCase() === "coordinator")) {
    pushName("coordinator");
  }
  if (members) {
    for (const m of members) {
      stateByName.set(m.name.toLowerCase(), m.state);
      pushName(m.name);
    }
  }
  for (const p of safePosts) {
    pushName(p.agent);
  }

  return orderedNames
    .map((name) => {
      const lower = name.toLowerCase();
      let count = 0;
      for (const p of safePosts) {
        if (
          p.agent.toLowerCase() === lower ||
          postMentionsAgent(p.text, name)
        ) {
          count += 1;
        }
      }
      return {
        name,
        count,
        state: stateByName.get(lower),
      };
    })
    .filter((item) => item.count > 0);
}

/** Filter board posts by member (authored by or mentioning that member) and sort. */
export function filterSwarmBoardPosts(
  posts: readonly SwarmBoardPost[] | null | undefined,
  selectedAgent: string | null,
  order: "chronological" | "newest" = "chronological",
): SwarmBoardPost[] {
  const sorted = sortBoardPostsChronological(posts);
  const filtered = selectedAgent
    ? sorted.filter((post) => {
        const lower = selectedAgent.toLowerCase();
        return (
          post.agent.toLowerCase() === lower ||
          postMentionsAgent(post.text, selectedAgent)
        );
      })
    : sorted;
  return order === "newest" ? [...filtered].reverse() : filtered;
}

export interface NormalizedSwarmThread {
  title: string;
  status: "completed" | "in_progress" | "pending";
  owner?: string | null;
}

function normalizeThreadStatus(
  raw: string | null | undefined,
): NormalizedSwarmThread["status"] {
  const s = (raw ?? "").trim().toLowerCase();
  if (
    s === "done" ||
    s === "completed" ||
    s === "complete" ||
    s === "finished" ||
    s === "closed"
  ) {
    return "completed";
  }
  if (
    s === "in_progress" ||
    s === "in-progress" ||
    s === "working" ||
    s === "active" ||
    s === "running"
  ) {
    return "in_progress";
  }
  return "pending";
}

/**
 * Resolve Swarm plan threads from `overview.threads`, falling back to non-synthetic
 * transcript plan steps when `plan.json` has no `threads` array.
 */
export function normalizeSwarmPlanThreads(
  overview: SwarmOverview | null | undefined,
  fallbackPlanSteps?: readonly TerminalPlanStep[] | null,
): {
  items: NormalizedSwarmThread[];
  completed: number;
  total: number;
  pct: number;
} {
  const items: NormalizedSwarmThread[] = [];
  if (overview?.threads && overview.threads.length > 0) {
    for (const t of overview.threads as readonly SwarmPlanThread[]) {
      const title = t.title?.trim();
      if (!title) continue;
      items.push({
        title,
        status: normalizeThreadStatus(t.status),
        owner: t.owner ?? null,
      });
    }
  } else if (fallbackPlanSteps && fallbackPlanSteps.length > 0) {
    for (const step of fallbackPlanSteps) {
      const title = step.title?.trim();
      if (!title || title.startsWith("Swarm:")) continue;
      items.push({
        title,
        status: step.status,
      });
    }
  }

  const total = items.length;
  const completed = items.filter((item) => item.status === "completed").length;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  return { items, completed, total, pct };
}

function orderMembersForDisplay(
  members: readonly SwarmMemberInfo[] | null | undefined,
): SwarmMemberInfo[] {
  if (!members || members.length === 0) return [];
  const rank = (state: SwarmMemberState) =>
    state === "working" ? 0 : state === "idle" ? 1 : 2;
  return [...members].sort(
    (a, b) => rank(a.state) - rank(b.state) || a.name.localeCompare(b.name),
  );
}

/**
 * Compact popover content for `PrecisionBackgroundWorkTrigger` (embedded in `PrecisionChatSeat`
 * while the agent is actively working). Exported for deterministic SSR unit tests.
 */
export function BackgroundWorkPopoverContent({
  items,
  isZh,
  nowMs = Date.now(),
  onOpenDrawer,
}: {
  items: readonly BackgroundWorkItem[];
  isZh: boolean;
  nowMs?: number;
  onOpenDrawer?: () => void;
}) {
  const ordered = useMemo(() => orderBackgroundWorkItems(items), [items]);
  const statusSummary = summarizeBackgroundWorkStatuses(ordered, isZh);

  return (
    <div data-testid="chat-bg-work-popover" className="flex flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-border-outline px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
        <span>{isZh ? "后台任务" : "Background work"}</span>
        {statusSummary ? (
          <span className="font-mono text-tiny tabular-nums">
            {statusSummary}
          </span>
        ) : null}
      </div>

      <ul
        data-testid="chat-bg-work-list"
        className="m-0 flex max-h-[min(55vh,320px)] list-none flex-col divide-y divide-border-outline/60 overflow-y-auto overscroll-contain p-0"
      >
        {ordered.map((item) => {
          const kindMeta = bgKindMeta(item.kind);
          const statusMeta = bgStatusMeta(item.status);
          const elapsed = formatSwarmElapsed(item.started_at_ms, nowMs);
          return (
            <li
              key={item.id}
              data-testid={`chat-bg-work-item-${item.id}`}
              className="flex min-w-0 flex-col gap-0.5 px-2.5 py-2 text-sub"
            >
              <div className="flex min-w-0 items-start gap-2">
                <StatusDot
                  tone={statusMeta.tone}
                  size="xs"
                  className="mt-1.5 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 flex-1 break-words font-medium leading-snug text-foreground [overflow-wrap:anywhere]">
                      {item.label}
                    </span>
                    <Badge variant="mono" size="sm" className="shrink-0">
                      {isZh ? kindMeta.zh : kindMeta.en}
                    </Badge>
                  </div>
                  {item.detail || (elapsed && elapsed !== "0s") ? (
                    <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                      {item.detail ? (
                        <span className="min-w-0 flex-1 truncate">
                          {item.detail}
                        </span>
                      ) : (
                        <span className="min-w-0 flex-1" />
                      )}
                      {elapsed && elapsed !== "0s" ? (
                        <span className="shrink-0 font-mono text-tiny tabular-nums">
                          {elapsed}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      {onOpenDrawer ? (
        <div className="border-t border-border-outline px-2 py-1.5">
          <Button
            variant="ghost"
            size="xs"
            data-testid="chat-bg-work-open-drawer"
            onClick={onOpenDrawer}
            className="w-full justify-center text-xs text-brand"
          >
            {isZh ? "在侧栏查看详情" : "Open details panel"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Compact seat trigger for active non-Swarm `BackgroundWork` items (subagents, tasks, crons,
 * timers, child threads) embedded directly inside `PrecisionChatSeat`'s `helpers` slot.
 */
export function PrecisionBackgroundWorkTrigger({
  items,
  isZh,
  onOpenDrawer,
  nowMs: nowMsProp,
}: {
  items?: readonly BackgroundWorkItem[] | null;
  isZh: boolean;
  onOpenDrawer?: () => void;
  nowMs?: number;
}) {
  const ordered = useMemo(() => orderBackgroundWorkItems(items), [items]);
  const hasRunning = ordered.some((item) => item.status === "running");
  const [tickNow, setTickNow] = useState(() => nowMsProp ?? Date.now());
  const effectiveNow = nowMsProp ?? tickNow;

  useEffect(() => {
    if (nowMsProp !== undefined || !hasRunning) return;
    setTickNow(Date.now());
    const id = window.setInterval(() => setTickNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [nowMsProp, hasRunning]);

  if (ordered.length === 0) return null;

  const active = ordered.filter(
    (item) => item.status === "running" || item.status === "idle",
  );
  const source = active.length > 0 ? active : ordered;
  const distinctKinds = new Set(
    source.map((item) => item.kind.trim().toLowerCase() || "task"),
  );
  const triggerLabel =
    distinctKinds.size === 1
      ? summarizeBackgroundWorkKinds(source, isZh)
      : isZh
        ? `${source.length} 个后台任务`
        : `${source.length} background tasks`;
  const dotTone: StatusDotTone = hasRunning
    ? "run"
    : ordered.some((item) => item.status === "failed")
      ? "err"
      : ordered.some((item) => item.status === "idle")
        ? "ok"
        : "offline";

  return (
    <Popover>
      <PopoverTrigger
        render={
          <UnstyledAction
            data-testid="chat-bg-work-trigger"
            className="-mx-1 flex h-full shrink-0 items-center gap-1 rounded-md px-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:text-foreground"
          />
        }
      >
        <StatusDot tone={dotTone} size="xs" />
        <span className="truncate">{triggerLabel}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
      </PopoverTrigger>
      <MenuPopoverPopup
        side="top"
        align="start"
        sideOffset={4}
        className="w-[380px] max-w-[calc(100vw-1rem)]"
      >
        <BackgroundWorkPopoverContent
          items={ordered}
          isZh={isZh}
          nowMs={effectiveNow}
          onOpenDrawer={onOpenDrawer}
        />
      </MenuPopoverPopup>
    </Popover>
  );
}

/**
 * Compact 1-line docked strip rendered inside `ComposerCard`'s top tray whenever a session
 * has Antigravity `/swarm` activity OR idle `BackgroundWork` items (outliving a turn).
 * Clicking opens the unified Swarm Board & Background Work Drawer.
 */
export function SwarmLiveTicker({
  members,
  overview,
  backgroundWork,
  isZh,
  withSeat = false,
  onOpenBoard,
  nowMs: nowMsProp,
  className,
}: {
  members?: readonly SwarmMemberInfo[] | null;
  overview?: SwarmOverview | null;
  backgroundWork?: readonly BackgroundWorkItem[] | null;
  isZh: boolean;
  /** True when a `ComposerSeat` sits directly underneath this strip in the same tray. */
  withSeat?: boolean;
  onOpenBoard: () => void;
  /** Optional clock override for deterministic unit tests. */
  nowMs?: number;
  className?: string;
}) {
  const orderedMembers = useMemo(
    () => orderMembersForDisplay(members),
    [members],
  );
  const orderedBg = useMemo(
    () => orderBackgroundWorkItems(backgroundWork),
    [backgroundWork],
  );
  const workingMembers = useMemo(
    () => orderedMembers.filter((m) => m.state === "working"),
    [orderedMembers],
  );
  const waitingMembers = useMemo(
    () => orderedMembers.filter((m) => m.state === "idle"),
    [orderedMembers],
  );
  const runningBg = useMemo(
    () => orderedBg.filter((item) => item.status === "running"),
    [orderedBg],
  );
  const idleBg = useMemo(
    () => orderedBg.filter((item) => item.status === "idle"),
    [orderedBg],
  );

  const shouldTick = workingMembers.length > 0 || runningBg.length > 0;
  const [tickNow, setTickNow] = useState(() => nowMsProp ?? Date.now());
  const effectiveNow = nowMsProp ?? tickNow;

  useEffect(() => {
    if (nowMsProp !== undefined || !shouldTick) return;
    setTickNow(Date.now());
    const id = window.setInterval(() => setTickNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [nowMsProp, shouldTick]);

  const hasSwarm = hasSwarmTickerContent(orderedMembers, overview);
  const hasBg = hasBackgroundWorkContent(orderedBg);

  if (!hasSwarm && !hasBg) {
    return null;
  }

  // Case 1: Idle unified BackgroundWork strip docked on top of the composer tray
  if (!hasSwarm && hasBg) {
    const primary = orderedBg[0];
    const kindSummary = summarizeBackgroundWorkKinds(orderedBg, isZh);
    const primaryElapsed = primary
      ? formatSwarmElapsed(primary.started_at_ms, effectiveNow)
      : null;
    const dotTone: StatusDotTone =
      runningBg.length > 0
        ? "run"
        : idleBg.length > 0
          ? "ok"
          : orderedBg.some((item) => item.status === "failed")
            ? "err"
            : "offline";

    return (
      <ComposerTrayStrip
        testId="background-work-ticker"
        withSeat={withSeat}
        onClick={onOpenBoard}
        aria-label={
          isZh ? "打开后台任务与协作详情" : "Open background work details"
        }
        className={className}
      >
        <StatusDot tone={dotTone} size="xs" className="shrink-0" />
        <span
          data-testid="background-work-ticker-summary"
          className="shrink-0 font-medium text-foreground"
        >
          {kindSummary}
        </span>
        {primary ? (
          <>
            <span aria-hidden="true" className="shrink-0 text-muted-foreground">
              ·
            </span>
            <span
              data-testid="background-work-ticker-primary-label"
              title={
                primary.detail
                  ? `${primary.label} — ${primary.detail}`
                  : primary.label
              }
              className="min-w-0 flex-1 truncate text-foreground-secondary"
            >
              {primary.label}
              {primary.detail ? ` · ${primary.detail}` : ""}
            </span>
          </>
        ) : (
          <span className="min-w-0 flex-1" />
        )}
        {primaryElapsed && primaryElapsed !== "0s" && runningBg.length > 0 ? (
          <span
            data-testid="background-work-ticker-elapsed"
            className="hidden shrink-0 font-mono text-tiny tabular-nums text-muted-foreground sm:inline"
          >
            {primaryElapsed}
          </span>
        ) : null}
        <span className="inline-flex shrink-0 items-center gap-0.5 text-tiny font-medium text-muted-foreground transition-colors group-hover:text-foreground">
          <span className="hidden sm:inline">{isZh ? "详情" : "Details"}</span>
          <ChevronRight
            size={13}
            strokeWidth={2}
            aria-hidden="true"
            className="transition-transform group-hover:translate-x-0.5"
          />
        </span>
      </ComposerTrayStrip>
    );
  }

  // Case 2: Antigravity `/swarm` 1-line live board strip docked on top of the composer tray
  const title = overview?.title?.trim() || "";
  const swarmHeading = title ? `Swarm(${title})` : "Swarm";
  const latestPost = latestSwarmBoardPost(overview);
  const countSummary = summarizeSwarmCounts(orderedMembers, isZh);
  const primaryWorking = workingMembers[0] ?? null;
  const primaryWaiting = waitingMembers[0] ?? null;
  const dotTone: StatusDotTone =
    workingMembers.length > 0 || runningBg.length > 0
      ? "run"
      : waitingMembers.length > 0 || idleBg.length > 0
        ? "ok"
        : "offline";

  return (
    <ComposerTrayStrip
      testId="swarm-live-ticker"
      withSeat={withSeat}
      onClick={onOpenBoard}
      aria-label={
        isZh
          ? `打开 ${swarmHeading} 协作看板`
          : `Open ${swarmHeading} board drawer`
      }
      className={className}
    >
      <StatusDot tone={dotTone} size="xs" className="shrink-0" />
      <span
        data-testid="swarm-ticker-title"
        title={swarmHeading}
        className="max-w-[34%] shrink-0 truncate font-semibold text-foreground"
      >
        {swarmHeading}
      </span>
      {latestPost ? (
        <span
          data-testid="swarm-ticker-latest-post"
          title={`#${latestPost.seq} ${latestPost.agent}: ${latestPost.text}`}
          className="min-w-0 flex-1 truncate text-foreground-secondary"
        >
          <span
            data-testid="swarm-ticker-latest-seq"
            className="mr-1 font-mono text-tiny tabular-nums text-muted-foreground"
          >
            #{latestPost.seq}
          </span>
          <span className="font-medium text-foreground">
            {latestPost.agent}:
          </span>{" "}
          {latestPost.text}
        </span>
      ) : primaryWorking ? (
        <span
          data-testid="swarm-ticker-active-worker"
          className="min-w-0 flex-1 truncate text-foreground-secondary"
        >
          <span className="font-medium text-foreground">
            {primaryWorking.name}
          </span>
          {" · "}
          {primaryWorking.activity?.trim() ||
            primaryWorking.task?.trim() ||
            (isZh ? "执行中…" : "Working…")}
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {overview?.goal?.trim() ||
            (primaryWaiting
              ? `${primaryWaiting.name} · ${primaryWaiting.task?.trim() || (isZh ? "等待调度" : "Waiting on board")}`
              : isZh
                ? "本次协作已结束 · 点击查看记录"
                : "Swarm run finished · inspect board")}
        </span>
      )}
      {countSummary ? (
        <span
          data-testid="swarm-ticker-counts"
          className="hidden shrink-0 font-mono text-tiny tabular-nums text-muted-foreground sm:inline"
        >
          {countSummary}
        </span>
      ) : null}
      <span className="inline-flex shrink-0 items-center gap-0.5 text-tiny font-medium text-muted-foreground transition-colors group-hover:text-foreground">
        <span className="hidden sm:inline">{isZh ? "看板" : "Board"}</span>
        <ChevronRight
          size={13}
          strokeWidth={2}
          aria-hidden="true"
          className="transition-transform group-hover:translate-x-0.5"
        />
      </span>
    </ComposerTrayStrip>
  );
}

/**
 * Unified Background Work Drawer inner content (Claude Code / Codex / non-Swarm Antigravity).
 * Exported for deterministic SSR unit tests.
 */
export function BackgroundWorkDrawerContent({
  items,
  isZh,
  initialKindFilter = null,
  nowMs = Date.now(),
}: {
  items: readonly BackgroundWorkItem[];
  isZh: boolean;
  initialKindFilter?: string | null;
  nowMs?: number;
}) {
  const ordered = useMemo(() => orderBackgroundWorkItems(items), [items]);
  const [kindFilter, setKindFilter] = useState<string | null>(initialKindFilter);

  const kindOptions = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of ordered) {
      const k = item.kind.trim().toLowerCase() || "task";
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return [...map.entries()].map(([kind, count]) => ({ kind, count }));
  }, [ordered]);

  const visibleItems = useMemo(() => {
    if (!kindFilter) return ordered;
    return ordered.filter(
      (item) => item.kind.trim().toLowerCase() === kindFilter,
    );
  }, [kindFilter, ordered]);

  const runningCount = ordered.filter((i) => i.status === "running").length;
  const statusSummary = summarizeBackgroundWorkStatuses(ordered, isZh);

  return (
    <div
      data-testid="background-work-drawer-content"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <SheetHeader className="shrink-0 gap-2 border-b border-border-outline px-4 pt-4 pb-3 pr-12 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusDot
            tone={runningCount > 0 ? "run" : "ok"}
            size="sm"
          />
          <SheetTitle
            data-testid="background-work-drawer-title"
            className="text-base font-semibold leading-snug text-foreground"
          >
            {isZh ? "后台协作与任务" : "Background Work"}
          </SheetTitle>
          {statusSummary ? (
            <Badge
              variant={runningCount > 0 ? "secondary" : "outline"}
              size="sm"
              className="font-mono text-tiny tabular-nums"
            >
              {statusSummary}
            </Badge>
          ) : null}
        </div>
        <SheetDescription className="text-xs leading-relaxed text-muted-foreground">
          {isZh
            ? "实时追踪当前会话中的子代理、后台任务、定时任务与子线程。"
            : "Live status of active subagents, background tasks, crons, timers, and child threads."}
        </SheetDescription>
      </SheetHeader>

      {kindOptions.length > 1 ? (
        <div
          data-testid="background-work-filter-pills"
          className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline/70 px-4 py-2 sm:px-5"
        >
          <Button
            variant={kindFilter === null ? "default" : "outline"}
            size="xs"
            data-testid="bg-filter-pill-all"
            onClick={() => setKindFilter(null)}
            className="h-6 shrink-0 rounded-full px-2.5 text-tiny"
          >
            {isZh ? `全部 (${ordered.length})` : `All (${ordered.length})`}
          </Button>
          {kindOptions.map(({ kind, count }) => {
            const meta = bgKindMeta(kind);
            const active = kindFilter === kind;
            return (
              <Button
                key={kind}
                variant={active ? "default" : "outline"}
                size="xs"
                data-testid={`bg-filter-pill-${kind}`}
                onClick={() => setKindFilter(active ? null : kind)}
                className="h-6 shrink-0 gap-1 rounded-full px-2.5 text-tiny"
              >
                <span>{isZh ? meta.zh : meta.en}</span>
                <span className="font-mono text-tiny opacity-75">{count}</span>
              </Button>
            );
          })}
        </div>
      ) : null}

      <div
        data-testid="background-work-list"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5"
      >
        {visibleItems.length === 0 ? (
          <div className="py-12 text-center text-xs text-muted-foreground">
            {isZh ? "暂无后台任务" : "No background work items"}
          </div>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {visibleItems.map((item) => {
              const kindMeta = bgKindMeta(item.kind);
              const statusMeta = bgStatusMeta(item.status);
              const elapsed = formatSwarmElapsed(item.started_at_ms, nowMs);

              return (
                <li
                  key={item.id}
                  data-testid={`background-work-item-${item.id}`}
                  className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border-outline/80 bg-surface px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <StatusDot tone={statusMeta.tone} size="xs" />
                    <Badge variant="mono" size="sm" className="shrink-0">
                      {isZh ? kindMeta.zh : kindMeta.en}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate text-row font-semibold text-foreground">
                      {item.label}
                    </span>
                    <Badge
                      variant={
                        item.status === "running"
                          ? "secondary"
                          : item.status === "failed"
                            ? "danger"
                            : "outline"
                      }
                      size="sm"
                      className="shrink-0"
                    >
                      {isZh ? statusMeta.zh : statusMeta.en}
                    </Badge>
                  </div>

                  {item.detail || elapsed ? (
                    <div className="flex min-w-0 items-start justify-between gap-2 pl-3.5 text-xs">
                      <span className="min-w-0 flex-1 break-words text-foreground-secondary [overflow-wrap:anywhere]">
                        {item.detail || ""}
                      </span>
                      {elapsed ? (
                        <span
                          data-testid={`background-work-elapsed-${item.id}`}
                          className="inline-flex shrink-0 items-center gap-1 font-mono text-tiny tabular-nums text-muted-foreground"
                        >
                          <Clock size={11} aria-hidden="true" />
                          <span>{elapsed}</span>
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * Inner content of the Interactive Swarm Board Drawer (exported for deterministic SSR unit tests).
 * Supports Swarm Board, Member Roster, Plan/Threads Progress, AND an optional Background tab
 * if the session also reports non-Swarm `BackgroundWork` items.
 */
export function SwarmBoardDrawerContent({
  members,
  overview,
  backgroundWork,
  fallbackPlanSteps,
  isZh,
  initialTab = "board",
  initialFilterAgent = null,
  nowMs = Date.now(),
}: {
  members?: readonly SwarmMemberInfo[] | null;
  overview?: SwarmOverview | null;
  backgroundWork?: readonly BackgroundWorkItem[] | null;
  fallbackPlanSteps?: readonly TerminalPlanStep[] | null;
  isZh: boolean;
  initialTab?: "board" | "roster" | "background";
  initialFilterAgent?: string | null;
  nowMs?: number;
}) {
  const orderedMembers = useMemo(
    () => orderMembersForDisplay(members),
    [members],
  );
  const orderedBg = useMemo(
    () => orderBackgroundWorkItems(backgroundWork),
    [backgroundWork],
  );
  const counts = useMemo(
    () => countSwarmMembers(orderedMembers),
    [orderedMembers],
  );
  const allPosts = useMemo(
    () => sortBoardPostsChronological(overview?.recent_posts),
    [overview?.recent_posts],
  );
  const filterAgents = useMemo(
    () => collectSwarmBoardFilterAgents(orderedMembers, allPosts),
    [orderedMembers, allPosts],
  );
  const plan = useMemo(
    () => normalizeSwarmPlanThreads(overview, fallbackPlanSteps),
    [overview, fallbackPlanSteps],
  );

  const hasSwarm = hasSwarmTickerContent(orderedMembers, overview);
  const hasBg = orderedBg.length > 0;

  const defaultTab: "board" | "roster" | "background" =
    initialTab === "background" && hasBg
      ? "background"
      : allPosts.length > 0
        ? initialTab === "roster"
          ? "roster"
          : "board"
        : "roster";

  const [tab, setTab] = useState<"board" | "roster" | "background">(defaultTab);
  const effectiveTab: "board" | "roster" | "background" =
    tab === "background" && !hasBg
      ? allPosts.length > 0
        ? "board"
        : "roster"
      : tab;
  const [selectedAgent, setSelectedAgent] = useState<string | null>(
    initialFilterAgent,
  );
  const [sortOrder, setSortOrder] = useState<"chronological" | "newest">(
    "chronological",
  );
  const feedRef = useRef<HTMLDivElement | null>(null);

  const visiblePosts = useMemo(
    () => filterSwarmBoardPosts(allPosts, selectedAgent, sortOrder),
    [allPosts, selectedAgent, sortOrder],
  );

  const workingMembers = useMemo(
    () => orderedMembers.filter((m) => m.state === "working"),
    [orderedMembers],
  );

  const postCountByAgent = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of filterAgents) {
      map.set(item.name.toLowerCase(), item.count);
    }
    return map;
  }, [filterAgents]);

  // Keep chronological board scrolled to the newest message at the bottom when new posts arrive.
  useEffect(() => {
    if (!hasSwarm || effectiveTab !== "board" || sortOrder !== "chronological") {
      return;
    }
    const el = feedRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [hasSwarm, effectiveTab, sortOrder, visiblePosts.length, selectedAgent]);

  // If there is no Swarm data and only BackgroundWork items, render the focused Background Work Drawer.
  // Placed AFTER all hooks so transitioning between BackgroundWork-only and Swarm never violates Rules of Hooks.
  if (!hasSwarm && hasBg) {
    return (
      <BackgroundWorkDrawerContent
        items={orderedBg}
        isZh={isZh}
        nowMs={nowMs}
      />
    );
  }

  const title = overview?.title?.trim() || "";
  const goal = overview?.goal?.trim() || "";
  const countSummary = summarizeSwarmCounts(orderedMembers, isZh);

  const handleFilterClick = (agentName: string) => {
    setSelectedAgent((prev) =>
      prev?.toLowerCase() === agentName.toLowerCase() ? null : agentName,
    );
    setTab("board");
  };

  return (
    <div
      data-testid="swarm-board-drawer-content"
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      {/* Header: Title + Counts + Goal */}
      <SheetHeader className="shrink-0 gap-2 border-b border-border-outline px-4 pt-4 pb-3 pr-12 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusDot
            tone={
              counts.working > 0
                ? "run"
                : counts.waiting > 0
                  ? "ok"
                  : "offline"
            }
            size="sm"
          />
          <SheetTitle
            data-testid="swarm-drawer-title"
            className="text-base font-semibold leading-snug text-foreground"
          >
            {title ? `Swarm(${title})` : isZh ? "Swarm 协作看板" : "Swarm Board"}
          </SheetTitle>
          {countSummary ? (
            <Badge
              variant={counts.working > 0 ? "secondary" : "outline"}
              size="sm"
              className="font-mono text-tiny tabular-nums"
            >
              {countSummary}
            </Badge>
          ) : null}
        </div>
        {goal ? (
          <SheetDescription
            data-testid="swarm-drawer-goal"
            className="text-xs leading-relaxed text-muted-foreground"
          >
            {goal}
          </SheetDescription>
        ) : null}
      </SheetHeader>

      {/* Plan / Threads Progress Section */}
      {plan.total > 0 ? (
        <section
          data-testid="swarm-drawer-plan"
          className="shrink-0 border-b border-border-outline bg-background-secondary/40 px-4 py-2.5 sm:px-5"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-foreground-secondary">
              {isZh ? "协作主线 / 计划进度" : "Threads & Plan Progress"}
            </span>
            <span className="font-mono text-tiny tabular-nums text-muted-foreground">
              {plan.completed}/{plan.total} ({plan.pct}%)
            </span>
          </div>
          <div className="mb-2 h-1.5 w-full overflow-hidden rounded-full bg-border-outline/70">
            <div
              className="h-full rounded-full bg-brand transition-[width] duration-200"
              style={{ width: `${plan.pct}%` }}
            />
          </div>
          <ul className="m-0 flex max-h-[120px] list-none flex-col gap-1 overflow-y-auto p-0">
            {plan.items.map((item, idx) => (
              <li
                key={`${idx}-${item.title}`}
                data-testid={`swarm-drawer-plan-item-${idx}`}
                className="flex min-w-0 items-center gap-2 text-xs"
              >
                <span
                  aria-hidden="true"
                  className="flex size-3.5 shrink-0 items-center justify-center"
                >
                  {item.status === "completed" ? (
                    <Check size={12} strokeWidth={2.4} className="text-success" />
                  ) : item.status === "in_progress" ? (
                    <StatusDot tone="run" size="xs" />
                  ) : (
                    <span className="size-1.5 rounded-full bg-muted-foreground/45" />
                  )}
                </span>
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    item.status === "completed"
                      ? "text-muted-foreground line-through"
                      : item.status === "in_progress"
                        ? "font-medium text-foreground"
                        : "text-foreground-secondary",
                  )}
                  title={item.title}
                >
                  {item.title}
                </span>
                {item.owner ? (
                  <Badge variant="mono" size="sm" className="shrink-0">
                    @{item.owner}
                  </Badge>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Top View Switcher: Board vs Roster (+ Background if also present) */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline px-4 py-2 sm:px-5">
        <SegmentedControl size="sm" className="flex-1">
          <SegmentedControlItem
            data-testid="swarm-drawer-tab-board"
            aria-pressed={effectiveTab === "board"}
            onClick={() => setTab("board")}
            className="flex-1 gap-1.5 text-xs sm:text-xs"
          >
            <MessageSquareText size={13} aria-hidden="true" />
            <span>
              {isZh
                ? `消息看板 (${allPosts.length})`
                : `Board (${allPosts.length})`}
            </span>
          </SegmentedControlItem>
          <SegmentedControlItem
            data-testid="swarm-drawer-tab-roster"
            aria-pressed={effectiveTab === "roster"}
            onClick={() => setTab("roster")}
            className="flex-1 gap-1.5 text-xs sm:text-xs"
          >
            <Users size={13} aria-hidden="true" />
            <span>
              {isZh
                ? `团队成员 (${counts.total})`
                : `Roster (${counts.total})`}
            </span>
          </SegmentedControlItem>
          {hasBg ? (
            <SegmentedControlItem
              data-testid="swarm-drawer-tab-background"
              aria-pressed={effectiveTab === "background"}
              onClick={() => setTab("background")}
              className="flex-1 gap-1.5 text-xs sm:text-xs"
            >
              <Cpu size={13} aria-hidden="true" />
              <span>
                {isZh
                  ? `后台 (${orderedBg.length})`
                  : `Tasks (${orderedBg.length})`}
              </span>
            </SegmentedControlItem>
          ) : null}
        </SegmentedControl>

        {effectiveTab === "board" && allPosts.length > 1 ? (
          <Button
            variant="ghost"
            size="xs"
            data-testid="swarm-drawer-sort-toggle"
            onClick={() =>
              setSortOrder((prev) =>
                prev === "chronological" ? "newest" : "chronological",
              )
            }
            title={
              sortOrder === "chronological"
                ? isZh
                  ? "当前：按时间顺序（点击切换最新在前）"
                  : "Chronological order (click for newest first)"
                : isZh
                  ? "当前：最新在前（点击切换按时间顺序）"
                  : "Newest first (click for chronological)"
            }
            className="shrink-0 gap-1 text-xs text-muted-foreground"
          >
            <ArrowDownUp size={12} aria-hidden="true" />
            <span className="hidden sm:inline">
              {sortOrder === "chronological"
                ? isZh
                  ? "正序"
                  : "Oldest"
                : isZh
                  ? "最新"
                  : "Newest"}
            </span>
          </Button>
        ) : null}
      </div>

      {/* Board View */}
      {effectiveTab === "board" ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Live active workers strip so user sees who is running while reading the board */}
          {workingMembers.length > 0 ? (
            <div
              data-testid="swarm-drawer-live-workers"
              className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline/70 bg-background-secondary/35 px-4 py-1.5 sm:px-5"
            >
              {workingMembers.map((member) => {
                const elapsed = formatSwarmElapsed(member.activity_at_ms, nowMs);
                const isSelected =
                  selectedAgent?.toLowerCase() === member.name.toLowerCase();
                return (
                  <UnstyledAction
                    key={member.conversation_id || member.name}
                    onClick={() => handleFilterClick(member.name)}
                    title={
                      member.activity?.trim() ||
                      member.task?.trim() ||
                      member.name
                    }
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-tiny transition-colors",
                      isSelected
                        ? "border-brand bg-brand/10 text-foreground"
                        : "border-border-outline bg-surface text-foreground-secondary hover:border-foreground/25 hover:text-foreground",
                    )}
                  >
                    <StatusDot tone="run" size="xs" />
                    <span className="font-medium">{member.name}</span>
                    {elapsed ? (
                      <span className="font-mono text-tiny tabular-nums text-muted-foreground">
                        {elapsed}
                      </span>
                    ) : null}
                  </UnstyledAction>
                );
              })}
            </div>
          ) : null}

          {/* Member filter pills */}
          {filterAgents.length > 0 ? (
            <div
              data-testid="swarm-drawer-filter-pills"
              className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline/70 px-4 py-2 sm:px-5"
            >
              <Button
                variant={selectedAgent === null ? "default" : "outline"}
                size="xs"
                data-testid="swarm-filter-pill-all"
                onClick={() => setSelectedAgent(null)}
                className="h-6 shrink-0 rounded-full px-2.5 text-tiny"
              >
                {isZh
                  ? `全部 (${allPosts.length})`
                  : `All (${allPosts.length})`}
              </Button>
              {filterAgents.map((opt) => {
                const active =
                  selectedAgent?.toLowerCase() === opt.name.toLowerCase();
                return (
                  <Button
                    key={opt.name}
                    variant={active ? "default" : "outline"}
                    size="xs"
                    data-testid={`swarm-filter-pill-${opt.name}`}
                    onClick={() => handleFilterClick(opt.name)}
                    className="h-6 shrink-0 gap-1 rounded-full px-2.5 text-tiny"
                  >
                    {opt.state ? (
                      <StatusDot
                        tone={MEMBER_STATE_META[opt.state].tone}
                        size="xs"
                      />
                    ) : null}
                    <span>@{opt.name}</span>
                    <span className="font-mono text-tiny opacity-75">
                      {opt.count}
                    </span>
                  </Button>
                );
              })}
            </div>
          ) : null}

          {/* Chronological #seq message feed */}
          <div
            ref={feedRef}
            data-testid="swarm-drawer-board"
            className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5"
          >
            {visiblePosts.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-muted-foreground">
                <span>
                  {selectedAgent
                    ? isZh
                      ? `暂无与 @${selectedAgent} 相关的看板消息`
                      : `No board posts matching @${selectedAgent}`
                    : isZh
                      ? "暂无看板消息"
                      : "No board messages yet"}
                </span>
                {selectedAgent ? (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => setSelectedAgent(null)}
                  >
                    <X size={12} />
                    <span>{isZh ? "清除筛选" : "Clear filter"}</span>
                  </Button>
                ) : null}
              </div>
            ) : (
              <ol className="m-0 flex list-none flex-col gap-2.5 p-0">
                {visiblePosts.map((post) => {
                  const timeLabel = formatBoardPostTime(post.time);
                  const tokens = parseSwarmPostSegments(post.text);
                  return (
                    <li
                      key={post.seq}
                      data-testid={`swarm-drawer-post-${post.seq}`}
                      className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border-outline/80 bg-surface px-3 py-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-1.5 text-xs">
                        <Badge
                          variant="mono"
                          size="sm"
                          className="shrink-0 tabular-nums"
                        >
                          #{post.seq}
                        </Badge>
                        <UnstyledAction
                          onClick={() => handleFilterClick(post.agent)}
                          className="min-w-0 truncate rounded px-1 py-0.5 font-semibold text-foreground transition-colors hover:bg-surface-hover"
                          title={
                            isZh
                              ? `筛选 @${post.agent}`
                              : `Filter by @${post.agent}`
                          }
                        >
                          @{post.agent}
                        </UnstyledAction>
                        {timeLabel ? (
                          <span className="ml-auto shrink-0 font-mono text-tiny tabular-nums text-muted-foreground">
                            {timeLabel}
                          </span>
                        ) : null}
                      </div>
                      <p className="m-0 break-words text-body leading-[1.55] text-foreground-secondary [overflow-wrap:anywhere]">
                        {tokens.map((tok, i) => {
                          if (tok.kind === "mention") {
                            const isAll = tok.handle.toLowerCase() === "all";
                            return (
                              <UnstyledAction
                                key={i}
                                data-testid={`swarm-mention-${tok.handle}`}
                                onClick={() => {
                                  if (!isAll) handleFilterClick(tok.handle);
                                }}
                                className={cn(
                                  "mx-0.5 inline rounded px-1 py-0.5 font-mono text-sub font-medium",
                                  isAll
                                    ? "bg-warning/15 text-foreground"
                                    : "bg-brand/12 text-brand hover:bg-brand/20",
                                )}
                              >
                                {tok.raw}
                              </UnstyledAction>
                            );
                          }
                          if (tok.kind === "done-tag") {
                            return (
                              <Badge
                                key={i}
                                variant="success"
                                size="sm"
                                className="mx-0.5 align-middle font-mono text-tiny"
                              >
                                {tok.value}
                              </Badge>
                            );
                          }
                          if (tok.kind === "seq-ref") {
                            return (
                              <span
                                key={i}
                                className="font-mono text-sub font-medium text-foreground"
                              >
                                {tok.raw}
                              </span>
                            );
                          }
                          return (
                            <React.Fragment key={i}>{tok.value}</React.Fragment>
                          );
                        })}
                      </p>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>
      ) : effectiveTab === "background" && hasBg ? (
        <div
          data-testid="swarm-drawer-background"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5"
        >
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {orderedBg.map((item) => {
              const kindMeta = bgKindMeta(item.kind);
              const statusMeta = bgStatusMeta(item.status);
              const elapsed = formatSwarmElapsed(item.started_at_ms, nowMs);
              return (
                <li
                  key={item.id}
                  data-testid={`background-work-item-${item.id}`}
                  className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border-outline/80 bg-surface px-3 py-2.5"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <StatusDot tone={statusMeta.tone} size="xs" />
                    <Badge variant="mono" size="sm" className="shrink-0">
                      {isZh ? kindMeta.zh : kindMeta.en}
                    </Badge>
                    <span className="min-w-0 flex-1 truncate text-row font-semibold text-foreground">
                      {item.label}
                    </span>
                    <Badge
                      variant={
                        item.status === "running"
                          ? "secondary"
                          : item.status === "failed"
                            ? "danger"
                            : "outline"
                      }
                      size="sm"
                      className="shrink-0"
                    >
                      {isZh ? statusMeta.zh : statusMeta.en}
                    </Badge>
                  </div>
                  {item.detail || elapsed ? (
                    <div className="flex min-w-0 items-start justify-between gap-2 pl-3.5 text-xs">
                      <span className="min-w-0 flex-1 break-words text-foreground-secondary [overflow-wrap:anywhere]">
                        {item.detail || ""}
                      </span>
                      {elapsed ? (
                        <span className="shrink-0 font-mono text-tiny tabular-nums text-muted-foreground">
                          {elapsed}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        /* Roster View */
        <div
          data-testid="swarm-drawer-roster"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-5"
        >
          {orderedMembers.length === 0 ? (
            <div className="py-12 text-center text-xs text-muted-foreground">
              {isZh ? "暂无团队成员信息" : "No Swarm members recorded yet"}
            </div>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {orderedMembers.map((member) => {
                const stateMeta =
                  MEMBER_STATE_META[member.state] ?? MEMBER_STATE_META.idle;
                const task = member.task?.trim() || "";
                const activity = member.activity?.trim() || "";
                const elapsed =
                  member.state === "working"
                    ? formatSwarmElapsed(member.activity_at_ms, nowMs)
                    : formatRelativeActivityTime(
                        member.activity_at_ms,
                        nowMs,
                        isZh,
                      );
                const memberPosts =
                  postCountByAgent.get(member.name.toLowerCase()) ?? 0;

                return (
                  <li
                    key={member.conversation_id || member.name}
                    data-testid={`swarm-roster-member-${member.name}`}
                    className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-border-outline/80 bg-surface px-3 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <StatusDot tone={stateMeta.tone} size="xs" />
                      <span className="min-w-0 flex-1 truncate text-row font-semibold text-foreground">
                        {member.name}
                      </span>
                      {member.model ? (
                        <Badge
                          variant="mono"
                          size="sm"
                          title={member.model}
                          className="max-w-[42%] shrink-0 truncate"
                        >
                          {member.model}
                        </Badge>
                      ) : null}
                      <Badge
                        variant={
                          member.state === "working" ? "secondary" : "outline"
                        }
                        size="sm"
                        className="shrink-0"
                      >
                        {isZh ? stateMeta.zh : stateMeta.en}
                      </Badge>
                    </div>

                    {task ? (
                      <div className="pl-3.5 text-xs leading-relaxed text-foreground-secondary">
                        {task}
                      </div>
                    ) : null}

                    {activity || elapsed || memberPosts > 0 ? (
                      <div className="flex min-w-0 items-center justify-between gap-2 pl-3.5 text-xs">
                        <span
                          title={activity}
                          className="min-w-0 flex-1 truncate font-mono text-sub text-muted-foreground"
                        >
                          {activity ||
                            (member.state === "working"
                              ? isZh
                                ? "执行中…"
                                : "Working…"
                              : "")}
                        </span>
                        <div className="flex shrink-0 items-center gap-2">
                          {elapsed ? (
                            <span className="font-mono text-tiny tabular-nums text-muted-foreground">
                              {elapsed}
                            </span>
                          ) : null}
                          {memberPosts > 0 ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              data-testid={`swarm-roster-posts-${member.name}`}
                              onClick={() => handleFilterClick(member.name)}
                              className="h-5 px-1.5 text-tiny text-brand"
                            >
                              {isZh
                                ? `动态 (${memberPosts})`
                                : `Posts (${memberPosts})`}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Responsive Swarm Board / Background Work Sheet
 * (right drawer on desktop, bottom sheet on mobile).
 */
export function SwarmBoardDrawer({
  open,
  onOpenChange,
  members,
  overview,
  backgroundWork,
  fallbackPlanSteps,
  isZh,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  members?: readonly SwarmMemberInfo[] | null;
  overview?: SwarmOverview | null;
  backgroundWork?: readonly BackgroundWorkItem[] | null;
  fallbackPlanSteps?: readonly TerminalPlanStep[] | null;
  isZh: boolean;
}) {
  const isMobile = useIsMobileViewport();
  const [tickNow, setTickNow] = useState(() => Date.now());
  const hasRunning = useMemo(
    () =>
      (members ?? []).some((m) => m.state === "working") ||
      (backgroundWork ?? []).some((item) => item.status === "running"),
    [backgroundWork, members],
  );

  useEffect(() => {
    if (!open || !hasRunning) return;
    setTickNow(Date.now());
    const id = window.setInterval(() => setTickNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open, hasRunning]);

  const isBgOnly =
    !hasSwarmTickerContent(members, overview) &&
    hasBackgroundWorkContent(backgroundWork);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup
        side={isMobile ? "bottom" : "right"}
        data-testid={isBgOnly ? "background-work-drawer" : "swarm-board-drawer"}
        className={cn(
          isMobile
            ? "h-[88dvh] max-h-[88dvh] rounded-t-2xl pb-[env(safe-area-inset-bottom)]"
            : "w-full max-w-[540px] sm:max-w-[560px]",
        )}
      >
        <SwarmBoardDrawerContent
          members={members}
          overview={overview}
          backgroundWork={backgroundWork}
          fallbackPlanSteps={fallbackPlanSteps}
          isZh={isZh}
          nowMs={tickNow}
        />
      </SheetPopup>
    </Sheet>
  );
}
