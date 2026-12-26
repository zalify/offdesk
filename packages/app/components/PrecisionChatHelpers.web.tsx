import { ChevronDown } from "lucide-react";
import type { SwarmMemberInfo, SwarmMemberState } from "@/lib/terminalTranscriptApi";
import {
  Badge,
  MenuPopoverPopup,
  Popover,
  PopoverTrigger,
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

/** Whom the agent works with (its Swarm), in its seat at the composer; pressing it lists live helpers only. */
export function PrecisionChatHelpers({
  members,
  isZh,
}: {
  members?: readonly SwarmMemberInfo[] | null;
  isZh: boolean;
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
        className="w-[320px] max-w-[calc(100vw-1rem)]"
      >
        <ul
          data-testid="chat-helpers-list"
          className="m-0 flex max-h-[min(55vh,320px)] list-none flex-col overflow-y-auto overscroll-contain p-0"
        >
          {live.map((member) => {
            const state = STATES[member.state] ?? STATES.idle;
            return (
              <li
                key={member.conversation_id || member.name}
                data-testid={`chat-helper-${member.name}`}
                className="flex min-h-8 min-w-0 items-center gap-2 px-2 text-[13px]"
              >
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
                <span className="shrink-0 text-xs text-muted-foreground">
                  {isZh ? state.zh : state.en}
                </span>
              </li>
            );
          })}
        </ul>
      </MenuPopoverPopup>
    </Popover>
  );
}
