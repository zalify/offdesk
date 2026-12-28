import type { ReactNode } from "react";
import { buildAnimatedAgentAvatarParts } from "@/lib/agentAvatars";
import { resolveAgentAvatar, useAgentAvatarChoices } from "@/lib/agentAvatarChoice";
import { resolveBloubAvatar, resolveGlassAvatar, useAgentAvatarSet } from "@/lib/agentAvatarSets";
import { cn } from "@/lib/cn";
import { AgentBloub } from "./AgentBloub.web";
import { AgentGlass } from "./AgentGlass.web";
import { WorkingHands, type AgentPortraitAgent } from "./AgentPortrait.web";
import type { ConversationAgentBrand } from "./PrecisionAgentIcon.web";

/** `asking` waits for the person, `done` holds up what it made. */
export type AgentFigurePose = "idle" | "working" | "asking" | "done";

const INK = "#111113";

/**
 * Who a chat is with, sitting at the lower edge of a plate in its colour: an Agent as its figure,
 * a chat without one (`tool`) as a screen with the tool's mark. Fills its parent.
 */
export function AgentFigure({
  agent,
  tool = "terminal",
  pose = "idle",
  className,
}: {
  agent?: AgentPortraitAgent | null;
  tool?: ConversationAgentBrand;
  pose?: AgentFigurePose;
  /** The plate's corners. */
  className?: string;
}) {
  const choices = useAgentAvatarChoices();
  const set = useAgentAvatarSet();
  const resolved = agent ? resolveAgentAvatar(choices, agent) : null;
  const plate = cn("flex size-full items-end justify-center overflow-hidden rounded-[10px]", className);
  if (resolved?.isCustomImage) {
    return (
      <span data-pose={pose} className={plate} style={{ backgroundColor: resolved.bg }}>
        <img
          src={resolved.src}
          alt=""
          draggable={false}
          className={cn(
            "block size-full object-cover select-none",
            pose === "working" && "odk-avatar-img-thinking",
            pose === "asking" && "odk-avatar-img-approval",
          )}
        />
      </span>
    );
  }
  if (agent && resolved && set.set === "glass") {
    const def = resolveGlassAvatar(set, agent);
    return (
      // The glass fills the plate's width; what is above and below the plate is cut off, and the
      // bar comes to lie at its lower edge
      <span
        data-pose={pose}
        className={cn(plate, "relative block")}
        style={{ backgroundColor: def.bg }}
      >
        <AgentGlass
          def={def}
          state={pose}
          className="absolute inset-x-0 top-1/2 -translate-y-[54%]"
        />
      </span>
    );
  }
  if (agent && resolved && set.set === "bloub") {
    const def = resolveBloubAvatar(set, agent);
    return (
      <span data-pose={pose} className={cn(plate, "relative block bg-muted/55")}>
        <AgentBloub
          def={def}
          state={pose}
          interactive={pose !== "working"}
          className="size-full bg-transparent"
        />
      </span>
    );
  }
  const parts = resolved ? buildAnimatedAgentAvatarParts(resolved.avatar.body) : null;
  return (
    <span
      data-pose={pose}
      className={cn(plate, !resolved && "bg-[#D9DBE0] dark:bg-[#4A4C52]")}
      style={resolved ? { backgroundColor: resolved.bg } : undefined}
    >
      <svg
        // The edge is the desk; a raised arm needs a little more room on top
        viewBox={pose === "asking" ? "0 -3.5 64 51.5" : "0 0 64 48"}
        preserveAspectRatio="xMidYMax meet"
        className={cn(
          "odk-figure-rise block h-[92%] w-full select-none",
          pose === "working" && "odk-avatar-thinking",
          pose === "asking" && "odk-avatar-approval",
        )}
      >
        {parts && pose === "asking" ? <RaisedArm /> : null}
        {parts ? (
          <g className="odk-avatar-head" dangerouslySetInnerHTML={parts.headHtml} />
        ) : (
          <Screen working={pose === "working"} tool={tool} />
        )}
        {parts && pose === "working" ? (
          <g transform="translate(0 -7)">
            <WorkingHands />
          </g>
        ) : null}
        {!parts && pose === "asking" ? <Bubble /> : null}
        {pose === "done" ? <Paper /> : null}
      </svg>
    </span>
  );
}

function RaisedArm() {
  return (
    <g className="odk-figure-arm">
      <path d="M44 45L53 31" stroke={INK} strokeWidth="7.5" strokeLinecap="round" />
      <rect
        x="49"
        y="19"
        width="10"
        height="12.5"
        rx="5"
        transform="rotate(14 54 25)"
        fill="#FFFFFF"
        stroke={INK}
        strokeWidth="3"
      />
    </g>
  );
}

function Bubble() {
  return (
    <g className="odk-figure-bubble">
      <path
        d="M45 1.5h10a5 5 0 0 1 5 5v7a5 5 0 0 1-5 5h-4l-5 5v-5h-1a5 5 0 0 1-5-5v-7a5 5 0 0 1 5-5z"
        fill="#FFFFFF"
        stroke={INK}
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path d="M50 6v4.5M50 14.2v.1" stroke={INK} strokeWidth="3" strokeLinecap="round" />
    </g>
  );
}

function Paper() {
  return (
    <g transform="rotate(7 50 36)">
      <rect
        x="40"
        y="23"
        width="18"
        height="23"
        rx="2.5"
        fill="#FFFFFF"
        stroke={INK}
        strokeWidth="3"
      />
      <path
        d="m44.5 33 3.2 3.2 5.8-6.2"
        fill="none"
        stroke={INK}
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  );
}

const MARKS: Record<ConversationAgentBrand, ReactNode> = {
  claude: (
    <g stroke="#EE9B7C" strokeWidth="3.6" strokeLinecap="round">
      {[0, 45, 90, 135].map((angle) => (
        <path key={angle} d="M32 19.5v19" transform={`rotate(${angle} 32 29)`} />
      ))}
    </g>
  ),
  codex: <Prompt colour="#FFFFFF" />,
  terminal: <Prompt colour="#FFFFFF" />,
  gemini: <Spark colour="#7DB1FF" />,
  antigravity: <Spark colour="#B79BFF" />,
};

function Prompt({ colour }: { colour: string }) {
  return (
    <g
      fill="none"
      stroke={colour}
      strokeWidth="4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="m22 22 7 7-7 7M34 36h8" />
    </g>
  );
}

function Spark({ colour }: { colour: string }) {
  return (
    <path
      d="M32 18q1.6 9.4 11 11-9.4 1.6-11 11-1.6-9.4-11-11 9.4-1.6 11-11z"
      fill={colour}
    />
  );
}

/** Nobody at the desk: only what runs there. */
function Screen({ working, tool }: { working: boolean; tool: ConversationAgentBrand }) {
  return (
    <>
      <rect x="8" y="10" width="48" height="38" rx="8" fill={INK} />
      <g className={working ? "odk-avatar-icon-working odk-figure-mark-working" : undefined}>
        {MARKS[tool]}
      </g>
    </>
  );
}
