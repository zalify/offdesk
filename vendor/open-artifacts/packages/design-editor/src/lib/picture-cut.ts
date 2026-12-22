import { uiText } from '../i18n/locale.ts';
/**
 * The pure parts of editing a picture's pixels (Erase, Restore, Remove
 * background): where the picture is drawn inside its box, the outline an
 * agent writes for Remove background, and which picture an edited one came
 * from, so it can go back to the original.
 */

export type BrushMode = 'erase' | 'restore';

/** The brush's diameter in screen pixels. */
export const BRUSH_MIN = 4;
export const BRUSH_MAX = 200;
export const BRUSH_DEFAULT = 40;
/** The longest side the brush works at; larger pictures are scaled down for it. */
export const BRUSH_LONGEST = 2560;

/** Words shown for the picture tools. */
export const PICTURE_WORDS = {
  erase: uiText('Erase'),
  restore: uiText('Restore'),
  cutOut: uiText('Cut out'),
  removeBackground: uiText('Remove background'),
  removingBackground: uiText('Removing background\u2026'),
  working: uiText('Working on this image\u2026'),
  asksAgent: uiText('Asks the agent'),
  resetOriginal: uiText('Reset to original'),
  brushSize: uiText('Brush size'),
  undoStroke: uiText('Undo stroke'),
  done: uiText('Done'),
  saving: uiText('Saving\u2026'),
  notEditable: uiText('This image can\u2019t be edited here. You can unlock it or replace it with an upload.'),
  notSaved: uiText('The image edit wasn\u2019t saved. Try again.'),
  cutoutFailed: uiText('Couldn\u2019t remove the background. You can try again or use Erase.'),
} as const;

/** The attribute an agent writes on an `<img>` with the outline of its subject. */
export const CUTOUT_ATTRIBUTE = 'data-photo-cutout';
/** How long a Remove background request is waited for. */
export const CUTOUT_WAIT_MS = 60 * 60 * 1000;

/** Where a picture of `natural` size is drawn in a box of `box` size with this `object-fit`, in box pixels. */
export function fittedPicture(fit: string | undefined, box: { width: number; height: number }, natural: { width: number; height: number }): { x: number; y: number; width: number; height: number } {
  const { width: bw, height: bh } = box;
  const { width: nw, height: nh } = natural;
  if (!(nw > 0 && nh > 0) || !fit || fit === 'fill') return { x: 0, y: 0, width: bw, height: bh };
  let scale: number;
  if (fit === 'cover') scale = Math.max(bw / nw, bh / nh);
  else if (fit === 'contain') scale = Math.min(bw / nw, bh / nh);
  else if (fit === 'none') scale = 1;
  else if (fit === 'scale-down') scale = Math.min(1, bw / nw, bh / nh);
  else return { x: 0, y: 0, width: bw, height: bh };
  const width = nw * scale;
  const height = nh * scale;
  return { x: (bw - width) / 2, y: (bh - height) / 2, width, height };
}

/** The scale that keeps a picture's longest side within `longest`. */
export const workingScale = (width: number, height: number, longest = BRUSH_LONGEST): number => Math.min(1, longest / Math.max(width, height, 1));

/** The centres of the dabs that paint a stroke from `from` to `to`, spaced a quarter of the radius apart (the first dab of a stroke has no `from`). */
export function strokeDabs(from: readonly [number, number] | null, to: readonly [number, number], radius: number): [number, number][] {
  if (!from) return [[to[0], to[1]]];
  const gap = Math.max(1, radius / 4);
  const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / gap));
  const out: [number, number][] = [];
  for (let i = 1; i <= steps; i++) out.push([from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps]);
  return out;
}

/** An outline: rings of points from 0 to 1 across and down the picture. */
export interface Outline {
  rings: [number, number][][];
}

/** The most text and points an outline may have. */
const OUTLINE_MAX_TEXT = 8000;
const OUTLINE_MAX_POINTS = 1200;

/**
 * Reads the outline an agent wrote: the size of the picture as it looked at
 * it, then each ring of points (the subject's edge, then any holes), all
 * separated by `;`, as in `1024 768; 10,20 300,40 280,500; 120,200 160,200 140,240`.
 * Points are clamped to the picture. Null when it isn't an outline.
 */
export function parseOutline(text: string | null | undefined): Outline | null {
  if (!text || text.length > OUTLINE_MAX_TEXT) return null;
  const groups = text.split(';').map((group) => group.split(/[\s,]+/).filter(Boolean)).filter((group) => group.length > 0);
  const [size, ...ringTexts] = groups;
  if (!size || size.length !== 2 || ringTexts.length === 0) return null;
  const numbers = (group: string[]): number[] | null => {
    const out = group.map(Number);
    return out.every(Number.isFinite) ? out : null;
  };
  const dims = numbers(size);
  if (!dims || !(dims[0]! > 0 && dims[1]! > 0)) return null;
  const [width, height] = dims as [number, number];
  const clamp = (value: number): number => Math.min(1, Math.max(0, value));
  const rings: [number, number][][] = [];
  let points = 0;
  for (const group of ringTexts) {
    const values = numbers(group);
    if (!values || values.length % 2 !== 0 || values.length < 6) return null;
    const ring: [number, number][] = [];
    for (let i = 0; i < values.length; i += 2) ring.push([clamp(values[i]! / width), clamp(values[i + 1]! / height)]);
    points += ring.length;
    rings.push(ring);
  }
  return points > OUTLINE_MAX_POINTS ? null : { rings };
}

type Store = Pick<Storage, 'getItem' | 'setItem'> | undefined;
const local = (): Store => (typeof localStorage === 'undefined' ? undefined : localStorage);

const ORIGINAL_KEY = 'mc-design/picture-original:';
const ASKED_KEY = 'mc-design/picture-cutouts-asked';
/** Remembered here when the browser won't keep it. */
const fallback = new Map<string, string>();

/** The picture an edited picture was made from, when this browser made it. */
export function originalOf(src: string, storage: () => Store = local): string | null {
  try {
    return storage()?.getItem(ORIGINAL_KEY + src) ?? fallback.get(src) ?? null;
  } catch {
    return fallback.get(src) ?? null;
  }
}

/** Remembers that `edited` was made from `original` (itself, when `original` was an edit). */
export function rememberOriginal(edited: string, original: string, storage: () => Store = local): void {
  const first = originalOf(original, storage) ?? original;
  fallback.set(edited, first);
  try {
    storage()?.setItem(ORIGINAL_KEY + edited, first);
  } catch {
    // The map above keeps it for this visit.
  }
}

/** The pictures whose background this browser asked the agent to remove, with when it asked, within the wait. */
export function askedCutouts(now = Date.now(), storage: () => Store = local): Record<string, number> {
  let read: unknown = null;
  try {
    read = JSON.parse(storage()?.getItem(ASKED_KEY) ?? 'null');
  } catch {
    read = null;
  }
  const out: Record<string, number> = {};
  if (read && typeof read === 'object') {
    for (const [src, at] of Object.entries(read as Record<string, unknown>)) if (typeof at === 'number' && now - at < CUTOUT_WAIT_MS) out[src] = at;
  }
  return out;
}

/** Marks (or, with `asked` false, unmarks) a picture as waiting for its outline. */
export function markCutoutAsked(src: string, asked: boolean, now = Date.now(), storage: () => Store = local): void {
  const all = askedCutouts(now, storage);
  if (asked) all[src] = now;
  else delete all[src];
  try {
    storage()?.setItem(ASKED_KEY, JSON.stringify(all));
  } catch {
    // Not remembered: the wait ends with this visit.
  }
}
