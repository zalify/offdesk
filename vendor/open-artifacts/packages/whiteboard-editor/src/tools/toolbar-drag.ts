/**
 * Dragging a tool off the tool bar: a mouse press on Text, Section, Note or
 * Shapes (the button's `data-wb-drags`) carried over the board takes that
 * tool, so its ghost follows the pointer, and released over the board
 * places one there.
 */

import { screenToBoard } from '../lib/camera.ts';
import { canEditBoard } from '../services/actions.ts';
import { useCamera } from '../state/camera.ts';
import { useTool } from '../state/tool.ts';
import { placeToolItemAt, type DraggedTool } from './blocks.ts';

const DRAGGED_TOOLS: readonly DraggedTool[] = ['note', 'text', 'shape', 'container', 'table'];

/** The tool a `data-wb-drags` value names, if it can be dragged. */
export function draggedToolOf(value: string | undefined): DraggedTool | undefined {
  return DRAGGED_TOOLS.find((tool) => tool === value);
}

/** Listens for tools dragged off the tool bar onto `surface`; `pressing` tells whether a press on the board runs. Returns the remover. */
export function installToolbarDrag(surface: HTMLElement, pressing: () => boolean): () => void {
  let pressedOn: Element | null = null;
  const onDown = (event: PointerEvent): void => {
    pressedOn = event.button === 0 && event.target instanceof Element ? event.target : null;
  };
  const onReleased = (): void => {
    pressedOn = null;
  };
  const draggedTool = (event: PointerEvent): DraggedTool | undefined => {
    if (event.pointerType !== 'mouse' || pressedOn === null || pressing() || useTool.getState().commentMode || !canEditBoard()) return undefined;
    if (!(event.target instanceof Element) || event.target.closest('[data-wb-chrome],[data-no-pan]') !== null) return undefined;
    return draggedToolOf(pressedOn.closest<HTMLElement>('[data-wb-drags]')?.dataset.wbDrags);
  };
  const onMove = (event: PointerEvent): void => {
    if (event.buttons !== 1) return;
    const tool = draggedTool(event);
    if (tool !== undefined && tool !== useTool.getState().tool) useTool.getState().pick({ tool });
  };
  const onUp = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const tool = draggedTool(event);
    if (tool === undefined || tool !== useTool.getState().tool) return;
    const bounds = surface.getBoundingClientRect();
    placeToolItemAt(tool, screenToBoard(useCamera.getState().camera, { x: event.clientX - bounds.left, y: event.clientY - bounds.top }));
  };
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('pointerup', onReleased);
  window.addEventListener('pointercancel', onReleased);
  surface.addEventListener('pointermove', onMove);
  surface.addEventListener('pointerup', onUp);
  return () => {
    window.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('pointerup', onReleased);
    window.removeEventListener('pointercancel', onReleased);
    surface.removeEventListener('pointermove', onMove);
    surface.removeEventListener('pointerup', onUp);
  };
}
