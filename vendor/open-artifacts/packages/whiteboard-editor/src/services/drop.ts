/**
 * Dropping onto the board. {@link installDrop} takes picture and video
 * files dropped on the surface (the first lands where it was dropped, the
 * rest in a row beside it, see `lib/drop-rows.ts`), text files (attached
 * to the Ask panel, which opens for them; see `services/files.ts`). A
 * file dropped on a picture with ⌥ held replaces it (`lib/replace-drop.ts`).
 * While files the board can take are dragged over the surface, the surface
 * carries {@link DROP_HIGHLIGHT_CLASS}. Viewers and commenters are told the
 * board is read-only. Anywhere else on the page a dragged file, link or
 * text shows the no-drop pointer (fields that take text still take it).
 * While a file or link is dragged in from outside, the page carries
 * {@link FILE_DRAG_ATTR}, and embeds let the drag pass over them. (Stickers
 * are dragged out of the picker with the pointer, `ui/sticker-drag.ts`.)
 */

import { screenToBoard, type Point } from '../lib/camera.ts';
import { firstDropSpot, nextInRow } from '../lib/drop-rows.ts';
import { dragOffersReplacement, droppedReplacement, matrixTurn, takesDroppedReplacement, turnedBox, type ReplaceSpot, type ScreenRect } from '../lib/replace-drop.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useReplaceHint } from '../state/replace-hint.ts';
import { useSelection } from '../state/selection.ts';
import { elementIdAt } from '../tools/gesture.ts';
import { canEditBoard } from './actions.ts';
import { READ_ONLY_MESSAGE, refuse } from './announce.ts';
import { insertFiles, replaceImageFile } from './files.ts';
import type { RoomPlacer } from './room.ts';

/** Class on the surface while a drop it can take hovers over it. */
export const DROP_HIGHLIGHT_CLASS = 'wb-drop-over';

/** Whether a drag carries files (the only drops the board takes). */
export function dragHasFiles(types: readonly string[]): boolean {
  return types.includes('Files');
}

/** The board point under a drop at client coordinates over a surface whose box is `rect`. */
export function dropBoardPoint(client: Point, rect: Pick<DOMRect, 'left' | 'top'>): Point {
  return screenToBoard(useCamera.getState().camera, { x: client.x - rect.left, y: client.y - rect.top });
}

/** Attribute on the page (`<html>`) while a file or link is dragged in from outside it. */
export const FILE_DRAG_ATTR = 'data-wb-file-drag';

/** Places files dropped together at `at`: the first there (moved into the band between the bars), the rest in a row (see `lib/drop-rows.ts`). */
function dropPlacer(at: Point): RoomPlacer {
  return (size, placed) => {
    const { camera, width, height, insets } = useCamera.getState();
    const band = { top: camera.y + insets.top / camera.zoom, bottom: camera.y + (height - insets.bottom) / camera.zoom };
    return nextInRow(placed, size, camera.x + width / camera.zoom) ?? firstDropSpot(at, size, band);
  };
}

/** How long the replace hint stays without another drag over the picture. */
const REPLACE_HINT_MS = 700;
let replaceHintTimer: ReturnType<typeof setTimeout> | undefined;

/** Shows the replace hint at `spot` (or takes it away); it goes by itself unless shown again within {@link REPLACE_HINT_MS}. */
function showReplaceHint(spot: ReplaceSpot | null): void {
  clearTimeout(replaceHintTimer);
  if (spot !== null) replaceHintTimer = setTimeout(() => showReplaceHint(null), REPLACE_HINT_MS);
  if (JSON.stringify(spot) === JSON.stringify(useReplaceHint.getState().spot)) return;
  useReplaceHint.setState({ spot });
}

const screenRect = (rect: DOMRect): ScreenRect => ({ left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom });

/** Where the replace hint goes for the picture drawn by `node`, over the board `surface`. */
function replaceSpotOf(node: HTMLElement, surface: HTMLElement, held: boolean): ReplaceSpot {
  const box = node.getBoundingClientRect();
  const chain: HTMLElement[] = [];
  for (let at: HTMLElement | null = node; at !== null; at = at.parentElement) chain.push(at);
  const deg = chain.reduce((sum, at) => {
    const { transform, rotate } = getComputedStyle(at);
    return sum + matrixTurn(transform) + (Number.parseFloat(rotate) || 0);
  }, 0);
  return { ...turnedBox(box, { w: node.offsetWidth, h: node.offsetHeight }, deg), outer: screenRect(box), view: screenRect(surface.getBoundingClientRect()), held };
}

/** The picture under a drag at `target` that a dropped file can replace, with the node that draws it. */
function replaceTargetAt(target: EventTarget | null): { id: string; video: boolean; node: HTMLElement } | undefined {
  const node = target instanceof Element ? target.closest<HTMLElement>('[data-wb-id]') : null;
  const id = elementIdAt(node);
  if (node === null || id === null) return undefined;
  const element = useBoard.getState().byId.get(id);
  if (element?.type !== 'image' || !takesDroppedReplacement(element)) return undefined;
  return { id, video: element.video !== undefined, node };
}

/** After a drop that replaced a picture, lets go of ⌥ quietly: the next ⌥ key-up (until the next press) does nothing more. */
function swallowAltRelease(): void {
  const done = new AbortController();
  window.addEventListener(
    'keyup',
    (event) => {
      if (event.key === 'Alt') event.preventDefault();
      done.abort();
    },
    { capture: true, signal: done.signal },
  );
  window.addEventListener('pointerdown', () => done.abort(), { capture: true, signal: done.signal });
}

/** Whether a drag event is aimed at a field that takes text. */
function aimsAtTextField(event: Event): boolean {
  const target = event.composedPath()[0];
  if (!(target instanceof Element)) return false;
  return (target instanceof HTMLElement && target.isContentEditable) || target.matches('input:read-write, textarea:read-write');
}

/** Installs dropping on the surface; returns a function that removes it. */
export function installDrop(surface: HTMLElement): () => void {
  let depth = 0;
  const highlight = (on: boolean): void => {
    surface.classList.toggle(DROP_HIGHLIGHT_CLASS, on);
  };
  const kindOf = (event: DragEvent): boolean => dragHasFiles([...(event.dataTransfer?.types ?? [])]);

  const onEnter = (event: DragEvent): void => {
    if (!kindOf(event)) return;
    event.preventDefault();
    depth += 1;
    if (canEditBoard()) highlight(true);
  };
  const onOver = (event: DragEvent): void => {
    if (!kindOf(event)) return;
    event.preventDefault();
    const editable = canEditBoard();
    if (event.dataTransfer) event.dataTransfer.dropEffect = editable ? 'copy' : 'none';
    const target = editable ? replaceTargetAt(event.target) : undefined;
    const offered = target !== undefined && event.dataTransfer !== null && dragOffersReplacement([...event.dataTransfer.items], target.video);
    showReplaceHint(offered ? replaceSpotOf(target.node, surface, event.altKey) : null);
    if (editable) highlight(!(offered && event.altKey));
  };
  const onLeave = (event: DragEvent): void => {
    if (!kindOf(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) highlight(false);
  };
  const onDrop = (event: DragEvent): void => {
    const kind = kindOf(event);
    depth = 0;
    highlight(false);
    showReplaceHint(null);
    if (!kind || !event.dataTransfer) return;
    event.preventDefault();
    if (!canEditBoard()) {
      refuse(READ_ONLY_MESSAGE);
      return;
    }
    const files = [...event.dataTransfer.files];
    const target = replaceTargetAt(event.target);
    const replacement = target !== undefined ? droppedReplacement(files, event.altKey, target.video) : undefined;
    if (target !== undefined && replacement !== undefined) {
      swallowAltRelease();
      useSelection.getState().select([target.id]);
      void replaceImageFile(target.id, replacement);
      return;
    }
    const at = dropBoardPoint({ x: event.clientX, y: event.clientY }, surface.getBoundingClientRect());
    if (files.length > 0) void insertFiles(files, undefined, dropPlacer(at));
  };

  // A drag that started on this page (a selection of text, a link) is its own.
  let inside = false;
  const startInside = (): void => {
    inside = true;
  };
  const endInside = (): void => {
    inside = false;
  };

  // A file dropped beside the surface must not open in this tab, and the
  // pointer shows it cannot land there (places that take files, such as
  // the surface or the Ask panel, have already answered the drag). A link
  // or text dragged in from outside cannot land anywhere but a text field.
  const onWindowOver = (event: DragEvent): void => {
    const transfer = event.dataTransfer;
    if (transfer === null) return;
    if (transfer.types.includes('Files')) {
      const taken = event.defaultPrevented;
      event.preventDefault();
      if (!taken) transfer.dropEffect = 'none';
      return;
    }
    if (inside || event.defaultPrevented || aimsAtTextField(event)) return;
    event.preventDefault();
    transfer.dropEffect = 'none';
  };
  const onWindowDrop = (event: DragEvent): void => {
    const transfer = event.dataTransfer;
    if (transfer === null) return;
    if (transfer.types.includes('Files')) event.preventDefault();
    else if (!inside && !event.defaultPrevented && !aimsAtTextField(event)) event.preventDefault();
  };

  // A file accepted by a drop while another window has the focus brings the focus here.
  let lastOver: DragEvent | null = null;
  const noteOver = (event: DragEvent): void => {
    lastOver = event.type === 'dragover' ? event : null;
  };
  const focusOnDrop = (event: DragEvent): void => {
    const accepted = lastOver !== null && lastOver.defaultPrevented && lastOver.dataTransfer?.dropEffect !== 'none';
    if (accepted && !inside && event.dataTransfer?.types.includes('Files') === true && !document.hasFocus()) window.focus();
  };

  // While a file or link is dragged in from outside, embeds let it pass (see `elements/elements.css`).
  const root = document.documentElement;
  const markOutsideDrag = (event: DragEvent): void => {
    const types = event.dataTransfer?.types ?? [];
    if (!inside && (types.includes('Files') || types.includes('text/uri-list'))) root.toggleAttribute(FILE_DRAG_ATTR, true);
  };
  const clearOutsideDrag = (): void => {
    root.toggleAttribute(FILE_DRAG_ATTR, false);
  };
  const leaveWindow = (event: DragEvent): void => {
    if (event.clientX <= 0 || event.clientY <= 0 || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight) clearOutsideDrag();
  };

  const stop = new AbortController();
  const capture = { capture: true, signal: stop.signal };
  const bubble = { signal: stop.signal };
  surface.addEventListener('dragenter', onEnter, bubble);
  surface.addEventListener('dragover', onOver, bubble);
  surface.addEventListener('dragleave', onLeave, bubble);
  surface.addEventListener('drop', onDrop, bubble);
  window.addEventListener('dragstart', startInside, capture);
  window.addEventListener('dragend', endInside, capture);
  window.addEventListener('mousemove', endInside, capture);
  window.addEventListener('dragenter', noteOver, capture);
  window.addEventListener('dragover', noteOver, capture);
  window.addEventListener('drop', focusOnDrop, capture);
  window.addEventListener('dragenter', markOutsideDrag, capture);
  window.addEventListener('dragover', markOutsideDrag, capture);
  window.addEventListener('dragleave', leaveWindow, capture);
  for (const type of ['drop', 'dragend', 'pointermove', 'pointerdown'] as const) window.addEventListener(type, clearOutsideDrag, capture);
  window.addEventListener('dragover', onWindowOver, bubble);
  window.addEventListener('drop', onWindowDrop, bubble);
  window.addEventListener('drop', endInside, bubble);
  return () => {
    stop.abort();
    highlight(false);
    clearOutsideDrag();
    showReplaceHint(null);
  };
}
