/** Which artboards get frames when a page is larger than the interactive preview budget. */
import type { Rect } from '@openartifactsai/design-core';

interface PreviewBoard extends Rect {
  file: string;
}

/** What the canvas knows when it picks which artboards get a live preview. */
interface PreviewMountRequest {
  artboards: PreviewBoard[];
  viewport: Rect;
  /** How many previews to keep mounted. */
  cap?: number;
  /** How many may be mounted while all of them are in view. */
  ceiling?: number;
  /** Files that must be mounted (playing, focused, being edited). */
  required?: string[];
  /** Files used lately, kept if they are in view. */
  recent?: string[];
  /** Files mounted now. */
  current?: ReadonlySet<string>;
  /** When each file was last on screen, in ms. */
  lastOnScreen?: ReadonlyMap<string, number> | null;
  now?: number;
  /** Most artboard area (px²) to mount, on slow devices. */
  areaBudget?: number | null;
}

/** Keep a frame that just left the viewport for up to three minutes, space allowing. */
const KEEP_MS = 180_000;

function getDevicePreviewCapabilities() {
  if (typeof window === 'undefined') return { coarsePointer: false, shortSide: Infinity, ios: false, locked: false };
  const coarsePointer = window.matchMedia?.('(pointer: coarse)')?.matches === true;
  const { width, height } = window.screen;
  const shortSide = width > 0 && height > 0 ? Math.min(width, height) : Infinity;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  return { coarsePointer, shortSide, ios, locked: '__frameLock' in window };
}

export function previewLimits({ coarsePointer, shortSide, ios, locked } = getDevicePreviewCapabilities()) {
  const cap = coarsePointer ? (shortSide < 768 ? 3 : 6) : 10;
  return { cap, ceiling: coarsePointer || ios || locked ? cap : 40 };
}

export function distanceBetweenRects(a: Rect, b: Rect): number {
  const x = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const y = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.hypot(x, y);
}

function distanceBetweenRectCenters(a: Rect, b: Rect): number {
  return Math.hypot(a.x + a.w / 2 - (b.x + b.w / 2), a.y + a.h / 2 - (b.y + b.h / 2));
}

export function previewMountPriority(board: Rect, viewport: Rect): number {
  const gap = distanceBetweenRects(board, viewport);
  return gap === 0 ? distanceBetweenRectCenters(board, viewport) : 1e9 + gap;
}

function previewMountRequirements(request: PreviewMountRequest) {
  const cap = Math.max(0, Math.floor(request.cap ?? 10));
  const ceiling = Math.max(cap, Math.floor(request.ceiling ?? cap) || 0);
  const byFile = new Map<string, PreviewBoard>(request.artboards.map((board) => [board.file, board]));
  const needed = new Set<string>();
  for (const file of request.required ?? []) if (byFile.has(file)) needed.add(file);
  for (const board of request.artboards) if (distanceBetweenRects(board, request.viewport) === 0) needed.add(board.file);
  return { cap, ceiling, byFile, needed };
}

/** Required and recently used boards first, then the closest to the viewport and its centre. */
export function chooseMountedPreviews(request: PreviewMountRequest): Set<string> {
  const { cap, ceiling, byFile, needed } = previewMountRequirements(request);
  const { viewport, areaBudget, now = 0 } = request;
  const mayPassCap = ceiling > cap;
  const chosen = new Set<string>();
  if (byFile.size <= cap && areaBudget == null) return new Set(byFile.keys());

  const target = Math.min(ceiling, Math.max(cap, needed.size));
  const recentlyOnScreen = (file: string): boolean =>
    request.current?.has(file) === true &&
    (request.lastOnScreen == null || now - (request.lastOnScreen.get(file) ?? -Infinity) < KEEP_MS);
  let mountedArea = 0;
  const mount = (file: string, force = false): void => {
    const board = byFile.get(file);
    if (!board || chosen.has(file)) return;
    if (!force && areaBudget != null && mountedArea + board.w * board.h > areaBudget) return;
    if (chosen.size < target || (chosen.size < ceiling && recentlyOnScreen(file))) {
      chosen.add(file);
      mountedArea += board.w * board.h;
    }
  };
  for (const file of request.required ?? []) mount(file, true);
  for (const file of request.recent ?? []) {
    const entry = byFile.get(file);
    if (entry && distanceBetweenRects(entry, viewport) === 0) mount(file);
  }

  const nearGap = 0.15 * Math.min(viewport.w, viewport.h);
  const centreWeight = (distance: number): number => mayPassCap ? Math.max(0, distance - nearGap) : distance * 0.7;
  const candidates = request.artboards
    .filter(board => !chosen.has(board.file))
    .map(board => {
      const gap = distanceBetweenRects(board, viewport);
      const mountedOnScreen = gap === 0 && request.current?.has(board.file) === true;
      const distance = distanceBetweenRectCenters(board, viewport);
      return { file: board.file, gap, centre: mountedOnScreen ? centreWeight(distance) : distance };
    })
    .sort((a, b) => a.gap - b.gap || a.centre - b.centre);
  for (const candidate of candidates) {
    if (areaBudget == null || candidate.gap === 0 || (candidate.gap <= nearGap && request.current?.has(candidate.file))) {
      mount(candidate.file);
    }
  }
  return chosen;
}

export function recordVisiblePreviewTimes(times: Map<string, number>, artboards: PreviewBoard[], viewport: Rect, previous: Rect | undefined, now: number): void {
  for (const board of artboards) {
    if (distanceBetweenRects(board, viewport) === 0 || (previous && distanceBetweenRects(board, previous) === 0)) times.set(board.file, now);
  }
}

export function nextPreviewExpiry(chosen: ReadonlySet<string>, artboards: PreviewBoard[], viewport: Rect, times: ReadonlyMap<string, number>, now: number): number | null {
  let expiry: number | null = null;
  for (const board of artboards) {
    const at = times.get(board.file);
    if (!chosen.has(board.file) || at == null || at + KEEP_MS <= now || distanceBetweenRects(board, viewport) === 0) continue;
    if (expiry == null || at + KEEP_MS < expiry) expiry = at + KEEP_MS;
  }
  return expiry;
}

/** Reconsider a changing viewport after 200 ms, at least once per 600 ms.
 * Let an active gesture finish, but never postpone a choice for more than two seconds. */
export function previewChoiceTimer(busySince: () => number | null, choose: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let requested: number | null = null;
  let deferred: number | null = null;
  function pick(): void {
    requested = null;
    if (busySince() != null && Date.now() - (deferred ??= Date.now()) < 2000) {
      timer = setTimeout(pick, 120);
      return;
    }
    deferred = null;
    choose();
  }
  function chooseSoon(): void {
    const now = Date.now();
    requested ??= now;
    clearTimeout(timer);
    timer = setTimeout(pick, Math.max(0, Math.min(200, 600 - (now - requested))));
  }
  function cancel(): void {
    clearTimeout(timer);
    requested = deferred = null;
  }
  return { chooseSoon, cancel };
}
