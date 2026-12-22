/**
 * The shapes a film can be made again in, as the export dialog offers them. A film has one size;
 * another shape is a second film the agent makes, never a crop of this one.
 */

import { FILM_SHAPES, FILM_SHAPE_IDS, ratioShape, sameShape, sizeRatioName, wholeRatio, type FilmShape, type FilmShapeId } from '@openartifactsai/motion-core';

export interface FilmSize {
  width: number;
  height: number;
}

/** What the person picked: the film's own shape, a named one, or a ratio they typed. */
export type ShapeChoice = { kind: 'own' } | { kind: 'named'; id: FilmShapeId } | { kind: 'typed'; across: number; down: number };

export const OWN_SHAPE: ShapeChoice = { kind: 'own' };

export { sameShape };

/** The size's ratio as it is shown (`16:9`, `21:9`, `2.39:1`); empty for a size with no pixels. */
export function ratioOf(size: FilmSize): string {
  return size.width > 0 && size.height > 0 ? sizeRatioName(size) : '';
}

/** How the film's own shape is put beside its picker: its ratio, or its size when no small ratio makes it. */
export const ownShapeDetail = (size: FilmSize): string => (wholeRatio(size) === null ? `${size.width} × ${size.height}` : ratioOf(size));

/** The named shape the size has, if any. */
export function shapeIdOf(size: FilmSize): FilmShapeId | null {
  return FILM_SHAPE_IDS.find((id) => sameShape(FILM_SHAPES[id], size)) ?? null;
}

/**
 * The shape to make for a choice: null for none (the film's own, or a ratio the same as it), `unusable` for a typed
 * ratio that cannot be made.
 */
export function chosenShape(choice: ShapeChoice, own: FilmSize): FilmShape | 'unusable' | null {
  let shape: FilmShape | null;
  switch (choice.kind) {
    case 'own':
      return null;
    case 'named':
      shape = FILM_SHAPES[choice.id];
      break;
    case 'typed': {
      const made = ratioShape([choice.across, choice.down]);
      shape = made === null ? null : { ratio: made.ratio, width: made.width, height: made.height };
      break;
    }
    default: {
      const never: never = choice;
      return never;
    }
  }
  if (shape === null) return 'unusable';
  return sameShape(shape, own) ? null : shape;
}

/** Where a typed ratio starts: 21:9, or 4:3 for a film that is 21:9 already. */
export function typedStart(own: FilmSize): ShapeChoice {
  const wide: ShapeChoice = { kind: 'typed', across: 21, down: 9 };
  return chosenShape(wide, own) === null ? { kind: 'typed', across: 4, down: 3 } : wide;
}
