/**
 * A picture of one area of the board, for a comment with marks: what the board shows there (its items, on the
 * board's paper, in the scheme it is shown in), without a title bar, the grid, pins, cursors or the selection. The
 * comment tools draw the marks on it.
 */

import { type BoardElement, type Box, type ColorScheme, type ElementMeasures, type PageId } from '@openartifactsai/whiteboard-core';
import { itemsInArea } from './area-items.ts';
import type { ExportFrame } from './frame.ts';
import { loadPictureAssets } from './images.ts';
import { canvasToPngBlob, drawBoardCanvas, type PageCardFace } from './paint.ts';

/** How long the pictures of an area may take to load, ms: the comment waits 3 s for the whole picture. */
export const AREA_PICTURE_LOAD_MS = 1800;

/** What {@link drawBoardArea} draws. */
export interface BoardAreaInput {
  /** The open page's items. */
  elements: readonly BoardElement[];
  measures?: ElementMeasures;
  /** The area, board units. */
  box: Box;
  /** Picture pixels per board unit. */
  scale: number;
  scheme: ColorScheme;
  faceName(personId: string): string | undefined;
  pageCard?(page: PageId): PageCardFace | undefined;
}

/** The area as a PNG at `scale` pixels per board unit (at least one pixel each way). */
export async function drawBoardArea(input: BoardAreaInput): Promise<Blob> {
  const { box, scale } = input;
  const elements = itemsInArea(input.elements, box, input.measures);
  const frame: ExportFrame = { board: box, width: Math.max(1, Math.round(box.w * scale)), height: Math.max(1, Math.round(box.h * scale)), scale, titleBar: 0 };
  const assets = await loadPictureAssets(elements, input.scheme, AREA_PICTURE_LOAD_MS);
  try {
    const canvas = drawBoardCanvas({
      elements,
      title: '',
      ...(input.measures ? { measures: input.measures } : {}),
      frame,
      scheme: input.scheme,
      images: assets.images,
      imageSources: assets.imageSources,
      icons: assets.icons,
      showAuthors: true,
      faceName: input.faceName,
      ...(input.pageCard ? { pageCard: input.pageCard } : {}),
      itemsOnly: { paper: true },
    });
    try {
      return await canvasToPngBlob(canvas);
    } finally {
      canvas.width = 0;
    }
  } finally {
    assets.release();
  }
}
