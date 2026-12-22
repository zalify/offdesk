/**
 * Following the agent's work on a canvas.
 *
 * While the agent works, the items it adds are "fresh". Once its changes
 * have been quiet for a moment, the camera glides to frame them: all of them
 * when that fits at no less than half the zoom the viewer had, otherwise the
 * newest one not yet seen. Following stops as soon as the viewer touches the
 * canvas (pointer, wheel, keys), switches page or presses Stop; nothing moves
 * the camera again until they ask (`show`). Fresh work that stays out of view
 * is counted, with the side it lies on, for the "New while the agent works"
 * chip.
 *
 * When the host keeps the column (`keepsColumn`), the newest item framed
 * alone is moved up or down to show the items of the run above and below it
 * too, when they fit at that zoom.
 *
 * Some items are *minor* (notes beside artboards, arrows between shapes):
 * they are framed with the rest but only counted when nothing else is new.
 *
 * The agent can also ask to show a place (`showing`). While the viewer has
 * not taken over, the camera goes there (`goShown`) and the framing of fresh
 * work stands aside; after they have, it stays put until the agent's next run.
 *
 * Pure: time, timers, the camera and the canvas come from a
 * {@link FollowHost}, so it runs under a fake clock in tests.
 */

/** How long after the agent stops its work still counts as this ask. */
export const WORK_END_MS = 120_000;
/** The agent's changes must be quiet this long before the camera moves. */
export const QUIET_MS = 1500;
/** A frame waits at most this long for quiet; then it gives up. */
export const MAX_WAIT_MS = 60_000;
/** Following stays on this long after the agent stops. */
export const LINGER_MS = 30_000;
/** A pause shorter than this is the same piece of work resuming. */
export const RESUME_MS = 3000;
/** Items the camera is gliding to are not counted as unseen for this long. */
export const GLIDE_HOLD_MS = 2000;
/** Following zooms out to at most this fraction of the viewer's zoom. */
export const MIN_ZOOM_FACTOR = 0.5;
/** Screen padding around a framed area, px. */
export const FRAME_PADDING = 56;
/** Retry interval while waiting for quiet. */
const RETRY_MS = 100;

/** A world-space box. */
export interface FollowRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The side of the view something lies on. */
export type Heading = 'n' | 'e' | 's' | 'w';

/** A camera: screen = world × zoom + (x, y). */
export interface FollowCamera {
  x: number;
  y: number;
  zoom: number;
}

/** What the follower needs from the editor. */
export interface FollowHost {
  now(): number;
  /** Runs `run` after `ms`; returns a cancel function. */
  after(ms: number, run: () => void): () => void;
  /** The boxes that can be followed, keyed by item, in creation order (newest last). */
  boxes(): Map<string, FollowRect>;
  /** True for a minor item's key. */
  minor?(key: string): boolean;
  /** Something else drives the camera (the viewer follows a person): nothing is framed or counted meanwhile. */
  held?(): boolean;
  /** The viewport size in screen px. */
  screen(): { w: number; h: number };
  /** The current camera. */
  camera(): FollowCamera;
  /** Moves the camera (the editor glides there). */
  go(camera: FollowCamera): void;
  /** Stops a running glide. */
  halt(): void;
  /** Smallest zoom the editor allows. */
  minZoom: number;
  /** Framing the newest item alone also shows the items of the run in its column. */
  keepsColumn?(): boolean;
}

/** What the chip shows. */
export interface FollowState {
  /** The camera follows the agent. */
  following: boolean;
  /** Fresh items out of view (the main ones when there are any, else the minor ones). */
  unseen: number;
  of: 'main' | 'minor';
  /** The side the unseen items lie on. */
  heading: Heading;
  /** The side the chip sits on: it stays put while the count lasts. */
  edge: Heading;
}

export const IDLE_FOLLOW: FollowState = { following: false, unseen: 0, of: 'main', heading: 's', edge: 's' };

/** The visible world rect of a camera. */
export function viewOf(camera: FollowCamera, screen: { w: number; h: number }): FollowRect {
  return { x: -camera.x / camera.zoom, y: -camera.y / camera.zoom, w: screen.w / camera.zoom, h: screen.h / camera.zoom };
}

/** A box counts as shown when it fits and is fully inside, or is bigger and has its centre inside. */
export function shownIn(box: FollowRect, view: FollowRect): boolean {
  if (box.w <= view.w && box.h <= view.h) return contains(view, box);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return cx >= view.x && cx <= view.x + view.w && cy >= view.y && cy <= view.y + view.h;
}

/** Which side of the view a box lies on, judged against the view's own shape. */
export function directionOf(box: FollowRect, view: FollowRect): Heading {
  const dx = box.x + box.w / 2 - (view.x + view.w / 2);
  const dy = box.y + box.h / 2 - (view.y + view.h / 2);
  if (Math.abs(dx) * view.h > Math.abs(dy) * view.w) return dx > 0 ? 'e' : 'w';
  return dy > 0 ? 's' : 'n';
}

function union(rects: readonly FollowRect[]): FollowRect | undefined {
  if (!rects.length) return undefined;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
}

/** The spans [a0, a1) and [b0, b1) share some length. */
const sharesSpan = (a0: number, a1: number, b0: number, b1: number): boolean => Math.max(a0, b0) < Math.min(a1, b1);

function overlaps(a: FollowRect, b: FollowRect): boolean {
  return sharesSpan(a.x, a.x + a.w, b.x, b.x + b.w) && sharesSpan(a.y, a.y + a.h, b.y, b.y + b.h);
}

function contains(area: FollowRect, box: FollowRect): boolean {
  const right = area.x + area.w;
  const bottom = area.y + area.h;
  return area.x <= box.x && area.y <= box.y && right >= box.x + box.w && bottom >= box.y + box.h;
}

/** The camera that centres `area` at the largest zoom in range that shows it whole. */
export function cameraFor(area: FollowRect, zoom: { min: number; max: number }, screen: { w: number; h: number }): FollowCamera {
  const fits = Math.min(screen.w / Math.max(1, area.w), screen.h / Math.max(1, area.h));
  const scale = fits < zoom.min ? zoom.min : fits > zoom.max ? zoom.max : fits;
  const [midX, midY] = [area.x + area.w / 2, area.y + area.h / 2];
  return { zoom: scale, x: screen.w / 2 - midX * scale, y: screen.h / 2 - midY * scale };
}

/** The follower's controls. */
export interface Follower {
  /** The agent started or stopped working. */
  working(busy: boolean): void;
  /** The canvas changed from elsewhere (the agent). */
  remoteChanged(): void;
  /** The viewer touched the canvas: stop following. */
  touched(): void;
  /** The camera moved (by anyone): recount what is in view. */
  viewChanged(): void;
  /** The viewer switched page: start over. */
  paged(): void;
  /** The page changed to reach a place the agent shows: start over on it, still following. */
  turned(): void;
  /** The agent asks to show a place (`true`), or no longer does. */
  showing(on: boolean): void;
  /** Moves the camera to the shown place; false once the viewer took over (nothing moves then). */
  goShown(camera: FollowCamera): boolean;
  /** A shown place may still change the view: it is asked for and the viewer has not taken over. */
  mayShow(): boolean;
  /** Go to the new work and follow again (the chip's button). */
  show(): void;
  /** Stop following; returns whether it was following. */
  stop(): boolean;
  /** Forget the unseen count (the chip's Hide). */
  dismiss(): void;
  /** The host's `held` changed: recount. */
  heldChanged(): void;
  /**
   * The agent's run ended while following: frames this run's items (those
   * `only` keeps) once, when they are not all in view, zooming out no
   * further than `minZoom`.
   */
  end(options?: { only?: (key: string) => boolean; minZoom?: number }): void;
  state(): FollowState;
  subscribe(listener: () => void): () => void;
  dispose(): void;
}

export function createFollower(host: FollowHost): Follower {
  const isMinor = (key: string): boolean => host.minor?.(key) ?? false;
  const held = (): boolean => host.held?.() ?? false;
  let working = false;
  let allowed = true;
  let ended = false;
  let gaveUp = false;
  /** A place the agent asked to show is in view or on its way. */
  let viewing = false;
  let stoppedAt: number | undefined;
  let lastRemoteAt = -Infinity;
  let lingerUntil = -Infinity;
  let boxes = host.boxes();
  let fresh: string[] = [];
  const seen = new Set<string>();
  const considered = new Set<string>();
  const holding = new Set<string>();
  let pending: { since: number; atOnce: boolean } | undefined;
  let baseZoom: number | undefined;
  /** This run's items were framed once it ended. */
  let endFramed = false;
  let cancelRetry: (() => void) | undefined;
  let cancelHold: (() => void) | undefined;
  let cancelEnd: (() => void) | undefined;
  let cancelLinger: (() => void) | undefined;
  let state = IDLE_FOLLOW;
  const listeners = new Set<() => void>();

  const view = () => viewOf(host.camera(), host.screen());

  /** Marks fresh items now in view as seen; returns the others. */
  const unseenItems = (): string[] => {
    const rect = view();
    const out: string[] = [];
    for (const key of fresh) {
      const box = boxes.get(key);
      if (!box || seen.has(key)) continue;
      if (shownIn(box, rect)) {
        seen.add(key);
        holding.delete(key);
      } else out.push(key);
    }
    return out;
  };

  const refresh = (): void => {
    const away = held();
    const counted = away ? [] : unseenItems().filter((key) => !holding.has(key) && pending === undefined);
    const main = counted.filter((key) => !isMinor(key));
    const area = union(counted.map((key) => boxes.get(key)!));
    const heading = area ? directionOf(area, view()) : state.heading;
    const unseen = main.length || counted.length;
    const next: FollowState = {
      following: !away && allowed && ((viewing && !ended) || (!ended && !gaveUp && fresh.length > 0 && (working || pending !== undefined || holding.size > 0 || host.now() < lingerUntil))),
      unseen,
      of: main.length > 0 || counted.length === 0 ? 'main' : 'minor',
      heading,
      edge: state.unseen > 0 && unseen > 0 ? state.edge : heading,
    };
    const settled = next.following || next.unseen > 0 ? next : IDLE_FOLLOW;
    if (settled.following === state.following && settled.unseen === state.unseen && settled.of === state.of && settled.heading === state.heading && settled.edge === state.edge) return;
    state = settled;
    for (const listener of listeners) listener();
  };

  const cancelPending = (): void => {
    cancelRetry?.();
    cancelRetry = undefined;
    pending = undefined;
  };

  const releaseHolding = (): void => {
    cancelHold?.();
    cancelHold = undefined;
    holding.clear();
  };

  const reset = (): void => {
    cancelPending();
    releaseHolding();
    fresh = [];
    seen.clear();
    considered.clear();
    gaveUp = false;
    baseZoom = undefined;
    endFramed = false;
  };

  /** `framed` (the item `box`, padded) with the height of the view, centred on the run's items in its column, or else on those it overlaps, when they fit. */
  const inColumn = (box: FollowRect, framed: FollowRect, zoom: { min: number; max: number }, screen: { w: number; h: number }): FollowRect => {
    const camera = cameraFor(framed, zoom, screen);
    const shown = viewOf(camera, screen);
    const run = fresh.flatMap((key) => boxes.get(key) ?? []);
    const groups = [run.filter((other) => sharesSpan(other.x, other.x + other.w, shown.x, shown.x + shown.w)), run.filter((other) => overlaps(box, other))];
    const around = groups.map((group) => union([box, ...group])!).find((rect) => rect.h + (2 * FRAME_PADDING) / camera.zoom <= shown.h);
    return around === undefined ? framed : { ...framed, y: around.y + around.h / 2 - shown.h / 2, h: shown.h };
  };

  /** All fresh items when they fit at the lowest zoom, else the newest unseen main item. */
  const frameTarget = (): FollowCamera | undefined => {
    const rect = view();
    const candidates = fresh.filter((key) => boxes.has(key) && (!seen.has(key) || shownIn(boxes.get(key)!, rect)));
    const area = union(candidates.map((key) => boxes.get(key)!));
    if (!area) return undefined;
    baseZoom ??= host.camera().zoom;
    const zoom = { min: Math.max(host.minZoom, baseZoom * MIN_ZOOM_FACTOR), max: baseZoom };
    const screen = host.screen();
    const padded = (r: FollowRect, scale: number): FollowRect => ({ x: r.x - FRAME_PADDING / scale, y: r.y - FRAME_PADDING / scale, w: r.w + (2 * FRAME_PADDING) / scale, h: r.h + (2 * FRAME_PADDING) / scale });
    const fits = (r: FollowRect) => Math.min(screen.w / padded(r, zoom.min).w, screen.h / padded(r, zoom.min).h) >= zoom.min;
    const newest = (keys: string[]) => [...keys].reverse().find((key) => !isMinor(key)) ?? keys[keys.length - 1];
    const focus = newest(candidates.filter((key) => !seen.has(key))) ?? newest(candidates)!;
    const target = fits(area) ? padded(area, zoom.max) : host.keepsColumn?.() === true ? inColumn(boxes.get(focus)!, padded(boxes.get(focus)!, zoom.max), zoom, screen) : padded(boxes.get(focus)!, zoom.max);
    for (const key of fresh) {
      considered.add(key);
      const box = boxes.get(key);
      if (box && !seen.has(key) && contains(target, box)) holding.add(key);
    }
    return cameraFor(target, zoom, screen);
  };

  const tryFrame = (): void => {
    cancelRetry = undefined;
    if (!pending) return;
    if (!allowed || (ended && !pending.atOnce)) {
      cancelPending();
      refresh();
      return;
    }
    const now = host.now();
    if (now - pending.since > MAX_WAIT_MS) {
      for (const key of fresh) considered.add(key);
      gaveUp = true;
      cancelPending();
      refresh();
      return;
    }
    const quietFor = now - lastRemoteAt;
    if (held() || (!pending.atOnce && quietFor < QUIET_MS)) {
      cancelRetry = host.after(Math.max(RETRY_MS, QUIET_MS - quietFor), tryFrame);
      refresh();
      return;
    }
    cancelPending();
    releaseHolding();
    gaveUp = false;
    const camera = frameTarget();
    if (camera) {
      cancelHold = host.after(GLIDE_HOLD_MS, () => {
        cancelHold = undefined;
        holding.clear();
        refresh();
      });
      host.go(camera);
    }
    refresh();
  };

  const request = (atOnce = false): void => {
    const hasNew = () => unseenItems().some((key) => !considered.has(key));
    if (allowed && (atOnce || (!viewing && working && !ended && hasNew()))) {
      pending ??= { since: host.now(), atOnce };
      if (atOnce) pending.atOnce = true;
      if (!cancelRetry) tryFrame();
    }
    refresh();
  };

  const stopFollowing = (): boolean => {
    if (!allowed) return false;
    const was = state.following;
    allowed = false;
    cancelPending();
    releaseHolding();
    host.halt();
    return was;
  };

  const endLater = (): void => {
    cancelEnd?.();
    cancelEnd = host.after(WORK_END_MS, () => {
      ended = true;
      cancelPending();
      refresh();
    });
  };

  return {
    working(busy) {
      const now = host.now();
      if (!busy) {
        if (!working) return;
        working = false;
        stoppedAt = now;
        lingerUntil = now + LINGER_MS;
        cancelLinger?.();
        cancelLinger = host.after(LINGER_MS, refresh);
        endLater();
        refresh();
        return;
      }
      if (working) return;
      const resumed = stoppedAt !== undefined && now - stoppedAt < RESUME_MS;
      working = true;
      ended = false;
      cancelEnd?.();
      cancelEnd = undefined;
      stoppedAt = undefined;
      if (resumed) {
        refresh();
        return;
      }
      reset();
      boxes = host.boxes();
      allowed = true;
      refresh();
    },
    remoteChanged() {
      const previous = boxes;
      boxes = host.boxes();
      if (fresh.some((key) => !boxes.has(key))) {
        fresh = fresh.filter((key) => boxes.has(key));
        for (const set of [seen, considered, holding]) for (const key of set) if (!boxes.has(key)) set.delete(key);
      }
      if (!working) {
        refresh();
        return;
      }
      lastRemoteAt = host.now();
      for (const key of boxes.keys()) if (!previous.has(key) && !fresh.includes(key)) fresh.push(key);
      request();
    },
    touched() {
      // Touching while the agent works (or while following) declines this
      // run; touching an idle canvas changes nothing.
      if (working || state.following || holding.size > 0) stopFollowing();
      refresh();
    },
    viewChanged() {
      if (fresh.length) refresh();
    },
    paged() {
      reset();
      host.halt();
      boxes = host.boxes();
      viewing = false;
      stopFollowing();
      refresh();
    },
    turned() {
      reset();
      boxes = host.boxes();
      refresh();
    },
    showing(on) {
      if (!on) {
        if (!viewing) return;
        viewing = false;
        request();
        return;
      }
      viewing = true;
      ended = false;
      gaveUp = false;
      cancelPending();
      releaseHolding();
      refresh();
    },
    goShown(camera) {
      if (!allowed || !viewing) return false;
      host.go(camera);
      return true;
    },
    mayShow: () => allowed && viewing,
    show() {
      viewing = false;
      allowed = true;
      ended = false;
      gaveUp = false;
      baseZoom = undefined;
      if (!working && stoppedAt !== undefined) {
        endLater();
        lingerUntil = host.now() + LINGER_MS;
      }
      request(true);
    },
    stop() {
      const was = stopFollowing();
      refresh();
      return was;
    },
    dismiss() {
      for (const key of fresh) seen.add(key);
      releaseHolding();
      refresh();
    },
    heldChanged: refresh,
    end(options = {}) {
      if (working || endFramed || !state.following || held()) return;
      endFramed = true;
      const area = union(fresh.flatMap((key) => (options.only?.(key) ?? true ? (boxes.get(key) ?? []) : [])));
      if (!area || contains(view(), area)) return;
      const zoom = host.camera().zoom;
      const min = Math.min(Math.max(host.minZoom, options.minZoom ?? host.minZoom), zoom);
      const screen = host.screen();
      const pad = Math.min(FRAME_PADDING, screen.w / 30);
      const fit = Math.min(screen.w / Math.max(1, area.w + (2 * pad) / zoom), screen.h / Math.max(1, area.h + (2 * pad) / zoom));
      const scale = Math.max(min, Math.min(zoom, fit));
      cancelPending();
      host.go(cameraFor({ x: area.x - pad / scale, y: area.y - pad / scale, w: area.w + (2 * pad) / scale, h: area.h + (2 * pad) / scale }, { min, max: zoom }, screen));
      refresh();
    },
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() {
      cancelPending();
      releaseHolding();
      cancelEnd?.();
      cancelLinger?.();
      listeners.clear();
    },
  };
}
