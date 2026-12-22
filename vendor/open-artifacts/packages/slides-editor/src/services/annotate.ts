/**
 * Drawing on a slide in comment mode: the Slides surface of the shared annotation tools (`@openartifactsai/editor-kit`,
 * annotate/surface.ts), and the place every Slides comment records for the agent.
 *
 * Marks are kept in slide pixels (1920 wide, or the deck's own width), on the slide on stage: the space is
 * `{kind: 'slide', unit: 'px', width, height, at: {slide: <id>, index: <its place from 1>}}`. The comment layer the
 * marks are drawn on fills the slide's box on stage, so the camera is the stage's scale. The stage registers itself
 * here ({@link setAnnotateStage}) while a slide is on it; in the grid, the canvas or while presenting there is no
 * space and the tools wait.
 */

import { contextId, nodeAt, nodeLabel, nodeText, resolveContextId, SLIDE_HEIGHT, SLIDE_WIDTH, type NodePath, type Slide, type SlideNode } from '@openartifactsai/slides-core';
import type { AnnotateSurface, AnnotationBox, AnnotationSpace, AnnotationTarget, CommentPlace } from '@openartifactsai/editor-kit';
import { makeAnchor, type SlideAnchor } from '../lib/comment-anchor.ts';
import { deckOrder, useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { elementOf, measure } from '../components/stage/geometry.ts';
import { selectableElements } from './commands.ts';
import { resolveSrc } from './session.ts';
import { slideAreaPicture } from './snapshot.ts';

/** The slide on stage as the comment layer shows it. */
export interface AnnotateStage {
  slideId: string;
  /** The rendered slide (`[data-open-artifacts-slide]`). */
  root: HTMLElement;
  /** Screen pixels per slide pixel. */
  scale: number;
}

let stage: (() => AnnotateStage | null) | null = null;

/** The stage registers how to read the slide it shows (`null` once it shows none). */
export function setAnnotateStage(read: (() => AnnotateStage | null) | null): void {
  stage = read;
}

/** Element names and labels, as long as a comment label's. */
const LABEL_CHARS = 40;
/** An element holds marks "clearly" when it is no bigger than this share of the slide (not a backdrop). */
const HOLDER_MOST_SHARE = 0.6;
/** Slack (slide px) when an element's box is checked to hold the marks. */
const HOLD_SLACK = 2;
/** How closely the marks' box must match what an element shows (overlap over union) to be about that element. */
const AROUND_LEAST_MATCH = 0.4;

/** The slide on stage, when the one-slide stage is up and shows the slide the stage registered. */
function onStage(): { stage: AnnotateStage; slide: Slide } | null {
  const read = stage?.() ?? null;
  if (!read || !read.root.isConnected) return null;
  const view = useView.getState();
  if (!(view.mode === 'edit' || view.canvasEdit) || view.current !== read.slideId) return null;
  const slide = useDeck.getState().slides[read.slideId]?.slide;
  return slide ? { stage: read, slide } : null;
}

/** A slide's place in the deck, from 1 (0 when it is gone). */
const slideNumber = (id: string): number => deckOrder(useDeck.getState()).indexOf(id) + 1;

/** The space of a slide: its pixels, and which slide. */
export function slideSpace(slideId: string): AnnotationSpace {
  return { kind: 'slide', unit: 'px', width: SLIDE_WIDTH, height: SLIDE_HEIGHT, at: { slide: slideId, index: slideNumber(slideId) } };
}

/** What a thing on a slide is called for the agent: its words for text, else its kind's name. */
function labelOf(node: SlideNode): string {
  const words = nodeText(node).replace(/\s+/g, ' ').trim();
  const text = Array.from(words);
  if (text.length > 0) return text.length > LABEL_CHARS ? `${text.slice(0, LABEL_CHARS - 1).join('')}…` : words;
  return nodeLabel(node, LABEL_CHARS);
}

const round = (value: number): number => Math.round(value * 10) / 10;

/**
 * What an element shows, in slide px: for text, the box of its words (a heading's box is often the slide's width, while
 * a person rings the words); else its box.
 */
function shownBox(root: HTMLElement, el: Element, scale: number): AnnotationBox {
  const box = measure(root, el, scale);
  if (!el.textContent?.trim()) return box;
  const range = el.ownerDocument.createRange();
  range.selectNodeContents(el);
  const words = range.getBoundingClientRect();
  if (words.width <= 0 || words.height <= 0) return box;
  const base = root.getBoundingClientRect();
  const x = Math.max(box.x, (words.left - base.left) / scale);
  const y = Math.max(box.y, (words.top - base.top) / scale);
  const right = Math.min(box.x + box.w, (words.right - base.left) / scale);
  const bottom = Math.min(box.y + box.h, (words.bottom - base.top) / scale);
  return right > x && bottom > y ? { x, y, w: right - x, h: bottom - y } : box;
}

/** How much two boxes overlap, over the area they take together (0 to 1). */
function match(a: AnnotationBox, b: readonly [number, number, number, number]): number {
  const w = Math.max(0, Math.min(a.x + a.w, b[0] + b[2]) - Math.max(a.x, b[0]));
  const h = Math.max(0, Math.min(a.y + a.h, b[1] + b[3]) - Math.max(a.y, b[1]));
  const both = w * h;
  const union = a.w * a.h + b[2] * b[3] - both;
  return union > 0 ? both / union : 0;
}

/** An element of the slide as a target: the id the deck's files know it by, its kind, a label and its box now. */
function targetOf(slide: Slide, path: NodePath, root: HTMLElement | null, scale: number): AnnotationTarget | null {
  const node = nodeAt(slide, path);
  const id = node ? contextId(slide, path) : null;
  if (!node || !id) return null;
  const el = root ? elementOf(root, path) : null;
  const box = el && root ? shownBox(root, el, scale) : null;
  return {
    id,
    kind: node.kind,
    label: labelOf(node),
    ...(box ? { bounds: [round(box.x), round(box.y), round(box.w), round(box.h)] as [number, number, number, number] } : {}),
  };
}

/** The slide's elements measured now, in slide pixels. */
function measuredTargets(slide: Slide, at: AnnotateStage): (AnnotationTarget & { path: NodePath; bounds: [number, number, number, number] })[] {
  return selectableElements(slide).flatMap((path) => {
    const target = targetOf(slide, path, at.root, at.scale);
    return target?.bounds ? [{ ...target, path, bounds: target.bounds }] : [];
  });
}

const contains = (outer: readonly [number, number, number, number], box: AnnotationBox): boolean =>
  box.x >= outer[0] - HOLD_SLACK && box.y >= outer[1] - HOLD_SLACK && box.x + box.w <= outer[0] + outer[2] + HOLD_SLACK && box.y + box.h <= outer[1] + outer[3] + HOLD_SLACK;

/** The box of an anchor on its slide now (slide px), or null when it does not resolve there. */
export function anchorBox(anchor: SlideAnchor, slide: Slide, at: AnnotateStage | null): AnnotationBox | null {
  if (anchor.el) {
    const path = resolveContextId(slide, anchor.el)?.path;
    const el = path && at ? elementOf(at.root, path) : null;
    if (!el || !at) return null;
    const box = measure(at.root, el, at.scale);
    return { x: box.x, y: box.y, w: box.w, h: box.h };
  }
  if (anchor.x !== undefined && anchor.y !== undefined) return { x: anchor.x, y: anchor.y, w: anchor.w ?? 0, h: anchor.h ?? 0 };
  return { x: 0, y: 0, w: SLIDE_WIDTH, h: SLIDE_HEIGHT };
}

/** The Slides surface of the annotation tools. */
export const slidesAnnotate: AnnotateSurface<SlideAnchor> = {
  space() {
    const here = onStage();
    return here ? slideSpace(here.slide.id) : null;
  },
  // The slide's place in the deck describes the space; the slide's id names it.
  sameSpace: (a, b) => a.kind === b.kind && a.unit === b.unit && a.at?.slide === b.at?.slide,
  camera() {
    const here = onStage();
    return { x: 0, y: 0, zoom: here?.stage.scale ?? 1 };
  },
  anchorOf(box) {
    const here = onStage();
    if (!here) return {};
    const { slide, stage: at } = here;
    // The smallest element whose box holds every mark, unless it is the size of a backdrop.
    let holder: { path: NodePath; area: number } | null = null;
    for (const target of measuredTargets(slide, at)) {
      const area = target.bounds[2] * target.bounds[3];
      if (area <= 0 || area > HOLDER_MOST_SHARE * SLIDE_WIDTH * SLIDE_HEIGHT || !contains(target.bounds, box)) continue;
      if (!holder || area < holder.area) holder = { path: target.path, area };
    }
    if (holder) return makeAnchor(slide, holder.path);
    // Else the element the marks are drawn round (a box round a heading's words), when they match what it shows.
    let around: { path: NodePath; match: number } | null = null;
    for (const target of measuredTargets(slide, at)) {
      const m = match(box, target.bounds);
      if (m >= AROUND_LEAST_MATCH && (!around || m > around.match)) around = { path: target.path, match: m };
    }
    if (around) return makeAnchor(slide, around.path);
    // Else the area the marks take, inside the slide.
    const left = Math.max(0, Math.min(SLIDE_WIDTH, box.x));
    const top = Math.max(0, Math.min(SLIDE_HEIGHT, box.y));
    const right = Math.max(left, Math.min(SLIDE_WIDTH, box.x + box.w));
    const bottom = Math.max(top, Math.min(SLIDE_HEIGHT, box.y + box.h));
    return makeAnchor(slide, null, { x: left, y: top }, { w: right - left, h: bottom - top });
  },
  boxOf(anchor) {
    const here = onStage();
    if (!here || anchor.slide !== here.slide.id) return null;
    return anchorBox(anchor, here.slide, here.stage);
  },
  targets(box) {
    const here = onStage();
    if (!here) return [];
    const reach = 24;
    return measuredTargets(here.slide, here.stage)
      .filter((t) => t.bounds[0] <= box.x + box.w + reach && t.bounds[0] + t.bounds[2] >= box.x - reach && t.bounds[1] <= box.y + box.h + reach && t.bounds[1] + t.bounds[3] >= box.y - reach)
      .map(({ path: _path, ...target }) => target);
  },
  async picture(box, scale) {
    const here = onStage();
    if (!here) throw new Error('No slide is on stage.');
    return slideAreaPicture(here.slide, { resolveSrc, faces: useDeck.getState().index.faces }, box, scale);
  },
};

/** Where a comment on `anchor` is, for the agent: the element (or the area, or the slide) and the slide's space. */
export function slidesPlace(anchor: SlideAnchor): CommentPlace {
  if (!anchor.slide) return {};
  const slide = useDeck.getState().slides[anchor.slide]?.slide;
  if (!slide) return {};
  const here = onStage();
  const at = here && here.slide.id === slide.id ? here.stage : null;
  const space = slideSpace(slide.id);
  if (anchor.el) {
    const path = resolveContextId(slide, anchor.el)?.path;
    const target = path ? targetOf(slide, path, at?.root ?? null, at?.scale ?? 1) : null;
    // The id the anchor names, whichever element it resolves to now.
    if (target) return { target: { ...target, id: anchor.el }, space };
  }
  if (anchor.x !== undefined && anchor.y !== undefined && anchor.w !== undefined && anchor.h !== undefined) {
    return { target: { id: slide.id, kind: 'area', bounds: [anchor.x, anchor.y, anchor.w, anchor.h] }, space };
  }
  return { target: { id: slide.id, kind: 'slide', label: slideTitle(slide), bounds: [0, 0, SLIDE_WIDTH, SLIDE_HEIGHT] }, space };
}

/** A slide's first words, as its name. */
function slideTitle(slide: Slide): string {
  for (const path of selectableElements(slide)) {
    const node = nodeAt(slide, path);
    const words = node ? nodeText(node).replace(/\s+/g, ' ').trim() : '';
    if (words) return labelOf(node!);
  }
  return '';
}
