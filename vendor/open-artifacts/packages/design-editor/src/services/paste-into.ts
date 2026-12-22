/**
 * Pasting copied artboards, notes and elements into one artboard as
 * positioned layers, centred on the part of the artboard in view.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { elementPath, elementSource, parseTemplate, elementChildren, styleMap, attributeValue, type HtmlElement, type TemplateModel } from '@openartifactsai/dc';
import { isLockedObject, type Rect } from '@openartifactsai/design-core';
import { toast } from '@openartifactsai/ui';
import type { ClipboardPayload, ElementsPayload, MixedPayload, ObjectsPayload } from '../lib/clipboard-data.ts';
import { noteHtml } from '../lib/note-html.ts';
import { arrangeLayers, boundsOf, dropPoint, layerPatch, staysInPlace, styledMarkup, type Layer } from '../lib/paste-layers.ts';
import { writeBackPatch } from '../lib/layout-write-back.ts';
import { withoutLocks } from '../lib/locks.ts';
import type { Address, BoardOp } from '../lib/ops.ts';
import { useDocument } from '../state/document.ts';
import { useView, type ElementSelection } from '../state/view.ts';
import { templateOf } from './agent.ts';
import { tryEdit } from './commands.ts';
import { liveElementOf } from './capture.ts';
import { carriedCss, dependsOnArtboard, helmetFor, renderedMarkup } from './carry.ts';
import { frameOf } from './frames.ts';
import { refuseLocked } from './locks.ts';
import { visibleRect } from './viewport.ts';

/** Where layers go in an artboard. */
export interface LayerPlace {
  model: TemplateModel;
  /** The element the layers go into; `null`: the end of the template. */
  container: HtmlElement | null;
  /** The container's padding box, in the artboard's pixels. */
  box: Rect;
  /** The container is not positioned yet: it is given `position: relative` first. */
  anchor: boolean;
}

/** How a paste into an artboard went: done, not for this path, or the copies go on the canvas at `at`. */
export type LayerPaste = { kind: 'done' } | { kind: 'fallback' } | { kind: 'canvas'; at: { x: number; y: number } };

/** The last paste into an artboard, while what it pasted stays selected. */
let lastInto: { board: string; payload: string; items: string } | null = null;

/** What identifies a payload between pastes (the rendering for other apps aside). */
const payloadKey = (payload: ClipboardPayload): string => JSON.stringify(payload.kind === 'elements' ? { ...payload, standalone: undefined } : payload);

const itemsKey = (items: readonly { tid: number; instance: number }[]): string => items.map((item) => `${item.tid}:${item.instance}`).sort().join(',');

/** An artboard's name as people see it: its file name without the extension. */
export const boardName = (path: string): string => path.replace(/\.dc\.html$/, '').replace(/^.*\//, '');

/**
 * The artboard a paste goes into as layers: the one the context menu was
 * opened on, else the one selected artboard, else (pasting the same thing
 * again while the last paste stays selected) the artboard pasted into last.
 * `null` when there is none, or it is a piece, locked or playing.
 */
export function layerPasteBoard(payload: ClipboardPayload, menuBoard: string | null): string | null {
  const view = useView.getState();
  const { selection } = view;
  let board: string | null = menuBoard;
  if (!board && selection.kind === 'objects' && selection.boards.length === 1 && !selection.notes.length) board = selection.boards[0]!;
  if (!board && lastInto && selection.kind === 'elements' && selection.board === lastInto.board && itemsKey(selection.items) === lastInto.items && lastInto.payload === payloadKey(payload)) {
    board = lastInto.board;
  }
  if (!board) return null;
  // A copied artboard pasted with itself selected is a copy of it on the canvas, not a layer inside it.
  if (payload.kind === 'objects' && payload.boards.some((copied) => copied.path === board)) return null;
  const entry = useDocument.getState().canvas.boards[board];
  if (!entry || entry.frameless || isLockedObject(entry) || view.playing === board) return null;
  return board;
}

/** The point layers centre on, in the artboard's pixels. */
export function boardDrop(board: string): { x: number; y: number } | null {
  const entry = useDocument.getState().canvas.boards[board];
  if (!entry) return null;
  const view = useView.getState();
  return dropPoint({ x: entry.x, y: entry.y, w: entry.w, h: entry.h }, view.mode === 'focused' ? null : visibleRect(view.camera));
}

/** Ids for arrow heads that no element of the artboard uses yet. */
export function idMaker(source: string): () => string {
  let n = 0;
  return () => {
    let id: string;
    do id = `arrow-head-${++n}`;
    while (source.includes(`"${id}"`));
    return id;
  };
}

/** The single top-level element of a template, if it has one. */
function soleRoot(model: TemplateModel): HtmlElement | null {
  const tops = elementChildren(model.nodes).filter((el) => el.tag !== 'helmet');
  return tops.length === 1 ? tops[0]! : null;
}

/** Layers for copied artboards and notes; `null` when one has no HTML, 'roots' when an artboard has several roots. */
function objectLayers(payload: ObjectsPayload, source: string): { layers: Layer[]; css: string[] } | null | 'roots' {
  const layers: Layer[] = [];
  const freshId = idMaker(source);
  for (const note of payload.notes) {
    const layer = noteHtml(note, { freshId });
    if (!layer) return null;
    layers.push({ html: layer.html, box: layer.box, groups: note.groups });
  }
  const css: string[] = [];
  for (const { path, entry, source: boardSource } of payload.boards) {
    const model = templateOf(boardSource);
    const root = soleRoot(model);
    if (!root) return 'roots';
    let html = withoutLocks(elementSource(model, root));
    // A root drawn from its own artboard's values is pasted as it renders, when that artboard is open here.
    if (useDocument.getState().boards[path]?.source === boardSource) {
      const live = liveElementOf(path, { tid: model.tidOf.get(root)!, path: elementPath(model, root), instance: 0 }, { descend: false, svg: false });
      if (live) {
        if (dependsOnArtboard(html)) html = withoutLocks(renderedMarkup(model, live));
        css.push(...carriedCss([live]));
      }
    }
    layers.push({ html, box: { x: entry.x, y: entry.y, w: entry.w, h: entry.h }, root: true });
  }
  return { layers, css };
}

/** True when copied elements paste into the artboard they came from, in this project: their source stands as is. */
const pastesHome = (payload: ElementsPayload, board: string): boolean => payload.board === board && (payload.from ?? location.pathname) === location.pathname;

/**
 * Layers for the elements of a selection across files, in canvas
 * coordinates: each artboard's elements where they sat on the canvas
 * (keeping their width). `null` when a part was copied without its boxes.
 */
function mixedLayers(payload: MixedPayload, board: string): { layers: Layer[]; css: string[] } | null {
  const layers: Layer[] = [];
  const css: string[] = [];
  for (const part of payload.elements) {
    if (!part.at || !part.boxes || part.boxes.length !== part.html.length) return null;
    const home = pastesHome(part, board);
    for (const [index, html] of part.html.entries()) {
      const box = part.boxes[index]!;
      layers.push({ html: home ? html : (part.rendered?.[index] ?? html), box: { x: part.at.x + box.left, y: part.at.y + box.top, w: box.width, h: box.height }, root: true });
    }
    if (!home) css.push(...(part.css ?? []));
  }
  return { layers, css };
}

/** Copied elements placed around `drop` (or where they were), each written back as a positioned layer. */
export function elementLayers(payload: ElementsPayload, board: string, place: LayerPlace, drop: { x: number; y: number }): { html: string; helmet?: string } | null {
  const boxes = payload.boxes;
  if (!boxes || boxes.length !== payload.html.length) return null;
  const same = pastesHome(payload, board);
  const markups = payload.html.map((html, index) => (same ? html : (payload.rendered?.[index] ?? html)));
  const group = boundsOf(boxes.map((box) => ({ x: box.left, y: box.top, w: box.width, h: box.height })));
  const stay = same && staysInPlace(group, { x: place.box.x, y: place.box.y, w: place.box.w, h: place.box.h });
  const shift = stay
    ? { x: -place.box.x, y: -place.box.y }
    : { x: drop.x - place.box.x - group.w / 2 - group.x, y: drop.y - place.box.y - group.h / 2 - group.y };
  const out: string[] = [];
  for (const [index, markup] of markups.entries()) {
    const box = boxes[index]!;
    const element = elementChildren(parseTemplate(markup.trim()).nodes)[0];
    if (!element) return null;
    const left = box.left + shift.x, top = box.top + shift.y;
    const patch = writeBackPatch({ tag: element.tag, inline: styleMap(attributeValue(element, 'style') ?? ''), box: { left, top, width: box.width, height: box.height }, computed: box.computed })
      ?? layerPatch(markup, left, top);
    const placed = styledMarkup(markup, patch);
    if (placed === null) return null;
    out.push(placed);
  }
  return { html: out.join('\n'), helmet: same ? undefined : helmetFor(payload.css, frameOf(board)?.contentDocument) };
}

/**
 * Pastes `payload` into `board` as positioned layers. `place` is where they
 * go (`null` when the artboard is not loaded). Copies of an artboard with
 * several roots go on the canvas instead (`canvas`); notes without HTML
 * and elements copied without their boxes take the ordinary paste.
 */
export function pasteAsLayers(payload: ClipboardPayload, board: string, place: LayerPlace | null): LayerPaste {
  const name = boardName(board);
  const source = useDocument.getState().boards[board]?.source;
  const drop = boardDrop(board);
  if (!drop) return { kind: 'fallback' };
  if (!place || !source) {
    toast.add({ title: uiFormat`Couldn\u2019t paste into ${name}: it isn\u2019t loaded yet. Click it, then paste again.` });
    return { kind: 'done' };
  }
  let markup: { html: string; helmet?: string } | null;
  if (payload.kind === 'objects' || payload.kind === 'mixed') {
    const made = payload.kind === 'objects' ? objectLayers(payload, source) : mixedLayers(payload, board);
    if (made === null) return { kind: 'fallback' };
    if (made === 'roots') {
      const entry = useDocument.getState().canvas.boards[board]!;
      return { kind: 'canvas', at: { x: entry.x + drop.x, y: entry.y + drop.y } };
    }
    const html = arrangeLayers(made.layers, { x: drop.x - place.box.x, y: drop.y - place.box.y });
    if (html === null) return { kind: 'fallback' };
    markup = { html, helmet: helmetFor(made.css, frameOf(board)?.contentDocument) };
  } else {
    markup = elementLayers(payload, board, place, drop);
    if (!markup) return { kind: 'fallback' };
  }
  const target = place.container ? { tid: place.model.tidOf.get(place.container)!, path: elementPath(place.model, place.container) } : null;
  const insert: BoardOp = { kind: 'insert', target, position: 'last-child', html: markup.html, helmet: markup.helmet };
  // Positioning the container and inserting the layers are one step: when
  // the insert is refused, changes nothing or throws, the container's new
  // `position` is taken back too, so "nothing changed" stays true.
  // Set inside the step (the compiler can't see that).
  let result = 'failed' as 'done' | 'locked' | 'failed' | 'threw';
  let created = [] as Address[];
  useDocument.getState().transact((cancel) => {
    try {
      if (target && place.anchor) {
        const anchored = tryEdit(board, { kind: 'style', targets: [target], patch: { position: 'relative' } });
        if (anchored.kind === 'locked') {
          result = 'locked';
          return cancel();
        }
      }
      const outcome = tryEdit(board, insert);
      if (outcome.kind !== 'done' || !outcome.created.length) {
        result = outcome.kind === 'locked' ? 'locked' : 'failed';
        return cancel();
      }
      result = 'done';
      created = outcome.created;
    } catch {
      result = 'threw';
      cancel();
    }
  });
  if (result === 'locked') refuseLocked();
  else if (result === 'threw') toast.add({ title: uiText('Couldn\u2019t paste.') });
  else if (result === 'failed') toast.add({ title: uiText('Could not paste: nothing changed.') });
  else {
    const items: ElementSelection[] = created.map((address) => ({ ...address, instance: 0 }));
    useView.getState().select({ kind: 'elements', board, items });
    lastInto = { board, payload: payloadKey(payload), items: itemsKey(items) };
    toast.add({ title: uiFormat`Pasted into ${name}` });
  }
  return { kind: 'done' };
}
