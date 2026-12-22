/**
 * N and ⇧N, and Next / Previous artboard in the zoom menu: select the next
 * framed artboard of the page in reading order and bring it into view.
 */

import type { Rect } from '@openartifactsai/design-core';
import { artboardStep, stepEndMessage, steppableArtboards } from '../lib/artboard-steps.ts';
import { selectedBoardsOf, selectionFrom, type Selection } from '../lib/selection.ts';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { announce } from './announce.ts';
import { fitRect, footInset, glideTo, revealCamera, toolbarInset, viewportSize } from './viewport.ts';

/** Room above an artboard for its title, kept in view with it. */
const TITLE_ROOM = 40;

let lastSelected: string | null = null;
let started = false;

function selectedBoard(selection: Selection): string | null {
  if (selection.kind === 'mixed' && selection.primary?.kind === 'board') return selection.primary.board;
  return selectedBoardsOf(selection).at(-1) ?? null;
}

/** Keeps the artboard selected last, which a step counts from while it shows. */
export function startArtboardSteps(): void {
  if (started) return;
  started = true;
  useView.subscribe((state, previous) => {
    if (state.selection === previous.selection) return;
    const board = selectedBoard(state.selection);
    if (board !== null) lastSelected = board;
  });
}

export function stepArtboard(dir: 1 | -1): void {
  const { canvas } = useDocument.getState();
  const view = useView.getState();
  if (view.screen || view.playing || view.mode === 'focused') return;
  const order = steppableArtboards(canvas, view.page);
  const { camera } = view;
  const top = toolbarInset();
  const bottom = footInset();
  const shown: Rect = { x: -camera.x / camera.zoom, y: (top - camera.y) / camera.zoom, w: viewportSize.width / camera.zoom, h: (viewportSize.height - top - bottom) / camera.zoom };
  const selected = selectedBoard(view.selection);
  const target = artboardStep(order, (path) => canvas.boards[path]!, { selected, last: lastSelected }, dir, shown);
  if (target === undefined) return;
  const titleFocused = document.activeElement?.closest('[data-board-title]') != null;
  if (target === selected) announce(stepEndMessage(order.length, dir));
  else view.select(selectionFrom({ boards: [target], notes: [], elements: [] }));
  const board = canvas.boards[target]!;
  const box: Rect = { x: board.x, y: board.y - TITLE_ROOM, w: board.w, h: board.h + TITLE_ROOM };
  const fitted = fitRect(box, 48, 2, top, bottom);
  const fits = box.w * camera.zoom <= viewportSize.width && box.h * camera.zoom <= viewportSize.height - top - bottom && camera.zoom >= fitted.zoom / 2;
  const next = fits ? revealCamera(camera, box, viewportSize, top, bottom) : fitted;
  if (next !== camera) glideTo(next);
  if (titleFocused) document.querySelector<HTMLElement>(`[data-board-title="${CSS.escape(target)}"]`)?.focus({ preventScroll: true });
}
