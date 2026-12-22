import {
  controlSetting,
  keyNear,
  supportsKeys,
  WHOLE_FILM,
  type ClockPart,
  type ControlBoard,
  type FilmControl,
  type MotionKey,
  type SliderField,
} from '@openartifactsai/motion-core';

export const sceneOfPart = (part: ClockPart): string => part.piece?.of ?? part.key ?? '';
const start = (p: ClockPart): number => (p.piece?.from ?? 0) + (p.trimFrom ?? 0);
const end = (p: ClockPart): number => start(p) + p.filmDur;
const finish = (p: ClockPart): number => p.playStart + p.playDur;
const ms = (t: number): number => Math.round(t * 1000) / 1000;
const clamp = (t: number, a: number, b: number): number => Math.min(b, Math.max(a, t));
const tolerance = 0.001;

export interface KeyPosition {
  /** Consecutive pieces of one scene, in source order. */
  run: ClockPart[];
  /** As displayed, and as sought (keeps an end key on its own scene). */
  time: number;
  seek: number;
}

export interface KeyMark extends KeyPosition {
  scope: string;
  field: SliderField;
  keys: MotionKey[];
  index: number;
  row: number;
  id: string;
}

/** Two clocks meet here. The saved points belong to a scene, including the parts the cut hides. */
export class KeyAxis {
  private last: ClockPart | undefined;
  private scenes = new Map<string, ClockPart[]>();
  private runs = new Map<ClockPart, ClockPart[]>();

  constructor(parts: readonly ClockPart[]) {
    this.last = parts.at(-1);
    for (const part of parts) {
      const scene = sceneOfPart(part);
      if (!this.scenes.has(scene)) this.scenes.set(scene, []);
      this.scenes.get(scene)!.push(part);
    }
    const prior = new Map<ClockPart, ClockPart>();
    for (const group of this.scenes.values()) {
      const order = group.toSorted((a, b) => start(a) - start(b));
      for (let i = 1; i < order.length; i++) prior.set(order[i]!, order[i - 1]!);
    }
    let run: ClockPart[] = [];
    for (const part of parts) {
      const prev = run.at(-1);
      if (!prev || prior.get(part) !== prev || start(prev) >= start(part)) run = [];
      run.push(part);
      this.runs.set(part, run);
    }
  }

  project(scene: string, second: number): KeyPosition | null {
    const pieces = this.scenes.get(scene);
    if (!pieces) return null;
    // At a split, the following piece owns the instant on the cut.
    let found: ClockPart | undefined;
    for (const p of pieces) {
      if (second < start(p) - tolerance || second > end(p) + tolerance) continue;
      found ??= p;
      if (second < end(p) - tolerance) {
        found = p;
        break;
      }
    }
    if (!found) return null;
    const time = found.playStart + found.playDur * clamp((second - start(found)) / found.filmDur, 0, 1);
    return { run: this.runs.get(found)!, time, seek: found === this.last ? time : Math.min(time, finish(found) - 0.01) };
  }

  second(part: ClockPart, time: number): number {
    const t = start(part) + part.filmDur * clamp((time - part.playStart) / part.playDur, 0, 1);
    if (t < end(part) - tolerance) return ms(t);
    const boundary = this.project(sceneOfPart(part), end(part));
    return ms(boundary && !boundary.run.includes(part) ? end(part) - 2 * tolerance : t);
  }

  current(part: ClockPart, keys: MotionKey[], second: number): number {
    return keyNear(keys, second, (at) => this.project(sceneOfPart(part), at)?.run.includes(part) ?? true);
  }

  /** Neighbours keep their order, including authored pairs closer than 50 ms. */
  move(mark: KeyMark, time: number): number {
    const { run, keys, index, scope } = mark;
    const prev = keys[index - 1],
      next = keys[index + 1],
      at = keys[index]![0];
    const low = prev ? Math.min(at, ms(prev[0] + 0.05)) : 0;
    const high = next ? Math.max(at, ms(next[0] - 0.05)) : Infinity;
    const part = run.findLast((p) => p.playStart <= time) ?? run[0]!;
    const second = clamp(this.second(part, time), low, high);
    return this.project(scope, second)?.run === run ? second : at;
  }

  limits(marks: KeyMark[]): [number, number] {
    const bound = (mark: KeyMark, t: number): number => this.project(mark.scope, this.move(mark, t))?.time ?? mark.time;
    return [Math.max(...marks.map((m) => bound(m, 0))), Math.min(...marks.map((m) => bound(m, Infinity)))];
  }

  marks(board: ControlBoard, scene: string, fields: FilmControl[]): KeyMark[] {
    const marks: KeyMark[] = [];
    if (scene === WHOLE_FILM || !this.scenes.has(scene)) return marks;
    let row = 0;
    for (const field of fields) {
      if (!supportsKeys(field)) continue;
      const { keys } = controlSetting(board.tuning, scene, field);
      if (!keys.length) continue;
      const before = marks.length;
      for (const [index, [at]] of keys.entries()) {
        const position = this.project(scene, at);
        if (position) marks.push({ ...position, scope: scene, field, keys, index, row, id: scene + '/' + field.id + '/' + index });
      }
      if (marks.length > before) row++;
    }
    return marks;
  }

  layout(board: ControlBoard): KeyMark[][] {
    const rows: KeyMark[][] = [];
    for (const [scene, fields] of board.fields) {
      for (const mark of this.marks(board, scene, fields)) (rows[mark.row] ??= []).push(mark);
    }
    for (const row of rows) row.sort((a, b) => a.time - b.time);
    return rows;
  }
}

export function markerX(position: KeyPosition, scale: number): number {
  const { run, time } = position;
  const left = run[0]!.playStart * scale,
    right = finish(run.at(-1)!) * scale;
  const pad = Math.min(8, (right - left) / 2);
  return clamp(time * scale, left + pad, right - pad);
}

/** Hit the diamond from the rail too, including the inset at either end of a scene. */
export function snapScrub(rows: KeyMark[][], time: number, scale: number): number {
  if (!scale) return time;
  let result = time,
    distance = Infinity;
  const tenth = (t: number): number => Math.floor(10 * t + 1e-6);
  for (const row of rows) {
    for (const mark of row) {
      if (time < mark.run[0]!.playStart || time >= finish(mark.run.at(-1)!)) continue;
      const dx = Math.min(Math.abs(time * scale - markerX(mark, scale)), Math.abs(time - mark.seek) * scale);
      if (dx < distance && dx <= (tenth(time) === tenth(mark.seek) ? 12 : 5)) {
        distance = dx;
        result = mark.seek;
      }
    }
  }
  return result;
}

export function dragTime(time: number, playhead: number, scale: number): number {
  return Math.abs(time - playhead) * scale <= 5 ? playhead : Math.round(time * 10) / 10;
}

export function nextMarker(rows: KeyMark[][], mark: KeyMark, key: string): KeyMark | undefined {
  const row = rows[mark.row]!;
  const slot = row.indexOf(mark);
  switch (key) {
    case 'Home':
      return row[0];
    case 'End':
      return row.at(-1);
    case 'ArrowLeft':
      return row[slot - 1];
    case 'ArrowRight':
      return row[slot + 1];
    case 'ArrowUp':
    case 'ArrowDown': {
      const steps = key === 'ArrowUp' ? rows.slice(0, mark.row).reverse() : rows.slice(mark.row + 1);
      let nearby: KeyMark | undefined;
      for (const lane of steps) {
        const nearest = (list: KeyMark[]): KeyMark | undefined =>
          list.length
            ? list.reduce((best, item) => (Math.abs(item.time - mark.time) < Math.abs(best.time - mark.time) ? item : best))
            : undefined;
        const local = nearest(lane.filter((item) => item.scope === mark.scope));
        if (local) return local;
        nearby ??= nearest(lane);
      }
      return nearby;
    }
    default:
      return undefined;
  }
}
