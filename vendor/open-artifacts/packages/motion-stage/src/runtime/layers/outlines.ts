import type { LayerOutline } from '../../protocol.ts';
import { srect, stageRectOf } from '../kit/geometry.ts';
import { isPaintedThing, laidPointsOn, readPainted } from '../fx/painted.ts';
import { ownOutlineText, pullsByOutline } from '../retouch/bend.ts';
import { outlineData, outlineKey, pullOutline, readOutline } from '../retouch/outline.ts';

const to = (digits: number) => (n: number): number => Math.round(n * digits) / digits;
const fine = to(1e4);
const exact = to(1e3);

/**
 * The outline of a shape inside an svg whose points a person can pull, with the matrix that takes its own units to
 * film pixels. Null where it has none, or where the browser's matrix does not put the shape where it shows (a
 * transform the browser leaves out of it).
 */
export function outlinesOf(el: Element): LayerOutline[] | null {
  if (isPaintedThing(el)) return paintedOutlinesOf(el);
  if (!(el instanceof SVGGraphicsElement)) return null;
  const outline = readOutline(ownOutlineText(el), el.tagName.toLowerCase());
  const ctm = outline === null ? null : el.getScreenCTM();
  if (outline === null || ctm === null) return null;
  const onFilm = (x: number, y: number): { x: number; y: number } => {
    const spot = stageRectOf(new DOMRect(ctm.a * x + ctm.c * y + ctm.e, ctm.b * x + ctm.d * y + ctm.f, 0, 0));
    return { x: spot.x, y: spot.y };
  };
  const corner = onFilm(0, 0);
  const unitX = onFilm(1, 0);
  const unitY = onFilm(0, 1);
  const [a, b, c, d] = [unitX.x - corner.x, unitX.y - corner.y, unitY.x - corner.x, unitY.y - corner.y];
  const m: LayerOutline['m'] = [a, b, c, d, corner.x, corner.y];
  const flattened = Math.abs(a * d - b * c) < 1e-6;
  if (flattened || m.some((value) => !Number.isFinite(value))) return null;
  // The middle of its own box, carried by the matrix, should land in the middle of the box it shows in.
  const box = el.getBBox();
  const centre = onFilm(box.x + box.width / 2, box.y + box.height / 2);
  const shown = srect(el);
  const missed = (at: number, from: number, size: number): boolean => Math.abs(at - (from + size / 2)) > 4 + size / 10;
  if (missed(centre.x, shown.x, shown.w) || missed(centre.y, shown.y, shown.h)) return null;
  return [{ key: '', d: '', m: m.map(fine) as LayerOutline['m'], pts: outline.points.map((point) => ({ x: exact(point.x), y: exact(point.y), of: point.of })) }];
}

/** At most this many points are told across a painted thing's outlines. */
const MOST_TOLD = 600;
/** Film pixels an outline must reach across one way or the other. */
const THIN = 12;

/**
 * A painted thing's outlines: the closed ones from the largest, then the open ones as painted, as many as the told
 * points allow. Leaves out one under THIN film pixels both ways and one nearly as large as the backdrop. `d`: as it is
 * drawn now, with any pulls laid on it.
 */
function paintedOutlinesOf(el: Element): LayerOutline[] | null {
  const read = readPainted(el);
  const holder = el.parentElement;
  if (read === null || holder === null) return null;
  const box = srect(holder);
  const k = box.w / read.W;
  const pulled = pullsByOutline(laidPointsOn(el)?.key ?? '');
  const found: Array<{ room: number; count: number; told: LayerOutline }> = [];
  read.held.forEach(({ text, matrix: m }, order) => {
    const outline = readOutline(text, 'path');
    if (outline === null || Math.abs(m[0] * m[3] - m[1] * m[2]) < 1e-6) return;
    const xs = outline.points.map((p) => (m[0] * p.x + m[2] * p.y) * k);
    const ys = outline.points.map((p) => (m[1] * p.x + m[3] * p.y) * k);
    const across = Math.max(...xs) - Math.min(...xs);
    const down = Math.max(...ys) - Math.min(...ys);
    if (Math.max(across, down) < THIN || (across >= 0.9 * box.w && down >= 0.9 * box.h)) return;
    const key = outlineKey(text);
    const pulls = pulled.get(key);
    found.push({
      room: text.includes('Z') ? across * down : -order,
      count: outline.points.length,
      told: {
        key,
        d: pulls === undefined ? text : outlineData(pullOutline(outline, pulls)),
        m: [m[0] * k, m[1] * k, m[2] * k, m[3] * k, box.x + m[4] * k, box.y + m[5] * k].map(fine) as LayerOutline['m'],
        pts: outline.points.map((point) => ({ x: exact(point.x), y: exact(point.y), of: point.of })),
      },
    });
  });
  found.sort((a, b) => b.room - a.room);
  const told: LayerOutline[] = [];
  let left = MOST_TOLD;
  for (const each of found) {
    left -= each.count;
    if (left < 0) break;
    told.push(each.told);
  }
  return told.length > 0 ? told : null;
}
