/**
 * The deck's text styles: its text elements grouped by what they look like
 * (role, typeface, face, size, line height, letter spacing, case), for the
 * Text styles section of the Theme tab. A change to a style changes every
 * element in it.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  familyList,
  matchTextStyle,
  readPx,
  TEXT_DEFAULTS,
  TEXT_STYLE_IDS,
  TEXT_STYLE_NAMES,
  type Slide,
  type SlideNode,
  type StyleMap,
  type TextStyleId,
} from '@openartifactsai/slides-core';
import { variantLabel } from './fonts.ts';

export type TextCase = 'none' | 'uppercase' | 'lowercase' | 'capitalize';

/** What a text element looks like. */
export interface TextLook {
  role: TextStyleId;
  /** The first family it renders in, as written ('' for the default). */
  family: string;
  fontWeight: number;
  italic: boolean;
  fontSize: number;
  lineHeight: number;
  /** In px. */
  letterSpacing: number;
  textTransform: TextCase;
}

/** One style of the deck: a look and how many elements wear it. */
export interface DeckTextStyle extends TextLook {
  /** `role`, then `role-2`, `role-3` for further styles of one role. */
  id: string;
  count: number;
}

type TextNode = Extract<SlideNode, { kind: 'text' }>;

const CASES: readonly TextCase[] = ['uppercase', 'lowercase', 'capitalize'];

/** The role a text element plays: its preset, else its tag (body for a paragraph). */
function roleOf(node: TextNode): TextStyleId {
  return matchTextStyle(node.tag, node.style) ?? (node.tag === 'p' ? 'body' : node.tag);
}

/** What a text element looks like, `family` being the one it inherits. */
export function lookOf(node: TextNode, family: string): TextLook {
  const base = TEXT_DEFAULTS[node.tag];
  const style = node.style;
  const fontSize = readPx(style['font-size']) ?? base.fontSize;
  const weight = Number.parseInt(style['font-weight'] ?? '', 10);
  const lineRaw = style['line-height'];
  const linePx = readPx(lineRaw);
  const line = linePx !== undefined ? linePx / fontSize : Number.parseFloat(lineRaw ?? '');
  const spacingRaw = style['letter-spacing'] ?? '';
  const em = /^(-?[\d.]+)em$/.exec(spacingRaw);
  const spacing = em ? Number(em[1]) * fontSize : (readPx(spacingRaw) ?? 0);
  const transform = CASES.find((c) => c === style['text-transform']) ?? 'none';
  return {
    role: roleOf(node),
    family,
    fontWeight: Number.isFinite(weight) ? weight : style['font-weight'] === 'bold' ? 700 : base.fontWeight,
    italic: style['font-style'] === 'italic',
    fontSize,
    lineHeight: Number.isFinite(line) && line > 0 ? Math.round(line * 100) / 100 : base.lineHeight,
    letterSpacing: Math.round(spacing * 100) / 100,
    textTransform: transform,
  };
}

const firstFamily = (value: string | undefined): string => (value ? (familyList(value)[0] ?? '') : '');

/** Visits every text element of a slide with the family it renders in. */
export function walkText(slide: Slide, visit: (node: TextNode, family: string) => void): void {
  const walk = (nodes: readonly SlideNode[], inherited: string): void => {
    for (const node of nodes) {
      const family = firstFamily(node.style['font-family']) || inherited;
      if (node.kind === 'box') walk(node.children, family);
      else if (node.kind === 'shape' && node.label) walk([node.label], family);
      else if (node.kind === 'text') visit(node, family);
    }
  };
  walk(slide.children, firstFamily(slide.style['font-family']));
}

const keyOf = (look: TextLook): string =>
  [look.role, look.family.toLowerCase(), look.fontWeight, look.italic, look.fontSize, look.lineHeight, look.letterSpacing, look.textTransform].join('|');

/** The key two elements share when they wear the same style. */
export const textStyleKey = keyOf;

/** The deck's styles, by role (in the menu's order), then larger first. */
export function deckTextStyles(slides: readonly Slide[]): (DeckTextStyle & { key: string; first: string })[] {
  // Editing the style changes its key and can move the row. Keep the opened controls on its first member.
  const found = new Map<string, TextLook & { count: number; first: string }>();
  for (const slide of slides) {
    let ordinal = 0;
    walkText(slide, (node, family) => {
      const first = `${slide.id}:${ordinal++}`;
      const look = lookOf(node, family);
      const key = keyOf(look);
      const had = found.get(key);
      if (had) had.count += 1;
      else found.set(key, { ...look, count: 1, first });
    });
  }
  const sorted = [...found].sort(([, a], [, b]) => TEXT_STYLE_IDS.indexOf(a.role) - TEXT_STYLE_IDS.indexOf(b.role) || b.fontSize - a.fontSize || b.count - a.count);
  const seen = new Map<TextStyleId, number>();
  return sorted.map(([key, look]) => {
    const n = (seen.get(look.role) ?? 0) + 1;
    seen.set(look.role, n);
    return { ...look, key, id: n === 1 ? look.role : `${look.role}-${n}` };
  });
}

const shown = (value: number): string => String(Math.round(value * 100) / 100);

/** A style's name: "Body", or "Body (2)" for the second style of a role. */
export function textStyleName(style: Pick<DeckTextStyle, 'role' | 'id'>): string {
  const number = /-(\d+)$/.exec(style.id)?.[1];
  const name = uiText(TEXT_STYLE_NAMES[style.role]);
  return number ? `${name} (${number})` : name;
}

/** "Semibold", "Bold italic". */
export const faceName = (style: Pick<TextLook, 'fontWeight' | 'italic'>): string => variantLabel({ weight: style.fontWeight, italic: style.italic });

const caseName = (value: TextCase): string => (value === 'uppercase' ? uiText('Uppercase') : value === 'lowercase' ? uiText('Lowercase') : value === 'capitalize' ? uiText('Capitalize') : uiText('As typed'));

/** What tells a style apart from others of its role, size and face, as few details as do it ([] when nothing like it). */
export function textStyleDetail(style: DeckTextStyle, all: readonly DeckTextStyle[], familyLabel: (family: string) => string): string[] {
  const alike = all.filter((other) => other.role === style.role && other.fontSize === style.fontSize && other.fontWeight === style.fontWeight && other.italic === style.italic);
  if (alike.length < 2) return [];
  const details: ((s: DeckTextStyle) => string)[] = [
    (s) => familyLabel(s.family),
    (s) => uiFormat`Line height ${shown(s.lineHeight)}`,
    (s) => uiFormat`Letter spacing ${shown(s.letterSpacing)} px`,
    (s) => caseName(s.textTransform),
  ];
  // The smallest set of details, earliest first, that no other alike style shares in full.
  const sets: number[][] = [];
  for (let mask = 1; mask < 1 << details.length; mask += 1) sets.push(details.map((_, i) => i).filter((i) => (mask & (1 << i)) !== 0));
  sets.sort((a, b) => a.length - b.length || a.join().localeCompare(b.join()));
  for (const set of sets) {
    const words = set.map((i) => details[i]!(style));
    if (alike.every((other) => other === style || set.some((i) => details[i]!(other) !== words[set.indexOf(i)]))) return words;
  }
  return [];
}

/** The style's screen-reader name: "Body (2), Regular, 32 px, Line height 1.6". */
export function textStyleTitle(style: DeckTextStyle, detail: readonly string[]): string {
  const base = uiFormat`${textStyleName(style)}, ${faceName(style)}, ${shown(style.fontSize)} px`;
  return detail.length > 0 ? `${base}, ${detail.join(', ')}` : base;
}

/** The style's summary: "Regular · 32 px", or its telling details and size. */
export function textStyleSummary(style: DeckTextStyle, detail: readonly string[]): string {
  return detail.length > 0 ? uiFormat`${detail.join(' \u00b7 ')} \u00b7 ${shown(style.fontSize)} px` : uiFormat`${faceName(style)} \u00b7 ${shown(style.fontSize)} px`;
}

/** The section's summary: "5 styles". */
export const textStylesCount = (count: number): string => (count === 1 ? uiText('1 style') : uiFormat`${count} styles`);

/** A change to a style. */
export type TextStylePatch = Partial<Pick<TextLook, 'fontWeight' | 'italic' | 'fontSize' | 'lineHeight' | 'letterSpacing'>> & { stack?: string };

/** The declarations a text element in a style takes for `patch`. */
export function patchedStyle(style: StyleMap, patch: TextStylePatch): StyleMap {
  const next: StyleMap = { ...style };
  if (patch.stack !== undefined) {
    if (patch.stack) next['font-family'] = patch.stack;
    else delete next['font-family'];
  }
  if (patch.fontWeight !== undefined) next['font-weight'] = String(patch.fontWeight);
  if (patch.italic !== undefined) {
    if (patch.italic) next['font-style'] = 'italic';
    else delete next['font-style'];
  }
  if (patch.fontSize !== undefined) next['font-size'] = `${shown(patch.fontSize)}px`;
  if (patch.lineHeight !== undefined) next['line-height'] = shown(patch.lineHeight);
  if (patch.letterSpacing !== undefined) {
    if (patch.letterSpacing === 0) delete next['letter-spacing'];
    else next['letter-spacing'] = `${shown(patch.letterSpacing)}px`;
  }
  return next;
}

/** The slide with every text element wearing the style `key` changed by `patch`; the same slide when none does. */
export function restyleText(slide: Slide, key: string, patch: TextStylePatch): Slide {
  let changed = false;
  const walk = (nodes: readonly SlideNode[], inherited: string): SlideNode[] =>
    nodes.map((node) => {
      const family = firstFamily(node.style['font-family']) || inherited;
      if (node.kind === 'box') {
        const children = walk(node.children, family);
        return children.every((child, i) => child === node.children[i]) ? node : { ...node, children };
      }
      if (node.kind === 'shape' && node.label) {
        const label = walk([node.label], family)[0] as typeof node.label;
        return label === node.label ? node : { ...node, label };
      }
      if (node.kind !== 'text' || keyOf(lookOf(node, family)) !== key) return node;
      changed = true;
      return { ...node, style: patchedStyle(node.style, patch) };
    });
  const children = walk(slide.children, firstFamily(slide.style['font-family']));
  return changed ? { ...slide, children } : slide;
}
