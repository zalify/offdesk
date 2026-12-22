import { shapeBounds } from '@openartifactsai/motion-core';
/**
 * The snap lines on show while something is dragged on the picture, and the lines it can be caught by: the picture's
 * own and those of what else shows at the playhead (laid things, the scene's titles and, for a layer, the other layers). Cmd or Ctrl held turns
 * snapping off for the drag.
 */

import { createElement, type ReactElement } from 'react';
import { create } from 'zustand';
import { laidSpan } from '@openartifactsai/motion-core';
import { laidEndNow, laidNow, laidParts } from '../laid/state.ts';
import { registerStageOverlay } from '../player/overlays.ts';
import { usePlayback } from '../stores/playback.ts';
import { allTitlesNow, titleSceneAt, useTitles } from '../titles/store.ts';
import { useLayers } from '../layers/store.ts';
import type { LayerBox, LayerRow } from '@openartifactsai/motion-stage/protocol';
import { guidesOf, guidesToDraw, inPixels, type Guide, type Rect } from './geometry.ts';

const NONE: readonly Guide[] = [];

export const useSnapGuides = create<{ shown: readonly Guide[] }>()(() => ({ shown: NONE }));

/** Draws the lines that caught `rect` (picture pixels, the picture `width` by `height`). */
export function showGuides(hits: readonly Guide[], rect: Rect, width: number, height: number): void {
  const drawn = guidesToDraw(hits, rect, width, height);
  useSnapGuides.setState({ shown: drawn.length > 0 ? drawn : NONE });
}

export function hideGuides(): void {
  if (useSnapGuides.getState().shown !== NONE) useSnapGuides.setState({ shown: NONE });
}

/** Snapping is off while Cmd or Ctrl is held. */
export const snapOff = (event: { metaKey: boolean; ctrlKey: boolean }): boolean => event.metaKey || event.ctrlKey;

/** What is left out of the lines: the thing being moved. */
export interface Moving {
  laid?: string;
  title?: string;
  /** A layer of the film, by its row id. */
  layer?: string;
  /** Several things moved together (a group): none of them catches the others. */
  group?: { laid: readonly string[]; titles: readonly string[]; layers: readonly string[] };
}

/**
 * The boxes of the layers on show, but the one moved: a thing the size of the picture, a drawing and a pack are
 * looked into for what they hold, and so is whatever holds the one moved.
 */
export function layerBoxes(rows: readonly LayerRow[], moving: string | readonly string[]): LayerBox[] {
  const ids = typeof moving === 'string' ? [moving] : moving;
  const isMoving = (row: LayerRow): boolean => ids.includes(row.id) || (row.sole !== null && ids.includes(row.sole.id));
  const holdsMoving = (row: LayerRow): boolean => row.kids.some((kid) => isMoving(kid) || holdsMoving(kid));
  return rows.flatMap((row): LayerBox[] => {
    if (isMoving(row) || row.hidden !== false || row.kind === 'ground') return [];
    const into = row.full || row.drawn === 'drawing' || (row.many > 0 && row.kids.length > 0);
    const holds = holdsMoving(row);
    const own = into || row.box === null || (holds && row.drawn === 'group') ? [] : [row.wordsBox ?? row.box];
    return into || holds ? [...own, ...layerBoxes(row.kids, moving)] : own;
  });
}

/**
 * The lines something moved on the picture can be caught by, in its pixels (`width` by `height`; the film is
 * `filmWidth` wide): the picture's edges and middle, and those of each other laid thing and title on show now.
 */
export function pictureGuides(moving: Moving, width: number, height: number, filmWidth: number): Guide[] {
  const time = usePlayback.getState().time;
  const parts = laidParts();
  const end = laidEndNow(laidNow(), parts);
  const laid = laidNow().items.flatMap((item): Rect[] => {
    if (item.kind === 'sound' || item.hidden === true || item.id === moving.laid || moving.group?.laid.includes(item.id) === true) return [];
    const span = laidSpan(item, parts, end);
    return span !== null && time >= span.start && time < span.end ? [shapeBounds(item, { width, height })] : [];
  });
  const scene = titleSceneAt(time);
  const boxes = useTitles.getState().boxes;
  const scale = filmWidth > 0 ? width / filmWidth : 0;
  const titles = allTitlesNow().flatMap((title): Rect[] => {
    const box = boxes.get(title.id);
    if (title.scene !== scene || title.hidden === true || title.id === moving.title || moving.group?.titles.includes(title.id) === true || box === undefined) return [];
    const [w, h] = [box.w * scale, box.h * scale];
    return [{ x: title.x * width - w / 2, y: title.y * height - h / 2, w, h }];
  });
  const report = useLayers.getState().report;
  const layers =
    (moving.layer === undefined && moving.group === undefined) || report === null || report.rows === null || report.at !== time
      ? []
      : layerBoxes(report.rows, moving.group?.layers ?? moving.layer ?? '').map(([x, y, w, h]): Rect => ({ x: x * scale, y: y * scale, w: w * scale, h: h * scale }));
  return guidesOf([{ x: 0, y: 0, w: width, h: height }, ...laid, ...titles, ...layers]).filter((guide) => guide.at >= 0 && guide.at <= (guide.axis === 'x' ? width : height));
}

/** The lines on show, over the picture. */
export function SnapGuides(): ReactElement | null {
  const shown = useSnapGuides((s) => s.shown);
  if (shown.length === 0) return null;
  return createElement(
    'div',
    { 'aria-hidden': true, 'data-snap-guides': '', className: 'pointer-events-none absolute inset-0' },
    shown.map((guide, index) =>
      createElement('div', {
        key: `${guide.axis}${guide.at}${index}`,
        'data-snap-guide': guide.axis,
        className: guide.axis === 'x' ? 'absolute inset-y-0 w-px bg-chrome-accent shadow-[0_0_0_0.5px_#ffffffbf]' : 'absolute inset-x-0 h-px bg-chrome-accent shadow-[0_0_0_0.5px_#ffffffbf]',
        style: guide.axis === 'x' ? { left: guide.at } : { top: guide.at },
      }),
    ),
  );
}

/** Shows the lines over the picture, above what is laid on it. */
export const installSnapGuides = (): (() => void) => registerStageOverlay({ id: 'snap-guides', order: 28, render: () => createElement(SnapGuides) });
