import type { CSSProperties, ReactNode } from "react";
import { resolveAgentAvatar, useAgentAvatarChoices } from "@/lib/agentAvatarChoice";
import { resolveGlassAvatar, useAgentAvatarSet } from "@/lib/agentAvatarSets";
import { cn } from "@/lib/cn";
import type { OutputItem } from "@/lib/outputsList";
import type { AgentPortraitAgent } from "./AgentPortrait.web";

const PAPER = "absolute inset-x-[13%] top-[15%] -bottom-1 overflow-hidden rounded-t-md bg-white px-[8cqw] pt-[7cqw] text-[#111318] shadow-[0_4px_14px_-8px_#0006]";

/**
 * What an output looks like, before it is opened: its own first words on a page or a note, or the
 * shape of its kind, on a plate in the colour of the Agent that made it.
 */
export function OutputCover({
  item,
  agent,
}: {
  item: OutputItem;
  agent?: AgentPortraitAgent | null;
}) {
  const choices = useAgentAvatarChoices();
  const set = useAgentAvatarSet();
  const colour = !agent
    ? "#B9BCC4"
    : set.set === "glass"
      ? resolveGlassAvatar(set, agent).tint
      : resolveAgentAvatar(choices, agent).bg;
  const plate = { "--c": colour } as CSSProperties;
  const text = item.excerpt?.trim();

  if (item.icon === "memo") {
    return (
      <Plate className="bg-[#FFE69A] p-[8cqw] text-[#111318] dark:bg-[#F2D67E]">
        <span className="line-clamp-4 text-[max(11px,8.4cqw)] leading-[1.4] font-semibold [overflow-wrap:anywhere]">
          {text || item.title}
        </span>
      </Plate>
    );
  }
  if (item.icon === "slides") {
    return (
      <Plate style={plate} className="bg-[#111318] p-[8cqw] text-white dark:bg-[#2A2B30]">
        <span className="absolute -right-[12%] -bottom-[34%] aspect-square w-[58%] rounded-full bg-(--c)" />
        <span className="relative line-clamp-3 text-[max(11px,9cqw)] leading-tight font-semibold [overflow-wrap:anywhere]">
          {item.title}
        </span>
      </Plate>
    );
  }
  return (
    <Plate
      style={plate}
      className="bg-[color-mix(in_oklab,var(--c)_46%,white)] dark:bg-[color-mix(in_oklab,var(--c)_38%,#1b1c20)]"
    >
      <span className={PAPER}>{paper(item, text)}</span>
    </Plate>
  );
}

function Plate({
  className,
  style,
  children,
}: {
  className: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <span className={cn("absolute inset-0 block overflow-hidden", className)} style={style}>
      {children}
    </span>
  );
}

function paper(item: OutputItem, text: string | undefined): ReactNode {
  switch (item.icon) {
    case "doc":
    case "docs":
      return (
        <>
          <span className="line-clamp-2 text-[max(8px,7.2cqw)] leading-[1.3] font-bold [overflow-wrap:anywhere]">
            {item.title}
          </span>
          {text ? (
            <span className="mt-[2.5cqw] line-clamp-4 text-[max(7px,5.4cqw)] leading-[1.55] text-[#6b6e76] [overflow-wrap:anywhere]">
              {text}
            </span>
          ) : (
            <Lines />
          )}
        </>
      );
    case "table":
    case "sheets":
      return (
        <span className="grid grid-cols-3 gap-px overflow-hidden rounded-[3px] bg-[#e3e4e8] ring-1 ring-[#e3e4e8]">
          {Array.from({ length: 18 }, (_, i) => (
            <span
              key={i}
              className={cn(
                "flex h-[7.5cqw] items-center px-[1.6cqw]",
                i < 3 ? "bg-[color-mix(in_oklab,var(--c)_30%,white)]" : "bg-white",
              )}
            >
              <span
                className={cn("h-[1.8cqw] rounded-full", i < 3 ? "bg-[#111318]/45" : "bg-[#111318]/14")}
                style={{ width: `${[70, 48, 58, 82, 40, 54, 60, 66][i % 8]}%` }}
              />
            </span>
          ))}
        </span>
      );
    case "data":
      return (
        <span className="flex h-[70%] items-end gap-[7%]">
          {[38, 62, 52, 78, 94].map((height) => (
            <span
              key={height}
              className="flex-1 rounded-t-[3px] bg-(--c)"
              style={{ height: `${height}%` }}
            />
          ))}
        </span>
      );
    case "whiteboard":
      return (
        <span className="relative block h-full">
          {[
            ["4%", "2%", "#FFE69A"],
            ["52%", "14%", "var(--c)"],
            ["18%", "46%", "#CFE3FF"],
          ].map(([left, top, background]) => (
            <span
              key={left}
              className="absolute aspect-square w-[38%] rounded-[3px] shadow-[0_2px_6px_-3px_#0005]"
              style={{ left, top, background }}
            />
          ))}
        </span>
      );
    case "design-system":
      return (
        <span className="grid grid-cols-3 gap-[4cqw]">
          {[100, 70, 40, 82, 55, 25].map((share) => (
            <span
              key={share}
              className="aspect-square rounded-full"
              style={{ background: `color-mix(in oklab, var(--c) ${share}%, white)` }}
            />
          ))}
        </span>
      );
    case "motion":
      return (
        <span className="flex h-[76%] items-center justify-center">
          <svg viewBox="0 0 24 24" className="w-[44%] fill-(--c)">
            <path d="M7 4.6v14.800a1 1 0 0 0 1.530.850l11.800-7.400a1 1 0 0 0 0-1.700L8.530 3.750A1 1 0 0 0 7 4.600z" />
          </svg>
        </span>
      );
    default:
      // A page of its own making: a heading over what is on it
      return (
        <span className="grid grid-cols-2 gap-[3.5cqw]">
          <span className="col-span-2 line-clamp-2 text-[max(8px,7.6cqw)] leading-[1.25] font-bold [overflow-wrap:anywhere]">
            {item.title}
          </span>
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="h-[15cqw] rounded bg-[color-mix(in_oklab,var(--c)_38%,white)]" />
          ))}
        </span>
      );
  }
}

function Lines() {
  return (
    <span className="mt-[4cqw] flex flex-col gap-[3.4cqw]">
      {[100, 100, 100, 60].map((width, i) => (
        <span key={i} className="h-[2.4cqw] rounded-full bg-[#dfe0e3]" style={{ width: `${width}%` }} />
      ))}
    </span>
  );
}
