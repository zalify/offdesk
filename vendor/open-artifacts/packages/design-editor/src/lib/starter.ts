/**
 * The first artboard of an empty canvas, picked by size from the start
 * card: Desktop, Phone, Square or Letter, each with a heading, a line of
 * text and (most) a button or body text, ready to be typed over.
 */

import { uiText } from '../i18n/locale.ts';
import type { Canvas } from '@openartifactsai/design-core';
import { newBoardSource } from './frame.ts';
import { contrast, toHex } from './theme/color.ts';
import type { ColorRole, LookStyle, LookTheme } from './theme/look.ts';

export type StarterId = 'desktop' | 'phone' | 'square' | 'letter';

export interface StarterSize {
  id: StarterId;
  title: string;
  w: number;
  h: number;
  pad: number;
  heading: number;
  line: number;
  justify: 'center' | 'flex-start' | 'flex-end';
  button?: { size: number; align: 'flex-start' | 'stretch' };
  body?: number;
}

export const STARTER_SIZES: readonly StarterSize[] = [
  { id: 'desktop', title: 'Desktop', w: 1440, h: 1024, pad: 120, heading: 112, line: 36, justify: 'center', button: { size: 24, align: 'flex-start' } },
  { id: 'phone', title: 'Phone', w: 390, h: 844, pad: 32, heading: 48, line: 18, justify: 'flex-end', button: { size: 17, align: 'stretch' } },
  { id: 'square', title: 'Square', w: 1080, h: 1080, pad: 96, heading: 120, line: 40, justify: 'flex-end' },
  { id: 'letter', title: 'Letter', w: 816, h: 1056, pad: 96, heading: 56, line: 22, justify: 'flex-start', body: 18 },
];

export function starterSizes(blank: boolean): readonly StarterSize[] {
  if (!blank) return STARTER_SIZES;
  return STARTER_SIZES.map(size => size.id === 'desktop' ? { ...size, h: 900 } : size);
}

export const starterLabel = (size: StarterSize) => uiText(size.title);

export const STARTER_WORDS = {
  heading: 'Heading',
  line: 'A line of text',
  button: 'Button',
  body: 'Body text goes here. Use it for an introduction, a summary or the first paragraph of a longer piece. It wraps to the width of the page and grows as more words are added.',
} as const;

export const START_HEADING = uiText('Nothing here yet');
export const START_LINE = uiText('Choose a first artboard.');
/** The line when the canvas has design systems: each card adds the first artboard in one of them. */
export const START_SYSTEM_LINE = uiText('Choose a design system to add your first artboard.');
/** The card that adds the first artboard without a design system. */
export const PLAIN_CARD = uiText('Plain');

const FACE = 'system-ui, sans-serif';
const INK = '#141414';
const MUTED = '#6b6b6b';

/** The colors and faces a starter is drawn in. */
export interface StarterPaint {
  /** The page's color; null leaves the artboard's own. */
  ground: string | null;
  ink: string;
  muted: string;
  accent: string;
  onAccent: string;
  headingFace: string;
  headingWeight: number;
  face: string;
}

/** A starter without a design system. */
export const PLAIN_PAINT: StarterPaint = { ground: null, ink: INK, muted: MUTED, accent: INK, onAccent: '#ffffff', headingFace: FACE, headingWeight: 600, face: FACE };

const px = (value: number): string => `${Math.round(value)}px`;
const css = (style: Record<string, string | number>): string =>
  Object.entries(style)
    .map(([key, value]) => `${key}: ${value};`)
    .join(' ');
const tag = (name: string, style: Record<string, string | number>, words: string): string => `<${name} style="${css(style)}">${words}</${name}>`;

/** How a run of the starter's words is set: ink, face, weight, size, leading. */
const setIn = (ink: string, face: string, weight: number, size: number, leading: number | 'normal'): Record<string, string | number> => ({
  color: ink,
  'font-family': face,
  'font-weight': weight,
  'font-size': px(size),
  'line-height': leading,
});

/** The markup inside the artboard's root. */
export function starterContent(size: StarterSize, paint: StarterPaint = PLAIN_PAINT): string {
  const parts = [
    tag('h1', { ...setIn(paint.ink, paint.headingFace, paint.headingWeight, size.heading, 1.2), margin: 0 }, STARTER_WORDS.heading),
    tag('div', setIn(paint.muted, paint.face, 400, size.line, 1.35), STARTER_WORDS.line),
  ];
  if (size.button) {
    const button = size.button;
    parts.push(
      tag(
        'div',
        {
          'background-color': paint.accent,
          ...setIn(paint.onAccent, paint.face, 600, button.size, 'normal'),
          'text-align': 'center',
          'border-radius': '10px',
          padding: `${px(button.size * 0.8)} ${px(button.size * 1.5)}`,
          'margin-top': px(size.line * 0.9),
          'align-self': button.align,
        },
        STARTER_WORDS.button,
      ),
    );
  }
  if (size.body !== undefined) parts.push(tag('div', { ...setIn(paint.ink, paint.face, 400, size.body, 1.6), 'margin-top': px(size.line) }, STARTER_WORDS.body));
  const column: Record<string, string | number> = {
    'box-sizing': 'border-box',
    display: 'flex',
    'flex-direction': 'column',
    'justify-content': size.justify,
    gap: px(size.line * 0.3),
    height: '100%',
    padding: px(size.pad),
    'font-family': paint.face,
  };
  if (paint.ground) column['background-color'] = paint.ground;
  return `\n<div style="${css(column)}">\n  ${parts.join('\n  ')}\n</div>\n`;
}

export const starterSource = (size: StarterSize, paint: StarterPaint = PLAIN_PAINT): string =>
  newBoardSource({ title: size.title, width: size.w, height: size.h, content: starterContent(size, paint) });

/** A color of the theme with this role, the strongest first. */
const roleColor = (theme: LookTheme, role: ColorRole): string | undefined =>
  theme.colors
    .filter((color) => color.role === role)
    .sort((a, b) => a.rank - b.rank)
    .map((color) => toHex(color.value))
    .find((hex): hex is string => hex !== null);

/** A starter drawn in a design system's first theme and faces; null when it has no look. */
export function systemPaint(style: LookStyle | null | undefined): StarterPaint | null {
  const theme = style?.themes[0];
  if (!style || !theme) return null;
  const accent = roleColor(theme, 'accent') ?? PLAIN_PAINT.accent;
  // Words on the accent: the system's own on-accent color when it reads there, else black or white.
  const onAccent =
    theme.colors
      .filter((color) => color.role === 'on-accent')
      .sort((a, b) => a.rank - b.rank)
      .map((color) => toHex(color.value))
      .find((hex): hex is string => hex !== null && contrast(hex, accent) >= 3) ?? (contrast('#ffffff', accent) >= contrast('#141414', accent) ? '#ffffff' : '#141414');
  const weight = style.headings[0]?.fontWeight ?? style.ladder.h1?.fontWeight;
  return {
    ground: roleColor(theme, 'background') ?? '#ffffff',
    ink: roleColor(theme, 'text') ?? PLAIN_PAINT.ink,
    muted: roleColor(theme, 'muted') ?? PLAIN_PAINT.muted,
    accent,
    onAccent,
    headingFace: style.families.heading?.stack || PLAIN_PAINT.headingFace,
    headingWeight: weight !== undefined && weight >= 100 && weight <= 900 ? Math.round(weight) : PLAIN_PAINT.headingWeight,
    face: style.families.body?.stack || PLAIN_PAINT.face,
  };
}

/** Canvas entry keys a starter has; any other means it was changed. */
const STARTER_KEYS = new Set(['x', 'y', 'w', 'h', 'title', 'page']);

/**
 * Whether the canvas is still just the starter as it was added: one
 * artboard of its size and title, its file as written, nothing else on
 * the canvas and no second page.
 */
export function isUntouchedStarter(canvas: Canvas, source: string | null | undefined, started: { path: string; size: StarterSize; source: string }): boolean {
  const paths = Object.keys(canvas.boards);
  const entry = canvas.boards[started.path];
  if (paths.length !== 1 || !entry || canvas.cover !== undefined || Object.keys(canvas.notes).length > 0 || canvas.pages.length > 1) return false;
  if (entry.w !== started.size.w || entry.h !== started.size.h || entry.title !== started.size.title) return false;
  if (Object.entries(entry).some(([key, value]) => value !== undefined && !STARTER_KEYS.has(key))) return false;
  return source === started.source;
}
