import { drawingKey } from '@openartifactsai/motion-core';
import { mapFor, type MapFactory } from '../maps/index.ts';
import { stageGround } from '../drawings/perspective.ts';
import { light, depth } from '../drawings/illumination.ts';
import { room } from '../drawings/interior.ts';
import { air } from '../drawings/atmosphere.ts';
import { follow, trail } from '../drawings/streamer.ts';
import { drawingTools, type DrawingTools } from '../drawings/index.ts';
import { assetStore, assetUrl, mediaOffset, needsOriginal } from '../assets.ts';
import type { AssetStore } from '../assets.ts';
import { fontFamilies } from '../fonts.ts';
import type { StackName } from '../fonts.ts';
import { findModule, injectScript, moduleNames } from '../modules.ts';
import { plateStats, raster } from '../snapshot/plate.ts';
import type { PlateOptions } from '../snapshot/plate.ts';
import { builtStage } from '../stage.ts';
import { stageSize } from '../stage-size.ts';
import { videoSeeks, watchVideo } from '../video-sync.ts';
import { clipAttributes, noteClip, noteSeek, prepareClip } from '../clips.ts';
import { makeAnimation, seekAnimation } from '../anim/index.ts';
import type { AnimationCanvas, AnimFileOptions } from '../anim/index.ts';
import { animal } from '../figures/animal.ts';
import { people } from '../figures/person.ts';
import { activeScene, parameters, type SceneParameters } from './controls.ts';
import { moves } from '../moves/index.ts';
import { look, stills } from '../cards/index.ts';
import { Camera } from './camera.ts';
import { chip, show, spotlight } from './chip.ts';
import type { ChipOptions, ShowOptions, SpotlightOptions } from './chip.ts';
import { count } from './count.ts';
import { film } from '../film.ts';
import { filmTime } from '../determinism.ts';
import { makeHitReader } from './hits.ts';
import type { Landing } from './hits.ts';
import type { CountOptions } from './count.ts';
import { CURSORS, Cursor, cursorElement } from './cursor.ts';
import { el, h } from './dom.ts';
import { camrect, center, phraseCamRect, phraseRect, srect } from './geometry.ts';
import type { StageRect } from './geometry.ts';
import { Marks } from './marks.ts';
import * as math from './math.ts';
import { cutPaper, polyLerp, polyStr } from './paper.ts';
import { rng, vnoise } from './random.ts';
import { TextFx } from './text-fx.ts';
import { esc, streamed, typist } from './typing.ts';
import type { Typist } from './typing.ts';

export const KIT_VERSION = 2;

export interface VideoOptions {
  loop?: boolean;
  /** Film seconds at which the clip comes on (in a scene, from the scene's beginning). */
  start?: number;
  /** The clip's own second it starts from. */
  from?: number;
  /** Film seconds it plays for; by default to its end. */
  dur?: number;
  /** Its seconds per film second, 0.25 to 4. */
  speed?: number;
  /** Its own sound plays too (a level from 0 to 1, or true for 1), to its scene's end at most. */
  sound?: boolean | number;
  /** What is said in it, `at` a second of the clip: shown over the film like the narration's captions. */
  captions?: ReadonlyArray<{ at: number; dur: number; text: string }>;
  /** The language its words are in, as a tag like "es"; its captions say so. */
  lang?: string;
  class?: string;
  style?: string;
}

/** Every key press a typist made, in film seconds: the score's ticks follow them. */
const typingTimes: number[] = [];

/**
 * The cut's whole world. A film made of scenes adds `scene`, `scenes`, `score` and `narration` (scenes/install.ts);
 * each scene sees a copy of it on its own clock and in its own box.
 */
export interface Kit extends SceneParameters {
  version: number;
  look: typeof look;
  stills: typeof stills;
  readonly W: number;
  readonly start?: number;
  readonly dur?: number;
  move: ReturnType<typeof moves>;
  person: ReturnType<typeof people>;
  animal: typeof animal;
  readonly map: MapFactory;
  ground(options?: Parameters<typeof stageGround>[0]): ReturnType<typeof stageGround>;
  light: typeof light;
  depth: typeof depth;
  room: typeof room;
  air: typeof air;
  follow: typeof follow;
  trail: typeof trail;
  readonly thing: DrawingTools;
  readonly paint: DrawingTools['paint'];
  readonly weigh: DrawingTools['weigh'];
  from(group: string, original: string): void;
  readonly H: number;
  readonly stage: HTMLElement;
  readonly fx: CanvasRenderingContext2D;
  readonly fxCanvas: HTMLCanvasElement;
  el: typeof el;
  h: typeof h;
  esc: typeof esc;
  css(text: string): HTMLStyleElement;
  module(name: string): string | null;
  json(name: string): unknown;
  exec(name: string): void;
  modules(): string[];
  assets: AssetStore;
  cursors: typeof CURSORS;
  fonts: Record<StackName, string>;
  typing: { times: number[] };
  clamp01: typeof math.clamp01;
  clamp: typeof math.clamp;
  seg: typeof math.seg;
  lerp: typeof math.lerp;
  eo: typeof math.eo;
  ei: typeof math.ei;
  eio: typeof math.eio;
  eoq: typeof math.eoq;
  eox: typeof math.eox;
  eob: typeof math.eob;
  spring: typeof math.spring;
  step: typeof math.step;
  pulse: typeof math.pulse;
  smoothstep: typeof math.smoothstep;
  breathe: typeof math.breathe;
  rng: typeof rng;
  vnoise: typeof vnoise;
  typist(text: string, start: number, cps: number, seed?: number): Typist;
  streamed: typeof streamed;
  srect: typeof srect;
  center: typeof center;
  camrect: typeof camrect;
  phraseRect: typeof phraseRect;
  phraseCamRect: typeof phraseCamRect;
  Camera: typeof Camera;
  Cursor: typeof Cursor;
  Marks: typeof Marks;
  TextFx: typeof TextFx;
  cutPaper: typeof cutPaper;
  polyLerp: typeof polyLerp;
  polyStr: typeof polyStr;
  video(source: string, options?: VideoOptions): HTMLVideoElement;
  /** An animation file of theirs on a see-through canvas that keeps time as a clip does. */
  animFile(name: string, options?: AnimFileOptions): AnimationCanvas;
  /** Shows second `s` of a clip or an animation in this frame. */
  seek(media: HTMLVideoElement | HTMLCanvasElement, second: number): void;
  count(el: Element, t: number, t0: number, t1: number, options?: CountOptions): string;
  cursor(glyph?: string): Cursor;
  svgLayer(): SVGSVGElement;
  chip(text: string, options?: ChipOptions): HTMLElement;
  show(node: HTMLElement, t: number, tIn: number, tOut?: number | null, options?: ShowOptions): number;
  spotlight(rect: StageRect | null, amount: number, options?: SpotlightOptions): void;
  raster(html: string | Node, options?: PlateOptions): Promise<HTMLCanvasElement>;
  plateStats(): { count: number; bytes: number };
  /** The score's drum hits in this kit's seconds: `'kick'`, `'snare'`, `'crash'`, `'all'`, or `{ on, min, from, to }`. */
  hits(options?: unknown): number[];
  /** 1 on a hit, falling to 0 over `decay` (0.2 s). */
  bounce(t: number, options?: unknown): number;
  /** A landing on the hit at `at`: scale `s` and opacity `o`. */
  slam(t: number, at: unknown, options?: unknown): Landing;
}

/**
 * Film seconds per played second in the scene on show: a person's length for it, or in a scene a person split, the
 * fastest of its pieces, so a bounce keeps the same hits on both sides of a piece's edge.
 */
function sceneRate(): number {
  const parts = film.clock?.parts ?? [];
  const now = filmTime();
  let current: (typeof parts)[number] | undefined;
  for (const part of parts) if (part.a0 <= now) current = part;
  const split = current?.split;
  if (!split) return film.rate;
  return parts.reduce((most, part) => (part.split?.of === split.of && part.dur > 0 ? Math.max(most, part.nat / part.dur) : most), film.rate);
}

const hitReader = makeHitReader({ score: () => film.score, scored: () => film.scored, rate: sceneRate });

export const typingClock = (): number[] => typingTimes;

/** Inserted just under the fx canvas, which stays on top of everything the film adds. */
function beneathFx(node: Node): void {
  const { stage, fxCanvas } = builtStage();
  stage.insertBefore(node, fxCanvas.parentNode === stage ? fxCanvas : null);
}

export function makeKit(): Kit {
  let drawings: DrawingTools | undefined;
  const kit: Kit = {
    version: KIT_VERSION,
    look,
    stills,
    move: moves(),
    person: people(() => activeScene(kit)),
    animal,
    get map() {
      return mapFor(this);
    },
    ground(options) {
      return stageGround(options, stageSize.width, stageSize.height);
    },
    light,
    depth,
    room,
    air,
    follow,
    trail,
    get thing() {
      if (!drawings) {
        const scenes = moduleNames()
          .filter((n) => n.startsWith('scene'))
          .map((name) => ({ name, text: findModule(name)?.text ?? '' }));
        drawings = drawingTools(drawingKey(scenes), stageSize.width, stageSize.height);
      }
      return drawings;
    },
    get paint() {
      return this.thing.paint;
    },
    get weigh() {
      return this.thing.weigh;
    },
    // Read with the scene header, before shared code runs.
    from() {},
    get W() {
      return stageSize.width;
    },
    get H() {
      return stageSize.height;
    },
    get stage() {
      return builtStage().stage;
    },
    get fx() {
      return builtStage().fx;
    },
    get fxCanvas() {
      return builtStage().fxCanvas;
    },
    el,
    h,
    esc,
    css(text) {
      const style = el('style', { text: String(text) });
      beneathFx(style);
      return style as HTMLStyleElement;
    },
    module: (name) => findModule(String(name))?.text ?? null,
    json(name) {
      const text = kit.module(name);
      if (text === null) return null;
      try {
        return JSON.parse(text) as unknown;
      } catch (error) {
        console.error('kit.json(' + name + '): ' + (error instanceof Error ? error.message : String(error)));
        return null;
      }
    },
    exec(name) {
      const module = findModule(String(name));
      if (!module) {
        console.error('kit.exec: no module ' + name);
        return;
      }
      injectScript(module.text, 'module ' + name);
    },
    modules: moduleNames,
    assets: assetStore,
    cursors: CURSORS,
    fonts: fontFamilies,
    typing: { times: typingTimes },
    ...math,
    ...parameters(() => kit),
    rng,
    vnoise,
    typist: (text, start, cps, seed) => typist(text, start, cps, seed, typingTimes),
    streamed,
    srect,
    center,
    camrect,
    phraseRect,
    phraseCamRect,
    Camera,
    Cursor,
    Marks,
    TextFx,
    cutPaper,
    polyLerp,
    polyStr,
    // A muted clip the stage keeps at its second from + (t − start) × speed for dur film seconds (looped if asked), playing with
    // the transport; kit.seek shows an exact second instead. Its sound, when asked for, is played by the host (clips.ts).
    video(source, options = {}) {
      const video = el('video', {
        muted: true,
        playsInline: true,
        preload: 'auto',
        loop: !!options.loop,
        attrs: clipAttributes(options),
        class: options.class,
        style: options.style,
      });
      if (!(video instanceof HTMLVideoElement)) throw new Error('kit.video: no video element');
      prepareClip(video);
      let src = String(source || '');
      if (needsOriginal(src)) {
        video.dataset.unlinked = src;
        video.style.backgroundColor = '#242424';
        return video;
      }
      const asset = assetUrl(src);
      noteClip(video, asset !== null ? src : null, options.sound, options.captions, options.lang);
      if (asset !== null) {
        const offset = mediaOffset(src);
        if (offset) video.dataset.previewStart = String(offset);
        src = asset;
      } else if (!/[:/]/.test(src)) console.error('kit.video: no asset ' + src);
      watchVideo(video);
      video.src = src;
      return video;
    },
    animFile: makeAnimation,
    seek(video, second) {
      if (!isFinite(second) || seekAnimation(video, Number(second))) return;
      if (!(video instanceof HTMLVideoElement)) return;
      videoSeeks.set(video, Number(second));
      noteSeek(video);
    },
    count,
    cursor(glyph) {
      const node = cursorElement(glyph);
      beneathFx(node);
      return new Cursor(node);
    },
    svgLayer() {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', String(stageSize.width));
      svg.setAttribute('height', String(stageSize.height));
      svg.setAttribute('viewBox', `0 0 ${stageSize.width} ${stageSize.height}`);
      svg.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;overflow:visible';
      beneathFx(svg);
      return svg;
    },
    chip(text, options) {
      const node = chip(text, options);
      beneathFx(node);
      return node;
    },
    show,
    spotlight: (rect, amount, options) => spotlight(builtStage().fx, rect, amount, options),
    raster,
    plateStats,
    hits(options) {
      return hitReader.hits(this, options);
    },
    bounce(t, options) {
      return hitReader.bounce(this, t, options);
    },
    slam(t, at, options) {
      return hitReader.slam(this, t, at, options);
    },
  };
  return kit;
}
