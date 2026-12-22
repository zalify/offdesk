import { surfaceOn, type SurfaceMaker } from '../gif/surface.ts';

/** A MOV's frames are drawn on nothing, so what the film leaves clear stays transparent. */
export const createAlphaSurface: SurfaceMaker = (size) => surfaceOn(size, null);
