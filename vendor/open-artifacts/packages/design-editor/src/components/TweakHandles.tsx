/**
 * Handles on the canvas for the tweak in use in the Tweaks tab: a level
 * control gets a round handle beside the element, at its height; a point
 * control one on the element, where the point is. Dragging one sets the
 * value, as one undo step.
 */

import { useMemo, useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { resolveElement } from '@openartifactsai/dc';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { useLiveCamera } from '../services/camera-frame.ts';
import { boardApi } from '../services/frames.ts';
import { templateOf } from '../services/agent.ts';
import { endTweakDrag, setToolValues, startTweakDrag, toolsOn, useTweaks } from '../services/tweaks.ts';
import type { Control, ControlValue } from '../lib/tweaks/recipe.ts';

/** How far right of the element a level's handle sits, in screen pixels. */
const BESIDE = 16;

type Box = { x: number; y: number; w: number; h: number };

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
/** `value` kept between `low` and `high`. */
const between = (low: number, value: number, high: number): number => (value < low ? low : value > high ? high : value);

/** Where a control's handle is, as a share of the element's box, for its value. */
function spotOf(control: Control, value: ControlValue, box: Box): [number, number] {
  if (control.type === 'level') return [1 + BESIDE / Math.max(1, box.w), 1 - Number(value)];
  const [x, y] = Array.isArray(value) ? value : [0.5, 0.5];
  return [x, y];
}

function Handle({ at, box, within, onMove, onEnd }: { at: [number, number]; box: Box; within: Box; onMove(share: [number, number]): void; onEnd(): void }) {
  // The element as it was when the drag started: values are read against it, not a box that moves under the pointer.
  const held = useRef<Box | null>(null);
  const from = held.current ?? box;
  const end = () => {
    if (held.current === null) return;
    held.current = null;
    onEnd();
  };
  const move = (event: ReactPointerEvent<HTMLDivElement>) => {
    const host = event.currentTarget.offsetParent?.getBoundingClientRect();
    if (held.current === null || !host) return;
    onMove([(event.clientX - host.left - from.x) / from.w, (event.clientY - host.top - from.y) / from.h]);
  };
  return (
    <div
      data-tweak-handle=""
      aria-hidden="true"
      className="pointer-events-auto absolute z-10 h-6 w-6 rounded-full border-2 border-[#257de0] bg-white shadow-md touch-none cursor-grab active:cursor-grabbing pointer-coarse:h-8 pointer-coarse:w-8"
      style={{
        // Kept on the part of the element that shows; a level sits just past its right edge.
        left: between(within.x, from.x + from.w * at[0], within.x + within.w + BESIDE),
        top: between(within.y, from.y + from.h * at[1], within.y + within.h),
        transform: 'translate(-50%, -50%)',
      }}
      onPointerDown={(event) => {
        event.stopPropagation();
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        held.current = box;
      }}
      onPointerMove={move}
      onPointerUp={end}
      onLostPointerCapture={end}
    />
  );
}

export function TweakHandles() {
  const handles = useTweaks((s) => s.handles);
  const source = useDocument((s) => (handles ? (s.boards[handles.target.board]?.source ?? null) : null));
  const entry = useDocument((s) => (handles ? s.canvas.boards[handles.target.board] : undefined));
  const tick = useView((s) => s.layoutTick);
  const camera = useLiveCamera(handles !== null);
  const drag = useRef<string | null>(null);
  const element = useMemo(() => (handles && source ? resolveElement(templateOf(source), handles.target.tid, handles.target.path) : null), [handles, source]);
  const rect = useMemo(() => (handles ? (boardApi(handles.target.board)?.inspect(handles.target.tid)?.rect ?? null) : null), [handles, source, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!handles || !element || !entry || !rect) return null;
  const tools = toolsOn(element);
  const index = tools.findIndex((tool) => tool.recipe.name === handles.name);
  const tool = tools[index];
  const controls = tool?.recipe.controls.filter((control) => control.type === 'level' || control.type === 'point') ?? [];
  if (!tool || !controls.length) return null;
  const z = camera.zoom;
  const box: Box = { x: (entry.x + rect.x) * z + camera.x, y: (entry.y + rect.y) * z + camera.y, w: rect.width * z, h: rect.height * z };
  // The part of the element the artboard shows: a handle stays on it.
  const left = Math.max(rect.x, 0);
  const top = Math.max(rect.y, 0);
  const within: Box = {
    x: (entry.x + left) * z + camera.x,
    y: (entry.y + top) * z + camera.y,
    w: Math.max(0, Math.min(rect.x + rect.width, entry.w) - left) * z,
    h: Math.max(0, Math.min(rect.y + rect.height, entry.h) - top) * z,
  };
  const set = (control: Control, share: [number, number]) => {
    drag.current ??= startTweakDrag();
    const value: ControlValue = control.type === 'level' ? clamp01(1 - share[1]) : [clamp01(share[0]), clamp01(share[1])];
    setToolValues(handles.target, index, { [control.id]: value }, drag.current);
  };
  const done = () => {
    if (drag.current === null) return;
    drag.current = null;
    endTweakDrag();
  };
  return (
    <div className="pointer-events-none absolute inset-0" data-tweak-handles="">
      {controls.map((control) => (
        <Handle key={control.id} at={spotOf(control, tool.values[control.id] ?? control.default, box)} box={box} within={within} onMove={(share) => set(control, share)} onEnd={done} />
      ))}
    </div>
  );
}
