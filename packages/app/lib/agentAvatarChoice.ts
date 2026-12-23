import { useQuery } from "@tanstack/react-query";

import { getSettings, updateSettings } from "./api";
import {
  agentAvatarById,
  agentAvatarSrc,
  autoAgentAvatar,
  autoAgentAvatarBg,
  normalizeAgentAvatarBg,
  type AgentAvatarDef,
} from "./agentAvatars";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";

/**
 * Hub setting holding `{ [agentId]: avatarId | { avatarId?: string; bg?: string } }`,
 * so picked portraits and background colors follow every device.
 */
export const AGENT_AVATARS_SETTING = "agent.avatars";

export interface AgentAvatarChoice {
  avatarId: string | null;
  bg: string | null;
}

export type AgentAvatarChoices = Record<string, AgentAvatarChoice>;

const NONE: AgentAvatarChoices = {};

export function parseAgentAvatarChoices(raw: string | null | undefined): AgentAvatarChoices {
  if (!raw) return NONE;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return NONE;
    const out: AgentAvatarChoices = {};
    for (const [agentId, entry] of Object.entries(parsed)) {
      if (typeof entry === "string") {
        if (agentAvatarById(entry)) out[agentId] = { avatarId: entry, bg: null };
      } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        const rec = entry as Record<string, unknown>;
        const avatarId =
          typeof rec.avatarId === "string" && agentAvatarById(rec.avatarId) ? rec.avatarId : null;
        const bg = normalizeAgentAvatarBg(typeof rec.bg === "string" ? rec.bg : null);
        if (avatarId || bg) out[agentId] = { avatarId, bg };
      }
    }
    return out;
  } catch {
    return NONE;
  }
}

function serializeAgentAvatarChoices(choices: AgentAvatarChoices): string {
  const wire: Record<string, string | { avatarId?: string; bg?: string }> = {};
  for (const [agentId, choice] of Object.entries(choices)) {
    const avatarId = choice.avatarId && agentAvatarById(choice.avatarId) ? choice.avatarId : null;
    const bg = normalizeAgentAvatarBg(choice.bg);
    if (!avatarId && !bg) continue;
    // Keep plain string format when only the portrait is picked so older clients still read it.
    if (avatarId && !bg) {
      wire[agentId] = avatarId;
    } else {
      wire[agentId] = { ...(avatarId ? { avatarId } : {}), ...(bg ? { bg } : {}) };
    }
  }
  return JSON.stringify(wire);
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

/** Portraits & background colors people picked by hand, per Agent id. */
export function useAgentAvatarChoices(): AgentAvatarChoices {
  const query = useQuery(
    { queryKey: odkQueryKeys.hubAgentAvatars(), queryFn: fetchChoices, staleTime: 60_000 },
    odkQueryClient,
  );
  return query.data ?? NONE;
}

export interface ResolvedAgentAvatar {
  id: string;
  avatar: AgentAvatarDef;
  bg: string;
  src: string;
}

/**
 * The portrait & background color to draw for an Agent:
 * - Portrait: hand-picked id, else automatic by name/role.
 * - Background color: hand-picked hex, else hashed stably from the Agent's name so
 *   multiple Agents with the same role (e.g. several dev Bots) stay visually distinct.
 */
export function resolveAgentAvatar(
  choices: AgentAvatarChoices,
  agent: { id?: string | null; name: string; role?: string | null },
  overrides?: { avatarId?: string | null; bg?: string | null },
): ResolvedAgentAvatar {
  const saved = agent.id ? choices[agent.id] : undefined;
  const pickedAvatarId =
    overrides && overrides.avatarId !== undefined ? overrides.avatarId : (saved?.avatarId ?? null);
  const pickedBg =
    overrides && overrides.bg !== undefined ? overrides.bg : (saved?.bg ?? null);

  const avatar = agentAvatarById(pickedAvatarId) ?? autoAgentAvatar(agent.name, agent.role);
  const bg = normalizeAgentAvatarBg(pickedBg) ?? autoAgentAvatarBg(agent.name);
  return {
    id: avatar.id,
    avatar,
    bg,
    src: agentAvatarSrc(avatar, bg),
  };
}

/** Save (or clear) the portrait and/or background color picked for an Agent. */
export async function saveAgentAvatarChoice(
  agentId: string,
  avatarId: string | null,
  bg: string | null = null,
): Promise<void> {
  const current = await fetchChoices();
  const next: AgentAvatarChoices = { ...current };
  const validAvatarId = avatarId && agentAvatarById(avatarId) ? avatarId : null;
  const validBg = normalizeAgentAvatarBg(bg);
  if (validAvatarId || validBg) {
    next[agentId] = { avatarId: validAvatarId, bg: validBg };
  } else {
    delete next[agentId];
  }
  setSharedQueryData<AgentAvatarChoices>(odkQueryKeys.hubAgentAvatars(), next, NONE);
  await updateSettings({ [AGENT_AVATARS_SETTING]: serializeAgentAvatarChoices(next) });
}
