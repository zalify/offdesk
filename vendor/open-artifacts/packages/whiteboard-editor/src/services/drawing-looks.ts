/**
 * The look service paints and caches draft, marker, watercolor and cut paper.
 *
 * Paintings run in the look worker (on the page when workers are missing),
 * one at a time, only when a view asks for a drawing in view. The paint
 * scale follows the zoom in powers of two, and moves only once the view
 * has been still for {@link LOOK_SETTLE_MS}, so zooming never repaints frame
 * by frame. Each painting is an object URL kept by source, look, scheme and
 * pixel size; a source keeps visible paintings and its two latest idle paintings per look. All of
 * them are freed when no drawing on the board uses that source in that
 * look and no view still shows them. Until a painting is ready, views can
 * show the SVG preview or the last painting.
 */

import { decodeSvgDataUrl, imageDrawingLook, unknownSvgParts, type BoardElement, type ColorScheme, type ElementId } from '@openartifactsai/whiteboard-core';
import { drawnImagePenFor, drawnPenScheme } from '../export/drawn-svg.ts';
import { paintsDrawingEdits } from '../export/drawing-edits.ts';
import { layerUnderKey, layerUnders } from '../lib/drawing-paint.ts';
import { drawingLookScale, drawingSourceId, isRasterLook, LOOK_SETTLE_MS, lookPaintKey, lookPaintSize, type RasterLook } from '../lib/drawing-looks.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useDrawingLooks } from '../state/drawing-looks.ts';
import { paintLookJob, type LookJob, type LookJobResult } from './drawing-look-paint.ts';

/** A drawing to paint in a look. */
export interface LookRequest {
  src: string;
  look: RasterLook;
  scheme: ColorScheme;
  /** The element's size, board units. */
  w: number;
  h: number;
  scale: number;
}

/** Most idle paintings kept per source and look. */
const PAINTINGS_PER_SOURCE = 2;
/** How long an export waits for all painted looks, ms. */
export const EXPORT_LOOKS_BUDGET_MS = 12_000;
/** How long an export waits for one painted look, ms. */
export const EXPORT_LOOK_BUDGET_MS = 1_500;

/** A kept painting. */
interface Painting {
  url: string;
  blob: Blob;
  /** Source id and look (`drawingSourceId|look`). */
  group: string;
}

const paintings = new Map<string, Painting>();
const consumers = new Map<string, number>();
let generation = 0;
const pending = new Map<string, Promise<string | undefined>>();
/** Keys that could not be painted (they stay plain). */
const unpaintable = new Set<string>();

let worker: Worker | null | undefined;
let nextJobId = 1;
const answers = new Map<number, { job: LookJob; resolve: (blob: Blob | null) => void }>();

/** The look worker, started on first use; `null` when this browser cannot run it. */
function lookWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    const started = new Worker(new URL('./drawing-look-worker.ts', import.meta.url), { type: 'module', name: 'whiteboard-looks' });
    started.addEventListener('message', (event: MessageEvent<LookJobResult>) => {
      const answer = answers.get(event.data.id);
      answers.delete(event.data.id);
      answer?.resolve(event.data.blob);
    });
    // A worker that fails hands its jobs to the page.
    started.addEventListener('error', () => {
      started.terminate();
      worker = null;
      for (const [id, { job, resolve }] of answers) {
        answers.delete(id);
        void paintLookJob(job).then(resolve);
      }
    });
    worker = started;
  } catch {
    worker = null;
  }
  return worker;
}

/** Paints one job in the worker (or here). */
function runJob(job: LookJob): Promise<Blob | null> {
  const running = lookWorker();
  if (running === null) return paintLookJob(job);
  return new Promise((resolve) => {
    answers.set(job.id, { job, resolve });
    running.postMessage(job);
  });
}

/** The cache key and pixel size of a request. */
export function lookRequestKey(request: LookRequest): { key: string; width: number; height: number } {
  const { width, height } = lookPaintSize(request.w, request.h, request.scale);
  return { key: lookPaintKey(request.src, request.look, request.scheme, width, height), width, height };
}

/** Publishes the kept paintings to the store. */
function publish(): void {
  useDrawingLooks.setState({ painted: new Map([...paintings].map(([key, painting]) => [key, painting.url])) });
}

/** Frees paintings: out of the store first, so no view draws a URL after it is revoked. */
function publishWithout(keys: Iterable<string>): void {
  const retired: string[] = [];
  for (const key of keys) {
    const painting = paintings.get(key);
    if (painting) retired.push(painting.url);
    paintings.delete(key);
  }
  publish();
  for (const url of retired) URL.revokeObjectURL(url);
}

/** A source's paintings not in view, oldest first. */
function idle(group: string): string[] {
  return [...paintings].filter(([key, painting]) => painting.group === group && !consumers.has(key)).map(([key]) => key);
}

/** A source's paintings to let go: its oldest ones not in view, past {@link PAINTINGS_PER_SOURCE}. */
function expired(group: string): string[] {
  return idle(group).slice(0, -PAINTINGS_PER_SOURCE);
}

/**
 * Marks a painting as in view, so it is not let go as one of its source's older paintings while it shows (a view keeps
 * drawing its previous painting until the new one is ready). Returns a function that releases it.
 */
export function retainDrawingLook(key: string): () => void {
  const owner = generation;
  consumers.set(key, (consumers.get(key) ?? 0) + 1);
  return () => {
    if (owner !== generation) return;
    const remaining = (consumers.get(key) ?? 1) - 1;
    if (remaining) consumers.set(key, remaining);
    else {
      consumers.delete(key);
      const painting = paintings.get(key);
      if (painting === undefined) return;
      const retired = groupsInUse(useBoard.getState().board.content.elements).has(painting.group) ? expired(painting.group) : idle(painting.group);
      if (retired.length) publishWithout(retired);
    }
  };
}

/**
 * Paints a drawing in a look (once per key; repeated asks share the work).
 * Resolves to its object URL, or `undefined` when it cannot be painted: not
 * a drawing, one that fails vetting (it stays grey), or no canvas to paint on.
 */
export function requestDrawingLook(request: LookRequest): Promise<string | undefined> {
  const { key, width, height } = lookRequestKey(request);
  const ready = paintings.get(key);
  if (ready !== undefined) return Promise.resolve(ready.url);
  if (unpaintable.has(key)) return Promise.resolve(undefined);
  const running = pending.get(key);
  if (running !== undefined) return running;
  const svg = decodeSvgDataUrl(request.src);
  if (svg === undefined || unknownSvgParts(svg).length > 0) {
    unpaintable.add(key);
    return Promise.resolve(undefined);
  }
  const job: LookJob = { id: nextJobId++, svg, look: request.look, scheme: request.scheme, width, height };
  const owner = generation;
  const painting = runJob(job).then((blob) => {
    if (blob === null) {
      if (owner === generation) unpaintable.add(key);
      return undefined;
    }
    const url = URL.createObjectURL(blob);
    if (owner !== generation) {
      URL.revokeObjectURL(url);
      return undefined;
    }
    const group = `${drawingSourceId(request.src)}|${request.look}`;
    paintings.set(key, { url, blob, group });
    publishWithout(expired(group));
    return url;
  }).finally(() => { if (owner === generation) pending.delete(key); });
  pending.set(key, painting);
  return painting;
}

/** A painting is being made (the board's reveal waits for it, within its budget). */
export function hasPendingDrawingLooks(): boolean {
  return pending.size > 0;
}

/** Source ids of image elements (elements are immutable, so this is per version). */
const sourceIds = new WeakMap<BoardElement, string>();

/** The `source|look` groups the board's drawings use now. */
function groupsInUse(elements: readonly BoardElement[]): Set<string> {
  const groups = new Set<string>();
  for (const element of elements) {
    if (element.type !== 'image') continue;
    const look = imageDrawingLook(element);
    if (look === undefined || !isRasterLook(look)) continue;
    let id = sourceIds.get(element);
    if (id === undefined) sourceIds.set(element, (id = drawingSourceId(element.src)));
    groups.add(`${id}|${look}`);
  }
  return groups;
}

/** Frees the paintings no drawing on the board uses any more (one still shown goes once its view lets it go). */
function freeUnused(elements: readonly BoardElement[]): void {
  const groups = groupsInUse(elements);
  const unused = [...paintings].filter(([key, painting]) => !groups.has(painting.group) && !consumers.has(key)).map(([key]) => key);
  if (unused.length === 0) return;
  publishWithout(unused);
}

/**
 * Starts following the zoom (the paint scale moves once the view has been
 * still for {@link LOOK_SETTLE_MS}) and the board (paintings of drawings that
 * left it are freed). Returns a stop function.
 */
export function startDrawingLooks(): () => void {
  const scaleNow = (): number => drawingLookScale(useCamera.getState().camera.zoom, typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
  useDrawingLooks.setState({ scale: scaleNow() });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const offCamera = useCamera.subscribe((state, previous) => {
    if (state.camera === previous.camera) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const scale = scaleNow();
      if (scale !== useDrawingLooks.getState().scale) useDrawingLooks.setState({ scale });
    }, LOOK_SETTLE_MS);
  });
  const offBoard = useBoard.subscribe((state, previous) => {
    if (state.board !== previous.board) freeUnused(state.board.content.elements);
  });
  return () => {
    clearTimeout(timer);
    offCamera();
    offBoard();
    generation++;
    pending.clear();
    consumers.clear();
    publishWithout(paintings.keys());
    unpaintable.clear();
  };
}

/** Resolves to `undefined` after `ms`, or to what `promise` gives first. */
function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** Painted looks for one picture, and how to let them go. */
export interface ExportLooks {
  /** Object URL of each painted drawing, by element id (and of what shows where a layer was rubbed out, by `layerUnderKey`). */
  looks: Map<ElementId, string>;
  release(): void;
}

/**
 * Paints the textured looks of a board's drawings for a picture at `scale`,
 * one by one: each may take {@link EXPORT_LOOK_BUDGET_MS} and all of them
 * {@link EXPORT_LOOKS_BUDGET_MS}. Returns an object URL of its own for each
 * painted drawing (the kept ones may be let go meanwhile); the rest draw
 * plain.
 */
export async function paintLooksForExport(elements: readonly BoardElement[], scheme: ColorScheme, scale: number): Promise<ExportLooks> {
  const looks = new Map<ElementId, string>();
  const deadline = Date.now() + EXPORT_LOOKS_BUDGET_MS;
  for (const element of elements) {
    if (element.type !== 'image') continue;
    const look = imageDrawingLook(element);
    if (look === undefined || !isRasterLook(look)) continue;
    const unders = paintsDrawingEdits(element) ? layerUnders(element).map((under) => ({ key: layerUnderKey(element.id, under.layer), src: under.src })) : [];
    for (const { key, src } of [{ key: element.id, src: element.src }, ...unders]) {
      const left = deadline - Date.now();
      if (left <= 0) break;
      const request: LookRequest = { src, look, scheme: drawnPenScheme(drawnImagePenFor(element, elements, scheme)), w: element.w, h: element.h, scale: drawingLookScale(scale, 1) };
      await within(requestDrawingLook(request), Math.min(EXPORT_LOOK_BUDGET_MS, left));
      const painting = paintings.get(lookRequestKey(request).key);
      if (painting !== undefined) looks.set(key, URL.createObjectURL(painting.blob));
    }
  }
  return {
    looks,
    release() {
      for (const url of looks.values()) URL.revokeObjectURL(url);
      looks.clear();
    },
  };
}
