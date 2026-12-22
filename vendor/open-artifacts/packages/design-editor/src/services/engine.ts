/**
 * The canvas drawn by the WebGL2 engine (`@openartifactsai/canvas-engine`,
 * docs/zh-CN/rust-wasm-core.md §2).
 *
 * The document stays in the stores; the engine keeps a mirror of the current
 * page (lib/scene.ts), patched whenever the canvas, the live frames or the
 * snapshots change. It draws the grid, artboard snapshots and placeholders,
 * note bodies, selection, hover, marquee and snap guides, and runs the
 * object gestures: select, marquee, move, resize, pan and zoom. Selection is
 * 'controlled': the engine proposes it and the view store decides; finished
 * drags arrive as `commit`s and become canvas edits (services/commands.ts).
 *
 * Live artboards are holes in the canvas with their frame placed underneath
 * (`registerLiveBoard`). Their frames follow the camera during panning and
 * zooming. Resting artboards keep a frame but show their snapshot
 * (services/live.ts decides which artboards rest).
 *
 * The camera belongs to the engine. Layers that must follow it every frame
 * (note text, artboard labels) subscribe with `onCameraFrame`; the view
 * store's camera is updated at most every `STORE_CAMERA_MS` while moving and
 * once when it settles.
 *
 * `?open_artifacts_engine=off` keeps the DOM canvas (components/Canvas.tsx), which is
 * also used when the engine cannot start (no WebGL2).
 */

import { CanvasEngine, parseColor, type CanvasItem, type HoleRect, type Theme } from '@openartifactsai/canvas-engine';
import { onWheelZoomsChange, wheelZooms } from '@openartifactsai/editor-kit';
import { expandNotesToGroups, groupItems, isLockedObject } from '@openartifactsai/design-core';
import { shownBoards, shownNotes } from './prototype.ts';
import { boardItem, boardItemId, fromEngineCamera, imageKey, itemTarget, LIVE_MIN_ZOOM, noteItem, noteItemId, noteRect, smallSnapshot, SMALL_SNAPSHOT_WIDTH, toEngineCamera } from '../lib/scene.ts';
import { useDocument } from '../state/document.ts';
import { MAX_ZOOM, MIN_ZOOM, toWorld, useView, type Camera, type Selection, type Tool } from '../state/view.ts';
import { measuredNoteSize, rememberNoteSize } from './note-metrics.ts';
import { commitMove, commitResize, copyObjects } from './commands.ts';
import { boardIsActive } from './locks.ts';
import { canJoin, endJoinHover, joinHover, joinInto } from './join.ts';
import { isLive, useLive, type MotionSource } from './live.ts';
import { cameraDriver, viewportSize } from './viewport.ts';
import { rememberPictureSize } from './picture-sizes.ts';
import { elementGroupsOf, selectedBoardsOf, selectedNotesOf, selectionFrom } from '../lib/selection.ts';

/** Wheel zoom per delta unit (px): one wheel event zooms by exp(-deltaY × this), as the whiteboard and slides do. */
export const WHEEL_ZOOM_SPEED = 0.01;
/** The largest zoom one wheel event applies (zooming out, its inverse): a mouse notch is one step. */
export const WHEEL_ZOOM_MAX = 1.25;

/** `?open_artifacts_engine=off`: the DOM canvas, for comparing in benchmarks and as a way out. */
export const engineEnabled = (() => {
  try {
    return new URLSearchParams(location.search).get('open_artifacts_engine') !== 'off';
  } catch {
    return true;
  }
})();

/** While the camera moves, the view store's camera is updated at most this often. */
const STORE_CAMERA_MS = 100;
/** Image notes are uploaded at most this wide. */
const MAX_IMAGE_WIDTH = 1024;

/** The running engine, while the canvas shows one. */
let active: {
  engine: CanvasEngine;
  /** A note's text box was laid out at a new size. */
  noteResized: () => void;
  snapshotReady: (path: string) => Promise<void> | undefined;
} | null = null;
const frameListeners = new Set<(camera: Camera) => void>();
const motionListeners = new Set<(moving: boolean) => void>();
const liveBoards = new Map<string, HTMLElement>();
let holes = new Map<string, HoleRect>();
let renderedCamera: Camera | null = null;

/** The engine drawing the canvas, if one runs. */
export const activeEngine = (): CanvasEngine | null => active?.engine ?? null;

/** The camera as drawn now: the engine's when it runs (the view store's lags while it moves). */
export function liveCamera(): Camera {
  return active ? fromEngineCamera(active.engine.camera) : useView.getState().camera;
}

/** The artboard or note the engine draws at a point of the canvas (CSS pixels from its corner). */
export function itemAt(point: { x: number; y: number }): { board: string } | { note: string } | null {
  const id = active?.engine.hitTest(point);
  return id ? itemTarget(id) : null;
}

/** A stable snapshot of the camera published to the overlay layers. */
export function cameraFrame(): Camera {
  return renderedCamera ?? useView.getState().camera;
}

/** Calls `listener` when the rendered camera changes in either renderer. */
export function onCameraFrame(listener: (camera: Camera) => void): () => void {
  const stopDom = useView.subscribe((state, prev) => {
    if (!active && state.camera !== prev.camera) listener(state.camera);
  });
  frameListeners.add(listener);
  return () => {
    stopDom();
    frameListeners.delete(listener);
  };
}

function publishCamera(camera: Camera | null): void {
  renderedCamera = camera;
  const frame = cameraFrame();
  for (const listener of frameListeners) listener(frame);
}

/** The engine's camera motion, for services/live.ts. */
export const engineMotion: MotionSource = (listener) => {
  motionListeners.add(listener);
  return () => motionListeners.delete(listener);
};

/** Keep a visible frame until the engine can draw its picture, even if a gesture started during capture. */
export const engineSnapshotReady = (path: string): Promise<void> | undefined => active?.snapshotReady(path);

/** Places a live artboard's frame element over its hole; returns the unregister function. */
export function registerLiveBoard(path: string, element: HTMLElement): () => void {
  liveBoards.set(path, element);
  placeLiveBoard(path, element);
  return () => {
    if (liveBoards.get(path) === element) liveBoards.delete(path);
  };
}

/**
 * Starts the engine moving an artboard or note (and the selection, if it is in
 * it) from a press outside its canvas, e.g. on an artboard's title. Returns
 * false when the engine does not run or cannot move it.
 */
export function startEngineMove(target: { board: string } | { note: string }, event: PointerEvent, point: { x: number; y: number }): boolean {
  const engine = active?.engine;
  if (!engine) return false;
  const id = 'board' in target ? boardItemId(target.board) : noteItemId(target.note);
  return engine.startMove(id, { id: event.pointerId, ...point, shift: event.shiftKey, alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey });
}

export { measuredNoteSize };

const noteObserver = typeof ResizeObserver === 'function'
  ? new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const element = entry.target as HTMLElement;
        const id = element.dataset.note;
        if (id && rememberNoteSize(id, element.offsetWidth, element.offsetHeight)) changed = true;
      }
      if (changed) active?.noteResized();
    })
  : null;

/**
 * Reports the size a note's text box renders at (world units; it decides the
 * size of stickies, titles and link cards). Returns the stop function.
 */
export function observeNoteSize(element: HTMLElement): () => void {
  noteObserver?.observe(element);
  return () => noteObserver?.unobserve(element);
}

function placeLiveBoard(path: string, element: HTMLElement, moving = false): void {
  const hole = holes.get(boardItemId(path));
  if (hole) {
    element.style.transform = hole.transform;
    const small = hole.zoom < LIVE_MIN_ZOOM && Math.max(hole.w, hole.h) * window.devicePixelRatio <= SMALL_SNAPSHOT_WIDTH * 1.25;
    element.toggleAttribute('data-live-small', small);
  } else if (!moving || useLive.getState().resting.has(path)) element.removeAttribute('data-live-small');
  element.toggleAttribute('inert', !hole && element.hasAttribute('data-live-small'));
  element.toggleAttribute('data-live-visible', Boolean(hole));
}

/* -------------------------------- colours -------------------------------- */

/** Canvas colours from the page's theme variables. */
function themeOf(element: HTMLElement): Partial<Theme> {
  const style = getComputedStyle(element);
  const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const accent = parseColor(read('--open-artifacts-accent', '#2563eb'));
  const withAlpha = (rgba: number, alpha: number) => ((rgba & 0xffffff00) | Math.round(alpha * 255)) >>> 0;
  const line = parseColor(read('--open-artifacts-line-strong', 'rgba(0,0,0,0.2)'));
  return {
    // Transparent: the surface's own background shows, and so do live frames' shadows.
    background: 'transparent',
    grid: withAlpha(line, ((line & 0xff) / 255) * 0.6),
    selection: accent,
    marquee: withAlpha(accent, 0.1),
    guide: '#f43f5e',
    handle: '#ffffff',
  };
}

/* --------------------------------- engine -------------------------------- */

/** The engine's tool for the editor's (Space held pans whatever the tool). */
const engineTool = (tool: Tool, spacePan: boolean): 'select' | 'pan' | 'none' => (spacePan || tool === 'hand' ? 'pan' : tool === 'select' ? 'select' : 'none');

/** Engine ids of the selected objects. */
function selectionIds(selection: Selection): string[] {
  return [...selectedBoardsOf(selection).map(boardItemId), ...selectedNotesOf(selection).map(noteItemId)];
}

/**
 * Starts the engine on `canvas` inside the canvas `surface` (which gets
 * `data-moving` while the camera moves and `data-gesture` during a drag).
 * Rejects when it cannot (no WebGL2); resolves to the stop function.
 */
export async function startEngine(canvas: HTMLCanvasElement, surface: HTMLElement, onDraw: (moving: boolean) => void): Promise<() => void> {
  const view = useView.getState();
  const engine = await CanvasEngine.create(canvas, {
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    selection: 'controlled',
    snap: true,
    // Alt held at the end of a drag copies (locked items too); see the `commit` handler.
    altCopy: true,
    // Each step of a drag is reported, so notes and pieces can show where they would join an artboard.
    dragEvents: true,
    grid: 'dots',
    gridSpacing: 24,
    // Every frame: layers in the DOM follow the camera in the frame it is drawn.
    cameraEventMs: 0,
    settleMs: 150,
    // A trackpad pinch (Ctrl+wheel) follows the fingers; a mouse notch zooms one step.
    zoomSpeed: WHEEL_ZOOM_SPEED,
    wheelZoomMax: WHEEL_ZOOM_MAX,
    // "Scroll to zoom": a plain wheel zooms too.
    wheelZoom: wheelZooms(),
    hitTolerance: 6,
    fadeMs: 120,
    tool: engineTool(view.tool, view.spacePan),
    theme: themeOf(surface),
  });
  let stopped = false;
  const dpr = () => (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1);
  // The camera and tool as they are now: they may have changed (a link fitting its artboard) while the engine started.
  const now = useView.getState();
  engine.setCamera(toEngineCamera(now.camera));
  if (now.tool !== view.tool || now.spacePan !== view.spacePan) engine.setTool(engineTool(now.tool, now.spacePan));

  /* ---- the mirror ---- */

  /** What was last sent per item: the document object it came from and how it was drawn. */
  const sent = new Map<string, { source: unknown; look: string }>();
  const remember = (item: CanvasItem, source: unknown, look: string): CanvasItem => {
    sent.set(item.id, { source, look });
    return item;
  };
  /** The snapshot texture an artboard shows (uploaded), by path. */
  const shown = new Map<string, string>();
  /** What each texture key is loaded from. */
  const sources = new Map<string, { url: string; path?: string; width?: number }>();
  const loading = new Map<string, Promise<void>>();
  let moving = false;
  let syncQueued = false;
  /** A marquee is being drawn (its selection commit arrives before it ends). */
  let marqueeing = false;

  /** Texture key of the snapshot an artboard should show now (by its snapshot and how large it is on screen). */
  const wantedTexture = (path: string): string | undefined => {
    const snapshot = useLive.getState().snapshots[path];
    const entry = useDocument.getState().canvas.boards[path];
    if (!snapshot?.url || !entry) return undefined;
    const small = smallSnapshot(entry, engine.camera.zoom, dpr());
    const key = `snap:${small ? 's' : 'l'}:${snapshot.key}:${path}`;
    if (sources.get(key)?.url !== snapshot.url) sources.set(key, { url: snapshot.url, path, ...(small ? { width: Math.min(SMALL_SNAPSHOT_WIDTH, entry.w) } : {}) });
    return key;
  };

  const sync = (): void => {
    syncQueued = false;
    if (stopped) return;
    const { canvas, readOnly } = useDocument.getState();
    const view = useView.getState();
    const { live, resting } = useLive.getState();
    const upsert: CanvasItem[] = [];
    const seen = new Set<string>();
    shownBoards(canvas, view.page).forEach((path, z) => {
      const entry = canvas.boards[path]!;
      const id = boardItemId(path);
      seen.add(id);
      const texture = shown.get(path) ?? wantedTexture(path);
      const editing = view.textEdit?.board === path || view.playing === path;
      const showSnapshot = resting.has(path) && shown.has(path) && !editing;
      const hole = isLive(path, live) && Boolean(view.frames[path]?.booted) && !showSnapshot;
      const locked = isLockedObject(entry);
      // A locked artboard nothing is selected in lets presses through to the canvas.
      const passThrough = locked && !boardIsActive(view.selection, path);
      const look = `${hole ? 'h' : 'i'}|${texture ?? ''}|${z}|${readOnly ? 'r' : 'w'}|${passThrough ? 'p' : locked ? 'l' : ''}`;
      const last = sent.get(id);
      if (last && last.source === entry && last.look === look) return;
      upsert.push(remember(boardItem(path, entry, { hole, texture, z, editable: !readOnly, locked, passThrough }), entry, look));
    });
    shownNotes(canvas, view.page).forEach((noteId, z) => {
      const note = canvas.notes[noteId]!;
      const id = noteItemId(noteId);
      seen.add(id);
      const size = measuredNoteSize(noteId);
      const hidden = view.noteCrop === noteId;
      const look = `${z}|${readOnly ? 'r' : 'w'}|${size ? `${size.w}x${size.h}` : ''}|${hidden ? 'c' : ''}`;
      const last = sent.get(id);
      if (last && last.source === note && last.look === look) return;
      if (note.kind === 'image' && note.src) sources.set(imageKey(note.src), { url: note.src });
      upsert.push(remember(noteItem(noteId, note, { z, editable: !readOnly, locked: isLockedObject(note), measured: size, hidden }), note, look));
    });
    const remove = [...sent.keys()].filter((id) => !seen.has(id));
    for (const id of remove) sent.delete(id);
    if (!upsert.length && !remove.length) return;
    engine.applyPatch({ upsert, remove });
    // Items created after the selection was made (a new note) join it now.
    engine.setSelection(selectionIds(useView.getState().selection));
  };
  const queueSync = (): void => {
    if (syncQueued) return;
    syncQueued = true;
    queueMicrotask(sync);
  };

  /** Re-sends items whose document objects are unchanged (a commit the document did not take). */
  const resend = (ids: readonly string[]): void => {
    for (const id of ids) sent.delete(id);
    sync();
  };

  /** Loads a texture key into the engine; resolves to whether it is there. */
  const upload = async (key: string): Promise<boolean> => {
    const source = sources.get(key);
    if (!source || (source.path && useLive.getState().snapshots[source.path]?.url !== source.url)) return false;
    try {
      const blob = await (await fetch(source.url)).blob();
      let bitmap = await createImageBitmap(blob, { premultiplyAlpha: 'premultiply', ...(source.width ? { resizeWidth: source.width, resizeQuality: 'medium' as const } : {}) });
      // A note's picture at full size: cropping it needs that size, and the GPU scene is often its only reader.
      if (!source.path && !source.width) rememberPictureSize(source.url, bitmap.width, bitmap.height);
      if (!source.path && bitmap.width > MAX_IMAGE_WIDTH) {
        const full = bitmap;
        bitmap = await createImageBitmap(full, { premultiplyAlpha: 'premultiply', resizeWidth: MAX_IMAGE_WIDTH, resizeQuality: 'medium' });
        full.close();
      }
      if (stopped || (source.path && useLive.getState().snapshots[source.path]?.url !== source.url)) {
        bitmap.close();
        return false;
      }
      const ok = engine.setTexture(key, bitmap);
      bitmap.close();
      return ok;
    } catch {
      return false;
    }
  };

  /** A request from the renderer and a frame handing off to its snapshot share the same upload. */
  const load = (key: string): Promise<void> => {
    const pending = loading.get(key);
    if (pending) return pending;
    const task = upload(key).then(ok => {
      loading.delete(key);
      const path = sources.get(key)?.path;
      if (!ok || !path || shown.get(path) === key) return;
      shown.set(path, key);
      queueSync();
    });
    loading.set(key, task);
    return task;
  };

  const refreshTexture = (path: string): Promise<void> | undefined => {
    const want = wantedTexture(path);
    if (want && want !== shown.get(path)) return load(want);
  };

  /** Artboards in view whose texture is not the one their zoom and snapshot call for get it (the old one shows meanwhile). */
  const refreshTextures = (): void => {
    for (const id of engine.queryRect(engine.viewport())) {
      const target = itemTarget(id);
      if (!target || !('board' in target)) continue;
      void refreshTexture(target.board);
    }
  };

  /* ---- events ---- */

  /** Where the pointer is, in the surface's client coordinates (drags report only their offset). */
  let pointer: { x: number; y: number } | null = null;
  const trackPointer = (event: PointerEvent): void => {
    pointer = { x: event.clientX, y: event.clientY };
  };
  surface.addEventListener('pointerdown', trackPointer, true);
  surface.addEventListener('pointermove', trackPointer, true);
  const pointerWorld = (): { x: number; y: number } | null => {
    if (!pointer) return null;
    const rect = surface.getBoundingClientRect();
    return toWorld(fromEngineCamera(engine.camera), pointer.x - rect.left, pointer.y - rect.top);
  };
  /** The boards and notes some engine items are. */
  const objectsOf = (ids: readonly string[]): { boards: string[]; notes: string[] } => {
    const boards: string[] = [];
    const notes: string[] = [];
    for (const id of ids) {
      const target = itemTarget(id);
      if (target && 'board' in target) boards.push(target.board);
      else if (target) notes.push(target.note);
    }
    return { boards, notes };
  };

  let lastStoreWrite = -Infinity;
  /** Set while the engine's camera is written to the store (so the store does not write it back). */
  let echo = false;
  const writeCamera = (camera: Camera): void => {
    lastStoreWrite = performance.now();
    echo = true;
    useView.getState().setCamera(camera);
    echo = false;
  };

  const off = [
    engine.on('frame', () => onDraw(moving)),
    engine.on('camera', (event) => {
      const camera = fromEngineCamera(event);
      publishCamera(camera);
      if (event.settled || performance.now() - lastStoreWrite >= STORE_CAMERA_MS) writeCamera(camera);
    }),
    engine.on('moving', (event) => {
      moving = event.moving;
      surface.toggleAttribute('data-moving', moving);
      // The store holds the final camera before anyone reacts to the stop.
      if (!moving) {
        for (const element of liveBoards.values()) {
          if (element.inert) {
            element.inert = false;
            element.removeAttribute('data-live-small');
          }
        }
        writeCamera(fromEngineCamera(engine.camera));
      }
      for (const listener of motionListeners) listener(moving);
      if (!moving) {
        sync();
        refreshTextures();
      }
    }),
    engine.on('dragging', (event) => {
      const members = objectsOf(event.ids);
      const at = pointerWorld();
      if (event.modifiers.alt || !at || !canJoin(members)) return endJoinHover();
      const { canvas } = useDocument.getState();
      const rects = [
        ...members.boards.flatMap((path) => (canvas.boards[path] ? [canvas.boards[path]!] : [])),
        ...members.notes.flatMap((id) => (canvas.notes[id] ? [noteRect(canvas.notes[id]!, measuredNoteSize(id))] : [])),
      ].map(({ x, y, w, h }) => ({ x: x + event.dx, y: y + event.dy, w, h }));
      joinHover(members, rects, at, event.modifiers.ctrl);
    }),
    engine.on('gesture', (event) => {
      if (event.kind === 'move' && event.phase !== 'start') endJoinHover();
      if (event.kind === 'marquee') marqueeing = event.phase === 'start';
      surface.toggleAttribute('data-gesture', event.phase === 'start' && event.kind !== 'pan' && event.kind !== 'pinch');
    }),
    engine.on('holes', (event) => {
      holes = new Map(event.holes.map((hole) => [hole.id, hole]));
      for (const [path, element] of liveBoards) placeLiveBoard(path, element, moving);
    }),
    engine.on('textureNeeded', (event) => {
      for (const key of event.keys) void load(key);
    }),
    engine.on('commit', (intent) => {
      const doc = useDocument.getState();
      if (intent.op === 'select') {
        // A marquee leaves locked artboards out (a click still selects one).
        const ids = marqueeing ? intent.ids.filter((id) => {
          const target = itemTarget(id);
          return !(target && 'board' in target && isLockedObject(doc.canvas.boards[target.board]));
        }) : intent.ids;
        useView.getState().select(proposedSelection(ids, intent.modifiers.shift));
        return;
      }
      const before = doc.canvas;
      if (intent.op === 'move') {
        const { boards, notes } = objectsOf(intent.ids);
        const at = pointerWorld();
        // Notes and pieces let go over an artboard join it (or stay put when they can't).
        if (!intent.copy && at && canJoin({ boards, notes }) && joinInto({ boards, notes }, { x: intent.dx, y: intent.dy }, at, intent.modifiers.ctrl, measuredNoteSize)) {
          if (useDocument.getState().canvas === before) resend(intent.ids);
          return;
        }
        endJoinHover();
        // An Alt-drag left everything in place: the copies go where it ended.
        if (intent.copy) copyObjects(boards, notes, intent.dx, intent.dy);
        else commitMove(boards, notes, intent.dx, intent.dy);
      } else {
        const target = itemTarget(intent.id);
        if (target) commitResize(target, intent.rect);
      }
      // The mirror shows the drag's result; when the document refused it, put the items back.
      if (useDocument.getState().canvas === before) resend(intent.op === 'move' ? intent.ids : [intent.id]);
    }),
  ];

  /**
   * The selection a click or marquee proposes, with grouped notes brought in
   * or out as whole groups (unless the selection has stepped into a group).
   * With Shift the proposal toggled what was pressed.
   */
  const proposedSelection = (ids: readonly string[], shift: boolean): Selection => {
    const boards: string[] = [];
    let notes: string[] = [];
    for (const id of ids) {
      const target = itemTarget(id);
      if (target && 'board' in target) boards.push(target.board);
      else if (target) notes.push(target.note);
    }
    const current = useView.getState().selection;
    const before = selectedNotesOf(current);
    const groups = groupItems(useDocument.getState().canvas);
    if (!shift) notes = notes.length ? expandNotesToGroups(groups, notes, before) : notes;
    else {
      // A Shift-click adds or removes one note: its whole group comes or goes with it.
      const added = notes.filter((n) => !before.includes(n));
      const dropped = before.filter((n) => !notes.includes(n));
      if (added.length) notes = [...new Set([...notes, ...expandNotesToGroups(groups, added, before)])];
      if (dropped.length) {
        const gone = new Set(expandNotesToGroups(groups, dropped, before));
        notes = notes.filter((n) => !gone.has(n));
      }
    }
    // Shift keeps the elements selected with the objects.
    return selectionFrom({ boards, notes, elements: shift ? elementGroupsOf(current) : [] });
  };

  /* ---- stores ---- */

  const unsubscribeView = useView.subscribe((state, prev) => {
    if (state.camera !== prev.camera && !echo) engine.setCamera(toEngineCamera(state.camera));
    if (state.tool !== prev.tool || state.spacePan !== prev.spacePan) engine.setTool(engineTool(state.tool, state.spacePan));
    if (state.selection !== prev.selection) {
      engine.setSelection(selectionIds(state.selection));
      // Locked artboards take presses only while something is selected in them.
      queueSync();
    }
    if (state.page !== prev.page || state.screen !== prev.screen || state.frames !== prev.frames || state.textEdit !== prev.textEdit || state.playing !== prev.playing || state.noteCrop !== prev.noteCrop) queueSync();
  });
  const unsubscribeDocument = useDocument.subscribe((state, prev) => {
    if (state.canvas !== prev.canvas || state.readOnly !== prev.readOnly) queueSync();
  });
  const unsubscribeLive = useLive.subscribe((state, prev) => {
    if (state.live !== prev.live || state.resting !== prev.resting) queueSync();
    if (state.snapshots !== prev.snapshots) {
      queueSync();
      if (!moving) refreshTextures();
    }
  });

  const unsubscribeWheelZoom = onWheelZoomsChange(() => engine.setOptions({ wheelZoom: wheelZooms() }));

  /* ---- theme ---- */

  const retheme = (): void => engine.setOptions({ theme: themeOf(surface) });
  const scheme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null;
  scheme?.addEventListener('change', retheme);
  const themeObserver = new MutationObserver(retheme);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  /* ---- hand over ---- */

  cameraDriver.current = {
    glide(target, ms) {
      // The rect the target camera shows, framed exactly: no padding, its own zoom.
      const world = toEngineCamera(target);
      const rect = { x: world.x, y: world.y, w: viewportSize.width / target.zoom, h: viewportSize.height / target.zoom };
      engine.glideTo(rect, { duration: ms, padding: 0, maxZoom: target.zoom });
    },
    halt() {
      engine.setCamera(engine.camera);
    },
  };
  active = {
    engine, noteResized: queueSync,
    snapshotReady: path => holes.has(boardItemId(path)) ? refreshTexture(path) : undefined,
  };
  publishCamera(liveCamera());
  sync();
  engine.setSelection(selectionIds(useView.getState().selection));

  // For benchmarks and debugging (e2e/bench/canvas.mjs): what every artboard of the page shows.
  (globalThis as { __openArtifactsCanvas?: unknown }).__openArtifactsCanvas = () => {
    const { canvas } = useDocument.getState();
    const view = useView.getState();
    const inView = new Set(engine.queryRect(engine.viewport()));
    const { live } = useLive.getState();
    let total = 0, shownCount = 0, visible = 0, visibleShown = 0, visibleLive = 0, liveCount = 0, booted = 0;
    for (const path of shownBoards(canvas, view.page)) {
      total++;
      const up = isLive(path, live) && Boolean(view.frames[path]?.booted);
      if (isLive(path, live)) liveCount++;
      if (up) booted++;
      const ok = up || shown.has(path);
      if (ok) shownCount++;
      if (inView.has(boardItemId(path))) {
        visible++;
        if (ok) visibleShown++;
        if (up && holes.has(boardItemId(path))) visibleLive++;
      }
    }
    return {
      engine: true, total, shown: shownCount, visible, visibleShown, visibleLive, live: liveCount, booted, snapshots: shown.size, zoom: engine.camera.zoom, stats: engine.stats(),
    };
  };

  return () => {
    stopped = true;
    for (const unsubscribe of off) unsubscribe();
    surface.removeEventListener('pointerdown', trackPointer, true);
    surface.removeEventListener('pointermove', trackPointer, true);
    endJoinHover();
    unsubscribeView();
    unsubscribeDocument();
    unsubscribeLive();
    unsubscribeWheelZoom();
    scheme?.removeEventListener('change', retheme);
    themeObserver.disconnect();
    if (active?.engine === engine) {
      active = null;
      publishCamera(null);
    }
    if (cameraDriver.current && !active) cameraDriver.current = null;
    holes = new Map();
    surface.removeAttribute('data-moving');
    surface.removeAttribute('data-gesture');
    delete (globalThis as { __openArtifactsCanvas?: unknown }).__openArtifactsCanvas;
    engine.destroy();
  };
}
