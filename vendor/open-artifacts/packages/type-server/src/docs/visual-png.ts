/** A chart or drawing as pixels, for a screenshot or a Word reader that needs a bitmap. */
import type { RenderedVisual } from '@openartifactsai/docs-core';
import { findChrome, launchChrome, type Page } from './chrome.ts';
import { oneAtATime, within } from './print.ts';

const IMAGE_PAGE = 'data:text/html,' + encodeURIComponent(`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:">`);

/** Only the renderer's SVG travels into the browser, as an image. It never becomes part of the page. */
async function pngIn(page: Page, drawing: RenderedVisual): Promise<Buffer> {
  const width = Math.ceil(drawing.width);
  const height = Math.ceil(drawing.height);
  if (!(width > 0 && height > 0 && width <= 8192 && height <= 8192 && width * height <= 17_000_000)) throw new Error('The drawing is too large for a screenshot.');
  const data = Buffer.from(drawing.svg).toString('base64');
  const image = await page.evaluate<string>(`(async () => {
    const image = new Image();
    image.src = 'data:image/svg+xml;base64,${data}';
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = ${width};
    canvas.height = ${height};
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  })()`);
  const prefix = 'data:image/png;base64,';
  if (!image.startsWith(prefix)) throw new Error('Chrome could not draw the image.');
  return Buffer.from(image.slice(prefix.length), 'base64');
}

/** Reuse the same tab for a whole file. */
function drawInChrome<T>(run: (page: Page) => Promise<T>): Promise<T> {
  return oneAtATime(async () => {
    const chrome = findChrome();
    if (!chrome) throw new Error('Drawing a PNG requires Chrome or Chromium.');
    const browser = await launchChrome(chrome);
    try {
      const page = await browser.page();
      await page.navigate(IMAGE_PAGE);
      return await within(run(page), 60_000, 'drawing images');
    } finally {
      await browser.close();
    }
  });
}

export function visualPng(drawing: RenderedVisual): Promise<Buffer> {
  return drawInChrome(page => pngIn(page, drawing));
}

/** The SVG still travels in the file when this machine cannot make a PNG. */
export async function wordPreviews(drawings: ReadonlySet<RenderedVisual>): Promise<Map<RenderedVisual, Buffer>> {
  const pictures = new Map<RenderedVisual, Buffer>();
  if (drawings.size) {
    await drawInChrome(async page => {
      for (const drawing of drawings) {
        const png = await pngIn(page, drawing).catch(() => null);
        if (png) pictures.set(drawing, png);
      }
    }).catch(() => undefined);
  }
  return pictures;
}
