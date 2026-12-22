import type { Join, JoinName } from './joins.ts';

export const SECTION_NAMES = ['place', 'slam', 'many', 'pull', 'taps', 'hold', 'photos', 'free', 'belt'] as const;
export type SectionName = (typeof SECTION_NAMES)[number];

/** What a chapter chose, so that the next one chooses differently. */
export interface ChapterMemory {
  name: SectionName;
  ground: string;
  kind: string;
  dir: string;
  style: string;
  layout: string;
  /** It shows people or photos, which a join drawn across the frame must not cross. */
  faces: boolean;
}

/** The film's sections as a whole: the beat, what the chapter before chose, the joins used and where each one is. */
export interface Reel {
  beat(): number;
  last: ChapterMemory | null;
  used: JoinName[];
  /** Joins by the film second (in ms) where they cut, for the chapter before to draw its half. */
  seams: Map<number, Join>;
  /** The film's first chapter, which seeds the picks. */
  first: string;
}

export const seamKey = (seconds: number): number => Math.round(seconds * 1000);

export function makeReel(): Reel {
  return {
    beat() {
      const w: unknown = Reflect.get(window, 'W');
      const beat: unknown = w !== null && typeof w === 'object' ? Reflect.get(w, 'beat') : undefined;
      return typeof beat === 'number' && beat > 0 && Number.isFinite(beat) ? beat : 0.48;
    },
    last: null,
    used: [],
    seams: new Map(),
    first: '',
  };
}
