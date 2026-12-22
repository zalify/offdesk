import { uiText } from '../i18n/labels.ts';
import { PICTURE_TAG } from '@openartifactsai/motion-core';
export interface Tile {
  image: ImageBitmap;
  caption: string;
}

const limit = 900 * 1024;

/** Each row starts with the untouched frame during a control comparison. */
export async function contactSheet(tiles: (Tile | null)[], distinct: boolean, columns?: number): Promise<Blob> {
  const sample = tiles.find((t) => !!t);
  if (!sample) throw new Error(uiText('None of the requested frames could be drawn.'));
  const { width, height } = sample.image;
  const ratio = width / height;
  const across =
    columns ??
    Math.min(
      tiles.length,
      distinct ? (ratio >= 1.7 ? 2 : ratio >= 0.85 ? 3 : 4) : tiles.length <= 4 ? (ratio >= 1 ? 2 : 4) : ratio >= 1 ? 4 : 6,
    );
  const rows = Math.ceil(tiles.length / across);
  const widthLimit = Math.min(width, Math.floor(1800 / across), Math.floor((3400 * ratio) / rows));
  const cell = Math.max(16, widthLimit),
    h = Math.max(9, Math.round(cell / ratio));
  const canvas = document.createElement('canvas');
  canvas.width = across * cell;
  canvas.height = (h + 26) * rows;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error(uiText('Cannot draw a contact sheet.'));
  ctx.fillStyle = '#161719';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = '500 14px system-ui,sans-serif';
  ctx.imageSmoothingQuality = 'high';
  tiles.forEach((tile, index) => {
    if (!tile) return;
    const x = (index % across) * cell,
      y = Math.floor(index / across) * (h + 26);
    ctx.drawImage(tile.image, x, y, cell, h);
    ctx.fillStyle = '#f7f7f7';
    ctx.fillText(tile.caption, x + 7, y + h + 18, Math.max(1, cell - 14));
  });
  const nonce = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  const note = new TextEncoder().encode(PICTURE_TAG + nonce);
  for (const quality of [0.91, 0.8, 0.64, 0.45, 0.28]) {
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.size + note.length + 4 > limit) continue;
    // A JPEG comment identifies a temporary sheet without relying on its name.
    return new Blob([blob.slice(0, 2), Uint8Array.of(255, 254, 0, note.length + 2), note, blob.slice(2)], { type: 'image/jpeg' });
  }
  throw new Error(uiText('The contact sheet is too large. Try fewer times.'));
}
