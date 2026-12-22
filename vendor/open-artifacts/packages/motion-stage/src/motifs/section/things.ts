import type { Kit } from '../../runtime/kit/index.ts';
import { TILE_ATTR } from '../draw/index.ts';
import { plainText } from './basics.ts';
import { rectCss } from './rects.ts';
import type { Rect } from './rects.ts';

/** A picture ready for the stage: its element and the size it is drawn at, before it is fitted to a place. */
export interface Thing {
  el: HTMLElement;
  w: number;
  h: number;
  /** A photo, which is cropped to its place round its focus unless it is kept whole. */
  photo: boolean;
  /** Words given where a picture goes: shown as bars. */
  words: string | null;
  /** The source it was made from, to make it again. */
  source: unknown;
}

const PICTURE = /^([^\s@<>]+\.(?:png|jpe?g|webp|gif|avif|svg))(?:@([\d.]+),([\d.]+))?$/i;

export interface ThingMaker {
  (source: unknown, options?: { whole?: boolean; inList?: boolean }): Thing;
}

/**
 * Makes things from what a film gives: a drawing or markup, an element, or a picture's asset name with its focus.
 * `host` is where markup is measured; `fail` and `said` report what cannot be shown.
 */
export function thingMaker(kit: Kit, host: HTMLElement, fail: (why: string) => never, who: string): ThingMaker {
  const measure = (el: HTMLElement): { w: number; h: number } => {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;left:0;top:0;visibility:hidden;pointer-events:none';
    probe.appendChild(el);
    host.appendChild(probe);
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    probe.remove();
    return { w, h };
  };
  const svgSize = (svg: SVGSVGElement): { w: number; h: number } => {
    const box = svg.viewBox.baseVal;
    if (box && box.width > 0 && box.height > 0) return { w: box.width, h: box.height };
    const w = parseFloat(svg.getAttribute('width') ?? '');
    const h = parseFloat(svg.getAttribute('height') ?? '');
    return w > 0 && h > 0 ? { w, h } : { w: 240, h: 240 };
  };
  const fromElement = (node: Element, source: unknown): Thing => {
    const el = node instanceof HTMLElement ? node : wrap(node);
    if (el.hasAttribute(TILE_ATTR)) return { el, w: 240, h: 240, photo: false, words: null, source };
    const svg = el instanceof HTMLDivElement && el.dataset['motifSvg'] === '1' ? el.firstElementChild : null;
    if (svg instanceof SVGSVGElement) return { el, ...svgSize(svg), photo: false, words: null, source };
    if (el instanceof HTMLImageElement) return { el, w: el.naturalWidth || 400, h: el.naturalHeight || 300, photo: true, words: null, source };
    const size = measure(el);
    return { el, w: size.w || 400, h: size.h || 300, photo: false, words: null, source };
  };
  const wrap = (node: Element): HTMLElement => {
    const box = document.createElement('div');
    box.dataset['motifSvg'] = node instanceof SVGSVGElement ? '1' : '';
    box.style.cssText = 'position:relative;width:100%;height:100%';
    if (node instanceof SVGSVGElement) {
      node.removeAttribute('width');
      node.removeAttribute('height');
      node.style.cssText += ';display:block;width:100%;height:100%;overflow:visible';
    }
    box.appendChild(node);
    return box;
  };
  return (source, options = {}) => {
    if (source instanceof Element) {
      const copy = source.isConnected ? source.cloneNode(true) : source;
      return fromElement(copy instanceof Element ? copy : source, source);
    }
    const text = String(source ?? '').trim();
    if (text.startsWith('<')) {
      const holder = document.createElement('template');
      holder.innerHTML = text;
      const nodes = [...holder.content.children];
      const only = nodes.length === 1 ? nodes[0] : null;
      if (only) return fromElement(only, source);
      const box = document.createElement('div');
      box.append(...nodes);
      return fromElement(box, source);
    }
    const asset = PICTURE.exec(text);
    if (asset && kit.assets.has(asset[1] ?? '')) {
      const name = asset[1] ?? '';
      const img = document.createElement('img');
      img.src = kit.assets.url(name);
      img.alt = '';
      img.draggable = false;
      img.dataset['motifPicture'] = name;
      const size = kit.assets.size(name);
      if (!size) console.error(`kit.motifs.${who}: has no size for ${name}: give its assets document its true w and h.`);
      const focus = asset[2] !== undefined ? `${Number(asset[2]) * 100}% ${Number(asset[3]) * 100}%` : null;
      const whole = options.whole === true || (focus === null && /\.(png|svg)$/i.test(name));
      img.style.cssText = `display:block;width:100%;height:100%;object-fit:${whole ? 'contain' : 'cover'};object-position:${focus ?? '50% 50%'}`;
      return { el: img, w: size?.w ?? 800, h: size?.h ?? 600, photo: !whole, words: null, source };
    }
    if (asset || /^\.[a-z][\w-]*$/i.test(text))
      fail(`${who} cannot show ${JSON.stringify(text.slice(0, 40))}: a picture is an asset's name with no spaces, its focus in shares ('team.jpg@0.4,0.3'), and a selector needs a screen.`);
    if (text === '') fail(`${who} got ${String(source).slice(0, 30)} where it takes markup, an element, a picture's asset name or words.`);
    const words = plainText(text);
    const el = document.createElement('div');
    el.dataset['motifWords'] = options.inList ? 'bars' : 'words';
    el.textContent = words;
    return { el, w: 400, h: 240, photo: false, words, source };
  };
}

/** Puts a thing in `place`, as large as fits (`contain`) or filling it (`cover`, for photos). */
export function setInto(thing: Thing, place: Rect, how: 'contain' | 'cover' = 'contain'): HTMLElement {
  const box = document.createElement('div');
  box.style.cssText = rectCss(place) + 'transform-origin:50% 50%;will-change:transform,opacity';
  if (thing.el instanceof HTMLImageElement || (how === 'cover' && thing.photo)) {
    if (thing.el instanceof HTMLImageElement && how === 'cover' && !thing.photo) thing.el.style.objectFit = 'contain';
    thing.el.style.width = '100%';
    thing.el.style.height = '100%';
    box.appendChild(thing.el);
    return box;
  }
  const k = Math.min(place.w / thing.w, place.h / thing.h);
  const inner = document.createElement('div');
  inner.style.cssText = `position:absolute;left:${((place.w - thing.w * k) / 2).toFixed(1)}px;top:${((place.h - thing.h * k) / 2).toFixed(1)}px;width:${thing.w}px;height:${thing.h}px;transform:scale(${k.toFixed(4)});transform-origin:0 0`;
  inner.appendChild(thing.el);
  box.appendChild(inner);
  return box;
}
