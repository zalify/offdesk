/**
 * `measure <video> <folder> [--from s] [--to s] [--density n]`: reads a screen recording frame by frame (by ffmpeg) and
 * writes what a film that rebuilds it needs: report.txt, recording.json and pictures (contact sheets, each screen,
 * the parts that changed, scrolls stitched whole, the type and the pointer).
 * `measure-compare <folder> <still.png> <second> [--box x,y,w,h]`: how a still of that film sits against the recording.
 */

import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import {
  type Box,
  type Color,
  type Rgb,
  type ScreenLook,
  type ScreenState,
  type ScrollPicture,
  type TextLine,
  type Timeline,
  captioned,
  clampBox,
  compareLooks,
  createTimeline,
  crop,
  describeScreen,
  findLines,
  grayOf,
  guessDensity,
  hexOf,
  outline,
  resize,
  rgbImage,
  sheets,
  findShape,
  overlaps,
  paste,
  pointerAt,
  stitchScroll,
  writeReport,
} from '@openartifactsai/motion-core/measure';

export const MEASURE_USAGE = 'measure <video> <folder> [--from s] [--to s] [--density n]';
/** Whether `s` starts with a scheme of two letters or more (`https:`, `file:`), as a link does and a path never. */
function isLink(s: string): boolean {
  const colon = s.indexOf(':');
  if (colon < 2) return false;
  const scheme = s.slice(0, colon);
  return /^[a-z]/i.test(scheme) && [...scheme].every((ch) => /[\w+.-]/.test(ch));
}

export const COMPARE_USAGE = 'measure-compare <folder> <still.png> <second> [--box x,y,w,h]';

export class MeasureError extends Error {}

/** The most recording one run reads; a longer one is measured in runs, each with its own folder. */
const MOST_SECONDS = 120;
/** Seconds between the frames read. */
const STEP = 0.1;
/** The long side frames are read at, at most. */
const WORK_LONG = 960;
const SHEET_W = 1920;

const program = (name: 'ffmpeg' | 'ffprobe' | 'tesseract'): string =>
  (name === 'ffmpeg' ? process.env.FFMPEG_PATH : name === 'ffprobe' ? process.env.FFPROBE_PATH : process.env.TESSERACT_PATH) || name;

function missing(cmd: string): string {
  return `${basename(cmd)} is not on this computer (or set FFMPEG_PATH and FFPROBE_PATH): measure needs ffmpeg to read the recording. Install it, or measure the recording by eye as rebuild.md says.`;
}

/** Runs a program to its end and gives its output; `input` goes to its standard input. */
function run(cmd: string, args: readonly string[], input?: Uint8Array): Promise<Buffer> {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.stderr.on('data', (b: Buffer) => err.push(b));
    child.on('error', (e: NodeJS.ErrnoException) => fail(e.code === 'ENOENT' ? new MeasureError(missing(cmd)) : e));
    child.on('close', (code) => {
      if (code === 0) done(Buffer.concat(out));
      else fail(new MeasureError(`${basename(cmd)} stopped: ${Buffer.concat(err).toString().trim().split('\n').slice(-2).join(' ') || `exit ${code}`}`));
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(input);
  });
}

interface Probe {
  w: number;
  h: number;
  fps: number;
  duration: number;
  sound: boolean;
}

const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v)) : {});
const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN);

function rate(v: unknown): number {
  if (typeof v !== 'string') return NaN;
  const [a, b] = v.split('/').map(Number);
  return a !== undefined && b ? a / b : Number(v);
}

async function probe(file: string, picture = false): Promise<Probe> {
  const out = await run(program('ffprobe'), ['-v', 'error', '-protocol_whitelist', 'file', '-show_entries', 'stream=codec_type,width,height,avg_frame_rate,r_frame_rate,duration:format=duration', '-of', 'json', file]);
  let data: unknown;
  try {
    data = JSON.parse(out.toString());
  } catch {
    throw new MeasureError(`${file} could not be read as a video.`);
  }
  const listed = record(data).streams;
  const streams = Array.isArray(listed) ? listed.map(record) : [];
  const video = streams.find((s) => s.codec_type === 'video');
  if (!video) throw new MeasureError(`${file} holds no video.`);
  const w = num(video.width);
  const h = num(video.height);
  const fps = rate(video.avg_frame_rate) || rate(video.r_frame_rate) || 30;
  const duration = num(record(record(data).format).duration) || num(video.duration);
  if (!(w > 0 && h > 0 && (picture || duration > 0))) throw new MeasureError(`${file}: its size or length could not be read.`);
  return { w, h, fps, duration, sound: streams.some((s) => s.codec_type === 'audio') };
}

/** Frames from `from` for `length` seconds, STEP apart, at w by h, handed over one by one; gives how many came. */
async function frames(file: string, from: number, length: number, w: number, h: number, each: (t: number, img: Rgb) => void): Promise<number> {
  const size = w * h * 3;
  const args = ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-ss', from.toFixed(3), '-t', length.toFixed(3), '-i', file, '-an', '-vf', `fps=${1 / STEP},scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'];
  const child = spawn(program('ffmpeg'), args, { stdio: ['ignore', 'pipe', 'pipe'] });
  const err: Buffer[] = [];
  child.stderr.on('data', (b: Buffer) => err.push(b));
  const ended = new Promise<number | null>((done, fail) => {
    child.on('error', (e: NodeJS.ErrnoException) => fail(e.code === 'ENOENT' ? new MeasureError(missing(program('ffmpeg'))) : e));
    child.on('close', done);
  });
  let frame = Buffer.alloc(size);
  let filled = 0;
  let n = 0;
  for await (const chunk of child.stdout) {
    const bytes: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    let at = 0;
    while (at < bytes.length) {
      const take = Math.min(size - filled, bytes.length - at);
      bytes.copy(frame, filled, at, at + take);
      filled += take;
      at += take;
      if (filled === size) {
        each(from + n * STEP, { w, h, px: new Uint8Array(frame.buffer, frame.byteOffset, size) });
        frame = Buffer.alloc(size);
        filled = 0;
        n++;
      }
    }
  }
  const code = await ended;
  if (code !== 0 && n === 0) throw new MeasureError(`ffmpeg stopped: ${Buffer.concat(err).toString().trim().split('\n').slice(-2).join(' ')}`);
  return n;
}

/** One frame at `t` seconds, at w by h (the nearest earlier one when `t` is past the last). */
async function grab(file: string, t: number, w: number, h: number): Promise<Rgb> {
  for (const at of [t, t - 0.1, t - 0.5]) {
    const out = await run(program('ffmpeg'), ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-ss', Math.max(0, at).toFixed(3), '-i', file, '-frames:v', '1', '-an', '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
    if (out.length >= w * h * 3) return { w, h, px: new Uint8Array(out.buffer, out.byteOffset, w * h * 3) };
  }
  throw new MeasureError(`No frame at ${t} s.`);
}

/** A picture file's pixels at w by h. */
async function readPicture(file: string, w: number, h: number): Promise<Rgb> {
  const out = await run(program('ffmpeg'), ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-i', file, '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  if (out.length < w * h * 3) throw new MeasureError(`${file} could not be read as a picture.`);
  return { w, h, px: new Uint8Array(out.buffer, out.byteOffset, w * h * 3) };
}

async function writeJpeg(path: string, img: Rgb): Promise<void> {
  await run(program('ffmpeg'), ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${img.w}x${img.h}`, '-i', 'pipe:0', '-q:v', '3', path], img.px);
}

/** The words of each line, by tesseract when it is on this computer; null when it is not. */
async function readWords(picture: string, lines: readonly TextLine[]): Promise<TextLine[] | null> {
  let tsv: string;
  try {
    tsv = (await run(program('tesseract'), [picture, 'stdout', '-l', 'eng', 'tsv'])).toString();
  } catch {
    return null;
  }
  const words = tsv
    .split('\n')
    .slice(1)
    .map((row) => row.split('\t'))
    .filter((c) => c[0] === '5' && (c[11] ?? '').trim() !== '' && Number(c[10]) > 30)
    .map((c) => ({ x: Number(c[6]), y: Number(c[7]), w: Number(c[8]), h: Number(c[9]), text: (c[11] ?? '').trim() }));
  return lines.map((line) => {
    const [lx, ly, lw, lh] = line.box;
    const inside = words.filter((wd) => wd.x + wd.w / 2 >= lx - 2 && wd.x + wd.w / 2 <= lx + lw + 2 && wd.y + wd.h / 2 >= ly - 2 && wd.y + wd.h / 2 <= ly + lh + 2).sort((a, b) => a.x - b.x);
    return inside.length > 0 ? { ...line, words: inside.map((wd) => wd.text).join(' ').slice(0, 300) } : line;
  });
}

const secs = (t: number): string => String(Math.round(t * 10) / 10);

/** A screen's measures as recording.json keeps them, colors as hex. */
function lookJson(look: ScreenLook): unknown {
  return {
    ground: hexOf(look.ground),
    boxes: look.boxes.map((b) => ({ box: b.box, fill: b.fill ? hexOf(b.fill) : null, border: b.border ? hexOf(b.border) : null, radius: b.radius })),
    lines: look.lines.map((l) => ({ box: l.box, size: l.size, bold: l.bold, color: hexOf(l.color), words: l.words })),
  };
}

const fromHex = (v: unknown): Color => {
  const m = typeof v === 'string' ? /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(v) : null;
  return m ? [parseInt(m[1] ?? '0', 16), parseInt(m[2] ?? '0', 16), parseInt(m[3] ?? '0', 16)] : [0, 0, 0];
};
const boxOf = (v: unknown): Box => (Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === 'number') ? [num(v[0]), num(v[1]), num(v[2]), num(v[3])] : [0, 0, 0, 0]);
function lookFromJson(v: unknown): ScreenLook {
  const o = record(v);
  const list = (k: string): Record<string, unknown>[] => {
    const v = o[k];
    return Array.isArray(v) ? v.map(record) : [];
  };
  return {
    ground: fromHex(o.ground),
    boxes: list('boxes').map((b) => ({ box: boxOf(b.box), fill: b.fill ? fromHex(b.fill) : null, border: b.border ? fromHex(b.border) : null, radius: num(b.radius) || 0 })),
    lines: list('lines').map((l) => ({ box: boxOf(l.box), size: num(l.size) || 0, bold: l.bold === true, color: fromHex(l.color), words: typeof l.words === 'string' ? l.words : null })),
  };
}

interface MeasureRequest {
  video: string;
  out: string;
  from: number | null;
  to: number | null;
  density: number | null;
}

function seconds(flags: ReadonlyMap<string, string | true>, name: string): number | null {
  const v = flags.get(name);
  if (v === undefined) return null;
  const n = v === true ? NaN : Number(v);
  if (!Number.isFinite(n) || n < 0) throw new MeasureError(`--${name} takes seconds of the recording: --${name} 12.5`);
  return n;
}

export function measureRequest(positional: readonly string[], flags: ReadonlyMap<string, string | true>): MeasureRequest {
  const [video, out, extra] = positional;
  if (video === undefined || out === undefined) throw new MeasureError(`Pass the recording and a folder for what it finds: ${MEASURE_USAGE}`);
  if (extra !== undefined) throw new MeasureError(`Unexpected argument: ${extra}`);
  if (isLink(video)) throw new MeasureError('measure reads a file on this computer: save the recording first, then pass its path.');
  const file = resolve(video);
  if (!existsSync(file) || !statSync(file).isFile()) throw new MeasureError(`${file} is not a file.`);
  const d = flags.get('density');
  const density = d === undefined ? null : d === true ? NaN : Number(d);
  if (density !== null && !(density >= 1 && density <= 4)) throw new MeasureError('--density takes the recording pixels to one pixel of the page, from 1 to 4: --density 2');
  return { video: file, out: resolve(out), from: seconds(flags, 'from'), to: seconds(flags, 'to'), density };
}

async function measure(req: MeasureRequest): Promise<string> {
  const p = await probe(req.video);
  const from = Math.min(req.from ?? 0, Math.max(0, p.duration - STEP));
  let to = Math.min(req.to ?? p.duration, p.duration);
  if (to <= from) throw new MeasureError(`--to has to be after --from, inside the recording's ${secs(p.duration)} s.`);
  const cut = to - from > MOST_SECONDS;
  if (cut) to = from + MOST_SECONDS;
  await mkdir(req.out, { recursive: true });

  // The size to build at: the recording's, or half of it for a high-density screen.
  const full = await grab(req.video, from, p.w, p.h);
  const density = req.density ?? guessDensity(p.w, p.h, findLines(full).map((l) => l.size));
  const bw = Math.round(p.w / density);
  const bh = Math.round(p.h / density);
  const fit = Math.min(1, WORK_LONG / Math.max(bw, bh));
  const ww = Math.max(2, Math.round((bw * fit) / 2) * 2);
  const wh = Math.max(2, Math.round((bh * fit) / 2) * 2);
  const k = ww / bw;

  const timeline = createTimeline({ w: ww, h: wh, step: STEP, pointerMax: Math.round(56 * k) + 8 });
  const sheetEvery = Math.max(0.5, Math.round(((to - from) / 96) * 2) / 2);
  const cellW = Math.min(ww, 360);
  const cells: Rgb[] = [];
  let nextCell = from;
  await frames(req.video, from, to - from, ww, wh, (t, img) => {
    timeline.feed(t, grayOf(img));
    if (t + 1e-6 >= nextCell) {
      cells.push(captioned(resize(img, cellW, Math.round((img.h * cellW) / img.w)), `${secs(t)} s`));
      nextCell += sheetEvery;
    }
  });
  const tl: Timeline = timeline.finish();
  const written: string[] = [];
  const save = async (name: string, img: Rgb): Promise<void> => {
    await writeJpeg(join(req.out, name), img);
    written.push(name);
  };

  for (const [i, page] of sheets(cells, SHEET_W, 2400).entries()) await save(`sheet-${i + 1}.jpg`, page);

  // Each state at the size to build at: its picture, then what it holds.
  const looks = new Map<number, ScreenLook>();
  const screens = new Map<number, Rgb>();
  let read = false;
  // Where the pointer was at `t`, as its picture's box in work pixels: by its path, else looked for in that frame.
  const shape = tl.pointer.shapes[0];
  const pointerBoxAt = async (t: number): Promise<Box | null> => {
    if (!shape) return null;
    const tip = pointerAt(tl.pointer.path, t);
    const near: Box = tip ? [tip[0] - shape.tip[0] - 96, tip[1] - shape.tip[1] - 96, 192, 192] : [0, 0, ww, wh];
    const found = findShape(grayOf(await grab(req.video, t, ww, wh)), shape.shape, [near], 26);
    return found ? [found.x, found.y, shape.w, shape.h] : null;
  };
  // A screen's picture is taken at a moment the pointer is still (or gone), the nearest to when it settled.
  const still = (t: number): boolean => {
    const a = pointerAt(tl.pointer.path, t - STEP);
    const b = pointerAt(tl.pointer.path, t + STEP);
    return !a || !b || Math.hypot(a[0] - b[0], a[1] - b[1]) < 1;
  };
  const shotOf = (s: ScreenState): number => {
    const times: number[] = [];
    for (let t = Math.max(s.since + STEP * 3, s.shot - 2); t <= s.until - STEP; t += STEP) times.push(t);
    times.sort((a, b) => Math.abs(a - s.shot) - Math.abs(b - s.shot));
    return times.find(still) ?? s.shot;
  };
  for (const s of tl.states) {
    const shot = shotOf(s);
    const whole = await grab(req.video, shot, p.w, p.h);
    // The page without the pointer: its spot taken from another moment of the same screen, when it was elsewhere.
    const ptr = await pointerBoxAt(shot);
    let covered: Box | null = null;
    if (ptr) {
      const toWhole = whole.w / ww;
      covered = clampBox([(ptr[0] - 3) * toWhole, (ptr[1] - 3) * toWhole, (ptr[2] + 6) * toWhole, (ptr[3] + 6) * toWhole], whole.w, whole.h);
      const reach = Math.max(ptr[2], ptr[3]) * 2;
      const tipX = ptr[0] + (shape?.tip[0] ?? 0);
      const tipY = ptr[1] + (shape?.tip[1] ?? 0);
      const times: number[] = [];
      for (let t = s.since + STEP * 3; t <= s.until - STEP; t += STEP) times.push(t);
      times.sort((a, b) => Math.abs(a - shot) - Math.abs(b - shot));
      for (const t of times) {
        const other = pointerAt(tl.pointer.path, t);
        if (!other || Math.hypot(other[0] - tipX, other[1] - tipY) < reach) continue;
        const spare = await grab(req.video, t, p.w, p.h);
        paste(whole, crop(spare, covered), covered[0], covered[1]);
        covered = null;
        break;
      }
    }
    const img = whole.w === bw ? whole : resize(whole, bw, bh);
    screens.set(s.n, img);
    const name = `screen-${String(s.n).padStart(2, '0')}.jpg`;
    await save(name, img);
    let look = describeScreen(img, whole.w === bw ? undefined : whole);
    // Where the pointer is still drawn, what it touches is not measured.
    if (covered) {
      const cover: Box = [covered[0] / density, covered[1] / density, covered[2] / density, covered[3] / density];
      look = { ...look, lines: look.lines.filter((l) => !overlaps(l.box, cover, 0)), boxes: look.boxes.filter((x) => !overlaps(x.box, cover, 0) || x.box[2] > cover[2] * 2) };
    }
    const words = await readWords(join(req.out, name), look.lines);
    if (words) {
      read = true;
      look = { ...look, lines: words };
    }
    looks.set(s.n, look);
  }

  const toBuild = (b: Box): Box => [b[0] / k, b[1] / k, b[2] / k, b[3] / k];
  const parts: Rgb[] = [];
  for (const s of tl.states) {
    const img = screens.get(s.n);
    if (!img || s.big || !s.like) continue;
    const [x, y, w, h] = toBuild(s.like.but);
    const piece = crop(img, clampBox([x - 8, y - 8, w + 16, h + 16], img.w, img.h));
    parts.push(captioned(piece, `part ${s.n} at ${secs(s.since)} s`));
  }
  for (const [i, page] of sheets(parts, SHEET_W, 2400).entries()) await save(`parts-${i + 1}.jpg`, page);

  const scrolls: ScrollPicture[] = [];
  for (const [i, sc] of tl.scrolls.slice(0, 8).entries()) {
    const box = clampBox(toBuild(sc.box), bw, bh);
    const crops: Rgb[] = [];
    await frames(req.video, Math.max(from, sc.t0 - STEP), sc.t1 - sc.t0 + 3 * STEP, bw, bh, (_, img) => crops.push(crop(img, box)));
    const done = stitchScroll(crops);
    if (!done || done.img.h <= box[3] + 4) continue;
    const name = `scroll-${scrolls.length + 1}.jpg`;
    await save(name, done.img);
    scrolls.push({ file: name, run: i, height: done.img.h, startRow: done.startRow });
  }

  // The type: one of each kind of line (size, weight, color), large; the pointer at six times at the foot.
  const typeCells: Rgb[] = [];
  const seen = new Set<string>();
  for (const s of tl.states) {
    const img = screens.get(s.n);
    const look = looks.get(s.n);
    if (!img || !look) continue;
    for (const l of [...look.lines].sort((a, b) => b.size - a.size)) {
      const key = `${l.size}|${l.bold}|${hexOf(l.color)}`;
      if (seen.has(key) || typeCells.length >= 28) continue;
      seen.add(key);
      const [x, y, w, h] = l.box;
      const piece = crop(img, [x - 4, y - 4, Math.min(w, 700) + 8, h + 8]);
      const grow = l.size < 24 ? 2 : 1;
      typeCells.push(captioned(resize(piece, piece.w * grow, piece.h * grow), `${l.size} px${l.bold ? ' bold' : ''} ${hexOf(l.color)}`));
    }
  }
  for (const shape of tl.pointer.shapes) {
    const img = await grab(req.video, shape.t, bw, bh);
    const [ax, ay] = shape.shape.at;
    const piece = crop(img, [ax / k - 3, ay / k - 3, shape.w / k + 6, shape.h / k + 6]);
    typeCells.push(captioned(resize(piece, piece.w * 6, piece.h * 6), `${shape.kind} ${Math.round(shape.w / k)}x${Math.round(shape.h / k)}`));
  }
  const typePage = sheets(typeCells, SHEET_W, 6000)[0];
  if (typePage) await save('type.jpg', typePage);

  const facts = { name: basename(req.video), w: p.w, h: p.h, fps: p.fps, duration: p.duration, from, to, step: STEP, density, work: k, sound: p.sound, read };
  let report = writeReport(facts, tl, looks, scrolls);
  if (cut) report = `ONLY ${MOST_SECONDS} s were measured: run again with --from ${secs(to)} into another folder for the rest.\n` + report;
  await writeFile(join(req.out, 'report.txt'), report);
  const json = {
    recording: facts,
    build: { w: bw, h: bh },
    states: tl.states.map((s: ScreenState) => {
      const look = looks.get(s.n);
      return { ...s, look: look ? lookJson(look) : null };
    }),
    events: tl.events.map((e) => ({ ...e, box: toBuild(e.box).map((v) => Math.round(v)) })),
    pointer: {
      shapes: tl.pointer.shapes.map((s) => ({ kind: s.kind, w: Math.round(s.w / k), h: Math.round(s.h / k), tip: [Math.round(s.tip[0] / k), Math.round(s.tip[1] / k)] })),
      path: tl.pointer.path.map(([t, x, y]) => [Math.round(t * 100) / 100, Math.round(x / k), Math.round(y / k)]),
      hidden: tl.pointer.hidden,
      blips: tl.pointer.blips,
    },
    scrolls: scrolls.map((s) => ({ ...s, box: toBuild(tl.scrolls[s.run]?.box ?? [0, 0, 0, 0]).map((v) => Math.round(v)) })),
  };
  await writeFile(join(req.out, 'recording.json'), JSON.stringify(json, null, 1) + '\n');
  const pics = written.filter((f) => f.endsWith('.jpg'));
  const count = (prefix: string): string[] => pics.filter((f) => f.startsWith(prefix));
  const named = [`report.txt (${report.length} characters)`, 'recording.json'];
  for (const prefix of ['sheet-', 'parts-', 'scroll-', 'screen-']) {
    const list = count(prefix);
    if (list.length === 1) named.push(list[0] ?? '');
    else if (list.length > 1) named.push(`${list.length} ${prefix}${prefix === 'screen-' ? 'NN' : 'N'}.jpg`);
  }
  if (pics.includes('type.jpg')) named.push('type.jpg');
  return `Wrote in ${req.out}: ${named.join(', ')}`;
}

export async function cmdMeasure(positional: readonly string[], flags: ReadonlyMap<string, string | true>): Promise<number> {
  try {
    console.log(await measure(measureRequest(positional, flags)));
    return 0;
  } catch (error) {
    if (!(error instanceof MeasureError)) throw error;
    console.error(error.message);
    return 1;
  }
}

async function compare(positional: readonly string[], flags: ReadonlyMap<string, string | true>): Promise<string> {
  const [folder, still, second, extra] = positional;
  if (folder === undefined || still === undefined || second === undefined) throw new MeasureError(`Pass the measure folder, the still and the recording's second it shows: ${COMPARE_USAGE}`);
  if (extra !== undefined) throw new MeasureError(`Unexpected argument: ${extra}`);
  const t = Number(second);
  if (!Number.isFinite(t)) throw new MeasureError(`The second is a number of seconds of the recording: ${COMPARE_USAGE}`);
  const jsonPath = join(resolve(folder), 'recording.json');
  if (!existsSync(jsonPath)) throw new MeasureError(`${jsonPath} is missing: run measure first.`);
  const data = record(JSON.parse(await readFile(jsonPath, 'utf8')));
  const build = record(data.build);
  const bw = num(build.w);
  const bh = num(build.h);
  const listed = data.states;
  const states = Array.isArray(listed) ? listed.map(record) : [];
  // The state on screen at that second: the last that began by then, or one the screen came back to.
  let shown: Record<string, unknown> | undefined;
  let since = -Infinity;
  for (const s of states) {
    const again = s.again;
    const starts = [num(s.since), ...(Array.isArray(again) ? again.map(num) : [])];
    for (const st of starts) {
      if (st <= t + 1e-6 && st > since) {
        since = st;
        shown = s;
      }
    }
  }
  if (!shown || !shown.look) throw new MeasureError(`Nothing was measured at ${t} s.`);
  const sp = await probe(resolve(still), true);
  const out = await run(program('ffmpeg'), ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-i', resolve(still), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']).catch(() => {
    throw new MeasureError(`${still} could not be read as a picture.`);
  });
  const picture: Rgb = { w: sp.w, h: sp.h, px: new Uint8Array(out.buffer, out.byteOffset, sp.w * sp.h * 3) };
  // Where the rebuilt page sits in the still: --box, else scaled to fit and centred.
  const given = flags.get('box');
  let place: Box;
  if (typeof given === 'string') {
    const n = given.split(',').map(Number);
    if (n.length !== 4 || n.some((v) => !Number.isFinite(v))) throw new MeasureError('--box takes x,y,w,h in pixels of the still: --box 0,60,1920,1020');
    place = [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0, n[3] ?? 0];
  } else {
    const f = Math.min(sp.w / bw, sp.h / bh);
    place = [(sp.w - bw * f) / 2, (sp.h - bh * f) / 2, bw * f, bh * f];
  }
  const cut = crop(picture, place);
  const page = resize(cut, bw, bh);
  const n = num(shown.n);
  // Type sizes and weights are compared only from a still at twice the page's size or more, against the recording's
  // own measures; else both are measured the same way, at the page's size, for places alone.
  const sharp = cut.w >= bw * 1.8;
  const screenFile = join(resolve(folder), `screen-${String(n).padStart(2, '0')}.jpg`);
  const recorded = sharp || !existsSync(screenFile) ? lookFromJson(shown.look) : describeScreen(await readPicture(screenFile, bw, bh));
  const seenNow = sharp ? describeScreen(page, cut) : describeScreen(page);
  const lines = compareLooks(recorded, seenNow, sharp);
  if (!sharp) lines.push('Type sizes and weights were not compared: the still shows the page at under twice its size. Take it with stills --scale 2 (or larger) to compare them.');
  // A picture of it: the recording's lines and boxes outlined over the still at the build size.
  const marked = rgbImage(page.w, page.h);
  marked.px.set(page.px);
  for (const b of recorded.boxes) outline(marked, b.box, [40, 120, 255], 1);
  for (const l of recorded.lines) outline(marked, l.box, [255, 60, 140], 1);
  const pictureOut = join(resolve(folder), `compare-${String(t).replace(/[^0-9.]/g, '')}.jpg`);
  await writeJpeg(pictureOut, marked);
  return [`Against ${shown.big === true ? 'screen' : 'part'} ${n} (from ${secs(num(shown.since))} s), at ${bw} x ${bh}:`, ...lines, `${pictureOut}: the recording's lines (pink) and boxes (blue) over the still.`].join('\n');
}

export async function cmdMeasureCompare(positional: readonly string[], flags: ReadonlyMap<string, string | true>): Promise<number> {
  try {
    console.log(await compare(positional, flags));
    return 0;
  } catch (error) {
    if (!(error instanceof MeasureError)) throw error;
    console.error(error.message);
    return 1;
  }
}
