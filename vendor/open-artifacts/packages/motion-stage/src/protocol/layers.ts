import type { FilmSeconds, PlaySeconds, RetouchProperty, TextAlign } from '@openartifactsai/motion-core';

export type LayerKind = 'ground' | 'group' | 'shape' | 'image' | 'text';

/** What the list calls a drawing that has no name of its own; '' where its kind says enough. */
export type LayerDrawn = '' | 'graphic' | 'drawing' | 'group' | 'line' | 'path' | 'polygon';

export type LayerEffect = 'fade' | 'grow' | 'left' | 'right' | 'top' | 'bottom';

/**
 * How a layer comes on or goes, as far as its opacity and its box tell: `how` is null where they cannot (better no
 * word than a wrong one), and empty where it just appears.
 */
export interface LayerMotion {
  how: LayerEffect[] | null;
  from: PlaySeconds;
  to: PlaySeconds;
}

/** x, y, width and height in film pixels. */
export type LayerBox = [number, number, number, number];

/** A point or a step across and down, in film pixels unless said otherwise. */
export interface LayerPoint {
  x: number;
  y: number;
}

/**
 * Where a layer stands on the picture, for the frame that moves, scales, stretches and turns it: how many film pixels
 * one of its own units makes across and down (negative where it is mirrored), the point it scales about, the move,
 * size, turn and stretch laid on it now, its box as drawn now, and its middle.
 */
export interface LayerPlace {
  per: LayerPoint;
  pivot: LayerPoint;
  /** The move laid on it, in its own units. */
  by: LayerPoint;
  size: number;
  whole: { x: number; y: number; w: number; h: number };
  turn: number;
  tall: number;
  about: LayerPoint;
}

/** A point of a shape's outline, in the shape's own units. `of`: -1 a point the outline goes through, -2 the one handle of a quadratic curve, else the point this curve handle belongs to. */
export interface LayerOutlinePoint {
  x: number;
  y: number;
  of: number;
}

/** An outline of a shape whose points can be pulled by hand. */
export interface LayerOutline {
  /** Which of the thing's outlines it is; '' for a shape's only one. */
  key: string;
  /** The outline as drawn now, for the page to draw over the picture; '' where the shape itself shows it. */
  d: string;
  /** From the shape's own units to film pixels, as a b c d e f. */
  m: [number, number, number, number, number, number];
  pts: LayerOutlinePoint[];
}

/**
 * How the film itself draws a layer at the moment on show, for the controls that change it by hand. A value is null
 * where nothing a person sets would show, or where the film changes it in the course of the stretch.
 */
export interface LayerLook {
  /** The classes it has at every moment read, as many as the record can hold. */
  cls: string;
  /** Which it is of how many like elements, and maybe a print of its words (a `RetouchLayer` kin); null: none. */
  kin: string | null;
  /** For a g inside an svg that a hide would hold on: what the hide is also found by (a `RetouchLayer` parts). */
  parts?: string;
  /** The moment of the stretch on show, in the stretch's own seconds (a scene's from its start). */
  at: FilmSeconds;
  fill: string | null;
  ink: string | null;
  radius: number | null;
  /** The largest radius that would still show: half its shorter side. */
  most: number;
  size: number | null;
  /** The film's own translate, "x y" in px; null: it cannot be moved by hand. */
  move?: string | null;
  /** The film's own rotate in degrees; absent or null: it cannot be turned by hand. */
  turn?: number | null;
  /** Its height over its width's scale; absent or null: it cannot be stretched by hand. */
  tall?: number | null;
  /** Where it stands, while it can be moved or scaled. */
  place?: LayerPlace;
  /** 0: it can be duplicated. */
  copy?: 0;
  /** What pulled points are held to: a hash of the outline as the film writes it. Absent: none can be pulled. */
  points?: string | null;
  /** The outlines whose points can be pulled, while `points` is set. */
  outlines?: LayerOutline[];
  /** A duplicate a person made. */
  twin?: true;
  hidden: 0 | null;
  svgfill: string | null;
  svgstroke: string | null;
  /** A shape whose fill shows even where no colour is offered for it (a gradient): its stroke is a Stroke, not a Color. */
  filled?: true;
  /** The id of the entry of the record that marks it. */
  entry: string | null;
  /** That entry was found by its turn, not its print, on a thing with words: it may be another thing. */
  loose: boolean;
  /** The entry's own moment lies in the stretch on show. */
  home: boolean;
  /** What of the entry no longer counts here: the film's own style now says otherwise. */
  lapsed: RetouchProperty[];
}

export interface LayerRow {
  /** `<stretch>:<place>/<tag>`, with `+` for a node made anew at the same place and `*` for a pack of alike things. */
  id: string;
  kind: LayerKind;
  /** A shape that is round (a dot, a circle). */
  round: boolean;
  name: string;
  /** The name is the class the film's code calls it by (no label was given): words name it before it in the list. */
  coded?: boolean;
  /** held: something that holds it was hidden by hand; own: it was. */
  hidden: 'held' | 'own' | false;
  /** The id of what was hidden, where `hidden` is 'held'. */
  under: string | null;
  own: boolean;
  /** How many alike things a pack holds; 0: no pack. */
  many: number;
  texts: string[];
  /** When it is on in the stretch read, as played. Six at most. */
  spans: Array<[PlaySeconds, PlaySeconds]>;
  /** Where to look at it: the first moment it is as solid as it gets and at rest. */
  at: PlaySeconds;
  enter: LayerMotion;
  leave: LayerMotion;
  /** Its box at the moment on show; null: not on the picture then. */
  box: LayerBox | null;
  /** The box round its words alone, for a line of words. */
  wordsBox: LayerBox | null;
  look: LayerLook | null;
  kids: LayerRow[];
  /** The one shape that is all a drawing's row holds: the row's colours are that shape's. */
  sole: LayerRow | null;
  /** Everything the svg draws is listed under the row, so a colour set on the row leaves nothing behind. */
  whole: boolean;
  drawn: LayerDrawn;
  /** As large as the picture, but no Background: only the list picks it. */
  full: boolean;
}

export interface LayersReport {
  seq: number;
  from: PlaySeconds;
  to: PlaySeconds;
  /** The moment on show, which the boxes and looks are of. */
  at: PlaySeconds;
  /** The record's entries for the stretch on show that find nothing, or another entry's thing. */
  lost: string[];
  /** Of those, the hides whose thing another entry's hide hides all the same. */
  underHide: string[];
  /** null: no reading (the film is not loaded, a newer question came, or the film's render gives promises). */
  rows: LayerRow[] | null;
}

/** How the film itself sets one line of words, as the text style controls read it. null: nothing a person sets would show. */
export interface TypeLook {
  weight: number | null;
  italic: 0 | 1 | null;
  px: number | null;
  leading: number | 'normal' | null;
  tracking: number | null;
  align: TextAlign | null;
  /**
   * Its typeface: the stack it wears (`sans`, `serif`, `mono`, `display`), or the first family its font stack names.
   * Where the page offers typefaces, a stack its own code names takes the place of what that stack came to.
   */
  face: string | null;
}

/** A style of a line of words that its words may each set for themselves. */
export type OwnTextStyle = 'weight' | 'italic' | 'px' | 'tracking' | 'ink' | 'face';

/** How the film itself draws the thing an id names, read with no change by hand on the stage. */
export interface AskedLook extends TypeLook {
  cls: string;
  kin: string | null;
  at: FilmSeconds;
  fill: string | null;
  ink: string | null;
  radius: number | null;
  most: number;
  size: number | null;
  hidden: 0 | null;
  entry: string | null;
  home: boolean;
  lapsed: RetouchProperty[];
  /** The head of its font stack; '': none that is a plain name. */
  /** A duplicate made by hand: its words are styled as its original's. */
  twin?: true;
  family: string;
  /**
   * The styles every word of the line sets for itself, so a change laid on the line would show on none of them. Each
   * is null above. Absent: none.
   */
  own?: OwnTextStyle[];
  /** Inline styles that a line-wide edit would replace. Animated styles are omitted. */
  variants?: {
    ink: string[];
    weight: number[];
    italic: number[];
    px: number[];
    relative: OwnTextStyle[];
  };
  /**
   * The line's font size where its words set their own size but not their own letter spacing: letter spacing is laid
   * in ems of the line's size, and shown in pixels by it. Absent: `px` says it, or there is none to tell.
   */
  linePx?: number;
  /** Asked with typefaces offered: what `face` came to, as the line shows it; null where `face` is. */
  shows?: string | null;
}
