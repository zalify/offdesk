/**
 * The zoom tool's sheet over the board while Z is held (see
 * `services/zoom-tool.ts`): it takes the presses, shows the zoom cursor and
 * draws the box being dragged.
 */

import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { boardToScreen } from '../lib/camera.ts';
import { useInteraction } from '../selection/store.ts';
import { useCamera } from '../state/camera.ts';
import { usePreferences } from '../state/preferences.ts';
import { useSelection } from '../state/selection.ts';
import { useZoomTool } from '../state/zoom-tool.ts';
import { ZOOM_SHEET_ATTRIBUTE, sheetDown, sheetLost, sheetMove, sheetUp, zoomToolDragBox, type SheetPointer } from '../services/zoom-tool.ts';

function pointerOf(event: ReactPointerEvent<HTMLDivElement>): SheetPointer {
  const { left, top } = event.currentTarget.getBoundingClientRect();
  return { pointerId: event.pointerId, at: { x: event.clientX - left, y: event.clientY - top }, altKey: event.altKey };
}

/** Only the main button of a mouse or pen (not ⌃-click, which opens menus on a Mac). */
const takesPress = (event: ReactPointerEvent): boolean => event.button === 0 && !event.ctrlKey && event.pointerType !== 'touch';

export function ZoomSheet(): ReactNode {
  const held = useZoomTool((state) => state.held);
  const out = useZoomTool((state) => state.out);
  const drag = useZoomTool((state) => state.drag);
  const camera = useCamera((state) => state.camera);
  const keysOn = usePreferences((state) => state.letterKeys);
  const selectionIdle = useSelection((state) => state.editing === null && state.cropping === null);
  const notTransforming = useInteraction((state) => state.transform === null);
  if (drag === null && !(held && keysOn && selectionIdle && notTransforming)) return null;

  const box = zoomToolDragBox();
  const corner = box === undefined ? undefined : boardToScreen(camera, box);
  const sheetProps = { [ZOOM_SHEET_ATTRIBUTE]: out ? 'out' : 'in' };
  return (
    <div
      {...sheetProps}
      className="wb-zoom-sheet"
      data-wb-chrome=""
      aria-hidden="true"
      onContextMenu={(event) => event.preventDefault()}
      onPointerDown={(event) => {
        event.preventDefault();
        if (!takesPress(event)) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        sheetDown(pointerOf(event));
      }}
      onPointerMove={(event) => sheetMove(pointerOf(event), (event.buttons & 1) !== 0)}
      onPointerUp={(event) => sheetUp(pointerOf(event))}
      onLostPointerCapture={(event) => sheetLost(event.pointerId)}
    >
      {box && corner ? <div className="wb-zoom-box" style={{ left: corner.x, top: corner.y, width: box.w * camera.zoom, height: box.h * camera.zoom }} /> : null}
    </div>
  );
}
