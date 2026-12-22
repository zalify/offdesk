import { clipCharacters, isFiniteNumber, isPlainObject } from '../json.ts';
import { readMotionKeys, type MotionKey, type ControlEase } from './keyframes.ts';

export const WHOLE_FILM = '_film';
export const SCENE_CONTROL_COUNT = 12;
export const FILM_CONTROL_COUNT = 48;
export type ControlValue = number | boolean | string;
interface Field {
  id: string;
  label: string;
  on?: string;
  group?: string;
}
export interface SliderField extends Field {
  kind: 'range';
  min: number;
  max: number;
  step: number;
  value: number;
  keys: MotionKey[];
  ease?: ControlEase;
  unit?: string;
  stops?: string[];
  lengthens?: boolean;
}
export interface SwitchField extends Field {
  kind: 'switch';
  value: boolean;
}
export interface ChoiceField extends Field {
  kind: 'choice';
  value: string;
  options: string[];
}
export type FilmControl = SliderField | SwitchField | ChoiceField;

function clean(word: unknown, size = 24): string | undefined {
  if (typeof word !== 'string') return undefined;
  const text = word.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return clipCharacters(text, size).trim() || undefined;
}

function labels(list: unknown, exact: boolean): string[] | undefined {
  if (!Array.isArray(list) || list.length < 2 || list.length > 6) return;
  const result: string[] = [];
  for (const entry of list) {
    const name = clean(entry, exact ? 24 : 16);
    if (!name || (exact && (entry !== name || name.length > 24 || result.includes(name)))) return;
    result.push(name);
  }
  return result;
}

function readField(input: unknown, film: boolean): FilmControl | null {
  if (!isPlainObject(input)) return null;
  const { id, min, max, step, value, ease } = input;
  const label = clean(input.label);
  if (!label || typeof id !== 'string' || !/^[a-z][\w-]{0,31}$/.test(id)) return null;
  const field: Field = { id, label };
  if (film) field.group = clean(input.group);
  else field.on = clean(input.on, 64);
  if (typeof value === 'boolean') return { ...field, kind: 'switch', value };
  if (Array.isArray(input.options)) {
    const options = labels(input.options, true);
    return options && typeof value === 'string' && options.includes(value) ? { ...field, kind: 'choice', options, value } : null;
  }
  if (!isFiniteNumber(min) || !isFiniteNumber(max) || !isFiniteNumber(value) || min > value || max < value) return null;
  const span = max - min;
  if (!Number.isFinite(span) || span <= 0) return null;
  const lengthens = !film && input.lengthens === true;
  const varying = !lengthens && !film;
  return {
    ...field,
    kind: 'range',
    min,
    max,
    value,
    lengthens,
    step: isFiniteNumber(step) && step > 0 && step <= span ? step : span / 100,
    keys: varying ? readMotionKeys(input.keys, min, max) : [],
    ease: varying && (ease === 'linear' || ease === 'hold') ? ease : undefined,
    stops: labels(input.stops, false),
    unit: clean(input.unit, 4),
  };
}

export function readControls(input: unknown, film = false): FilmControl[] {
  const fields = new Map<string, FilmControl>();
  if (!Array.isArray(input)) return [];
  const groups = new Set<string>();
  for (const item of input.slice(0, film ? FILM_CONTROL_COUNT * 2 : SCENE_CONTROL_COUNT)) {
    const field = readField(item, film);
    if (!field || fields.has(field.id)) continue;
    if (field.group && !groups.has(field.group)) {
      if (groups.size === 8) continue;
      groups.add(field.group);
    }
    fields.set(field.id, field);
    if (fields.size === FILM_CONTROL_COUNT) break;
  }
  return Array.from(fields.values());
}

export function validControl(field: FilmControl, v: ControlValue): boolean {
  switch (field.kind) {
    case 'switch':
      return typeof v === 'boolean';
    case 'choice':
      return typeof v === 'string' && field.options.includes(v);
    case 'range':
      return isFiniteNumber(v) && v >= field.min && v <= field.max;
  }
}

export function supportsKeys(field: FilmControl): field is SliderField {
  return field.kind === 'range' && !field.lengthens && !!(field.unit || field.keys.length || field.ease);
}

export function controlLabel(field: SliderField, n: number): string {
  const { stops, min, max, unit } = field;
  if (stops?.length) {
    const fraction = Math.min(1, Math.max(0, (n - min) / (max - min)));
    const last = stops.length - 1;
    if (field.id.startsWith('_')) {
      if (min < 0) return stops[n < 0 ? 0 : n > 0 ? last : Math.floor(stops.length / 2)]!;
      return stops[n === 0 ? 0 : Math.min(last, Math.floor(fraction * last) + 1)]!;
    }
    return stops[Math.min(last, Math.floor(fraction * stops.length))]!;
  }
  const places = Math.max(...[field.step, min, field.value].map((x) => String(x).split('.')[1]?.length ?? 0));
  const number = n.toFixed(Math.min(3, places));
  return unit ? number + (/^[\u00b0%\u2032\u2033]|^[\u00d7x]$/.test(unit) ? '' : '\u00a0') + unit : number;
}
