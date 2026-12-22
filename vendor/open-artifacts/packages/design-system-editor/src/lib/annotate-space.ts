/**
 * The arithmetic of comment marks on the design system's pages, without the page (pure, so it is tested in
 * `node --test`): which page a space is, whether marks drawn in one space belong in another, which item marks are
 * about, and what the agent reads about an item.
 *
 * Every page of the left navigation (Overview, Colors, Typography, …, Components, Assets) is laid out one under the
 * other in one scrolling column, and the Files section shows in its place. Each page is a space of its own, in CSS
 * pixels from its top-left corner: `{kind: 'system', unit: 'px', width, at: {section: 'colors'}}`; the Files section's
 * space also names the file open in it (`at: {section: 'files', file: 'components/Button/README.md'}`). Marks
 * belong to the page and file they were drawn on, whatever the width now (the page reflows, the marks ride on their
 * item).
 */

import type { AnnotationBox, AnnotationSpace } from '@openartifactsai/editor-kit';
import type { SystemItem } from './comment-anchors.ts';

/** The spaces' kind: the agent reads `system pixels`. */
export const SYSTEM_SPACE = 'system';

/** A page of the system marks can be drawn on: a navigation section, and in Files the file open there. */
export interface MarksPage {
  section: string;
  /** The file open in the Files section (none: its Checks). */
  file?: string;
}

/** The space of a page `width` px wide. */
export function spaceOfPage(page: MarksPage, width: number): AnnotationSpace {
  return { kind: SYSTEM_SPACE, unit: 'px', width: Math.round(width), at: { section: page.section, ...(page.file ? { file: page.file } : {}) } };
}

/** The page a space is on, or `null` when it is not one of the system's. */
export function pageOfSpace(space: AnnotationSpace): MarksPage | null {
  const section = space.at?.section;
  if (space.kind !== SYSTEM_SPACE || space.unit !== 'px' || typeof section !== 'string' || !section) return null;
  const file = space.at?.file;
  return { section, ...(typeof file === 'string' && file ? { file } : {}) };
}

/** Two pages are the same: the same section, and in Files the same file. */
export function samePage(a: MarksPage | null, b: MarksPage | null): boolean {
  return !!a && !!b && a.section === b.section && (a.file ?? '') === (b.file ?? '');
}

/** Marks drawn in `a` belong where the page is in `b`: the same page and file, at any width. */
export function sameSystemSpace(a: AnnotationSpace, b: AnnotationSpace): boolean {
  return samePage(pageOfSpace(a), pageOfSpace(b));
}

/* -------------------------------------------------------------------------- */
/* Boxes                                                                       */
/* -------------------------------------------------------------------------- */

/** Slack (px) when a box is checked to hold the marks. */
const HOLD_SLACK = 2;
/** How closely the marks' box must match what an item shows (overlap over union) to be about it. */
export const AROUND_LEAST_MATCH = 0.4;

export const area = (box: AnnotationBox): number => Math.max(0, box.w) * Math.max(0, box.h);
export const holds = (outer: AnnotationBox, box: AnnotationBox, slack = HOLD_SLACK): boolean =>
  box.x >= outer.x - slack && box.y >= outer.y - slack && box.x + box.w <= outer.x + outer.w + slack && box.y + box.h <= outer.y + outer.h + slack;
export const meets = (a: AnnotationBox, b: AnnotationBox): boolean => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
export const grow = (box: AnnotationBox, by: number): AnnotationBox => ({ x: box.x - by, y: box.y - by, w: box.w + 2 * by, h: box.h + 2 * by });

/** How much two boxes overlap, over the area they take together (0 to 1). */
export function overlapShare(a: AnnotationBox, b: AnnotationBox): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const both = w * h;
  const all = area(a) + area(b) - both;
  return all > 0 ? both / all : 0;
}

/**
 * The item marks drawn round `box` are about: the smallest whose box holds them, or a smaller one whose box they
 * match (overlap over union at least 0.4: a box drawn round a card a little outside it), else the smallest one their
 * centre is in; `null` when their centre is on no item (the page they are on then holds them).
 */
export function holderOf<T extends { box: AnnotationBox }>(list: readonly T[], box: AnnotationBox): T | null {
  let holder: T | null = null;
  let around: { thing: T; share: number } | null = null;
  for (const thing of list) {
    if (area(thing.box) <= 0) continue;
    if (holds(thing.box, box) && (!holder || area(thing.box) < area(holder.box))) holder = thing;
    const share = overlapShare(box, thing.box);
    if (share >= AROUND_LEAST_MATCH && (!around || share > around.share)) around = { thing, share };
  }
  if (around && (!holder || area(around.thing.box) < area(holder.box))) return around.thing;
  if (holder) return holder;
  const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2, w: 0, h: 0 };
  let inside: T | null = null;
  for (const thing of list) if (area(thing.box) > 0 && holds(thing.box, centre, 0) && (!inside || area(thing.box) < area(inside.box))) inside = thing;
  return inside;
}

/* -------------------------------------------------------------------------- */
/* What the agent reads                                                        */
/* -------------------------------------------------------------------------- */

/** Labels as long as a target's may be. */
const LABEL_CHARS = 80;

const squash = (text: string | null | undefined): string => (text ?? '').replace(/\s+/g, ' ').trim();
/** Words cut to `max` characters with an ellipsis. */
export function cut(text: string | null | undefined, max = LABEL_CHARS): string {
  const chars = Array.from(squash(text));
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
}

/** What a token, a style, a component… shows, as the model knows it, for {@link itemTarget}. */
export interface ItemFacts {
  /** A token's value as shown (its first theme's, for a colour): `#2b2118`, `16px`. */
  value?: string;
  /** A text style's size, line height and weight: `16px / 24px · 400`. */
  style?: string;
  /** A component's group or subtitle; a section's first heading. */
  title?: string;
}

/**
 * An item as the agent finds it in the system's files: its id (a token by its family and name as `tokens.json` keeps
 * them, `color.ink`; a text style `type.styles.body`; a font family `type.families.serif`; a component by its
 * folder's name; an asset by its group and name; a brand-book section or a file by its path; a page by its section),
 * what it is, and a short label with the value it shows (`color.ink #2b2118`).
 */
export function itemTarget(item: SystemItem, facts: ItemFacts = {}): { id: string; kind: string; label: string } {
  const value = squash(facts.value);
  switch (item.kind) {
    case 'token': {
      const family = item.family ?? 'color';
      const id = family === 'type' ? `type.families.${item.name}` : `${family}.${item.name}`;
      return { id, kind: family === 'type' ? 'font family' : `${family} token`, label: cut(value ? `${id} ${value}` : id) };
    }
    case 'style': {
      const id = `type.styles.${item.name}`;
      return { id, kind: 'text style', label: cut(facts.style ? `${id} ${facts.style}` : id) };
    }
    case 'component':
      return { id: item.name, kind: 'component', label: cut(facts.title ? `${item.name} · ${facts.title}` : item.name) };
    case 'asset':
      return { id: item.name, kind: 'asset', label: cut(item.name) };
    case 'section':
      if (item.name.startsWith('assets/')) return { id: item.name, kind: 'asset group', label: cut(item.name.slice(7)) };
      return { id: item.name, kind: 'section', label: cut(facts.title ? `${item.name} · ${facts.title}` : item.name) };
    case 'file':
      return { id: item.name, kind: 'file', label: cut(item.name) };
    case 'cover':
      return { id: 'components/Cover/preview.html', kind: 'cover', label: 'Cover' };
    case 'page':
      return { id: item.name, kind: 'page', label: cut(facts.title ?? item.name) };
  }
}
