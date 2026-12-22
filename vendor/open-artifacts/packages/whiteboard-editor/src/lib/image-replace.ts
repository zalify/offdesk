/**
 * Where a picture or video put in place of another goes: the same place and
 * width, with a height that fits the new one's shape. One taller than the
 * old that would reach past the bottom of the section holding it keeps to
 * the section instead and is drawn narrower, centred where the old one was.
 * The old one's crop and alt text go with it; its link stays.
 */

import {
  elementLayoutBox,
  elementsWithinBox,
  elementTurn,
  IMAGE_FRAME_PADDING,
  isSvgBase64DataUrl,
  MAX_ELEMENT_SIZE,
  MIN_DRAG_TEXT_WIDTH,
  resizeRotatedBox,
  type BoardElement,
  type ElementId,
  type ElementMeasures,
  type ImageElement,
} from '@openartifactsai/whiteboard-core';

/** Room kept between a replaced picture and the bottom of its section. */
const SECTION_BOTTOM_ROOM = 24;

/** What goes in place of a picture: where it is stored, and its own size (`null` when unknown). */
export interface ReplacementMedia {
  src: string;
  video?: string;
  size: { w: number; h: number } | null;
}

/** The bottom edge of the smallest section holding element `id`, or `undefined` outside sections. */
export function sectionBottomAround(elements: readonly BoardElement[], id: ElementId, measures?: ElementMeasures): number | undefined {
  const own = elements.filter((element) => element.id === id);
  let best: { area: number; bottom: number } | undefined;
  for (const element of elements) {
    if (element.type !== 'container') continue;
    const box = elementLayoutBox(element, measures);
    if (box === undefined || elementsWithinBox(box, own, measures, element.id).length === 0) continue;
    const area = element.w * element.h;
    if (best === undefined || area < best.area) best = { area, bottom: box.y + box.h };
  }
  return best?.bottom;
}

/** The picture `element` with `media` in its place (see the module comment); `bottom`: its section's bottom edge. */
export function replacedImage(element: ImageElement, media: ReplacementMedia, bottom = Infinity): ImageElement {
  const { crop: _crop, alt: _alt, by: _by, video: _video, ...kept } = element;
  const next: ImageElement = { ...kept, src: media.src, ...(media.video !== undefined ? { video: media.video } : {}) };
  const pad = isSvgBase64DataUrl(media.src) || element.w <= 2 * IMAGE_FRAME_PADDING ? 0 : IMAGE_FRAME_PADDING;
  const size = media.size;
  const h = size === null ? element.h : Math.min(MAX_ELEMENT_SIZE, Math.max(MIN_DRAG_TEXT_WIDTH, Math.round(((element.w - 2 * pad) * size.h) / size.w) + 2 * pad));
  const turn = elementTurn(element);
  if (size !== null && h > element.h && (turn === 0 ? element.y + h > bottom : bottom !== Infinity)) {
    const fitH = turn === 0 ? Math.max(element.h, bottom - SECTION_BOTTOM_ROOM - element.y) : element.h;
    const w = Math.max(MIN_DRAG_TEXT_WIDTH, Math.round(((fitH - 2 * pad) * size.w) / size.h) + 2 * pad);
    return { ...next, x: element.x + (element.w - w) / 2, w, h: fitH };
  }
  const { x, y } = turn === 0 ? element : resizeRotatedBox(element, turn, element.w, h);
  return { ...next, x, y, h };
}
