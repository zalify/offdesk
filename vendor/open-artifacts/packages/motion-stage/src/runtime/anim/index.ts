/**
 * `kit.animFile(name, options)`: an animation file of the person's, drawn on a canvas that keeps time as a clip does.
 * The player is a separate script the page hands the stage only when a film's code names `animFile`; without it,
 * each call gives an empty canvas and says once that nothing is drawn.
 */

import { assetData } from '../assets.ts';
import { givenSpeed } from '../clips.ts';
import { film } from '../film.ts';
import { readColor } from '../fx/css-color.ts';
import { el } from '../kit/dom.ts';
import { injectScript } from '../modules.ts';
import { isPlainObject, readSwap } from '../recolor.ts';
import { replaceMaskDrawing } from './masks.ts';
import type { PropertyFactory } from './masks.ts';
import { ANIMATION_BUDGET, readAnimationFile, RefusedAnimation } from './prepare.ts';
import type { AnimationFile } from './prepare.ts';
import { ANIMATION_PLAYER_GLOBAL } from './names.ts';
import { repaint, type CanvasAnimation } from './repaint.ts';
import { forgetAnimationPicture } from './pictures.ts';
import { swapAnimationColors } from './swap.ts';
import type { SwapTarget } from './swap.ts';

const ANIMATION_MIME = 'application/json';
/** Pixels per CSS pixel, and the longest side a canvas gets. */
const SHARPNESS = 1.5;
const MOST_SIDE = 2048;
/** Every track matte draws through two offscreen buffers of the canvas's size: their pixels together stay under this. */
const MATTE_PIXELS = 32_000_000;

export interface AnimFileOptions {
  w?: number;
  h?: number;
  /** Film seconds at which it starts (in a scene, from the scene's beginning). */
  start?: number;
  /** Its own second to start from. */
  from?: number;
  /** Film seconds it plays for; by default to its end, where it holds its last frame. */
  dur?: number;
  loop?: boolean;
  /** Its seconds per film second, 0.25 to 4. */
  speed?: number;
  /** Up to eight of its own colors (`'rrggbb'`) as a CSS color or `'none'`. */
  swap?: unknown;
  /** What it shows, for a screen reader; by default its name in words. */
  label?: string;
  class?: string;
  style?: string | Partial<CSSStyleDeclaration>;
}

export type AnimationCanvas = HTMLCanvasElement & { seconds: number };

interface PlayerAnimation extends CanvasAnimation {
  isLoaded: boolean;
  goToAndStop(frame: number, isFrame: boolean): void;
  addEventListener(name: string, listener: (event: unknown) => void): void;
  renderer: CanvasAnimation['renderer'] & { elements?: unknown[] };
}
interface AnimationPlayer {
  loadAnimation(params: {
    renderer: 'canvas';
    autoplay: false;
    loop: false;
    animationData: unknown;
    rendererSettings: { context: CanvasRenderingContext2D; dpr: number; preserveAspectRatio: string; clearCanvas: boolean; runExpressions: false };
  }): PlayerAnimation;
  __getFactory?: (name: string) => unknown;
}

interface Playing {
  canvas: AnimationCanvas;
  name: string;
  file: AnimationFile;
  data: string;
  start: number;
  from: number;
  span: number;
  speed: number;
  loop: boolean;
  animation: PlayerAnimation | null;
  /** The frame on the canvas, or -1. */
  frame: number;
  broken: boolean;
}

let player: AnimationPlayer | null = null;
let toldNoPlayer = false;
let toldLate = false;
const files = new Map<string, AnimationFile | null>();
const playing = new Map<HTMLCanvasElement, Playing>();
const sought = new Set<Playing>();

const say = (name: string, words: string): void => console.error('kit.animFile: ' + name + ' ' + words);
const reason = (error: unknown): string => String(error instanceof Error ? error.message : error).slice(0, 200);

/** Runs the player script the page sent and keeps the player it leaves; with none, animations draw nothing. */
export function installAnimationPlayer(script: string | null): void {
  if (script === null || player) return;
  // The player starts a timer that looks for elements to animate by their class: the film's own elements are not its.
  const timer = window.setInterval;
  window.setInterval = (() => 0) as unknown as typeof window.setInterval;
  try {
    injectScript(script, 'animation player');
  } finally {
    window.setInterval = timer;
  }
  const left: unknown = Reflect.get(window, ANIMATION_PLAYER_GLOBAL);
  Reflect.deleteProperty(window, ANIMATION_PLAYER_GLOBAL);
  if (typeof left === 'object' && left !== null && typeof Reflect.get(left, 'loadAnimation') === 'function') player = left as AnimationPlayer;
  else console.error('kit.animFile could not start: its player did not load');
}

function readFile(name: string): AnimationFile | null {
  const asset = assetData(name);
  if (!asset || asset.mime !== ANIMATION_MIME || !asset.bytes) {
    say(name, 'is no asset of this film with mime application/json, or did not load here, so nothing is drawn in its place');
    return null;
  }
  if (files.has(name)) return files.get(name) ?? null;
  let file: AnimationFile | null = null;
  try {
    if (asset.bytes.byteLength > ANIMATION_BUDGET.bytes) throw new RefusedAnimation('it is over ' + ANIMATION_BUDGET.bytes / 1048576 + ' MB');
    file = readAnimationFile(new TextDecoder().decode(asset.bytes));
    if (file.leftOut.length > 0) say(name, "plays without what Motion can't draw: " + file.leftOut.join(', ') + '. Look at it before you keep it');
  } catch (error) {
    say(name, "can't play: " + reason(error));
  }
  files.set(name, file);
  return file;
}

function readTargets(name: string, given: unknown): Map<string, SwapTarget> | null {
  if (given === undefined || given === null) return null;
  if (!isPlainObject(given)) {
    say(name, 'takes swap as {"rrggbb": a CSS color or "none"}, so it keeps its own colors');
    return null;
  }
  const read = readSwap(given, (css) => {
    const [r, g, b, a] = readColor(css);
    return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`;
  });
  if (read.refused.length > 0) say(name, 'takes up to 8 of its own colors in swap, each as "rrggbb": a CSS color or "none", so these change nothing: ' + read.refused.join(', '));
  const targets = new Map<string, SwapTarget>();
  for (const [hex, css] of read.swap) targets.set(hex, { rgba: readColor(css), css });
  return targets.size > 0 ? targets : null;
}

function fail(entry: Playing, error: unknown): void {
  if (entry.broken) return;
  entry.broken = true;
  forgetAnimationPicture(entry.canvas);
  entry.canvas.width = entry.canvas.width;
  say(entry.name, 'stopped drawing: ' + reason(error));
}

function load(entry: Playing): void {
  if (!player) return;
  try {
    const animation = player.loadAnimation({
      renderer: 'canvas',
      autoplay: false,
      loop: false,
      animationData: JSON.parse(entry.data),
      rendererSettings: { context: entry.canvas.getContext('2d')!, dpr: 1, preserveAspectRatio: 'none', clearCanvas: true, runExpressions: false },
    });
    if (!animation.isLoaded) throw new Error('the player could not read it');
    entry.animation = animation;
    const factory = player.__getFactory?.('propertyFactory') as PropertyFactory | undefined;
    replaceMaskDrawing(animation.renderer.elements ?? [], factory ?? null);
    animation.addEventListener('error', (event) => fail(entry, event));
    entry.frame = -1;
    repaint(animation);
  } catch (error) {
    fail(entry, error);
  }
}

/** Shows the animation's own second `second`: looped, or held at its last frame. */
function showSecond(entry: Playing, second: number): void {
  const { fps, frames } = entry.file;
  const raw = Math.max(0, second) * fps + 0.0001;
  const frame = entry.loop ? raw % frames : Math.min(raw, frames - 1);
  if (entry.broken || !entry.animation || frame === entry.frame) return;
  entry.frame = frame;
  try {
    entry.animation.goToAndStop(frame, true);
    if (entry.animation.renderer.globalData?._mdf !== false) forgetAnimationPicture(entry.canvas);
  } catch (error) {
    fail(entry, error);
  }
}

const positive = (value: unknown): number | null => (Number(value) > 0 ? Number(value) : null);

export function makeAnimation(source: unknown, options: AnimFileOptions = {}): AnimationCanvas {
  const name = String(source);
  const late = film.loaded;
  if (late && !toldLate) {
    toldLate = true;
    say(name, 'was made after the film loaded, so it is not drawn. Make it in init');
  }
  if (!player && !toldNoPlayer) {
    toldNoPlayer = true;
    console.warn('kit.animFile is switched off here, or did not load, so its animations are not drawn.');
  }
  const file = late || !player ? null : readFile(name);
  const aspect = file ? file.height / file.width : 1;
  const width = positive(options.w) ?? (positive(options.h) !== null ? (positive(options.h) ?? 0) / aspect : 400);
  const height = width * aspect;
  let density = Math.min(SHARPNESS, MOST_SIDE / Math.max(width, height));
  if (file && file.mattes > 0) density = Math.min(density, Math.sqrt(MATTE_PIXELS / (2 * file.mattes * width * height)));
  const label = options.label ?? name.replace(/\.json$/i, '').replace(/[-_]+/g, ' ');
  const extraStyle = typeof options.style === 'string' ? options.style : '';
  const pixels = (side: number): number => (file === null ? 1 : Math.max(1, Math.round(side * density)));
  const canvas = el('canvas', {
    class: options.class,
    attrs: { role: 'img', 'aria-label': String(label) },
    style: `display:block;width:${width}px;height:${height}px;${extraStyle}`,
  }) as AnimationCanvas;
  if (typeof options.style === 'object' && options.style !== null) Object.assign(canvas.style, options.style);
  Object.assign(canvas, { width: pixels(width), height: pixels(height), seconds: file === null ? 0 : file.frames / file.fps });
  if (file === null) return canvas;

  let data = file.data;
  const targets = readTargets(name, options.swap);
  if (targets) {
    data = structuredClone(file.data);
    const { found, kept } = swapAnimationColors(data, targets);
    const missed = [...targets.keys()].filter((hex) => !found.has(hex));
    if (missed.length > 0) say(name, 'has no ' + missed.join(', ') + ', so swap changes nothing there');
    if (kept.size > 0) say(name, 'keeps ' + [...kept].join(', ') + " where it can't turn partly see-through: in letters, or in a shape whose color and opacity both change");
  }
  const entry: Playing = {
    canvas,
    name,
    file,
    data: JSON.stringify(data),
    start: Number(options.start) || 0,
    from: Math.max(0, Number(options.from) || 0),
    span: positive(options.dur) ?? Infinity,
    speed: givenSpeed(options.speed, 'kit.animFile'),
    loop: !!options.loop,
    animation: null,
    frame: -1,
    broken: false,
  };
  forgetAnimationPicture(canvas);
  load(entry);
  canvas.addEventListener('contextrestored', () => {
    if (entry.broken || !entry.animation) return;
    forgetAnimationPicture(canvas);
    try {
      repaint(entry.animation);
    } catch (error) {
      fail(entry, error);
    }
  });
  showSecond(entry, entry.from);
  playing.set(canvas, entry);
  return canvas;
}

/** `kit.seek(canvas, s)` on an animation: it shows second `s` for this frame. false: not an animation's canvas. */
export function seekAnimation(target: unknown, second: number): boolean {
  const entry = target instanceof HTMLCanvasElement ? playing.get(target) : undefined;
  if (!entry) return false;
  sought.add(entry);
  showSecond(entry, second);
  return true;
}

/** A new frame begins: last frame's seeks no longer hold. */
export function animationsFrameBegins(): void {
  sought.clear();
}

/** After the film draws film second `t`: every animation on the stage it did not seek shows its second then. */
export function drawAnimations(t: number): void {
  for (const entry of playing.values()) {
    if (sought.has(entry) || !entry.canvas.isConnected) continue;
    showSecond(entry, entry.from + Math.min(Math.max(t - entry.start, 0), entry.span) * entry.speed);
  }
}

/** An animation's canvas as a PNG data URL for a snapshot, encoded once per frame shown. null: not an animation's. */
