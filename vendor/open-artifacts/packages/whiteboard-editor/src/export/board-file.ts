/**
 * The board file download: the board's elements as a self-contained JSON
 * file (see whiteboard-core's board file) that people can keep, share,
 * hand to an agent or import into another board.
 *
 * On top of the core file this adds what needs a browser: the items (see
 * `board-items.ts`) with table rows measured on a canvas, the outline in
 * layout-aware reading order, a small light-scheme preview picture with
 * authors hidden, and every picture embedded as the board shows it
 * (cropped, framed; drawings in their style) so the file stands on its
 * own. The preview is re-compressed losslessly in the export Worker. A
 * file that would pass the host's download cap drops embedded pictures
 * (largest first), then its preview. The file never carries the board's
 * address.
 */

import {
  BOARD_THEME_COLORS,
  DEFAULT_IMAGE_CROP,
  IMAGE_FRAME_PADDING,
  buildBoardFile,
  boardFileName,
  boardFileJsonReplacer,
  imageCropNormalizedViewport,
  isSvgBase64DataUrl,
  orderElementsForReading,
  serializeBoardFile,
  tableRowHeights,
  type Board,
  type BoardElement,
  type ElementMeasures,
  type ImageElement,
  type PageId,
  type TableElement,
} from '@openartifactsai/whiteboard-core';
import { boardFileItems, sketchesKeepingWords } from './board-items.ts';
import { BOARD_FILE_IMAGE_MAX_CHARS, BOARD_FILE_JPEG_QUALITY, BOARD_FILE_PREVIEW_MAX_CHARS, BOARD_FILE_PREVIEW_SIZES, embedLongEdges, embedPixelSize, embedScale, fitBoardFileToBudget } from './file-budget.ts';
import { optimizePng } from '@openartifactsai/wasm-export';
import { exportFrameFor } from './frame.ts';
import { loadPictureAssets, RASTER_IMAGE_LOAD_TIMEOUT_MS, type ImageLoadTally, type PictureAssets } from './images.ts';
import { canvasToPngBlob, drawBoardCanvas, drawDrawing, drawSketchWords, layoutRasterTableCells } from './paint.ts';
import { wetStrokePictures, type WetStrokePictures } from './wet-strokes.ts';

/** What a board file is made from. */
export interface BoardFileInput {
  /** The open page of the board. */
  board: Board;
  /** Which page it is. */
  page?: PageId;
  measures?: ElementMeasures;
  /** How long pictures may take to load, ms. */
  timeoutMs?: number;
  /** Rendered textures for drawings and the layers showing through their edits. */
  looks?: ReadonlyMap<string, string>;
}

/** A board file ready to save. */
export interface BoardFileDownload {
  /** The download name (`<title>.json`). */
  name: string;
  data: Blob;
  /** What became of the board's pictures (embedded, timed out, failed or dropped). */
  tally: ImageLoadTally;
}

/** Lets the page breathe between heavy steps. */
function yieldToPage(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** A PNG as a data URL (encoded off the page's thread by the browser). */
function pngDataUrl(bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('The preview could not be read.'));
    reader.readAsDataURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
  });
}

/** A light-scheme picture of the board with authors hidden, as a PNG data URL within the preview cap. */
async function renderPreview(elements: readonly BoardElement[], title: string, measures: ElementMeasures | undefined, assets: PictureAssets): Promise<string | undefined> {
  for (const size of BOARD_FILE_PREVIEW_SIZES) {
    const frame = exportFrameFor(elements, measures, size);
    if (!frame) return undefined;
    let url: string;
    try {
      const canvas = drawBoardCanvas({
        elements,
        title,
        ...(measures ? { measures } : {}),
        frame,
        scheme: 'light',
        images: assets.images,
        imageSources: assets.imageSources,
        icons: assets.icons,
        showAuthors: false,
        faceName: () => undefined,
      });
      let png: Blob;
      try {
        png = await canvasToPngBlob(canvas);
      } finally {
        canvas.width = 0;
      }
      url = await pngDataUrl(await optimizePng(png));
    } catch {
      return undefined;
    }
    if (url.startsWith('data:image/png') && url.length <= BOARD_FILE_PREVIEW_MAX_CHARS) return url;
    await yieldToPage();
  }
  return undefined;
}

/**
 * A picture as the board shows it, sized from its box: a photo cropped
 * inside its frame on the light paper (JPEG), a drawing in its style and
 * crop (PNG), with the words of a sketch that keeps them drawn in. Shrunk
 * until it fits what one embedded picture may take.
 */
function embedPicture(image: ImageElement, img: HTMLImageElement, withWords: boolean, assets: PictureAssets, wet: WetStrokePictures): string | undefined {
  const natural = { w: img.naturalWidth, h: img.naturalHeight };
  if (natural.w === 0 || natural.h === 0 || image.w <= 0 || image.h <= 0) return undefined;
  const vector = isSvgBase64DataUrl(image.src);
  const scale = embedScale(image, natural.w, vector);
  const shown = { w: image.w * scale, h: image.h * scale };
  for (const edge of embedLongEdges(shown)) {
    const size = embedPixelSize(shown, edge);
    const canvas = Object.assign(document.createElement('canvas'), { width: size.w, height: size.h });
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    try {
      ctx.scale(size.w / image.w, size.h / image.h);
      if (vector) {
        if (!drawDrawing(ctx, image, img, { ...assets, scale: size.w / image.w, wet })) return undefined;
        if (withWords) {
          ctx.translate(-image.x, -image.y);
          drawSketchWords(ctx, image, 'light');
        }
      } else {
        const inner = { w: image.w - 2 * IMAGE_FRAME_PADDING, h: image.h - 2 * IMAGE_FRAME_PADDING };
        const view = imageCropNormalizedViewport(inner, natural, image.crop ?? DEFAULT_IMAGE_CROP);
        ctx.fillStyle = BOARD_THEME_COLORS.light.paper;
        ctx.fillRect(0, 0, image.w, image.h);
        ctx.drawImage(img, view.x * natural.w, view.y * natural.h, view.w * natural.w, view.h * natural.h, IMAGE_FRAME_PADDING, IMAGE_FRAME_PADDING, inner.w, inner.h);
      }
      const url = vector ? canvas.toDataURL('image/png') : canvas.toDataURL('image/jpeg', BOARD_FILE_JPEG_QUALITY);
      if (url.startsWith('data:image/') && url.length <= BOARD_FILE_IMAGE_MAX_CHARS) return url;
    } catch {
      return undefined;
    } finally {
      canvas.width = 0;
      wet.release();
    }
  }
  return undefined;
}

/** Each table's row heights as the board draws them (measured on a canvas, estimated without one). */
function measuredRowHeights(elements: readonly BoardElement[]): ReadonlyMap<string, readonly number[]> {
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
  const heights = new Map<string, readonly number[]>();
  for (const element of elements) {
    if (element.type === 'table') heights.set(element.id, ctx ? layoutRasterTableCells(ctx, element, 'light').heights : tableRowHeights(element));
  }
  return heights;
}

/** Builds the board file. */
export async function exportBoardFile(input: BoardFileInput): Promise<BoardFileDownload> {
  const { measures } = input;
  // Scrub text before drawing the preview too. The live board keeps its working sharing links.
  const board: Board = JSON.parse(JSON.stringify(input.board, boardFileJsonReplacer));
  const elements = board.content.elements;
  const assets = await loadPictureAssets(elements, 'light', input.timeoutMs ?? RASTER_IMAGE_LOAD_TIMEOUT_MS, input.looks);
  try {
    const preview = await renderPreview(elements, board.title, measures, assets);
    const keepingWords = sketchesKeepingWords(elements);
    const pictures = elements.filter((element): element is ImageElement => element.type === 'image');
    const loadedPicture = (image: ImageElement): HTMLImageElement | undefined => assets.images.get(assets.imageSources.get(image.id) ?? image.src);
    const embeds = new Map<string, string>();
    const wet = wetStrokePictures();
    for (const image of pictures) {
      const img = loadedPicture(image);
      const uri = img ? embedPicture(image, img, keepingWords.has(image.id), assets, wet) : undefined;
      if (uri !== undefined) embeds.set(image.id, uri);
      await yieldToPage();
    }
    const rowHeights = measuredRowHeights(elements);
    const now = Date.now();
    const assemble = (kept: ReadonlyMap<string, string>, withPreview: boolean): string =>
      serializeBoardFile(
        buildBoardFile(
          board,
          boardFileItems(elements, {
            ...(measures ? { measures } : {}),
            rowHeights: (table: TableElement) => rowHeights.get(table.id) ?? tableRowHeights(table),
            picture: (image) => kept.get(image.id),
            now,
          }),
          {
            ...(withPreview && preview !== undefined ? { preview } : {}),
            ...(input.page !== undefined ? { page: input.page } : {}),
            readingOrder: (items) => orderElementsForReading(items, measures),
          },
        ),
      );
    const fitted = fitBoardFileToBudget(assemble, embeds);
    const dropped = pictures.filter((image) => loadedPicture(image) !== undefined && !fitted.embedded.has(image.id)).length;
    return {
      name: boardFileName(board.title),
      data: new Blob([fitted.text], { type: 'application/json' }),
      tally: { ...assets.tally, failed: assets.tally.failed + dropped },
    };
  } finally {
    assets.release();
  }
}
