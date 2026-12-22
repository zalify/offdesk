import type { StageCaption } from '../protocol.ts';
import { srect } from './kit/geometry.ts';

/** The caption the stage shows now, its words and their box in film pixels; `null` when none shows. */
export function captionBox(stage: HTMLElement): StageCaption | null {
  let layer: HTMLElement | null = null;
  for (const child of Array.from(stage.children)) if (child instanceof HTMLElement && child.classList.contains('film-caption')) layer = child;
  const words = layer?.firstElementChild;
  if (layer === null || layer.style.visibility === 'hidden' || !(words instanceof HTMLElement)) return null;
  const text = words.textContent ?? '';
  if (!/\S/.test(text)) return null;
  const box = srect(words);
  return box.w >= 1 && box.h >= 1 ? { text, x: box.x, y: box.y, w: box.w, h: box.h } : null;
}
