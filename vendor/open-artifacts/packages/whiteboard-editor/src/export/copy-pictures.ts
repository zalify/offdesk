/**
 * The pictures a copy of board items puts on the clipboard (see
 * `lib/copy-picture.ts`), in the light scheme: a lone picture as its file
 * shows it, or the copied items as the board draws them. Each resolves to
 * `null` when a picture in it cannot be loaded or read back.
 */

import { isSvgBase64DataUrl, type BoardElement, type ElementMeasures, type ImageElement, type PageId } from '@openartifactsai/whiteboard-core';
import { pictureCopyArea, type ExportFrame } from './frame.ts';
import { canReadImagePixels, loadBoardFontsWithTimeout, loadPictureAssets } from './images.ts';
import { canvasToPngBlob, drawBoardCanvas, drawDrawing, drawSketchWords, type PageCardFace } from './paint.ts';
import { wetStrokePictures } from './wet-strokes.ts';

/** Encodes `canvas` as a PNG and frees it; `null` when the browser cannot encode it. */
async function encoded(canvas: HTMLCanvasElement): Promise<Blob | null> {
  try {
    return await canvasToPngBlob(canvas);
  } catch {
    return null;
  } finally {
    canvas.width = 0;
  }
}

/**
 * A lone picture as a PNG ({@link pictureCopyArea}): a drawing in its look
 * (`looks`, by element id) with a sketch's words written over it.
 */
export async function drawPictureCopy(image: ImageElement, looks: ReadonlyMap<string, string>): Promise<Blob | null> {
  const assets = await loadPictureAssets([image], 'light', undefined, looks);
  const wet = wetStrokePictures();
  try {
    const img = assets.images.get(assets.imageSources.get(image.id) ?? image.src);
    if (!img) return null;
    const natural = { w: img.naturalWidth, h: img.naturalHeight };
    const drawing = isSvgBase64DataUrl(image.src);
    const whole = drawing && image.crop === undefined;
    const sized = natural.w > 0 && natural.h > 0;
    if ((!whole && !sized) || (drawing && !canReadImagePixels(img))) return null;
    const area = pictureCopyArea(image, natural);
    const canvas = Object.assign(document.createElement('canvas'), { width: area.width, height: area.height });
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    if (drawing) {
      // A whole drawing keeps its own proportions inside the copy.
      const fit = whole && sized ? Math.min(area.width / natural.w, area.height / natural.h) : undefined;
      const [w, h] = fit === undefined ? [area.width, area.height] : [natural.w * fit, natural.h * fit];
      ctx.save();
      ctx.translate((area.width - w) / 2, (area.height - h) / 2);
      ctx.scale(w / image.w, h / image.h);
      const shown = drawDrawing(ctx, image, img, { ...assets, scale: w / image.w, wet });
      ctx.restore();
      if (!shown) return null;
    } else {
      const { source } = area;
      ctx.drawImage(img, source.x, source.y, source.w, source.h, 0, 0, area.width, area.height);
    }
    if (image.sketchWords !== undefined) {
      await loadBoardFontsWithTimeout();
      ctx.scale(area.width / image.w, area.height / image.h);
      ctx.translate(-image.x, -image.y);
      drawSketchWords(ctx, image, 'light');
    }
    return await encoded(canvas);
  } finally {
    wet.release();
    assets.release();
  }
}

/** What {@link drawItemsCopy} draws. */
export interface ItemsCopyInput {
  elements: readonly BoardElement[];
  measures?: ElementMeasures;
  /** Where and how large (`copiedItemsFrame`). */
  frame: ExportFrame;
  /** Paper behind the items; else they are drawn on nothing. */
  paper: boolean;
  /** Painted looks of drawings, by element id. */
  looks: ReadonlyMap<string, string>;
  pageCard?(page: PageId): PageCardFace | undefined;
}

/** The copied items as a PNG, drawn as the board draws them without the authors' names; `null` when any picture in them fails to load. */
export async function drawItemsCopy(input: ItemsCopyInput): Promise<Blob | null> {
  const assets = await loadPictureAssets(input.elements, 'light', undefined, input.looks);
  try {
    if (assets.tally.failed + assets.tally.timed_out > 0) return null;
    const canvas = drawBoardCanvas({
      elements: input.elements,
      title: '',
      ...(input.measures ? { measures: input.measures } : {}),
      frame: input.frame,
      scheme: 'light',
      images: assets.images,
      imageSources: assets.imageSources,
      icons: assets.icons,
      showAuthors: false,
      faceName: () => undefined,
      ...(input.pageCard ? { pageCard: input.pageCard } : {}),
      itemsOnly: { paper: input.paper },
    });
    return await encoded(canvas);
  } finally {
    assets.release();
  }
}
