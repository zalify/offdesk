/**
 * Where a new item goes when no point was given: a free spot beside the
 * selection (or the item placed just before it), else near the middle of
 * the view; the view follows it there.
 */

import {
  boxCenter,
  elementBounds,
  findRoom,
  fitsInViewport,
  isOffscreen,
  panCameraToReveal,
  unionBounds,
  wouldExceedElementLimit,
  type Box,
} from '@openartifactsai/whiteboard-core';
import { useUploads } from '../collab/upload-store.ts';
import { FIND_BAR_ATTR } from '../find/find-dom.ts';
import { sameCamera, type Point } from '../lib/camera.ts';
import { pointerHeldRecently } from '../lib/held-pointers.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { viewCenter } from './navigation.ts';
import { setCamera, stopCameraGlide } from './viewport.ts';

/** How far inside the visible edges new items are placed, in screen pixels. */
const VIEW_MARGIN_PX = 48;

/** Finds the center for a new item of `size`, given the boxes already placed with it. */
export type RoomPlacer = (size: { w: number; h: number }, placed: readonly Box[]) => Point;

/** The visible board area, inside the margin and between the top and bottom bars. */
export function visibleArea(): Box {
  const { camera, width, height, insets } = useCamera.getState();
  return {
    x: camera.x + VIEW_MARGIN_PX / camera.zoom,
    y: camera.y + (insets.top + VIEW_MARGIN_PX) / camera.zoom,
    w: (width - 2 * VIEW_MARGIN_PX) / camera.zoom,
    h: (height - insets.top - insets.bottom - 2 * VIEW_MARGIN_PX) / camera.zoom,
  };
}

/** The selection's box when it is on screen and fits the view (a lone section as its middle point). */
function selectionAnchor(): Box | undefined {
  const { camera, width, height } = useCamera.getState();
  const ids = new Set(useSelection.getState().ids);
  const picked = useBoard.getState().board.content.elements.filter((element) => ids.has(element.id));
  const measures = currentMeasures();
  const box = unionBounds(picked.flatMap((element) => elementBounds(element, measures) ?? []));
  const viewport = { w: width, h: height };
  if (box === undefined || isOffscreen(camera, box, viewport) || !fitsInViewport(camera, box, viewport)) return undefined;
  return picked.length === 1 && picked[0]!.type === 'container' ? { ...boxCenter(box), w: 0, h: 0 } : box;
}

/** Uploads on their way: their placeholders are spoken for. */
function uploadBoxes(): Box[] {
  const { own, heard } = useUploads.getState();
  return [...own, ...[...heard.values()].filter((upload) => upload.landed !== true)];
}

/** Whether focus is somewhere a moving view would disturb (an embedded page, the find field). */
function focusHoldsView(): boolean {
  const focused = document.activeElement;
  return focused !== null && (focused.tagName === 'IFRAME' || focused.closest(`[${FIND_BAR_ATTR}]`) !== null);
}

/**
 * The center of a free spot for a new item of `size`: beside the item
 * placed just before it in `placed`, else beside the selection, else near
 * the middle of the view. On a full board, the middle of the view.
 */
export const roomForNewItem: RoomPlacer = (size, placed = []) => {
  const middle = viewCenter();
  if (wouldExceedElementLimit(useBoard.getState().whole.content)) return middle;
  const { camera, width, height, insets } = useCamera.getState();
  const view = visibleArea();
  const last = placed.at(-1);
  const anchor = last ?? selectionAnchor() ?? { ...middle, w: 0, h: 0 };
  const area = last === undefined ? view : { x: last.x, y: last.y - view.h, w: last.w + size.w + view.w, h: last.h + size.h + 2 * view.h };
  const found = findRoom({
    size,
    anchor,
    area,
    elements: useBoard.getState().board.content.elements,
    measures: currentMeasures(),
    taken: [...placed, ...uploadBoxes()],
    zoom: camera.zoom,
  });
  const shown = unionBounds([...placed, { x: found.x - size.w / 2, y: found.y - size.h / 2, ...size }]);
  const viewport = { w: width, h: height };
  const bars = { top: insets.top, bottom: insets.bottom };
  if (shown !== undefined && (last === undefined || fitsInViewport(camera, shown, viewport, bars, VIEW_MARGIN_PX))) {
    const next = panCameraToReveal(camera, shown, viewport, bars, VIEW_MARGIN_PX);
    if (!sameCamera(next, camera) && !pointerHeldRecently() && !focusHoldsView()) {
      stopCameraGlide();
      setCamera(next);
    }
  }
  return found;
};
