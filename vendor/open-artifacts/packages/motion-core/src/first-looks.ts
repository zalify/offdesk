import { isPlainObject, parseJsonRecord, type JsonObject } from './json.ts';
import { FILM_META_PATH, FILM_SCRIPT_PATH, MODULES_COLLECTION, SCENES_MODULE } from './names.ts';
import type { FilmModule } from './documents.ts';
import type { VideoAgentRequest } from './requests/common.ts';

/**
 * Looks sketched before a film is made: `modules/first-looks.json` lists them, and `modules/first-look-<n>.txt` holds
 * the body of a function that returns each look's frames as HTML. They are no part of the film.
 */
export const FIRST_LOOKS_MODULE = 'first-looks.json';
/** The most looks the page lists. */
export const MAX_FIRST_LOOKS = 8;
/** The storyboard stills a look has after its best moment. */
export const LOOK_STILLS = 4;

const LOOK_CODE_PATTERN = /^first-look-[0-9]\.txt$/;

/** The module that holds look `n`'s code (from 1). */
export const firstLookModule = (n: number): string => `first-look-${n}.txt`;

/** Whether a module is one of the looks' files rather than the film's. */
export const isFirstLooksModule = (name: string): boolean => name === FIRST_LOOKS_MODULE || LOOK_CODE_PATTERN.test(name);

export interface FirstLookStill {
  /** What a still can't show (how it moves, what is heard). */
  note: string;
  /** What happens, in a sentence. */
  what: string;
}

export interface FirstLook {
  /** Its number, from 1. */
  n: number;
  name: string;
  /** What one would see, in a few words. */
  say: string;
  stills: FirstLookStill[];
  /** As `scenes.json`'s `fonts`, when given. */
  fonts?: JsonObject;
  /** The body of the function that returns its frames; missing until it is sketched. */
  code?: string;
}

export interface FirstLooks {
  width: number;
  height: number;
  /** Raised to show the looks again once a film is made. */
  again?: unknown;
  /** The language the looks are written in. */
  lang?: string;
  looks: FirstLook[];
}

const text = (value: unknown, max: number): string => (typeof value === 'string' ? [...value.trim()].slice(0, max).join('') : '');
const list = (value: unknown, max: number): unknown[] => (Array.isArray(value) ? value.slice(0, max) : []);
const side = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value) && value >= 16 && value <= 4096 ? value : undefined;

/**
 * The looks the film's sketch modules hold, or `null` when there are none. Without a readable `first-looks.json`, each
 * code file counts as a look with no words.
 */
export function readFirstLooks(sketches: readonly Pick<FilmModule, 'name' | 'text'>[]): FirstLooks | null {
  const textOf = (name: string): string | undefined => sketches.find((module) => module.name === name)?.text;
  const listing: JsonObject = parseJsonRecord(textOf(FIRST_LOOKS_MODULE) ?? '') ?? {
    looks: sketches.filter((module) => module.name !== FIRST_LOOKS_MODULE).map(() => ({ stills: Array.from({ length: LOOK_STILLS }) })),
  };
  const looks = list(listing.looks, MAX_FIRST_LOOKS).map((entry, index): FirstLook => {
    const look = isPlainObject(entry) ? entry : {};
    const code = textOf(firstLookModule(index + 1));
    return {
      n: index + 1,
      name: text(look.name, 48),
      say: text(look.say, 300),
      stills: list(look.stills, LOOK_STILLS).map((still) => {
        const entry = isPlainObject(still) ? still : {};
        return { note: text(entry.note, 60), what: text(entry.what, 300) };
      }),
      ...(isPlainObject(look.fonts) ? { fonts: look.fonts } : {}),
      ...(code !== undefined ? { code } : {}),
    };
  });
  if (looks.length === 0) return null;
  const width = side(listing.width);
  const height = side(listing.height);
  const fits = width !== undefined && height !== undefined && Math.max(width / height, height / width) <= 3;
  const lang = text(listing.lang, 35);
  return {
    width: fits ? width : 1920,
    height: fits ? height : 1080,
    ...(listing.again !== undefined ? { again: listing.again } : {}),
    ...(lang !== '' ? { lang } : {}),
    looks,
  };
}

/** The frames a look has: its best moment, then its storyboard. */
export const lookFrameCount = (look: FirstLook): number => look.stills.length + 1;

/**
 * The documents of a one-scene film that shows frame `frame` (from 0) of a look on its stage, with the film's
 * `assets` (path → data) so its pictures load.
 */
export function firstLookDocuments(
  look: Pick<FirstLook, 'code' | 'fonts'>,
  size: Pick<FirstLooks, 'width' | 'height'>,
  frame: number,
  assets: Iterable<readonly [string, JsonObject]> = [],
): Map<string, JsonObject> {
  // The look's code runs as a function body in the film's own sandbox, like any of the film's code.
  const script = [`const frames = (() => {`, look.code ?? '', `})();`, `window.LOOK_FRAME = String(frames[${frame}] ?? '').trim();`, 'window.CUT = kit.scenes();'].join('\n');
  const scenes = {
    v: 1,
    stage: 'final',
    prompt: '2',
    width: size.width,
    height: size.height,
    ...(look.fonts !== undefined ? { fonts: look.fonts } : {}),
    scenes: [{ id: 'look', dur: 1 }],
  };
  const scene = [
    "const LOOK_BOX = 'position:absolute;inset:0;overflow:hidden;font-family:var(--sans)';",
    "kit.scene('look', {",
    '  init(kit) {',
    '    kit.stage.append(kit.h(`<div style="${LOOK_BOX}">${window.LOOK_FRAME}</div>`));',
    '  },',
    '  render() {},',
    '});',
  ].join('\n');
  return new Map<string, JsonObject>([
    [FILM_META_PATH, { v: 1, title: 'Look', updatedAt: '1970-01-01T00:00:00.000Z' }],
    [FILM_SCRIPT_PATH, { code: script }],
    [`${MODULES_COLLECTION}/${SCENES_MODULE}`, { kind: 'json', text: JSON.stringify(scenes) }],
    [`${MODULES_COLLECTION}/scene-look.js`, { kind: 'js', text: scene }],
    ...assets,
  ]);
}

/** The words the page's "Make this one" sends for look `n` (from 1). */
export const lookPickWords = (n: number): string => `Make the video from look ${n}`;

/** Make the film from look `n`. */
export function lookPickRequest(n: number): VideoAgentRequest {
  return { title: 'Make this one', text: `${lookPickWords(n)}.` };
}
