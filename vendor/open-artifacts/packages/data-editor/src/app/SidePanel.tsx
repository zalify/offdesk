/**
 * The panel beside the page: Sources, Design or History. Its left edge
 * resizes it: drag it, click it to step through the widths (home, widest,
 * narrowest, the viewer's own), or use the arrow keys, Home (narrowest) and
 * End (widest) on the separator. In a narrow window the panel is a sheet under
 * the page whose top edge does the same with its height. A panel that opens
 * takes the focus: its first row's main control, else the panel itself.
 */

import { uiFormat } from '../i18n/locale.ts';
import { X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react';
import type { DashboardFile, Dataset } from '@openartifactsai/data-core';
import { IconButton, isComposingKey } from '@openartifactsai/ui';
import { DesignPanel } from '../design/DesignPanel.tsx';
import { HistoryPanel } from '../history/HistoryPanel.tsx';
import type { PageSnapshot } from '../page/runtime.ts';
import { SourcesPanel, type SourcesUsage } from '../sources/SourcesPanel.tsx';
import { useDatasets } from '../state/datasets.ts';
import { useCanAskAgent } from '../drafts/request.ts';
import { useShownContent } from '../state/shown.ts';
import { dragCover, type DragCover } from '@openartifactsai/ui/drag-cover';
import {
  clampPanelWidth,
  clampSheetHeight,
  closePanel,
  fitPanelWidth,
  nextPanelStop,
  ownPanelWidth,
  PAGE_MIN_WIDTH,
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  resizePress,
  setOwnPanelWidth,
  setOwnSheetHeight,
  setPanelWidth,
  setSheetHeight,
  SHEET_HOME_CSS,
  SHEET_MEDIA,
  sheetStops,
  usePanel,
  usePanels,
  panelButton,
  panelReturnTarget,
  type PanelId,
} from './panels.ts';
import { CLOSE_PANEL_LABEL, DESIGN_PANEL_NAME, HISTORY_PANEL_NAME, RESIZE_PANEL_LABEL, RESIZE_SHEET_LABEL, SOURCES_PANEL_NAME } from './words.ts';

const KEY_STEP = 16;
const panelWidthText = (width: number): string => uiFormat`${width} pixels wide`;
const sheetHeightText = (height: number): string => uiFormat`${height} pixels tall`;
const NAMES: Record<PanelId, string> = { sources: SOURCES_PANEL_NAME, design: DESIGN_PANEL_NAME, history: HISTORY_PANEL_NAME };

/** How the page uses each source, from the page's snapshot. */
export function sourcesUsage(
  usage: PageSnapshot['usage'],
  datasets: readonly Dataset[] = [],
  files: readonly DashboardFile[] = [],
): SourcesUsage | undefined {
  if (usage === null) return undefined;
  const read = new Set(usage.datasets);
  const unused = datasets.filter(
    (dataset) => !read.has(dataset.id) && dataset.source.kind !== 'calc' && !files.some((file) => file.text.includes(dataset.id)),
  );
  return {
    read: usage.datasets,
    unmarked: new Set(usage.unmarked),
    unread: new Set(usage.unread),
    unused: new Set(unused.map((dataset) => dataset.id)),
  };
}

/**
 * The widest the panel may be: {@link PANEL_MAX_WIDTH}, and no more than the stylesheet's `max-width` on it (the
 * page keeps {@link PAGE_MIN_WIDTH} of the panel's container) or the window allows.
 */
function widestPanel(panel: HTMLElement | null): number {
  const room = panel?.parentElement?.clientWidth;
  const byRoom = room === undefined || room <= 0 ? PANEL_MAX_WIDTH : room - PAGE_MIN_WIDTH;
  return Math.max(PANEL_MIN_WIDTH, Math.min(clampPanelWidth(PANEL_MAX_WIDTH, globalThis.innerWidth ?? Number.POSITIVE_INFINITY), byRoom));
}

function Resizer(): ReactElement {
  const width = usePanels((state) => state.width);
  const own = usePanels((state) => state.own);
  const handle = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; width: number; dragging: boolean } | null>(null);
  const cover = useRef<DragCover | null>(null);
  const [max, setMax] = useState(PANEL_MAX_WIDTH);

  // The room beside the page changes with the window: the widest stop follows, and a wider panel comes back in.
  useEffect(() => {
    const panel = handle.current?.parentElement ?? null;
    const container = panel?.parentElement ?? null;
    const measure = (): void => {
      const widest = widestPanel(panel);
      setMax(widest);
      fitPanelWidth(widest);
    };
    measure();
    if (container === null || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);
  useEffect(() => () => cover.current?.hide(), []);

  const stops = { home: clampPanelWidth(PANEL_DEFAULT_WIDTH), max, min: PANEL_MIN_WIDTH };
  const down = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    press.current = { x: event.clientX, y: event.clientY, width, dragging: false };
  };
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const pressed = press.current;
    if (pressed === null) return;
    if (!pressed.dragging && resizePress(event.clientX - pressed.x, event.clientY - pressed.y) !== 'drag') return;
    if (!pressed.dragging) {
      cover.current ??= dragCover(event.currentTarget.ownerDocument, 'col-resize');
      cover.current.show();
    }
    pressed.dragging = true;
    setPanelWidth(Math.min(max, pressed.width + (pressed.x - event.clientX)));
  };
  const up = (event: PointerEvent<HTMLDivElement>): void => {
    const pressed = press.current;
    press.current = null;
    cover.current?.hide();
    if (pressed === null) return;
    if (pressed.dragging) {
      const own = ownPanelWidth(usePanels.getState().width, stops);
      if (own !== null) setOwnPanelWidth(own);
      return;
    }
    if (event.type !== 'pointerup' || resizePress(event.clientX - pressed.x, event.clientY - pressed.y) !== 'click') return;
    // Each click steps at once, so a double click steps twice.
    const current = usePanels.getState();
    setPanelWidth(nextPanelStop(current.width, { ...stops, own: current.own }));
  };
  const key = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (isComposingKey(event.nativeEvent)) return;
    const delta = event.key === 'ArrowLeft' ? KEY_STEP : event.key === 'ArrowRight' ? -KEY_STEP : 0;
    if (event.key === 'Home') setPanelWidth(PANEL_MIN_WIDTH);
    else if (event.key === 'End') setPanelWidth(max);
    else if (delta !== 0) setPanelWidth(Math.min(max, width + delta));
    else return;
    event.preventDefault();
  };
  return (
    <div
      ref={handle}
      role="separator"
      aria-orientation="vertical"
      aria-label={RESIZE_PANEL_LABEL}
      aria-valuemin={PANEL_MIN_WIDTH}
      aria-valuemax={max}
      aria-valuenow={width}
      aria-valuetext={panelWidthText(width)}
      data-own-width={own ?? undefined}
      tabIndex={0}
      className="dash-panel-resizer"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
    />
  );
}

function subscribeToMedia(query: string, onChange: () => void): () => void {
  const list = globalThis.matchMedia?.(query);
  list?.addEventListener('change', onChange);
  return () => list?.removeEventListener('change', onChange);
}

/** Whether the window is narrow enough that the panel is a sheet under the page. */
function useSheetLayout(): boolean {
  return useSyncExternalStore(
    (onChange) => subscribeToMedia(SHEET_MEDIA, onChange),
    () => globalThis.matchMedia?.(SHEET_MEDIA).matches ?? false,
    () => false,
  );
}

function subscribeToResize(onChange: () => void): () => void {
  globalThis.addEventListener?.('resize', onChange);
  return () => globalThis.removeEventListener?.('resize', onChange);
}

function useViewportHeight(): number {
  return useSyncExternalStore(subscribeToResize, () => globalThis.innerHeight ?? 800, () => 800);
}

/** The sheet's height now and its stops; `css` is what the sheet is drawn at. */
function useSheetHeight(): { now: number; css: string; stops: ReturnType<typeof sheetStops>; own: number | null } {
  const chosen = usePanels((state) => state.sheet);
  const own = usePanels((state) => state.sheetOwn);
  const stops = sheetStops(useViewportHeight());
  const now = chosen === null ? stops.home : clampSheetHeight(chosen, stops);
  return { now, css: chosen === null ? SHEET_HOME_CSS : `${now}px`, stops, own: own === null ? null : clampSheetHeight(own, stops) };
}

/**
 * The sheet's top edge: drag it, click it to step through the heights (home, tallest, shortest, the viewer's own),
 * or use the arrow keys, Home (shortest) and End (tallest).
 */
function SheetResizer({ sheet }: { sheet: ReturnType<typeof useSheetHeight> }): ReactElement {
  const { now, stops, own } = sheet;
  const press = useRef<{ x: number; y: number; height: number; chosen: number | null; dragging: boolean } | null>(null);
  const cover = useRef<DragCover | null>(null);
  useEffect(() => () => cover.current?.hide(), []);
  const setHeight = (height: number): void => setSheetHeight(clampSheetHeight(height, stops));
  const down = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    press.current = { x: event.clientX, y: event.clientY, height: now, chosen: usePanels.getState().sheet, dragging: false };
  };
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const pressed = press.current;
    if (pressed === null) return;
    if (!pressed.dragging && resizePress(event.clientY - pressed.y, event.clientX - pressed.x) !== 'drag') return;
    if (!pressed.dragging) {
      cover.current ??= dragCover(event.currentTarget.ownerDocument, 'row-resize');
      cover.current.show();
    }
    pressed.dragging = true;
    setHeight(pressed.height - (event.clientY - pressed.y));
  };
  const up = (event: PointerEvent<HTMLDivElement>): void => {
    const pressed = press.current;
    press.current = null;
    cover.current?.hide();
    if (pressed === null) return;
    if (pressed.dragging) {
      const dragged = usePanels.getState().sheet ?? stops.home;
      // A drag that ends where it began leaves the height as it was chosen.
      if (dragged === pressed.height) return setSheetHeight(pressed.chosen);
      if (ownPanelWidth(dragged, stops) !== null) setOwnSheetHeight(dragged);
      return;
    }
    if (event.type !== 'pointerup' || resizePress(event.clientY - pressed.y, event.clientX - pressed.x) !== 'click') return;
    step();
  };
  const step = (): void => {
    const next = nextPanelStop(now, { ...stops, own });
    if (next === now) return;
    setSheetHeight(next === stops.home ? null : next);
  };
  const key = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (isComposingKey(event.nativeEvent) || event.altKey || event.metaKey || event.ctrlKey) return;
    const delta = event.key === 'ArrowUp' ? KEY_STEP : event.key === 'ArrowDown' ? -KEY_STEP : 0;
    if (event.key === 'Home') setSheetHeight(stops.min);
    else if (event.key === 'End') setSheetHeight(stops.max);
    else if (delta !== 0) setHeight(now + delta);
    else return;
    event.preventDefault();
  };
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={RESIZE_SHEET_LABEL}
      aria-valuemin={stops.min}
      aria-valuemax={stops.max}
      aria-valuenow={now}
      aria-valuetext={sheetHeightText(now)}
      tabIndex={0}
      className="dash-sheet-resizer"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onKeyDown={key}
    >
      <span aria-hidden="true" className="dash-sheet-grab" />
    </div>
  );
}

function Titled({ id, children }: { id: PanelId; children: ReactElement }): ReactElement {
  return (
    <>
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        <h2 className="min-w-0 flex-1 truncate text-[14px] font-semibold text-fg">{NAMES[id]}</h2>
        <IconButton size="sm" label={CLOSE_PANEL_LABEL} icon={<X className="size-4" />} onClick={() => closePanel(id)} />
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
    </>
  );
}

/** Where the focus goes in a panel that opens: a row's run-as control, else the first row's main control, else the panel. */
export const PANEL_FOCUS_TARGETS = ['[data-runs-as]', '[data-row-main]'] as const;

function panelFocusTarget(panel: HTMLElement): HTMLElement {
  for (const selector of PANEL_FOCUS_TARGETS) {
    const found = panel.querySelector<HTMLElement>(selector);
    if (found !== null) return found;
  }
  return panel;
}

/** Whether the last thing the viewer did was press with a pointer, so a panel it opened takes the focus without a ring. */
function usePointerLast(): { readonly current: boolean } {
  const pointer = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    window.addEventListener('pointerdown', () => (pointer.current = true), options);
    window.addEventListener(
      'keydown',
      (event) => {
        if (!isComposingKey(event)) pointer.current = false;
      },
      options,
    );
    return () => controller.abort();
  }, []);
  return pointer;
}

export interface SidePanelProps {
  usage: PageSnapshot['usage'];
  onAskWhy?: (datasets: Dataset[]) => void;
}

export function SidePanel({ usage, onAskWhy }: SidePanelProps): ReactElement | null {
  const panel = usePanel();
  const width = usePanels((state) => state.width);
  const datasets = useDatasets((state) => state.datasets);
  const files = useShownContent().content.files;
  const used = useMemo(() => sourcesUsage(usage, datasets, files), [usage, datasets, files]);
  const aside = useRef<HTMLElement>(null);
  const pointerLast = usePointerLast();
  const asSheet = useSheetLayout();
  const sheet = useSheetHeight();
  // A panel that opens takes the focus on the next frame, once its rows are drawn.
  useEffect(() => {
    if (panel === null) return;
    const frame = requestAnimationFrame(() => {
      const root = aside.current;
      // A panel whose own controls already took the focus keeps it there.
      if (root === null || root.contains(document.activeElement)) return;
      const options: FocusOptions & { focusVisible?: boolean } = { preventScroll: true };
      if (pointerLast.current) options.focusVisible = false;
      panelFocusTarget(root).focus(options);
    });
    return () => cancelAnimationFrame(frame);
  }, [panel, pointerLast]);
  // A panel that closes while nothing has the focus (it was inside the panel) hands it back to the panel's button.
  const lastPanel = useRef(panel);
  useEffect(() => {
    const closed = lastPanel.current;
    lastPanel.current = panel;
    if (closed === null || panel !== null || !document.hasFocus()) return;
    const active = document.activeElement;
    if (active === null || active === document.body) panelReturnTarget(closed)?.focus({ preventScroll: true });
  }, [panel]);
  // Asking going away in the Properties panel takes its controls with it; the focus they had goes to the Properties button.
  const canAsk = useCanAskAgent();
  useEffect(() => {
    if (!canAsk && panel === 'design' && document.hasFocus() && document.activeElement === document.body) panelButton('design')?.focus({ preventScroll: true });
  }, [canAsk, panel]);
  if (panel === null) return null;
  return (
    <aside
      ref={aside}
      tabIndex={-1}
      className="dash-side outline-none"
      aria-label={NAMES[panel]}
      style={asSheet ? { height: sheet.css } : { width }}
      data-uncommentable=""
      data-panel={panel}
      data-sheet={asSheet ? '' : undefined}
    >
      {asSheet ? <SheetResizer sheet={sheet} /> : <Resizer />}
      {panel === 'sources' ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <SourcesPanel usage={used} onClose={() => closePanel('sources')} {...(onAskWhy === undefined ? {} : { onAskWhy })} />
        </div>
      ) : panel === 'design' ? (
        <Titled id="design">
          <DesignPanel />
        </Titled>
      ) : (
        <Titled id="history">
          <HistoryPanel />
        </Titled>
      )}
    </aside>
  );
}
