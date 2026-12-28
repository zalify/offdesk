import type {
  ColorId as BloubColorId,
  ExpressionId as BloubExpressionId,
  MaterialId as BloubMaterialId,
  ShapeId as BloubShapeId,
} from "@meowsora/bloub-react";
import { useQuery } from "@tanstack/react-query";

import { getSettings, updateSettings } from "./api";
import { agentAvatarByRole } from "./agentAvatars";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";

export type { BloubColorId, BloubExpressionId, BloubMaterialId, BloubShapeId };

/**
 * Agents can be drawn in more than one set of portraits. Changing the set changes every Agent at
 * once; inside a set each Agent is one of its characters, picked by hand or from its name and role.
 *
 * - `standin`: the dark figure behind a desk line (`lib/agentAvatars.ts`). Its picks stay in the
 *   `agent.avatars` setting, which the Hub and the CLI also write.
 * - `glass`: a piece of glass sitting behind the aluminium bar of the Offdesk mark.
 * - `bloub`: animated WebGL 2 AI-agent avatars powered by `@meowsora/bloub-react`.
 */
export type AgentAvatarSetId = "standin" | "glass" | "bloub";

export const AGENT_AVATAR_SETS: ReadonlyArray<{
  id: AgentAvatarSetId;
  labelZh: string;
  labelEn: string;
}> = [
  { id: "standin", labelZh: "工位小人", labelEn: "Desk figures" },
  { id: "glass", labelZh: "玻璃桌后", labelEn: "Glass at the desk" },
  { id: "bloub", labelZh: "灵动团子", labelEn: "Bloub" },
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
  return GLASS_AVATARS[stableNameHash(name) % GLASS_AVATARS.length];
}

// ---------------------------------------------------------------------------
// Bloub animated avatars (`@meowsora/bloub-react`)
// ---------------------------------------------------------------------------

export interface BloubShapeDef {
  id: BloubShapeId;
  labelZh: string;
  labelEn: string;
  defaultColor: BloubColorId;
  /** Ids of `standin` portraits whose line of work gets this shape automatically. */
  roles: readonly string[];
}

export const BLOUB_SHAPES: readonly BloubShapeDef[] = [
  { id: "cloud", labelZh: "云朵", labelEn: "Cloud", defaultColor: "blue", roles: ["dev"] },
  { id: "squircle", labelZh: "方圆", labelEn: "Squircle", defaultColor: "purple", roles: ["product"] },
  { id: "flower", labelZh: "花朵", labelEn: "Flower", defaultColor: "amber", roles: ["design", "marketing"] },
  { id: "octopus", labelZh: "章鱼", labelEn: "Octopus", defaultColor: "orange", roles: ["ops", "qa"] },
  { id: "ghost", labelZh: "幽灵", labelEn: "Ghost", defaultColor: "purple", roles: ["research", "night"] },
  { id: "hexagon", labelZh: "六边形", labelEn: "Hexagon", defaultColor: "turquoise", roles: ["data", "security"] },
  { id: "spark", labelZh: "星火", labelEn: "Spark", defaultColor: "red", roles: ["growth", "sales"] },
  { id: "droplet", labelZh: "水滴", labelEn: "Droplet", defaultColor: "turquoise", roles: ["writing", "translate"] },
  { id: "capsule", labelZh: "胶囊", labelEn: "Capsule", defaultColor: "pink", roles: ["support", "hr"] },
  { id: "diamond", labelZh: "菱形", labelEn: "Diamond", defaultColor: "green", roles: ["finance", "legal"] },
  { id: "circle", labelZh: "圆球", labelEn: "Circle", defaultColor: "ink", roles: ["intern", "schedule"] },
  { id: "triangle", labelZh: "三角", labelEn: "Triangle", defaultColor: "orange", roles: [] },
  { id: "pebble", labelZh: "鹅卵石", labelEn: "Pebble", defaultColor: "brown", roles: [] },
  { id: "pentagon", labelZh: "五边形", labelEn: "Pentagon", defaultColor: "pink", roles: [] },
];

export const BLOUB_MATERIALS: ReadonlyArray<{
  id: BloubMaterialId;
  labelZh: string;
  labelEn: string;
}> = [
  { id: "flat", labelZh: "扁平", labelEn: "Flat" },
  { id: "plush", labelZh: "毛绒", labelEn: "Plush" },
  { id: "sticker", labelZh: "贴纸", labelEn: "Sticker" },
  { id: "matrix", labelZh: "点阵", labelEn: "Matrix" },
];

export const BLOUB_COLORS: ReadonlyArray<{
  id: BloubColorId;
  labelZh: string;
  labelEn: string;
  light: string;
  dark: string;
}> = [
  { id: "ink", labelZh: "墨黑", labelEn: "Ink", light: "#111113", dark: "#F5F5F7" },
  { id: "blue", labelZh: "天蓝", labelEn: "Blue", light: "#1E86FC", dark: "#1F87FC" },
  { id: "purple", labelZh: "紫罗兰", labelEn: "Purple", light: "#905AFA", dark: "#935EFD" },
  { id: "orange", labelZh: "活力橙", labelEn: "Orange", light: "#FE6A10", dark: "#FD690D" },
  { id: "amber", labelZh: "琥珀黄", labelEn: "Amber", light: "#F69312", dark: "#F79411" },
  { id: "turquoise", labelZh: "青绿", labelEn: "Turquoise", light: "#15B8A3", dark: "#15BAA6" },
  { id: "green", labelZh: "翠绿", labelEn: "Green", light: "#13C16F", dark: "#13C16F" },
  { id: "red", labelZh: "绯红", labelEn: "Red", light: "#FB2C3F", dark: "#FE3342" },
  { id: "pink", labelZh: "桃粉", labelEn: "Pink", light: "#F93498", dark: "#FD369B" },
  { id: "brown", labelZh: "暖棕", labelEn: "Brown", light: "#A16C39", dark: "#A36E3A" },
  { id: "gray", labelZh: "云灰", labelEn: "Gray", light: "#959595", dark: "#777777" },
];

export const BLOUB_EXPRESSIONS: ReadonlyArray<{
  id: BloubExpressionId;
  labelZh: string;
  labelEn: string;
}> = [
  { id: "natural", labelZh: "自然", labelEn: "Natural" },
  { id: "focus", labelZh: "专注", labelEn: "Focus" },
  { id: "curious", labelZh: "好奇", labelEn: "Curious" },
  { id: "smile", labelZh: "微笑", labelEn: "Smile" },
  { id: "firm", labelZh: "坚定", labelEn: "Firm" },
  { id: "surprise", labelZh: "惊讶", labelEn: "Surprise" },
  { id: "unsure", labelZh: "疑惑", labelEn: "Unsure" },
  { id: "concern", labelZh: "担忧", labelEn: "Concern" },
  { id: "drowsy", labelZh: "困倦", labelEn: "Drowsy" },
];

export interface BloubAvatarPick {
  shape?: BloubShapeId;
  material?: BloubMaterialId;
  color?: BloubColorId;
  expression?: BloubExpressionId;
}

export interface BloubAvatarDef {
  shape: BloubShapeId;
  material: BloubMaterialId;
  color: BloubColorId;
  expression: BloubExpressionId;
}

/** Curated trio for the Appearance panel preview card. */
export const BLOUB_PREVIEW_SAMPLES: readonly BloubAvatarDef[] = [
  { shape: "cloud", material: "flat", color: "blue", expression: "natural" },
  { shape: "octopus", material: "plush", color: "orange", expression: "curious" },
  { shape: "ghost", material: "sticker", color: "purple", expression: "smile" },
];

const BLOUB_SHAPE_MAP = new Map(BLOUB_SHAPES.map((def) => [def.id, def]));
const BLOUB_MATERIAL_SET = new Set<string>(BLOUB_MATERIALS.map((m) => m.id));
const BLOUB_COLOR_MAP = new Map(BLOUB_COLORS.map((c) => [c.id, c]));
const BLOUB_EXPRESSION_SET = new Set<string>(BLOUB_EXPRESSIONS.map((e) => e.id));

export function isBloubShapeId(value: unknown): value is BloubShapeId {
  return typeof value === "string" && BLOUB_SHAPE_MAP.has(value as BloubShapeId);
}

export function isBloubMaterialId(value: unknown): value is BloubMaterialId {
  return typeof value === "string" && BLOUB_MATERIAL_SET.has(value);
}

export function isBloubColorId(value: unknown): value is BloubColorId {
  return typeof value === "string" && BLOUB_COLOR_MAP.has(value as BloubColorId);
}

export function isBloubExpressionId(value: unknown): value is BloubExpressionId {
  return typeof value === "string" && BLOUB_EXPRESSION_SET.has(value);
}

export function bloubColorSwatch(color: BloubColorId, theme: "light" | "dark"): string {
  const entry = BLOUB_COLOR_MAP.get(color) ?? BLOUB_COLORS[0];
  return theme === "dark" ? entry.dark : entry.light;
}

export function normalizeBloubPick(raw: unknown): BloubAvatarPick | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const pick: BloubAvatarPick = {};
  if (isBloubShapeId(rec.shape)) pick.shape = rec.shape;
  if (isBloubMaterialId(rec.material)) pick.material = rec.material;
  if (isBloubColorId(rec.color)) pick.color = rec.color;
  if (isBloubExpressionId(rec.expression)) pick.expression = rec.expression;
  return Object.keys(pick).length > 0 ? pick : null;
}

function stableNameHash(name: string): number {
  let hash = 0;
  for (const ch of name.trim().toLowerCase()) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  }
  return hash;
}

/**
 * The Bloub character an Agent gets when nobody picked one: shape by line of work (else a stable
 * pick from its name) paired with the active default material and natural expression.
 */
export function autoBloubAvatar(
  name: string,
  role?: string | null,
  defaultMaterial: BloubMaterialId = "flat",
): BloubAvatarDef {
  const work = agentAvatarByRole(name, role)?.id;
  const byWork = work ? BLOUB_SHAPES.find((def) => def.roles.includes(work)) : undefined;
  const shapeDef = byWork ?? BLOUB_SHAPES[stableNameHash(name) % BLOUB_SHAPES.length];
  // Vary the color stably when multiple agents share the same role (e.g. multiple dev agents).
  const colorPalette = BLOUB_COLORS;
  const color = byWork
    ? shapeDef.defaultColor
    : colorPalette[(stableNameHash(name) >>> 2) % colorPalette.length].id;
  return {
    shape: shapeDef.id,
    material: defaultMaterial,
    color,
    expression: "natural",
  };
}

/** Pick a fun random Bloub combination for the Shuffle button in the Agent profile dialog. */
export function randomBloubAvatarPick(
  currentMaterial?: BloubMaterialId,
): Required<BloubAvatarPick> {
  const pickOne = <T,>(items: readonly T[]): T =>
    items[Math.floor(Math.random() * items.length)]!;
  const shape = pickOne(BLOUB_SHAPES).id;
  const material = currentMaterial ?? pickOne(BLOUB_MATERIALS).id;
  const color = pickOne(BLOUB_COLORS).id;
  const expression = pickOne(BLOUB_EXPRESSIONS).id;
  return { shape, material, color, expression };
}

/**
 * Hub setting holding `{ set?: "glass" | "bloub", picks?: { [agentId]: glassId },
 * bloub?: { [agentId]: BloubAvatarPick }, bloubMaterial?: BloubMaterialId }`.
 * Absent: `standin`, nothing picked.
 */
export const AGENT_AVATAR_SET_SETTING = "agent.avatarSet";

export interface AgentAvatarSetChoice {
  set: AgentAvatarSetId;
  /** Glass characters picked by hand, per Agent id. */
  glass: Readonly<Record<string, string>>;
  /** Bloub character overrides picked by hand, per Agent id. */
  bloub: Readonly<Record<string, BloubAvatarPick>>;
  /** Default Bloub finish for Agents without an explicit material pick. */
  bloubMaterial: BloubMaterialId;
}

const DEFAULT: AgentAvatarSetChoice = {
  set: "standin",
  glass: {},
  bloub: {},
  bloubMaterial: "flat",
};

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
    const bloub: Record<string, BloubAvatarPick> = {};
    if (rec.bloub && typeof rec.bloub === "object" && !Array.isArray(rec.bloub)) {
      for (const [agentId, value] of Object.entries(rec.bloub)) {
        const normalized = normalizeBloubPick(value);
        if (normalized) bloub[agentId] = normalized;
      }
    }
    const bloubMaterial: BloubMaterialId = isBloubMaterialId(rec.bloubMaterial)
      ? rec.bloubMaterial
      : "flat";
    const set: AgentAvatarSetId =
      rec.set === "glass" ? "glass" : rec.set === "bloub" ? "bloub" : "standin";
    if (
      set === "standin" &&
      Object.keys(glass).length === 0 &&
      Object.keys(bloub).length === 0 &&
      bloubMaterial === "flat"
    ) {
      return DEFAULT;
    }
    return { set, glass, bloub, bloubMaterial };
  } catch {
    return DEFAULT;
  }
}

function serialize(choice: AgentAvatarSetChoice): string {
  const picks = Object.fromEntries(
    Object.entries(choice.glass).filter(([, id]) => GLASS_BY_ID.has(id)),
  );
  const bloub = Object.fromEntries(
    Object.entries(choice.bloub).flatMap(([agentId, value]) => {
      const normalized = normalizeBloubPick(value);
      return normalized ? [[agentId, normalized]] : [];
    }),
  );
  const hasPicks = Object.keys(picks).length > 0;
  const hasBloub = Object.keys(bloub).length > 0;
  const hasBloubMaterial = choice.bloubMaterial !== "flat";
  // Nothing to say: the setting is removed
  if (choice.set === "standin" && !hasPicks && !hasBloub && !hasBloubMaterial) return "";
  return JSON.stringify({
    ...(choice.set !== "standin" ? { set: choice.set } : {}),
    ...(hasPicks ? { picks } : {}),
    ...(hasBloub ? { bloub } : {}),
    ...(hasBloubMaterial ? { bloubMaterial: choice.bloubMaterial } : {}),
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

/** Which set every Agent is drawn in, and the characters picked by hand. */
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

/** The Bloub character to draw for an Agent: hand-picked fields layered over the automatic one. */
export function resolveBloubAvatar(
  choice: AgentAvatarSetChoice,
  agent: { id?: string | null; name: string; role?: string | null },
  /** A pick not saved yet: partial fields, or `null` for the automatic one. */
  preview?: BloubAvatarPick | null,
): BloubAvatarDef {
  const auto = autoBloubAvatar(agent.name, agent.role, choice.bloubMaterial);
  const picked = preview !== undefined ? preview : agent.id ? choice.bloub[agent.id] : null;
  if (!picked) return auto;
  const shape = isBloubShapeId(picked.shape) ? picked.shape : auto.shape;
  const shapeDef = BLOUB_SHAPE_MAP.get(shape);
  const color = isBloubColorId(picked.color)
    ? picked.color
    : picked.shape && shapeDef
      ? shapeDef.defaultColor
      : auto.color;
  return {
    shape,
    material: isBloubMaterialId(picked.material) ? picked.material : auto.material,
    color,
    expression: isBloubExpressionId(picked.expression) ? picked.expression : auto.expression,
  };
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

/** Pick (or with `null`, leave automatic) an Agent's Bloub character. */
export function saveBloubAvatarPick(
  agentId: string,
  pick: BloubAvatarPick | null,
): Promise<void> {
  return save((current) => {
    const bloub = { ...current.bloub };
    const normalized = normalizeBloubPick(pick);
    if (normalized) bloub[agentId] = normalized;
    else delete bloub[agentId];
    return { ...current, bloub };
  });
}

/** Change the default Bloub finish for all Agents without a per-agent material override. */
export function saveBloubDefaultMaterial(material: BloubMaterialId): Promise<void> {
  return save((current) => ({
    ...current,
    bloubMaterial: isBloubMaterialId(material) ? material : "flat",
  }));
}
