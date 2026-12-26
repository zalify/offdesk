import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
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

/** Split helpers into live (`working` first, then `idle`) and historical (`stopped`). */
export function partitionHelpers(members: readonly SwarmMemberInfo[]): {
  active: SwarmMemberInfo[];
  ended: SwarmMemberInfo[];
} {
  const working: SwarmMemberInfo[] = [];
  const idle: SwarmMemberInfo[] = [];
  const ended: SwarmMemberInfo[] = [];
  for (const member of members) {
    if (member.state === "working") working.push(member);
    else if (member.state === "idle") idle.push(member);
    else ended.push(member);
  }
  return { active: [...working, ...idle], ended };
}

/** How many work, else how many are still live, else total ended. */
export function helpersLabel(members: readonly SwarmMemberInfo[], isZh: boolean): string {
  const { active, ended } = partitionHelpers(members);
  const count = workingHelpers(members) || active.length || ended.length;
  if (isZh) return `${count} 个帮手`;
  return count === 1 ? "1 helper" : `${count} helpers`;
}

function HelperRow({ member, isZh }: { member: SwarmMemberInfo; isZh: boolean }) {
  const state = STATES[member.state] ?? STATES.stopped;
  return (
    <li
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
}

/** Whom the agent works with (its Swarm), in its seat at the composer; pressing it lists them. */
export function PrecisionChatHelpers({
  members,
  isZh,
}: {
  members?: readonly SwarmMemberInfo[] | null;
  isZh: boolean;
}) {
  const [showEnded, setShowEnded] = useState(false);
  if (!members || members.length === 0) return null;
  const { active, ended } = partitionHelpers(members);
  const hasActive = active.length > 0;
  const endedVisible = !hasActive || showEnded;

  return (
    <Popover onOpenChange={(open) => { if (!open) setShowEnded(false); }}>
      <PopoverTrigger
        render={
          <UnstyledAction
            data-testid="chat-helpers"
            data-working-count={workingHelpers(members)}
            className="-mx-1 flex h-full shrink-0 items-center gap-0.5 rounded-md px-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:text-foreground"
          />
        }
      >
        {helpersLabel(members, isZh)}
        <ChevronDown aria-hidden="true" className="size-3.5" />
      </PopoverTrigger>
      <MenuPopoverPopup
        side="top"
        align="start"
        sideOffset={4}
        className="w-[320px] max-w-[calc(100vw-1rem)]"
      >
        <div className="max-h-[min(55vh,320px)] overflow-y-auto overscroll-contain">
          {hasActive ? (
            <ul data-testid="chat-helpers-list" className="m-0 flex list-none flex-col p-0">
              {active.map((member) => (
                <HelperRow
                  key={member.conversation_id || member.name}
                  member={member}
                  isZh={isZh}
                />
              ))}
            </ul>
          ) : null}
          {ended.length > 0 ? (
            <div className={hasActive ? "mt-1 border-t border-border/60 pt-1" : undefined}>
              {hasActive ? (
                <UnstyledAction
                  data-testid="chat-helpers-ended-toggle"
                  aria-expanded={showEnded}
                  onClick={() => setShowEnded((prev) => !prev)}
                  className="flex min-h-8 w-full items-center gap-1.5 rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  {showEnded ? (
                    <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
                  ) : (
                    <ChevronRight aria-hidden="true" className="size-3.5 shrink-0" />
                  )}
                  <span>
                    {isZh
                      ? `已结束（${ended.length}）`
                      : `Ended (${ended.length})`}
                  </span>
                </UnstyledAction>
              ) : null}
              {endedVisible ? (
                <ul
                  data-testid={hasActive ? "chat-helpers-ended-list" : "chat-helpers-list"}
                  className="m-0 flex list-none flex-col p-0 opacity-75"
                >
                  {ended.map((member) => (
                    <HelperRow
                      key={member.conversation_id || member.name}
                      member={member}
                      isZh={isZh}
                    />
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
      </MenuPopoverPopup>
    </Popover>
  );
}
