import { uiText } from '../i18n/labels.ts';
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import { announce, setWheelZooms, watchTrackpadZoom } from '@openartifactsai/editor-kit';
import { ChromeButton, ChromePopover, ToolButton, useWheelZooms } from '@openartifactsai/editor-kit/react';
import { clampZoom, gridBoardWidth, GRID_CONTROLS, GRID_GAP, GRID_NAME_HEIGHT, GRID_RAIL_HEIGHT, wheelPan, type GridBoard } from './grid.ts';
import { gridAction, zoomLimits, readZoom, SCALES, type GridAction } from './zoom.ts';
import * as words from './words.ts';

interface Props {
  root: RefObject<HTMLDivElement | null>;
  fit: number;
  zoom: number;
  setZoom: (z: number) => void;
  current: number;
  boards: GridBoard[];
}

interface Point {
  x: number;
  y: number;
}
const wheelFactor = (event: WheelEvent) => Math.exp(-Math.max(-60, Math.min(60, event.deltaY)) * 0.01);

function span(touches: TouchList) {
  const a = touches[0],
    b = touches[1];
  if (!a || !b) return null;
  const distance = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  return distance < 1 ? null : { distance, x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
}

// Pin a position inside one board. Inter-board gaps and title bars have fixed heights.
function pin(root: HTMLElement, point: Point): ((to: Point) => void) | null {
  let match: HTMLElement | null = null,
    shortest = Infinity;
  for (const board of root.querySelectorAll<HTMLElement>('[data-grid-board]')) {
    const r = board.getBoundingClientRect();
    const distance = Math.hypot(Math.max(0, r.left - point.x, point.x - r.right), Math.max(0, r.top - point.y, point.y - r.bottom));
    if (distance < shortest) {
      match = board;
      shortest = distance;
    }
    if (!distance) break;
  }
  if (!match) return null;
  const box = match.getBoundingClientRect();
  const u = (point.x - box.left) / Math.max(1, box.width),
    v = (point.y - box.top) / Math.max(1, box.height);
  return (to) => {
    const now = match.getBoundingClientRect();
    root.scrollBy(now.left + now.width * u - to.x, now.top + now.height * v - to.y);
  };
}

export function GridZoom({ root, fit, zoom, setZoom, current, boards }: Props): ReactElement {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [issue, setIssue] = useState('');
  const scrollZoom = useWheelZooms();
  const limits = zoomLimits(fit);
  const pct = limits.pct(zoom);
  const pinch = useRef<{ zoom: number; distance: number; restore: ReturnType<typeof pin> } | null>(null);
  const after = useRef<(() => void) | null>(null);
  const update = (next: number, adjust?: (() => void) | null, speak = true) => {
    next = clampZoom(next, limits.max);
    if (next === zoom) adjust?.();
    else after.current = adjust ?? null;
    setZoom(next);
    if (speak) announce(words.zoomPct(limits.pct(next)));
  };
  useLayoutEffect(() => {
    after.current?.();
    after.current = null;
  }, [zoom]);
  const act = (action: GridAction) => {
    const area = root.current;
    if (!area) return;
    if (action === 'fit') return update(1, () => area.scrollTo(0, 0));
    if (action === 'selection') {
      const board = boards[current];
      if (!board) return;
      const h = Math.min(
        area.clientHeight - GRID_NAME_HEIGHT - GRID_RAIL_HEIGHT - GRID_CONTROLS - GRID_GAP,
        (area.clientWidth - 2 * GRID_GAP) / gridBoardWidth(board.size, 1),
      );
      return update(h / fit, () => area.querySelectorAll('[data-grid-board]')[current]?.scrollIntoView({ inline: 'center', block: 'center' }));
    }
    update(action === 'actual' ? limits.fromPercent(100) : limits.next(zoom, action === 'bigger'));
  };
  const zoomAt = useEffectEvent((factor: number, x: number, y: number) => {
    if (!root.current || pinch.current || factor === 1) return;
    const point = { x, y };
    const keep = pin(root.current, point);
    update(zoom * factor, () => keep?.(point), false);
  });
  // The zoom controls sit beside the scrolling grid, over its lower edge.
  useEffect(() => {
    const element = root.current;
    if (!element?.parentElement) return;
    return watchTrackpadZoom(element.parentElement, element, wheelFactor, zoomAt);
  }, [root]);
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const keydown = (event: KeyboardEvent) => {
      const action = gridAction(event);
      if (
        !action ||
        event.defaultPrevented ||
        open ||
        document.querySelector('[role="dialog"]:not([data-toast]),[role="alertdialog"]:not([data-toast]),[role="menu"]')
      )
        return;
      if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable=true]')) return;
      event.preventDefault();
      event.stopPropagation();
      act(action);
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      if (scrollZoom && !event.shiftKey) {
        if (!event.deltaY) return;
        event.preventDefault();
        return zoomAt(wheelFactor(event), event.clientX, event.clientY);
      }
      const pan = wheelPan(event);
      if (pan) {
        event.preventDefault();
        element.scrollBy(pan.x, pan.y);
      }
    };
    const start = (event: TouchEvent) => {
      const initial = span(event.touches);
      if (!initial) {
        pinch.current = null;
        return;
      }
      event.preventDefault();
      pinch.current = { zoom, distance: initial.distance, restore: pin(element, initial) };
    };
    const move = (event: TouchEvent) => {
      const point = span(event.touches),
        before = pinch.current;
      if (!before || !point) return;
      event.preventDefault();
      update((before.zoom * point.distance) / before.distance, () => before.restore?.(point), false);
    };
    const stop = () => {
      pinch.current = null;
    };
    document.addEventListener('keydown', keydown, true);
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('touchstart', start, { passive: false });
    element.addEventListener('touchmove', move, { passive: false });
    element.addEventListener('touchend', stop);
    element.addEventListener('touchcancel', stop);
    return () => {
      document.removeEventListener('keydown', keydown, true);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('touchstart', start);
      element.removeEventListener('touchmove', move);
      element.removeEventListener('touchend', stop);
      element.removeEventListener('touchcancel', stop);
    };
  });
  const show = (isOpen: boolean) => {
    setOpen(isOpen);
    setDraft(null);
    setIssue('');
  };
  const choose = (value: number | null) => {
    if (value === null) {
      setIssue(uiText('Enter a positive percentage'));
      return;
    }
    const next = limits.fromPercent(value);
    update(next);
    show(false);
    if (value > limits.pct(limits.max) || value < limits.pct(limits.min)) announce(uiText('Zoom limit reached. {0}%', limits.pct(next)));
  };
  return (
    <div
      role="group"
      aria-label={words.ZOOM}
      className="absolute bottom-3 left-1/2 z-[1] flex -translate-x-1/2 items-center gap-0.5 rounded-[10px] bg-chrome p-0.5 shadow-chrome"
    >
      <ToolButton size="md" label={words.ZOOM_OUT} tipSide="top" icon={<Minus />} disabled={zoom <= limits.min} onClick={() => act('smaller')} />
      <button
        type="button"
        aria-label={words.zoomFit(pct)}
        title={uiText('Fit all (Shift+1)')}
        onClick={() => act('fit')}
        className="h-7 min-w-12 rounded-[8px] px-1.5 text-[13px] tabular-nums hover:bg-chrome-hover"
      >
        {words.zoomPct(pct)}
      </button>
      <ChromePopover
        side="top"
        label={uiText('Zoom options')}
        open={open}
        onOpenChange={show}
        className="w-52 p-2.5"
        trigger={
          <ChromeButton square aria-label={uiText('Zoom options')}>
            <ChevronDown className="size-3.5" />
          </ChromeButton>
        }
      >
        <form
          className="flex flex-col gap-2 text-[13px]"
          onSubmit={(e) => {
            e.preventDefault();
            choose(readZoom(draft ?? String(pct)));
          }}
        >
          <input
            className="h-8 w-full rounded-control border border-line bg-surface-2 px-2 text-fg"
            aria-label={uiText('Zoom percentage')}
            aria-invalid={!!issue}
            value={draft ?? words.zoomPct(pct)}
            onFocus={(e) => e.target.select()}
            onChange={(e) => {
              setDraft(e.target.value);
              setIssue('');
            }}
            inputMode="decimal"
          />
          {issue ? <span role="alert">{issue}</span> : null}
          <div className="grid grid-cols-3 gap-1">
            {SCALES.map((scale) => (
              <ChromeButton
                type="button"
                key={scale}
                disabled={scale < limits.pct(limits.min) || scale > limits.pct(limits.max)}
                onClick={() => choose(scale)}
              >
                {words.zoomPct(scale)}
              </ChromeButton>
            ))}
          </div>
          <ChromeButton
            type="button"
            onClick={() => {
              act('fit');
              show(false);
            }}
          >
            {uiText('Fit all')}
          </ChromeButton>
          <ChromeButton
            type="button"
            onClick={() => {
              act('selection');
              show(false);
            }}
          >
            {uiText('Zoom to selection')}
          </ChromeButton>
          <label className="flex items-center gap-2 border-t border-line pt-2">
            <input type="checkbox" checked={scrollZoom} onChange={(e) => setWheelZooms(e.target.checked)} />
            {uiText('Scroll to zoom')}
          </label>
        </form>
      </ChromePopover>
      <ToolButton size="md" label={words.ZOOM_IN} tipSide="top" icon={<Plus />} disabled={zoom >= limits.max} onClick={() => act('bigger')} />
    </div>
  );
}
