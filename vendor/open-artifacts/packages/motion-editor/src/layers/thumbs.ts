/**
 * Small pictures of the layers in the Layers list. Once the playhead has rested on a reading of the moment on show,
 * each row that draws something by itself (no words, no pack, on the picture, shown) gets a still of the stage with it
 * alone, framed round its ink. A pass takes a few dozen at most and stops when stills come slowly; rows keep their
 * picture while the film and the changes by hand stay the same, or, for one taken at rest, at any moment.
 */

import { create } from 'zustand';
import { RETOUCH_ID_PATTERN, playSeconds, type PlaySeconds } from '@openartifactsai/motion-core';
import type { LayerRow } from '@openartifactsai/motion-stage/protocol';
import { filmEngine } from '../engine/engine-context.ts';
import { rasterHost } from '../engine/snapshot-pixels.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useLayers } from './store.ts';
import { SAMPLE_SIZE, THUMB_GROUND, THUMB_SIZE, coversFilm, GROUND_LEAST_COVER, inkIn, inkPlace, squareAround, type FilmRect, type Ink } from './thumb-picture.ts';
import { visibleLayers } from './tree.ts';

/** The still a thumbnail is cut from, in pixels across. */
const STILL_WIDTH = 640;
/** How long the playhead rests before a pass. */
const REST_MS = 300;
const PER_PASS = 32;
/** A still slower than this counts against the pass; two such end it. */
const SLOW_MS = 1000;

/** What a thumbnail was drawn from: when either changes, the thumbnail is drawn again. */
interface DrawnFrom {
  film: unknown;
  record: unknown;
}

interface KeptThumb {
  url: string | null;
  of: DrawnFrom;
  t: PlaySeconds;
  /** Taken while the layer stood still between coming on and going: good at any moment. */
  rests: boolean;
}

export const useLayerThumbs = create<{ kept: ReadonlyMap<string, KeptThumb> }>()(() => ({ kept: new Map() }));

/** A thumbnail belongs to a row by its place, kind, name and when it is on. */
export const thumbKey = (row: LayerRow): string => [row.id, row.kind, row.name, row.spans.map((span) => span.join('-')).join(' ')].join();

/** The row's picture, once drawn. */
export const useThumbOf = (row: LayerRow): string | undefined => useLayerThumbs((s) => s.kept.get(thumbKey(row))?.url ?? undefined);

const drawnFrom = (): DrawnFrom => ({ film: useFilm.getState().film, record: useFilm.getState().records.retouched });
const sameSource = (a: DrawnFrom, b: DrawnFrom): boolean => a.film === b.film && a.record === b.record;

function canvasOf(side: number): CanvasRenderingContext2D | null {
  return Object.assign(document.createElement('canvas'), { width: side, height: side }).getContext('2d', { willReadFrequently: true });
}

/** The layer's thumbnail drawn from a still of it alone, as a data URL; null when it draws too little to see. */
async function thumbFrom(still: ImageBitmap, box: FilmRect, film: { width: number; height: number }, ground: boolean): Promise<string | null> {
  const sample = canvasOf(SAMPLE_SIZE);
  const out = canvasOf(THUMB_SIZE * 2);
  if (sample === null || out === null) return null;
  const k = still.width / film.width;
  const read = (part: FilmRect, leastCover?: number): Ink | null => {
    sample.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    sample.drawImage(still, part.x * k, part.y * k, part.w * k, part.h * k, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    return inkIn(sample.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data, SAMPLE_SIZE, leastCover);
  };
  // A thing as large as the film is framed round where it actually draws.
  const whole = !ground && coversFilm(box, film.width, film.height) ? read({ x: 0, y: 0, w: film.width, h: film.height }, GROUND_LEAST_COVER) : null;
  const [across, down] = [film.width / SAMPLE_SIZE, film.height / SAMPLE_SIZE];
  const focus = whole === null ? box : { x: whole.x * across, y: whole.y * down, w: whole.w * across, h: whole.h * down };
  const square = squareAround(focus, film.width, film.height);
  const ink = square && read(square);
  if (!square || !ink) return null;
  const side = out.canvas.width;
  if (ground) {
    out.drawImage(sample.canvas, 0, 0, side, side);
    return out.canvas.toDataURL();
  }
  if (ink.stark) {
    out.fillStyle = THUMB_GROUND;
    out.fillRect(0, 0, side, side);
  }
  const to = inkPlace(ink, side, Math.max(focus.w, focus.h) > square.w * 1.25);
  out.imageSmoothingQuality = 'high';
  out.drawImage(sample.canvas, ink.x, ink.y, ink.w, ink.h, to.x, to.y, to.w, to.h);
  return out.canvas.toDataURL();
}

/** A still of the stage at `t` with one layer alone on it; `unsure` is called when a clip had not come in time. */
async function soloStill(t: PlaySeconds, row: LayerRow, filmWidth: number, unsure: () => void): Promise<ImageBitmap | null> {
  const engine = filmEngine();
  const [, place, tag] = row.id.split(/[:/]/);
  if (engine === null || place === undefined || tag === undefined) return null;
  try {
    const answer = await engine.stage.pullFrame({
      t,
      scale: STILL_WIDTH / filmWidth,
      smallMedia: true,
      readFx: false,
      smooth: false,
      solo: { path: place.split('.').map(Number), tag, ...(row.kind === 'ground' ? { bare: true } : {}) },
    });
    if (answer.clipLate === true) unsure();
    return await (await rasterHost()).raster(answer.svg, answer.pw, answer.ph);
  } catch {
    return null;
  }
}

const wantsThumb = (row: LayerRow, film: { width: number; height: number }): boolean =>
  row.texts.length === 0 &&
  row.many === 0 &&
  row.box !== null &&
  row.hidden === false &&
  RETOUCH_ID_PATTERN.test(row.id) &&
  squareAround({ x: row.box[0], y: row.box[1], w: row.box[2], h: row.box[3] }, film.width, film.height) !== null;

/** Draws the thumbnails the rows on show still lack; `stale` says a newer pass has begun. */
async function pass(t: PlaySeconds, stale: () => boolean): Promise<void> {
  const { report, open } = useLayers.getState();
  const meta = useFilm.getState().meta;
  if (report === null || meta === null) return;
  const film = { width: meta.width, height: meta.height };
  const from = drawnFrom();
  const rows = visibleLayers(report.rows, open).map((placed) => placed.row);
  let left = PER_PASS;
  let slow = 0;
  for (const row of rows) {
    const had = useLayerThumbs.getState().kept.get(thumbKey(row));
    if (!wantsThumb(row, film) || (had !== undefined && sameSource(had.of, from) && (had.rests || had.t === t))) continue;
    if (left-- <= 0 || slow > 1) break;
    let sure = true;
    const began = performance.now();
    const still = await soloStill(t, row, film.width, () => void (sure = false));
    if (stale()) {
      still?.close();
      return;
    }
    if (still === null) break;
    if (performance.now() - began > SLOW_MS) slow++;
    const box = row.box;
    let url: string | null = null;
    try {
      if (box !== null) url = await thumbFrom(still, { x: box[0], y: box[1], w: box[2], h: box[3] }, film, row.kind === 'ground');
    } finally {
      still.close();
    }
    if (stale()) return;
    const kept = new Map(useLayerThumbs.getState().kept);
    kept.set(thumbKey(row), { url, of: from, t, rests: sure && t >= row.enter.to && t <= row.leave.from });
    useLayerThumbs.setState({ kept });
  }
  // Thumbnails of another film or other changes go, but a hidden row keeps its last one.
  const hiddenRows = new Set(rows.filter((row) => row.hidden !== false).map(thumbKey));
  const kept = useLayerThumbs.getState().kept;
  if ([...kept].some(([key, thumb]) => !sameSource(thumb.of, from) && !hiddenRows.has(key)))
    useLayerThumbs.setState({ kept: new Map([...kept].filter(([key, thumb]) => sameSource(thumb.of, from) || hiddenRows.has(key))) });
}

/** The moment the layers were read at, when that reading is of the moment on show and the film is paused. */
function restingAt(): PlaySeconds | null {
  const { report, state } = useLayers.getState();
  const { playing, time } = usePlayback.getState();
  return report !== null && state === 'read' && !playing && report.at === time ? playSeconds(report.at) : null;
}

/** Takes thumbnails after each rest of the playhead on a fresh reading. */
export function watchLayerThumbs(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let run = 0;
  const schedule = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    run++;
    const t = restingAt();
    if (t === null) return;
    const mine = run;
    timer = setTimeout(() => void pass(t, () => mine !== run).catch(() => undefined), REST_MS);
  };
  const stops = [
    useLayers.subscribe((state, before) => void ((state.report !== before.report || state.state !== before.state || state.open !== before.open) && schedule())),
    usePlayback.subscribe((state, before) => void ((state.playing !== before.playing || state.time !== before.time) && schedule())),
  ];
  return () => {
    run++;
    if (timer !== undefined) clearTimeout(timer);
    for (const stop of stops) stop();
  };
}
