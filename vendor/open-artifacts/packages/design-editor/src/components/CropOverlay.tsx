/**
 * The image crop editor: over the `<img>` (or `<video>`) being cropped, the
 * whole element shows uncropped, the parts the crop cuts away are dimmed and
 * the crop frame is drawn with eight handles. Drag a handle (Shift on a
 * corner keeps the aspect) or the frame; the edit lands on release as
 * `clip-path: inset(…)` (lib/crop.ts). Enter or Escape ends cropping; so
 * does Undo, which leaves each drag already saved for the next Undo.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { attributeValue, resolveElement, styleMap } from '@openartifactsai/dc';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { cropShortcuts, useSingleKeys } from '../services/single-keys.ts';
import { useLiveCamera } from '../services/camera-frame.ts';
import { boardApi } from '../services/frames.ts';
import { templateOf } from '../services/agent.ts';
import { edit } from '../services/commands.ts';
import { announce } from '../services/announce.ts';
import { isTextField } from '@openartifactsai/editor-kit';
import { isComposingKey } from '@openartifactsai/ui';
import { liveElementOf } from '../services/capture.ts';
import { changeElementCrop, viewBoxCrop } from '../lib/element-crop.ts';
import { CROP_MESSAGES, cropKeyAction } from '../lib/note-crop.ts';
import { endsMode, isUndoKey } from '../lib/mode-keys.ts';
import { CROP_HANDLES, dragCrop, formatInset, parseInset, type CropHandle, type Insets } from '../lib/crop.ts';
import { isElementLocked } from '../lib/locks.ts';
import { refuseLocked } from '../services/locks.ts';

const CURSOR: Record<CropHandle, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
  move: 'move',
};

/** Said when Undo ends a cropping whose drags were saved. */
export const CROP_ENDED_BY_UNDO = uiText('Cropping ended. Edges you dragged stay cropped. Press Undo again to undo the last drag.');

export function CropOverlay() {
  const crop = useView((s) => s.crop);
  const camera = useLiveCamera(crop !== null);
  const tick = useView((s) => s.layoutTick);
  const entry = useDocument((s) => (crop ? s.canvas.boards[crop.board] : undefined));
  const source = useDocument((s) => (crop ? (s.boards[crop.board]?.source ?? null) : null));
  const [live, setLive] = useState<Insets | null>(null);
  const drag = useRef<{ handle: CropHandle; x: number; y: number; start: Insets } | null>(null);
  // Whether a drag of this cropping was saved.
  const dragged = useRef(false);
  const original = useRef<{ crop: typeof crop; src: string | undefined } | null>(null);
  const keyGroup = useRef('');

  const rect = useMemo(() => {
    if (!crop) return null;
    try {
      return boardApi(crop.board)?.rects([crop.tid])[crop.tid]?.[crop.instance] ?? null;
    } catch {
      return null;
    }
  }, [crop, tick, source]); // eslint-disable-line react-hooks/exhaustive-deps

  const element = useMemo(() => (crop && source ? resolveElement(templateOf(source), crop.tid, crop.path) : null), [crop, source]);
  const written = element ? styleMap(attributeValue(element, 'style') ?? '')['clip-path'] : undefined;
  const locked = element ? isElementLocked(element) : false;

  // A locked image is not cropped.
  useEffect(() => {
    if (!crop || !locked) return;
    useView.getState().setCrop(null);
    refuseLocked();
  }, [crop, locked]);

  const src = element && attributeValue(element, 'src');
  useEffect(() => {
    if (!crop) {
      original.current = null;
      drag.current = null;
      setLive(null);
      return;
    }
    if (original.current?.crop !== crop) {
      original.current = { crop, src: src ?? undefined };
      dragged.current = false;
      keyGroup.current = `crop-${Date.now()}`;
      announce(!CSS.supports('object-view-box', 'inset(1%)') ? CROP_MESSAGES.edgesOnly
        : useSingleKeys.getState().on ? CROP_MESSAGES.started : CROP_MESSAGES.artboardFocused);
    } else if (!element || (src ?? undefined) !== original.current.src) {
      drag.current = null;
      useView.getState().setCrop(null);
      announce(CROP_MESSAGES.changed);
    }
  }, [crop, element, src]);

  // While cropping, the whole image shows (the dimmed parts are what the crop cuts away).
  useEffect(() => {
    if (!crop) return;
    const frame = requestAnimationFrame(() => boardApi(crop.board)?.preview(crop.tid, { 'clip-path': 'none' }));
    return () => {
      cancelAnimationFrame(frame);
      boardApi(crop.board)?.preview(crop.tid, null);
    };
  }, [crop, source]);

  // Enter or Escape ends cropping. Undo ends it too: the drags stay saved, and the next Undo takes back the last one.
  useEffect(() => {
    if (!crop) return;
    const onKey = (event: KeyboardEvent): void => {
      if (isComposingKey(event) || event.defaultPrevented) return;
      const field = isTextField(event.target);
      const target = event.target instanceof Element ? event.target : null;
      if ((event.key === 'Enter' || event.key === ' ') && target?.closest('button, [role="button"]')) return;
      const action = cropKeyAction({ key: event.key, code: event.code, meta: event.metaKey || event.ctrlKey, alt: event.altKey, shift: event.shiftKey }, cropShortcuts(target));
      if (!field && rect && element && (action.kind === 'zoom' || action.kind === 'move')) {
        event.preventDefault();
        event.stopPropagation();
        const supported = CSS.supports('object-view-box', 'inset(1%)');
        if (action.kind === 'zoom' && !supported) return announce(CROP_MESSAGES.unsupported);
        const node = liveElementOf(crop.board, crop);
        const image = node && 'naturalWidth' in node ? node as HTMLImageElement : null;
        const video = node && 'videoWidth' in node ? node as HTMLVideoElement : null;
        const natural = { w: image?.naturalWidth || video?.videoWidth || 0, h: image?.naturalHeight || video?.videoHeight || 0 };
        if (!node || !natural.w || !natural.h || !rect.width || !rect.height) return announce(CROP_MESSAGES.unloaded);
        const frame = { x: 0, y: 0, w: rect.width, h: rect.height };
        const style = styleMap(attributeValue(element, 'style') ?? '');
        const shown = getComputedStyle(node);
        const current = viewBoxCrop(natural, frame, style['object-view-box'] ?? shown.getPropertyValue('object-view-box'), style['object-position'] ?? shown.objectPosition);
        const { limited, patch } = changeElementCrop(natural, frame, current, action);
        if (limited) announce(CROP_MESSAGES.limit);
        if (edit(crop.board, { kind: 'style', targets: [{ tid: crop.tid, path: crop.path }], patch }, { coalesce: keyGroup.current })) dragged.current = true;
        return;
      }
      const undo = isUndoKey(event, field);
      if (!undo && !endsMode(event, field)) return;
      event.preventDefault();
      event.stopPropagation();
      useView.getState().setCrop(null);
      announce(!undo ? uiText('Crop done') : dragged.current ? CROP_ENDED_BY_UNDO : uiText('Cropping cancelled.'));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [crop, rect, element]);

  if (!crop || !entry || !rect || !element || locked) return null;
  const { width, height } = rect;
  const insets = live ?? parseInset(written, width, height);
  const z = camera.zoom;
  const left = (entry.x + rect.x) * z + camera.x;
  const top = (entry.y + rect.y) * z + camera.y;
  const frame = { left: left + insets.left * z, top: top + insets.top * z, width: (width - insets.left - insets.right) * z, height: (height - insets.top - insets.bottom) * z };

  const begin = (handle: CropHandle) => (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.preventDefault();
    drag.current = { handle, x: event.clientX, y: event.clientY, start: insets };
    const move = (e: PointerEvent): void => {
      const d = drag.current;
      if (!d || useView.getState().crop !== crop) return;
      const next = dragCrop(d.start, d.handle, (e.clientX - d.x) / z, (e.clientY - d.y) / z, width, height, e.shiftKey);
      setLive(next);
    };
    const up = (e: PointerEvent): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      const d = drag.current;
      drag.current = null;
      if (!d || useView.getState().crop !== crop) return;
      const next = dragCrop(d.start, d.handle, (e.clientX - d.x) / z, (e.clientY - d.y) / z, width, height, e.shiftKey);
      setLive(null);
      if (edit(crop.board, { kind: 'style', targets: [{ tid: crop.tid, path: crop.path }], patch: { 'clip-path': formatInset(next) } })) dragged.current = true;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const pos = (handle: Exclude<CropHandle, 'move'>) => ({
    left: handle.includes('w') ? frame.left : handle.includes('e') ? frame.left + frame.width : frame.left + frame.width / 2,
    top: handle.includes('n') ? frame.top : handle.includes('s') ? frame.top + frame.height : frame.top + frame.height / 2,
  });

  return (
    <div className="absolute inset-0" data-crop-overlay={element.tag}
      aria-label={element.tag === 'video' ? uiText('Crop') : uiText('Crop image')} role="group">
      {/* The cut-away parts, dimmed. */}
      <svg className="pointer-events-none absolute inset-0 size-full">
        <path
          fillRule="evenodd"
          fill="rgb(0 0 0 / 0.45)"
          d={`M${left} ${top}h${width * z}v${height * z}h${-width * z}Z M${frame.left} ${frame.top}v${frame.height}h${frame.width}v${-frame.height}Z`}
        />
      </svg>
      <div
        className="pointer-events-auto absolute border border-white shadow-[0_0_0_1px_rgb(0_0_0/0.35)]"
        style={{ ...frame, cursor: CURSOR.move }}
        onPointerDown={begin('move')}
      >
        {/* Rule-of-thirds guides. */}
        <div className="pointer-events-none absolute inset-0 bg-[linear-gradient(to_right,transparent_33.2%,rgb(255_255_255/0.5)_33.3%,transparent_33.4%,transparent_66.6%,rgb(255_255_255/0.5)_66.7%,transparent_66.8%),linear-gradient(to_bottom,transparent_33.2%,rgb(255_255_255/0.5)_33.3%,transparent_33.4%,transparent_66.6%,rgb(255_255_255/0.5)_66.7%,transparent_66.8%)]" />
      </div>
      {CROP_HANDLES.map((handle) => {
        const p = pos(handle);
        const corner = handle.length === 2;
        return (
          <div
            key={handle}
            role="slider"
            aria-label={uiFormat`Crop ${handle}`}
            aria-valuenow={Math.round(handle.includes('n') ? insets.top : handle.includes('s') ? insets.bottom : handle.includes('w') ? insets.left : insets.right)}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 rounded-[2px] border border-[#257de0] bg-white shadow"
            style={{ left: p.left, top: p.top, width: corner ? 10 : handle === 'n' || handle === 's' ? 18 : 6, height: corner ? 10 : handle === 'e' || handle === 'w' ? 18 : 6, cursor: CURSOR[handle] }}
            onPointerDown={begin(handle)}
          />
        );
      })}
    </div>
  );
}
