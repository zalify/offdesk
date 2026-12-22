/**
 * The open tab as the shared annotation tools see it (`AnnotateSurface`, editor-kit): marks are kept in the tab's text
 * column, CSS pixels at 100% zoom from the column's top left (doc-space.ts), the layer they are drawn on is laid over
 * the scrolling page's visible box (MarksLayer.tsx), and its camera follows the scroll and the page's zoom.
 *
 * Marks hang on what they are drawn round (words, a cell, a block), and are drawn again from where that is now: a
 * thread's marks ride with its words when the text reflows or moves; when the words' box changed shape too much (a
 * narrower window rewrapped them) or they are gone, its card shows the picture taken when it was posted.
 */
import type { AnnotateSurface, AnnotationBox, Camera } from '@openartifactsai/editor-kit';
import { getDocs } from '../app/store.ts';
import type { DocAnchor } from './anchor.ts';
import { docPicture } from './doc-picture.ts';
import { anchorBox, docSpace, marksAnchor, sameDocSpace, shownTab, targetsNear, toSpace } from './doc-space.ts';

/** How far (screen px) round the marks a block still counts as near them. */
const NEAR_PX = 24;

let layer: HTMLElement | null = null;

/** The element the marks are drawn in (its box is the layer the camera maps to). */
export function setMarksLayer(element: HTMLElement | null): void {
  layer = element;
}

/** The element the marks are drawn in, while there is one. */
export const marksLayer = (): HTMLElement | null => layer;

/** The page's scrolling box, which the marks layer covers. */
const scroller = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-doc-scroll]');

/** Layer pixels and space units now: the column's corner in the layer, and the page's zoom. */
export function docCamera(): Camera {
  const shown = shownTab();
  const box = (layer ?? scroller())?.getBoundingClientRect();
  if (!shown || !box) return { x: 0, y: 0, zoom: 1 };
  return { x: shown.origin.left - box.left, y: shown.origin.top - box.top, zoom: shown.zoom };
}

/** The page under the text: the column and its margins, as far down as the tab goes. */
function pageBounds(): AnnotationBox | null {
  const shown = shownTab();
  const page = shown?.view.dom.closest<HTMLElement>('.doc-page');
  return shown && page ? toSpace(shown, page.getBoundingClientRect()) : null;
}

/** The open tab's revision: the version the marks were drawn on. */
function tabVersion(): string | undefined {
  const { project, activeTab } = getDocs();
  const rev = project?.files.find(file => file.id === activeTab)?.rev;
  return typeof rev === 'number' ? `${activeTab}@${rev}` : undefined;
}

export const docAnnotate: AnnotateSurface<DocAnchor> = {
  space() {
    const shown = shownTab();
    return shown ? docSpace(shown.tab, shown) : null;
  },
  sameSpace: sameDocSpace,
  camera: docCamera,
  bounds: pageBounds,
  anchorOf: marksAnchor,
  boxOf: anchor => anchorBox(anchor),
  targets(box) {
    const shown = shownTab();
    return shown ? targetsNear(box, NEAR_PX / shown.zoom, shown) : [];
  },
  picture: docPicture,
  version: tabVersion,
};
