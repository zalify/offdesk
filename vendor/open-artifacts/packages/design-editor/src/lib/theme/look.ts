/** Looks (the themes of an installed design system, read for color and type) and the slot names a reading uses. */

import type { FontFamily, TypeLook } from './analyze.ts';

export type ColorRole =
  | 'background'
  | 'surface'
  | 'text'
  | 'muted'
  | 'border'
  | 'accent'
  | 'accent-soft'
  | 'on-accent'
  | 'inverse'
  | 'on-inverse'
  | 'on-inverse-muted'
  | 'inverse-accent'
  | 'status'
  | 'other';

/** Every color role, in the order the Theme tab lists them. */
export const COLOR_ROLES = (
  'background surface text muted border accent accent-soft on-accent inverse on-inverse on-inverse-muted inverse-accent status other'.split(' ') as ColorRole[]
) as readonly ColorRole[];

export type TypeRole = 'display' | 'h1' | 'h2' | 'h3' | 'lead' | 'eyebrow' | 'body' | 'caption';
export const TYPE_ROLES: readonly TypeRole[] = ['display', 'h1', 'h2', 'h3', 'lead', 'eyebrow', 'body', 'caption'];
export const isHeadingRole = (role: string): boolean => role === 'display' || role === 'h1' || role === 'h2' || role === 'h3';

export type StatusMeaning = 'good' | 'warn' | 'bad' | 'info';
export type StatusPart = 'base' | 'soft' | 'text' | 'on';

export interface LookColor {
  name: string;
  value: string;
  role: ColorRole;
  rank: number;
  asText?: boolean;
  status?: { meaning: StatusMeaning; part: StatusPart };
  /** A data-series color. */
  series?: boolean;
}

export interface LookTheme {
  id: string;
  name: string;
  dark: boolean;
  colors: LookColor[];
}

export interface LookFamily extends FontFamily {
  stack: string;
}

export interface LookTypeStyle {
  name: string;
  group?: string;
  /** The style's group had no name of its own (`group` is the default). */
  ownGroupWord?: boolean;
  fontSize: number;
  lineHeight: number;
  fontWeight: number;
  letterSpacing: number;
  italic: boolean;
  textTransform?: string;
  family?: LookFamily;
}

export interface LookStyle {
  key: string;
  title: string;
  themes: LookTheme[];
  styles: LookTypeStyle[];
  headings: LookTypeStyle[];
  ladder: Partial<Record<TypeRole, LookTypeStyle>>;
  families: { heading?: LookFamily; body?: LookFamily };
}

/** An installed design system as a look. */
export interface Look {
  key: string;
  title: string;
  style: LookStyle;
  /** Font families the system ships files for. */
  shipped?: string[];
}

/** The look an artboard had before any was picked. */
export const ORIGINAL_LOOK = 'original';

/** A family as a plan writes it: with a fallback face from the stack. */
export interface PlanFamily extends FontFamily {
  backup?: string;
}

export interface TextValue extends Omit<TypeLook, 'family'> {
  family?: PlanFamily;
}

/** What an artboard remembers of one look: its slots' colors and text. */
export interface LookRecord {
  look: string;
  colors: Record<string, string>;
  text: Record<string, TextValue>;
  faces?: Record<string, PlanFamily>;
}

export function pickTheme(style: LookStyle, dark: boolean, id?: string): LookTheme | undefined {
  return style.themes.find((theme) => theme.id === id) ?? style.themes.find((theme) => theme.dark === dark) ?? style.themes[0];
}

export const withRole = (theme: LookTheme | undefined, role: ColorRole): LookColor[] => theme?.colors.filter((color) => color.role === role) ?? [];

export const MAX_PRIMARY_RANK = 5;
export const DEMOTED_RANK = 20;

export const primaryAccents = (theme: LookTheme | undefined): LookColor[] => withRole(theme, 'accent').filter((color) => color.rank < MAX_PRIMARY_RANK);

export const statusSlot = (color: LookColor): string | undefined =>
  color.status ? `status-${color.status.meaning}${color.status.part !== 'base' ? '-' + color.status.part : ''}` : undefined;

/* ---------------------------------- slots --------------------------------- */

/** A slot without its legibility suffix. */
export const altBase = (id: string): string => id.replace(/-alt\d*$/, '');

export const isAlt = (id: string): boolean => /-alt\d*$/.test(id);

const ROLE_SET = new Set<string>(COLOR_ROLES);

/** The role a color slot plays. */
export function slotRole(id: string): ColorRole {
  const base = id.replace(/^page-/, '').replace(/-alt\d*$/, '').replace(/-\d+$/, '');
  if (ROLE_SET.has(base)) return base as ColorRole;
  return base.startsWith('status-') ? 'status' : 'other';
}

export const TYPE_ROLE_SET = new Set<string>(TYPE_ROLES);

/** The role a text slot plays. */
export function textSlotRole(id: string): TypeRole {
  const base = id.replace(/-\d+$/, '');
  return TYPE_ROLE_SET.has(base) ? (base as TypeRole) : 'body';
}

export const INVERSE_FAMILY = new Set<ColorRole>(['inverse', 'on-inverse', 'on-inverse-muted', 'inverse-accent']);

/** Roles a use can play, by how it uses the color, most fitting first. */
export const PROP_ROLES: Record<'ground' | 'fill' | 'text' | 'line', readonly ColorRole[]> = {
  ground: ['background', 'surface', 'accent', 'inverse', 'accent-soft', 'status', 'text', 'other'],
  fill: ['surface', 'background', 'accent', 'accent-soft', 'border', 'inverse', 'status', 'muted', 'text', 'other'],
  text: ['text', 'muted', 'accent', 'on-accent', 'on-inverse', 'on-inverse-muted', 'inverse-accent', 'status', 'background', 'surface', 'other'],
  line: ['border', 'accent', 'muted', 'text', 'on-inverse-muted', 'inverse-accent', 'status', 'surface', 'other'],
};

/** Colors a theme uses without a role. */
export const OWN_SLOT = 'own';
