import { buildAnimatedAgentAvatarParts } from "@/lib/agentAvatars";
import { resolveAgentAvatar, useAgentAvatarChoices } from "@/lib/agentAvatarChoice";
import {
  resolveBloubAvatar,
  resolveGlassAvatar,
  useAgentAvatarSet,
  type AgentAvatarSetId,
  type BloubAvatarPick,
} from "@/lib/agentAvatarSets";
import { cn } from "@/lib/cn";
import { AgentBloub, type AgentBloubState } from "./AgentBloub.web";
import { AgentGlass } from "./AgentGlass.web";

export type AgentPortraitMood = "idle" | "thinking" | "approval" | "static";

export interface AgentPortraitAgent {
  id?: string | null;
  name: string;
  role?: string | null;
  status?: string | null;
  sleepState?: string | null;
  waitingCount?: number | null;
}

/**
 * Derive the portrait animation mood for an Agent.
 * - Explicit `mood` override always wins.
 * - Preview mode (avatar pickers) stays `"static"`.
 * - Approval/waiting takes precedence over thinking/working.
 */
export function resolveAgentPortraitMood(
  agent: Pick<AgentPortraitAgent, "status" | "sleepState" | "waitingCount">,
  options?: { isPreview?: boolean; mood?: AgentPortraitMood },
): AgentPortraitMood {
  if (options?.mood) return options.mood;
  if (options?.isPreview) return "static";
  if (agent.status === "waiting" || (agent.waitingCount ?? 0) > 0) {
    return "approval";
  }
  if (agent.status === "working" || agent.sleepState === "waking") {
    return "thinking";
  }
  return "idle";
}

/**
 * An Agent's portrait, in the set of portraits in use (`lib/agentAvatarSets.ts`): the one picked
 * for it, else one chosen from its name and role. A picture of its own is shown in every set.
 * Fills its parent, which sets the size and the corner radius (`overflow-hidden`).
 */
export function AgentPortrait({
  agent,
  mood,
  preview,
  previewBg,
  previewImageUrl,
  previewSet,
  previewGlass,
  previewBloub,
  interactive,
  className,
}: {
  agent: AgentPortraitAgent;
  /** Optional explicit animation mood override; otherwise derived from Agent status. */
  mood?: AgentPortraitMood;
  /** A portrait choice not saved yet: an avatar id, or `null` for the automatic one. */
  preview?: string | null;
  /** A background color choice not saved yet: a `#RRGGBB` hex, or `null` for automatic. */
  previewBg?: string | null;
  /** A custom avatar image data URL not saved yet, or `null` to preview without custom image. */
  previewImageUrl?: string | null;
  /** A set of portraits not saved yet. */
  previewSet?: AgentAvatarSetId;
  /** A glass character not saved yet: its id, or `null` for the automatic one. */
  previewGlass?: string | null;
  /** A Bloub character not saved yet: partial fields, or `null` for the automatic one. */
  previewBloub?: BloubAvatarPick | null;
  /** Enables interactive gaze tracking / gestures where supported (e.g. Bloub). */
  interactive?: boolean;
  className?: string;
}) {
  const choices = useAgentAvatarChoices();
  const set = useAgentAvatarSet();
  const resolved = resolveAgentAvatar(choices, agent, {
    ...(preview !== undefined ? { avatarId: preview } : {}),
    ...(previewBg !== undefined ? { bg: previewBg } : {}),
    ...(previewImageUrl !== undefined ? { imageUrl: previewImageUrl } : {}),
  });
  const isPreview =
    preview !== undefined ||
    previewBg !== undefined ||
    previewImageUrl !== undefined ||
    previewSet !== undefined ||
    previewGlass !== undefined ||
    previewBloub !== undefined;
  const effectiveMood = resolveAgentPortraitMood(agent, { isPreview, mood });
  const activeSet = previewSet ?? set.set;

  if (activeSet === "glass" && !resolved.isCustomImage) {
    return (
      <AgentGlass
        def={resolveGlassAvatar(set, agent, previewGlass)}
        state={
          effectiveMood === "thinking" ? "working" : effectiveMood === "approval" ? "asking" : "static"
        }
        className={className}
      />
    );
  }

  if (activeSet === "bloub" && !resolved.isCustomImage) {
    const isSleeping =
      agent.sleepState === "hibernated" || agent.sleepState === "sleeping";
    const bloubState: AgentBloubState =
      effectiveMood === "thinking"
        ? "working"
        : effectiveMood === "approval"
          ? "asking"
          : effectiveMood === "static"
            ? "static"
            : isSleeping
              ? "sleeping"
              : "idle";
    return (
      <AgentBloub
        def={resolveBloubAvatar(set, agent, previewBloub)}
        state={bloubState}
        interactive={interactive}
        className={className}
      />
    );
  }

  if (effectiveMood === "idle" || effectiveMood === "static") {
    return (
      <img
        src={resolved.src}
        alt=""
        aria-hidden="true"
        draggable={false}
        data-avatar={resolved.id}
        data-avatar-bg={resolved.bg}
        data-mood={effectiveMood}
        className={cn("block size-full select-none object-cover", className)}
      />
    );
  }

  const isThinking = effectiveMood === "thinking";

  if (resolved.isCustomImage) {
    return (
      <span
        data-avatar={resolved.id}
        data-avatar-bg={resolved.bg}
        data-mood={effectiveMood}
        className={cn("relative block size-full overflow-hidden select-none", className)}
      >
        <img
          src={resolved.src}
          alt=""
          aria-hidden="true"
          draggable={false}
          className={cn(
            "block size-full select-none object-cover",
            isThinking ? "odk-avatar-img-thinking" : "odk-avatar-img-approval",
          )}
        />
      </span>
    );
  }

  const parts = buildAnimatedAgentAvatarParts(resolved.avatar.body);
  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      data-avatar={resolved.id}
      data-avatar-bg={resolved.bg}
      data-mood={effectiveMood}
      className={cn(
        "odk-avatar-svg block size-full select-none",
        isThinking ? "odk-avatar-thinking" : "odk-avatar-approval",
        className,
      )}
    >
      <rect width="64" height="64" fill={resolved.bg} />
      <g className="odk-avatar-head" dangerouslySetInnerHTML={parts.headHtml} />
      {parts.desk ? (
        <g className="odk-avatar-desk" dangerouslySetInnerHTML={parts.deskHtml} />
      ) : null}
      {isThinking && parts.desk ? <WorkingHands /> : null}
    </svg>
  );
}

/** On the desk only while the Agent works, typing. */
export function WorkingHands() {
  return (
    <>
      {[13.5, 40.5].map((x) => (
        <rect
          key={x}
          className="odk-avatar-hand"
          x={x}
          y="47.5"
          width="10"
          height="7.5"
          rx="3.75"
          fill="#FFFFFF"
          stroke="#111113"
          strokeWidth="3"
        />
      ))}
    </>
  );
}
