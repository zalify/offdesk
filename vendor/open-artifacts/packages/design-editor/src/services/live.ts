/**
 * Each live artboard runs a document in an iframe. Large pages choose frames
 * by viewport, focus and recency, booting one at a time between gestures.
 * When the choice fills the budget, frames with ready pictures lend their
 * slots to the remaining visible artboards until they have pictures too.
 *
 * Small pages keep their zoom hysteresis: a frame can rest behind its
 * snapshot and resume without losing state. Both paths invalidate pictures
 * on edits to the source, imported components, size or overrides.
 *
 * ?open_artifacts_live=all runs every frame, without snapshots.
 */
import { create } from 'zustand';
import { intersects, type Rect } from '@openartifactsai/design-core';
import { fontEmbedStats } from '@openartifactsai/export-kit';
import { ArtboardBootScheduler } from '../lib/boot-scheduler.ts';
import {
  chooseMountedPreviews,
  distanceBetweenRects,
  nextPreviewExpiry,
  previewChoiceTimer,
  previewLimits,
  previewMountPriority,
  recordVisiblePreviewTimes,
} from '../lib/preview-mounting.ts';
import { shownBoards } from './prototype.ts';
import { liveViewportEnabled, nearbyLiveBoards, snapshotScale, LIVE_RESUME_ZOOM } from '../lib/scene.ts';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { hash, snapshotSourceKey } from '../lib/snapshot-sources.ts';
import { boardApi, frameOf } from './frames.ts';
import { pageImage } from './capture.ts';
import { previewImage } from './preview.ts';
import { previewPictures } from './preview-pictures.ts';
import { viewportSize, visibleRect } from './viewport.ts';
import { boardsReached, boardTakesPart } from '../lib/selection.ts';

/** The camera counts as still after this long without moving. */
const IDLE_MS = 150;
/** A booted artboard is captured once it has been quiet this long (images, first effects). */
const SETTLE_MS = 400;
/** Web fonts still loading hold an artboard's snapshot back, this long at most. */
const FONT_WAIT_MS = 8_000;
/** Artboards warmed at the same time. */
const WARM_CONCURRENCY = 3;
/** A warming artboard that has not booted by then is given up on (until its source changes). */
const WARM_TIMEOUT_MS = 10_000;
/** Longest side of a snapshot in image pixels, unless the artboard needs more to stay sharp (lib/scene.ts `snapshotScale`). */
const SNAPSHOT_MAX_SIDE = 1024;
/** No snapshot is larger than this on its longest side. */
const SNAPSHOT_LIMIT_SIDE = 2048;
/**
 * Most web font data one snapshot carries, characters of `data:` URL. The
 * browser reads the fonts again for every snapshot, about 30 ms of main
 * thread a megabyte. A TrueType font is inlined as a subset holding only the
 * ideographs and Hangul the artboard uses (export-kit font-subset.ts), so a
 * big CJK font costs a few megabytes; CFF (OpenType-CFF) fonts, variable
 * fonts with `gvar`, WOFF and WOFF2 files, TrueType collections and AAT
 * (`morx`) fonts are still inlined whole. Families that do not fit are left
 * out and their text shows in a fallback font.
 */
const SNAPSHOT_FONT_BYTES = 8 * 1024 * 1024;
/** Frames kept, hidden, after their artboards stopped being live. */
const MAX_RESTING = 16;

/** `?open_artifacts_live=all`: every artboard live, no snapshots. */
export const liveAll = (() => {
  try {
    return new URLSearchParams(location.search).get('open_artifacts_live') === 'all';
  } catch {
    return false;
  }
})();

export interface Snapshot {
  /** Object URL of the image, `null` when it could not be taken. */
  url: string | null;
  /** What it was taken from (see {@link snapshotKey}). */
  key: string;
}

interface LiveState {
  /** Artboards that have a frame. */
  live: ReadonlySet<string>;
  /** Those of `live` whose frame is only kept for later: they show their snapshot (once they have one). */
  resting: ReadonlySet<string>;
  snapshots: Readonly<Record<string, Snapshot>>;
}

export const useLive = create<LiveState>(() => ({ live: new Set(), resting: new Set(), snapshots: {} }));

/** Whether an artboard has a frame on the canvas. */
export const isLive = (path: string, live: ReadonlySet<string>): boolean => liveAll || live.has(path);

/** What a snapshot of the artboard must have been taken from to be current, or null (no source yet). */
function snapshotKey(path: string): string | null {
  const { boards, canvas } = useDocument.getState();
  const entry = canvas.boards[path];
  const sources = snapshotSourceKey(boards, path);
  if (sources === null || !entry) return null;
  const overrides = useView.getState().overrides[path];
  return `${sources}:${entry.w}x${entry.h}:${overrides ? hash(JSON.stringify(overrides)) : ''}`;
}

/** The artboard's snapshot when it is current (taken from what it shows now), else `null`. */
export function currentSnapshot(path: string): string | null {
  const snapshot = useLive.getState().snapshots[path];
  if (!snapshot?.url) return null;
  return snapshot.key === snapshotKey(path) ? snapshot.url : null;
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/** Reports when the camera starts and stops moving; returns the unsubscribe function. */
export type MotionSource = (listener: (moving: boolean) => void) => () => void;

/**
 * Runs while the canvas is mounted: keeps `live` current and takes
 * snapshots. Returns the stop function. Without a `motion` source, any
 * camera change in the view store counts as motion until it has been still
 * for a moment; the canvas engine reports motion itself (services/engine.ts).
 */
export function startLive(motion?: MotionSource, snapshotReady?: (path: string) => Promise<void> | undefined): () => void {
  if (liveAll) return () => {};
  let moving = false;
  let viewportLive = true;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let pumpTimer: ReturnType<typeof setTimeout> | undefined;
  let pointerDown = false;
  let capturing: string | undefined;
  let stopped = false;
  /** Wall time including image decoding and any yields to input (for benchmarks). */
  const stats = { fast: 0, captures: 0, captureMs: 0, worstCaptureMs: 0 };
  /** Artboards mounted only to be captured, with when they were mounted. */
  const warming = new Map<string, number>();
  /** Key an artboard could not be warmed or captured with: not tried again until it changes. */
  const failed = new Map<string, string>();
  /** When each live artboard last booted or changed. */
  const changedAt = new Map<string, number>();
  /** Since when each artboard's snapshot has waited for web fonts. */
  const fontWait = new Map<string, number>();
  /** When each artboard was last live for itself (on screen or worked with, not only warmed). */
  const shownAt = new Map<string, number>();

  const { cap, ceiling } = previewLimits();
  const waiting = new Map<string, () => void>();
  const lastOnScreen = new Map<string, number>();
  let expiryTimer: ReturnType<typeof setTimeout> | undefined;
  let previousViewport: Rect | undefined;
  let recent: string[] = [];
  let chosen = new Set<string>();
  let urgent = new Set<string>();
  let gestureSince: number | null = null;
  let largePage = false;
  let wheelSince: number | null = null;
  let wheelTimer: ReturnType<typeof setTimeout> | undefined;
  /** Next frame to photograph before lending its slot to an overflow preview. */
  let toCover: string | undefined;
  const maxWarming = Math.min(WARM_CONCURRENCY, Math.max(1, ceiling - cap));
  let warmLimit = WARM_CONCURRENCY;
  let viewportWidth = viewportSize.width;
  let viewportHeight = viewportSize.height;

  const remember = (path: string | null | undefined) => {
    if (path) recent = [path, ...recent.filter(item => item !== path)].slice(0, ceiling);
  };
  const busySince = (): number | null => {
    if (gestureSince === null) return wheelSince;
    return wheelSince === null ? gestureSince : Math.min(wheelSince, gestureSince);
  };
  const gesture = () => {
    if (moving || pointerDown) gestureSince ??= performance.now();
    else gestureSince = null;
  };
  const onWheel = () => {
    wheelSince ??= performance.now();
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { wheelSince = null; }, 280);
  };
  const choices = previewChoiceTimer(busySince, () => {
    recompute();
    schedule(0);
  });
  const scheduler = new ArtboardBootScheduler({
    busySince,
    rank: (path) => {
      if (urgent.has(path) || path === recent[0]) return -1;
      const entry = useDocument.getState().canvas.boards[path];
      return entry ? previewMountPriority(entry, visibleRect(useView.getState().camera)) : Infinity;
    },
  });

  const choosePreviews = (paths: string[]): void => {
    const view = useView.getState();
    const { canvas } = useDocument.getState();
    const now = performance.now();
    const viewport = visibleRect(view.camera);
    const artboards = paths.map(file => ({ ...canvas.boards[file]!, file }));
    const selected = boardsReached(view.selection);
    const latest = recent[0];
    urgent = new Set([view.playing, view.textEdit?.board, view.peek, view.hover?.board].filter((path): path is string => !!path));
    if (latest && canvas.boards[latest] && distanceBetweenRects(canvas.boards[latest], viewport) === 0) urgent.add(latest);
    recordVisiblePreviewTimes(lastOnScreen, artboards, viewport, previousViewport, now);
    previousViewport = viewport;
    chosen = chooseMountedPreviews({
      artboards, viewport, cap, ceiling, required: [...urgent], recent: [...recent, ...selected.toReversed()],
      current: chosen, lastOnScreen, now,
    });
    clearTimeout(expiryTimer);
    const expiry = nextPreviewExpiry(chosen, artboards, viewport, lastOnScreen, now);
    if (expiry !== null) expiryTimer = setTimeout(choices.chooseSoon, expiry - now + 50);
  };

  /** Borrow slots only after their pictures are ready. Booting stays serial, but frames can settle together. */
  const withWarmingSlots = (paths: string[]): Set<string> => {
    const { live } = useLive.getState();
    const { frames } = useView.getState();
    const desired = new Set(chosen);
    toCover = undefined;
    if (chosen.size + maxWarming > ceiling) {
      let needed = 0;
      for (const path of paths) {
        if (chosen.has(path) || !needsSnapshot(path)) continue;
        needed++;
        if (needed === maxWarming) break;
      }
      for (const path of [...chosen].reverse()) {
        if (desired.size + needed <= ceiling) break;
        if (urgent.has(path)) continue;
        if (path !== capturing && currentSnapshot(path)) desired.delete(path);
        else if (!toCover && needsSnapshot(path)) toCover = path;
      }
      if (desired.size + needed <= ceiling) toCover = undefined;
    }
    warmLimit = Math.min(maxWarming, ceiling - desired.size);
    for (const path of warming.keys()) {
      if (chosen.has(path) || !needsSnapshot(path) || desired.size === ceiling) warming.delete(path);
      else desired.add(path);
    }
    // Prefer an already mounted board that just lost its place to a click.
    if (!warming.size && desired.size < ceiling) {
      const displaced = [...live].find(path => !chosen.has(path) && paths.includes(path) && frames[path]?.booted && needsSnapshot(path));
      if (displaced) {
        warming.set(displaced, performance.now());
        desired.add(displaced);
      }
    }
    return desired;
  };

  /** A queued board only joins the live set when the scheduler grants its boot. */
  const syncFrames = (desired: ReadonlySet<string>): void => {
    const current = useLive.getState();
    const { boards } = useDocument.getState();
    for (const [path, cancel] of waiting) {
      if (desired.has(path)) continue;
      cancel();
      waiting.delete(path);
    }
    const removed = [...current.live].filter(path => !desired.has(path));
    if (removed.length || current.resting.size) {
      const live = new Set([...current.live].filter(path => desired.has(path)));
      useLive.setState({ live, resting: new Set() });
      for (const path of removed) scheduler.done(path);
    }
    for (const path of desired) {
      if (useLive.getState().live.has(path) || boards[path]?.source == null) continue;
      if (waiting.has(path)) {
        if (urgent.has(path) || path === recent[0]) scheduler.expedite(path);
        continue;
      }
      const cancel = scheduler.request(path, () => {
        waiting.delete(path);
        useLive.setState(state => ({ live: new Set(state.live).add(path) }));
      });
      if (!useLive.getState().live.has(path)) waiting.set(path, cancel);
    }
  };

  /** The artboards that should be live now for themselves (those warming come on top). */
  const wanted = (): Set<string> => {
    const view = useView.getState();
    const { canvas } = useDocument.getState();
    const out = new Set<string>();
    const exists = (path: string) => Boolean(canvas.boards[path]);
    for (const path of boardsReached(view.selection)) if (exists(path)) out.add(path);
    if (view.textEdit && exists(view.textEdit.board)) out.add(view.textEdit.board);
    if (view.hover && exists(view.hover.board)) out.add(view.hover.board);
    if (view.playing && exists(view.playing)) out.add(view.playing);
    if (view.peek && exists(view.peek)) out.add(view.peek);
    if (!moving) {
      viewportLive = liveViewportEnabled(view.camera.zoom, viewportLive);
      if (viewportLive && viewportSize.width > 0) {
        for (const path of nearbyLiveBoards(canvas, view.page, visibleRect(view.camera), shownBoards(canvas, view.page))) out.add(path);
      }
    }
    return out;
  };

  const recompute = (): void => {
    if (stopped) return;
    const current = useLive.getState();
    const { canvas } = useDocument.getState();
    const paths = shownBoards(canvas, useView.getState().page);
    const page = new Set(paths);
    for (const path of warming.keys()) if (!page.has(path)) warming.delete(path);
    if (paths.length > cap) {
      if (!largePage) warming.clear();
      largePage = true;
      choosePreviews(paths);
      syncFrames(withWarmingSlots(paths));
      return;
    }
    if (largePage) {
      largePage = false;
      warming.clear();
      chosen.clear();
      toCover = undefined;
      warmLimit = WARM_CONCURRENCY;
      choices.cancel();
      waiting.clear();
      scheduler.stop();
      clearTimeout(expiryTimer);
    }
    // On a small page, keep existing frames during motion and park them once the camera settles.
    const want = wanted();
    const live = new Set<string>();
    const resting = new Set<string>();
    if (moving) {
      for (const p of current.live) {
        if (!page.has(p)) continue;
        live.add(p);
        if (current.resting.has(p) && !isPinned(p)) resting.add(p);
      }
      for (const p of want) if (isPinned(p)) live.add(p);
      for (const p of warming.keys()) if (canvas.boards[p]) live.add(p);
    } else {
      const now = performance.now();
      for (const p of shownAt.keys()) if (!canvas.boards[p]) shownAt.delete(p);
      for (const p of want) {
        live.add(p);
        shownAt.set(p, now);
      }
      for (const p of warming.keys()) if (canvas.boards[p]) live.add(p);
      const kept = [...current.live]
        .filter((p) => !live.has(p) && page.has(p) && shownAt.has(p))
        .sort((a, b) => shownAt.get(b)! - shownAt.get(a)!)
        .slice(0, MAX_RESTING);
      for (const p of kept) {
        live.add(p);
        resting.add(p);
      }
    }
    if (!sameSet(current.live, live) || !sameSet(current.resting, resting)) useLive.setState({ live, resting });
  };

  const isPinned = (path: string): boolean => {
    const view = useView.getState();
    const s = view.selection;
    return boardTakesPart(s, path) || view.textEdit?.board === path || view.playing === path;
  };

  const schedule = (ms: number): void => {
    clearTimeout(pumpTimer);
    pumpTimer = setTimeout(pump, ms);
  };

  const inView = (path: string, rect = visibleRect()): boolean => {
    const entry = useDocument.getState().canvas.boards[path];
    return entry !== undefined && intersects(entry, rect);
  };

  const needsSnapshot = (path: string): boolean => {
    // On large pages only fill gaps in the viewport. A distant board can get
    // a live frame when it comes into view, without ever needing a picture.
    if (largePage && !inView(path)) return false;
    // A published URL cannot cover its frame until the image has decoded or the texture has uploaded.
    if (path === capturing) return true;
    const key = snapshotKey(path);
    return key !== null && useLive.getState().snapshots[path]?.key !== key && failed.get(path) !== key;
  };

  /** Warms stale boards and captures the next ready one, preferring the visible area. */
  const pump = (): void => {
    if (stopped || capturing) return;
    const { textEdit, noteEdit } = useView.getState();
    if (busySince() !== null || textEdit || noteEdit || waiting.size || scheduler.inFlight) {
      schedule(300);
      return;
    }
    const now = performance.now();
    const view = useView.getState();
    const { live, snapshots } = useLive.getState();
    let waitMs = Infinity;
    const { canvas } = useDocument.getState();
    const rect = visibleRect(view.camera);
    // Start loading visible boards even when offscreen frames are ready to capture.
    if (warming.size < warmLimit) {
      const due = shownBoards(canvas, view.page)
        .filter(path => !live.has(path) && !chosen.has(path) && !warming.has(path) && needsSnapshot(path))
        .map(path => ({ path, rank: previewMountPriority(canvas.boards[path]!, rect) }))
        .sort((a, b) => a.rank - b.rank)
        .slice(0, warmLimit - warming.size);
      if (due.length) {
        for (const { path } of due) warming.set(path, now);
        recompute();
        waitMs = Math.min(waitMs, SETTLE_MS);
      }
    }
    for (const path of [...live].sort((a, b) => Number(inView(b, rect)) - Number(inView(a, rect)))) {
      if ((chosen.has(path) && path !== toCover) || (largePage && !inView(path, rect))) continue;
      const key = snapshotKey(path);
      if (!key || snapshots[path]?.key === key || failed.get(path) === key) continue;
      if (!view.frames[path]?.booted) {
        const since = warming.get(path);
        // A reserved frame still missing here has already exceeded the boot scheduler's timeout.
        if (path === toCover || (since !== undefined && now - since > WARM_TIMEOUT_MS)) {
          failed.set(path, key);
          warming.delete(path);
          recompute();
          schedule(0);
          return;
        }
        continue;
      }
      if (boardApi(path)?.importsPending?.()) {
        changedAt.set(path, now);
        waitMs = Math.min(waitMs, SETTLE_MS);
        continue;
      }
      // A face still loading is not in the page yet: its text would be captured in a fallback font.
      if (frameOf(path)?.contentDocument?.fonts?.status === 'loading') {
        const since = fontWait.get(path) ?? now;
        fontWait.set(path, since);
        if (now - since < FONT_WAIT_MS) {
          waitMs = Math.min(waitMs, 200);
          continue;
        }
      } else if (fontWait.delete(path)) changedAt.set(path, now); // the fonts arrived: let the layout settle with them
      const quiet = now - (changedAt.get(path) ?? 0);
      if (quiet < SETTLE_MS) {
        waitMs = Math.min(waitMs, SETTLE_MS - quiet);
        continue;
      }
      void capture(path, key);
      return;
    }
    if (warming.size) waitMs = Math.min(waitMs, 500);
    if (waitMs < Infinity) schedule(waitMs);
  };

  const capture = async (path: string, key: string): Promise<void> => {
    capturing = path;
    try {
      const doc = frameOf(path)?.contentDocument;
      const entry = useDocument.getState().canvas.boards[path];
      if (!doc || !entry) return;
      const scale = snapshotScale(entry, { side: SNAPSHOT_MAX_SIDE, limit: SNAPSHOT_LIMIT_SIDE, sharpZoom: LIVE_RESUME_ZOOM, dpr: window.devicePixelRatio || 1 });
      let url: string | null = null;
      const started = performance.now();
      const stale = () => stopped || frameOf(path)?.contentDocument !== doc || snapshotKey(path) !== key || (largePage && !inView(path));
      // A gesture can begin while fonts, pictures or the SVG are loading. Let queued input
      // run before the next expensive stage, and resume the same capture once it settles.
      const yieldToInput = async () => {
        do {
          await new Promise(resolve => setTimeout(resolve, busySince() === null ? 0 : IDLE_MS));
          if (stale()) throw new DOMException('Stale preview', 'AbortError');
        } while (busySince() !== null);
      };
      try {
        const preview = await previewImage(doc, entry.w, entry.h, scale, SNAPSHOT_FONT_BYTES, yieldToInput);
        const blob = preview ?? await pageImage(doc, entry.w, entry.h, {
          scale, type: 'image/jpeg', fontBytes: SNAPSHOT_FONT_BYTES,
          yieldToInput, previewImages: previewPictures(yieldToInput),
        });
        await yieldToInput();
        if (preview) stats.fast++;
        url = URL.createObjectURL(blob);
      } catch {
        if (stale()) return;
        failed.set(path, key);
      }
      const took = performance.now() - started;
      stats.captures++;
      stats.captureMs += took;
      stats.worstCaptureMs = Math.max(stats.worstCaptureMs, took);
      const old = useLive.getState().snapshots[path];
      if (url || !old) {
        if (old?.url) URL.revokeObjectURL(old.url);
        useLive.setState({ snapshots: { ...useLive.getState().snapshots, [path]: { url, key } } });
        if (url && (warming.has(path) || path === toCover)) {
          if (snapshotReady) await snapshotReady(path);
          else {
            const image = new Image();
            image.src = url;
            await image.decode().catch(() => undefined);
          }
        }
      }
    } finally {
      capturing = undefined;
      fontWait.delete(path);
      if (warming.delete(path) || path === toCover) recompute();
      if (!stopped) schedule(0);
    }
  };

  const stopMotion = motion?.((now) => {
    moving = now;
    gesture();
    if (!now && !largePage) {
      recompute();
      schedule(0);
    }
  });
  const unsubscribeView = useView.subscribe((state, prev) => {
    const resized = viewportWidth !== viewportSize.width || viewportHeight !== viewportSize.height;
    if (resized) {
      viewportWidth = viewportSize.width;
      viewportHeight = viewportSize.height;
    }
    if (largePage && (resized || state.camera !== prev.camera)) choices.chooseSoon();
    if (state.camera !== prev.camera && !motion) {
      moving = true;
      gesture();
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        moving = false;
        gesture();
        if (!largePage) recompute();
        schedule(0);
      }, IDLE_MS);
    }
    const pageChanged = state.page !== prev.page || state.screen !== prev.screen;
    if (pageChanged) {
      chosen.clear();
      choices.cancel();
      recent = [];
      lastOnScreen.clear();
      previousViewport = undefined;
      warming.clear();
      schedule(0);
    }
    if (state.playing !== prev.playing) {
      if (!pageChanged) remember(prev.playing);
      remember(state.playing);
    }
    if (state.selection !== prev.selection) {
      const before = new Set(boardsReached(prev.selection));
      for (const path of boardsReached(state.selection)) if (!before.has(path)) remember(path);
    }
    if (pageChanged || state.selection !== prev.selection || state.textEdit?.board !== prev.textEdit?.board ||
        state.hover?.board !== prev.hover?.board || state.peek !== prev.peek || state.playing !== prev.playing) {
      recompute();
      if (largePage) schedule(IDLE_MS);
    }
    if (state.frames !== prev.frames) {
      const now = performance.now();
      for (const [path, info] of Object.entries(state.frames)) if (info !== prev.frames[path]) {
        changedAt.set(path, now);
        if (info.booted && !prev.frames[path]?.booted) scheduler.done(path);
      }
      schedule(0);
    }
    if (state.overrides !== prev.overrides || state.layoutTick !== prev.layoutTick) schedule(SETTLE_MS);
  });
  const unsubscribeDocument = useDocument.subscribe((state, prev) => {
    if (state.canvas !== prev.canvas || (largePage && state.boards !== prev.boards)) recompute();
    if (state.boards !== prev.boards) {
      const now = performance.now();
      for (const path of useLive.getState().live) {
        if (snapshotSourceKey(state.boards, path) !== snapshotSourceKey(prev.boards, path)) changedAt.set(path, now);
      }
      schedule(SETTLE_MS);
    }
  });
  const onDown = () => { pointerDown = true; gesture(); };
  const onUp = () => {
    pointerDown = false;
    gesture();
    schedule(IDLE_MS);
  };
  window.addEventListener('wheel', onWheel, { capture: true, passive: true });
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('pointercancel', onUp, true);
  window.addEventListener('blur', onUp);

  recompute();
  schedule(SETTLE_MS);
  // For benchmarks and debugging (e2e/bench/canvas.mjs).
  (globalThis as { __openArtifactsLive?: unknown }).__openArtifactsLive = () => ({
    live: [...useLive.getState().live],
    resting: [...useLive.getState().resting],
    warming: [...warming.keys()],
    pending: waiting.size,
    booting: scheduler.inFlight,
    moving,
    pointerDown,
    capturing: capturing !== undefined,
    failed: failed.size,
    snapshots: Object.keys(useLive.getState().snapshots).length,
    camera: useView.getState().camera,
    viewport: { ...viewportSize },
    fast: stats.fast,
    captures: stats.captures,
    meanCaptureMs: stats.captures ? Math.round(stats.captureMs / stats.captures) : 0,
    worstCaptureMs: Math.round(stats.worstCaptureMs),
    fonts: fontEmbedStats(),
  });
  return () => {
    stopped = true;
    clearTimeout(idleTimer);
    clearTimeout(pumpTimer);
    clearTimeout(expiryTimer);
    scheduler.stop();
    stopMotion?.();
    unsubscribeView();
    unsubscribeDocument();
    choices.cancel();
    clearTimeout(wheelTimer);
    window.removeEventListener('wheel', onWheel, true);
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('pointerup', onUp, true);
    window.removeEventListener('pointercancel', onUp, true);
    window.removeEventListener('blur', onUp);
    warming.clear();
    useLive.setState({ resting: new Set() });
  };
}
