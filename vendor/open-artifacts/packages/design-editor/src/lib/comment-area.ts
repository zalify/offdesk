/** Geometry and agent descriptions for comments dragged over the Design canvas. */
import { uiFormat } from '../i18n/locale.ts';
import { unionRect, type BoardEntry, type CanvasNote, type Rect } from '@openartifactsai/design-core';

type Point = { x: number; y: number };
export type AreaFrame = { box: Rect } & (
  | { kind: 'boards'; boards: string[] }
  | { kind: 'element'; board: string; tid: number; path: number[]; tag: string; id?: string; text?: string; instance: number; measured: Rect }
  | { kind: 'note'; note: string }
);
export type AreaAnchor = Rect & { kind: 'area'; page: string | null; corner?: number; frame?: AreaFrame; draftDetail?: string };

export function intersection(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x, h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

/** Area clipped to its reference box and expressed as fractions of that box. */
export function fractions(clipped: Rect, frame: Rect): Rect {
  return { x: (clipped.x - frame.x) / frame.w, y: (clipped.y - frame.y) / frame.h, w: clipped.w / frame.w, h: clipped.h / frame.h };
}

export function expand(box: Rect, frame: Rect): Rect {
  return { x: frame.x + frame.w * box.x, y: frame.y + frame.h * box.y, w: frame.w * box.w, h: frame.h * box.h };
}

export function coveredBoards(area: Rect, boards: Readonly<Record<string, BoardEntry>>, order: readonly string[]) {
  const covered = order.flatMap((path) => {
    const board = boards[path];
    const clip = board && intersection(area, board);
    if (!clip || !board) return [];
    const size = clip.w * clip.h, coverage = size / (board.w * board.h);
    return coverage >= 0.04 || size >= 0.25 * area.w * area.h ? [{ path, board, clip, coverage, size }] : [];
  });
  if (covered.length <= 7) return covered;
  const largest = new Set([...covered].sort((a, b) => b.size - a.size).slice(0, 7));
  return covered.filter((entry) => largest.has(entry));
}

export function cornerOf(box: Rect, corner: number): Point {
  return { x: box.x + (corner & 1 ? box.w : 0), y: box.y + (corner & 2 ? box.h : 0) };
}

function rotate(point: Point, frame: Rect, degrees: number): Point {
  if (!degrees) return point;
  const angle = degrees * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const cx = frame.x + frame.w / 2, cy = frame.y + frame.h / 2;
  const dx = point.x - cx, dy = point.y - cy;
  return { x: cx + dx * cos - dy * sin, y: cy + dx * sin + dy * cos };
}

function turnedBounds(box: Rect, frame: Rect, degrees: number): Rect {
  if (!degrees) return box;
  return unionRect([0, 1, 2, 3].map((corner) => ({ ...rotate(cornerOf(box, corner), frame, degrees), w: 0, h: 0 })))!;
}

function centerOf(box: Rect): Point {
  return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
}

function flipBox(box: Rect, note: CanvasNote): Rect {
  return { ...box, x: note.flipX ? 1 - box.x - box.w : box.x, y: note.flipY ? 1 - box.y - box.h : box.y };
}

function flipCorner(corner: number, note: CanvasNote): number {
  return corner ^ (note.flipX ? 1 : 0) ^ (note.flipY ? 2 : 0);
}

export function noteAreaPlace(box: Rect, frame: Rect, note: CanvasNote, corner: number) {
  const local = expand(flipBox(box, note), frame);
  const angle = note.rotate ?? 0;
  const center = rotate(centerOf(local), frame, angle);
  return {
    rect: { x: center.x - local.w / 2, y: center.y - local.h / 2, w: local.w, h: local.h, rotate: angle },
    point: rotate(cornerOf(local, flipCorner(corner, note)), frame, angle),
  };
}

/** In paint order, opaque notes mask the ones they cover. A thin stroke alone does not enclose an area. */
export function coveredNote(area: AreaAnchor, notes: { id: string; note: CanvasNote; rect: Rect }[], overBoards: boolean) {
  const center = centerOf(area);
  const candidates = notes.flatMap(({ id, note, rect }) => {
    if (note.kind === 'section' || note.kind === 'arrow' || note.kind === 'line' || rect.w <= 0 || rect.h <= 0) return [];
    const angle = note.rotate ?? 0;
    const bounds = turnedBounds(rect, rect, angle);
    const clip = intersection(area, bounds);
    if (!clip) return [];
    const inside = (point: Point) => {
      const local = rotate(point, rect, -angle);
      const nx = (local.x - rect.x) / rect.w - 0.5;
      const ny = (local.y - rect.y) / rect.h - 0.5;
      return note.kind === 'oval' ? nx * nx + ny * ny <= 0.25 : Math.abs(nx) <= 0.5 && Math.abs(ny) <= 0.5;
    };
    const overlap = clip.w * clip.h;
    const opaque = !note.kind || note.kind === 'sticky' || note.kind === 'link' || note.kind === 'image';
    return [{ id, note, rect, angle, bounds, inside, opaque,
      contains: inside(center) && note.kind !== 'pen' && overlap >= 0.85 * area.w * area.h,
      covered: overlap >= 0.7 * bounds.w * bounds.h && overlap >= 0.5 * area.w * area.h && (opaque || !overBoards) }];
  }).reverse();
  const visible = candidates.filter(({ bounds }, index) => !candidates.slice(0, index).some((front) => {
    if (!front.opaque || !front.inside(center) || !front.inside(centerOf(bounds))) return false;
    const clip = intersection(bounds, front.bounds);
    return clip && clip.w * clip.h >= 0.85 * bounds.w * bounds.h;
  }));
  const front = visible.findIndex((note) => note.contains && note.opaque);
  const hit = visible.find((note, index) => note.covered && (front < 0 || index <= front)) ?? visible.find((note) => note.contains);
  if (!hit) return null;
  const local = intersection(turnedBounds(area, hit.rect, -hit.angle), hit.rect);
  if (!local) return null;
  const box = flipBox(fractions(local, hit.rect), hit.note);
  const release = rotate(cornerOf(area, area.corner ?? 1), hit.rect, -hit.angle);
  const centerLocal = centerOf(local);
  const corner = (release.x > centerLocal.x ? 1 : 0) | (release.y > centerLocal.y ? 2 : 0);
  return { frame: { kind: 'note' as const, note: hit.id, box }, corner: flipCorner(corner, hit.note) };
}

export interface AreaContents {
  board: string;
  whole: boolean;
  total: number;
  hits: { address: string; tag: string; words: string }[];
}

/** Fit complete element addresses and a count of omitted hits in the thread's detail. */
export function describeArea(groups: AreaContents[]): string {
  const encoder = new TextEncoder();
  for (const [maxHits, maxWords] of [[8, 40], [8, 12], [8, 0], [4, 0], [2, 0], [1, 0], [0, 0]] as const) {
    const parts = groups.map(({ board, whole, total, hits }) => {
      const shown = hits.slice(0, maxHits);
      const labels = shown.map(({ address, tag, words }) => {
        const text = [...words].slice(0, maxWords).join('');
        return [address, tag, text ? JSON.stringify(text) : ''].filter(Boolean).join(' ');
      });
      if (total > shown.length) labels.push(`+${total - shown.length} more`);
      return [board + (whole ? ' (whole artboard)' : ''), ...labels].join(' · ');
    });
    const detail = parts.join('; ');
    if (encoder.encode(detail).length <= 512) return detail;
  }
  return uiFormat`Area across ${groups.length} artboards`;
}
