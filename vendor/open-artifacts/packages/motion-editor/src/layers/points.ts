/**
 * Points of a shape's outline pulled by hand. A pull moves one point by x and y in the shape's own units; an
 * outline's pulls are written "index x y" with ";" between, and a thing with several outlines writes each one's as
 * "<key>@<pulls>" with "|" between.
 */

import { MAX_RETOUCH_POINTS_CHARS, MAX_RETOUCH_POINT_SETS } from '@openartifactsai/motion-core';
import type { LayerOutline, LayerRow } from '@openartifactsai/motion-stage/protocol';
import { appearanceRow } from './tints.ts';

/** `of` of a point the outline goes through (not a curve handle). */
export const ON_OUTLINE = -1;
/** The farthest a point is pulled, either way, in the shape's units. */
const MOST_PULL = 99999;

export interface Pull {
  x: number;
  y: number;
}

export type Pulls = ReadonlyMap<number, Pull>;

/** Where the points are being edited: which row, which of its outlines and which point. */
export interface PointsAt {
  id: string;
  shape: number;
  at: number;
}

/** The row whose points the picked layer edits; null when it has none to pull. */
export function pointsRow(row: LayerRow): LayerRow | null {
  const target = appearanceRow(row);
  return target.look?.outlines === undefined ? null : target;
}

/** A thing's pulls by outline key ('' for a shape's only outline). */
export function pullsByOutline(value: string): Map<string, string> {
  const by = new Map<string, string>();
  for (const part of value.split('|')) {
    if (part === '') continue;
    const at = part.indexOf('@');
    if (at < 0) by.set('', part);
    else by.set(part.slice(0, at), part.slice(at + 1));
  }
  return by;
}

/** The pulls of one outline, by point. */
export function pullsOf(value: string, key: string): Map<number, Pull> {
  const pulls = new Map<number, Pull>();
  for (const pull of (pullsByOutline(value).get(key) ?? '').split(';')) {
    if (pull === '') continue;
    const [index = 0, x = 0, y = 0] = pull.split(' ').map(Number);
    pulls.set(index, { x, y });
  }
  return pulls;
}

export const roundPull = (n: number): number => Math.round(Math.min(MOST_PULL, Math.max(-MOST_PULL, n)) * 1000) / 1000 || 0;

/** One outline's pulls as written; null when no point is moved. */
export function writePulls(pulls: Pulls): string | null {
  const kept = [...pulls].filter(([, pull]) => roundPull(pull.x) !== 0 || roundPull(pull.y) !== 0).sort(([a], [b]) => a - b);
  return kept.length === 0 ? null : kept.map(([index, pull]) => `${index} ${roundPull(pull.x)} ${roundPull(pull.y)}`).join(';');
}

/**
 * The thing's value once `key`'s pulls are `pulls`: the latest outlines kept as the record has room for them. Null
 * when nothing is pulled.
 */
export function withPulls(value: string, key: string, pulls: Pulls): string | null {
  const written = writePulls(pulls);
  if (key === '') return written;
  const by = pullsByOutline(value);
  by.delete(key);
  if (written !== null) by.set(key, written);
  const sets = [...by].filter(([outline]) => outline !== '').slice(-MAX_RETOUCH_POINT_SETS).map(([outline, pull]) => `${outline}@${pull}`);
  while (sets.join('|').length > MAX_RETOUCH_POINTS_CHARS) sets.shift();
  return sets.length === 0 ? null : sets.join('|');
}

/** Where point `index` stands on the film, pulled. */
export function pointOnFilm(outline: LayerOutline, pulls: Pulls, index: number): Pull {
  const point = outline.pts[index]!;
  const pull = pulls.get(index);
  const x = point.x + (pull?.x ?? 0);
  const y = point.y + (pull?.y ?? 0);
  const [a, b, c, d, e, f] = outline.m;
  return { x: a * x + c * y + e, y: b * x + d * y + f };
}

/** The pulls once point `index` moves `dx`, `dy` film pixels; its curve handles move with it. */
export function movePoint(outline: LayerOutline, pulls: Pulls, index: number, dx: number, dy: number): Map<number, Pull> {
  const [a, b, c, d] = outline.m;
  const det = a * d - b * c;
  const ux = (d * dx - c * dy) / det;
  const uy = (a * dy - b * dx) / det;
  const next = new Map(pulls);
  outline.pts.forEach((point, i) => {
    if (i !== index && point.of !== index) return;
    const was = pulls.get(i);
    next.set(i, { x: (was?.x ?? 0) + ux, y: (was?.y ?? 0) + uy });
  });
  return next;
}

/** The points a curve handle belongs to: its own point, or for a quadratic curve's handle the points either side. */
export function handleOwners(outline: LayerOutline, index: number): number[] {
  const of = outline.pts[index]!.of;
  if (of === ON_OUTLINE) return [];
  if (of >= 0) return [of];
  const before = outline.pts.findLastIndex((point, i) => i < index && point.of === ON_OUTLINE);
  const after = outline.pts[index + 1]?.of === ON_OUTLINE ? index + 1 : outline.pts.findIndex((point) => point.of === ON_OUTLINE);
  return [before, after].filter((i) => i >= 0);
}

/** The points shown while `index` is the current one: every point on the outline and the handles about it. */
export function shownPoints(outline: LayerOutline, index: number): number[] {
  const near = new Set([index, ...handleOwners(outline, index)]);
  return outline.pts.flatMap((point, i) => (point.of === ON_OUTLINE || handleOwners(outline, i).some((owner) => near.has(owner)) ? [i] : []));
}
