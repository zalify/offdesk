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
 * Every Agent is drawn as a Bloub character: an animated WebGL 2 avatar from
 * `@meowsora/bloub-react`. Each Agent is one of them, picked by hand or from its name and role.
 * A picture someone uploaded for an Agent (`lib/agentAvatarChoice.ts`) is shown instead of it.
 */

export interface BloubShapeDef {
  id: BloubShapeId;
  labelZh: string;
  labelEn: string;
  defaultColor: BloubColorId;
  /** Lines of work (ids in `lib/agentAvatars.ts`) that get this shape automatically. */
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
  /** A line of work picked by hand (`offdesk bot set --avatar`), which wins over the guess. */
  pickedWork?: string | null,
): BloubAvatarDef {
  const work = pickedWork || agentAvatarByRole(name, role)?.id;
  const byWork = work ? BLOUB_SHAPES.find((def) => def.roles.includes(work)) : undefined;
  const shapeDef = byWork ?? BLOUB_SHAPES[stableNameHash(name) % BLOUB_SHAPES.length];
  // The shape says the line of work; the colour comes from the name, so several Agents of one
  // line (three developers) are told apart at a glance. Grey is left out: it reads as switched off.
  const palette = BLOUB_COLORS.filter((entry) => entry.id !== "gray");
  const color = palette[(stableNameHash(name) >>> 2) % palette.length]!.id;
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
 * Hub setting holding `{ bloub?: { [agentId]: BloubAvatarPick }, bloubMaterial?: BloubMaterialId }`.
 * Absent: nothing picked. What earlier versions kept beside these (which set of portraits, and
 * the picks of a set that is gone) is not read, and is dropped at the next save.
 */
export const AGENT_AVATAR_SET_SETTING = "agent.avatarSet";

export interface AgentAvatarSetChoice {
  /** Characters picked by hand, per Agent id. */
  bloub: Readonly<Record<string, BloubAvatarPick>>;
  /** Default finish for Agents without a material of their own. */
  bloubMaterial: BloubMaterialId;
}

const DEFAULT: AgentAvatarSetChoice = { bloub: {}, bloubMaterial: "flat" };

export function parseAgentAvatarSet(raw: string | null | undefined): AgentAvatarSetChoice {
  if (!raw) return DEFAULT;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULT;
    const rec = parsed as Record<string, unknown>;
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
    if (Object.keys(bloub).length === 0 && bloubMaterial === "flat") return DEFAULT;
    return { bloub, bloubMaterial };
  } catch {
    return DEFAULT;
  }
}

function serialize(choice: AgentAvatarSetChoice): string {
  const bloub = Object.fromEntries(
    Object.entries(choice.bloub).flatMap(([agentId, value]) => {
      const normalized = normalizeBloubPick(value);
      return normalized ? [[agentId, normalized]] : [];
    }),
  );
  const hasBloub = Object.keys(bloub).length > 0;
  const hasBloubMaterial = choice.bloubMaterial !== "flat";
  // Nothing to say: the setting is removed
  if (!hasBloub && !hasBloubMaterial) return "";
  return JSON.stringify({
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

/** The picks from settings already read at the start, so the first paint draws the right ones. */
export function seedAgentAvatarSet(settings: Record<string, string> | null | undefined): void {
  setSharedQueryData<AgentAvatarSetChoice>(
    odkQueryKeys.hubAgentAvatarSet(),
    parseAgentAvatarSet(settings?.[AGENT_AVATAR_SET_SETTING]),
    DEFAULT,
  );
}

/** The characters picked by hand, and the default finish. */
export function useAgentAvatarSet(): AgentAvatarSetChoice {
  const query = useQuery(
    { queryKey: odkQueryKeys.hubAgentAvatarSet(), queryFn: fetchSet, staleTime: 60_000 },
    odkQueryClient,
  );
  return query.data ?? DEFAULT;
}

/** The Bloub character to draw for an Agent: hand-picked fields layered over the automatic one. */
export function resolveBloubAvatar(
  choice: AgentAvatarSetChoice,
  agent: { id?: string | null; name: string; role?: string | null },
  /** A pick not saved yet: partial fields, or `null` for the automatic one. */
  preview?: BloubAvatarPick | null,
  /** A line of work picked by hand for this Agent, see `autoBloubAvatar`. */
  pickedWork?: string | null,
): BloubAvatarDef {
  const auto = autoBloubAvatar(agent.name, agent.role, choice.bloubMaterial, pickedWork);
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
