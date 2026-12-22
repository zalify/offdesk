import { resolveAgentAvatar, useAgentAvatarChoices } from "@/lib/agentAvatarChoice";
import { agentAvatarById, autoAgentAvatar } from "@/lib/agentAvatars";
import { cn } from "@/lib/cn";

/**
 * An Agent's portrait: the one picked for it, else one chosen from its name and role.
 * Fills its parent, which sets the size and the corner radius (`overflow-hidden`).
 */
export function AgentPortrait({
  agent,
  preview,
  className,
}: {
  agent: { id?: string | null; name: string; role?: string | null };
  /** A choice not saved yet: an avatar id, or `null` for the automatic one. */
  preview?: string | null;
  className?: string;
}) {
  const choices = useAgentAvatarChoices();
  const avatar =
    preview === undefined
      ? resolveAgentAvatar(choices, agent)
      : (agentAvatarById(preview) ?? autoAgentAvatar(agent.name, agent.role));
  return (
    <img
      src={avatar.src}
      alt=""
      aria-hidden="true"
      draggable={false}
      data-avatar={avatar.id}
      className={cn("block size-full select-none object-cover", className)}
    />
  );
}
