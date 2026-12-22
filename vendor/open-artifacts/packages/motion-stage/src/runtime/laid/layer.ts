import { FACE_SQUARE_ROUND, chord, lineDrawing } from '@openartifactsai/motion-core';
import {
  LAID_VIDEO_LEAD,
  faceSpotOf,
  isStrokeShape,
  laidAssetKind,
  laidSceneKey,
  planLaid,
  planWithTakes,
  type LaidBox,
  type LaidFace,
  type LaidPart,
  type LaidPlan,
  type LaidPoint,
  type LaidRecord,
  type PlacedLaid,
  type ResolvedLaidItem,
} from '@openartifactsai/motion-core';
import type { FilmPart } from '../../protocol.ts';
import { assetStore, mediaOffset } from '../assets.ts';
import { nudgedRate, RESEEK_SECONDS, warnOnce, watchVideo, type VideoMode } from '../video-sync.ts';

/**
 * The videos, photos and shapes a person laid over the film (`modules/laid.json`), drawn on the stage after each
 * render: two holders over the picture, the back one and the front one, under the captions. What shows depends only
 * on the played time, so exported frames and stills show the same as live play.
 */

export const PLACED_ATTRIBUTE = 'data-film-placed';
export const PLACED_ITEM_ATTRIBUTE = 'data-film-placed-item';
/** On the circle of a take's face: the id of the take's piece it starts with. */
export const TAKE_FACE_ATTRIBUTE = 'data-film-take-face';
export const isPlaced = (node: Node): boolean => node instanceof Element && node.hasAttribute(PLACED_ATTRIBUTE);

/** Played time and the stage's size, for drawing. */
export interface LaidLayer {
  draw(t: number, stage: HTMLElement): void;
  /** A record tried without a reload; `null` takes back to the one the film loaded with. */
  set(record: LaidRecord | null): void;
  /** Laid videos follow played time at their own speed: play, hold or settle on a frame. */
  sync(t: number, mode: VideoMode, quick: boolean, pace?: number): Promise<unknown> | null;
  readonly plan: LaidPlan;
}

export const laidParts = (parts: readonly FilmPart[]): LaidPart[] =>
  parts.map((part, index) => ({ key: laidSceneKey(part.key, index), start: part.p0, dur: part.dur, label: part.label }));

const IMPORTANT = (style: CSSStyleDeclaration, name: string, value: string): void => style.setProperty(name, value, 'important');

const HOLDER_STYLE: ReadonlyArray<[string, string]> = [
  ['position', 'absolute'],
  ['left', '0'],
  ['top', '0'],
  ['width', '100%'],
  ['height', '100%'],
  ['margin', '0'],
  ['padding', '0'],
  ['overflow', 'hidden'],
  ['pointer-events', 'none'],
  ['z-index', '2147483647'],
  ['transform', 'none'],
  ['filter', 'none'],
  ['opacity', '1'],
];

function holder(layer: 'back' | 'front'): HTMLDivElement {
  const div = document.createElement('div');
  div.setAttribute(PLACED_ATTRIBUTE, layer);
  for (const [name, value] of HOLDER_STYLE) IMPORTANT(div.style, name, value);
  return div;
}

/** What seating the holders reads of the stage's children: an element, or a stand-in for one. */
export interface SeatChild<N> {
  readonly parentNode: unknown;
  readonly nextElementSibling: N | null;
  readonly previousElementSibling: N | null;
  readonly classList: { contains(name: string): boolean };
}

export interface SeatStage<N> {
  readonly lastElementChild: N | null;
  insertBefore(node: N, before: N | null): unknown;
  querySelector(selector: string): N | null;
}

/**
 * Where the two holders stand among the stage's children: over the film's own picture and under the captions. While a
 * scene comes on they lie over the held picture of the one before, since laid things run across cuts; otherwise the
 * back one goes just under a person's titles and the front one just over them.
 */
export function seatHolders<N extends SeatChild<N>>(stage: SeatStage<N>, back: N, front: N): void {
  const put = (node: N, before: N | null): void => {
    if (node.parentNode !== stage || node.nextElementSibling !== before) stage.insertBefore(node, before);
  };
  const held = stage.querySelector(':scope > [data-film-held]');
  const title = stage.querySelector(':scope > [data-film-title]');
  if (held !== null) {
    let after = held.nextElementSibling;
    while (after === back || after === front) after = after.nextElementSibling;
    put(front, after);
    put(back, front);
    return;
  }
  if (title !== null) {
    put(back, title);
    put(front, title.nextElementSibling === front ? front.nextElementSibling : title.nextElementSibling);
    return;
  }
  let caption: N | null = null;
  for (let c = stage.lastElementChild; c !== null && caption === null; c = c.previousElementSibling) if (c.classList.contains('film-caption')) caption = c;
  put(front, caption);
  put(back, front);
}

/** A point on the edge of a `w` × `h` box, from its compass name. */
export function pointIn(point: LaidPoint, w: number, h: number): [number, number] {
  const x = point.includes('w') ? 0 : point.includes('e') ? w : w / 2;
  const y = point.includes('n') ? 0 : point.includes('s') ? h : h / 2;
  return [x, y];
}

function svgPart<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, number | string>): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

/** The colour an ink stands for: a palette role read off the stage, else white; a hex colour as it is. */
function inkColour(ink: string | undefined, stage: HTMLElement): string {
  if (ink === undefined) return '#ffffff';
  if (ink.startsWith('#')) return ink;
  const read = getComputedStyle(stage).getPropertyValue('--' + ink).trim();
  return read !== '' ? read : '#ffffff';
}

function drawShape(box: HTMLElement, item: ResolvedLaidItem, stage: HTMLElement, width: number, height: number): void {
  const colour = inkColour(item.ink, stage);
  const short = Math.min(width, height);
  const stroke = Math.max(1, (item.weight ?? 0.008) * short);
  IMPORTANT(box.style, 'opacity', String(item.alpha ?? 1));
  if (!isStrokeShape(item.shape)) {
    IMPORTANT(box.style, 'box-sizing', 'border-box');
    // Corners, like the stroke, are a share of the picture's short side.
    const radius = item.shape === 'oval' ? '50%' : `${(item.round ?? 0) * short}px`;
    IMPORTANT(box.style, 'border-radius', radius);
    if (item.outline) {
      IMPORTANT(box.style, 'border', `${stroke}px solid ${colour}`);
      IMPORTANT(box.style, 'background', 'transparent');
    } else {
      IMPORTANT(box.style, 'border', '0');
      IMPORTANT(box.style, 'background', colour);
    }
    box.replaceChildren();
    return;
  }
  const w = item.box.w * width;
  const h = item.box.h * height;
  const [a, b] = item.points ?? ['w', 'e'];
  const [x0, y0] = pointIn(a, w, h);
  const [x1, y1] = pointIn(b, w, h);
  const drawing = lineDrawing(chord({ x: x0, y: y0 }, { x: x1, y: y1 }, item.bend), item.shape === 'arrow', stroke);
  const svg = svgPart('svg', {
    viewBox: [0, 0, w, h].join(' '),
    width: w,
    height: h,
    style: 'position:absolute;left:0;top:0;overflow:visible',
  });
  svg.append(svgPart('path', { d: drawing.d, fill: 'none', stroke: colour, 'stroke-width': stroke, 'stroke-linecap': 'round' }));
  if (drawing.head) {
    svg.append(
      svgPart('polygon', {
        points: drawing.head,
        stroke: colour,
        fill: colour,
        'stroke-width': stroke / 4,
        'stroke-linejoin': 'round',
      }),
    );
  }
  IMPORTANT(box.style, 'background', 'transparent');
  IMPORTANT(box.style, 'border', '0');
  box.replaceChildren(svg);
}

interface Drawn {
  entry: PlacedLaid;
  box: HTMLDivElement;
  video: HTMLVideoElement | null;
  look: string;
}

/** Where a take's face circle sits on the picture, as fractions of its width and height. */
function faceBox(face: LaidFace, width: number, height: number): LaidBox {
  const spot = faceSpotOf(face, { width, height });
  const h = (spot.w * width) / height;
  return { x: spot.x - spot.w / 2, y: spot.y - h / 2, w: spot.w, h };
}

function placeBox(box: HTMLElement, item: ResolvedLaidItem, width: number, height: number): void {
  const { x, y, w, h } = item.face === undefined ? item.box : faceBox(item.face, width, height);
  IMPORTANT(box.style, 'position', 'absolute');
  IMPORTANT(box.style, 'left', `${x * 100}%`);
  IMPORTANT(box.style, 'top', `${y * 100}%`);
  IMPORTANT(box.style, 'width', `${w * 100}%`);
  IMPORTANT(box.style, 'height', `${h * 100}%`);
  IMPORTANT(box.style, 'margin', '0');
  IMPORTANT(box.style, 'padding', '0');
  IMPORTANT(box.style, 'overflow', isStrokeShape(item.shape) ? 'visible' : 'hidden');
}

function media(item: ResolvedLaidItem): { node: HTMLElement; video: HTMLVideoElement | null } {
  const fill = (node: HTMLElement): void => {
    for (const [name, value] of [
      ['position', 'absolute'],
      ['left', '0'],
      ['top', '0'],
      ['width', '100%'],
      ['height', '100%'],
      ['max-width', 'none'],
      ['margin', '0'],
      ['object-fit', item.fit],
    ] as const)
      IMPORTANT(node.style, name, value);
  };
  const url = item.asset === undefined ? '' : assetStore.url(item.asset);
  if (item.kind === 'photo') {
    const image = document.createElement('img');
    image.alt = '';
    image.decoding = 'sync';
    image.src = url;
    fill(image);
    return { node: image, video: null };
  }
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;
  fill(video);
  watchVideo(video);
  return { node: video, video };
}

const lookOf = (item: ResolvedLaidItem, width: number, height: number): string => JSON.stringify([item, width, height]);

/** Settles once the video shows the frame it was sought to, or after `ms`. */
function seekDone(video: HTMLVideoElement, ms: number): Promise<void> | null {
  if (video.error || (!video.seeking && video.readyState >= 2)) return null;
  return new Promise<void>((resolve) => {
    const events = ['seeked', 'loadeddata', 'error'];
    const done = (): void => {
      clearTimeout(timer);
      for (const name of events) video.removeEventListener(name, check);
      resolve();
    };
    const check = (): void => {
      if (video.error || (!video.seeking && video.readyState >= 2)) done();
    };
    const timer = setTimeout(done, ms);
    for (const name of events) video.addEventListener(name, check);
  });
}

export function makeLaidLayer(loaded: LaidRecord | null, parts: readonly FilmPart[], says: (text: string) => void = (text) => console.info(text)): LaidLayer {
  const laidPartsNow = laidParts(parts);
  const kindOf = (name: string) => (assetStore.has(name) ? laidAssetKind(assetStore.mime(name)) : null);
  const back = holder('back');
  const front = holder('front');
  const drawn = new Map<string, Drawn>();
  const none = (): LaidPlan => ({ shown: [], sounds: [], leftOut: [], end: 0 });
  let plan: LaidPlan = none();
  let told = '';

  const tell = (next: LaidPlan, record: LaidRecord): void => {
    const lines = next.leftOut.map(({ id, why }) => {
      const item = record.items.find((each) => each.id === id);
      const name = item?.name ?? item?.asset ?? id;
      return why === 'asset'
        ? `laid.json: ${name} is left out: its asset is missing or not a ${item?.kind === 'photo' ? 'picture' : 'video'}.`
        : why === 'scene'
          ? `laid.json: ${name} is left out: the scene it was laid on is gone or too short.`
          : `laid.json: ${name} is left out: at most 8 laid videos play, 2 at once.`;
    });
    const text = lines.join('\n');
    if (text !== '' && text !== told) says(text);
    told = text;
  };

  const take = (record: LaidRecord | null): void => {
    try {
      const next = record === null ? none() : planWithTakes(planLaid(record, laidPartsNow, kindOf), record, laidPartsNow);
      if (record !== null) tell(next, record);
      plan = next;
    } catch (error) {
      // A record that cannot be laid drops what was laid, never the film.
      plan = none();
      console.warn('laid.json could not be laid over the film: ' + String(error instanceof Error ? error.message : error));
    }
  };
  take(loaded);

  const visible = (entry: PlacedLaid, t: number): boolean => t >= entry.start && t < entry.end;

  return {
    get plan() {
      return plan;
    },
    set(record) {
      take(record ?? loaded);
    },
    draw(t, stage) {
      const width = stage.offsetWidth || 1;
      const height = stage.offsetHeight || 1;
      const wanted = new Set(plan.shown.map((entry) => entry.item.id));
      for (const [id, each] of drawn) {
        if (wanted.has(id)) continue;
        each.video?.pause();
        each.box.remove();
        drawn.delete(id);
      }
      // Topmost first in the plan: each holder is filled bottom up.
      const order: Record<'back' | 'front', HTMLDivElement[]> = { back: [], front: [] };
      for (const entry of [...plan.shown].reverse()) {
        const { item } = entry;
        let each = drawn.get(item.id);
        if (each !== undefined && (each.entry.item.kind !== item.kind || each.entry.item.asset !== item.asset)) {
          each.video?.pause();
          each.box.remove();
          drawn.delete(item.id);
          each = undefined;
        }
        if (each === undefined) {
          const box = document.createElement('div');
          if (item.face === undefined) box.setAttribute(PLACED_ITEM_ATTRIBUTE, item.id);
          else box.setAttribute(TAKE_FACE_ATTRIBUTE, item.id);
          let video: HTMLVideoElement | null = null;
          if (item.kind !== 'shape') {
            const made = media(item);
            box.appendChild(made.node);
            video = made.video;
          }
          each = { entry, box, video, look: '' };
          drawn.set(item.id, each);
        }
        each.entry = entry;
        const look = lookOf(item, width, height);
        if (each.look !== look) {
          each.look = look;
          placeBox(each.box, item, width, height);
          if (item.kind === 'shape') drawShape(each.box, item, stage, width, height);
          else {
            const node = each.box.firstElementChild;
            if (node instanceof HTMLElement) IMPORTANT(node.style, 'object-fit', item.fit);
            if (item.face !== undefined) {
              const side = faceBox(item.face, width, height).w * width;
              IMPORTANT(each.box.style, 'border-radius', item.face.shape === 'square' ? `${FACE_SQUARE_ROUND * side}px` : '50%');
              IMPORTANT(each.box.style, 'box-sizing', 'border-box');
              IMPORTANT(each.box.style, 'border', `${Math.max(1, 0.004 * Math.min(width, height))}px solid #ffffff`);
            } else if (item.circle === true) {
              const side = Math.min(item.box.w * width, item.box.h * height);
              IMPORTANT(each.box.style, 'border-radius', item.rounded === true ? `${FACE_SQUARE_ROUND * side}px` : '50%');
            }
          }
        }
        IMPORTANT(each.box.style, 'visibility', item.hidden !== true && visible(entry, t) ? 'visible' : 'hidden');
        order[item.layer].push(each.box);
      }
      for (const [layer, list] of [
        [back, order.back],
        [front, order.front],
      ] as const) {
        list.forEach((box, index) => {
          if (layer.children[index] !== box) layer.insertBefore(box, layer.children[index] ?? null);
        });
      }
      if (plan.shown.length === 0) {
        back.remove();
        front.remove();
      } else seatHolders<Element>(stage, back, front);
    },
    sync(t, mode, quick, pace = 1) {
      const waits: Promise<void>[] = [];
      for (const each of drawn.values()) {
        const video = each.video;
        if (video === null) continue;
        const { entry } = each;
        video.muted = true;
        if (video.error) continue;
        const on = t >= entry.start - LAID_VIDEO_LEAD && t < entry.end;
        const length = video.duration;
        let second = Math.max(0, entry.item.from + Math.max(0, t - entry.start) - mediaOffset(entry.item.asset ?? ''));
        if (length > 0 && Number.isFinite(length)) second = Math.min(second, length - 0.001);
        second += 0.0005;
        if (mode === 'play' && on && t >= entry.start) {
          const steady = !video.paused && !video.seeking && video.readyState >= 3;
          const drift = second - video.currentTime;
          const rate = nudgedRate(steady ? drift : 0, pace);
          if (Math.abs(video.playbackRate - rate) > 1e-4) video.playbackRate = rate;
          if ((video.paused || steady) && Math.abs(drift) > RESEEK_SECONDS) video.currentTime = second;
          if (video.paused)
            video.play().catch((error: unknown) => {
              const name = error instanceof Error ? error.name : String(error);
              if (name !== 'AbortError') warnOnce(video, 'play', 'laid on the film could not play: ' + name);
            });
          continue;
        }
        if (!video.paused) video.pause();
        if (!on) continue;
        if (Math.abs(video.currentTime - second) > 0.5 / 60) video.currentTime = second;
        if (mode === 'frame') {
          const wait = seekDone(video, quick ? 250 : 4000);
          if (wait) waits.push(wait);
        }
      }
      return waits.length > 0 ? Promise.all(waits) : null;
    },
  };
}
