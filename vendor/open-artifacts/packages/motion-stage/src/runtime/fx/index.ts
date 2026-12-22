import { lighting } from './light/index.ts';
import { scriptGroup } from '../script-scope.ts';
import { adjustment, markEffect, tuneRevision } from '../kit/controls.ts';
import { film } from '../film.ts';
import { mixRgb, rgbaText, shadeRgb, toHex } from './color.ts';
import { readColor } from './css-color.ts';
import { curve } from './curve.ts';
import type { CurveTarget } from './curve.ts';
import { table, tables } from './tables.ts';
import { finish } from './finish.ts';
import { flatWorld, project } from './projection.ts';
import { Backdrop } from './backdrop.ts';
import { shader } from './shader.ts';
import type { FxHost } from './backdrop.ts';
import { GlPainter, probeGl } from './gl.ts';
import { field, tnoiseSource } from './field.ts';
import { makeNature } from './nature.ts';
import { hash, kick, noise, rng, spring } from './numbers.ts';
import { makePoster } from './poster/index.ts';
import type { Kit } from '../kit/index.ts';
import { newPace, liveScale, notePaint } from './pace.ts';
import type { PaceState } from './pace.ts';
import { bloomOver, coverBox, glowAt, grainOver, linear, makeLayer, radial, vignetteOver } from './paint.ts';
import type { Frame, Paintable } from './paint.ts';

/** What the stage gives the painted backdrops. */
export interface FxStage {
  filmTime(): number;
  reseed(seed: number): void;
  /** The stage's own ground, the flat color of a backdrop that names none. */
  ground(): string;
  /** The scale the stage is shown at. */
  fit(): number;
}

interface Installed {
  backdrops: Backdrop[];
  frame: number;
  pace: PaceState;
  playing: boolean;
  host: FxHost;
}

let installed: Installed | null = null;

/** The film's code calls on FX: it is given the painted backdrops and their helpers. */
export const namesFx = (texts: readonly string[]): boolean => texts.some((text) => /\bFX\b/.test(text));

/** The film's code makes an FX of its own: then it is left that one. */
export const ownsFx = (texts: readonly string[]): boolean => texts.some((text) => /\b(?:const|let|var|function|class)\s+FX\b/.test(text));

const asNumber = (v: unknown, otherwise: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : otherwise);
function springRate(): number {
  if (film.kit) markEffect(film.kit, '_ease');
  const value = film.kit ? adjustment(film.kit, '_ease') : 0;
  return 1 + value * (value < 0 ? 0.4 : 0.8);
}
const rgbOf = (css: unknown): readonly [number, number, number] => {
  const c = readColor(css);
  return [c[0], c[1], c[2]];
};
const blendOf = (v: unknown, otherwise: GlobalCompositeOperation): GlobalCompositeOperation => (typeof v === 'string' && v ? (v as GlobalCompositeOperation) : otherwise);

function frameOf(f: unknown): Frame {
  const get = (name: string): unknown => (f && typeof f === 'object' ? Reflect.get(f, name) : undefined);
  const W = asNumber(get('W'), 1920);
  const H = asNumber(get('H'), 1080);
  const px = asNumber(get('px'), 1);
  return { W, H, px, pw: asNumber(get('pw'), Math.round(W * px)), ph: asNumber(get('ph'), Math.round(H * px)), T: asNumber(get('T'), 0) };
}

function makeFx(state: Installed, stage: FxStage, flat: boolean): Record<string, unknown> {
  const posters = new WeakMap<object, Record<string, unknown>>();
  const fx: Record<string, unknown> = {
    ...state.host.lighting,
    rgb: rgbOf,
    world: flatWorld,
    finish: (kit: Kit, options?: Parameters<typeof finish>[2]) => finish(kit, stage.filmTime, options),
    table: flat ? () => () => null : table,
    tables: flat ? () => {} : tables,
    shader(w: number, h: number, body: string) {
      const painter = state.host.gl;
      if (!painter) return flatWorld().draw;
      return shader(painter, w, h, body);
    },
    tnoiseJS: field,
    TAU: Math.PI * 2,
    flat,
    mk: (w: number, h: number) => makeLayer(w, h),
    hex: (css: unknown) => toHex(readColor(css)),
    rgba: (css: unknown, a: unknown = 1) => rgbaText(rgbOf(css), asNumber(a, 1)),
    shade: (css: unknown, k: unknown) => toHex(shadeRgb(rgbOf(css), asNumber(k, 0))),
    mixHex: (a: unknown, b: unknown, k: unknown) => toHex(mixRgb(rgbOf(a), rgbOf(b), asNumber(k, 0))),
    lin: (c: Paintable, x0: number, y0: number, x1: number, y1: number, ...stops: unknown[]) => linear(c, x0, y0, x1, y1, stops),
    rad: (c: Paintable, x: number, y: number, r0: number, r1: number, ...stops: unknown[]) => radial(c, x, y, r0, r1, stops),
    glow: (c: Paintable, x: number, y: number, r: number, color: unknown, a: unknown = 1, blend?: unknown) =>
      glowAt(c, x, y, r, rgbOf(color), asNumber(a, 1), blendOf(blend, 'screen')),
    noise: (x: unknown, y: unknown = 0) => noise(asNumber(x, 0), asNumber(y, 0)),
    spring: (t: unknown, hz: unknown, damp: unknown) => spring(asNumber(t, 0) * springRate(), asNumber(hz, 3), asNumber(damp, 6)),
    kick: (t: unknown, hz: unknown, damp: unknown) => kick(asNumber(t, 0), asNumber(hz, 4), asNumber(damp, 8)),
    curve: (c: CurveTarget, points: unknown, close: unknown) => curve(c, Array.isArray(points) ? points : [], close === true),
    cover: (c: Paintable, picture: CanvasImageSource, w: number, h: number) => coverBox(c, picture, w, h),
    rng,
    hash: (n: unknown) => hash(asNumber(n, 0)),
    grain: (c: Paintable, f: unknown, a: unknown = 0.08, blend?: unknown) =>
      grainOver(c, frameOf(f), asNumber(a, 0.08) * (1 + Math.min(0, film.kit ? adjustment(film.kit, '_grain') : 0)), blendOf(blend, 'overlay')),
    vignette: (c: Paintable, f: unknown, a: unknown = 0.35, color: unknown = '#000000') =>
      vignetteOver(c, frameOf(f), asNumber(a, 0.35), rgbOf(color)),
    bloom: (c: Paintable, f: unknown, a: unknown = 0.35) => bloomOver(c, frameOf(f), asNumber(a, 0.35)),
    tnoise: (seed: unknown) => tnoiseSource(typeof seed === 'number' ? seed : NaN),
    nature: (kit: unknown, options?: unknown) =>
      makeNature({ W: kit && typeof kit === 'object' ? Reflect.get(kit, 'W') : undefined, H: kit && typeof kit === 'object' ? Reflect.get(kit, 'H') : undefined }, options, {
        hash,
        noise,
        canvas: (w, h) => makeLayer(w, h),
      }),
    backdrop(kit: unknown, options: unknown = {}) {
      const read = (from: unknown, name: string): unknown => (from && typeof from === 'object' ? Reflect.get(from, name) : undefined);
      const given = options && typeof options === 'object' ? options : {};
      const box = read(kit, 'stage');
      const into = read(given, 'into') ?? box;
      if (!(into instanceof HTMLElement)) throw new TypeError('FX.backdrop(kit, { into }) takes the element to paint under, such as the scene’s .ground');
      const made = new Backdrop(
        state.host,
        asNumber(read(kit, 'W'), 1920),
        asNumber(read(kit, 'H'), 1080),
        into,
        { flat: read(given, 'flat'), label: read(given, 'label'), class: read(given, 'class') },
        stage.ground(),
      );
      state.backdrops.push(made);
      return {
        el: made.canvas,
        world: (world: Parameters<typeof project>[2], view?: Record<string, unknown>, files?: unknown) =>
          project(made, state.host.frame, world, view, files),
        paint: (draw: unknown, how?: unknown) => made.paintStep(draw, how),
        thing: (name: unknown, how: unknown, draw?: unknown) => made.thingStep(name, how, draw),
        shader: (body: unknown) => made.shaderStep(body),
        grade: (values: unknown) => made.grade(values),
      };
    },
  };
  // One poster a film's kit: its sheets share their inks, joins and headline count.
  fx['poster'] = (kit: unknown) => {
    if (!isKit(kit)) throw new TypeError('FX.poster(kit) takes the film’s kit');
    let made = posters.get(kit);
    if (!made) {
      const backdrop = fx['backdrop'];
      made = makePoster(kit, {
        backdrop(on, options) {
          if (typeof backdrop !== 'function') throw new Error('FX.backdrop is missing');
          const given: unknown = Reflect.apply(backdrop, fx, [on, options]);
          const paint = given && typeof given === 'object' ? Reflect.get(given, 'paint') : undefined;
          const thing = given && typeof given === 'object' ? Reflect.get(given, 'thing') : undefined;
          if (typeof paint !== 'function' || typeof thing !== 'function') throw new Error('FX.backdrop gave no paint');
          return {
            paint: (draw) => Reflect.apply(paint, given, [draw]),
            thing: (name, how, draw) => Reflect.apply(thing, given, [name, how, draw]),
          };
        },
        hex: (css) => toHex(readColor(css)),
        rgba: (hex, a) => rgbaText(rgbOf(hex), a),
        kick: (t, hz, damp) => kick(t, hz, damp),
        reseed: stage.reseed,
      });
      posters.set(kit, made);
    }
    return made;
  };
  return fx;
}

const isKit = (v: unknown): v is Kit => typeof v === 'object' && v !== null && Reflect.get(v, 'stage') instanceof HTMLElement && typeof Reflect.get(v, 'h') === 'function';

/** Puts FX on the window for the film's code. Its WebGL is tried once, here. */
export function installFx(stage: FxStage): void {
  if (installed) return;
  const told = new Set<string>();
  const ids = new WeakMap<object, number>();
  let nextId = 0;
  const report = probeGl();
  const gl = report.can ? new GlPainter() : null;
  const state: Installed = {
    backdrops: [],
    frame: 0,
    pace: newPace(report.soft),
    playing: false,
    host: {
      lighting: lighting(
        () => state.frame,
        () => scriptGroup() + '/' + stage.ground() + '/' + (film.kit ? tuneRevision(film.kit) : 0),
      ),
      frame: () => state.frame,
      filmTime: stage.filmTime,
      reseed: stage.reseed,
      gl,
      keys: {
        idOf(thing) {
          let id = ids.get(thing);
          if (id === undefined) ids.set(thing, (id = ++nextId));
          return id;
        },
        stable: (thing) => thing instanceof HTMLImageElement || thing instanceof ImageBitmap,
      },
      tell(message) {
        if (told.has(message)) return;
        told.add(message);
        console.error(message);
      },
    },
  };
  installed = state;
  Reflect.set(window, 'FX', Object.freeze(makeFx(state, stage, !gl)));
  window.addEventListener('pagehide', () => gl?.release());
  fxStage = stage;
}

let fxStage: FxStage | null = null;

/** A new frame is being drawn: steps recorded from now on are this frame's, and every thing is hidden until drawn again. */
export function fxFrameBegins(): void {
  if (!installed) return;
  installed.frame++;
  for (const backdrop of installed.backdrops) backdrop.hideThings();
}

/** The backdrop canvas a painted thing is drawn on, with that thing alone on it; null for anything else. */
export function paintedAlone(el: Element): { canvas: HTMLCanvasElement; alone: HTMLCanvasElement | null } | null {
  if (!installed || !el.hasAttribute('data-film-thing')) return null;
  for (const backdrop of installed.backdrops) if (backdrop.holder.contains(el)) return { canvas: backdrop.canvas, alone: backdrop.thingAlone(el) };
  return null;
}

function paintAll(state: Installed, share: number, hold: boolean): void {
  for (const backdrop of state.backdrops) {
    if (!backdrop.canvas.isConnected) continue;
    backdrop.paint({ pw: Math.max(1, Math.round(backdrop.W * share)), ph: Math.max(1, Math.round(backdrop.H * share)), hold });
  }
}

/** Paints the backdrops at the size they are shown at, smaller while playing if painting is slow. */
export function fxPaintLive(playing: boolean, now: () => number): void {
  const state = installed;
  if (!state || !fxStage || state.backdrops.length === 0) return;
  state.playing = playing;
  const fit = fxStage.fit();
  const ratio = typeof devicePixelRatio === 'number' ? devicePixelRatio : 1;
  const pace = playing ? state.pace : newPace(false);
  const began = now();
  paintAll(state, liveScale(fit, ratio, pace), playing && state.pace.hold);
  if (playing) notePaint(state.pace, now() - began);
}

/** Paints the backdrops for a pulled frame, at its scale (never above the film's own size), shaders fresh. */
export function fxPaintAt(scale: number): void {
  const state = installed;
  if (!state) return;
  paintAll(state, Math.min(1, scale > 0 ? scale : 1), false);
}

/** The shown size changed: the moment on show is painted again at it. */
export function fxRepaint(now: () => number): void {
  if (installed) fxPaintLive(installed.playing, now);
}
