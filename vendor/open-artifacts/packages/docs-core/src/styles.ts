import { WEB_FONT_SLUGS, isWebFont, webFontBySlug } from './web-fonts.ts';

/** Fonts installed on most computers, by the key a doc stores, with the name Word and CSS know them by. */
export const DEVICE_FONTS = {
  arial: { name: 'Arial', stack: "Arial, 'Helvetica Neue', Helvetica, sans-serif", family: 'sans' },
  courier: { name: 'Courier New', stack: "'Courier New', Courier, monospace", family: 'mono' },
  georgia: { name: 'Georgia', stack: "Georgia, 'Times New Roman', serif", family: 'serif' },
  helvetica: { name: 'Helvetica Neue', stack: "'Helvetica Neue', Helvetica, Arial, sans-serif", family: 'sans' },
  times: { name: 'Times New Roman', stack: "'Times New Roman', Times, serif", family: 'serif' },
  verdana: { name: 'Verdana', stack: 'Verdana, Geneva, sans-serif', family: 'sans' },
} as const satisfies Record<string, { name: string; stack: string; family: FontFamilyKind }>;

export type FontFamilyKind = 'serif' | 'sans' | 'mono';
export type DeviceFont = keyof typeof DEVICE_FONTS;
export type DocFont = FontFamilyKind | DeviceFont | (string & {});

export const FONT_KINDS: readonly FontFamilyKind[] = ['serif', 'sans', 'mono'];
export const DEVICE_FONT_KEYS = Object.keys(DEVICE_FONTS) as DeviceFont[];
export const DOC_FONTS: readonly DocFont[] = [...FONT_KINDS, ...DEVICE_FONT_KEYS, ...WEB_FONT_SLUGS];

export const isDeviceFont = (value: unknown): value is DeviceFont => typeof value === 'string' && Object.hasOwn(DEVICE_FONTS, value);
export const isDocFont = (value: unknown): value is DocFont =>
  isDeviceFont(value) || isWebFont(value) || (FONT_KINDS as readonly unknown[]).includes(value);

/** The broad kind a font belongs to: what stands in for it where only serif, sans and mono exist. */
export const fontKindOf = (font: DocFont): FontFamilyKind => {
  if (isDeviceFont(font)) return DEVICE_FONTS[font].family;
  const web = webFontBySlug(font);
  if (web) return web.family;
  return (FONT_KINDS as readonly string[]).includes(font) ? (font as FontFamilyKind) : 'sans';
};

/** A value outside what a style takes; `attr` names the attribute as the write spelled it. */
export class StyleError extends Error {
  /** The rule a refusal names. */
  readonly law = 'formatting_value';
  readonly attr: string;
  constructor(attr: string, takes: string) {
    super(`${attr} takes ${takes}`);
    this.attr = attr;
  }
}

// ---- character styles ------------------------------------------------------------------------------------------

/** The marks that carry a value, each with the attribute that holds it. */
export const STYLE_MARKS = { fontSize: 'size', fontFamily: 'font', baseline: 'shift' } as const;
export type StyleMark = keyof typeof STYLE_MARKS;
export const isStyleMark = (name: string): name is StyleMark => Object.hasOwn(STYLE_MARKS, name);

/** A point size as text: 1 to 400, whole or half points, written without padding ("11", "10.5"). */
export function isFontSize(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const points = Number(value);
  return Number.isInteger(points * 2) && points >= 1 && points <= 400 && String(points) === value;
}

export function styleMarkValue(mark: StyleMark, value: unknown): string {
  switch (mark) {
    case 'fontSize':
      if (isFontSize(value)) return value;
      throw new StyleError(STYLE_MARKS.fontSize, 'a value from "1" to "400" in half-point steps');
    case 'fontFamily':
      if (isDocFont(value)) return value;
      throw new StyleError(STYLE_MARKS.fontFamily, `one of ${listWords(['sans', 'serif', 'mono', ...DEVICE_FONT_KEYS], 'or')}`);
    case 'baseline':
      if (value === 'super' || value === 'sub') return value;
      throw new StyleError(STYLE_MARKS.baseline, 'super or sub');
  }
}

function listWords(words: readonly string[], last: string): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`;
}

// ---- block styles ----------------------------------------------------------------------------------------------

/** A measure's range, or the words a style takes; `stored` adds words the page writes that the agent can't set. */
type Rule = { range: readonly [number, number] } | { choices: readonly string[]; stored?: readonly string[] };

const PARAGRAPH_RULES = {
  indent: { range: [1, 360] },
  lineSpacing: { range: [50, 400] },
  spaceBefore: { range: [0, 200] },
  spaceAfter: { range: [0, 200] },
  align: { choices: ['left', 'center', 'right', 'justify'] },
} as const satisfies Record<string, Rule>;

const TABLE_RULES = {
  // `full` stretches a table across the page; only the page's table menu sets it.
  align: { choices: ['left', 'center', 'right'], stored: ['full'] },
  borders: { choices: ['none', 'horizontal'] },
} as const satisfies Record<string, Rule>;

export type ParagraphStyle = keyof typeof PARAGRAPH_RULES;
export type TableStyle = keyof typeof TABLE_RULES;
export type StyledBlock = 'paragraph' | 'table';

export const PARAGRAPH_STYLES = Object.keys(PARAGRAPH_RULES) as ParagraphStyle[];
export const TABLE_STYLES = Object.keys(TABLE_RULES) as TableStyle[];
export const isParagraphStyle = (key: string): key is ParagraphStyle => Object.hasOwn(PARAGRAPH_RULES, key);
export const isTableStyle = (key: string): key is TableStyle => Object.hasOwn(TABLE_RULES, key);

/** The styles a block of this type keeps. */
export const stylesOf = (type: StyledBlock): readonly (ParagraphStyle | TableStyle)[] => (type === 'paragraph' ? PARAGRAPH_STYLES : TABLE_STYLES);

/**
 * A block style's value as stored: a number for a measure, a word for a choice, null to take it off (an indent of 0
 * takes it off too). A value outside the rule is a StyleError; `stored` takes the words only the page writes too.
 */
export function blockStyleValue(type: StyledBlock, key: ParagraphStyle | TableStyle, value: unknown, stored = false): number | string | null {
  if (value === null || value === undefined || (key === 'indent' && value === 0)) return null;
  const rule: Rule | undefined = type === 'paragraph' ? (PARAGRAPH_RULES as Record<string, Rule>)[key] : (TABLE_RULES as Record<string, Rule>)[key];
  if (!rule) throw new StyleError(key, `nothing on a ${type}`);
  if ('range' in rule) {
    const [low, high] = rule.range;
    if (typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high) return value;
    throw new StyleError(key, `an integer from ${low} to ${high}, or null to clear it`);
  }
  if (typeof value === 'string' && (rule.choices.includes(value) || (stored && rule.stored?.includes(value)))) return value;
  throw new StyleError(key, `${rule.choices.join(' or ')}, or null to clear it`);
}

/** A stored block style read back: the value when it is one the rule takes, else undefined. */
export function storedBlockStyle(type: StyledBlock, key: ParagraphStyle | TableStyle, value: unknown): number | string | undefined {
  try {
    return blockStyleValue(type, key, value, true) ?? undefined;
  } catch {
    return undefined;
  }
}

/** The fills the page's table menu offers for a cell, in its order. */
export const CELL_FILLS = [
  { name: 'Gray', value: '#e0e0e0' },
  { name: 'Red', value: '#f9bebe' },
  { name: 'Orange', value: '#f7d9ca' },
  { name: 'Yellow', value: '#f9dca4' },
  { name: 'Green', value: '#caecc8' },
  { name: 'Teal', value: '#bfeee5' },
  { name: 'Blue', value: '#cce3fd' },
  { name: 'Purple', value: '#e4deff' },
  { name: 'Pink', value: '#fbd6e5' },
] as const;

/** Whether words on a `#rrggbb` fill read better light than dark: the fill is darker than the middle grey. */
export function lightTextOn(fill: string): boolean {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(fill);
  if (!match) return false;
  const [r, g, b] = match.slice(1).map(part => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (luminance + 0.05) / 0.05 < 1.05 / (luminance + 0.05);
}
