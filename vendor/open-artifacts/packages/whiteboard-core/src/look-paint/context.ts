/**
 * What every painted medium works with: the surface and the paper under it,
 * a shape made ready as a wash, a line made ready for a brush, and how a
 * medium handles both.
 */

import type { PaintDice } from './noise.ts';
import type { Patch, Ring } from './raster.ts';
import type { Rgb, ScratchPlanes, Surface } from './surface.ts';

/** A surface being painted, with its paper and where it lies in the frame. */
export interface PaintContext extends Surface {
  /** Pixels per paint unit (1/800 of the drawing's paint span). */
  unit: number;
  /** The frame's sides on this surface, in pixels. */
  sides: readonly [number, number, number, number];
  /** Where this surface's origin lies on the paper's grain, in pixels. */
  x: number;
  y: number;
  /** The paper's tooth and grain, as textures. */
  tooth: Float32Array;
  rough: Float32Array;
  /** The color of the paper a wash lies on. */
  paper: Rgb;
  /** Pale ink, for a dark board where nothing lies under the ink. */
  chalk: Rgb | undefined;
  /** How high the stacked cut paper is at each pixel (cut paper only). */
  height: Uint8Array;
  /** Lines at least this wide are walls of paint rather than pen lines. */
  wall: number;
  scratch: ScratchPlanes;
}

/** A shape's main direction, and how strongly it runs that way (0–1). */
export interface Way {
  x: number;
  y: number;
  long: number;
}

/** A filled shape made ready for a medium. */
export interface Wash {
  patch: Patch;
  covered: Float32Array;
  /** How deep each pixel lies inside the shape. */
  deep: Float32Array;
  thick: number;
  colour: Rgb;
  /** Painted in the pen's own color. */
  ink: boolean;
  alpha: number;
  rings: readonly Ring[];
  box: readonly [number, number, number, number];
  /** Which frame sides the shape runs to: left, top, right, bottom. */
  runsTo: readonly [boolean, boolean, boolean, boolean];
  /** Spans the frame from side to side. */
  level: boolean;
  seed: number;
  dice: PaintDice;
  way(): Way;
  /** The shape's relief: positive where it faces the light. */
  light(): Float32Array;
}

/** A line made ready for a medium. */
export interface Line {
  patch: Patch;
  rings: readonly Ring[];
  width: number;
  dashes: readonly number[];
  /** The line's color, or `undefined` for the pen's own ink. */
  colour: Rgb | undefined;
  alpha: number;
  /** Per ring: it outlines a filled shape. */
  round: readonly boolean[];
  /** The shape the line outlines is at least half opaque. */
  leaf: boolean;
  /** The line has round caps. */
  rounded: boolean;
  /** The shape the line outlines shows color of its own. */
  shows: boolean;
  dice: PaintDice;
  /** Segments to leave out: they run along the frame. */
  lifts: (from: readonly [number, number], to: readonly [number, number]) => boolean;
  /** Called with the line's coverage once it is laid, before it is shown. */
  shown(cover: Float32Array): void;
}

/** A painting medium: how it roughens outlines and paints washes and lines. */
export interface Medium {
  /** How far outlines wander: roughness and how much each shape bends, in paint units. */
  wander: readonly [number, number];
  /** Room round a shape for the paint that spills past it, in paint units. */
  pad: number;
  ink: Rgb;
  /** Scale of the paper's tooth and grain textures. */
  tooth: number;
  rough: number;
  /** Everything lies on one sheet of paper. */
  sheet: boolean;
  /** Shapes stack as sheets of cut paper. */
  stacked: boolean;
  area(context: PaintContext, wash: Wash): void;
  line(context: PaintContext, line: Line): void;
}
