/**
 * How a scene comes on after the one before it: `"enter"` in `scenes.json`. The scene before is held as a picture of
 * its last moment, laid over the stage and taken away as the new scene comes on. Every function here is pure: the
 * stage, stills and every export draw an entrance from the same numbers.
 */

export const SCENE_ENTER_KINDS = ['fade', 'push', 'wipe', 'iris'] as const;
export type SceneEnterKind = (typeof SCENE_ENTER_KINDS)[number];

/** What a pick or a check may name: an entrance kind, or `cut`. */
export const ENTER_CHOICES = ['cut', ...SCENE_ENTER_KINDS] as const;
export type EnterChoice = (typeof ENTER_CHOICES)[number];

export interface SceneEnter {
  kind: SceneEnterKind;
  /** Seconds, above 0 and at most {@link MAX_ENTER_SECONDS}. */
  dur: number;
}

/** An entrance's length when `"enter"` names only its kind. */
export const DEFAULT_ENTER_SECONDS = 0.6;
/** The longest entrance. */
export const MAX_ENTER_SECONDS = 1.5;
/** Shorter than this, an entrance cannot be seen, and the scene cuts in. */
export const MIN_ENTER_SECONDS = 0.1;

export const isSceneEnterKind = (value: unknown): value is SceneEnterKind =>
  typeof value === 'string' && (SCENE_ENTER_KINDS as readonly string[]).includes(value);

/**
 * Reads a scene's `"enter"`: `"fade"`, `{"kind": "iris", "dur": 1}` and so on. `enter` is null for a cut; `odd` says the
 * value was there but is not one the player knows, so the scene cuts in and the page warns (a film never fails to
 * load for it). `"cut"` and a missing value are plain cuts.
 */
export function readSceneEnter(value: unknown): { enter: SceneEnter | null; odd: boolean } {
  const whole = value !== null && typeof value === 'object' && !Array.isArray(value);
  const given = typeof value === 'string' ? value : whole ? Reflect.get(value, 'kind') : null;
  const kind = typeof given === 'string' ? given.trim().toLowerCase() : '';
  const written = whole ? Reflect.get(value, 'dur') : undefined;
  const dur = written === undefined ? DEFAULT_ENTER_SECONDS : written;
  if (isSceneEnterKind(kind) && typeof dur === 'number' && Number.isFinite(dur) && dur > 0)
    return { enter: { kind, dur: Math.min(dur, MAX_ENTER_SECONDS) }, odd: false };
  return { enter: null, odd: value !== undefined && kind !== 'cut' };
}

/**
 * How long an entrance plays: its own length, never longer than the scene before it or the one coming on, as each is
 * played. Under {@link MIN_ENTER_SECONDS} it is 0: a cut.
 */
export function enterSeconds(enter: SceneEnter | null, before: number, own: number): number {
  if (enter === null) return 0;
  const dur = Math.min(enter.dur, before, own);
  return dur >= MIN_ENTER_SECONDS ? dur : 0;
}

/** Eased in and out (cubic): how far on an entrance is at `x`, 0 to 1 of its length. */
export function enterProgress(x: number): number {
  const at = Math.max(0, Math.min(1, x));
  return at < 0.5 ? 4 * at * at * at : 1 - Math.pow(2 - 2 * at, 3) / 2;
}

/**
 * How the held picture of the scene before and the scene coming on are drawn `k` (eased, 0 to 1) into an entrance on
 * a `width` × `height` stage. `clipPath` and `translate` are CSS values for the picture; `incoming` moves the scene
 * coming on (and the effects canvas, where it is the stage's own) in a push, or is null.
 */
export interface EnterLook {
  opacity: number;
  clipPath: string;
  translate: string;
  incoming: string | null;
}

const px = (value: number): number => Math.round(value * 100) / 100;

export function enterLook(kind: SceneEnterKind, k: number, width: number, height: number): EnterLook {
  const along = Math.max(0, Math.min(1, k));
  switch (kind) {
    case 'fade':
      return { opacity: px(1 - along), clipPath: 'none', translate: 'none', incoming: null };
    case 'wipe':
      // The picture keeps the right part the scene coming on has not yet reached.
      return { opacity: 1, clipPath: `inset(0px 0px 0px ${px(along * width)}px)`, translate: 'none', incoming: null };
    case 'iris': {
      // All but a circle that grows from the middle until it covers the corners.
      const r = (along * Math.hypot(width, height)) / 2;
      const clipPath =
        r > 0
          ? `path(evenodd, "M0 0H${width}V${height}H0Z M${px(width / 2 - r)} ${px(height / 2)}a${px(r)} ${px(r)} 0 1 0 ${px(2 * r)} 0a${px(r)} ${px(r)} 0 1 0 ${px(-2 * r)} 0Z")`
          : 'none';
      return { opacity: 1, clipPath, translate: 'none', incoming: null };
    }
    case 'push':
      return { opacity: 1, clipPath: 'none', translate: `${px(-along * width)}px 0px`, incoming: `${px((1 - along) * width)}px 0px` };
    default: {
      const never: never = kind;
      return never;
    }
  }
}
