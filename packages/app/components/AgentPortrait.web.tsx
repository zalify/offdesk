import { resolveAgentAvatar, useAgentAvatarChoices } from "@/lib/agentAvatarChoice";
import { cn } from "@/lib/cn";

/**
 * An Agent's portrait: the one picked for it, else one chosen from its name and role,
 * paired with a per-Agent background color so Agents sharing a role stay distinct.
 * Fills its parent, which sets the size and the corner radius (`overflow-hidden`).
 */
export function AgentPortrait({
  agent,
  preview,
  previewBg,
  className,
}: {
  agent: { id?: string | null; name: string; role?: string | null };
  /** A portrait choice not saved yet: an avatar id, or `null` for the automatic one. */
  preview?: string | null;
  /** A background color choice not saved yet: a `#RRGGBB` hex, or `null` for automatic. */
  previewBg?: string | null;
  className?: string;
}) {
  const choices = useAgentAvatarChoices();
  const resolved = resolveAgentAvatar(choices, agent, {
    ...(preview !== undefined ? { avatarId: preview } : {}),
    ...(previewBg !== undefined ? { bg: previewBg } : {}),
  });
  return (
    <img
      src={resolved.src}
      alt=""
      aria-hidden="true"
      draggable={false}
      data-avatar={resolved.id}
      data-avatar-bg={resolved.bg}
      className={cn("block size-full select-none object-cover", className)}
    />
  );
}
