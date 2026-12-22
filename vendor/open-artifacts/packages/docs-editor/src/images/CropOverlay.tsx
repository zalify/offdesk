/**
 * Crop mode: the whole picture over the text, the part kept framed and the rest dimmed. Eight crop handles (4 edges +
 * 4 corners) crop the frame, four zoom handles zoom the image, and keyboard navigation supports Tab across handles,
 * arrows to pan or nudge edges, +/- to zoom, Enter/Escape to finish and Undo to cancel, and Reset to restore the full image.
 */
import { announce } from '@openartifactsai/editor-kit';
import { Card, ChromeButton } from '@openartifactsai/editor-kit/react';
import { isComposingKey } from '@openartifactsai/ui';
import { type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, useEffect, useRef } from 'react';
import { useEditor } from '../editor/format.ts';
import { applyCrop, cancelCrop, findTarget, setCropRect } from './actions.ts';
import {
  type CropCorner,
  type CropHandle,
  type CropRect,
  FULL_CROP,
  dragCropHandle,
  nudgeCropHandle,
  panCropRect,
  zoomCropRect,
} from './geometry.ts';
import { type CropSession, getImages } from './store.ts';

const CROP_HANDLES: ReadonlyArray<{ id: CropHandle; label: string }> = [
  { id: 'n', label: 'Crop handle, top edge' },
  { id: 'ne', label: 'Crop handle, top right' },
  { id: 'e', label: 'Crop handle, right edge' },
  { id: 'se', label: 'Crop handle, bottom right' },
  { id: 's', label: 'Crop handle, bottom edge' },
  { id: 'sw', label: 'Crop handle, bottom left' },
  { id: 'w', label: 'Crop handle, left edge' },
  { id: 'nw', label: 'Crop handle, top left' },
];

const ZOOM_HANDLES: ReadonlyArray<{ id: CropCorner; label: string }> = [
  { id: 'nw', label: 'Zoom handle, top left' },
  { id: 'ne', label: 'Zoom handle, top right' },
  { id: 'se', label: 'Zoom handle, bottom right' },
  { id: 'sw', label: 'Zoom handle, bottom left' },
];

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph', 'Fn']);
const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** Mod-Z: leaves crop mode without keeping the crop. */
function isUndo(event: KeyboardEvent): boolean {
  const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z';
}

interface Drag {
  mode: 'crop' | 'zoom';
  handle: CropHandle;
  pointer: number;
  startY: number;
  /** The crop when this drag began, put back by Escape. */
  before: CropRect;
}

const percent = (value: number) => `${value * 100}%`;

export function CropOverlay({ session }: { session: CropSession }): ReactNode {
  const frame = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const state = useEditor(hold => hold.state);
  const { rect } = session;

  useEffect(() => frame.current?.focus({ preventScroll: true }), []);

  // The picture changed under crop mode (deleted, replaced, moved, or its tab closed): the frame no longer fits it.
  useEffect(() => {
    const current = getImages().crop;
    if (current && findTarget(current)?.pos !== current.pos) cancelCrop();
  }, [state]);

  // A press anywhere else keeps the crop, and goes on to do what it does there.
  useEffect(() => {
    const press = (event: PointerEvent) => {
      const at = event.target as Node | null;
      if (at && (frame.current?.contains(at) || bar.current?.contains(at))) return;
      applyCrop();
    };
    document.addEventListener('pointerdown', press, true);
    return () => document.removeEventListener('pointerdown', press, true);
  }, []);

  const pointAt = (event: ReactPointerEvent) => {
    const box = frame.current!.getBoundingClientRect();
    return { fx: (event.clientX - box.left) / box.width, fy: (event.clientY - box.top) / box.height };
  };

  const down = (mode: 'crop' | 'zoom', handle: CropHandle) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !event.isPrimary || drag.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { mode, handle, pointer: event.pointerId, startY: event.clientY, before: { ...rect } };
  };

  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const current = drag.current;
    const crop = getImages().crop;
    if (!current || !crop || current.pointer !== event.pointerId) return;
    if (current.mode === 'zoom') {
      const dy = current.startY - event.clientY;
      const factor = Math.exp(dy / 160);
      setCropRect(zoomCropRect(current.before, factor).rect);
      return;
    }
    const { fx, fy } = pointAt(event);
    setCropRect(dragCropHandle(crop.rect, current.handle, fx, fy, crop.entry));
  };

  const up = (event: ReactPointerEvent<HTMLElement>) => {
    if (drag.current?.pointer !== event.pointerId) return;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const zoomBy = (factor: number) => {
    const crop = getImages().crop;
    if (!crop) return;
    const result = zoomCropRect(crop.rect, factor);
    setCropRect(result.rect);
    if (result.limit === 'in') announce(`Zoom ${result.percent}%. It can\u2019t zoom in further.`);
    else if (result.limit === 'out') announce(`Zoom ${result.percent}%. It can\u2019t zoom out further.`);
    else announce(`Zoom ${result.percent}%.`);
  };

  const handleKey = (event: KeyboardEvent<HTMLElement>, activeHandle?: CropHandle) => {
    if (isComposingKey(event.nativeEvent) || MODIFIERS.has(event.key) || event.key === 'Tab') return;
    if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      event.stopPropagation();
      zoomBy(1.1);
      return;
    }
    if (event.key === '-' || event.key === '_') {
      event.preventDefault();
      event.stopPropagation();
      zoomBy(1 / 1.1);
      return;
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      const step = event.shiftKey ? 0.05 : 0.01;
      const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
      const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0;
      const crop = getImages().crop;
      if (!crop) return;
      setCropRect(activeHandle ? nudgeCropHandle(crop.rect, activeHandle, dx, dy) : panCropRect(crop.rect, dx, dy));
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.key === 'Escape') {
      const current = drag.current;
      if (current) {
        drag.current = null;
        setCropRect(current.before);
      } else applyCrop();
    } else if (event.key === 'Enter' && !drag.current) applyCrop();
    else if (isUndo(event)) cancelCrop();
  };

  const whole = rect.x === 0 && rect.y === 0 && rect.w === 1 && rect.h === 1;
  const { left, top, width, height } = session.frame;

  return (
    <>
      <div
        ref={frame}
        className="doc-crop absolute z-30"
        style={{ left, top, width, height }}
        tabIndex={0}
        role="group"
        aria-label="Crop image"
        aria-description="Drag to crop. Press Tab to pick a handle, arrows to adjust, plus or minus to zoom, Enter or Escape to apply, Undo to cancel."
        onKeyDown={event => handleKey(event)}
      >
        <img className="doc-crop-image" src={session.src} alt="" draggable={false} />
        <div className="doc-crop-window" style={{ left: percent(rect.x), top: percent(rect.y), width: percent(rect.w), height: percent(rect.h) }}>
          {CROP_HANDLES.map(handle => (
            <div
              key={handle.id}
              role="slider"
              tabIndex={0}
              aria-label={handle.label}
              aria-description="Drag to crop."
              data-crop-handle={handle.id}
              className={`doc-crop-handle doc-crop-handle-${handle.id}`}
              onPointerDown={down('crop', handle.id)}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              onKeyDown={event => handleKey(event, handle.id)}
            />
          ))}
          {ZOOM_HANDLES.map(handle => (
            <div
              key={`zoom-${handle.id}`}
              role="slider"
              tabIndex={0}
              aria-label={handle.label}
              aria-description="Drag to zoom."
              data-zoom-handle={handle.id}
              className={`doc-crop-zoom-handle doc-crop-zoom-${handle.id}`}
              onPointerDown={down('zoom', handle.id)}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
              onKeyDown={event => handleKey(event)}
            />
          ))}
        </div>
      </div>
      <Card
        ref={bar}
        className="absolute z-30 p-1"
        style={{ left: left + width / 2, top: top + height + 8, transform: 'translateX(-50%)' }}
        onMouseDown={event => event.preventDefault()}
      >
        <ChromeButton disabled={whole} onClick={() => setCropRect({ ...FULL_CROP })}>
          Reset
        </ChromeButton>
        <ChromeButton onClick={() => applyCrop()} className="font-medium text-chrome-accent">
          Done
        </ChromeButton>
      </Card>
    </>
  );
}
