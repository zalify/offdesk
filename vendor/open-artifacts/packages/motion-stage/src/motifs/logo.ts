import type { Kit } from '../runtime/kit/index.ts';
import { color, finite, settings } from './stage.ts';

/** A brand's logo for the stage: their picture or SVG, still and whole, or their name in words. */
export interface Logo {
  el: HTMLElement;
  w: number;
  h: number;
  /** The name in words, set in the film's display face. */
  words: string | null;
  /** A picture or SVG of theirs. */
  picture: boolean;
}

const ANIMATING_TAGS = new Set(['animate', 'animatetransform', 'animatemotion', 'animatecolor', 'set']);
/** Whether SVG markup moves on its own: an SVG animation element, or CSS keyframes or an animation property. */
const moves = (svg: string): boolean =>
  [...svg.matchAll(/<([a-z]+)\b/gi)].some((m) => ANIMATING_TAGS.has((m[1] ?? '').toLowerCase())) ||
  svg.includes('@keyframes') ||
  /animation(?:-name)?\s*:/i.test(svg);

export function makeLogo(kit: Kit, given: unknown, who: string): Logo {
  const fail = (why: string): never => {
    throw new Error(`kit.${who}: ${why}`);
  };
  if (given === undefined || given === null || given === '') fail('no logo was given. Pass { logo }: an asset\'s name, SVG markup, a data:image URL, an element, or the brand\'s name in words.');
  if (given instanceof Element) {
    const el = document.createElement('div');
    el.appendChild(given.isConnected ? given.cloneNode(true) : given);
    return { el, w: 600, h: 240, words: null, picture: true };
  }
  if (typeof given !== 'string') return fail(`the logo must be an element or a string (an asset's name, SVG markup, a data:image URL or the brand's name in words), not ${typeof given}.`);
  const s = given.trim();
  if (s.startsWith('<')) {
    const parsed = new DOMParser().parseFromString(s, 'image/svg+xml');
    const svg = parsed.documentElement;
    if (parsed.getElementsByTagName('parsererror').length > 0 || svg.localName !== 'svg') fail("the logo's SVG is not well-formed, so it can't be drawn. Write & as &amp; and close every tag.");
    for (const moving of [...svg.querySelectorAll('animate, animateTransform, animateMotion, animateColor, set')]) moving.remove();
    if (moves(svg.outerHTML)) for (const style of [...svg.querySelectorAll('style')]) style.textContent = (style.textContent ?? '').replace(/@keyframes[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '').replace(/animation(-name)?\s*:[^;}]*;?/g, '');
    const box = svg.getAttribute('viewBox')?.split(/[\s,]+/).map(Number) ?? [];
    const w = box[2] && box[2] > 0 ? box[2] : parseFloat(svg.getAttribute('width') ?? '') || 600;
    const h = box[3] && box[3] > 0 ? box[3] : parseFloat(svg.getAttribute('height') ?? '') || 240;
    const node = document.importNode(svg, true);
    node.removeAttribute('width');
    node.removeAttribute('height');
    node.setAttribute('style', 'display:block;width:100%;height:100%');
    const el = document.createElement('div');
    el.appendChild(node);
    return { el, w, h, words: null, picture: true };
  }
  if (/^data:image\//i.test(s) || kit.assets.has(s)) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = s.startsWith('data:') ? s : kit.assets.url(s);
    img.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain';
    const size = s.startsWith('data:') ? null : kit.assets.size(s);
    const el = document.createElement('div');
    el.appendChild(img);
    return { el, w: size?.w ?? 600, h: size?.h ?? 240, words: null, picture: true };
  }
  if (/\.(png|jpe?g|webp|gif|svg|avif)$/i.test(s) && !/\s/.test(s)) {
    console.error(`kit.${who}: no asset is named ${JSON.stringify(s.slice(0, 40))}, so no logo is shown. Use the exact name of an assets document, or give the SVG markup.`);
    const el = document.createElement('div');
    return { el, w: 600, h: 240, words: null, picture: true };
  }
  const notWords = "the logo is neither an asset's name, SVG markup nor a data:image URL, and it is too long or marked up to be the brand's name in words.";
  if (/^(?:(?:https?|data|blob|javascript|file|ftp|mailto):|\/\/)/i.test(s) || ['<', '>'].some((ch) => s.includes(ch)) || /&[#\w]+;/.test(s) || /%[\da-f]{2}/i.test(s) || /\burl\(/i.test(s) || s.length > 60) fail(notWords);
  const el = document.createElement('div');
  el.textContent = s;
  el.setAttribute('data-motif-words', 'logo');
  return { el, w: Math.max(200, s.length * 60), h: 140, words: s, picture: false };
}

/** An inline mark for the caller to place, at the requested height. */
export function logoElement(kit: Kit, input: unknown): HTMLElement {
  const options = settings(input);
  const value = input instanceof Element || typeof input === 'string' ? input : options.logo ?? options.src;
  const { el, words, w, h } = makeLogo(kit, value, 'motifs.logo');
  if (options.src == null && options.h == null && options.ink == null) {
    el.style.width = w + 'px';
    el.style.height = h + 'px';
    return el;
  }
  const height = finite(options.h, 0) > 0 ? Number(options.h) : 160;
  el.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;vertical-align:middle';
  el.style.height = height + 'px';
  el.style.color = color(options.ink, 'currentColor');
  if (words !== null) {
    el.style.font = '800 ' + height * 0.8 + 'px/1 ' + (kit.fonts.display || kit.fonts.sans || 'system-ui');
    return el;
  }
  const child = el.firstElementChild;
  if (typeof value === 'string' && child?.localName === 'svg') {
    // Standalone SVG images need an explicit namespace even when supplied as fragments.
    child.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const image = document.createElement('img');
    image.alt = '';
    image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(child.outerHTML);
    image.style.height = '100%';
    image.style.width = (w * height / h) + 'px';
    el.replaceChildren(image);
  } else if (child instanceof HTMLElement || child instanceof SVGElement) {
    child.style.height = '100%';
    child.style.width = 'auto';
    if (child instanceof SVGElement) child.style.width = (w * height / h) + 'px';
  }
  return el;
}
