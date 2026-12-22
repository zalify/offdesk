/**
 * The view store: what this viewer looks at and has selected. Nothing here
 * is saved to the artifact; parts of it are published as the view context.
 */

import { create } from 'zustand';
import type { BoardError, BoardRect, BoardSize, TextFormats } from '@openartifactsai/dc';
import type { ClosedNotices } from '../lib/board-errors.ts';
import { NO_SELECTION, normalSelection, type Selection } from '../lib/selection.ts';
import type { ScreenView } from '../lib/prototype-screens.ts';

/** Screen = world × zoom + (x, y). */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export const MIN_ZOOM = 0.01;
export const MAX_ZOOM = 8;

/** In-place text editing of one element. */
export interface TextEditState {
  board: string;
  tid: number;
  /** Text a prop or the script supplies: words only, no formatting. */
  plain?: boolean;
  /** Formatting at the caret (for the format bar). */
  formats?: TextFormats;
  /** The board asks for a link address for the selection. */
  link?: { href: string; collapsed: boolean; host: boolean; rect: BoardRect } | null;
}

/** Canvas tools. */
export type Tool = 'select' | 'hand' | 'board' | 'section' | 'sticky' | 'title' | 'rect' | 'oval' | 'line' | 'arrow' | 'table' | 'pen' | 'path' | 'image';

export type {
  BoardElements,
  ElementSelection,
  ElementsSelection,
  MixedSelection,
  ObjectsSelection,
  Selection,
  SelectionMember,
} from '../lib/selection.ts';
export { NO_SELECTION } from '../lib/selection.ts';

/** Runtime state of a mounted artboard frame. */
/** An artboard or a note under the pointer. */
export type HoverObject = { board: string; note?: undefined } | { note: string; board?: undefined };

export interface FrameInfo {
  booted: boolean;
  errors: BoardError[];
  size: BoardSize | null;
}

export interface ViewState {
  camera: Camera;
  /** Current page id (`null`: the canvas has no pages). */
  page: string | null;
  tool: Tool;
  selection: Selection;
  /** Element under the pointer. */
  hover: { board: string; tid: number; instance: number } | null;
  /** Artboard or note under the pointer (its hover ring, and what Alt measures to). */
  hoverObject: HoverObject | null;
  /** Alt is held: distances from the selection to what the pointer is on show. */
  altHeld: boolean;
  /** A field that should take focus once it shows (`board-name:<path>`). */
  focusRequest: string | null;
  /** The artboard the comment pointer rests on: kept live so its elements can be picked at any zoom (services/live.ts). */
  peek: string | null;
  /** In-place text editing. */
  textEdit: TextEditState | null;
  /** Words highlighted in an element while editing its text, kept after the edit ends until the selection moves; dropped once the text changes. */
  pickedWords: { board: string; tid: number; text: string; at: number } | null;
  /** The note whose text is being edited. */
  noteEdit: string | null;
  /** The image or video note being cropped (services/note-crop.ts holds the draft). */
  noteCrop: string | null;
  /** The artboard whose title is being renamed on the canvas. */
  renamingBoard: string | null;
  mode: 'canvas' | 'focused';
  /** The artboard shown in the focused view. */
  focused: string | null;
  focusedExportWidth: number | null;
  /** Zoom keys belong to the visible preview, even when the canvas is parked. */
  focusedZoom: ((step: -1 | 0 | 1) => void) | null;
  playing: string | null;
  /** Right panel. */
  panel: 'properties' | 'code' | 'tweaks' | 'theme';
  panelOpen: boolean;
  frames: Record<string, FrameInfo>;
  /** Bumped whenever rendered element rects may have moved. */
  layoutTick: number;
  /** Live tweak values per artboard (on top of `data-props` defaults). */
  overrides: Record<string, Record<string, unknown>>;
  /** The "Send to agent" composer is open. */
  composer: boolean;
  /** Space is held: drag pans. */
  spacePan: boolean;
  /** Stroke of new pencil drawings. */
  pen: PenStyle;
  /** The find bar is open. */
  findOpen: boolean;
  /** The canvas tools sit at the top of the window instead of the bottom. */
  toolbarTop: boolean;
  guidesVisible: boolean;
  canvasFps: boolean;
  /**
   * Prototype view: the one screen the canvas shows (null: the whole canvas).
   * The screen plays while the properties panel is closed; opening the panel
   * edits it. The panel keeps its own open state here (`canvasPanelOpen` is
   * the canvas's, given back on leaving).
   */
  screen: ScreenView | null;
  /** Whether the properties panel was open on the canvas when Prototype view started. */
  canvasPanelOpen: boolean;
  /** The screen shown last, where Prototype view starts again. */
  lastScreen: string | null;
  /** The screen to show again when the focused view, opened from Prototype view, closes. */
  screenBehind: string | null;
  /** Image crop mode: the `<img>` (or `<video>`) being cropped. */
  crop: { board: string; tid: number; path: number[]; instance: number } | null;
  /** The list of artboards with errors (top right) is open. */
  errorsOpen: boolean;
  /** Error notices this viewer closed (lib/board-errors.ts). */
  closedNotices: ClosedNotices;
  /** A fix request the agent could not be reached with, for the viewer to copy; `key` is the errors it was made from. */
  unsentFix: { key: string; text: string } | null;
}

/** Stroke of the pencil tool. */
export interface PenStyle {
  stroke: number;
  dash: 'solid' | 'dashed' | 'dotted';
}

/** Pencil stroke weights offered in the toolbar. */
export const PEN_WEIGHTS = [1.5, 3, 5, 8];

export interface ViewActions {
  setCamera(camera: Camera): void;
  setPage(page: string | null): void;
  setTool(tool: Tool): void;
  select(selection: Selection): void;
  setHover(hover: ViewState['hover']): void;
  setHoverObject(hover: HoverObject | null): void;
  setAltHeld(on: boolean): void;
  requestFocus(target: string | null): void;
  setPeek(peek: string | null): void;
  setTextEdit(edit: ViewState['textEdit']): void;
  setPickedWords(words: ViewState['pickedWords']): void;
  /** Updates the text edit in progress (nothing when none is). */
  patchTextEdit(patch: Partial<TextEditState>): void;
  setNoteEdit(id: string | null): void;
  setNoteCrop(id: string | null): void;
  setRenamingBoard(path: string | null): void;
  focus(path: string | null): void;
  play(path: string | null): void;
  setPanel(panel: ViewState['panel'], open?: boolean): void;
  togglePanel(): void;
  frame(path: string, patch: Partial<FrameInfo>): void;
  dropFrame(path: string): void;
  /** A frame let go of while its artboard stays (not live, see services/live.ts): keeps its errors and size. */
  parkFrame(path: string): void;
  tick(): void;
  setOverride(path: string, key: string, value: unknown): void;
  clearOverrides(path: string): void;
  setComposer(open: boolean): void;
  setSpacePan(on: boolean): void;
  setPen(patch: Partial<PenStyle>): void;
  setFindOpen(open: boolean): void;
  setToolbarTop(top: boolean): void;
  /** Shows a screen in Prototype view, or leaves it (null). Use services/prototype.ts, which also moves the camera. */
  setScreen(screen: ScreenView | null): void;
  setCrop(crop: ViewState['crop']): void;
  setErrorsOpen(open: boolean): void;
  setClosedNotices(closed: ClosedNotices): void;
  setUnsentFix(fix: ViewState['unsentFix']): void;
}

const TOOLBAR_KEY = 'mc-toolbar/top';
const GUIDES_KEY = 'design/layout-guides';
const FPS_KEY = 'design/canvas-fps';

function storedSwitch(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key);
    return fallback ? value !== 'off' : value === 'on';
  } catch {
    return fallback;
  }
}

function saveSwitch(key: string, enabled: boolean): void {
  try {
    localStorage.setItem(key, enabled ? 'on' : 'off');
  } catch {
    // The current tab can still choose its own view.
  }
}

export function toggleGuides(): void {
  const guidesVisible = !useView.getState().guidesVisible;
  useView.setState({ guidesVisible });
  saveSwitch(GUIDES_KEY, guidesVisible);
}

export function toggleCanvasFps(): void {
  const canvasFps = !useView.getState().canvasFps;
  useView.setState({ canvasFps });
  saveSwitch(FPS_KEY, canvasFps);
}

/** The tools sit at the bottom unless the viewer moved them to the top. */
function storedToolbarTop(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(TOOLBAR_KEY) === '1';
  } catch {
    return false;
  }
}

/** In Prototype view the screen plays while the properties panel is closed. */
const screenPlaying = (screen: ScreenView | null, panelOpen: boolean): string | null => (screen && !panelOpen ? screen.file : null);

/** Highlighted words outlive a selection change only when the same one element stays selected. */
function keepsPickedWords(words: ViewState['pickedWords'], selection: Selection): boolean {
  if (!words) return true;
  return selection.kind === 'elements' && selection.board === words.board && selection.items.length === 1 && selection.items[0]!.tid === words.tid;
}

export const useView = create<ViewState & ViewActions>()((set, get) => ({
  camera: { x: 0, y: 0, zoom: 1 },
  page: null,
  tool: 'select',
  selection: NO_SELECTION,
  hover: null,
  hoverObject: null,
  altHeld: false,
  focusRequest: null,
  peek: null,
  textEdit: null,
  pickedWords: null,
  noteEdit: null,
  noteCrop: null,
  renamingBoard: null,
  mode: 'canvas',
  focused: null,
  focusedExportWidth: null,
  focusedZoom: null,
  playing: null,
  panel: 'properties',
  panelOpen: false,
  frames: {},
  layoutTick: 0,
  overrides: {},
  composer: false,
  spacePan: false,
  pen: { stroke: 3, dash: 'solid' },
  findOpen: false,
  toolbarTop: storedToolbarTop(),
  guidesVisible: storedSwitch(GUIDES_KEY, true),
  canvasFps: storedSwitch(FPS_KEY, false),
  screen: null,
  canvasPanelOpen: false,
  lastScreen: null,
  screenBehind: null,
  crop: null,
  errorsOpen: false,
  closedNotices: {},
  unsentFix: null,

  setCamera(camera) {
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, camera.zoom));
    set({ camera: { ...camera, zoom } });
  },
  setPage(page) {
    const { screen, panelOpen } = get();
    if (get().page !== page) set({ page, playing: screenPlaying(screen, panelOpen), selection: NO_SELECTION, hover: null, hoverObject: null, peek: null, crop: null });
  },
  setTool(tool) {
    const { screen, panelOpen } = get();
    // A tool picked while a screen plays opens the properties panel, and the screen is edited.
    if (screen && !panelOpen && tool !== 'select') set({ tool, panel: 'properties', panelOpen: true, playing: null });
    else set({ tool, playing: screenPlaying(screen, panelOpen) });
  },
  select(selection) {
    const next = normalSelection(selection);
    const { screen, panelOpen } = get();
    // Something selected on a playing screen opens the panel to edit it.
    const opens = Boolean(screen && !panelOpen && next.kind !== 'none');
    set({
      selection: next,
      playing: opens ? null : screenPlaying(screen, panelOpen),
      noteEdit: null,
      ...(opens ? { panel: 'properties' as const, panelOpen: true } : {}),
      ...(get().crop ? { crop: null } : {}),
      ...(keepsPickedWords(get().pickedWords, next) ? {} : { pickedWords: null }),
    });
  },
  setHover(hover) {
    const current = get().hover;
    if (current?.board === hover?.board && current?.tid === hover?.tid && current?.instance === hover?.instance) return;
    set({ hover });
  },
  setHoverObject(hoverObject) {
    const current = get().hoverObject;
    if (current?.board === hoverObject?.board && current?.note === hoverObject?.note) return;
    set({ hoverObject });
  },
  setAltHeld(altHeld) {
    if (get().altHeld !== altHeld) set({ altHeld });
  },
  requestFocus(focusRequest) {
    if (get().focusRequest !== focusRequest) set({ focusRequest });
  },
  setPeek(peek) {
    if (get().peek !== peek) set({ peek });
  },
  setTextEdit(textEdit) {
    set({ textEdit });
  },
  setPickedWords(pickedWords) {
    const current = get().pickedWords;
    if (current === pickedWords || (current && pickedWords && JSON.stringify(current) === JSON.stringify(pickedWords))) return;
    set({ pickedWords });
  },
  patchTextEdit(patch) {
    const { textEdit } = get();
    if (textEdit) set({ textEdit: { ...textEdit, ...patch } });
  },
  setNoteEdit(noteEdit) {
    set({ noteEdit });
  },
  setNoteCrop(noteCrop) {
    if (get().noteCrop !== noteCrop) set({ noteCrop });
  },
  setRenamingBoard(renamingBoard) {
    set({ renamingBoard });
  },
  focus(path) {
    const { screen, canvasPanelOpen } = get();
    if (path) {
      // Opened from Prototype view: the view ends, and comes back when this closes.
      const leaving = screen ? { screen: null, screenBehind: screen.file, lastScreen: screen.file, panelOpen: canvasPanelOpen } : {};
      set({ mode: 'focused', focused: path, playing: null, hover: null, hoverObject: null, ...leaving });
      return;
    }
    // services/prototype.ts shows `screenBehind` again.
    set({ mode: 'canvas', focused: null });
  },
  play(path) {
    const { screen } = get();
    // In Prototype view the screen plays while the panel is closed: stopping it opens the panel.
    if (screen && path === null) {
      set({ playing: null, panel: 'properties', panelOpen: true });
      return;
    }
    if (screen && path === screen.file) {
      set({ playing: path, panelOpen: false, hover: null, selection: NO_SELECTION, tool: 'select', noteEdit: null, textEdit: null });
      return;
    }
    set({ playing: path, hover: null, selection: NO_SELECTION, tool: 'select', noteEdit: null, textEdit: null });
  },
  setPanel(panel, open = true) {
    set({ panel, panelOpen: open, ...(get().screen ? { playing: screenPlaying(get().screen, open) } : {}) });
  },
  togglePanel() {
    const open = !get().panelOpen;
    set({ panelOpen: open, ...(get().screen ? { playing: screenPlaying(get().screen, open) } : {}) });
  },
  frame(path, patch) {
    const frames = get().frames;
    const current = frames[path] ?? { booted: false, errors: [], size: null };
    set({ frames: { ...frames, [path]: { ...current, ...patch } }, layoutTick: get().layoutTick + 1 });
  },
  dropFrame(path) {
    const { [path]: _, ...rest } = get().frames;
    set({ frames: rest });
  },
  parkFrame(path) {
    const current = get().frames[path];
    if (!current) return;
    // Errors and size come from the frame's own realm: copies, so they do not keep its document alive.
    const errors = structuredClone(current.errors) as BoardError[];
    const size = current.size ? (structuredClone(current.size) as BoardSize) : null;
    set({ frames: { ...get().frames, [path]: { booted: false, errors, size } } });
  },
  tick() {
    set({ layoutTick: get().layoutTick + 1 });
  },
  setOverride(path, key, value) {
    const overrides = get().overrides;
    set({ overrides: { ...overrides, [path]: { ...(overrides[path] ?? {}), [key]: value } } });
  },
  clearOverrides(path) {
    const { [path]: _, ...rest } = get().overrides;
    set({ overrides: rest });
  },
  setComposer(composer) {
    set({ composer });
  },
  setPen(patch) {
    set({ pen: { ...get().pen, ...patch } });
  },
  setSpacePan(spacePan) {
    if (get().spacePan !== spacePan) set({ spacePan });
  },
  setFindOpen(findOpen) {
    if (get().findOpen !== findOpen) set({ findOpen });
  },
  setToolbarTop(toolbarTop) {
    try {
      localStorage.setItem(TOOLBAR_KEY, toolbarTop ? '1' : '0');
    } catch {
      /* storage may be unavailable */
    }
    set({ toolbarTop });
  },
  setScreen(screen) {
    const state = get();
    const before = state.screen;
    if (before === screen) return;
    if (!screen) {
      if (!before) return;
      set({ screen: null, lastScreen: before.file, panelOpen: state.canvasPanelOpen, playing: null, hover: null, hoverObject: null });
      return;
    }
    if (!before) {
      // Starting: the canvas's panel state is put aside, and the screen plays.
      set({ screen, canvasPanelOpen: state.panelOpen, panelOpen: false, tool: 'select', playing: screen.file, hover: null, hoverObject: null, peek: null, crop: null, noteEdit: null, textEdit: null });
      return;
    }
    set({ screen, playing: screenPlaying(screen, state.panelOpen), hover: null, hoverObject: null });
  },
  setCrop(crop) {
    set({ crop });
  },
  setErrorsOpen(errorsOpen) {
    if (get().errorsOpen !== errorsOpen) set({ errorsOpen });
  },
  setClosedNotices(closedNotices) {
    if (get().closedNotices !== closedNotices) set({ closedNotices });
  },
  setUnsentFix(unsentFix) {
    set({ unsentFix });
  },
}));

/** Screen point → world point. */
export function toWorld(camera: Camera, x: number, y: number): { x: number; y: number } {
  return { x: (x - camera.x) / camera.zoom, y: (y - camera.y) / camera.zoom };
}

/** World point → screen point. */
export function toScreen(camera: Camera, x: number, y: number): { x: number; y: number } {
  return { x: x * camera.zoom + camera.x, y: y * camera.zoom + camera.y };
}
