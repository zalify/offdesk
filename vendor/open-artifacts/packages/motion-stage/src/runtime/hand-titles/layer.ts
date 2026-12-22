/**
 * Draws a person's titles (modules/hand-titles.json) over the film: a layer as large as the stage, above what the
 * film draws, under the picture a scene comes on over and under the captions. What it shows depends only on the scene
 * on show and the second of it, so a frame pulled for an export shows the same as the stage.
 */

import { fitTitleTimes, handTitleShows, parseHandTitles, titlesOnScene, type HandTitle } from '@openartifactsai/motion-core';
import { fittedSize, rgbText, titleBox, titleEdge, titlePlate } from './place.ts';

export const TITLE_LAYER_ATTRIBUTE = 'data-film-title';

/** What a film's own styles could do to the layer or a title, undone. */
const KEEP_PLAIN =
  'margin:0;padding:0;border:0;background:none;outline:0;box-shadow:none;transform:none;translate:none;rotate:none;scale:none;filter:none;opacity:1;' +
  'visibility:visible;clip-path:none;mask:none;mix-blend-mode:normal;text-shadow:none;text-transform:none;letter-spacing:normal;' +
  'word-spacing:normal;font-style:normal;font-variant:normal;text-decoration:none;white-space:normal;writing-mode:horizontal-tb;' +
  'animation:none;transition:none;min-width:0;min-height:0;max-height:none;float:none;display:block;' +
  'box-sizing:border-box;text-indent:0;-webkit-text-stroke-width:0;-webkit-text-fill-color:currentColor';

const important = (css: string): string =>
  css
    .split(';')
    .filter((rule) => rule !== '')
    .map((rule) => `${rule} !important`)
    .join(';');

export interface TitleBox {
  id: string;
  w: number;
  h: number;
}

export interface TitleLayer {
  /** Shows the titles of `scene` that are up at its second `local`; none when `scene` is null. */
  /** `length`: the scene's whole length, its own seconds; titles past its end are brought in to end with it. */
  draw(scene: string | null, local: number, stage: HTMLElement, width: number, height: number, display: string, length?: number): void;
  /** The size of each title on show, in the film's pixels. */
  boxes(): TitleBox[];
  /** The element of the title `id` while it is on show. */
  el(id: string): HTMLElement | null;
  remove(): void;
}

/** The layer for the titles of `text` (the module's text; nothing shows for none). */
export function titleLayer(text: string | null): TitleLayer {
  const titles: HandTitle[] = text === null ? [] : parseHandTitles(text);
  const layer = document.createElement('div');
  layer.setAttribute(TITLE_LAYER_ATTRIBUTE, '');
  layer.setAttribute('aria-hidden', 'true');
  const nodes = new Map<string, HTMLElement>();
  /** The size each title's words fit at, by what decides it. */
  const fitted = new Map<string, number>();
  let shown: HandTitle[] = [];

  const nodeOf = (title: HandTitle): HTMLElement => {
    let node = nodes.get(title.id);
    if (node === undefined) {
      node = document.createElement('div');
      node.dir = 'auto';
      node.textContent = title.text;
      nodes.set(title.id, node);
    }
    return node;
  };

  const inkOf = (title: HandTitle): string => (title.ink.startsWith('#') ? title.ink : `var(--${title.ink}, #ffffff)`);

  /** The color a CSS value comes to on the stage, as `#rrggbb`. */
  const colorOn = (probe: HTMLElement, css: string): string | null => {
    probe.style.setProperty('color', css, 'important');
    return rgbText(getComputedStyle(probe).color);
  };

  const lay = (title: HandTitle, node: HTMLElement, width: number, height: number, display: string): void => {
    const edge = titleEdge(width, height);
    const px = title.size * Math.min(width, height);
    node.style.cssText = important(
      `${KEEP_PLAIN};position:absolute;left:0;top:0;width:max-content;max-width:${width - 2 * edge}px;font-family:${display};font-weight:700;` +
        `line-height:1.15;text-wrap:balance;text-align:center;overflow-wrap:anywhere;font-size:${px}px`,
    );
    const ink = colorOn(node, inkOf(title)) ?? '#ffffff';
    if (title.label === true) {
      const ground = colorOn(node, 'var(--ground, transparent)');
      node.style.setProperty('color', ink, 'important');
      node.style.setProperty('background', titlePlate(ink, ground), 'important');
      node.style.setProperty('padding', '0.2em 0.45em', 'important');
      node.style.setProperty('border-radius', '0.2em', 'important');
    }
    const key = `${title.text}\n${px}\n${title.label === true}`;
    let size = fitted.get(key);
    if (size === undefined) {
      size = fittedSize(px, (each) => {
        node.style.setProperty('font-size', `${each}px`, 'important');
        return node.offsetHeight > height - 2 * edge;
      });
      fitted.set(key, size);
    }
    node.style.setProperty('font-size', `${size}px`, 'important');
    // Title alignment uses the fractional border box even in a scaled preview.
    const box = node.getBoundingClientRect();
    const screen = layer.getBoundingClientRect();
    const place = titleBox(title.x, title.y, screen.width ? box.width * width / screen.width : node.offsetWidth,
      screen.height ? box.height * height / screen.height : node.offsetHeight, width, height);
    node.style.setProperty('left', `${place.left}px`, 'important');
    node.style.setProperty('top', `${place.top}px`, 'important');
  };

  /** Above the film, under the held picture, the captions and what a person laid in front. */
  const seat = (stage: HTMLElement): void => {
    let above: Element | null = null;
    for (let child = stage.firstElementChild; child !== null && above === null; child = child.nextElementSibling) {
      if (child === layer) continue;
      if (child.hasAttribute('data-film-held') || child.classList.contains('film-caption') || child.getAttribute('data-film-placed') === 'front') above = child;
    }
    if (layer.parentNode !== stage || layer.nextElementSibling !== above) stage.insertBefore(layer, above);
  };

  return {
    el: (id) => {
      const node = nodes.get(id);
      return node !== undefined && node.parentNode === layer ? node : null;
    },
    draw(scene, local, stage, width, height, display, length) {
      const shows = (title: HandTitle): boolean => handTitleShows(length === undefined ? title : fitTitleTimes(title, length, titlesOnScene(titles, title)), local);
      const next = scene === null ? [] : titles.filter((title) => title.scene === scene && title.hidden !== true && shows(title));
      if (next.length === 0 && shown.length === 0 && layer.parentNode === null) return;
      seat(stage);
      layer.style.cssText = important(`${KEEP_PLAIN};position:absolute;left:0;top:0;width:${width}px;height:${height}px;z-index:2147483647;pointer-events:none;overflow:visible`);
      // A scene pushed in over the one before brings its titles with it.
      const held = stage.querySelector(':scope > [data-film-held]');
      const pushed = held instanceof HTMLElement ? Number.parseFloat(held.style.getPropertyValue('translate')) : Number.NaN;
      if (Number.isFinite(pushed)) layer.style.setProperty('translate', `${width + pushed}px 0px`, 'important');
      for (const title of shown) if (!next.includes(title)) nodes.get(title.id)?.remove();
      for (const title of next) {
        const node = nodeOf(title);
        if (node.parentNode !== layer) layer.appendChild(node);
        lay(title, node, width, height, display);
      }
      shown = next;
    },
    boxes() {
      return shown.flatMap((title) => {
        const node = nodes.get(title.id);
        return node === undefined ? [] : [{ id: title.id, w: node.offsetWidth, h: node.offsetHeight }];
      });
    },
    remove() {
      layer.remove();
      shown = [];
    },
  };
}
