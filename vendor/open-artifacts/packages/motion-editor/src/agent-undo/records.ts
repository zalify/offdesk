/**
 * The records the page writes (`retyped.json`, `recut.json`…) when the agent's change is taken back. The agent may
 * tidy them while it works (drop lines its code no longer reads, entries that no longer apply): undoing keeps what the
 * person did by hand and drops only what is stale again. Pure.
 */

import {
  FETCHED_FONTS_MODULE,
  RECUT_MODULE,
  RETYPED_MODULE,
  SCENE_DURATION_EPSILON,
  UNSPLIT_MODULES,
  filmModule,
  filmRecordTexts,
  goneSceneIds,
  hasVisibleText,
  normalizeSceneLabel,
  parseRecutRecord,
  parseRetypedRecord,
  pruneRetypedLines,
  readRecordInput,
  readVersionOneRecord,
  recordVersion,
  serializeRecutRecord,
  serializeRetypedRecord,
  type Film,
  type RecutEntry,
  type RetypedLine,
} from '@openartifactsai/motion-core';

/** The modules the page writes as records (all the player never joins from parts but the older films' own two). */
export const RECORD_MODULES: readonly string[] = UNSPLIT_MODULES.filter((name) => name !== 'edits.json' && name !== 'tweaks.json');
/** The records an undo looks after (the fonts fetched for the film follow the film by themselves). */
export const UNDO_RECORDS: readonly string[] = RECORD_MODULES.filter((name) => name !== FETCHED_FONTS_MODULE);
/** Records are compared this deep; past it, by their text. */
export const RECORD_COMPARE_DEPTH = 8;

export type UndoRecords = ReadonlyMap<string, string | null>;

type RecordFilm = Pick<Film, 'script' | 'modules' | 'storedModules' | 'scenes'>;

const recordOf = (film: Pick<Film, 'modules'>, name: string): string | null => filmModule(film, name)?.text ?? null;

/** Each record the undo looks after, as the film has it (`null`: none). */
export function readUndoRecords(film: Pick<Film, 'modules'>): Map<string, string | null> {
  return new Map(UNDO_RECORDS.map((name) => [name, recordOf(film, name)]));
}

/** A record's text in a form two texts that say the same compare equal in: keys and lists sorted, `about` left out. */
export function canonicalRecordText(text: string): string {
  const record = readRecordInput(text);
  if (record === null || record.v !== 1) return text;
  let deep = false;
  const walk = (value: unknown, depth: number): string => {
    if ((deep ||= depth > RECORD_COMPARE_DEPTH)) return '';
    if (Array.isArray(value))
      return `[${value
        .map((item) => walk(item, depth + 1))
        .sort()
        .join()}]`;
    if (typeof value === 'object' && value !== null)
      return `{${Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => `${JSON.stringify(key)}:${walk(item, depth + 1)}`)
        .join()}}`;
    return JSON.stringify(value);
  };
  const canonical = walk({ ...record, about: null }, 0);
  return deep ? text : canonical;
}

export const sameRecordText = (a: string | null, b: string | null): boolean =>
  a === b || (a !== null && b !== null && canonicalRecordText(a) === canonicalRecordText(b));

export const sameUndoRecords = (a: UndoRecords, b: UndoRecords): boolean =>
  UNDO_RECORDS.every((name) => sameRecordText(a.get(name) ?? null, b.get(name) ?? null));

/** The record as the page writes it (a later version than the page reads is left as it is). */
export function plainRecordText(name: string, text: string | null): string | null {
  if (text === null) return null;
  if (name === RETYPED_MODULE) {
    if (recordVersion(text, 'lines') === 'later') return text;
    const record = parseRetypedRecord(text);
    return serializeRetypedRecord(record, {
      about: record.about !== undefined,
    });
  }
  if (recordVersion(text, 'scenes') === 'later') return text;
  const record = parseRecutRecord(text);
  return serializeRecutRecord(record, { about: record.about !== undefined });
}

/** None, or a version of the record this page reads. */
const isOwnRecord = (text: string | null, key: string): boolean => text === null || recordVersion(text, key) === 'ours';

/** The lines of a retyped record that the film would still read, were it the film's. */
export function prunedRetypedLines(text: string | null, film: RecordFilm): RetypedLine[] {
  return pruneRetypedLines(parseRetypedRecord(text), filmRecordTexts(film, RETYPED_MODULE)).lines;
}

function retypedOnlyTidied(text: string, film: RecordFilm): boolean {
  const now = recordOf(film, RETYPED_MODULE);
  if (!isOwnRecord(text, 'lines') || !isOwnRecord(now, 'lines')) return false;
  const [was, kept] = [parseRetypedRecord(text).lines, parseRetypedRecord(now).lines];
  return (
    kept.every((line) => was.some((other) => other.was === line.was && other.v === line.v)) &&
    prunedRetypedLines(text, film).every((line) => kept.some((other) => other.was === line.was))
  );
}

/** One thing a recut entry changes of a scene, keyed by the scene it is for. */
export interface RecutEdit {
  id: string | undefined;
  key: string;
  kind: 'dur' | 'name' | 'enter' | 'gone';
  was: string | number;
  v: string | number;
}

const entryKey = (entry: RecutEntry): string => (entry.target.by === 'id' ? entry.target.id : `${entry.target.part} ${entry.name?.was ?? ''}`);

export function recutEntryEdits(entry: RecutEntry): RecutEdit[] {
  const id = entry.target.by === 'id' ? entry.target.id : undefined;
  const key = entryKey(entry);
  return [
    ...(entry.dur !== undefined ? [{ id, key, kind: 'dur' as const, was: entry.dur.was, v: entry.dur.v }] : []),
    ...(entry.name?.v !== undefined
      ? [
          {
            id,
            key,
            kind: 'name' as const,
            was: entry.name.was,
            v: entry.name.v,
          },
        ]
      : []),
    ...(entry.enter !== undefined
      ? [
          {
            id,
            key,
            kind: 'enter' as const,
            was: entry.enter.was,
            v: entry.enter.v,
          },
        ]
      : []),
    ...(entry.gone !== undefined ? [{ id, key, kind: 'gone' as const, was: entry.gone.was, v: 0 }] : []),
  ];
}

const recutEdits = (text: string | null): RecutEdit[] => parseRecutRecord(text).scenes.flatMap(recutEntryEdits);

const sameRecutEdit = (a: RecutEdit, b: RecutEdit): boolean => a.key === b.key && a.kind === b.kind && a.was === b.was && a.v === b.v;

const RECUT_SCENE_KEYS: readonly string[] = ['id', 'part', 'dur', 'name', 'enter', 'gone'];

/** Every entry of the record holds only what the page writes. */
function plainRecutScenes(text: string | null): boolean {
  const record = readVersionOneRecord(text, 'scenes');
  const scenes: unknown[] = record === null || !Array.isArray(record.scenes) ? [] : record.scenes;
  return scenes.every(
    (scene) =>
      typeof scene !== 'object' || scene === null || Array.isArray(scene) || Object.keys(scene).every((key) => RECUT_SCENE_KEYS.includes(key)),
  );
}

/**
 * Which edits of a recut record (`text`) the film no longer gives what they were made over: a scene gone from
 * `scenes.json`, another length, name or entrance, a hidden scene no longer hidden. `null` when the film has no list
 * of scenes.
 */
export function recutEditStale(film: RecordFilm, text: string | null): ((edit: RecutEdit) => boolean) | null {
  if (film.scenes === null || !film.scenes.ok) return null;
  const scenes = film.scenes.file.scenes;
  const gone = goneSceneIds(parseRecutRecord(text), scenes);
  return (edit) => {
    if (edit.id === undefined) return false;
    const scene = scenes.find((one) => one.id === edit.id);
    if (scene === undefined) return true;
    switch (edit.kind) {
      case 'gone':
        return !gone.has(edit.id);
      case 'enter':
        return scene === scenes[0] || (scene.enter?.kind ?? 'cut') !== edit.was;
      case 'dur':
        return Math.abs(scene.dur - Number(edit.was)) > SCENE_DURATION_EPSILON;
      case 'name':
        return normalizeSceneLabel(scene.name) !== normalizeSceneLabel(String(edit.was));
      default: {
        const never: never = edit.kind;
        return never;
      }
    }
  };
}

function recutOnlyTidied(text: string, film: RecordFilm): boolean {
  const now = recordOf(film, RECUT_MODULE);
  const stale = recutEditStale(film, text);
  if (!isOwnRecord(text, 'scenes') || !isOwnRecord(now, 'scenes') || !plainRecutScenes(text) || !plainRecutScenes(now) || stale === null)
    return false;
  const [was, kept] = [recutEdits(text), recutEdits(now)];
  return (
    kept.every((edit) => was.some((other) => sameRecutEdit(other, edit))) &&
    was.every((edit) => kept.some((other) => sameRecutEdit(edit, other)) || stale(edit))
  );
}

/**
 * How the film's record `name` differs from `text`, the record as it was: the same, only tidied by the agent (lines and
 * entries that no longer apply dropped), or changed otherwise.
 */
export function recordChangeKind(name: string, text: string | null, film: RecordFilm): 'same' | 'tidied' | 'other' {
  if (sameRecordText(text, recordOf(film, name))) return 'same';
  if (text === null) return 'other';
  return (name === RETYPED_MODULE && retypedOnlyTidied(text, film)) || (name === RECUT_MODULE && recutOnlyTidied(text, film)) ? 'tidied' : 'other';
}

/** The records to write with an undo, and whether a scene shortened by hand now plays at the agent's length. */
export interface RecordsMerge {
  put: Array<[string, string | null]>;
  shorter: boolean;
}

function entryWith(entry: RecutEntry, kinds: ReadonlySet<RecutEdit['kind']>): RecutEntry {
  const name = kinds.has('name') ? entry.name : entry.target.by === 'part' && entry.name !== undefined ? { was: entry.name.was } : undefined;
  return {
    target: entry.target,
    ...(kinds.has('dur') && entry.dur !== undefined ? { dur: entry.dur } : {}),
    ...(kinds.has('enter') && entry.enter !== undefined ? { enter: entry.enter } : {}),
    ...(kinds.has('gone') && entry.gone !== undefined ? { gone: entry.gone } : {}),
    ...(name !== undefined ? { name } : {}),
  };
}

/** The retype record `text` keeps only the lines still standing: in the record as it is now, or read again in `next`. */
function mergedRetyped(text: string, current: string | null, next: RecordFilm): string | null {
  const standing = new Set([...parseRetypedRecord(current).lines, ...prunedRetypedLines(text, next)].map((line) => line.was));
  const record = parseRetypedRecord(text);
  return serializeRetypedRecord({ lines: record.lines.filter((line) => standing.has(line.was)) }, { about: record.about !== undefined });
}

/**
 * The records to write when the film goes from `now` to `next`, given how each was (`records`): what the agent only
 * tidied comes back where `next` reads it again. `null` when a record changed otherwise (newer edits).
 */
export function mergeRecordsForUndo(records: UndoRecords, now: RecordFilm, next: RecordFilm): RecordsMerge | null {
  const kinds = [...records].map(([name, text]) => ({
    name,
    text,
    kind: recordChangeKind(name, text, now),
  }));
  if (kinds.some((entry) => entry.kind === 'other')) return null;
  const merge: RecordsMerge = { put: [], shorter: false };
  for (const { name, text } of kinds.filter((entry) => entry.kind === 'tidied')) {
    if (text === null) continue;
    const current = recordOf(now, name);
    let merged: string | null;
    if (name === RETYPED_MODULE) merged = mergedRetyped(text, current, next);
    else {
      const kept = recutEdits(current);
      const stale = recutEditStale(next, text) ?? (() => true);
      const keep = (edit: RecutEdit): boolean => {
        if (kept.some((other) => sameRecutEdit(edit, other))) return true;
        if (stale(edit)) return false;
        if (edit.kind === 'dur' && Number(edit.v) < Number(edit.was)) {
          merge.shorter = true;
          return false;
        }
        return true;
      };
      const record = parseRecutRecord(text);
      const scenes = record.scenes.flatMap((entry) => {
        const kinds = new Set(
          recutEntryEdits(entry)
            .filter(keep)
            .map((edit) => edit.kind),
        );
        return kinds.size === 0 ? [] : [entryWith(entry, kinds)];
      });
      merged = serializeRecutRecord({ scenes }, { about: hasVisibleText(readRecordInput(text)?.about) });
    }
    const plain = plainRecordText(name, merged);
    if (!sameRecordText(plain, current)) merge.put.push([name, plain]);
  }
  return merge;
}
