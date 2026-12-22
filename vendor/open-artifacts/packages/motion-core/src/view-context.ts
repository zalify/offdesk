import { isPlainObject, utf8Bytes } from './json.ts';
import { MAX_FILM_SECONDS } from './limits.ts';
import { isPageOnlyPath, SOURCE_SELECTION_PATH } from './names.ts';
import { readRatioName } from './shape-ratio.ts';
import type { PlaySeconds } from './units.ts';

export type VideoContextScalar = string | number | boolean | null;
/** One thing picked on the picture: `picture` for the film's own, else the id of a thing added by hand. */
export interface PickedEntry {
  id: string;
  kind: string;
  /** Its words as shown, or its name. */
  label: string;
}
export type VideoContextValue = VideoContextScalar | string[] | Record<string, number> | { text: string } | PickedEntry[];
/** What a video page tells the agent of the viewer's screen. */
export type VideoViewContext = Record<string, VideoContextValue>;

export const MAX_VIDEO_VIEW_CONTEXT_BYTES = 32_768;
export const MAX_VIEW_CONTEXT_KEYS = 32;
export const MAX_VIEW_CONTEXT_ITEMS = 20;
export const MAX_VIEW_CONTEXT_STRING_CHARS = 200;
export const MAX_VIEW_CONTEXT_LABEL_CHARS = 60;
/** The most picked ids the context lists (the last picked); past it, `selectedCount` says how many there are. */
export const MAX_VIEW_CONTEXT_SELECTED = 60;
const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:/~-]{0,127}$/;
const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const MAX_COORDINATE = 1e9;

export type VideoViewMode = 'player' | 'tweaks' | 'export';

export interface VideoViewOptions {
  mode: VideoViewMode;
  /** Changes by hand not yet saved. */
  dirty: boolean;
  /** Ids of what is picked on the picture (layer ids). */
  selected: readonly string[];
  /** The page-only records holding changes by hand (`modules/recut.json`…). */
  handEditRecords: readonly string[];
  /** Where the playhead stands, as played. */
  at?: PlaySeconds;
  /** The scene at the playhead; null: the film has no list of scenes. */
  scene?: string | null;
  /** Its place among the parts as played, from 1, and how many there are. */
  sceneNumber?: number;
  sceneCount?: number;
  /** The paused moment in the film's own time, in milliseconds. */
  atMs?: number;
  /** The film is playing: no moment is paused on. */
  playing?: boolean;
  /** What is picked on the picture, and the box around all of it in film pixels. */
  selection?: readonly PickedEntry[];
  box?: { x: number; y: number; w: number; h: number } | null;
  /** The part of the picked text they highlighted, and how many characters come before it. */
  highlight?: { words: string; at: number } | null;
  /** Versions are on: how many the film may have, the other versions' ids in strip order, the one open (none: the first). */
  versions?: { most: number; list: readonly string[]; version: string | null };
  /** Aspect ratios are on. */
  ratios?: boolean;
  /** The aspect ratio on show when it is not the film's own (`9:16`). */
  ratio?: string | null;
  /** The timeline shows the music and sound-effects rows, where the person picks a music variation. */
  music?: boolean;
}


/** A page record's path in the first version (`modules/recut.json`) or another (`version-edits/<id>.recut.json`). */
function isHandEditPath(path: string): boolean {
  if (path === SOURCE_SELECTION_PATH) return false;
  if (isPageOnlyPath(path)) return true;
  const match = /^version-edits\/([a-z][a-z0-9]{0,15})\.(.+)$/.exec(path);
  return match !== null && isPageOnlyPath(`modules/${match[2]}`);
}

/** The context a video page publishes. */
export function buildVideoViewContext(options: VideoViewOptions): VideoViewContext {
  const selected = options.selected.filter((id) => SAFE_ID_PATTERN.test(id));
  return {
    mode: options.mode,
    dirty: options.dirty,
    selected: selected.slice(-MAX_VIEW_CONTEXT_SELECTED),
    ...(selected.length > MAX_VIEW_CONTEXT_SELECTED ? { selectedCount: selected.length } : {}),
    handEditRecords: options.handEditRecords.filter(isHandEditPath).slice(0, MAX_VIEW_CONTEXT_ITEMS),
    ...(options.at !== undefined && Number.isFinite(options.at) ? { at: Math.round(Math.min(MAX_FILM_SECONDS, Math.max(0, options.at)) * 100) / 100 } : {}),
    ...(options.scene === null ? { scene: null } : options.scene !== undefined && SAFE_ID_PATTERN.test(options.scene) ? { scene: options.scene } : {}),
    ...(options.sceneNumber !== undefined && options.sceneCount !== undefined && options.sceneNumber >= 1 && options.sceneNumber <= options.sceneCount
      ? { sceneNumber: options.sceneNumber, sceneCount: options.sceneCount }
      : {}),
    ...(options.playing === true ? { playing: true } : {}),
    ...(options.playing !== true && options.atMs !== undefined && Number.isFinite(options.atMs) ? { atMs: Math.round(Math.min(MAX_FILM_SECONDS * 1000, Math.max(0, options.atMs))) } : {}),
    ...pickedContext(options.selection ?? [], options.box ?? null),
    ...(options.highlight ? { words: { text: shortLabel(options.highlight.words) }, wordsAt: options.highlight.at } : {}),
    ...(options.ratios === true ? { ratios: 'on' } : {}),
    ...(options.music === true ? { music: 'on' } : {}),
    ...(options.ratio !== undefined && options.ratio !== null && readRatioName(options.ratio) !== null ? { ratio: options.ratio } : {}),
    ...(options.versions !== undefined
      ? {
          versions: 'on',
          versionsMost: options.versions.most,
          versionCount: options.versions.list.length,
          versionList: options.versions.list.filter((id) => SAFE_ID_PATTERN.test(id)).slice(0, MAX_VIEW_CONTEXT_ITEMS),
          ...(options.versions.version !== null && SAFE_ID_PATTERN.test(options.versions.version) ? { version: options.versions.version } : {}),
        }
      : {}),
  };
}

/**
 * The highlighted part of `text` (characters `start` to `end`), trimmed, and where it starts; null when nothing is
 * highlighted, or all of it.
 */
export function highlightedWords(text: string, start: number, end: number): { words: string; at: number } | null {
  const part = text.slice(Math.max(0, start), Math.max(0, end));
  const words = part.trim();
  if (words === '' || words === text.trim()) return null;
  return { words, at: Math.max(0, start) + part.length - part.trimStart().length };
}

/** A label cut to the length a context keeps, its middle given up for an ellipsis. */
export function shortLabel(text: string): string {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  if (chars.length <= MAX_VIEW_CONTEXT_LABEL_CHARS) return chars.join('');
  const half = Math.floor((MAX_VIEW_CONTEXT_LABEL_CHARS - 3) / 2);
  return chars.slice(0, half).join('').trimEnd() + ' … ' + chars.slice(-half).join('').trimStart();
}

/** A kind is a short lower-case name: a letter, then letters, digits or dashes, 24 characters at most. */
const isKindName = (kind: string): boolean => kind.length <= 24 && /^[a-z]/.test(kind) && /^[-a-z0-9]+$/.test(kind);

const isEntry = (value: unknown): value is PickedEntry =>
  isPlainObject(value) &&
  Object.keys(value).length === 3 &&
  typeof value.id === 'string' &&
  SAFE_ID_PATTERN.test(value.id) &&
  typeof value.kind === 'string' &&
  isKindName(value.kind) &&
  typeof value.label === 'string' &&
  Array.from(value.label).length <= MAX_VIEW_CONTEXT_LABEL_CHARS;

type Box = { x: number; y: number; w: number; h: number };

/** The box in whole film pixels, or null when a side is not a sane number. */
function wholeBox(box: Box | null): Box | null {
  if (box === null) return null;
  const { x, y, w, h } = box;
  const sane = (n: number): boolean => Number.isFinite(n) && Math.abs(n) <= MAX_COORDINATE;
  return sane(x) && sane(y) && sane(w) && sane(h) ? { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) } : null;
}

function pickedContext(selection: readonly PickedEntry[], box: Box | null): VideoViewContext {
  const valid: PickedEntry[] = [];
  for (const picked of selection) {
    const entry = { id: picked.id, kind: picked.kind, label: shortLabel(picked.label) };
    if (isEntry(entry)) valid.push(entry);
  }
  if (valid.length === 0) return {};
  const latest = valid.slice(Math.max(0, valid.length - MAX_VIEW_CONTEXT_ITEMS));
  const area = wholeBox(box);
  return area === null ? { selection: latest } : { selection: latest, box: area };
}

function sanitizeValue(value: unknown, most = MAX_VIEW_CONTEXT_ITEMS): VideoContextValue | undefined {
  if (value === null || typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string') return Array.from(value).length <= MAX_VIEW_CONTEXT_STRING_CHARS ? value : undefined;
  if (Array.isArray(value) && value.length > 0 && value.every(isPlainObject)) {
    const entries: unknown[] = value.slice(-MAX_VIEW_CONTEXT_ITEMS);
    const picked = entries.filter(isEntry);
    return picked.length === entries.length ? picked.map((entry) => ({ id: entry.id, kind: entry.kind, label: entry.label })) : undefined;
  }
  if (Array.isArray(value)) {
    const ids = value.slice(0, most).filter((item): item is string => typeof item === 'string' && SAFE_ID_PATTERN.test(item));
    return ids.length === Math.min(value.length, most) ? ids : undefined;
  }
  if (!isPlainObject(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length === 1 && typeof value.text === 'string')
    return Array.from(value.text).length <= MAX_VIEW_CONTEXT_LABEL_CHARS ? { text: value.text } : undefined;
  const rect: Record<string, number> = {};
  for (const key of ['x', 'y', 'w', 'h']) {
    const item = value[key];
    if (typeof item === 'number' && Number.isFinite(item) && Math.abs(item) <= MAX_COORDINATE) rect[key] = item;
  }
  return Object.keys(rect).length === keys.length && keys.length > 0 ? rect : undefined;
}

/**
 * A view context received from a video page, made safe: known shapes only (scalars, lists of ids, boxes, short
 * labels), at most 32 keys; `null` for anything but a plain object of at most 32 KiB of JSON.
 */
export function validateVideoViewContext(value: unknown): VideoViewContext | null {
  if (!isPlainObject(value)) return null;
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    return null;
  }
  if (json === undefined || utf8Bytes(json) > MAX_VIDEO_VIEW_CONTEXT_BYTES) return null;
  const context: VideoViewContext = {};
  for (const [key, item] of Object.entries(value).slice(0, MAX_VIEW_CONTEXT_KEYS)) {
    if (!KEY_PATTERN.test(key)) continue;
    if (key === 'edits') {
      if (typeof item === 'number' && Number.isSafeInteger(item) && item > 0) context.edits = item;
      continue;
    }
    if (key === 'handEditRecords') {
      if (Array.isArray(item)) context.handEditRecords = item.filter((path): path is string => typeof path === 'string' && isHandEditPath(path));
      continue;
    }
    const safe = sanitizeValue(item, key === 'selected' ? MAX_VIEW_CONTEXT_SELECTED : MAX_VIEW_CONTEXT_ITEMS);
    if (safe !== undefined) context[key] = safe;
  }
  return context;
}
