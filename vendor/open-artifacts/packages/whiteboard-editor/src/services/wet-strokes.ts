/**
 * The wet stroke service: paints the board's crayon, marker and brush
 * strokes in wet paint and keeps what it painted.
 *
 * Paintings run in a few wet stroke workers (on the page when workers are
 * missing), a few at a time, only for strokes in view; a newer request for
 * a stroke replaces its request still waiting. The paint scale is the drawing
 * looks' (`state/drawing-looks.ts`), so panning never repaints and zooming
 * repaints once the view is still. Each painting is an object URL kept by
 * key (`lib/wet-strokes.ts`); a stroke keeps the paintings in view and its
 * latest one, and all of them go when it leaves the board.
 */

import { isWetBrush, wetStrokeSeed, type ColorScheme, type WetBrush } from '@openartifactsai/whiteboard-core';
import { drawingLookScale } from '../lib/drawing-looks.ts';
import { penNib } from '../lib/pen-kit.ts';
import { wetStrokeKey, type WetStrokeFields } from '../lib/wet-strokes.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useTool } from '../state/tool.ts';
import { useWetStrokes, type WetShown } from '../state/wet-strokes.ts';
import { paintWetJob, wetEngineReady, type WetJob, type WetJobPainting, type WetJobResult } from './wet-stroke-paint.ts';

/** A stroke to paint wet. */
export interface WetRequest {
  stroke: WetStrokeFields & { brush: WetBrush };
  scheme: ColorScheme;
  scale: number;
  /** The paint's seed, when the stroke keeps its own (a stroke on a drawing). */
  seed?: number;
}

/** A kept painting and the stroke it belongs to. */
interface Painting {
  id: string;
  shown: WetShown;
}

const paintings = new Map<string, Painting>();
const latest = new Map<string, string>();
const failed = new Set<string>();
const consumers = new Map<string, number>();
/** Requests waiting, by stroke id, oldest first. */
const queued = new Map<string, { key: string; request: WetRequest }>();
/** Keys waiting or being painted. */
const asked = new Set<string>();
/** The key last asked for, by stroke id: a painting of an older ask that comes later does not become the latest. */
const wanted = new Map<string, string>();
/** Keys being painted. */
const running = new Set<string>();
/** Paintings asked of the workers at once, so they paint while the page takes in the last ones. */
const MOST_RUNNING = 6;
let published = true;
let generation = 0;

/** A wet stroke worker and the jobs it was given. */
interface Painter {
  worker: Worker;
  answers: Map<number, { job: WetJob; resolve: (painting: WetJobPainting | null) => void }>;
}

/** The wet stroke workers, started on first use (empty when this browser cannot run them). */
let painters: Painter[] | undefined;
let nextJobId = 1;

/** How many workers paint: a few, leaving a core to the page. */
function painterCount(): number {
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency > 0 ? navigator.hardwareConcurrency : 2;
  return Math.max(1, Math.min(3, cores - 1));
}

function startPainters(): Painter[] {
  if (painters !== undefined) return painters;
  const started: Painter[] = [];
  try {
    for (let index = painterCount(); index > 0; index--) {
      const painter: Painter = { worker: new Worker(new URL('./wet-stroke-worker.ts', import.meta.url), { type: 'module', name: 'whiteboard-wet-strokes' }), answers: new Map() };
      painter.worker.addEventListener('message', (event: MessageEvent<WetJobResult>) => {
        const answer = painter.answers.get(event.data.id);
        painter.answers.delete(event.data.id);
        answer?.resolve(event.data.painting);
      });
      // A worker that fails hands its jobs to the page.
      painter.worker.addEventListener('error', () => {
        painter.worker.terminate();
        painters = painters?.filter((each) => each !== painter);
        for (const [id, { job, resolve }] of painter.answers) {
          painter.answers.delete(id);
          void paintWetJob(job).then(resolve);
        }
      });
      started.push(painter);
    }
  } catch {
    for (const painter of started) painter.worker.terminate();
    started.length = 0;
  }
  painters = started;
  return painters;
}

/** Paints one job in the least busy worker (or here). */
function runJob(job: WetJob): Promise<WetJobPainting | null> {
  const painter = startPainters().reduce<Painter | undefined>((best, each) => (best === undefined || each.answers.size < best.answers.size ? each : best), undefined);
  if (painter === undefined) return paintWetJob(job);
  return new Promise((resolve) => {
    painter.answers.set(job.id, { job, resolve });
    painter.worker.postMessage(job);
  });
}

let engine: boolean | undefined;

/** True when wet paint can be laid on this page (checked once). */
export function wetPaintReady(): boolean {
  engine ??= wetEngineReady();
  return engine;
}

/** Publishes the kept paintings to the store. */
function publish(): void {
  published = true;
  useWetStrokes.setState({
    painted: new Map([...paintings].map(([key, painting]) => [key, painting.shown])),
    latest: new Map(latest),
    failed: new Set(failed),
  });
}

/** Frees paintings: out of the store first, so no view draws a URL after it is revoked. */
function publishWithout(keys: Iterable<string>): void {
  const retired: string[] = [];
  for (const key of keys) {
    const painting = paintings.get(key);
    if (painting === undefined) continue;
    retired.push(painting.shown.url);
    paintings.delete(key);
    if (latest.get(painting.id) === key) latest.delete(painting.id);
  }
  publish();
  for (const url of retired) URL.revokeObjectURL(url);
}

/** Publishes the kept paintings once this frame (several paintings may come in it). */
function publishSoon(): void {
  if (!published) return;
  published = false;
  const owner = generation;
  const now = (): void => {
    if (owner === generation && !published) publish();
  };
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(now);
  else setTimeout(now, 0);
}

/** A stroke's paintings to let go: those not in view, but its latest. */
function expired(id: string): string[] {
  return [...paintings].filter(([key, painting]) => painting.id === id && latest.get(id) !== key && !consumers.has(key)).map(([key]) => key);
}

/** Box of a stroke's points, `[minX, minY, maxX, maxY]`. */
function pointsBounds(points: readonly number[]): [number, number, number, number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let index = 0; index + 1 < points.length; index += 2) {
    box[0] = Math.min(box[0], points[index]!);
    box[1] = Math.min(box[1], points[index + 1]!);
    box[2] = Math.max(box[2], points[index]!);
    box[3] = Math.max(box[3], points[index + 1]!);
  }
  return box;
}

/** Resolves once a picture at `url` is decoded (or failed to), so it shows at once when drawn. */
async function decoded(url: string): Promise<void> {
  if (typeof Image === 'undefined') return;
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch {
    // Drawn as it loads.
  }
}

/** A drawing preview has a temporary id until it becomes a saved edit. Drawing ids can themselves contain "~". */
function onBoard(id: string): boolean {
  const { byId } = useBoard.getState();
  const element = byId.get(id);
  if (element?.type === 'stroke' && isWetBrush(element.brush)) return true;
  const split = id.lastIndexOf('~');
  if (split < 0) return false;
  const drawing = byId.get(id.slice(0, split));
  return drawing?.type === 'image' && drawing.brushed?.[id.slice(split + 1)] !== undefined;
}

function needed(id: string, key: string): boolean {
  return consumers.has(key) || (wanted.get(id) === key && onBoard(id));
}

/** Paints the oldest waiting requests, a few at once. */
function pump(): void {
  while (running.size < MOST_RUNNING) {
    const next = queued.entries().next();
    if (next.done === true) return;
    const [id, { key, request }] = next.value;
    queued.delete(id);
    if (!needed(id, key)) {
      asked.delete(key);
      continue;
    }
    paint(id, key, request);
  }
}

/** Paints one request and keeps its painting. */
function paint(id: string, key: string, request: WetRequest): void {
  running.add(key);
  const owner = generation;
  const { points, width, color, brush } = request.stroke;
  const job: WetJob = { id: nextJobId++, stroke: { points: [...points], width, color, brush, wet: request.stroke.wet, edit: request.stroke.edit }, seed: request.seed ?? wetStrokeSeed(id), scale: request.scale, scheme: request.scheme };
  void (async () => {
    try {
      const painting = await runJob(job);
      if (owner !== generation || !needed(id, key)) return;
      if (painting === null) {
        failed.add(key);
        publishSoon();
        return;
      }
      const url = URL.createObjectURL(painting.blob);
      await decoded(url);
      if (owner !== generation || !needed(id, key)) {
        URL.revokeObjectURL(url);
        return;
      }
      paintings.set(key, { id, shown: { url, left: painting.left, top: painting.top, w: painting.w, h: painting.h, bounds: pointsBounds(points) } });
      if (wanted.get(id) === key) latest.set(id, key);
      const retired = expired(id);
      if (retired.length > 0) publishWithout(retired);
      else publishSoon();
    } finally {
      if (owner === generation) {
        asked.delete(key);
        running.delete(key);
        pump();
      }
    }
  })();
}

/** Asks for a stroke's wet painting (once per key; a newer ask for the same stroke replaces one still waiting). */
export function requestWetStroke(request: WetRequest): void {
  const key = wetStrokeKey(request.stroke, request.scheme, request.scale, request.seed);
  const id = request.stroke.id;
  wanted.set(id, key);
  if (paintings.has(key)) {
    if (latest.get(id) !== key) {
      latest.set(id, key);
      publishSoon();
    }
    return;
  }
  if (failed.has(key) || asked.has(key)) return;
  const before = queued.get(id);
  if (before !== undefined) asked.delete(before.key);
  queued.delete(id);
  queued.set(id, { key, request });
  asked.add(key);
  pump();
}

/** Marks a painting as in view, so it is not let go while it shows. Returns a function that releases it. */
export function retainWetStroke(key: string): () => void {
  const owner = generation;
  consumers.set(key, (consumers.get(key) ?? 0) + 1);
  return () => {
    if (owner !== generation) return;
    const remaining = (consumers.get(key) ?? 1) - 1;
    if (remaining > 0) {
      consumers.set(key, remaining);
      return;
    }
    consumers.delete(key);
    scheduleCleanup();
  };
}

/** A wet painting is waiting or being made (the board's reveal waits for it, within its budget). */
export function hasPendingWetStrokes(): boolean {
  return running.size > 0 || queued.size > 0 || !published;
}

/** Marks a stroke just drawn as still showing its paint on the drawing layer (or no longer). */
export function setWetDrying(id: string, drying: boolean): void {
  const now = useWetStrokes.getState().drying;
  if (now.has(id) === drying) return;
  const next = new Set(now);
  if (drying) next.add(id);
  else next.delete(id);
  useWetStrokes.setState({ drying: next });
}

/** Let effects remount in the same turn before collecting previews that no longer have a view. */
let cleanupQueued = false;

function scheduleCleanup(): void {
  if (cleanupQueued) return;
  cleanupQueued = true;
  const owner = generation;
  queueMicrotask(() => {
    if (owner !== generation) return;
    cleanupQueued = false;
    freeUnused();
  });
}

function freeUnused(): void {
  for (const [id, key] of wanted) if (!consumers.has(key) && !onBoard(id)) wanted.delete(id);
  for (const [id, { key }] of queued) {
    if (needed(id, key)) continue;
    queued.delete(id);
    asked.delete(key);
  }
  const previous = failed.size;
  for (const key of failed) {
    const id = key.slice(0, key.indexOf('|'));
    if (!needed(id, key)) failed.delete(key);
  }
  const unused = [...paintings].filter(([key, { id }]) => !consumers.has(key) && (latest.get(id) !== key || !onBoard(id))).map(([key]) => key);
  if (unused.length > 0 || previous !== failed.size) publishWithout(unused);
}

const warmed = new Set<number>();

/** Readies wet paint for a scale: the workers and their textures, then the page's (when the page is idle). */
function warm(scale: number): void {
  if (warmed.has(scale) || !wetPaintReady()) return;
  warmed.add(scale);
  const job = (): WetJob => ({ id: nextJobId++, stroke: { points: [], width: 1, color: '#000000', brush: 'marker' }, seed: 0, scale, scheme: 'light', warm: true });
  for (const painter of startPainters()) {
    const warming = job();
    painter.answers.set(warming.id, { job: warming, resolve: () => undefined });
    painter.worker.postMessage(warming);
  }
  const onPage = (): void => void paintWetJob(job());
  if (typeof requestIdleCallback === 'function') requestIdleCallback(onPage, { timeout: 1000 });
  else setTimeout(onPage, 50);
}

/**
 * Starts following the board (paintings of strokes that left it are freed)
 * and the tools (taking up the crayon, the marker or the brush readies wet
 * paint for the zoom). Returns a stop function.
 */
export function startWetStrokes(): () => void {
  const warmForTool = (): void => {
    const { tool, handOverride, kit } = useTool.getState();
    const nib = penNib(kit);
    if (handOverride || tool !== 'pen' || nib.kind !== 'ink' || !isWetBrush(nib.brush)) return;
    warm(drawingLookScale(useCamera.getState().camera.zoom, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1));
  };
  warmForTool();
  const offTool = useTool.subscribe((state, previous) => {
    if (state.tool !== previous.tool || state.kit.pen !== previous.kit.pen || state.handOverride !== previous.handOverride) warmForTool();
  });
  const offBoard = useBoard.subscribe((state, previous) => {
    if (state.board !== previous.board) freeUnused();
  });
  return () => {
    offTool();
    offBoard();
    generation++;
    cleanupQueued = false;
    for (const painter of painters ?? []) {
      painter.worker.terminate();
      for (const { resolve } of painter.answers.values()) resolve(null);
      painter.answers.clear();
    }
    painters = undefined;
    warmed.clear();
    queued.clear();
    asked.clear();
    wanted.clear();
    running.clear();
    consumers.clear();
    publishWithout(paintings.keys());
    latest.clear();
    failed.clear();
    useWetStrokes.setState({ failed: new Set(), drying: new Set() });
  };
}
