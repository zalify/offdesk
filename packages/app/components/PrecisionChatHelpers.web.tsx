import { useState } from "react";
import { ChevronDown } from "lucide-react";
import type {
  SwarmBoardPost,
  SwarmMemberInfo,
  SwarmMemberState,
  SwarmOverview,
} from "@/lib/terminalTranscriptApi";
import {
  Badge,
  Button,
  MenuPopoverPopup,
  Popover,
  PopoverTrigger,
  SegmentedControl,
  SegmentedControlItem,
  StatusDot,
  type StatusDotTone,
  UnstyledAction,
} from "@/components/odk-ui";

const STATES: Record<SwarmMemberState, { tone: StatusDotTone; zh: string; en: string }> = {
  working: { tone: "run", zh: "工作中", en: "Working" },
  idle: { tone: "ok", zh: "空闲", en: "Idle" },
  stopped: { tone: "offline", zh: "已结束", en: "Ended" },
};

export const workingHelpers = (members: readonly SwarmMemberInfo[] | null | undefined): number =>
  members?.filter((member) => member.state === "working").length ?? 0;

/** Live helpers only (`working` first, then `idle`); historical `stopped` records are omitted. */
export function activeHelpers(members: readonly SwarmMemberInfo[]): SwarmMemberInfo[] {
  const working: SwarmMemberInfo[] = [];
  const idle: SwarmMemberInfo[] = [];
  for (const member of members) {
    if (member.state === "working") working.push(member);
    else if (member.state === "idle") idle.push(member);
  }
  return [...working, ...idle];
}

/** How many live helpers are working, or how many live helpers remain idle. */
export function helpersLabel(members: readonly SwarmMemberInfo[], isZh: boolean): string {
  const live = activeHelpers(members);
  const count = workingHelpers(live) || live.length;
  if (isZh) return `${count} 个帮手`;
  return count === 1 ? "1 helper" : `${count} helpers`;
}

/** Compact relative timestamp for live worker activity (e.g. `12s ago` / `2m ago`). */
export function formatRelativeActivityTime(
  atMs: number | null | undefined,
  nowMs: number,
  isZh: boolean,
): string | null {
  if (typeof atMs !== "number" || !Number.isFinite(atMs) || atMs <= 0) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - atMs) / 1000));
  if (diffSec < 60) {
    return isZh ? `${diffSec}秒前` : `${diffSec}s ago`;
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return isZh ? `${diffMin}分钟前` : `${diffMin}m ago`;
  }
  const diffHr = Math.floor(diffMin / 60);
  return isZh ? `${diffHr}小时前` : `${diffHr}h ago`;
}

/** Compact display time for Swarm message board posts. */
export function formatBoardPostTime(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isoMatch = trimmed.match(/T(\d{2}:\d{2})/);
  if (isoMatch) return isoMatch[1];
  return trimmed;
}

/** Sort Swarm board posts newest-first without mutating the source array. */
export function sortBoardPostsNewestFirst(
  posts: readonly SwarmBoardPost[] | null | undefined,
): SwarmBoardPost[] {
  if (!posts || posts.length === 0) return [];
  return [...posts].sort((a, b) => b.seq - a.seq);
}

/** Inner content of the Live Swarm Progress Popover (exported for unit tests). */
export function SwarmPopoverContent({
  live,
  overview,
  isZh,
  initialTab = "members",
  nowMs = Date.now(),
  onOpenBoard,
}: {
  live: readonly SwarmMemberInfo[];
  overview?: SwarmOverview | null;
  isZh: boolean;
  initialTab?: "members" | "board";
  nowMs?: number;
  onOpenBoard?: () => void;
}) {
  const posts = sortBoardPostsNewestFirst(overview?.recent_posts);
  const hasBoard = posts.length > 0;
  const [tab, setTab] = useState<"members" | "board">(initialTab);
  const activeTab = hasBoard ? tab : "members";
  const title = overview?.title?.trim() || "";
  const goal = overview?.goal?.trim() || "";
  const hasHeader = Boolean(title || goal);

  return (
    <div className="flex flex-col">
      {hasHeader ? (
        <div
          data-testid="chat-swarm-header"
          className="flex flex-col gap-0.5 border-b border-border-outline px-2.5 py-2"
        >
          {title ? (
            <div
              data-testid="chat-swarm-title"
              title={title}
              className="truncate text-[13px] font-semibold text-foreground"
            >
              {title}
            </div>
          ) : null}
          {goal ? (
            <p
              data-testid="chat-swarm-goal"
              title={goal}
              className="m-0 line-clamp-2 break-words text-xs leading-4 text-muted-foreground"
            >
              {goal}
            </p>
          ) : null}
        </div>
      ) : null}

      {hasBoard ? (
        <div className="border-b border-border-outline px-2 py-1.5">
          <SegmentedControl size="sm" className="w-full">
            <SegmentedControlItem
              data-testid="chat-swarm-tab-members"
              aria-pressed={activeTab === "members"}
              onClick={() => setTab("members")}
              className="flex-1 text-xs sm:text-xs"
            >
              {isZh ? "成员" : "Members"}
            </SegmentedControlItem>
            <SegmentedControlItem
              data-testid="chat-swarm-tab-board"
              aria-pressed={activeTab === "board"}
              onClick={() => setTab("board")}
              className="flex-1 text-xs sm:text-xs"
            >
              {isZh ? `动态 (${posts.length})` : `Board (${posts.length})`}
            </SegmentedControlItem>
          </SegmentedControl>
        </div>
      ) : null}

      {activeTab === "board" ? (
        <ul
          data-testid="chat-swarm-board"
          className="m-0 flex max-h-[min(55vh,320px)] list-none flex-col divide-y divide-border-outline overflow-y-auto overscroll-contain p-0"
        >
          {posts.map((post) => {
            const timeLabel = formatBoardPostTime(post.time);
            return (
              <li
                key={post.seq}
                data-testid={`chat-swarm-post-${post.seq}`}
                className="flex min-w-0 flex-col gap-0.5 px-2.5 py-2"
              >
                <div className="flex min-w-0 items-center gap-1.5 text-xs">
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                    #{post.seq}
                  </span>
                  <span className="min-w-0 truncate font-medium text-foreground">
                    @{post.agent}
                  </span>
                  {timeLabel ? (
                    <span className="ml-auto shrink-0 tabular-nums text-[11px] text-muted-foreground">
                      {timeLabel}
                    </span>
                  ) : null}
                </div>
                <p className="m-0 line-clamp-3 break-words text-xs leading-[1.45] text-foreground-secondary">
                  {post.text}
                </p>
              </li>
            );
          })}
        </ul>
      ) : (
        <ul
          data-testid="chat-helpers-list"
          className="m-0 flex max-h-[min(55vh,320px)] list-none flex-col divide-y divide-border-outline/60 overflow-y-auto overscroll-contain p-0"
        >
          {live.map((member) => {
            const state = STATES[member.state] ?? STATES.idle;
            const task = member.task?.trim() || "";
            const activity = member.activity?.trim() || "";
            const relTime = formatRelativeActivityTime(member.activity_at_ms, nowMs, isZh);
            return (
              <li
                key={member.conversation_id || member.name}
                data-testid={`chat-helper-${member.name}`}
                className="flex min-w-0 flex-col gap-0.5 px-2.5 py-1.5 text-[13px]"
              >
                <div className="flex min-h-6 min-w-0 items-center gap-2">
                  <StatusDot tone={state.tone} size="xs" />
                  <span
                    title={member.name}
                    className="min-w-0 flex-1 truncate font-medium text-foreground"
                  >
                    {member.name}
                  </span>
                  {member.model ? (
                    <Badge
                      variant="mono"
                      size="sm"
                      title={member.model}
                      className="max-w-[34%] shrink-0 truncate"
                    >
                      {member.model}
                    </Badge>
                  ) : null}
                  <Badge variant="outline" size="sm" className="shrink-0">
                    {isZh ? state.zh : state.en}
                  </Badge>
                </div>
                {task ? (
                  <div
                    data-testid={`chat-helper-task-${member.name}`}
                    title={task}
                    className="truncate pl-4 text-xs text-muted-foreground"
                  >
                    {task}
                  </div>
                ) : null}
                {activity ? (
                  <div
                    data-testid={`chat-helper-activity-${member.name}`}
                    title={activity}
                    className="flex min-w-0 items-center gap-1.5 pl-4 text-xs text-foreground-secondary"
                  >
                    <span className="min-w-0 flex-1 truncate">{activity}</span>
                    {relTime ? (
                      <span className="shrink-0 tabular-nums text-[11px] text-muted-foreground">
                        {relTime}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {onOpenBoard ? (
        <div className="border-t border-border-outline px-2 py-1.5">
          <Button
            variant="ghost"
            size="xs"
            data-testid="chat-swarm-open-drawer"
            onClick={onOpenBoard}
            className="w-full justify-center text-xs text-brand"
          >
            {isZh ? "打开完整协作看板" : "Open full Swarm Board"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/** Whom the agent works with (its Swarm), in its seat at the composer; pressing it opens live progress. */
export function PrecisionChatHelpers({
  members,
  overview,
  isZh,
  onOpenBoard,
}: {
  members?: readonly SwarmMemberInfo[] | null;
  overview?: SwarmOverview | null;
  isZh: boolean;
  onOpenBoard?: () => void;
}) {
  if (!members || members.length === 0) return null;
  const live = activeHelpers(members);
  if (live.length === 0) return null;

  return (
    <Popover>
      <PopoverTrigger
        render={
          <UnstyledAction
            data-testid="chat-helpers"
            data-working-count={workingHelpers(live)}
            className="-mx-1 flex h-full shrink-0 items-center gap-0.5 rounded-md px-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:text-foreground"
          />
        }
      >
        {helpersLabel(live, isZh)}
        <ChevronDown aria-hidden="true" className="size-3.5" />
      </PopoverTrigger>
      <MenuPopoverPopup
        side="top"
        align="start"
        sideOffset={4}
        className="w-[380px] max-w-[calc(100vw-1rem)]"
      >
        <SwarmPopoverContent
          live={live}
          overview={overview}
          isZh={isZh}
          onOpenBoard={onOpenBoard}
        />
      </MenuPopoverPopup>
    </Popover>
  );
}
