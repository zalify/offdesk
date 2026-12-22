import { LOGO_INSET_PERCENT, MIN_LAID_BOX_SIDE, type LaidBox } from '@openartifactsai/motion-core';

const thousandths = (seconds: number): number => Math.round(seconds * 1000) / 1000;

/** The box a picture of shape `ratio` takes in a film of shape `filmRatio`: as big as fits, centred. */
export function pictureBox(ratio: number, filmRatio: number, logo: boolean): LaidBox {
  const relative = ratio / filmRatio;
  const scale = logo ? 1 - (2 * LOGO_INSET_PERCENT) / 100 : 1;
  const [w, h] = [scale * Math.min(1, relative), scale * Math.min(1, 1 / relative)].map((side) => Math.max(MIN_LAID_BOX_SIDE, thousandths(side))) as [number, number];
  return { x: thousandths((1 - w) / 2), y: thousandths((1 - h) / 2), w, h };
}
