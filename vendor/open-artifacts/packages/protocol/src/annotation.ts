/**
 * Marks a person draws on an artifact with a comment, and the picture taken when the comment was posted.
 *
 * An annotation rides on one comment message. Its coordinates are in the artifact's own space (a slide's pixels, a
 * board's world units, a video frame's pixels at one moment), so the agent reads the units it edits the files in. The
 * editor keeps the box of the thread's anchor at drawing time (`frame`): when the anchor resolves to another box later,
 * the marks move and scale with it.
 *
 * The marks are the truth the page draws from. The picture is what the person saw when they posted: it is kept in the
 * artifact folder under {@link ANNOTATION_DIR}, never in `comments.json`, and shown when the anchor no longer resolves.
 */

/** The folder, at the top of an artifact, that keeps annotation pictures: `_comments/<message id>/<file>`. */
export const ANNOTATION_DIR = '_comments';

/** The picture of an annotated comment, with the marks drawn on it. */
export const ANNOTATION_PICTURE_FILE = 'marked.png';

/** A small version of {@link ANNOTATION_PICTURE_FILE}, for lists. */
export const ANNOTATION_THUMB_FILE = 'thumb.webp';

/** Limits of a {@link CommentAnnotation}; a server refuses what is past them. */
export const ANNOTATION_LIMITS = Object.freeze({
  /** The annotation as JSON, UTF-8 bytes (without the picture). */
  bytes: 48 * 1024,
  marks: 60,
  /** Points of one freehand mark (the page thins a longer stroke before it sends it). */
  points: 400,
  /** Characters of one text mark. */
  text: 200,
  /** Characters of a step's label. */
  step: 3,
  targets: 20,
  targetId: 256,
  targetKind: 32,
  targetLabel: 80,
  spaceKind: 32,
  spaceUnit: 32,
  /** Characters of `anchor` (a longer one is not kept). */
  anchor: 1024,
  /** The picture file, bytes. */
  pictureBytes: 2 * 1024 * 1024,
  /** The thumbnail file, bytes. */
  thumbBytes: 128 * 1024,
  /** The picture's longest side, pixels. */
  pictureSide: 1600,
  /** The thumbnail's width, pixels. */
  thumbWidth: 320,
  /** Pictures one artifact keeps. */
  pictures: 500,
});

/** The colors the toolbar offers, the first one the default. Stored marks may hold any `#rrggbb`. */
export const ANNOTATION_COLORS = Object.freeze(['#e03131', '#f08c00', '#1971c2', '#2f9e44', '#1f1e1d', '#ffffff'] as const);

/** The stroke widths the toolbar offers, in screen pixels at drawing time; the second is the default. */
export const ANNOTATION_WIDTHS = Object.freeze([2, 4, 8, 12] as const);

/** A point in the annotation's space. */
export interface AnnotationPoint {
  x: number;
  y: number;
}

/** A box in the annotation's space. */
export interface AnnotationBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The coordinate space an annotation is measured in: the artifact's own. `kind` names it (`slide`, `board`, `frame`,
 * `artboard`, `page`, or a type's own word), `unit` its unit (`px`, a type's own), `width` and `height` its size where
 * it has one. `at` says which one and when: `{ slide: "s3", index: 3 }`, or for a film
 * `{ t: 12.5, frame: 750, fps: 60, timecode: "00:12:30", version: "v2", ratio: "16:9" }`.
 */
export interface AnnotationSpace {
  kind: string;
  unit: string;
  width?: number;
  height?: number;
  at?: Record<string, string | number | boolean | null>;
}

/** One of the artifact's own things, as the editor knows it. */
export interface AnnotationTarget {
  /** The id the artifact's files know it by. */
  id: string;
  /** What it is: `text`, `image`, `chart`, `sticky`, … */
  kind?: string;
  /** A short name: the start of its text, its title. */
  label?: string;
  /** Its box in the annotation's space: `[x, y, width, height]`. */
  bounds?: [number, number, number, number];
}

/** What a freehand mark reads as, when it reads as something. */
export type AnnotationReading = 'ring' | 'box' | 'arrow' | 'cross' | 'scribble';

/** The shapes drawn from one corner (or end) to the other. */
export type AnnotationShape = 'line' | 'arrow' | 'rect' | 'ellipse';

/**
 * What a mark touches, as indexes into {@link CommentAnnotation.targets}: `covers` what a box, an ellipse or a drawn
 * ring surrounds; `from` and `to` what lies at the two ends of a line or an arrow; `near` what a text or a step sits
 * on or beside. Clues for finding the place: what to change is in the person's words.
 */
export interface AnnotationTouch {
  covers?: number[];
  from?: number;
  to?: number;
  near?: number;
}

/** One mark. `color` is `#rrggbb`; `width` and `size` are in the annotation's space. */
export type AnnotationMark = { color: string } & AnnotationTouch &
  (
    | { kind: 'freehand'; points: AnnotationPoint[]; width: number; reads?: AnnotationReading }
    | {
        kind: AnnotationShape;
        x1: number;
        y1: number;
        x2: number;
        y2: number;
        width: number;
        /**
         * A line or arrow bent into a curve: `u` along the vector from its start to its end, `v` along the
         * perpendicular, both in lengths of that vector.
         */
        bend?: { u: number; v: number };
      }
    /** A numbered stamp (`1`, `2`, …, in the order they were placed) centred on the point; `size` is its diameter. */
    | ({ kind: 'step'; size: number; value: string } & AnnotationPoint)
    /** Text whose top-left corner is the point; `size` is its font size. */
    | ({ kind: 'text'; size: number; text: string } & AnnotationPoint)
  );

/** The picture kept with an annotation: file names under `_comments/<message id>/`, and the picture's size in pixels. */
export interface AnnotationPicture {
  file: string;
  thumb?: string;
  width: number;
  height: number;
}

/** An annotation as a comment message keeps it. */
export interface CommentAnnotation {
  version: 1;
  space: AnnotationSpace;
  /** The box of the thread's anchor, in `space`, when the marks were drawn. */
  frame: AnnotationBox;
  /**
   * The spot the thread was on when the marks were drawn, as the page names it (its anchor). While the thread is
   * there the marks follow its box as it moves and resizes; once its pin is dragged to another spot they stay where
   * they were drawn. Absent in marks made before it was kept: those always follow.
   */
  anchor?: string;
  marks: AnnotationMark[];
  targets?: AnnotationTarget[];
  /** Absent when no picture was taken. */
  picture?: AnnotationPicture;
  /** ISO 8601 time the picture was taken (or the marks were posted, without one). */
  capturedAt: string;
  /** The artifact's history version then, where the type has one. */
  artifactVersion?: string;
}

/** The picture a page sends with a new annotated message: base64 without a `data:` prefix. */
export interface AnnotationPictureUpload {
  /** PNG, at most {@link ANNOTATION_LIMITS.pictureBytes} decoded. */
  png: string;
  /** WebP (or PNG), at most {@link ANNOTATION_LIMITS.thumbBytes} decoded. */
  thumb?: string;
  width: number;
  height: number;
}

/** What a page sends: the annotation without its stored picture and time, and the picture's bytes when it took one. */
export type CommentAnnotationInput = Omit<CommentAnnotation, 'picture' | 'capturedAt'> & { picture?: AnnotationPictureUpload };

/**
 * What a thread's `location` says of its place in one shape for every type, beside the type's own keys: `target`, the
 * thing the thread is on, and `space`, the units its numbers are in. The agent's message prints them as lines.
 */
export interface CommentPlace {
  target?: AnnotationTarget;
  space?: AnnotationSpace;
}

/* -------------------------------------------------------------------------- */
/* Checking what a page sends                                                 */
/* -------------------------------------------------------------------------- */

/** An annotation as a comment message keeps it, with `picture` the file the agent opens (an absolute path on this computer, else under the artifact folder). */
export type AgentAnnotation = Omit<CommentAnnotation, 'picture'> & { picture?: string };

/** What {@link readAnnotationInput} found: the annotation to keep and the picture to write, or why it is refused. */
export type AnnotationInputResult =
  | { ok: true; annotation: Omit<CommentAnnotation, 'picture' | 'capturedAt'>; picture?: AnnotationPictureUpload }
  | { ok: false; error: string };

/** The largest coordinate, width or size an annotation may hold, in its own units (a board's world is large, not endless). */
const COORD_MAX = 1e7;
/** The longest `artifactVersion`. */
const VERSION_MAX = 128;
/** Keys of `space.at`, and the longest key and string value. */
const AT_KEYS = 16;
const AT_KEY_MAX = 32;
const AT_VALUE_MAX = 200;
/** How far a bend may pull a line, in lengths of the line. */
const BEND_MAX = 10;

const READINGS: readonly AnnotationReading[] = ['ring', 'box', 'arrow', 'cross', 'scribble'];
const SHAPES: readonly AnnotationShape[] = ['line', 'arrow', 'rect', 'ellipse'];
const COLOR = /^#[0-9a-fA-F]{6}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Characters that can fake markers or control a terminal. */
const UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‪-‮⁦-⁩]/g;

class Refusal extends Error {}
const refuse = (message: string): never => {
  throw new Refusal(message);
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const characters = (text: string): number => [...text].length;

function num(value: unknown, what: string, { min = -COORD_MAX, max = COORD_MAX }: { min?: number; max?: number } = {}): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) refuse(`${what} is a number from ${min} to ${max}.`);
  return value as number;
}

function str(value: unknown, what: string, max: number, { empty = false }: { empty?: boolean } = {}): string {
  if (typeof value !== 'string') refuse(`${what} is text.`);
  const text = (value as string).replace(UNSAFE, '');
  if (!empty && !text.trim()) refuse(`${what} is empty.`);
  if (characters(text) > max) refuse(`${what} is at most ${max} characters.`);
  return text;
}

function optionalStr(value: unknown, what: string, max: number): string | undefined {
  return value === undefined || value === null || value === '' ? undefined : str(value, what, max);
}

/** One decimal, as the page sends a thinned stroke. */
const tenth = (v: number): number => Math.round(v * 10) / 10 || 0;

function readSpace(value: unknown): AnnotationSpace {
  if (!isRecord(value)) return refuse('space is an object {kind, unit, width?, height?, at?}.');
  const space: AnnotationSpace = {
    kind: str(value.kind, 'space.kind', ANNOTATION_LIMITS.spaceKind),
    unit: str(value.unit, 'space.unit', ANNOTATION_LIMITS.spaceUnit),
  };
  if (value.width !== undefined) space.width = num(value.width, 'space.width', { min: 0 });
  if (value.height !== undefined) space.height = num(value.height, 'space.height', { min: 0 });
  if (value.at !== undefined) {
    if (!isRecord(value.at)) refuse('space.at is an object of short values.');
    const entries = Object.entries(value.at as Record<string, unknown>);
    if (entries.length > AT_KEYS) refuse(`space.at has at most ${AT_KEYS} keys.`);
    const at: Record<string, string | number | boolean | null> = {};
    for (const [key, raw] of entries) {
      if (!key || key.length > AT_KEY_MAX || key === '__proto__') refuse(`space.at keys are 1 to ${AT_KEY_MAX} characters.`);
      if (raw === null || typeof raw === 'boolean') at[key] = raw;
      else if (typeof raw === 'number') at[key] = num(raw, `space.at.${key}`, { min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER });
      else if (typeof raw === 'string') at[key] = str(raw, `space.at.${key}`, AT_VALUE_MAX, { empty: true });
      else refuse(`space.at.${key} is text, a number, true, false or null.`);
    }
    space.at = at;
  }
  return space;
}

function readBox(value: unknown, what: string): AnnotationBox {
  if (!isRecord(value)) return refuse(`${what} is a box {x, y, w, h}.`);
  return { x: num(value.x, `${what}.x`), y: num(value.y, `${what}.y`), w: num(value.w, `${what}.w`, { min: 0 }), h: num(value.h, `${what}.h`, { min: 0 }) };
}

function readTarget(value: unknown, what: string): AnnotationTarget {
  if (!isRecord(value)) return refuse(`${what} is an object {id, kind?, label?, bounds?}.`);
  const target: AnnotationTarget = { id: str(value.id, `${what}.id`, ANNOTATION_LIMITS.targetId) };
  const kind = optionalStr(value.kind, `${what}.kind`, ANNOTATION_LIMITS.targetKind);
  const label = optionalStr(value.label, `${what}.label`, ANNOTATION_LIMITS.targetLabel);
  if (kind !== undefined) target.kind = kind;
  if (label !== undefined) target.label = label;
  if (value.bounds !== undefined) {
    const b = value.bounds;
    if (!Array.isArray(b) || b.length !== 4) refuse(`${what}.bounds is [x, y, width, height].`);
    const [x, y, w, h] = b as unknown[];
    target.bounds = [num(x, `${what}.bounds`), num(y, `${what}.bounds`), num(w, `${what}.bounds`, { min: 0 }), num(h, `${what}.bounds`, { min: 0 })];
  }
  return target;
}

function readTouch(value: Record<string, unknown>, what: string, targets: number): AnnotationTouch {
  const index = (raw: unknown, key: string): number => {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw >= targets) refuse(`${what}.${key} is an index into targets (0 to ${targets - 1}).`);
    return raw as number;
  };
  const touch: AnnotationTouch = {};
  if (value.covers !== undefined) {
    if (!Array.isArray(value.covers) || value.covers.length > ANNOTATION_LIMITS.targets) refuse(`${what}.covers is a list of indexes into targets.`);
    const covers = [...new Set((value.covers as unknown[]).map((raw) => index(raw, 'covers')))];
    if (covers.length) touch.covers = covers;
  }
  for (const key of ['from', 'to', 'near'] as const) if (value[key] !== undefined) touch[key] = index(value[key], key);
  return touch;
}

function readMark(value: unknown, at: number, targets: number): AnnotationMark {
  const what = `marks[${at}]`;
  if (!isRecord(value)) return refuse(`${what} is an object.`);
  if (typeof value.color !== 'string' || !COLOR.test(value.color)) refuse(`${what}.color is #rrggbb.`);
  const color = (value.color as string).toLowerCase();
  const touch = readTouch(value, what, targets);
  const width = (): number => num(value.width, `${what}.width`, { min: 0 });
  const kind = value.kind;
  if (kind === 'freehand') {
    if (!Array.isArray(value.points) || value.points.length < 1 || value.points.length > ANNOTATION_LIMITS.points) refuse(`${what}.points holds 1 to ${ANNOTATION_LIMITS.points} points.`);
    const points = (value.points as unknown[]).map((p, i) => {
      if (!isRecord(p)) return refuse(`${what}.points[${i}] is {x, y}.`);
      return { x: tenth(num(p.x, `${what}.points[${i}].x`)), y: tenth(num(p.y, `${what}.points[${i}].y`)) };
    });
    if (value.reads !== undefined && !READINGS.includes(value.reads as AnnotationReading)) refuse(`${what}.reads is one of ${READINGS.join(', ')}.`);
    return { kind, color, points, width: width(), ...(value.reads !== undefined ? { reads: value.reads as AnnotationReading } : {}), ...touch };
  }
  if (SHAPES.includes(kind as AnnotationShape)) {
    const shape = kind as AnnotationShape;
    const mark = { kind: shape, color, x1: num(value.x1, `${what}.x1`), y1: num(value.y1, `${what}.y1`), x2: num(value.x2, `${what}.x2`), y2: num(value.y2, `${what}.y2`), width: width(), ...touch };
    if (value.bend !== undefined) {
      if (shape !== 'line' && shape !== 'arrow') refuse(`${what}: only a line or an arrow bends.`);
      if (!isRecord(value.bend)) refuse(`${what}.bend is {u, v}.`);
      const bend = value.bend as Record<string, unknown>;
      return { ...mark, bend: { u: num(bend.u, `${what}.bend.u`, { min: -BEND_MAX, max: BEND_MAX }), v: num(bend.v, `${what}.bend.v`, { min: -BEND_MAX, max: BEND_MAX }) } };
    }
    return mark;
  }
  if (kind === 'step') {
    const label = str(value.value, `${what}.value`, ANNOTATION_LIMITS.step).trim();
    if (/\s/.test(label)) refuse(`${what}.value is one short label (1, 2, …).`);
    return { kind, color, x: num(value.x, `${what}.x`), y: num(value.y, `${what}.y`), size: num(value.size, `${what}.size`, { min: 0 }), value: label, ...touch };
  }
  if (kind === 'text') {
    return { kind, color, x: num(value.x, `${what}.x`), y: num(value.y, `${what}.y`), size: num(value.size, `${what}.size`, { min: 0 }), text: str(value.text, `${what}.text`, ANNOTATION_LIMITS.text), ...touch };
  }
  return refuse(`${what}.kind is freehand, line, arrow, rect, ellipse, step or text.`);
}

/** The parts every annotation has, checked: unknown keys left out. */
function readBody(value: unknown): Omit<CommentAnnotation, 'picture' | 'capturedAt'> {
  if (!isRecord(value)) return refuse('annotation is an object.');
  if (value.version !== 1) refuse('annotation.version is 1.');
  const space = readSpace(value.space);
  const frame = readBox(value.frame, 'frame');
  let targets: AnnotationTarget[] | undefined;
  if (value.targets !== undefined) {
    if (!Array.isArray(value.targets) || value.targets.length > ANNOTATION_LIMITS.targets) refuse(`targets is a list of at most ${ANNOTATION_LIMITS.targets}.`);
    targets = (value.targets as unknown[]).map((t, i) => readTarget(t, `targets[${i}]`));
  }
  if (!Array.isArray(value.marks) || value.marks.length > ANNOTATION_LIMITS.marks) refuse(`marks is a list of at most ${ANNOTATION_LIMITS.marks}.`);
  const marks = (value.marks as unknown[]).map((m, i) => readMark(m, i, targets?.length ?? 0));
  const body: Omit<CommentAnnotation, 'picture' | 'capturedAt'> = { version: 1, space, frame, marks, ...(targets?.length ? { targets } : {}) };
  const anchor = optionalStr(value.anchor, 'anchor', ANNOTATION_LIMITS.anchor);
  if (anchor !== undefined) body.anchor = anchor;
  const version = optionalStr(value.artifactVersion, 'artifactVersion', VERSION_MAX);
  if (version !== undefined) body.artifactVersion = version;
  const bytes = utf8Length(JSON.stringify(body));
  if (bytes > ANNOTATION_LIMITS.bytes) refuse(`An annotation is at most ${ANNOTATION_LIMITS.bytes} bytes of JSON; this one is ${bytes}.`);
  return body;
}

const utf8Length = (text: string): number => new TextEncoder().encode(text).length;

/** How many bytes a base64 string decodes to, or `-1` when it is not base64 (no `data:` prefix, no line breaks). */
export function base64Bytes(text: string): number {
  if (typeof text !== 'string' || text.length % 4 !== 0 || !BASE64.test(text)) return -1;
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return (text.length / 4) * 3 - padding;
}

function readUpload(value: unknown): AnnotationPictureUpload {
  if (!isRecord(value)) return refuse('picture is {png, thumb?, width, height}.');
  const png = value.png;
  const size = typeof png === 'string' ? base64Bytes(png) : -1;
  if (size <= 0) refuse('picture.png is a PNG in base64, without a data: prefix.');
  if (size > ANNOTATION_LIMITS.pictureBytes) refuse(`The picture is at most ${ANNOTATION_LIMITS.pictureBytes} bytes; this one is ${size}.`);
  const side = (raw: unknown, what: string): number => {
    if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > ANNOTATION_LIMITS.pictureSide) refuse(`picture.${what} is a whole number of pixels from 1 to ${ANNOTATION_LIMITS.pictureSide}.`);
    return raw as number;
  };
  const upload: AnnotationPictureUpload = { png: png as string, width: side(value.width, 'width'), height: side(value.height, 'height') };
  if (value.thumb !== undefined && value.thumb !== null && value.thumb !== '') {
    const thumb = typeof value.thumb === 'string' ? base64Bytes(value.thumb) : -1;
    if (thumb <= 0) refuse('picture.thumb is a WebP or PNG in base64.');
    if (thumb > ANNOTATION_LIMITS.thumbBytes) refuse(`The thumbnail is at most ${ANNOTATION_LIMITS.thumbBytes} bytes; this one is ${thumb}.`);
    upload.thumb = value.thumb as string;
  }
  return upload;
}

/**
 * An annotation a page sent with a comment ({@link CommentAnnotationInput}), checked against {@link ANNOTATION_LIMITS}:
 * numbers finite and bounded, colours `#rrggbb` (kept in lower case), kinds known, `bend` only on a line or an arrow,
 * touch indexes inside `targets`, texts within their lengths, the whole within `bytes`. Unknown keys are left out and a
 * freehand stroke's points rounded to one decimal. The picture's base64 is checked for size here; its bytes (a real
 * PNG, its pixel size) are the server's to check once decoded ({@link pngSize}).
 */
export function readAnnotationInput(value: unknown): AnnotationInputResult {
  try {
    const annotation = readBody(value);
    const raw = (value as Record<string, unknown>).picture;
    if (raw === undefined || raw === null) return { ok: true, annotation };
    return { ok: true, annotation, picture: readUpload(raw) };
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, error: error.message };
    throw error;
  }
}

/**
 * An annotation as a comment message keeps it, checked as {@link readAnnotationInput} checks one a page sends, with
 * its stored picture (`{file, thumb?, width, height}`, the known file names only) and `capturedAt`; `undefined` when
 * it is not one (a hand-edited `comments.json`), so a broken one is left out rather than shown.
 */
export function readStoredAnnotation(value: unknown): CommentAnnotation | undefined {
  try {
    const body = readBody(value);
    const given = value as Record<string, unknown>;
    if (typeof given.capturedAt !== 'string' || !Number.isFinite(Date.parse(given.capturedAt))) return undefined;
    const annotation: CommentAnnotation = { ...body, capturedAt: given.capturedAt };
    const picture = given.picture;
    if (isRecord(picture) && picture.file === ANNOTATION_PICTURE_FILE) {
      const side = (raw: unknown): number | null => (typeof raw === 'number' && Number.isInteger(raw) && raw > 0 && raw <= ANNOTATION_LIMITS.pictureSide ? raw : null);
      const width = side(picture.width);
      const height = side(picture.height);
      if (width !== null && height !== null) {
        annotation.picture = { file: ANNOTATION_PICTURE_FILE, ...(picture.thumb === ANNOTATION_THUMB_FILE ? { thumb: ANNOTATION_THUMB_FILE } : {}), width, height };
      }
    }
    return annotation;
  } catch (error) {
    if (error instanceof Refusal) return undefined;
    throw error;
  }
}

/** The width and height a PNG's header states, or `null` when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((b, i) => bytes[i] !== b)) return null;
  // The first chunk is IHDR: its length (13), its name, then width and height, big-endian.
  if (String.fromCharCode(bytes[12]!, bytes[13]!, bytes[14]!, bytes[15]!) !== 'IHDR') return null;
  const read = (at: number): number => ((bytes[at]! << 24) | (bytes[at + 1]! << 16) | (bytes[at + 2]! << 8) | bytes[at + 3]!) >>> 0;
  return { width: read(16), height: read(20) };
}

/** Whether the bytes are a WebP image (`RIFF…WEBP`). */
export function isWebp(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';
}

/**
 * Whether a message id can name a folder under {@link ANNOTATION_DIR}: letters, digits, `_` and `-`, at most 64, and
 * not a name Windows keeps for a device (`con`, `nul`, `com1`, …).
 */
export function isAnnotationMessageId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id) && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(id);
}

/** The path of a message's picture under the artifact folder, with forward slashes: `_comments/<message id>/marked.png`. */
export function annotationPicturePath(messageId: string, file: string = ANNOTATION_PICTURE_FILE): string {
  return `${ANNOTATION_DIR}/${messageId}/${file}`;
}

/**
 * The thread-level place a `location` carries ({@link CommentPlace}): `target` and `space` when each is well formed,
 * nothing otherwise.
 */
export function readCommentPlace(location: unknown): CommentPlace {
  if (!isRecord(location)) return {};
  const place: CommentPlace = {};
  try {
    if (location.target !== undefined) place.target = readTarget(location.target, 'location.target');
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
  }
  try {
    if (location.space !== undefined) place.space = readSpace(location.space);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
  }
  return place;
}

/* -------------------------------------------------------------------------- */
/* What the agent reads                                                       */
/* -------------------------------------------------------------------------- */

const COLOR_NAMES: Readonly<Record<string, string>> = Object.freeze({
  '#e03131': 'red',
  '#f08c00': 'orange',
  '#1971c2': 'blue',
  '#2f9e44': 'green',
  '#1f1e1d': 'black',
  '#ffffff': 'white',
  '#000000': 'black',
});

/** A mark's colour in words: one of the toolbar's (`red`, `orange`, `blue`, `green`, `black`, `white`), else its hex. */
export function annotationColorName(color: string): string {
  const hex = String(color ?? '').toLowerCase();
  return COLOR_NAMES[hex] ?? hex;
}

/** Text on one line for the agent's message: unsafe characters out, links as `[link]`, at most `max` characters. */
function oneLine(text: unknown, max: number): string {
  const line = String(text ?? '').replace(UNSAFE, '').replace(/\bhttps?:\/\/\S+/g, '[link]').replace(/\s+/g, ' ').trim();
  const chars = [...line];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : line;
}

/** A coordinate as the agent reads it: at most one decimal. */
function n(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

const point = (x: number, y: number): string => `(${n(x)},${n(y)})`;

/** One of the artifact's things in words: `text "Coast letters" (title-1)`. */
export function annotationTargetPhrase(target: AnnotationTarget | undefined): string {
  if (!target || typeof target.id !== 'string') return 'something';
  const id = oneLine(target.id, ANNOTATION_LIMITS.targetId);
  const kind = target.kind ? oneLine(target.kind, ANNOTATION_LIMITS.targetKind) : '';
  const label = target.label ? oneLine(target.label, ANNOTATION_LIMITS.targetLabel) : '';
  if (label) return `${kind ? `${kind} ` : ''}"${label}" (${id})`;
  return kind ? `${kind} ${id}` : id;
}

/** A unit in words: `px` reads as `pixels`. */
const unitWord = (unit: string): string => (unit === 'px' ? 'pixels' : oneLine(unit, ANNOTATION_LIMITS.spaceUnit));

/** A space in words: `slide pixels 1600×900`. */
export function annotationSpacePhrase(space: AnnotationSpace): string {
  const size = typeof space.width === 'number' && typeof space.height === 'number' ? ` ${n(space.width)}×${n(space.height)}` : '';
  return `${oneLine(space.kind, ANNOTATION_LIMITS.spaceKind)} ${unitWord(space.unit)}${size}`;
}

/** A time in seconds as a clock: `0:12.50`. */
/** Seconds to the millisecond (a frame's start is kept that finely), without trailing zeros. */
function secondsText(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

function clock(seconds: number): string {
  const sign = seconds < 0 ? '-' : '';
  const s = Math.abs(seconds);
  const minutes = Math.floor(s / 60);
  const rest = (s - minutes * 60).toFixed(2).padStart(5, '0');
  return `${sign}${minutes}:${rest}`;
}

/**
 * The moment or page a space is at, in words. A film's (`t`, `frame`, `fps`, `timecode`, `played`, a stretch's `to`
 * and `toFrame`, `version`, `ratio`), each named so the second, the frame and the timecode are not taken for one
 * another: `second 12.5 of the film, frame 750 at 60 fps, timecode 00:12:30, version v2, 16:9`; any other key as
 * `key value`.
 */
export function annotationAtPhrase(at: AnnotationSpace['at']): string {
  if (!at || typeof at !== 'object') return '';
  const parts: string[] = [];
  const { t, frame, fps, timecode, version, ratio, played, to, toFrame, ...rest } = at;
  const film = typeof t === 'number' || typeof frame === 'number';
  if (film) {
    if (typeof t === 'number') parts.push(`second ${secondsText(t)} of the film`);
    if (typeof frame === 'number') parts.push(`frame ${n(frame)}${typeof fps === 'number' ? ` at ${n(fps)} fps` : ''}`);
    else if (typeof fps === 'number') parts.push(`${n(fps)} fps`);
    if (typeof timecode === 'string' && timecode) parts.push(`timecode ${oneLine(timecode, 32)}`);
    if (typeof played === 'number') parts.push(`played at ${clock(played)}`);
    if (typeof to === 'number') parts.push(`to second ${secondsText(to)}${typeof toFrame === 'number' ? ` (frame ${n(toFrame)})` : ''}`);
    else if (typeof toFrame === 'number') parts.push(`to frame ${n(toFrame)}`);
    if (typeof version === 'string' && version) parts.push(`version ${oneLine(version, 64)}`);
    if (typeof ratio === 'string' && ratio) parts.push(oneLine(ratio, 32));
  } else {
    for (const [key, value] of Object.entries({ timecode, version, ratio, played, fps, to, toFrame })) if (value !== undefined && value !== null) rest[key] = value;
  }
  for (const [key, value] of Object.entries(rest)) {
    if (value === null || value === undefined || value === '') continue;
    parts.push(`${oneLine(key, AT_KEY_MAX)} ${typeof value === 'string' ? oneLine(value, 80) : String(value)}`);
  }
  return parts.filter(Boolean).join(', ');
}

/**
 * What a `Where:` line adds for a thread's place, in parentheses after the thread's own label: the moment (`space.at`)
 * and the thing it is on. Empty when the place says neither.
 */
export function annotationWhereDetail(place: CommentPlace): string {
  const parts = [place.space?.at ? annotationAtPhrase(place.space.at) : '', place.target ? annotationTargetPhrase(place.target) : ''].filter(Boolean);
  return parts.join('; ');
}

/** `Target box: x 93, y 333, w 498, h 171, in slide pixels 1600×900`, or `null` without bounds. */
export function annotationTargetBoxLine(target: AnnotationTarget | undefined, space: AnnotationSpace | undefined): string | null {
  const b = target?.bounds;
  if (!Array.isArray(b) || b.length !== 4 || !b.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  return `Target box: x ${n(b[0])}, y ${n(b[1])}, w ${n(b[2])}, h ${n(b[3])}${space ? `, in ${annotationSpacePhrase(space)}` : ''}`;
}

/** The compass direction from one point to another, y pointing down: `up`, `down-left`, … */
function direction(dx: number, dy: number): string {
  if (Math.abs(dx) < 1e-9 && Math.abs(dy) < 1e-9) return '';
  const angle = (Math.atan2(-dy, dx) * 180) / Math.PI; // counter-clockwise from right, y up
  const names = ['right', 'up-right', 'up', 'up-left', 'left', 'down-left', 'down', 'down-right'];
  return names[(Math.round(angle / 45) + 8) % 8]!;
}

/**
 * One mark in words, as the agent reads it in a `Marks` list (no number before it). A step reads `red step 2 at …`, or
 * `red step 2 of 3 at …` given how many steps the annotation has.
 */
export function annotationMarkPhrase(mark: AnnotationMark, targets: readonly AnnotationTarget[] = [], { steps }: { steps?: number } = {}): string {
  const color = annotationColorName(mark.color);
  const thing = (index: number | undefined): string | null => (typeof index === 'number' && targets[index] ? annotationTargetPhrase(targets[index]) : null);
  const around = mark.covers?.length ? mark.covers.map(thing).filter((t): t is string => !!t) : [];
  const aroundText = around.length ? ` around ${around.join(', ')}` : '';
  switch (mark.kind) {
    case 'freehand': {
      const points = mark.points ?? [];
      if (!points.length) return `${color} freehand stroke`;
      const xs = points.map((p) => p.x);
      const ys = points.map((p) => p.y);
      const first = points[0]!;
      const last = points.at(-1)!;
      const reads = mark.reads ? ` that reads as ${mark.reads === 'arrow' ? 'an arrow' : `a ${mark.reads}`}` : '';
      let text = `${color} freehand stroke${reads}, ${points.length} point${points.length === 1 ? '' : 's'} from ${point(first.x, first.y)} to ${point(last.x, last.y)}, within ${point(Math.min(...xs), Math.min(...ys))}–${point(Math.max(...xs), Math.max(...ys))}${aroundText}`;
      const from = thing(mark.from);
      const to = thing(mark.to);
      if (from) text += `, from beside ${from}`;
      if (to) text += `, to ${to}`;
      return text;
    }
    case 'rect':
      return `${color} box ${point(mark.x1, mark.y1)}–${point(mark.x2, mark.y2)}${aroundText}`;
    case 'ellipse':
      return `${color} ellipse in ${point(mark.x1, mark.y1)}–${point(mark.x2, mark.y2)}${aroundText}`;
    case 'line':
    case 'arrow': {
      let text = `${color} ${mark.bend ? `curved ${mark.kind}` : mark.kind} ${point(mark.x1, mark.y1)} → ${point(mark.x2, mark.y2)}`;
      const from = thing(mark.from);
      const to = thing(mark.to);
      if (from) text += `, from beside ${from}`;
      if (to) text += mark.kind === 'arrow' ? `, pointing at ${to}` : `, to ${to}`;
      if (mark.kind === 'arrow') {
        const way = direction(mark.x2 - mark.x1, mark.y2 - mark.y1);
        if (way) text += `, pointing ${way}`;
      }
      return text;
    }
    case 'step': {
      const near = thing(mark.near);
      const of = steps && steps > 0 ? ` of ${steps}` : '';
      return `${color} step ${oneLine(mark.value, ANNOTATION_LIMITS.step)}${of} at ${point(mark.x, mark.y)}${near ? ` on ${near}` : ''}`;
    }
    case 'text': {
      const near = thing(mark.near);
      return `${color} text "${oneLine(mark.text, ANNOTATION_LIMITS.text)}" at ${point(mark.x, mark.y)}${near ? ` beside ${near}` : ''}`;
    }
    default:
      return `${color} mark`;
  }
}

/**
 * The `Marks` lines of an annotation: `Marks (2), same units:` (or `, in <space>:` when `sameUnits` is false) and one
 * numbered line per mark. With steps, the header says that the numbers the person sees are the steps' own, so the
 * list's numbers are not taken for them. Empty when it has no marks.
 */
export function annotationMarkLines(
  annotation: Pick<CommentAnnotation, 'marks' | 'targets' | 'space'>,
  { sameUnits = true, place }: { sameUnits?: boolean; place?: AnnotationSpace } = {},
): string[] {
  const marks = Array.isArray(annotation.marks) ? annotation.marks : [];
  if (!marks.length) return [];
  const units = sameUnits ? 'same units' : `in ${annotationSpacePhrase(annotation.space)}`;
  // Drawn at another moment (or page) than the place says (a stretch's marks are on the frame they were drawn on).
  const drawnAt = annotation.space.at ? annotationAtPhrase(annotation.space.at) : '';
  const placeAt = place?.at ? annotationAtPhrase(place.at) : '';
  const elsewhere = drawnAt && placeAt && drawnAt !== placeAt ? `drawn at ${drawnAt}, ` : '';
  const steps = marks.filter((mark) => mark.kind === 'step').length;
  const seen = steps ? ` (the person sees the steps' numbers, not this list's)` : '';
  return [`Marks (${marks.length}), ${elsewhere}${units}${seen}:`, ...marks.map((mark, i) => `  ${i + 1}. ${annotationMarkPhrase(mark, annotation.targets ?? [], { steps })}`)];
}

/** A short note on an annotated message for a list of earlier messages: `(2 marks; picture: /…/marked.png)`. */
export function annotationNote(annotation: Pick<AgentAnnotation, 'marks' | 'picture'>): string {
  const count = Array.isArray(annotation.marks) ? annotation.marks.length : 0;
  const parts = [`${count} mark${count === 1 ? '' : 's'}`, ...(typeof annotation.picture === 'string' && annotation.picture ? [`picture: ${annotation.picture}`] : [])];
  return `(${parts.join('; ')})`;
}
