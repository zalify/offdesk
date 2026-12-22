import { isVersionId, shapeOfRatio, type FilmControl, type ControlValue, supportsKeys } from '@openartifactsai/motion-core';
import type { StageMeta } from '@openartifactsai/motion-stage';
import type { JsonRecord } from '@openartifactsai/runtime';

export interface Inspection {
  n: string | number;
  scene: string | null;
  version: string | null;
  ratio: string | null;
  times: number[];
  controls: string | true | null;
  full: boolean;
  sheets: 1 | 2;
}

export const rounded = (t: number): number => Math.round(100 * t) / 100;
export function readInspection(data: JsonRecord | null): Inspection | null {
  if (!data) return null;
  const { n, scene, version, ratio, times, controls } = data;
  if (typeof n !== 'number' && typeof n !== 'string') return null;
  if (typeof n === 'string' ? !n || n.length > 64 : !Number.isFinite(n)) return null;
  const list = Array.isArray(times) ? times.filter((t): t is number => typeof t === 'number' && Number.isFinite(t)).slice(0, 16) : [];
  return {
    n,
    scene: typeof scene === 'string' ? scene.slice(0, 32) : null,
    version: isVersionId(version) ? version : null,
    ratio: typeof ratio === 'string' && shapeOfRatio(ratio) ? ratio : null,
    times: list,
    full: data.full === true,
    sheets: data.sheets === 2 ? 2 : 1,
    controls: controls === true ? true : typeof controls === 'string' && controls ? controls.slice(0, 32) : null,
  };
}

type Parts = StageMeta['parts'];
const partsFor = (parts: Parts, scene: string | null): Parts =>
  scene === null ? parts : parts.filter((p) => p.key === scene || p.split?.of === scene);

export function spread(start: number, length: number, count: number): number[] {
  return Array.from({ length: count }, (_, i) => start + length * ((i + 0.5) / count));
}

/** Scene-relative seconds address all visible pieces in play order, even after another scene was put between them. */
export function moments(ask: Inspection, meta: Pick<StageMeta, 'parts' | 'duration'>): number[] {
  const parts = partsFor(meta.parts, ask.scene);
  if (ask.scene !== null && !parts.length) return [];
  const fullLength = ask.scene === null ? Number(meta.duration) : parts.reduce((length, part) => length + part.dur, 0);
  const count = ask.full ? 1 : ask.scene === null ? 16 : 8;
  const times = ask.times.length ? ask.times.slice(0, ask.full ? 1 : 16) : spread(0, fullLength, count);
  const absolute = (time: number): number => {
    let local = Math.min(fullLength, Math.max(0, time));
    if (ask.scene === null) return local;
    for (const part of parts) {
      if (local < part.dur) return part.p0 + local;
      local -= part.dur;
    }
    const end = parts.at(-1)!;
    return end.p0 + end.dur;
  };
  return times.map((t) => rounded(absolute(t)));
}
export function sampleControls(parts: Parts, scene: string, all: boolean): number[] {
  const pieces = partsFor(parts, scene);
  const length = pieces.reduce((n, p) => n + p.dur, 0);
  if (length <= 0) return [];
  const intro = Math.min(2, length);
  const offsets = all
    ? [...spread(0, intro, Math.ceil(intro * 4)), ...(length > intro ? spread(intro, length - intro, 8) : [])]
    : spread(0, length, Math.max(4, Math.min(40, Math.floor(length * 4))));
  return offsets.map((time) => {
    for (const part of pieces) {
      if (time < part.dur) return rounded(part.p0 + time);
      time -= part.dur;
    }
    return rounded(pieces.at(-1)!.p0);
  });
}

export function trialValues(field: FilmControl): ControlValue[] {
  if (field.kind === 'choice') return field.options;
  if (field.kind === 'switch') return [false, true];
  const stops = [field.min, field.max];
  if (supportsKeys(field)) {
    const step = Math.floor(((field.max - field.min) * 0.37) / field.step);
    stops.splice(1, 0, Number((field.min + step * field.step).toPrecision(12)));
  }
  return [...new Set(stops)];
}

/** Fraction of the frame visibly different between two settings. */
export function changedArea(left: Uint8ClampedArray, right: Uint8ClampedArray): number {
  if (!left.length || left.length !== right.length) return 0;
  let affected = 0;
  for (let i = 0; i < left.length; i += 4) {
    if (Math.abs(left[i]! - right[i]!) > 20 || Math.abs(left[i + 1]! - right[i + 1]!) > 20 || Math.abs(left[i + 2]! - right[i + 2]!) > 20)
      affected++;
  }
  return (affected * 4) / left.length;
}
