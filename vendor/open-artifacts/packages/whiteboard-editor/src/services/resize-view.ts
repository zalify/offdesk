/**
 * Keeps the view steady while the board's area changes width (a side panel
 * opening, the window resized): the middle of the board stays in the middle
 * and a selection that showed across the view keeps showing. Not while the
 * view follows someone or the agent, or while a pointer is held down.
 */

import { cameraForNewWidth } from '../lib/resize-view.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { usePresence } from '../state/presence.ts';
import { useSelection } from '../state/selection.ts';
import { followingAgentWork } from './follow-agent.ts';
import { contentBounds } from './navigation.ts';

let held = 0;

/** Counts pointers held down on the page; returns a function that stops. */
export function watchHeldPointers(): () => void {
  if (typeof window === 'undefined') return () => {};
  const down = (): void => void (held += 1);
  const up = (): void => void (held = Math.max(0, held - 1));
  window.addEventListener('pointerdown', down, true);
  window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', up, true);
  return () => {
    held = 0;
    window.removeEventListener('pointerdown', down, true);
    window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', up, true);
  };
}

/** Sets the view's new size, moving the camera as above when only the board is shown and the width changed. */
export function resizeView(width: number, height: number): void {
  const before = useCamera.getState();
  const moves =
    useBoard.getState().revealed &&
    before.width > 0 &&
    width > 0 &&
    width !== before.width &&
    held === 0 &&
    usePresence.getState().following === null &&
    !followingAgentWork();
  const camera = before.camera;
  before.setViewport(width, height);
  // A fit that followed the new size has already placed the view.
  if (!moves || useCamera.getState().camera !== camera) return;
  const ids = new Set(useSelection.getState().ids);
  const selected = ids.size === 0 ? [] : useBoard.getState().board.content.elements.filter((element) => ids.has(element.id));
  useCamera.getState().setCamera(cameraForNewWidth(camera, { w: before.width, h: before.height }, width, contentBounds(selected)));
}
