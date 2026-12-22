/** The measuring report, as text an agent reads before rebuilding a recording, and the comparison of a still with it. Pure. */

import { overlaps } from './changes.ts';
import { type Box, hexOf } from './image.ts';
import type { ScreenLook, TextLine, UiBox } from './layout.ts';
import type { Timeline } from './timeline.ts';

export interface RecordingFacts {
  readonly name: string;
  /** The recording's own size and rate. */
  readonly w: number;
  readonly h: number;
  readonly fps: number;
  readonly duration: number;
  readonly from: number;
  readonly to: number;
  readonly step: number;
  /** Recording pixels to one pixel of the size to build at. */
  readonly density: number;
  /** Pixels the timeline was read at, to one pixel of the size to build at. */
  readonly work: number;
  readonly sound: boolean;
  /** Whether words were read (tesseract was there). */
  readonly read: boolean;
}

/** A scroll stitched into one tall picture of everything that passed through its box. */
export interface ScrollPicture {
  readonly file: string;
  readonly run: number;
  readonly height: number;
  /** The row of the picture the box showed when the scroll began. */
  readonly startRow: number;
}

const secs = (t: number): string => String(Math.round(t * 100) / 100);
const scaled = (b: Box, k: number): string => b.map((v) => Math.round(v / k)).join(',');

function boxLine(b: UiBox): string {
  const parts = [`box ${b.box.join(',')}`];
  if (b.fill) parts.push(`fill ${hexOf(b.fill)}`);
  if (b.border) parts.push(`border ${hexOf(b.border)}`);
  if (b.radius > 1) parts.push(`radius ${b.radius}`);
  return parts.join(' ');
}

function textLine(l: TextLine): string {
  return `line ${l.box.join(',')} ${l.size}px${l.bold ? ' bold' : ''} ${hexOf(l.color)}${l.words ? ` "${l.words}"` : ''}`;
}

/** The whole report: the recording, the pointer, the events in time, then each state with its boxes and lines. */
export function writeReport(f: RecordingFacts, tl: Timeline, looks: ReadonlyMap<number, ScreenLook>, scrolls: readonly ScrollPicture[]): string {
  const k = f.work;
  const out: string[] = [];
  const bw = Math.round(f.w / f.density);
  const bh = Math.round(f.h / f.density);
  out.push(`RECORDING ${f.name}: ${f.w} x ${f.h} px, ${Math.round(f.fps * 100) / 100} fps, ${secs(f.duration)} s; measured from ${secs(f.from)} to ${secs(f.to)} s, a frame every ${secs(f.step)} s. Times below are seconds of the recording.`);
  out.push(`SIZE build it at ${bw} x ${bh} px${f.density !== 1 ? ` (${Math.round(f.density * 100) / 100} recording pixels to 1)` : ''}; every place and size below is in those pixels.`);
  out.push('SOUND ' + (f.sound ? 'a track, which may be silent' : 'none'));
  out.push(f.read ? 'WORDS read by tesseract, English only: where a picture shows other words, the picture is right.' : 'WORDS not read: tesseract is not on this computer. Each line below gives its place, size and color; read its words in screen-NN.jpg.');
  const p = tl.pointer;
  if (p.shapes.length > 0) {
    out.push('POINTER ' + p.shapes.map((s) => `${s.kind} ${Math.round(s.w / k)}x${Math.round(s.h / k)}, tip at ${Math.round(s.tip[0] / k)},${Math.round(s.tip[1] / k)}`).join('; ') + ' (at the foot of type.jpg, 6x)');
    out.push('POINTER PATH [t,x,y] of the tip, straight lines between: ' + JSON.stringify(p.path.map(([t, x, y]) => [Math.round(t * 100) / 100, Math.round(x / k), Math.round(y / k)])));
    if (p.hidden.length > 0) out.push('POINTER HIDDEN ' + p.hidden.map(([a, b]) => `${secs(a)}-${secs(b)}`).join(' ') + ' (or lost on a busy ground: look at a frame there)');
    if (p.blips.length > 0) out.push('POINTER CHANGED for a moment (may be a click) at ' + p.blips.map(secs).join(' '));
  } else out.push('POINTER none found: draw none.');
  out.push('');
  out.push(`EVENTS over ${Math.round(tl.least / (k * k))} px in area (start-end kind box, then when half of it had changed; a change that starts with the pointer at rest most often follows a click)`);
  for (const e of tl.events) {
    const when = e.t1 > e.t0 + 1e-6 ? `${secs(e.t0)}-${secs(e.t1)}` : secs(e.t0);
    const kind = e.kind === 'ring' ? 'CLICK RING' : e.kind === 'scroll' ? `scroll, content ${Math.abs(Math.round(e.dy / k))} px ${e.dy < 0 ? 'up' : 'down'}` : e.kind;
    const half = e.kind === 'cut' ? '' : `, half ${secs(e.half)}`;
    const ptr = e.pointer ? (e.pointer.still ? `, pointer at rest at ${Math.round(e.pointer.at[0] / k)},${Math.round(e.pointer.at[1] / k)}` : overlaps(e.box, [e.pointer.at[0] - 20, e.pointer.at[1] - 20, 40, 40], 0) ? `, pointer at ${Math.round(e.pointer.at[0] / k)},${Math.round(e.pointer.at[1] / k)}` : '') : '';
    out.push(`${when} ${kind} ${scaled(e.box, k)}${half}${ptr}`);
  }
  if (tl.tooManyFrom !== null) out.push(`TOO MANY STATES: those from ${secs(tl.tooManyFrom)} s are left out. Run again from there.`);
  for (const s of tl.states) {
    const file = `screen-${String(s.n).padStart(2, '0')}.jpg`;
    const like = s.like ? `, as ${tl.states.find((o) => o.n === s.like?.n)?.big ? 'screen' : 'part'} ${s.like.n} but for ${scaled(s.like.but, k)}` : '';
    out.push('');
    out.push(`${s.big ? 'SCREEN' : 'PART'} ${s.n}, ${secs(s.since)} to ${secs(s.until)} s (${file})${like}`);
    if (s.again.length > 0) out.push(`  back to it at ${s.again.map(secs).join(', ')} s`);
    const look = looks.get(s.n);
    if (!look) continue;
    // A part lists only what is inside the box it differs by.
    const but: Box | null = s.like ? [s.like.but[0] / k, s.like.but[1] / k, s.like.but[2] / k, s.like.but[3] / k] : null;
    const within = (b: Box): boolean => !but || overlaps(b, but, 0);
    if (s.big) out.push(`  ground ${hexOf(look.ground)}`);
    for (const b of look.boxes) if (within(b.box)) out.push('  ' + boxLine(b));
    for (const l of look.lines) if (within(l.box)) out.push('  ' + textLine(l));
    for (const sc of scrolls) {
      const run = tl.scrolls[sc.run];
      if (!run || run.state !== s.n) continue;
      const moved = run.steps.reduce((m, st) => m + st.dy, 0);
      out.push(`  SCROLL ${secs(run.t0)} to ${secs(run.t1)} s in ${scaled(run.box, k)}: content ${Math.abs(Math.round(moved / k))} px ${moved < 0 ? 'up' : 'down'} in ${run.steps.length} steps; ${sc.file} holds all ${sc.height} px that passed, the box showing it from y ${sc.startRow} at the start`);
    }
  }
  return out.join('\n') + '\n';
}

/** How a still of the film differs from the recording at the same moment: each line and box that sits more than 2 px off. */
/** `type`: also compare type sizes and weights (only meaningful when both were measured at twice the page's size or more). */
export function compareLooks(recorded: ScreenLook, still: ScreenLook, type = true): string[] {
  const out: string[] = [];
  const near = <T extends { box: Box }>(a: T, list: readonly T[], fits: (b: T) => boolean): T | null => {
    let best: T | null = null;
    let bestGap = Infinity;
    for (const b of list) {
      if (!fits(b)) continue;
      const gap = Math.hypot(a.box[0] + a.box[2] / 2 - (b.box[0] + b.box[2] / 2), a.box[1] + a.box[3] / 2 - (b.box[1] + b.box[3] / 2));
      if (gap < bestGap) {
        bestGap = gap;
        best = b;
      }
    }
    return best && bestGap <= Math.max(48, a.box[3] * 3) ? best : null;
  };
  const offs = (a: Box, b: Box): string[] => {
    const say: string[] = [];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const dw = b[2] - a[2];
    const dh = b[3] - a[3];
    if (Math.abs(dx) > 2) say.push(`${Math.abs(dx)} px ${dx > 0 ? 'right' : 'left'}`);
    if (Math.abs(dy) > 2) say.push(`${Math.abs(dy)} px ${dy > 0 ? 'lower' : 'higher'}`);
    if (Math.abs(dw) > 2) say.push(`${Math.abs(dw)} px ${dw > 0 ? 'wider' : 'narrower'}`);
    if (Math.abs(dh) > 2) say.push(`${Math.abs(dh)} px ${dh > 0 ? 'taller' : 'shorter'}`);
    return say;
  };
  let lineOk = 0;
  for (const l of recorded.lines) {
    const m = near(l, still.lines, (b) => b.box[3] >= l.box[3] * 0.6 && b.box[3] <= l.box[3] * 1.6);
    if (!m) {
      out.push(`line ${l.box.join(',')} ${l.size}px${l.words ? ` "${l.words}"` : ''}: not found in the still`);
      continue;
    }
    const say = offs(l.box, m.box);
    if (type && Math.abs(m.size - l.size) > 1) say.push(`type ${m.size}px, not ${l.size}px`);
    if (type && m.bold !== l.bold) say.push(m.bold ? 'bold, not regular' : 'regular, not bold');
    if (say.length === 0) lineOk++;
    else out.push(`line ${l.box.join(',')}${l.words ? ` "${l.words}"` : ''}: in the still at ${m.box.join(',')}, ${say.join(', ')}`);
  }
  let boxOk = 0;
  let unmatched = 0;
  for (const b of recorded.boxes) {
    const m = near(b, still.boxes, (o) => Math.abs(o.box[2] - b.box[2]) <= Math.max(8, b.box[2] * 0.15) && Math.abs(o.box[3] - b.box[3]) <= Math.max(8, b.box[3] * 0.15) && Math.hypot(o.box[0] - b.box[0], o.box[1] - b.box[1]) <= Math.max(32, b.box[3]));
    if (!m) {
      unmatched++;
      continue;
    }
    const say = offs(b.box, m.box);
    if (Math.abs(m.radius - b.radius) > Math.max(3, Math.max(m.radius, b.radius) / 3)) say.push(`radius ${m.radius}, not ${b.radius}`);
    if (say.length === 0) boxOk++;
    else out.push(`box ${b.box.join(',')}: in the still at ${m.box.join(',')}, ${say.join(', ')}`);
  }
  if (unmatched > 0) out.push(`${unmatched} of the recording's boxes were not told apart in the still: compare them by eye in the picture.`);
  out.unshift(`${lineOk} of ${recorded.lines.length} lines and ${boxOk} of ${recorded.boxes.length} boxes sit within 2 px of the recording.`);
  return out;
}
