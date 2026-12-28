import { resolveAgentAvatar, useAgentAvatarChoices } from "@/lib/agentAvatarChoice";
import { resolveBloubAvatar, useAgentAvatarSet, type BloubAvatarPick } from "@/lib/agentAvatarSets";
import { cn } from "@/lib/cn";
import { AgentBloub, type AgentBloubState } from "./AgentBloub.web";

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
 * An Agent's portrait: the picture uploaded for it, else its Bloub character
 * (`lib/agentAvatarSets.ts`), picked by hand or from its name and role. Fills its parent, which
 * sets the size and the corner radius (`overflow-hidden`).
 */
export function AgentPortrait({
  agent,
  mood,
  previewImageUrl,
  previewBloub,
  interactive,
  className,
}: {
  agent: AgentPortraitAgent;
  /** Optional explicit animation mood override; otherwise derived from Agent status. */
  mood?: AgentPortraitMood;
  /** A custom avatar image data URL not saved yet, or `null` to preview without custom image. */
  previewImageUrl?: string | null;
  /** A character not saved yet: partial fields, or `null` for the automatic one. */
  previewBloub?: BloubAvatarPick | null;
  /** Enables gaze tracking and gestures. */
  interactive?: boolean;
  className?: string;
}) {
  const choices = useAgentAvatarChoices();
  const set = useAgentAvatarSet();
  const resolved = resolveAgentAvatar(
    choices,
    agent,
    previewImageUrl !== undefined ? { imageUrl: previewImageUrl } : undefined,
  );
  const isPreview = previewImageUrl !== undefined || previewBloub !== undefined;
  const effectiveMood = resolveAgentPortraitMood(agent, { isPreview, mood });

  if (!resolved.isCustomImage) {
    const isSleeping = agent.sleepState === "hibernated" || agent.sleepState === "sleeping";
    const state: AgentBloubState =
      effectiveMood === "thinking"
        ? "working"
        : effectiveMood === "approval"
          ? "asking"
          : isSleeping && effectiveMood === "idle"
            ? "sleeping"
            : // Only one that is being looked at (its profile) moves while it has nothing to do
              effectiveMood === "idle" && interactive
              ? "idle"
              : "static";
    return (
      <AgentBloub
        def={resolveBloubAvatar(
          set,
          agent,
          previewBloub,
          agent.id ? choices[agent.id]?.avatarId : null,
        )}
        state={state}
        interactive={interactive}
        className={className}
      />
    );
  }

  const moving = effectiveMood === "thinking" || effectiveMood === "approval";
  return (
    <span
      data-avatar={resolved.id}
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
          moving && (effectiveMood === "thinking" ? "odk-avatar-img-thinking" : "odk-avatar-img-approval"),
        )}
      />
    </span>
  );
}
