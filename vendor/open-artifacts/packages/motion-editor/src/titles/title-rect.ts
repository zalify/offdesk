import { keepTitleInFrame, type HandTitle } from '@openartifactsai/motion-core';
import type { FilmRect, TitleBox } from '@openartifactsai/motion-stage';

/** Where a title stands on the picture, in film pixels. */
export function titleRect(title: HandTitle, box: TitleBox, frame: { width: number; height: number }): FilmRect {
  const at = keepTitleInFrame(title, box, frame);
  return { x: at.x * frame.width - box.w / 2, y: at.y * frame.height - box.h / 2, w: box.w, h: box.h };
}
