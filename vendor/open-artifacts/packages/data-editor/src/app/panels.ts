/**
 * The side panel beside the page: Sources, Design or History, one at a time,
 * at a width the viewer drags or clicks through (kept in this browser, with
 * the last width dragged to as a stop of its own). Sources and History
 * keep their own open flags (`state/sources-ui.ts`, `history/store.ts`);
 * this module keeps them exclusive and closes Sources and Properties while
 * comments are on.
 */

import { create } from 'zustand';
import { announce } from '@openartifactsai/editor-kit';
import { toggleVersionHistory, useVersionHistory } from '../history/store.ts';
import { useShown } from '../state/shown.ts';
import { closeSources, openSources, useSourcesUi } from '../state/sources-ui.ts';
import {
  DESIGN_CLOSED_MESSAGE,
  DESIGN_OPEN_MESSAGE,
  HISTORY_CLOSED_MESSAGE,
  HISTORY_OPEN_MESSAGE,
  SOURCES_CLOSED_MESSAGE,
  SOURCES_OPEN_MESSAGE,
} from './words.ts';

export type PanelId = 'sources' | 'design' | 'history';

/** Marks the toolbar button that opens a panel (its value is the panel's id). */
export const PANEL_BUTTON_ATTRIBUTE = 'data-dash-panel-button';

/** The toolbar button that opens a panel, when the page draws one and it shows. */
export function panelButton(id: PanelId): HTMLElement | null {
  const button = document.querySelector<HTMLElement>(`[${PANEL_BUTTON_ATTRIBUTE}="${id}"]`);
  return button === null || button.getClientRects().length === 0 ? null : button;
}

/**
 * Where focus goes when a panel closes with nothing focused: the button that opens it, else the Sources button, else
 * the page's main area (the Shell may draw the buttons).
 */
export function panelReturnTarget(id: PanelId): HTMLElement | null {
  const button = panelButton(id) ?? panelButton('sources');
  if (button !== null) return button;
  const main = document.querySelector<HTMLElement>('main');
  if (main === null || main.closest('[inert], [aria-hidden="true"]') !== null) return null;
  if (!main.hasAttribute('tabindex')) main.tabIndex = -1;
  return main;
}

export const PANEL_MIN_WIDTH = 280;
export const PANEL_MAX_WIDTH = 720;
export const PANEL_DEFAULT_WIDTH = 380;
/** The page keeps at least this much room beside the panel. */
export const PAGE_MIN_WIDTH = 320;
const WIDTH_KEY = 'open-artifacts:data:panel-width';
/** The viewer's own width: the last one dragged to that is none of the other stops. */
const OWN_WIDTH_KEY = 'open-artifacts:data:panel-width-own';
/** A press on the resize handle that moves less than this (px) along it is a click; past it, a drag. */
export const RESIZE_DRAG_PX = 3;
/** A click may drift this far (px) across the handle. */
export const RESIZE_CLICK_DRIFT_PX = 8;

/** The widths a click on the resize handle steps through. */
export interface PanelStops {
  home: number;
  max: number;
  min: number;
  /** The viewer's own width, when there is one. */
  own: number | null;
}

/** The width after `width` when the handle is clicked: home, max, min, the viewer's own, then home again. */
export function nextPanelStop(width: number, stops: PanelStops): number {
  const order = [stops.home, stops.max, stops.min, ...(stops.own === null ? [] : [stops.own])].filter(
    (stop, index, all) => all.indexOf(stop) === index,
  );
  const at = order.indexOf(width);
  if (at === -1) return stops.max;
  return order[(at + 1) % order.length] ?? stops.home;
}

/** What a press on the handle became once it moved `dx` along and `dy` across it: still a click, a drag, or neither. */
export function resizePress(dx: number, dy: number): 'click' | 'drag' | 'none' {
  if (Math.abs(dx) > RESIZE_DRAG_PX) return 'drag';
  return Math.abs(dy) > RESIZE_CLICK_DRIFT_PX ? 'none' : 'click';
}

/** A dragged width is the viewer's own when it is none of the other stops. */
export function ownPanelWidth(width: number, stops: Omit<PanelStops, 'own'>): number | null {
  return width === stops.home || width === stops.max || width === stops.min ? null : width;
}

/** Narrower than this the panel is a sheet under the page, as tall as the viewer makes it. */
export const SHEET_MEDIA = '(max-width: 47.99rem)';
export const SHEET_MIN_HEIGHT = 160;
const SHEET_HOME_HEIGHT = 384;
/** The sheet's height before the viewer changes it. */
export const SHEET_HOME_CSS = `min(50dvh, ${SHEET_HOME_HEIGHT}px)`;
const SHEET_HEIGHT_KEY = 'open-artifacts:data:sheet-height';
const SHEET_OWN_KEY = 'open-artifacts:data:sheet-height-own';

/** The heights a press on the sheet's edge steps through in a window `viewport` tall (no taller than 85% of it). */
export function sheetStops(viewport: number): Omit<PanelStops, 'own'> {
  const half = Math.round(viewport / 2);
  return { home: Math.min(half, SHEET_HOME_HEIGHT), min: Math.min(half, SHEET_MIN_HEIGHT), max: Math.round(viewport * 0.85) };
}

export function clampSheetHeight(height: number, stops: Omit<PanelStops, 'own'>): number {
  return Math.min(stops.max, Math.max(stops.min, Math.round(height)));
}

/** A panel width kept between the bounds and clear of the page's least room. */
export function clampPanelWidth(width: number, viewport = Number.POSITIVE_INFINITY): number {
  const max = Math.max(PANEL_MIN_WIDTH, Math.min(PANEL_MAX_WIDTH, viewport - PAGE_MIN_WIDTH));
  if (!Number.isFinite(width)) return Math.min(PANEL_DEFAULT_WIDTH, max);
  return Math.round(Math.min(max, Math.max(PANEL_MIN_WIDTH, width)));
}

/** The panel shown for the open flags (History, then Properties, then Sources). */
export function shownPanel(open: { sources: boolean; design: boolean; history: boolean }): PanelId | null {
  if (open.history) return 'history';
  if (open.design) return 'design';
  if (open.sources) return 'sources';
  return null;
}

function readWidth(): number {
  try {
    const stored = Number(globalThis.localStorage?.getItem(WIDTH_KEY));
    return stored > 0 ? clampPanelWidth(stored) : PANEL_DEFAULT_WIDTH;
  } catch {
    return PANEL_DEFAULT_WIDTH;
  }
}

function readOwnWidth(): number | null {
  try {
    const stored = Number(globalThis.localStorage?.getItem(OWN_WIDTH_KEY));
    return stored > 0 ? clampPanelWidth(stored) : null;
  } catch {
    return null;
  }
}

function readStoredHeight(key: string): number | null {
  try {
    const stored = Number(globalThis.localStorage?.getItem(key));
    return stored > 0 ? Math.round(stored) : null;
  } catch {
    return null;
  }
}

function storeHeight(key: string, height: number | null): void {
  try {
    if (height === null) globalThis.localStorage?.removeItem(key);
    else globalThis.localStorage?.setItem(key, String(height));
  } catch {
    // Kept for this visit only.
  }
}

interface PanelsState {
  design: boolean;
  width: number;
  /** The viewer's own width (see {@link OWN_WIDTH_KEY}). */
  own: number | null;
  /** The sheet's chosen height; null keeps it at home. */
  sheet: number | null;
  /** The viewer's own sheet height: the last one dragged to that is none of the other stops. */
  sheetOwn: number | null;
}

export const usePanels = create<PanelsState>()(() => ({
  design: false,
  width: readWidth(),
  own: readOwnWidth(),
  sheet: readStoredHeight(SHEET_HEIGHT_KEY),
  sheetOwn: readStoredHeight(SHEET_OWN_KEY),
}));

/** Sets the sheet's height; null puts it back home. */
export function setSheetHeight(height: number | null): void {
  if (height === usePanels.getState().sheet) return;
  usePanels.setState({ sheet: height });
  storeHeight(SHEET_HEIGHT_KEY, height);
}

export function setOwnSheetHeight(height: number): void {
  if (height === usePanels.getState().sheetOwn) return;
  usePanels.setState({ sheetOwn: height });
  storeHeight(SHEET_OWN_KEY, height);
}

/** The open panel. */
export function usePanel(): PanelId | null {
  const sources = useSourcesUi((state) => state.open);
  const design = usePanels((state) => state.design);
  const history = useVersionHistory((state) => state.open);
  return shownPanel({ sources, design, history });
}

export function getPanel(): PanelId | null {
  return shownPanel({ sources: useSourcesUi.getState().open, design: usePanels.getState().design, history: useVersionHistory.getState().open });
}

export function openPanel(id: PanelId): void {
  if (id === 'sources') {
    if (!useSourcesUi.getState().open) openSources(useSourcesUi.getState().selected);
  } else if (id === 'design') usePanels.setState({ design: true });
  else toggleVersionHistory(true);
}

export function closePanel(id: PanelId | null = getPanel()): void {
  if (id === 'sources') closeSources();
  else if (id === 'design') usePanels.setState({ design: false });
  else if (id === 'history') toggleVersionHistory(false);
}

export function togglePanel(id: PanelId): void {
  if (getPanel() === id) closePanel(id);
  else openPanel(id);
}

export function setPanelWidth(width: number): void {
  const next = clampPanelWidth(width, globalThis.innerWidth ?? Number.POSITIVE_INFINITY);
  if (next === usePanels.getState().width) return;
  usePanels.setState({ width: next });
  try {
    globalThis.localStorage?.setItem(WIDTH_KEY, String(next));
  } catch {
    // Kept for this visit only.
  }
}

/** Keeps a dragged width as the viewer's own stop. */
export function setOwnPanelWidth(width: number | null): void {
  if (width === usePanels.getState().own) return;
  usePanels.setState({ own: width });
  try {
    if (width === null) globalThis.localStorage?.removeItem(OWN_WIDTH_KEY);
    else globalThis.localStorage?.setItem(OWN_WIDTH_KEY, String(width));
  } catch {
    // Kept for this visit only.
  }
}

/** Draws the panel no wider than `max` (the room left changed), keeping the width the viewer chose for later. */
export function fitPanelWidth(max: number): void {
  if (usePanels.getState().width > max) usePanels.setState({ width: Math.max(PANEL_MIN_WIDTH, Math.round(max)) });
}

const OPEN_WORDS: Record<PanelId, [string, string]> = {
  sources: [SOURCES_OPEN_MESSAGE, SOURCES_CLOSED_MESSAGE],
  design: [DESIGN_OPEN_MESSAGE, DESIGN_CLOSED_MESSAGE],
  history: [HISTORY_OPEN_MESSAGE, HISTORY_CLOSED_MESSAGE],
};

/** Keeps one panel open at a time, closes Sources and Properties while comments are on and reads the changes out. */
export function startPanels(): () => void {
  const opened = (id: PanelId): void => {
    if (id !== 'sources' && useSourcesUi.getState().open) closeSources();
    if (id !== 'design' && usePanels.getState().design) usePanels.setState({ design: false });
    if (id !== 'history' && useVersionHistory.getState().open) toggleVersionHistory(false);
  };
  const say = (id: PanelId, open: boolean): void => announce(OPEN_WORDS[id][open ? 0 : 1]);
  const stops = [
    useSourcesUi.subscribe((state, previous) => {
      if (state.open === previous.open) return;
      if (state.open) opened('sources');
      say('sources', state.open);
    }),
    usePanels.subscribe((state, previous) => {
      if (state.design === previous.design) return;
      if (state.design) opened('design');
      say('design', state.design);
    }),
    useVersionHistory.subscribe((state, previous) => {
      if (state.open === previous.open) return;
      if (state.open) opened('history');
      say('history', state.open);
    }),
    useShown.subscribe((state, previous) => {
      if (!state.commenting || previous.commenting) return;
      if (useSourcesUi.getState().open) closeSources();
      if (usePanels.getState().design) usePanels.setState({ design: false });
    }),
    useShown.subscribe((state, previous) => {
      if (state.editing && !previous.editing && usePanels.getState().design) usePanels.setState({ design: false });
    }),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
