import { MAX_SLIDE_ASPECT, SLIDE_SIZE_PRESETS, slideDimensions, type DeckSize } from '@openartifactsai/slides-core';

export function importSize(width: number, height: number) {
  const ratio = width / height;
  const preset = SLIDE_SIZE_PRESETS.find(p => Math.abs(p.width / p.height / ratio - 1) < 0.002);
  const aspect = Math.max(ratio, 1 / ratio);
  const long = Math.min(MAX_SLIDE_ASPECT, Math.round(aspect * 1000) / 1000);
  const size: DeckSize = preset?.size ?? (width > height ? `${long}:1` : `1:${long}`);
  return { size, ...slideDimensions(size), padded: aspect > MAX_SLIDE_ASPECT };
}
