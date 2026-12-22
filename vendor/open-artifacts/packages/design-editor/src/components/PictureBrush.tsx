/**
 * The Erase and Restore brush over a picture: the picture shows as it will
 * be saved, with what is erased faint beneath; painting erases (or brings
 * back) under a soft round brush. A bar above the canvas picks Erase or
 * Restore and the brush size, takes back strokes and saves (Done, or Enter);
 * Escape leaves without saving.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Eraser, Paintbrush, Undo2 } from 'lucide-react';
import { SliderInput, cn, isComposingKey, type SliderLook } from '@openartifactsai/ui';
import { isTextField } from '@openartifactsai/editor-kit';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { useLiveCamera } from '../services/camera-frame.ts';
import { boardApi } from '../services/frames.ts';
import { templateOf } from '../services/agent.ts';
import { resolveElement } from '@openartifactsai/dc';
import { announce } from '../services/announce.ts';
import { isUndoKey } from '../lib/mode-keys.ts';
import { BRUSH_MAX, BRUSH_MIN, PICTURE_WORDS, fittedPicture, type BrushMode } from '../lib/picture-cut.ts';
import {
  beginStroke,
  brushPictures,
  drawKept,
  finishBrush,
  hideRealPicture,
  paintStroke,
  pictureFit,
  setBrushMode,
  setBrushSize,
  undoStroke,
  usePictureEdit,
} from '../services/picture-edit.ts';

const SLIDER: SliderLook = {
  root: 'flex h-6 w-[120px] items-center px-1 data-[disabled]:opacity-40',
  track: 'h-[3px] w-full rounded-full bg-chrome-selected',
  indicator: 'rounded-full bg-chrome-accent',
  thumb: 'size-3.5 rounded-full bg-white shadow-[0_0_0_1px_rgb(0_0_0/0.12),0_1px_3px_rgb(0_0_0/0.2)] outline-none focus-visible:outline-2 focus-visible:outline-[#257de0]',
};

/** How faint what is erased shows while brushing. */
const GHOST = 0.22;

export function PictureBrush() {
  const brush = usePictureEdit((s) => s.brush);
  const mode = usePictureEdit((s) => s.mode);
  const size = usePictureEdit((s) => s.size);
  const strokes = usePictureEdit((s) => s.strokes);
  const saving = usePictureEdit((s) => s.saving);
  const drawn = usePictureEdit((s) => s.drawn);
  const camera = useLiveCamera(brush !== null);
  const tick = useView((s) => s.layoutTick);
  const entry = useDocument((s) => (brush ? s.canvas.boards[brush.board] : undefined));
  const source = useDocument((s) => (brush ? (s.boards[brush.board]?.source ?? null) : null));
  const canvas = useRef<HTMLCanvasElement>(null);
  const last = useRef<[number, number] | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);

  const rect = useMemo(() => {
    if (!brush) return null;
    try {
      return boardApi(brush.board)?.rects([brush.tid])[brush.tid]?.[0] ?? null;
    } catch {
      return null;
    }
  }, [brush, tick, source]); // eslint-disable-line react-hooks/exhaustive-deps
  const element = useMemo(() => (brush && source ? resolveElement(templateOf(source), brush.tid, brush.path) : null), [brush, source]);

  // The real picture hides while the brush draws its own.
  useEffect(() => {
    if (!brush) return;
    const frame = requestAnimationFrame(() => hideRealPicture(brush, true));
    return () => {
      cancelAnimationFrame(frame);
      hideRealPicture(brush, false);
    };
  }, [brush, source]);

  // The picture moved away or was removed: the brush ends without saving.
  useEffect(() => {
    if (brush && source !== null && !element) void finishBrush(false);
  }, [brush, source, element]);

  // Redraw after each change of the pixels.
  useEffect(() => {
    const pictures = brushPictures();
    if (canvas.current && pictures) drawKept(canvas.current, pictures, GHOST);
  }, [drawn, brush, rect]);

  // Enter saves, Escape leaves without saving, Undo takes back a stroke.
  useEffect(() => {
    if (!brush) return;
    const onKey = (event: KeyboardEvent): void => {
      const field = isTextField(event.target);
      if (isUndoKey(event, field)) {
        event.preventDefault();
        event.stopPropagation();
        undoStroke();
        return;
      }
      if (field || isComposingKey(event)) return;
      const key = event.key.toLowerCase();
      if (!event.ctrlKey && !event.metaKey && !event.altKey && (key === '[' || key === ']' || key === 'x')) {
        event.preventDefault();
        event.stopPropagation();
        const state = usePictureEdit.getState();
        if (state.saving) return;
        if (key === 'x') {
          if (event.repeat) return;
          const next = state.mode === 'erase' ? 'restore' : 'erase';
          setBrushMode(next);
          announce(PICTURE_WORDS[next]);
        } else {
          const size = Math.round(Math.max(BRUSH_MIN, Math.min(BRUSH_MAX, state.size * (key === '[' ? 0.8 : 1.25))));
          setBrushSize(size);
          announce(uiFormat`Brush size ${size}`);
        }
        return;
      }
      if (event.key === 'Enter' && event.target instanceof HTMLButtonElement && event.target.matches(':focus-visible')) return;
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        void finishBrush(event.key === 'Enter');
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [brush]);

  const pictures = brushPictures();
  if (!brush || !entry || !rect || !element || !pictures) return null;
  const z = camera.zoom;
  const box = { left: (entry.x + rect.x) * z + camera.x, top: (entry.y + rect.y) * z + camera.y, width: rect.width * z, height: rect.height * z };
  const fitted = fittedPicture(pictureFit(element), { width: box.width, height: box.height }, pictures.natural);
  /** Screen pixels to working pixels. */
  const per = pictures.width / Math.max(1, fitted.width);

  const at = (event: { clientX: number; clientY: number }, host: HTMLElement): [number, number] => {
    const bounds = host.getBoundingClientRect();
    return [(event.clientX - bounds.left) * per, (event.clientY - bounds.top) * per];
  };
  const down = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    if (event.button !== 0 || saving) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    beginStroke();
    const point = at(event, event.currentTarget);
    paintStroke(null, point, (size / 2) * per);
    last.current = point;
  };
  const move = (event: ReactPointerEvent<HTMLCanvasElement>): void => {
    const bounds = event.currentTarget.getBoundingClientRect();
    setPointer({ x: event.clientX - bounds.left + fitted.x, y: event.clientY - bounds.top + fitted.y });
    if (!last.current) return;
    const point = at(event, event.currentTarget);
    paintStroke(last.current, point, (size / 2) * per);
    last.current = point;
  };
  const up = (): void => {
    last.current = null;
  };

  const modes: { mode: BrushMode; label: string; icon: typeof Eraser }[] = [
    { mode: 'erase', label: PICTURE_WORDS.erase, icon: Eraser },
    { mode: 'restore', label: PICTURE_WORDS.restore, icon: Paintbrush },
  ];

  return (
    <div className="pointer-events-auto absolute inset-0" role="group" aria-label={uiFormat`${mode === 'erase' ? PICTURE_WORDS.erase : PICTURE_WORDS.restore} image`} onPointerDown={(event) => event.stopPropagation()}>
      <div className="absolute overflow-hidden outline outline-1 outline-[#257de0]" style={box}>
        <canvas
          ref={canvas}
          width={pictures.width}
          height={pictures.height}
          aria-label={uiText("Image")}
          className="absolute touch-none"
          style={{ left: fitted.x, top: fitted.y, width: fitted.width, height: fitted.height, cursor: 'none' }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          onPointerLeave={() => setPointer(null)}
        />
        {pointer ? (
          <div
            aria-hidden
            className="pointer-events-none absolute rounded-full border border-white shadow-[0_0_0_1px_rgb(0_0_0/0.45)]"
            style={{ left: pointer.x - size / 2, top: pointer.y - size / 2, width: size, height: size }}
          />
        ) : null}
      </div>
      <div
        role="toolbar"
        aria-label={uiText("Image brush")}
        aria-description={uiText("Use [ and ] to change brush size, X to switch between Erase and Restore, and Enter to save.")}
        className="absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-1 rounded-[12px] bg-chrome p-1.5 text-[13px] text-chrome-fg shadow-chrome-popup"
      >
        {modes.map(({ mode: each, label, icon: Icon }) => (
          <button
            key={each}
            type="button"
            aria-pressed={mode === each}
            aria-keyshortcuts="X"
            disabled={saving}
            className={cn('flex h-7 items-center gap-1.5 rounded-[6px] px-2 hover:bg-chrome-hover', mode === each && 'bg-chrome-selected')}
            onClick={() => setBrushMode(each)}
          >
            <Icon className="size-3.5" /> {label}
          </button>
        ))}
        <span className="mx-1 h-4 w-px bg-chrome-line" />
        <span className="whitespace-nowrap pl-1 text-chrome-muted">{PICTURE_WORDS.brushSize}</span>
        <SliderInput aria-label={PICTURE_WORDS.brushSize} look={SLIDER} min={BRUSH_MIN} max={BRUSH_MAX} value={size} disabled={saving} onChange={setBrushSize} onCommit={setBrushSize} />
        <span className="w-8 text-right tabular-nums text-chrome-muted">{size}</span>
        <span className="mx-1 h-4 w-px bg-chrome-line" />
        <button type="button" aria-label={PICTURE_WORDS.undoStroke} title={PICTURE_WORDS.undoStroke} disabled={saving || strokes === 0} className="flex size-7 items-center justify-center rounded-[6px] hover:bg-chrome-hover disabled:opacity-40" onClick={undoStroke}>
          <Undo2 className="size-3.5" />
        </button>
        <button
          type="button"
          disabled={saving}
          className="h-7 rounded-[6px] bg-chrome-accent px-3 font-medium text-white hover:opacity-90 disabled:opacity-60"
          autoFocus
          onClick={() => void finishBrush(true)}
        >
          {saving ? PICTURE_WORDS.saving : PICTURE_WORDS.done}
        </button>
      </div>
    </div>
  );
}
