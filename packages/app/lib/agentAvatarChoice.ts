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
 * Hub setting holding `{ [agentId]: avatarId | { avatarId?: string; bg?: string; imageUrl?: string } }`,
 * so picked portraits, background colors, and custom uploaded images follow every device.
 */
export const AGENT_AVATARS_SETTING = "agent.avatars";

const SAFE_AVATAR_IMAGE_RE =
  /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

export function normalizeAgentAvatarImageUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 700 * 1024) return null;
  return SAFE_AVATAR_IMAGE_RE.test(trimmed) ? trimmed : null;
}

export interface AgentAvatarChoice {
  avatarId: string | null;
  bg: string | null;
  imageUrl?: string | null;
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
        const imageUrl = normalizeAgentAvatarImageUrl(
          typeof rec.imageUrl === "string" ? rec.imageUrl : null,
        );
        if (avatarId || bg || imageUrl) {
          out[agentId] = {
            avatarId,
            bg,
            ...(imageUrl ? { imageUrl } : {}),
          };
        }
      }
    }
    return out;
  } catch {
    return NONE;
  }
}

function serializeAgentAvatarChoices(choices: AgentAvatarChoices): string {
  const wire: Record<string, string | { avatarId?: string; bg?: string; imageUrl?: string }> = {};
  for (const [agentId, choice] of Object.entries(choices)) {
    const avatarId = choice.avatarId && agentAvatarById(choice.avatarId) ? choice.avatarId : null;
    const bg = normalizeAgentAvatarBg(choice.bg);
    const imageUrl = normalizeAgentAvatarImageUrl(choice.imageUrl);
    if (!avatarId && !bg && !imageUrl) continue;
    // Keep plain string format when only the portrait is picked so older clients still read it.
    if (avatarId && !bg && !imageUrl) {
      wire[agentId] = avatarId;
    } else {
      wire[agentId] = {
        ...(avatarId ? { avatarId } : {}),
        ...(bg ? { bg } : {}),
        ...(imageUrl ? { imageUrl } : {}),
      };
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

/**
 * The portraits from settings already read at the start, so the message list's first paint has
 * them instead of asking once it is drawn and changing colors.
 */
export function seedAgentAvatarChoices(
  settings: Record<string, string> | null | undefined,
): void {
  setSharedQueryData<AgentAvatarChoices>(
    odkQueryKeys.hubAgentAvatars(),
    parseAgentAvatarChoices(settings?.[AGENT_AVATARS_SETTING]),
    NONE,
  );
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
  isCustomImage?: boolean;
}

/**
 * The portrait & background color to draw for an Agent:
 * - Custom image: uploaded or self-generated data URL, if present.
 * - Portrait: hand-picked id, else automatic by name/role.
 * - Background color: hand-picked hex, else hashed stably from the Agent's name so
 *   multiple Agents with the same role (e.g. several dev Bots) stay visually distinct.
 */
export function resolveAgentAvatar(
  choices: AgentAvatarChoices,
  agent: { id?: string | null; name: string; role?: string | null },
  overrides?: { avatarId?: string | null; bg?: string | null; imageUrl?: string | null },
): ResolvedAgentAvatar {
  const saved = agent.id ? choices[agent.id] : undefined;
  const pickedAvatarId =
    overrides && overrides.avatarId !== undefined ? overrides.avatarId : (saved?.avatarId ?? null);
  const pickedBg =
    overrides && overrides.bg !== undefined ? overrides.bg : (saved?.bg ?? null);
  const pickedImageUrl =
    overrides && overrides.imageUrl !== undefined
      ? normalizeAgentAvatarImageUrl(overrides.imageUrl)
      : normalizeAgentAvatarImageUrl(saved?.imageUrl);

  const avatar = agentAvatarById(pickedAvatarId) ?? autoAgentAvatar(agent.name, agent.role);
  const bg = normalizeAgentAvatarBg(pickedBg) ?? autoAgentAvatarBg(agent.name);
  if (pickedImageUrl) {
    return {
      id: "custom",
      avatar,
      bg,
      src: pickedImageUrl,
      isCustomImage: true,
    };
  }
  return {
    id: avatar.id,
    avatar,
    bg,
    src: agentAvatarSrc(avatar, bg),
  };
}

/** Save (or clear) the portrait, background color, and/or custom image picked for an Agent. */
export async function saveAgentAvatarChoice(
  agentId: string,
  avatarId: string | null,
  bg: string | null = null,
  imageUrl?: string | null,
): Promise<void> {
  const current = await fetchChoices();
  const next: AgentAvatarChoices = { ...current };
  const validAvatarId = avatarId && agentAvatarById(avatarId) ? avatarId : null;
  const validBg = normalizeAgentAvatarBg(bg);
  const validImageUrl =
    imageUrl === undefined
      ? normalizeAgentAvatarImageUrl(current[agentId]?.imageUrl)
      : normalizeAgentAvatarImageUrl(imageUrl);
  if (validAvatarId || validBg || validImageUrl) {
    next[agentId] = {
      avatarId: validAvatarId,
      bg: validBg,
      ...(validImageUrl ? { imageUrl: validImageUrl } : {}),
    };
  } else {
    delete next[agentId];
  }
  setSharedQueryData<AgentAvatarChoices>(odkQueryKeys.hubAgentAvatars(), next, NONE);
  await updateSettings({ [AGENT_AVATARS_SETTING]: serializeAgentAvatarChoices(next) });
}
