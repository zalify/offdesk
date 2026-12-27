import { useQuery } from "@tanstack/react-query";

import { getSettings, updateSettings } from "./api";
import { agentAvatarByRole } from "./agentAvatars";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";

/**
 * Agents can be drawn in more than one set of portraits. Changing the set changes every Agent at
 * once; inside a set each Agent is one of its characters, picked by hand or from its name and role.
 *
 * - `standin`: the dark figure behind a desk line (`lib/agentAvatars.ts`). Its picks stay in the
 *   `agent.avatars` setting, which the Hub and the CLI also write.
 * - `glass`: a piece of glass sitting behind the aluminium bar of the Offdesk mark.
 */
export type AgentAvatarSetId = "standin" | "glass";

export const AGENT_AVATAR_SETS: ReadonlyArray<{
  id: AgentAvatarSetId;
  labelZh: string;
  labelEn: string;
}> = [
  { id: "standin", labelZh: "工位小人", labelEn: "Desk figures" },
  { id: "glass", labelZh: "玻璃桌后", labelEn: "Glass at the desk" },
];

export interface GlassAvatarDef {
  id: string;
  labelZh: string;
  labelEn: string;
  /** The photographed glass on its backdrop, square. */
  src: string;
  /** The backdrop's colour, for what shows around the picture. */
  bg: string;
  /** The glass's own colour, for things made by this Agent (an output's cover). */
  tint: string;
  /** Where the eyes are on a 100 by 100 picture: centre x, centre y, half the gap between them. */
  eyes: readonly [number, number, number];
  /** The eyes' colour: light on coloured glass, dark on white. */
  ink: string;
  /** Ids of `standin` portraits whose line of work gets this character automatically. */
  roles: readonly string[];
}

const PICTURES = import.meta.glob<string>("../assets/agent-avatars/glass/*.jpg", {
  eager: true,
  query: "?url",
  import: "default",
});
const picture = (name: string): string =>
  Object.entries(PICTURES).find(([file]) => file.endsWith(`/${name}.jpg`))?.[1] ?? "";

/** The bar every glass character sits behind. */
export const GLASS_DESK_SRC = picture("desk");

const LIGHT = "#FFFAF0";
const DARK = "#17120E";

const GLASS: ReadonlyArray<Omit<GlassAvatarDef, "src">> = [
  { id: "sphere-blue", labelZh: "蓝球", labelEn: "Blue sphere", bg: "#A6C6E9", tint: "#2F5BE8", eyes: [50, 45, 10], ink: LIGHT, roles: ["dev"] },
  { id: "flower-yellow", labelZh: "黄花", labelEn: "Yellow flower", bg: "#ECCB6D", tint: "#F2CF2E", eyes: [50, 47, 10], ink: LIGHT, roles: ["design", "marketing"] },
  { id: "hexagon-amber", labelZh: "琥珀六角", labelEn: "Amber hexagon", bg: "#29432C", tint: "#C87A1C", eyes: [49.5, 46, 11], ink: LIGHT, roles: ["sales", "growth", "finance"] },
  { id: "egg-red", labelZh: "红蛋", labelEn: "Red egg", bg: "#E8C1C8", tint: "#C4222F", eyes: [50, 48, 8.5], ink: LIGHT, roles: ["data", "research"] },
  { id: "cube-cream", labelZh: "奶白方块", labelEn: "Cream cube", bg: "#9A342C", tint: "#EADCC2", eyes: [49, 44, 12], ink: DARK, roles: ["support", "hr", "legal"] },
  { id: "sphere-white", labelZh: "白球", labelEn: "White sphere", bg: "#212123", tint: "#D9D9DE", eyes: [49.5, 46, 11], ink: DARK, roles: ["intern", "night", "schedule"] },
  { id: "scallop-orange", labelZh: "橙花边", labelEn: "Orange scallop", bg: "#ECE0D5", tint: "#F26A1B", eyes: [49.5, 43, 12], ink: LIGHT, roles: ["writing", "translate"] },
  { id: "triangle-grey", labelZh: "灰三角", labelEn: "Grey triangle", bg: "#848E9B", tint: "#9AA3AD", eyes: [50, 55, 8.5], ink: LIGHT, roles: ["ops", "security", "qa"] },
  { id: "clover-violet", labelZh: "紫四叶", labelEn: "Violet clover", bg: "#D0C0E4", tint: "#7B45C9", eyes: [50, 43, 11], ink: LIGHT, roles: ["product"] },
];

export const GLASS_AVATARS: readonly GlassAvatarDef[] = GLASS.map((def) => ({
  ...def,
  src: picture(def.id),
}));

const GLASS_BY_ID = new Map(GLASS_AVATARS.map((def) => [def.id, def]));

export function glassAvatarById(id: string | null | undefined): GlassAvatarDef | null {
  return id ? (GLASS_BY_ID.get(id) ?? null) : null;
}

/**
 * The glass character an Agent gets when nobody picked one: by its line of work, else a stable
 * pick from its name, so the same Agent looks the same on every device.
 */
export function autoGlassAvatar(name: string, role?: string | null): GlassAvatarDef {
  const work = agentAvatarByRole(name, role)?.id;
  const byWork = work ? GLASS_AVATARS.find((def) => def.roles.includes(work)) : undefined;
  if (byWork) return byWork;
  let hash = 0;
  for (const ch of name.trim().toLowerCase()) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return GLASS_AVATARS[hash % GLASS_AVATARS.length];
}

/** Hub setting holding `{ set?: "glass", picks?: { [agentId]: glassId } }`. Absent: `standin`, nothing picked. */
export const AGENT_AVATAR_SET_SETTING = "agent.avatarSet";

export interface AgentAvatarSetChoice {
  set: AgentAvatarSetId;
  /** Glass characters picked by hand, per Agent id. */
  glass: Readonly<Record<string, string>>;
}

const DEFAULT: AgentAvatarSetChoice = { set: "standin", glass: {} };

export function parseAgentAvatarSet(raw: string | null | undefined): AgentAvatarSetChoice {
  if (!raw) return DEFAULT;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULT;
    const rec = parsed as Record<string, unknown>;
    const glass: Record<string, string> = {};
    if (rec.picks && typeof rec.picks === "object" && !Array.isArray(rec.picks)) {
      for (const [agentId, id] of Object.entries(rec.picks)) {
        if (typeof id === "string" && GLASS_BY_ID.has(id)) glass[agentId] = id;
      }
    }
    const set: AgentAvatarSetId = rec.set === "glass" ? "glass" : "standin";
    if (set === "standin" && Object.keys(glass).length === 0) return DEFAULT;
    return { set, glass };
  } catch {
    return DEFAULT;
  }
}

function serialize(choice: AgentAvatarSetChoice): string {
  const picks = Object.fromEntries(
    Object.entries(choice.glass).filter(([, id]) => GLASS_BY_ID.has(id)),
  );
  const hasPicks = Object.keys(picks).length > 0;
  // Nothing to say: the setting is removed
  if (choice.set === "standin" && !hasPicks) return "";
  return JSON.stringify({
    ...(choice.set === "glass" ? { set: "glass" } : {}),
    ...(hasPicks ? { picks } : {}),
  });
}

async function fetchSet(): Promise<AgentAvatarSetChoice> {
  try {
    const { settings } = await getSettings();
    return parseAgentAvatarSet(settings?.[AGENT_AVATAR_SET_SETTING]);
  } catch {
    // No Hub settings here (signed out, or a host without them)
    return DEFAULT;
  }
}

/** The set from settings already read at the start, so the first paint draws the right one. */
export function seedAgentAvatarSet(settings: Record<string, string> | null | undefined): void {
  setSharedQueryData<AgentAvatarSetChoice>(
    odkQueryKeys.hubAgentAvatarSet(),
    parseAgentAvatarSet(settings?.[AGENT_AVATAR_SET_SETTING]),
    DEFAULT,
  );
}

/** Which set every Agent is drawn in, and the glass characters picked by hand. */
export function useAgentAvatarSet(): AgentAvatarSetChoice {
  const query = useQuery(
    { queryKey: odkQueryKeys.hubAgentAvatarSet(), queryFn: fetchSet, staleTime: 60_000 },
    odkQueryClient,
  );
  return query.data ?? DEFAULT;
}

/** The glass character to draw for an Agent: the one picked for it, else the automatic one. */
export function resolveGlassAvatar(
  choice: AgentAvatarSetChoice,
  agent: { id?: string | null; name: string; role?: string | null },
  /** A pick not saved yet: an id, or `null` for the automatic one. */
  preview?: string | null,
): GlassAvatarDef {
  const picked = preview !== undefined ? preview : agent.id ? choice.glass[agent.id] : null;
  return glassAvatarById(picked) ?? autoGlassAvatar(agent.name, agent.role);
}

async function save(change: (current: AgentAvatarSetChoice) => AgentAvatarSetChoice): Promise<void> {
  const next = change(await fetchSet());
  setSharedQueryData<AgentAvatarSetChoice>(odkQueryKeys.hubAgentAvatarSet(), next, DEFAULT);
  await updateSettings({ [AGENT_AVATAR_SET_SETTING]: serialize(next) });
}

/** Draw every Agent in another set. */
export function saveAgentAvatarSet(set: AgentAvatarSetId): Promise<void> {
  return save((current) => ({ ...current, set }));
}

/** Pick (or with `null`, leave automatic) an Agent's glass character. */
export function saveGlassAvatarPick(agentId: string, id: string | null): Promise<void> {
  return save((current) => {
    const glass = { ...current.glass };
    if (id && GLASS_BY_ID.has(id)) glass[agentId] = id;
    else delete glass[agentId];
    return { ...current, glass };
  });
}
