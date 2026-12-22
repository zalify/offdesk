import type { FilmSeconds, PlaySeconds, ScoreData } from '@openartifactsai/motion-core';
import type { RenderMode, StageMeta } from '../protocol.ts';
import type { CaptionLayer } from './captions.ts';
import type { LaidLayer } from './laid/layer.ts';
import type { Kit } from './kit/index.ts';
import type { SceneClock } from './recut.ts';

/** window.CUT, as checked: everything the stage calls on it. */
export interface Cut {
  width: number;
  height: number;
  fps: 24 | 30 | 60;
  duration: number;
  background: string;
  chapters: unknown;
  /** The speed the film asks to play at, as written; read with the film's length. */
  speed: unknown;
  render(t: FilmSeconds, kit: Kit): unknown;
  init: ((kit: Kit) => unknown) | null;
  score: ((builder: unknown, kit: Kit) => unknown) | null;
  narration: unknown;
}

/** The one film this frame loads. */
export const film = {
  cut: null as Cut | null,
  kit: null as Kit | null,
  meta: null as StageMeta | null,
  /** null: nobody retimed the scenes, so played time is the film's own. */
  clock: null as SceneClock | null,
  captions: null as CaptionLayer | null,
  captionOverride: null as boolean | null,
  /** What a person laid over the film by hand (modules/laid.json). */
  laid: null as LaidLayer | null,
  loaded: false,
  /** The score as the film wrote it, on its own time; recorded after every scene's init. */
  score: null as ScoreData | null,
  scored: false,
  mode: 'rough' as RenderMode,
  /** Film seconds per played second at the moment drawn last. */
  rate: 1,
  /** Played seconds per second while the page plays: clips keep up with it. */
  pace: 1,
  played: 0 as PlaySeconds,
};

/** The film's own time at played time `t`, and the played length. */
export function filmAt(t: PlaySeconds): { T: FilmSeconds; rate: number } {
  const cut = film.cut;
  if (!cut) return { T: t as number as FilmSeconds, rate: 1 };
  const clock = film.clock;
  if (!clock) return { T: Math.min(cut.duration, t) as FilmSeconds, rate: 1 };
  const at = clock.at(t);
  // The parts' lengths are rounded to 1e-6, so their sum can miss the cut's duration: the played end draws the cut's own end.
  return { T: (t >= clock.duration ? cut.duration : Math.min(cut.duration, at.T)) as FilmSeconds, rate: at.rate };
}

/** How long the film plays: its scenes, and on to the end of a laid video that runs past them. */
export const playedDuration = (): number => Math.max(film.clock?.duration ?? film.cut?.duration ?? 0, film.laid?.plan.end ?? 0);

/** A thing a film gave back that may be a promise. */
export const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  value !== null && (typeof value === 'object' || typeof value === 'function') && typeof Reflect.get(value, 'then') === 'function';
