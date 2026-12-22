/**
 * Limits of a screen sketch (an image drawn from a small piece of HTML) and
 * the reasons a sketch is not drawn. The reasons are what the board tells
 * the agent, word for word.
 */

export const SCREEN_SKETCH_LIMITS = {
  /** Longest markup. */
  chars: 16_000,
  /** Most tags, and most text runs kept. */
  tags: 400,
  /** Deepest nesting. */
  depth: 16,
  /** Most pieces of text drawn; past it the screen shows as a grey box. */
  words: 120,
  /** Narrowest and widest a screen is drawn. */
  minWidth: 200,
  maxWidth: 1200,
  /** Tallest a screen is drawn, its title included. */
  maxHeight: 4000,
  /** Largest gap between parts. */
  maxGap: 96,
  /** Most grid columns. */
  maxColumns: 12,
  /** Longest drawing. */
  svgChars: 36_000,
  /** Layout work one screen may take. */
  work: 50_000,
  /** Work all the screens of one board may take together. */
  boardWork: 800_000,
  /** Screens remembered between drawings. */
  remembered: 1024,
} as const;

/** Width and height of a screen that has no `w`, or is not drawn. */
export const SCREEN_SKETCH_FALLBACK_SIZE = 240;

/** The styles a screen sketch may be drawn in (none: pen). */
export const SCREEN_SKETCH_STYLES = ['draft', 'marker', 'blueprint', 'comic'] as const;

const NOT_DRAWN = 'sketch not drawn: ';

/** Why a screen sketch is not drawn. */
export const SCREEN_SKETCH_REASONS = {
  noMarkup: `${NOT_DRAWN}no html`,
  noWidth: `${NOT_DRAWN}no w`,
  boardFull: `${NOT_DRAWN}too many screens on this board`,
  tooMuchWork: `${NOT_DRAWN}over the work or drawing limit`,
  failed: `${NOT_DRAWN}its layout failed`,
  picture: `${NOT_DRAWN}a picture is here, add a new element`,
} as const;

/** The reason for a screen past one of its limits (`what` names it, e.g. "400 tags"). */
export function overLimitReason(what: string): string {
  return `${NOT_DRAWN}over ${what}`;
}

/** How a reason reads to a person: the board is full, the screen holds too much, or something else went wrong. */
export type ScreenSketchTrouble = 'budget' | 'over' | 'fault';

/** The kind of trouble behind a reason. */
export function screenSketchTrouble(reason: string): ScreenSketchTrouble {
  if (reason === SCREEN_SKETCH_REASONS.boardFull) return 'budget';
  const faults: readonly string[] = [SCREEN_SKETCH_REASONS.noWidth, SCREEN_SKETCH_REASONS.failed, SCREEN_SKETCH_REASONS.noMarkup, SCREEN_SKETCH_REASONS.picture];
  return faults.includes(reason) ? 'fault' : 'over';
}

/** A screen's width: rounded and kept within the limits. */
export function screenSketchWidth(width: number): number {
  return Math.round(Math.min(SCREEN_SKETCH_LIMITS.maxWidth, Math.max(SCREEN_SKETCH_LIMITS.minWidth, width)));
}

/** Thrown when a screen takes more work than {@link SCREEN_SKETCH_LIMITS.work}. */
export class SketchWorkExceeded extends Error {
  constructor() {
    super('screen sketch work exceeded');
  }
}

/** Counts layout work and stops a screen that takes too much. */
export class SketchWork {
  spent = 0;
  readonly limit: number;

  constructor(limit: number = SCREEN_SKETCH_LIMITS.work) {
    this.limit = limit;
  }
  spend(amount: number): void {
    this.spent += amount;
    if (this.spent > this.limit) throw new SketchWorkExceeded();
  }
}
