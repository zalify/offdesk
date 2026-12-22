/**
 * A screen recording read frame by frame: the pointer's path, what changed and when (start, half way, done), scrolls,
 * typing, and the distinct states the screen settles in. Pure: frames come in as grey pictures with their seconds.
 */

import { type ChangeMap, area, changeMap, overlaps, regions, union, verticalShift } from './changes.ts';
import type { Box, Gray } from './image.ts';
import { type PointerKind, type PointerShape, findShape, gapAt, learnShape, simplifyPath } from './pointer.ts';

export type EventKind = 'change' | 'cut' | 'typing' | 'scroll' | 'ring';

export interface ChangeEvent {
  readonly t0: number;
  readonly t1: number;
  /** When half of the change had happened. */
  readonly half: number;
  readonly kind: EventKind;
  readonly box: Box;
  /** For a scroll: how far the content moved, in pixels (negative: up, so the page went down). */
  readonly dy: number;
  /** Where the pointer's tip was as it began, and whether it had been still just before. */
  readonly pointer: { readonly at: readonly [number, number]; readonly still: boolean } | null;
}

export interface ScreenState {
  readonly n: number;
  /** A new screen (true) or a part of one that changed (false). */
  readonly big: boolean;
  readonly since: number;
  readonly until: number;
  /** The second to take its picture at. */
  readonly shot: number;
  /** What it is like: an earlier state's number, and the box that differs from it. */
  readonly like: { readonly n: number; readonly but: Box } | null;
  /** Later seconds at which the screen came back to this state. */
  readonly again: readonly number[];
}

export interface ScrollRun {
  readonly t0: number;
  readonly t1: number;
  readonly box: Box;
  /** Each step's second and its shift, in order. */
  readonly steps: readonly { readonly t: number; readonly dy: number }[];
  readonly state: number;
}

export interface PointerFound {
  readonly shapes: readonly { readonly kind: PointerKind; readonly w: number; readonly h: number; readonly tip: readonly [number, number]; readonly shape: PointerShape; readonly t: number }[];
  /** [second, x, y] of the tip, simplified to straight runs. */
  readonly path: readonly (readonly [number, number, number])[];
  readonly hidden: readonly (readonly [number, number])[];
  /** Seconds where the pointer's shape changed for a moment (most often a press). */
  readonly blips: readonly number[];
}

export interface Timeline {
  readonly events: readonly ChangeEvent[];
  readonly states: readonly ScreenState[];
  readonly scrolls: readonly ScrollRun[];
  readonly pointer: PointerFound;
  /** From this second on, states were no longer kept (too many). */
  readonly tooManyFrom: number | null;
  readonly least: number;
  readonly end: number;
}

interface OpenEvent {
  t0: number;
  last: number;
  lastIndex: number;
  box: Box;
  amounts: { t: number; px: number }[];
  frames: Box[];
  scroll: number;
  scrollFrames: number;
  pointer: ChangeEvent['pointer'];
}

interface Kept {
  n: number;
  big: boolean;
  since: number;
  until: number;
  shot: number;
  like: ScreenState['like'];
  again: number[];
  thumb: Gray;
  /** Where the pointer was when it was kept: not part of the screen. */
  pointer: Box | null;
}

const THUMB = 4;

function thumbOf(g: Gray): Gray {
  const w = Math.max(1, Math.floor(g.w / THUMB));
  const h = Math.max(1, Math.floor(g.h / THUMB));
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let dy = 0; dy < THUMB; dy++) for (let dx = 0; dx < THUMB; dx++) s += g.px[(y * THUMB + dy) * g.w + x * THUMB + dx];
      px[y * w + x] = s / (THUMB * THUMB);
    }
  }
  return { w, h, px };
}

/** How two state pictures differ: the share of the frame that changed and the box around it, in full pixels. */
function difference(a: Gray, b: Gray, ignore: readonly (Box | null)[] = []): { share: number; box: Box | null } {
  const map: ChangeMap = changeMap(a, b, 2, 14, 2);
  const skip = ignore.filter((x): x is Box => x !== null);
  // A change that lies within where the pointer was is the pointer.
  const within = (r: Box, x: Box): boolean => r[0] >= x[0] - 8 && r[1] >= x[1] - 8 && r[0] + r[2] <= x[0] + x[2] + 8 && r[1] + r[3] <= x[1] + x[3] + 8;
  const found = regions(map, 2).filter((r) => r.pixels >= 3 && !skip.some((x) => within([r.box[0] * THUMB, r.box[1] * THUMB, r.box[2] * THUMB, r.box[3] * THUMB], x)));
  if (found.length === 0) return { share: 0, box: null };
  let box = found[0]?.box ?? [0, 0, 0, 0];
  let changed = 0;
  for (const r of found) {
    box = union(box, r.box);
    changed += area(r.box);
  }
  return { share: changed / (a.w * a.h), box: [box[0] * THUMB, box[1] * THUMB, box[2] * THUMB, box[3] * THUMB] };
}

/** Puts `b`'s frames into `a`'s, frame by frame. */
function mergeInto(a: OpenEvent, b: OpenEvent): void {
  const byTime = new Map<number, { px: number; box: Box }>();
  const add = (t: number, px: number, box: Box): void => {
    const had = byTime.get(t);
    byTime.set(t, had ? { px: had.px + px, box: union(had.box, box) } : { px, box });
  };
  a.amounts.forEach((m, i) => add(m.t, m.px, a.frames[i] ?? a.box));
  b.amounts.forEach((m, i) => add(m.t, m.px, b.frames[i] ?? b.box));
  const times = [...byTime.keys()].sort((p, q) => p - q);
  a.amounts = times.map((t) => ({ t, px: byTime.get(t)?.px ?? 0 }));
  a.frames = times.map((t) => byTime.get(t)?.box ?? a.box);
  a.t0 = Math.min(a.t0, b.t0);
  a.last = Math.max(a.last, b.last);
  a.lastIndex = Math.max(a.lastIndex, b.lastIndex);
  a.box = union(a.box, b.box);
  a.scroll += b.scroll;
  a.scrollFrames += b.scrollFrames;
  a.pointer = a.t0 <= b.t0 ? a.pointer : b.pointer;
}

/** Boxes that lie within `gap` of each other, merged until none do. */
export function joinNear(list: readonly { box: Box; pixels: number }[], gap: number): { box: Box; pixels: number }[] {
  const out = list.map((r) => ({ box: r.box, pixels: r.pixels }));
  for (let merged = true; merged; ) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const a = out[i];
        const b = out[j];
        if (!a || !b || !overlaps(a.box, b.box, gap)) continue;
        out[i] = { box: union(a.box, b.box), pixels: a.pixels + b.pixels };
        out.splice(j, 1);
        merged = true;
        break;
      }
    }
  }
  return out;
}

export interface TimelineOptions {
  /** Frame size in pixels. */
  readonly w: number;
  readonly h: number;
  /** Seconds between frames. */
  readonly step: number;
  /** The largest a pointer can be, in pixels. */
  readonly pointerMax: number;
  /** States kept at most. */
  readonly mostStates?: number;
}

/** Reads frames one after another; `finish` gives what was found. */
export function createTimeline(o: TimelineOptions): { feed(t: number, frame: Gray): void; finish(): Timeline } {
  const least = Math.round(o.w * o.h * 0.0004) + 20;
  const settleFrames = Math.max(2, Math.round(0.3 / o.step));
  const mostStates = o.mostStates ?? 60;
  const events: ChangeEvent[] = [];
  const open: OpenEvent[] = [];
  const kept: Kept[] = [];
  const scrollSteps: { t: number; dy: number; box: Box }[] = [];
  const shapes: PointerFound['shapes'][number][] = [];
  const track: [number, number, number][] = [];
  const shapeAt: { t: number; s: number }[] = [];
  const missing: number[] = [];
  // The frames kept for comparing: two back, one back, and the very first.
  let before: Gray | null = null,
    prev: Gray | null = null,
    firstFrame: Gray | null = null;
  let index = 0,
    prevT = 0,
    lastT = 0,
    quiet = 0,
    pending = false;
  let changeFrom: number | null = null,
    tooManyFrom: number | null = null,
    here: { x: number; y: number; s: number } | null = null;

  const tipOf = (p: { x: number; y: number; s: number }): [number, number] => {
    const sh = shapes[p.s]?.shape;
    return sh ? [p.x + sh.tip[0], p.y + sh.tip[1]] : [p.x, p.y];
  };
  const pointerBox = (p: { x: number; y: number; s: number } | null, pad: number): Box | null => {
    const sh = p ? shapes[p.s]?.shape : undefined;
    return p && sh ? [p.x - pad, p.y - pad, sh.w + 2 * pad, sh.h + 2 * pad] : null;
  };

  const locate = (cur: Gray, small: readonly Box[]): { x: number; y: number; s: number } | null => {
    let best: { x: number; y: number; s: number; gap: number } | null = null;
    for (let s = 0; s < shapes.length; s++) {
      const sh = shapes[s]?.shape;
      if (!sh) continue;
      const areas: Box[] = small.map((b) => [b[0] - sh.w, b[1] - sh.h, b[2] + sh.w, b[3] + sh.h]);
      if (here) {
        const stay = gapAt(cur, sh, here.x, here.y);
        if (stay < 14 && (!best || stay < best.gap)) best = { x: here.x, y: here.y, s, gap: stay };
        areas.push([here.x - 24, here.y - 24, 48, 48]);
      }
      const found = findShape(cur, sh, areas, 26);
      if (found && (!best || found.gap < best.gap)) best = { x: found.x, y: found.y, s, gap: found.gap };
    }
    return best;
  };

  // `from`: when the change that led to this state began.
  const keepState = (t: number, cur: Gray, from: number): void => {
    const thumb = thumbOf(cur);
    const pointer = pointerBox(here, 6);
    const last = kept[kept.length - 1];
    if (last) {
      const d = difference(last.thumb, thumb, [pointer, last.pointer]);
      if (d.share < 0.0015) return;
      // Back to a state seen before.
      for (const k of kept) {
        if (k === last) continue;
        if (difference(k.thumb, thumb, [pointer, k.pointer]).share < 0.0015) {
          last.until = from;
          k.again.push(from);
          return;
        }
      }
      if (kept.length >= mostStates) {
        tooManyFrom ??= t;
        return;
      }
      last.until = from;
      const big = d.share >= 0.3 || !d.box || area(d.box) >= cur.w * cur.h * 0.45;
      let like: ScreenState['like'] = null;
      if (!big && d.box) {
        // The closest earlier state, which the new one is "but for" a box of.
        let bestShare = Infinity;
        for (const k of kept) {
          const dk = difference(k.thumb, thumb, [pointer, k.pointer]);
          if (dk.box && dk.share < bestShare) {
            bestShare = dk.share;
            like = { n: k.n, but: dk.box };
          }
        }
      }
      kept.push({ n: kept.length + 1, big, since: from, until: t, shot: t, like, again: [], thumb, pointer });
      return;
    }
    kept.push({ n: 1, big: true, since: t, until: t, shot: t, like: null, again: [], thumb, pointer });
  };

  const close = (e: OpenEvent): void => {
    const total = e.amounts.reduce((s, a) => s + a.px, 0);
    if (total < least) return;
    let run = 0;
    let half = e.t0;
    for (const a of e.amounts) {
      run += a.px;
      if (run >= total / 2) {
        half = a.t;
        break;
      }
    }
    const heights = e.frames.map((b) => b[3]).sort((p, q) => p - q);
    const midH = heights[Math.floor(heights.length / 2)] ?? 0;
    const rights = e.frames.map((b) => b[0] + b[2]);
    let grows = 0;
    for (let i = 1; i < rights.length; i++) if ((rights[i] ?? 0) >= (rights[i - 1] ?? 0)) grows++;
    const tip = e.pointer?.at;
    const sq = e.box[2] / Math.max(1, e.box[3]);
    let kind: EventKind = e.amounts.length <= 1 ? 'cut' : 'change';
    if (e.scrollFrames >= Math.max(1, e.amounts.length / 2)) kind = 'scroll';
    else if (e.frames.length >= 3 && midH <= 64 && e.box[3] <= midH * 2.4 && grows >= (rights.length - 1) * 0.7 && e.box[2] >= midH * 2.5) kind = 'typing';
    else if (tip && sq > 0.7 && sq < 1.4 && e.box[2] >= 14 && e.box[2] <= 110 && e.last - e.t0 <= 0.8 && Math.abs(e.box[0] + e.box[2] / 2 - tip[0]) < 14 && Math.abs(e.box[1] + e.box[3] / 2 - tip[1]) < 14) kind = 'ring';
    events.push({ t0: e.t0, t1: e.last, half, kind, box: e.box, dy: e.scroll, pointer: e.pointer });
  };

  return {
    feed(t, cur) {
      lastT = t;
      if (!prev) {
        firstFrame = cur;
        prev = cur;
        prevT = t;
        keepState(t, cur, t);
        return;
      }
      const map = changeMap(prev, cur);
      const found = regions(map);
      const small = found.filter((r) => r.box[2] <= o.pointerMax + 16 && r.box[3] <= o.pointerMax + 16).map((r) => r.box);
      // The pointer: find a shape we know, else learn one from the frame before (present there only).
      let now = shapes.length > 0 ? locate(cur, small) : null;
      if (!now && before && prev && small.length > 0) {
        const earlier = regions(changeMap(before, prev)).map((r) => r.box);
        for (const b of small) {
          if (!earlier.some((e) => overlaps(e, b, 2))) continue;
          const sh = learnShape(before, prev, cur, [b[0] - 4, b[1] - 4, b[2] + 8, b[3] + 8], o.pointerMax);
          if (!sh) continue;
          // Kept only when it turns up again, somewhere else, in the next frame: a pointer moves on whole.
          const again = findShape(cur, sh, small.map((s) => [s[0] - sh.w, s[1] - sh.h, s[2] + sh.w, s[3] + sh.h]), 20);
          if (!again || (Math.abs(again.x - sh.at[0]) < 2 && Math.abs(again.y - sh.at[1]) < 2)) continue;
          const same = shapes.findIndex((s) => Math.abs(s.w - sh.w) <= 2 && Math.abs(s.h - sh.h) <= 2 && s.kind === sh.kind);
          if (same < 0) shapes.push({ kind: sh.kind, w: sh.w, h: sh.h, tip: sh.tip, shape: sh, t: prevT });
          // The first screen was kept before the pointer was known: find where it was drawn on it.
          const first = kept[0];
          if (first && !first.pointer && firstFrame) {
            const there = findShape(firstFrame, sh, [[0, 0, o.w, o.h]], 20);
            if (there) first.pointer = [there.x - 6, there.y - 6, sh.w + 12, sh.h + 12];
          }
          firstFrame = null;
          now = locate(cur, small);
          break;
        }
      }
      if (now) {
        const [x, y] = tipOf(now);
        track.push([t, x, y]);
        shapeAt.push({ t, s: now.s });
      } else if (shapes.length > 0) missing.push(t);
      const was = pointerBox(here, 4);
      const is = pointerBox(now, 4);
      const stillBefore = here !== null && now !== null && here.x === now.x && here.y === now.y;
      here = now;
      // What changed apart from the pointer: each region less the cells it covered, before and after.
      const rest: { box: Box; pixels: number }[] = [];
      for (const r of found) {
        if (!(was && overlaps(r.box, was, 0)) && !(is && overlaps(r.box, is, 0))) {
          if (r.pixels >= 3) rest.push({ box: r.box, pixels: r.pixels });
          continue;
        }
        let pixels = 0;
        let box: Box | null = null;
        for (let cy = r.box[1]; cy < r.box[1] + r.box[3]; cy += map.cell) {
          for (let cx = r.box[0]; cx < r.box[0] + r.box[2]; cx += map.cell) {
            const i = (cy / map.cell) * map.cols + cx / map.cell;
            const cell: Box = [cx, cy, map.cell, map.cell];
            if (!map.on[i] || (was && overlaps(cell, was, 0)) || (is && overlaps(cell, is, 0))) continue;
            pixels += map.count[i];
            box = box ? union(box, cell) : cell;
          }
        }
        if (box && pixels >= 4) rest.push({ box, pixels });
      }
      // Pieces that change in the same frame close to each other are one change.
      const pieces = joinNear(rest, 32);
      const changedHere = pieces.length > 0;
      for (const r of pieces) {
        let dy = 0;
        if (r.box[2] >= 48 && r.box[3] >= 96) {
          const shift = verticalShift(prev, cur, r.box, Math.floor(o.h / 2));
          if (shift !== null) {
            dy = shift;
            scrollSteps.push({ t, dy, box: r.box });
          }
        }
        // It goes on a change still under way where that change was last; changes it joins up become one.
        const touching = open.filter((e) => e.lastIndex >= index - 2 && overlaps(e.frames[e.frames.length - 1] ?? e.box, r.box, 16));
        const into = touching[0];
        for (const other of touching.slice(1)) {
          if (!into) break;
          mergeInto(into, other);
          open.splice(open.indexOf(other), 1);
        }
        const tip = now ? tipOf(now) : null;
        if (into) {
          into.box = union(into.box, r.box);
          into.last = t;
          into.lastIndex = index;
          const sameFrame = into.amounts[into.amounts.length - 1];
          if (sameFrame && sameFrame.t === t) {
            sameFrame.px += r.pixels;
            into.frames[into.frames.length - 1] = union(into.frames[into.frames.length - 1] ?? r.box, r.box);
          } else {
            into.amounts.push({ t, px: r.pixels });
            into.frames.push(r.box);
          }
          if (dy) {
            into.scroll += dy;
            into.scrollFrames++;
          }
        } else {
          open.push({
            t0: prevT,
            last: t,
            lastIndex: index,
            box: r.box,
            amounts: [{ t, px: r.pixels }],
            frames: [r.box],
            scroll: dy,
            scrollFrames: dy ? 1 : 0,
            pointer: tip ? { at: tip, still: stillBefore } : null,
          });
        }
      }
      for (let i = open.length - 1; i >= 0; i--) {
        const e = open[i];
        if (e && e.lastIndex < index - 2) {
          close(e);
          open.splice(i, 1);
        }
      }
      if (changedHere) {
        if (!pending) changeFrom = prevT;
        quiet = 0;
        pending = true;
      } else if (pending && ++quiet >= settleFrames) {
        keepState(t, cur, changeFrom ?? t);
        pending = false;
      }
      before = prev;
      prev = cur;
      prevT = t;
      index++;
    },
    finish() {
      for (const e of open) close(e);
      if (pending && prev) keepState(lastT, prev, changeFrom ?? lastT);
      const last = kept[kept.length - 1];
      if (last) last.until = lastT;
      // Hidden: runs of frames without the pointer, a third of a second or longer.
      const hidden: [number, number][] = [];
      let start: number | null = null;
      let prevMiss = -1;
      for (const t of missing) {
        if (start === null || t - prevMiss > o.step * 1.5) {
          if (start !== null && prevMiss - start >= 0.3) hidden.push([start, prevMiss]);
          start = t;
        }
        prevMiss = t;
      }
      if (start !== null && prevMiss - start >= 0.3) hidden.push([start, prevMiss]);
      // A shape that held for under half a second between runs of another: a press, most often.
      const blips: number[] = [];
      for (let i = 1; i < shapeAt.length - 1; i++) {
        const a = shapeAt[i - 1];
        const b = shapeAt[i];
        if (!a || !b || a.s === b.s) continue;
        let j = i;
        while (j < shapeAt.length && shapeAt[j]?.s === b.s) j++;
        const back = shapeAt[j];
        if (back && back.s === a.s && back.t - b.t <= 0.5) blips.push(b.t);
      }
      const runs: ScrollRun[] = [];
      for (const s of scrollSteps) {
        const run = runs[runs.length - 1];
        if (run && s.t - run.t1 <= o.step * 4 && overlaps(run.box, s.box, 16)) {
          runs[runs.length - 1] = { ...run, t1: s.t, box: union(run.box, s.box), steps: [...run.steps, { t: s.t, dy: s.dy }] };
        } else {
          const state = [...kept].reverse().find((k) => k.since <= s.t)?.n ?? 1;
          runs.push({ t0: s.t - o.step, t1: s.t, box: s.box, steps: [{ t: s.t, dy: s.dy }], state });
        }
      }
      // The pointer moving before its shape was known shows as small changes where it first was: not events.
      const first = shapes[0];
      const pointerOnly = (e: ChangeEvent): boolean => {
        if (!first || e.kind === 'ring' || e.t1 > first.t + o.step * 2) return false;
        if (e.box[2] > o.pointerMax + 16 || e.box[3] > o.pointerMax + 16) return false;
        const [ax, ay] = first.shape.at;
        return overlaps(e.box, [ax - o.pointerMax * 2, ay - o.pointerMax * 2, o.pointerMax * 4, o.pointerMax * 4], 0);
      };
      return {
        events: events.filter((e) => !pointerOnly(e)).sort((a, b) => a.t0 - b.t0),
        states: kept.map(({ thumb: _t, pointer: _p, ...k }) => k),
        scrolls: runs,
        pointer: { shapes, path: simplifyPath(track, 2), hidden, blips },
        tooManyFrom,
        least,
        end: lastT,
      };
    },
  };
}

/** Where the pointer's tip was at `t`, between the points of a path given as [second, x, y]; null outside it. */
export function pointerAt(path: readonly (readonly [number, number, number])[], t: number): [number, number] | null {
  for (let i = 0; i < path.length; i++) {
    const p = path[i];
    if (!p) continue;
    if (Math.abs(p[0] - t) < 1e-6) return [p[1], p[2]];
    const q = path[i + 1];
    if (q && p[0] < t && t < q[0]) {
      const u = (t - p[0]) / (q[0] - p[0]);
      return [p[1] + (q[1] - p[1]) * u, p[2] + (q[2] - p[2]) * u];
    }
  }
  return null;
}
