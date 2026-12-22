import type { LaidBox } from '@openartifactsai/motion-core';

/** The box of the circle a face takes in the picture, from its centre and width (fractions of the picture). */
export function faceCircle(face: { x: number; y: number; w: number }, frame: { width: number; height: number }): LaidBox {
  const tall = (face.w * frame.width) / frame.height;
  const round = (value: number): number => Math.round(value * 1000) / 1000;
  return { x: round(face.x - face.w / 2), y: round(face.y - tall / 2), w: round(face.w), h: round(tall) };
}
