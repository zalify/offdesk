import { isFiniteNumber, isPlainObject, readRecordInput } from '../json.ts';
import { FILM_SCHEMA_VERSION, MAX_FILM_SECONDS, MAX_SCENES } from '../limits.ts';
import { isSceneId } from '../names.ts';
import { readPair, readVersionOneRecord } from '../records/common.ts';
import { controlCurve, isKeySequence, remapKeys, sameSequence, type ControlCurve, type MotionKey } from './keyframes.ts';
import {
  FILM_CONTROL_COUNT,
  SCENE_CONTROL_COUNT,
  WHOLE_FILM,
  readControls,
  supportsKeys,
  validControl,
  type ControlValue,
  type FilmControl,
  type SliderField,
} from './spec.ts';

export interface Tuning {
  scene: string;
  id: string;
  was: ControlValue;
  v: ControlValue;
  keys?: { was: MotionKey[]; v: MotionKey[] };
}

export interface ControlSetting {
  value: ControlValue;
  keys: MotionKey[];
}

function preset(id: string, label: string, stops: string[], min = 0): SliderField {
  return { kind: 'range', id, label, min, max: 1, value: 0, step: 0.01, stops, keys: [] };
}

export const MOVEMENT_CONTROLS = [
  preset('_ease', 'Easing', ['Soft', 'Original', 'Snappy'], -1),
  preset('_bounce', 'Bounce', ['None', 'Soft', 'Lively', 'Wild']),
  preset('_trails', 'Trails', ['None', 'Short', 'Long', 'Comet']),
  preset('_push', 'Push in', ['None', 'Slight', 'Medium', 'Strong']),
  preset('_shake', 'Shake', ['None', 'Slight', 'Handheld', 'Shaky']),
];
export const LOOK_CONTROLS = [
  preset('_warm', 'Warmth', ['Cool', 'Original', 'Warm'], -1),
  preset('_grain', 'Grain', ['Clean', 'Original', 'Heavy'], -1),
];
const standard = MOVEMENT_CONTROLS.concat(LOOK_CONTROLS);
const capacity = FILM_CONTROL_COUNT + MAX_SCENES * 2 * SCENE_CONTROL_COUNT;

function scalar(input: unknown): input is ControlValue {
  return isFiniteNumber(input) || typeof input === 'boolean' || (typeof input === 'string' && input.length <= 24);
}

export function readTuning(input: unknown): Tuning[] {
  const raw = readVersionOneRecord(input, 'values')?.values;
  const unique = new Map<string, Tuning>();
  if (!Array.isArray(raw)) return [];
  for (const obj of raw.slice(0, capacity)) {
    if (!isPlainObject(obj)) continue;
    const { scene, id, was, v } = obj;
    if ((scene !== WHOLE_FILM && !isSceneId(scene)) || typeof id !== 'string' || !/^_?[a-z][\w-]{0,31}$/.test(id)) continue;
    if (!scalar(was) || !scalar(v) || typeof v !== typeof was) continue;
    const path = scene + '/' + id;
    if (unique.has(path)) continue;
    const entry: Tuning = { scene, id, was, v };
    if (obj.keys !== undefined) {
      const keys = readPair(obj.keys, isKeySequence, isKeySequence);
      if (!keys || typeof v !== 'number' || scene === WHOLE_FILM) continue;
      entry.keys = keys;
    }
    unique.set(path, entry);
  }
  return [...unique.values()];
}

export function tuningText(values: Tuning[]): string | null {
  return values.length ? JSON.stringify({ v: FILM_SCHEMA_VERSION, values }) : null;
}

export function initialSetting(field: FilmControl): ControlSetting {
  return { value: field.value, keys: field.kind === 'range' ? field.keys : [] };
}

export function appliesTo(row: Tuning, field: FilmControl): boolean {
  if (field.id !== row.id || field.value !== row.was || !validControl(field, row.v)) return false;
  if (!sameSequence(initialSetting(field).keys, row.keys?.was ?? [])) return false;
  if (!row.keys?.v.length) return true;
  return field.kind === 'range' && !field.lengthens && row.keys.v.every(([, v]) => validControl(field, v));
}

export function controlSetting(rows: Tuning[], scene: string, field: FilmControl): ControlSetting {
  const row = rows.find((x) => x.scene === scene && x.id === field.id);
  return row && appliesTo(row, field) ? { value: row.v, keys: row.keys?.v ?? [] } : initialSetting(field);
}

export function setControl(rows: Tuning[], scene: string, field: FilmControl, next: ControlSetting): Tuning[] {
  const before = initialSetting(field);
  const rest = rows.filter((x) => x.scene !== scene || x.id !== field.id);
  if (sameSequence(before.keys, next.keys) && (next.keys.length || before.value === next.value)) return rest;
  const row: Tuning = { scene, id: field.id, was: field.value, v: next.value };
  if (next.keys.length || before.keys.length) row.keys = { was: before.keys, v: next.keys };
  if (!appliesTo(row, field) || !isKeySequence(next.keys) || (scene === WHOLE_FILM && next.keys.length)) return rows;
  return rest.concat(row);
}

export function retimeTuning(values: Tuning[], scene: string, seconds: (t: number) => number): Tuning[] {
  return values.map((row) =>
    row.scene === scene && row.keys
      ? {
          ...row,
          keys: { was: remapKeys(row.keys.was, seconds), v: remapKeys(row.keys.v, seconds) },
        }
      : row,
  );
}

export function retimeFields(input: unknown, seconds: (t: number) => number): unknown {
  if (!Array.isArray(input)) return input;
  return input.map((field: unknown) =>
    isPlainObject(field) && isKeySequence(field.keys) ? { ...field, keys: remapKeys(field.keys, seconds) } : field,
  );
}

export interface ControlBoard {
  fields: Map<string, FilmControl[]>;
  tuning: Tuning[];
  lengths: Map<string, number>;
  error: 'short' | 'long' | null;
}

/** Push and shake operate on any scene. Other effects depend on what the scene drew on its first frame. */
export function canAdjust(id: string, effects: readonly string[] | undefined): boolean {
  return id === '_push' || id === '_shake' || !!effects?.includes(id);
}

/** Compute one undoable change. Keep timing, per-scene curves and incompatible choices intact. */
export function spreadSettings(
  board: ControlBoard,
  from: string,
  fields: readonly FilmControl[],
  effects: (scene: string) => readonly string[] | undefined,
): Tuning[] {
  const fixed = (field: FilmControl): boolean => !(field.kind === 'range' && field.lengthens) && !supportsKeys(field);
  let rows = board.tuning;
  for (const field of fields) {
    if (!fixed(field) || !board.tuning.some((item) => item.scene === from && item.id === field.id)) continue;
    const { value } = controlSetting(board.tuning, from, field);
    for (const [scene, candidates] of board.fields) {
      if (scene === from || scene === WHOLE_FILM) continue;
      const to = field.id.startsWith('_')
        ? canAdjust(field.id, effects(scene))
          ? field
          : undefined
        : candidates.find((item) => item.id === field.id && fixed(item) && validControl(item, value));
      if (to && controlSetting(rows, scene, to).value !== value) rows = setControl(rows, scene, to, { value, keys: [] });
    }
  }
  return rows;
}

export function controlBoard(scenes: unknown, edits: unknown): ControlBoard {
  const source = readRecordInput(scenes);
  const fps = isFiniteNumber(source?.fps) && [24, 30, 60].includes(source.fps) ? source.fps : 60;
  const rows = readTuning(edits);
  const fields = new Map<string, FilmControl[]>([[WHOLE_FILM, readControls(source?.controls, true)]]);
  const lengths = new Map<string, number>();
  let error: ControlBoard['error'] = null;
  let total = 0;
  if (Array.isArray(source?.scenes)) {
    for (const raw of source.scenes) {
      if (!isPlainObject(raw) || !isSceneId(raw.id) || !isFiniteNumber(raw.dur)) continue;
      const list = readControls(raw.controls);
      fields.set(raw.id, list);
      let shift = 0;
      for (const item of list) {
        if (item.kind !== 'range' || !item.lengthens) continue;
        shift += Number(controlSetting(rows, raw.id, item).value) - item.value;
      }
      const frames = Math.round((raw.dur + shift) * fps);
      const dur = shift === 0 ? raw.dur : Math.floor((frames * 1e6) / fps + 0.001) / 1e6;
      total += dur;
      if (dur === raw.dur) continue;
      if (dur < 0.5) error = 'short';
      lengths.set(raw.id, dur);
    }
  }
  if (!error && lengths.size && total > MAX_FILM_SECONDS) error = 'long';
  if (error) lengths.clear();
  const tuning = rows.filter((row) => {
    const scope = row.scene !== WHOLE_FILM && row.id.startsWith('_') ? standard : fields.get(row.scene);
    return scope?.some((spec) => appliesTo(row, spec) && !(error && spec.kind === 'range' && spec.lengthens));
  });
  return { fields, tuning, lengths, error };
}

export function timedSceneText(text: string, edits: unknown): string {
  const { lengths } = controlBoard(text, edits);
  if (!lengths.size) return text;
  const film = readRecordInput(text);
  if (!Array.isArray(film?.scenes)) return text;
  for (const item of film.scenes) {
    if (isPlainObject(item) && isSceneId(item.id) && lengths.has(item.id)) item.dur = lengths.get(item.id);
  }
  return JSON.stringify(film);
}

export interface ControlPlayer {
  read(scene: string, id: string, fallback: ControlValue, t: number): ControlValue;
  distance(scene: string, id: string, fallback: number, t: number): number;
  amount(scene: string, id: string): number;
}

export function playControls(board: ControlBoard, onTime?: () => void): ControlPlayer {
  const library = new Map<string, string | boolean | { curve: ControlCurve; animated: boolean }>();
  for (const [scope, fields] of board.fields) {
    for (const field of fields) {
      const { value, keys } = controlSetting(board.tuning, scope, field);
      library.set(
        scope + '/' + field.id,
        typeof value === 'number'
          ? { curve: controlCurve(value, keys, field.kind === 'range' ? field.ease : undefined), animated: keys.length > 0 }
          : value,
      );
    }
  }
  const lookup = (scene: string, id: string) => library.get(scene + '/' + id) ?? library.get(WHOLE_FILM + '/' + id);
  const amounts = new Map(board.tuning.filter((r) => r.id.startsWith('_')).map((r) => [r.scene + '/' + r.id, Number(r.v)]));
  return {
    read(scene, id, fallback, t) {
      const item = lookup(scene, id);
      if (typeof item !== 'object') return item ?? fallback;
      if (item.animated) onTime?.();
      return item.curve.at(t);
    },
    distance(scene, id, fallback, t) {
      const item = lookup(scene, id);
      onTime?.();
      return typeof item === 'object' ? item.curve.sum(t) : Number(item ?? fallback) * t;
    },
    amount: (scene, id) => amounts.get(scene + '/' + id) ?? 0,
  };
}
