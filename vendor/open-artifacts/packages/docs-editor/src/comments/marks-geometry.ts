/**
 * The plain geometry of comment marks in a doc: the space they are kept in, boxes, and which block marks hang on. Kept
 * apart from the page (doc-space.ts) so it can be checked without one.
 */
import type { AnnotationBox, AnnotationSpace } from '@openartifactsai/editor-kit';

/** The kind of space a doc's marks are in. */
export const DOC_SPACE = 'doc';

/** Marks drawn in one space belong in another of the same tab, whatever width the column has. */
export function sameDocSpace(a: AnnotationSpace, b: AnnotationSpace): boolean {
  return a.kind === b.kind && a.unit === b.unit && (a.at?.tab ?? null) === (b.at?.tab ?? null);
}

export const round = (value: number): number => Math.round(value * 10) / 10 || 0;

/** The box round several boxes. */
export const union = (boxes: readonly AnnotationBox[]): AnnotationBox | null => {
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map(b => b.x));
  const y = Math.min(...boxes.map(b => b.y));
  const right = Math.max(...boxes.map(b => b.x + b.w));
  const bottom = Math.max(...boxes.map(b => b.y + b.h));
  return { x, y, w: right - x, h: bottom - y };
};

export const area = (box: AnnotationBox): number => Math.max(0, box.w) * Math.max(0, box.h);

/** How much two boxes overlap, over what they cover together (0 to 1). */
export function overlap(a: AnnotationBox, b: AnnotationBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  const shared = w * h;
  return shared / (area(a) + area(b) - shared);
}

/** Whether `outer` holds `inner` (with `slack` space units to spare). */
export const holds = (outer: AnnotationBox, inner: AnnotationBox, slack = 0): boolean =>
  inner.x >= outer.x - slack && inner.y >= outer.y - slack && inner.x + inner.w <= outer.x + outer.w + slack && inner.y + inner.h <= outer.y + outer.h + slack;

/**
 * Picks what marks in `box` hang on among blocks with their shown boxes: the smallest that holds them, else the one
 * whose box best matches theirs (at least 40% overlap), else the one their middle is in, else the nearest above or
 * below. `null` when there are no blocks.
 */
export function pickBlock<B extends { box: AnnotationBox }>(blocks: readonly B[], box: AnnotationBox): B | null {
  if (!blocks.length) return null;
  const holding = blocks.filter(block => holds(block.box, box, 1)).sort((a, b) => area(a.box) - area(b.box))[0];
  if (holding) return holding;
  let best: B | null = null;
  let bestShare = 0.4;
  for (const block of blocks) {
    const share = overlap(block.box, box);
    if (share >= bestShare) {
      best = block;
      bestShare = share;
    }
  }
  if (best) return best;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const centred = blocks.filter(block => cx >= block.box.x && cx <= block.box.x + block.box.w && cy >= block.box.y && cy <= block.box.y + block.box.h).sort((a, b) => area(a.box) - area(b.box))[0];
  if (centred) return centred;
  const distance = (b: AnnotationBox): number => (cy < b.y ? b.y - cy : cy > b.y + b.h ? cy - b.y - b.h : 0) + Math.abs(cx - Math.min(Math.max(cx, b.x), b.x + b.w)) / 4;
  return [...blocks].sort((a, b) => distance(a.box) - distance(b.box))[0]!;
}
