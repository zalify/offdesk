import { useQuery } from "@tanstack/react-query";

import { getSettings, updateSettings } from "./api";
import { agentAvatarById, autoAgentAvatar, type AgentAvatarDef } from "./agentAvatars";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";

/** Hub setting holding `{ [agentId]: avatarId }`, so a picked portrait follows every device. */
export const AGENT_AVATARS_SETTING = "agent.avatars";

export type AgentAvatarChoices = Record<string, string>;

const NONE: AgentAvatarChoices = {};

export function parseAgentAvatarChoices(raw: string | null | undefined): AgentAvatarChoices {
  if (!raw) return NONE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return NONE;
    const out: AgentAvatarChoices = {};
    for (const [agentId, avatarId] of Object.entries(parsed)) {
      if (typeof avatarId === "string" && agentAvatarById(avatarId)) out[agentId] = avatarId;
    }
    return out;
  } catch {
    return NONE;
  }
}

async function fetchChoices(): Promise<AgentAvatarChoices> {
  try {
    const { settings } = await getSettings();
    return parseAgentAvatarChoices(settings?.[AGENT_AVATARS_SETTING]);
  } catch {
    // No Hub settings here (signed out, or a host without them): everyone gets the automatic pick.
    return NONE;
  }
}

/** Portraits people picked by hand, per Agent id. Empty until the Hub answers. */
export function useAgentAvatarChoices(): AgentAvatarChoices {
  const query = useQuery(
    { queryKey: odkQueryKeys.hubAgentAvatars(), queryFn: fetchChoices, staleTime: 60_000 },
    odkQueryClient,
  );
  return query.data ?? NONE;
}

/** The portrait to draw for an Agent: the picked one, else the automatic one. */
export function resolveAgentAvatar(
  choices: AgentAvatarChoices,
  agent: { id?: string | null; name: string; role?: string | null },
): AgentAvatarDef {
  return (
    agentAvatarById(agent.id ? choices[agent.id] : null) ?? autoAgentAvatar(agent.name, agent.role)
  );
}

/** Save (or with `null`, clear) the portrait picked for an Agent. */
export async function saveAgentAvatarChoice(agentId: string, avatarId: string | null): Promise<void> {
  const current = await fetchChoices();
  const next: AgentAvatarChoices = { ...current };
  if (avatarId && agentAvatarById(avatarId)) next[agentId] = avatarId;
  else delete next[agentId];
  setSharedQueryData<AgentAvatarChoices>(odkQueryKeys.hubAgentAvatars(), next, NONE);
  await updateSettings({ [AGENT_AVATARS_SETTING]: JSON.stringify(next) });
}
