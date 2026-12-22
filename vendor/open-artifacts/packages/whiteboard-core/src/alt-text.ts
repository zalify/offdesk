/**
 * A picture's alt text: the words screen readers say for it.
 *
 * People write it on the board, the agent writes it with each picture it
 * adds. A drawing without one is described by what its SVG says of itself
 * (an `aria-label` on the root, then a top-level `<title>`, then a
 * top-level `<desc>`), or else by the names of its shown layers, front
 * first; either shortened to its first clause.
 */

import { drawingLayersOf } from './drawn-svg/layers.ts';
import { parseXml, type XmlElement } from './drawn-svg/xml.ts';
import { decodeSvgDataUrl } from './image-source.ts';
import { sanitizeShortLabel } from './links.ts';
import type { ImageElement } from './schema.ts';

/** Most characters of a picture's alt text. */
export const MAX_ALT_CHARS = 500;
/** Most characters of alt text read out of a drawing's own words. */
const DERIVED_ALT_CHARS = 120;
/** Decoded drawing text the derived-alt cache holds before it starts over. */
const DERIVED_CACHE_CHARS = 7_340_032;

/** Alt text as it is stored: one line, invisible characters dropped, at most {@link MAX_ALT_CHARS}. */
export function sanitizeAltText(text: unknown): string {
  return sanitizeShortLabel(text, MAX_ALT_CHARS);
}

const derived = new Map<string, string>();
let derivedChars = 0;

/** `chars` less a word cut off at its end (up to 20 characters of it) and the commas and spaces before it. */
function withoutCutWord(chars: readonly string[]): string {
  let end = chars.length;
  for (let dropped = 0; end > 0 && dropped < 20 && chars[end - 1] !== ' '; dropped++) end--;
  while (end > 0 && (chars[end - 1] === ' ' || chars[end - 1] === ',')) end--;
  return chars.slice(0, end).join('');
}

/** Cuts long words down to their first clause, and that to {@link DERIVED_ALT_CHARS} on a word boundary. */
export function firstClause(text: string): string {
  const clause = /^.{20,}?(?=[.:;](?: |$)|[。：；]| [–—] )/u.exec(text)?.[0] ?? text;
  const chars = [...clause];
  return chars.length <= DERIVED_ALT_CHARS ? clause : `${withoutCutWord(chars.slice(0, DERIVED_ALT_CHARS))}…`;
}

/** What a drawing's SVG says of itself, or `""`. */
export function svgOwnAltText(svg: string): string {
  let root: XmlElement;
  try {
    root = parseXml(svg);
  } catch {
    return '';
  }
  const said = (name: 'title' | 'desc'): string => {
    const node = root.children.find((child) => child.localName === name);
    return node !== undefined && node.children.length === 0 ? node.textContent : '';
  };
  const own = [root.getAttribute('aria-label') ?? '', said('title'), said('desc')].map(sanitizeAltText).find((words) => words !== '');
  const names = (): string =>
    sanitizeAltText(
      (drawingLayersOf(svg) ?? [])
        .filter((layer) => !layer.hidden)
        .map((layer) => layer.name)
        .reverse()
        .join(', '),
    );
  return firstClause(own ?? names());
}

/**
 * The alt text of a picture: its own, or for a drawing what its SVG says;
 * `""` for anything else (a sketched screen and a video describe themselves
 * another way).
 */
export function imageAltText(image: Pick<ImageElement, 'src' | 'alt' | 'video' | 'sketch'> & { type?: string }): string {
  if (image.alt !== undefined) return image.alt;
  if (image.video !== undefined || image.sketch !== undefined) return '';
  const cached = derived.get(image.src);
  if (cached !== undefined) return cached;
  const svg = decodeSvgDataUrl(image.src);
  if (svg === undefined) return '';
  if ((derivedChars += image.src.length) > DERIVED_CACHE_CHARS) {
    derived.clear();
    derivedChars = image.src.length;
  }
  const alt = svgOwnAltText(svg);
  derived.set(image.src, alt);
  return alt;
}
