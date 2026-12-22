/**
 * The small picture a page card shows of its page: each item as a box in
 * its colors (sections underneath), arrows and pen lines as thin lines,
 * the whole page fitted into the card's picture.
 */

import { elementLayoutBox, measuredArrowGeometry, unionBounds, type ElementMeasures } from './geometry.ts';
import { PAGE_CARD_SIZE, type BoardElement } from './schema.ts';
import { brushInkColor, noteFillColor, darkModeBlockColor, sectionFillColor, sectionLineColor, shapeFillPaint, shapeStrokePaint, themedInkColor, type ColorScheme } from './theme.ts';

/** An item drawn as a box. */
export interface PictureBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Corner radius. */
  round: number;
  fill: string;
  line?: string;
}

/** An arrow or a pen line, as points. */
export interface PictureLine {
  id: string;
  points: Array<[number, number]>;
  line: string;
}

export type PictureMark = PictureBox | PictureLine;

/** Room left around the page in the picture. */
const PICTURE_PAD = 14;
/** The picture never draws the page larger than this share of its size. */
const MOST_SCALE = 0.22;
/** Most items and most points of a pen line the picture draws; more are thinned evenly. */
const MOST_ITEMS = 120;
const MOST_POINTS = 16;
/** The box of an item that has no colors of its own. */
const PLAIN_FILL = 'rgba(128,128,128,.28)';

/** Every n-th item, so that at most `most` are left. */
function thinned<T>(items: readonly T[], most: number): T[] {
  const every = Math.ceil(items.length / most);
  return items.filter((_, index) => index % every === 0);
}

/** The picture of a page's items, `w` × `h` (the card's picture by default). */
export function pagePicture(
  elements: readonly BoardElement[],
  scheme: ColorScheme,
  measures?: ElementMeasures,
  w: number = PAGE_CARD_SIZE.w,
  h: number = PAGE_CARD_SIZE.picture,
): PictureMark[] {
  const bounds = unionBounds(elements.flatMap((element) => elementLayoutBox(element, measures) ?? []));
  if (bounds === undefined) return [];
  const fits = (room: number, extent: number): number => (room - 2 * PICTURE_PAD) / Math.max(1, extent);
  const scale = Math.min(MOST_SCALE, fits(w, bounds.w), fits(h, bounds.h));
  // The drawing is centred in the picture: board point (x, y) lands at (left + x·scale, top + y·scale).
  const left = (w - bounds.w * scale) / 2 - bounds.x * scale;
  const top = (h - bounds.h * scale) / 2 - bounds.y * scale;
  const at = (x: number, y: number): [number, number] => [left + x * scale, top + y * scale];
  const byId = new Map(elements.map((element) => [element.id, element]));
  const marks = thinned(elements, MOST_ITEMS).flatMap((element): PictureMark[] => {
    if (element.type === 'arrow') {
      const line = measuredArrowGeometry(element, byId, measures);
      if (line === undefined) return [];
      const points: Array<[number, number]> = [at(line.x1, line.y1), ...(line.elbow ?? line.curve?.points ?? []).map(([x, y]) => at(x, y)), at(line.x2, line.y2)];
      return [{ id: element.id, points, line: themedInkColor(element.color, scheme) }];
    }
    if (element.type === 'stroke') {
      const pairs: Array<[number, number]> = [];
      for (let index = 0; index + 1 < element.points.length; index += 2) pairs.push(at(element.x + element.points[index]!, element.y + element.points[index + 1]!));
      return [{ id: element.id, points: thinned(pairs, MOST_POINTS), line: brushInkColor(element.brush, element.color, scheme) }];
    }
    const box = elementLayoutBox(element, measures);
    if (box === undefined) return [];
    const [x, y] = at(box.x, box.y);
    const size = { w: Math.max(1, box.w * scale), h: Math.max(1, box.h * scale) };
    const colors =
      element.type === 'note'
        ? { fill: scheme === 'dark' ? darkModeBlockColor(element.color) : noteFillColor(element.color) }
        : element.type === 'shape'
          ? { fill: shapeFillPaint(element), line: shapeStrokePaint(element, scheme) }
          : element.type === 'container'
            ? { fill: sectionFillColor(element.color, scheme), line: sectionLineColor(element.color, scheme) }
            : { fill: PLAIN_FILL };
    const round = element.type === 'note' ? 0.5 : element.type === 'sticker' ? size.w : 2;
    return [{ id: element.id, x, y, ...size, round, ...colors }];
  });
  // Sections first, so that what is in them is drawn over them.
  const section = (mark: PictureMark): number => Number(byId.get(mark.id)?.type === 'container');
  return marks.sort((a, b) => section(b) - section(a));
}
