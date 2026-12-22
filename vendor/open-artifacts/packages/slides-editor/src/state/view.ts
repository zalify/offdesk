/**
 * The view store: what this tab shows and has selected. Nothing here is
 * saved to the artifact; a few preferences persist in localStorage.
 */

import { create } from 'zustand';
import { clampZoom } from '@openartifactsai/canvas-engine/camera';
import type { CopiedStyle } from '../lib/copied-style.ts';
import type { NodePath, ShapeKind } from '@openartifactsai/slides-core';
import { editorInCard } from '../lib/inline-view.ts';
import { PANEL_MIN_WIDTH, railFits } from '../lib/narrow.ts';
import { readNotesChoice, writeNotesChoice, type PresentMode } from '../lib/present-start.ts';

export type { PresentMode } from '../lib/present-start.ts';

/** The editor's faces. */
export type ViewMode = 'edit' | 'grid' | 'canvas';

/** What a click-drag on the stage draws. */
export type Tool = 'select' | 'text' | ShapeKind | 'connector';

/** A text element being typed into. */
export interface TextEdit {
  /** Restart a browser-owned editor at this position when its content is replaced. */
  refresh?: number;
  caret?: number;
  slideId: string;
  path: NodePath;
  /** A table cell (row, column) when editing a table. */
  cell?: readonly [number, number];
}

/** Presenting state. */
export interface Presenting {
  /** Slide the show starts at. */
  start: string;
  /** Open the speaker window too. */
  speaker: boolean;
  /** Where it plays (default full screen). */
  mode?: PresentMode;
  /**
   * One slide on its own, from a link: every build shown, arrows page whole
   * slides, no control bar or full screen.
   */
  only?: boolean;
}

/** Zoom of the stage: a factor, or fit to the window. */
export type Zoom = number | 'fit';

interface ViewState {
  mode: ViewMode;
  /**
   * Canvas view: a slide is being edited in place. The stage shows it with
   * its neighbours in place of the rail, and "Back to canvas" returns.
   */
  canvasEdit: boolean;
  /** Slide on the stage. */
  current: string | null;
  /** Selected elements of the slide on stage, most recent last. */
  selection: NodePath[];
  /** Selected slides in the rail / grid, most recent last (the current slide alone when empty). */
  slideSelection: string[];
  slideAnchor: string | null;
  /** Grid: selected section keys. */
  sectionSelection: string[];
  /** Grid: the section whose description is being typed (`-` the opening run). */
  editingSection: string | null;
  textEdit: TextEdit | null;
  /** The picture being cropped. */
  cropping: NodePath | null;
  zoom: Zoom;
  /** Fit factor last computed by the stage (for the zoom readout). */
  fitScale: number;
  tool: Tool;
  showRail: boolean;
  bottomRail: boolean;
  thumbWidth: number;
  sizeThumbnails(width: number): void;
  /** The window is wide enough for the rail beside the stage (see lib/narrow.ts). */
  railFits: boolean;
  /** A narrow window shows the rail anyway, until the window changes (View › Slide thumbnails). */
  railPeek: boolean;
  /** Compact panels are temporary. Desktop visibility preferences survive a phone or split view. */
  compact: boolean;
  propertiesPeek: boolean;
  /** Extra space when the top controls wrap. */
  topExtra: number;
  /** The edge lines' card is open over the stage (the text format strip steps aside). */
  edgeCardOpen: boolean;
  showProperties: boolean;
  showNotes: boolean;
  showRulers: boolean;
  findOpen: boolean;
  /** Path key currently hovered in the Layers panel. */
  hoveredLayer: string | null;
  /** Path key currently previewing its timing animation on stage. */
  previewTiming: string | null;
  presenting: Presenting | null;
  /** Counts shows started, so following the same link again starts afresh. */
  presentRun: number;
  /** The slide on screen in the show (null when not presenting); `current` stays the editor's slide until the show ends. */
  showing: string | null;
  /** The Present menu's "Speaker notes" box, remembered in this browser. */
  presentNotes: boolean;
  /** Copied style (Copy style / Paste style). */
  styleClipboard: CopiedStyle | null;
  /** Slide hovered in the rail / grid by a drag (insertion gap). */
  dropGap: number | null;

  setMode(mode: ViewMode): void;
  /** Canvas view: edits a slide in place (or returns to the canvas with null). */
  editOnCanvas(id: string | null): void;
  showSlide(id: string | null, options?: { keepSelection?: boolean }): void;
  select(paths: NodePath[]): void;
  selectSlides(ids: string[], anchor?: string): void;
  selectSections(keys: string[]): void;
  setEditingSection(key: string | null): void;
  startTextEdit(edit: TextEdit): void;
  endTextEdit(): void;
  setCropping(path: NodePath | null): void;
  setZoom(zoom: Zoom): void;
  setFitScale(scale: number): void;
  setTool(tool: Tool): void;
  toggle(panel: 'showRail' | 'bottomRail' | 'showProperties' | 'showNotes' | 'showRulers' | 'findOpen', value?: boolean): void;
  setHoveredLayer(key: string | null): void;
  setPreviewTiming(key: string | null): void;
  setRailFits(fits: boolean): void;
  present(presenting: Presenting | null): void;
  /** The show turned to this slide. */
  setShowing(id: string): void;
  setPresentNotes(on: boolean): void;
  setStyleClipboard(value: ViewState['styleClipboard']): void;
  setDropGap(gap: number | null): void;
}

const PREFS_KEY = 'open-artifacts-slides:view';

/** Panel preferences remembered across visits. */
function readPrefs(): Partial<Pick<ViewState, 'showRail' | 'bottomRail' | 'thumbWidth' | 'showProperties' | 'showNotes' | 'showRulers'>> {
  try {
    if (editorInCard()) return {};
    const raw = localStorage.getItem(PREFS_KEY);
    return raw ? (JSON.parse(raw) as Partial<Pick<ViewState, 'showRail' | 'bottomRail' | 'thumbWidth' | 'showProperties' | 'showNotes' | 'showRulers'>>) : {};
  } catch {
    return {};
  }
}

function writePrefs(state: Pick<ViewState, 'showRail' | 'bottomRail' | 'thumbWidth' | 'showProperties' | 'showNotes' | 'showRulers'>): void {
  try {
    if (editorInCard()) return;
    localStorage.setItem(PREFS_KEY, JSON.stringify({ showRail: state.showRail, bottomRail: state.bottomRail, thumbWidth: state.thumbWidth, showProperties: state.showProperties, showNotes: state.showNotes, showRulers: state.showRulers }));
  } catch {
    // Storage unavailable: preferences last for this visit only.
  }
}

const prefs = typeof window === 'undefined' ? {} : readPrefs();

const NOTES_KEY = 'open-artifacts.slides.speakerNotes';

function readPresentNotes(): boolean {
  try {
    return readNotesChoice(localStorage.getItem(NOTES_KEY));
  } catch {
    return false;
  }
}

function writePresentNotes(on: boolean): void {
  try {
    localStorage.setItem(NOTES_KEY, writeNotesChoice(on));
  } catch {
    // Storage unavailable: the choice lasts for this visit only.
  }
}

export const useView = create<ViewState>()((set, get) => ({
  mode: 'edit',
  canvasEdit: false,
  current: null,
  selection: [],
  slideSelection: [],
  slideAnchor: null,
  sectionSelection: [],
  editingSection: null,
  textEdit: null,
  cropping: null,
  zoom: 'fit',
  fitScale: 0.5,
  tool: 'select',
  showRail: prefs.showRail ?? true,
  bottomRail: prefs.bottomRail === true,
  thumbWidth: Number.isFinite(prefs.thumbWidth) ? prefs.thumbWidth! : 135,
  sizeThumbnails(width) {
    set({ thumbWidth: width });
    writePrefs(get());
  },
  railFits: typeof window === 'undefined' ? true : railFits(null, window.innerWidth),
  railPeek: false,
  compact: typeof window !== 'undefined' && window.innerWidth < PANEL_MIN_WIDTH,
  propertiesPeek: false,
  topExtra: 0,
  edgeCardOpen: false,
  showProperties: prefs.showProperties ?? true,
  showNotes: prefs.showNotes ?? false,
  showRulers: prefs.showRulers ?? false,
  findOpen: false,
  hoveredLayer: null,
  previewTiming: null,
  presenting: null,
  presentRun: 0,
  showing: null,
  presentNotes: typeof window === 'undefined' ? false : readPresentNotes(),
  styleClipboard: null,
  dropGap: null,

  setMode(mode) {
    set({ mode, canvasEdit: false, textEdit: null, cropping: null, tool: 'select', sectionSelection: mode === 'edit' ? [] : get().sectionSelection, editingSection: null });
  },
  editOnCanvas(id) {
    if (id === null) {
      set({ canvasEdit: false, selection: [], textEdit: null, cropping: null, tool: 'select' });
      return;
    }
    get().showSlide(id);
    set({ mode: 'canvas', canvasEdit: true, sectionSelection: [], editingSection: null });
  },
  showSlide(id, options = {}) {
    const state = get();
    if (state.current === id && options.keepSelection) return;
    set({
      current: id,
      slideAnchor: id,
      selection: options.keepSelection && state.current === id ? state.selection : [],
      textEdit: null,
      cropping: null,
      slideSelection: id ? (state.slideSelection.includes(id) && state.slideSelection.length > 1 ? state.slideSelection : [id]) : [],
    });
  },
  select(paths) {
    set({ selection: paths, cropping: null });
  },
  selectSlides(ids, anchor) {
    set({ slideSelection: ids, slideAnchor: anchor ?? ids[0] ?? null });
  },
  selectSections(keys) {
    set({ sectionSelection: keys });
  },
  setEditingSection(key) {
    set({ editingSection: key });
  },
  startTextEdit(edit) {
    set({ textEdit: edit, selection: [edit.path], cropping: null, tool: 'select' });
  },
  endTextEdit() {
    if (get().textEdit) set({ textEdit: null });
  },
  setCropping(path) {
    set({ cropping: path, textEdit: null });
  },
  setZoom(zoom) {
    set({ zoom: boundedZoom(zoom, get().fitScale) });
  },
  setFitScale(scale) {
    if (Math.abs(get().fitScale - scale) > 1e-4) set({ fitScale: scale, zoom: boundedZoom(get().zoom, scale) });
  },
  setTool(tool) {
    set({ tool, textEdit: tool === 'select' ? get().textEdit : null });
  },
  toggle(panel, value) {
    // A narrow window: the rail shows for now, and the remembered choice stays for a wide one.
    if (panel === 'showRail' && !get().railFits) {
      set({ railPeek: value ?? !get().railPeek, propertiesPeek: false });
      return;
    }
    if (panel === 'showProperties' && get().compact) {
      set({ propertiesPeek: value ?? !get().propertiesPeek, railPeek: false });
      return;
    }
    set({ [panel]: value ?? !get()[panel] } as Partial<ViewState>);
    writePrefs(get());
  },
  setHoveredLayer(key) {
    if (get().hoveredLayer !== key) set({ hoveredLayer: key });
  },
  setPreviewTiming(key) {
    if (get().previewTiming !== key) set({ previewTiming: key });
  },
  setRailFits(fits) {
    if (fits !== get().railFits) set({ railFits: fits, railPeek: false });
  },
  present(presenting) {
    set({ presenting, presentRun: get().presentRun + (presenting ? 1 : 0), showing: presenting?.start ?? null, textEdit: null, cropping: null });
  },
  setShowing(id) {
    if (get().presenting && get().showing !== id) set({ showing: id });
  },
  setPresentNotes(on) {
    set({ presentNotes: on });
    writePresentNotes(on);
  },
  setStyleClipboard(value) {
    set({ styleClipboard: value });
  },
  setDropGap(gap) {
    if (get().dropGap !== gap) set({ dropGap: gap });
  },
}));

/** The stage can magnify the fitted slide sixteenfold and always reach actual size. */
export function maxStageScale(fit: number): number {
  return Math.max(1, fit * 16);
}

function boundedZoom(zoom: Zoom, fit: number): Zoom {
  return zoom === 'fit' || zoom <= fit ? 'fit' : clampZoom(zoom, fit, maxStageScale(fit));
}

/** The stage scale in effect. */
export function stageScale(state: Pick<ViewState, 'zoom' | 'fitScale'>): number {
  return state.zoom === 'fit' ? state.fitScale : state.zoom;
}

/** The rail is wanted: the remembered choice in a wide window, or shown for now in a narrow one. */
export function railWanted(state: Pick<ViewState, 'showRail' | 'railFits' | 'railPeek'>): boolean {
  return state.railFits ? state.showRail : state.railPeek;
}

export function propertiesWanted(state: Pick<ViewState, 'compact' | 'propertiesPeek' | 'showProperties'>): boolean {
  return state.compact ? state.propertiesPeek : state.showProperties;
}

/** Keeps {@link ViewState.railFits} in step with the window's width. */
export function watchRailFit(): () => void {
  const update = (): void => {
    const view = useView.getState();
    view.setRailFits(railFits(view.railFits, window.innerWidth));
    const compact = window.innerWidth < PANEL_MIN_WIDTH;
    if (compact !== view.compact) useView.setState({ compact, propertiesPeek: false, railPeek: false });
  };
  update();
  window.addEventListener('resize', update);
  return () => window.removeEventListener('resize', update);
}
