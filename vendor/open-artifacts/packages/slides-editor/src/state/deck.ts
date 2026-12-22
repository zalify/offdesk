/**
 * The deck document store: `deck.json` and every slide file, the edits made
 * here, undo history and save bookkeeping.
 *
 * Models are immutable; an edit replaces a slide (or the index) with a new
 * object. A slide needs writing when its model is not the one last saved or
 * read (`slide !== saved`), or when its file is gone (a saved delete that was
 * undone); the index likewise. Saves and remote changes go through
 * `services/sync.ts`, which calls the bookkeeping actions here.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import type { PublishBatch } from '@openartifactsai/runtime';
import { create, type StateCreator } from 'zustand';
import {
  addSectionAtSlide,
  compileSlide,
  createSourceDeck,
  DECK_PATH,
  deckFormatKind,
  flattenSlide,
  isFlatSlideHtml,
  patchSourceSlide,
  readSourceSlide,
  RESTORED_PLACE,
  setSlideSize,
  slidePath,
  stripSourcePlaces,
  type SourceDeck,
  heldReason,
  isGenerated,
  LIMITS,
  mergeDeckIndex,
  mergeSlideFiles,
  newDeckIndex,
  editableDeckIndex,
  resolveOrder,
  sectionedDeck,
  sectionsMap,
  serializeDeckIndex,
  serializeSlide,
  type DeckIndex,
  type Diagnostic,
  type Slide,
  type SlideNode,
} from '@openartifactsai/slides-core';

/* -------------------------------------------------------------------------- */
/* Types                                                                       */
/* -------------------------------------------------------------------------- */

/** What the save indicator shows. */
export type SaveState = 'saved' | 'dirty' | 'saving' | 'offline' | 'readonly';

/** Someone else changed a slide this tab also changed: the person decides. */
export interface SlideConflict {
  /** Their text, or null when they deleted the file. */
  theirsText: string | null;
  theirsHash: string | null;
  /** Their slide as compiled (null when deleted). */
  theirsSlide: Slide | null;
  /** What happened, for the banner. */
  reason: 'changed' | 'deleted' | 'undo';
}

/** One slide file. */
export interface SlideEntry {
  /** The current model. */
  slide: Slide;
  /** The model as last saved or read (null: never written). */
  saved: Slide | null;
  /** The file text as last saved or read. */
  savedText: string | null;
  /** The file's hash as last saved or read (the next write's `ifMatch`). */
  hash: string | null;
  /** Set while the file does not compile (or is too large): shown, never written. */
  held?: string;
  /** Compiler findings of the file as read. */
  diagnostics: Diagnostic[];
  /**
   * In a source deck: the saved file as read, with each node's place in the
   * file (`origin`), which an edit is written back against. Absent: `saved`.
   */
  source?: Slide;
  /** Merged markup to publish over savedText. Its node positions belong to this version. */
  mergedSource?: { slide: Slide; text: string };
  /**
   * In a source deck, once this tab has written the file: the file the models here were read from (their places
   * point into it) and the slide read from it, so that an element deleted since and brought back by an undo is
   * written as it was there. Absent while the models' places are those of `savedText`.
   */
  base?: { text: string; slide: Slide };
  /**
   * In a source deck: the place in the deck (0-based) the saved file was read at, which is the page number its
   * `counter()` lines show. Absent for a slide that was not read through the sheet.
   */
  place?: number;
  conflict?: SlideConflict;
  /** When this tab last wrote the file (a save made at the same moment may replace it). */
  writtenAt?: number;
  /** Saved successfully but too large for the editor to load again. */
  savedTooLarge?: boolean;
  /**
   * The file is not there though `saved` is what it held: this tab deleted it, and the delete was taken back after
   * it reached the host. The next save writes the file again (as it was, when nothing in the slide changed since).
   */
  gone?: true;
}

/** One undo step. */
export interface HistoryStep {
  label: string;
  /** Slides before and after (null: absent). */
  slides: Record<string, { before: Slide | null; after: Slide | null }>;
  index?: { before: DeckIndex; after: DeckIndex };
  /** Slide on stage when the step was made (restored on undo/redo). */
  focus?: string;
  /** Steps with the same key within a moment merge into one. */
  coalesce?: string;
  at: number;
}

/** A version of a slide that lost a conflict, kept so it can be brought back. */
export interface KeptSlide {
  id: string;
  slide: Slide;
  reason: 'theirs-chosen' | 'mine-chosen' | 'overwritten';
  at: number;
  /** The file text of the kept version (an overwritten one: what this tab had saved). */
  text?: string;
}

/** What applying someone else's version of a slide did. */
export type RemoteOutcome = 'applied' | 'conflict' | 'same' | 'merged' | 'overwritten';

/** What one save sent (so the acknowledgement knows what became saved). */
export interface SentBatch {
  index: { index: DeckIndex; text: string } | null;
  slides: Record<string, { slide: Slide; text: string }>;
  deleted: string[];
}

/** Initial load. */
export interface LoadInput {
  title: string;
  readOnly: boolean;
  index: { text: string | null; hash: string | null };
  slides: Record<string, { text: string; hash: string }>;
}

/** Result of an undo / redo request. */
/**
 * What an undo or redo did. `spared`: numbers of the slides it left alone
 * because they were edited elsewhere since.
 */
export type UndoOutcome = { done: true; focus?: string; spared: number[] } | { done: false; spared: number[] };

interface DeckState {
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  /** The artifact's title as the host shows it. */
  title: string;
  readOnly: boolean;
  index: DeckIndex;
  /** Permission belongs to the viewer, even while an unreadable index also locks the deck. */
  viewOnly: boolean;
  /** The index as last saved or read (null: the file does not exist yet). */
  indexSaved: DeckIndex | null;
  indexHash: string | null;
  /** deck.json could not be parsed: shown read-only until fixed. */
  indexError: string | null;
  slides: Record<string, SlideEntry>;
  /**
   * Deleted slides. One whose file still needs deleting keeps its hash; once the file is gone (`hash` null) the entry
   * stays, so that an undo of the delete writes the file back as it was.
   */
  trash: Record<string, SlideEntry>;
  undo: HistoryStep[];
  redo: HistoryStep[];
  /** Hand edits made in this tab. */
  edits: number;
  kept: KeptSlide[];
  save: SaveState;
  /** Bumps on every local change (the save scheduler watches it). */
  revision: number;
  /** Contents of `project/scene.js` when present (shared code-frame module). */
  sceneJs: string;

  load(input: LoadInput): void;
  setSceneJs(text: string): void;
  fail(message: string): void;
  setSave(save: SaveState): void;
  /** Applies an edit as one undo step. `slides` maps ids to the new model (null: delete). */
  apply(label: string, change: { slides?: Record<string, Slide | null>; index?: DeckIndex }, options?: { coalesce?: string; focus?: string }): void;
  undoStep(): UndoOutcome;
  redoStep(): UndoOutcome;
  acknowledge(sent: SentBatch, hashes: Record<string, string | null>): void;
  remoteIndex(text: string | null, hash: string | null): void;
  /**
   * Applies someone else's version of a slide. Returns 'conflict' when a
   * decision is needed, 'merged' when both sides' changes were merged by
   * line, 'overwritten' when it replaced a save this tab made moments ago.
   */
  remoteSlide(id: string, text: string | null, hash: string | null): RemoteOutcome;
  /** Puts this tab's overwritten version of a slide back (one undo step). */
  bringBack(index: number): void;
  resolveConflict(id: string, choice: 'mine' | 'theirs' | 'copy', copyId?: string): void;
  restoreKept(index: number, newId: string): void;
  /** Reads every unchanged slide again (the shared sheet, size or format changed). */
  rereadSlides(): void;
  dismissKept(index: number): void;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

/** Merge window of coalescing steps, ms. */
const COALESCE_MS = 1500;
/** Most kept versions remembered. */
const KEPT_MAX = 20;
/** A remote version arriving this soon after this tab saved the slide replaced a save made at the same moment. */
export const OVERWRITE_WINDOW_MS = 3_000;

/**
 * The deck's shared sheet when it is a source deck (deck.json `format`), and
 * each slide's place in it (for `counter()`). Set from the index and
 * `project/deck.css` by {@link configureDeck}; slides are read and written
 * through it. The places follow every later change of the store's slides and
 * order ({@link numbered}).
 */
let sourceDeck: SourceDeck | undefined;
let sourcePlaces = new Map<string, number>();

/** Each slide's place (0-based) in the order, among the slides there are. */
function placesOf(index: DeckIndex, slideIds: Iterable<string>): Map<string, number> {
  return new Map(resolveOrder(index.order, slideIds).map((id, i) => [id, i]));
}

/**
 * Sets the slide size and the shared sheet from the index and
 * `project/deck.css`. Returns true when how slides read changed (the caller
 * re-reads its clean slides).
 */
export function configureDeck(index: DeckIndex, css: string | null | undefined, slideIds: Iterable<string> = []): boolean {
  setSlideSize(index.size);
  const previous = sourceDeck;
  sourceDeck = deckFormatKind(index) === 'source' ? createSourceDeck(css ?? undefined, index.size) : undefined;
  sourcePlaces = placesOf(index, slideIds);
  return previous !== undefined || sourceDeck !== undefined;
}

/** The current source deck, if the deck is one. */
export function currentSourceDeck(): SourceDeck | undefined {
  return sourceDeck;
}

/**
 * Compiles a slide file for the editor (through the shared sheet in a source deck, at the slide's place in the deck
 * unless `at` gives another).
 */
export function readSlide(id: string, text: string, faces: Iterable<string>, at?: number): Pick<SlideEntry, 'slide' | 'held' | 'diagnostics' | 'place'> {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > LIMITS.slideFileBytes) {
    const result = compileSlide(`<section id="${id}"></section>`, { id, lints: false });
    return { slide: result.slide, held: uiFormat`File is ${Math.round(bytes / 1024)} KB (max ${LIMITS.slideFileBytes / 1024} KB)`, diagnostics: [], place: undefined };
  }
  const place = sourceDeck && !isFlatSlideHtml(text) ? (at ?? sourcePlaces.get(id) ?? 0) : undefined;
  const result = sourceDeck && place !== undefined
    ? readSourceSlide(text, sourceDeck, { id, faces, lints: false, index: place })
    : compileSlide(text, { id, faces, lints: false });
  return { slide: result.slide, held: result.held ? heldReason(result.diagnostics) ?? uiText('The file has errors') : undefined, diagnostics: result.diagnostics, place };
}

/** True when the slide's file can be read again without losing anything: nothing unsaved, no decision waiting. */
function canReread(entry: SlideEntry): entry is SlideEntry & { savedText: string } {
  return entry.savedText !== null && !entry.conflict && (entry.slide === entry.saved || Boolean(entry.held));
}

/**
 * `slide` with the lines the sheet writes (`::before` / `::after`, a page number among them) as `from` has them:
 * the same slide read at the place it has now. Boxes are matched by their place in the file; one whose generated
 * lines do not line up with the file's is left as it is. Returns `slide` itself when nothing differs.
 */
export function withGeneratedLines(slide: Slide, from: Slide): Slide {
  const theirs = new Map<number | 'slide', SlideNode[]>();
  const collect = (key: number | 'slide', children: readonly SlideNode[]): void => {
    theirs.set(key, children.filter(isGenerated));
    for (const child of children) if (child.kind === 'box' && child.origin !== undefined && child.origin >= 0) collect(child.origin, child.children);
  };
  collect('slide', from.children);
  const take = (key: number | 'slide', children: SlideNode[]): SlideNode[] => {
    const lines = theirs.get(key);
    const linedUp = lines !== undefined && lines.length === children.filter(isGenerated).length;
    let line = 0;
    let changed = false;
    const next = children.map((child) => {
      if (isGenerated(child)) {
        const other = linedUp ? lines[line++]! : child;
        if (other === child || JSON.stringify(other) === JSON.stringify(child)) return child;
        changed = true;
        return other;
      }
      if (child.kind !== 'box' || child.origin === undefined || child.origin < 0) return child;
      const inner = take(child.origin, child.children);
      if (inner === child.children) return child;
      changed = true;
      return { ...child, children: inner };
    });
    return changed ? next : children;
  };
  const children = take('slide', slide.children);
  return children === slide.children ? slide : { ...slide, children };
}

function sameSlideIds(a: Record<string, SlideEntry>, b: Record<string, SlideEntry>): boolean {
  if (a === b) return true;
  const ids = Object.keys(a);
  return ids.length === Object.keys(b).length && ids.every((id) => Object.hasOwn(b, id));
}

/**
 * What a change to the store becomes, so that a source deck's page numbers are right after it. A page number
 * (`counter()`) is written into a slide's model when its file is read, at the slide's place in the deck:
 *
 * - A slide whose place is not the one it was read at (slides came or went, the order changed) is read again at its
 *   place. One with unsaved edits keeps them and takes only the lines the sheet writes; one waiting for a decision
 *   between two versions is left until the decision.
 * - A model put back from before (an undo, a kept version) takes those lines from the slide as saved.
 *
 * The undo history and the kept versions follow each model that was replaced, so an undo still knows its slide.
 */
function numbered(state: DeckState, partial: Partial<DeckState>): Partial<DeckState> {
  if (!sourceDeck || (partial.slides === undefined && partial.index === undefined)) return partial;
  const slides = partial.slides ?? state.slides;
  const index = partial.index ?? state.index;
  const replaced = new Map<Slide, Slide>();
  let next = slides;
  const put = (id: string, entry: SlideEntry, was: SlideEntry): void => {
    if (next === slides) next = { ...slides };
    next[id] = entry;
    if (entry.slide !== was.slide) replaced.set(was.slide, entry.slide);
    if (was.saved && entry.saved && entry.saved !== was.saved) replaced.set(was.saved, entry.saved);
  };
  const moved = index.order !== state.index.order || !sameSlideIds(slides, state.slides);
  if (moved) sourcePlaces = placesOf(index, Object.keys(slides));
  const faces = deckFaces(index);
  for (const [id, entry] of Object.entries(slides)) {
    const was = state.slides[id];
    if ((!moved && entry === was) || entry.place === undefined || entry.savedText === null || entry.conflict) continue;
    if (entry.place !== sourcePlaces.get(id)) {
      const read = readSlide(id, entry.savedText, faces);
      if (canReread(entry)) {
        // A slide that shows no number reads the same: it stays the slide it was.
        const same = !read.held && !entry.held && sameSlide(read.slide, entry.slide);
        put(id, same ? { ...entry, place: read.place } : { ...entry, ...read, saved: read.slide, source: undefined, base: undefined }, entry);
      } else if (!read.held) {
        // The edits kept take the places of the file read now, as the slide read from it has them.
        const kept = entry.source && entry.saved ? withSourcePlaces(entry.slide, entry.saved, entry.source) : entry.slide;
        put(id, { ...entry, slide: withGeneratedLines(kept, read.slide), saved: read.slide, source: undefined, base: undefined, place: read.place }, entry);
      }
      continue;
    }
    const base = entry.source ?? entry.saved;
    if (!base || entry.slide === base || entry.slide === was?.slide) continue;
    const slide = withGeneratedLines(entry.slide, base);
    if (slide !== entry.slide) put(id, { ...entry, slide }, entry);
  }
  if (next === slides) return partial;
  const out: Partial<DeckState> = { ...partial, slides: next };
  if (replaced.size === 0) return out;
  const now = (slide: Slide | null): Slide | null => (slide && replaced.get(slide)) ?? slide;
  const steps = new Map<HistoryStep, HistoryStep>();
  const follow = (stack: HistoryStep[]): HistoryStep[] => {
    let changed = false;
    const followed = stack.map((step) => {
      const sides = Object.entries(step.slides);
      if (sides.every(([, side]) => now(side.before) === side.before && now(side.after) === side.after)) return step;
      changed = true;
      const current = { ...step, slides: Object.fromEntries(sides.map(([id, side]) => [id, { before: now(side.before), after: now(side.after) }])) };
      steps.set(step, current);
      return current;
    });
    return changed ? followed : stack;
  };
  out.undo = follow(partial.undo ?? state.undo);
  out.redo = follow(partial.redo ?? state.redo);
  const kept = partial.kept ?? state.kept;
  if (kept.some((item) => replaced.has(item.slide))) out.kept = kept.map((item) => (replaced.has(item.slide) ? { ...item, slide: replaced.get(item.slide)! } : item));
  return out;
}

/** Passes every change the store makes of itself through {@link numbered}. */
const keepingPageNumbers =
  (creator: StateCreator<DeckState>): StateCreator<DeckState> =>
  (set, get, api) =>
    creator((partial) => set(numbered(get(), typeof partial === 'function' ? partial(get()) : partial)), get, api);

/** Families the deck declares. */
export function deckFaces(index: DeckIndex): string[] {
  return Object.values(index.faces).map((face) => face.family);
}

/** True when the slide has edits not yet saved, or its file is to be written back. */
export function slideNeedsWrite(entry: SlideEntry): boolean {
  return !entry.held && (entry.slide !== entry.saved || Boolean(entry.gone)) && !entry.conflict;
}

/**
 * A slide that comes back (an undo, a redo, a new slide) as `slide`. `deleted` is its entry in the trash: when the
 * delete already reached the host, the file is gone and is written again.
 */
function restoredEntry(deleted: SlideEntry | undefined, slide: Slide): SlideEntry {
  if (!deleted) return { slide, saved: null, savedText: null, hash: null, diagnostics: [] };
  return deleted.hash === null && deleted.savedText !== null ? { ...deleted, slide, gone: true } : { ...deleted, slide };
}

/** The trash without what nothing can bring back: slides whose file is gone and that no step of the history holds. */
function heldTrash(trash: Record<string, SlideEntry>, steps: readonly HistoryStep[]): Record<string, SlideEntry> {
  const dropped = Object.keys(trash).filter((id) => trash[id]!.hash === null && !steps.some((step) => id in step.slides));
  if (dropped.length === 0) return trash;
  const next = { ...trash };
  for (const id of dropped) delete next[id];
  return next;
}

/** True when anything is waiting to be saved. */
export function isDirty(state: Pick<DeckState, 'index' | 'indexSaved' | 'indexError' | 'slides' | 'trash'>): boolean {
  if (state.index !== state.indexSaved) return true;
  if (Object.values(state.slides).some(slideNeedsWrite)) return true;
  return Object.values(state.trash).some((entry) => entry.hash !== null);
}

/** A slide waiting for a conflict choice cannot be published yet, but still needs a recovery copy. */
export function hasUnsavedWork(state: DeckState): boolean {
  return isDirty(state) || Object.values(state.slides).some(entry => entry.conflict);
}

/** The deck order resolved against the slide files that exist. */
export function deckOrder(state: Pick<DeckState, 'index' | 'slides'>): string[] {
  return resolveOrder(state.index.order, Object.keys(state.slides));
}

/**
 * The text a save writes for a slide. In a source deck an edit is written
 * into the slide's own markup when it can be; otherwise, and for a slide a
 * person added, the slide is saved flat (`data-flat`, inline styles).
 */
export function slideText(slide: Slide, entry?: Pick<SlideEntry, 'saved' | 'savedText' | 'source' | 'base' | 'place' | 'mergedSource'>): string {
  const pending = entry?.mergedSource;
  if (pending && pending.slide === slide) return pending.text;
  if (pending && slide !== entry?.saved) {
    return slideText(slide, { saved: pending.slide, savedText: pending.text, place: entry?.place });
  }
  if (!sourceDeck) return serializeSlide(slide);
  if (slide.flat) return flattenSlide(slide);
  const savedText = entry?.savedText;
  const saved = entry?.source ?? entry?.saved;
  if (!savedText || !saved || isFlatSlideHtml(savedText)) return flattenSlide(slide);
  if (sameSlide(slide, saved)) return savedText;
  // The models here still carry the places of the file they were first read from; `source` has those of the file
  // this tab wrote last, which differ once that save moved, added or removed elements. An element deleted since
  // (brought back by an undo) is taken from the file they were read from.
  const edited = entry?.source && entry.saved ? withSourcePlaces(slide, entry.saved, entry.source, Boolean(entry.base)) : slide;
  // The patch is checked against the slide as read, page number included: at the place it was read at.
  const options = { id: slide.id, index: entry?.place ?? sourcePlaces.get(slide.id) ?? 0, restore: entry?.base };
  return patchSourceSlide(savedText, saved, edited, sourceDeck, options) ?? flattenSlide(slide);
}

/**
 * `slide` with the places (`origin`) of the file `source` was read from. `saved` is the model that file was written
 * from: it has the places `slide` has and the shape of `source`, node for node. A node left as it was saved takes its
 * twin's place; one changed since takes the place of the saved node it had the place of. One with neither is new;
 * with `restore`, one that has a place `saved` does not know (an element deleted before that save) keeps it, past
 * {@link RESTORED_PLACE}, to be taken from the file its place points into.
 */
export function withSourcePlaces(slide: Slide, saved: Slide, source: Slide, restore = false): Slide {
  const byNode = new Map<SlideNode, number | undefined>();
  const byPlace = new Map<number, number | undefined>();
  const twice = new Set<number>();
  const pair = (a: readonly SlideNode[], b: readonly SlideNode[]): void => {
    a.forEach((node, i) => {
      const twin = b[i];
      if (!twin) return;
      byNode.set(node, twin.origin);
      if (node.origin !== undefined && node.origin >= 0) {
        if (byPlace.has(node.origin)) twice.add(node.origin);
        byPlace.set(node.origin, twin.origin);
      }
      if (node.kind === 'box' && twin.kind === 'box') pair(node.children, twin.children);
    });
  };
  pair(saved.children, source.children);
  for (const place of twice) byPlace.delete(place);
  const place = (node: SlideNode): number | undefined => {
    if (byNode.has(node)) return byNode.get(node);
    if (node.origin === undefined || node.origin < 0) return node.origin;
    if (byPlace.has(node.origin)) return byPlace.get(node.origin);
    return restore && !twice.has(node.origin) && node.origin > 0 ? RESTORED_PLACE + node.origin : undefined;
  };
  const rebase = (node: SlideNode): SlideNode => {
    const origin = place(node);
    const children = node.kind === 'box' ? node.children.map(rebase) : undefined;
    if (origin === node.origin && (!children || children.every((child, i) => child === (node as typeof node & { kind: 'box' }).children[i]))) return node;
    const copy = { ...node, ...(children ? { children } : {}) } as SlideNode;
    if (origin === undefined) delete copy.origin;
    else copy.origin = origin;
    return copy;
  };
  const children = slide.children.map(rebase);
  return children.every((child, i) => child === slide.children[i]) ? slide : { ...slide, children };
}

/** What the next save sends, and what it will have saved once it went through ({@link DeckState.acknowledge}). */
export function saveBatch(state: Pick<DeckState, 'index' | 'indexSaved' | 'indexHash' | 'indexError' | 'slides' | 'trash' | 'readOnly'>): { batch: PublishBatch; sent: SentBatch } {
  const batch: PublishBatch = {};
  const sent: SentBatch = { index: null, slides: {}, deleted: [] };
  if (state.indexError || state.readOnly) return { batch, sent };
  if (state.index !== state.indexSaved) {
    const text = indexText(state.index);
    batch[DECK_PATH] = { content: text, ifMatch: state.indexHash };
    sent.index = { index: state.index, text };
  }
  for (const [id, entry] of Object.entries(state.slides)) {
    if (!slideNeedsWrite(entry)) continue;
    // A slide as it was saved is its file as it was, whatever the model would serialize to.
    const text = entry.slide === entry.saved && entry.savedText !== null ? entry.savedText : slideText(entry.slide, entry);
    if (text === entry.savedText && !entry.gone) {
      // Same bytes as the file: nothing to send, just mark it saved.
      sent.slides[id] = { slide: entry.slide, text };
      continue;
    }
    // A file that is gone is written on the condition that it is still absent (`ifMatch: null`).
    batch[slidePath(id)] = { content: text, ifMatch: entry.gone ? null : entry.hash };
    sent.slides[id] = { slide: entry.slide, text };
  }
  for (const [id, entry] of Object.entries(state.trash)) {
    if (entry.hash === null || state.slides[id]) continue;
    batch[slidePath(id)] = null;
    sent.deleted.push(id);
  }
  return { batch, sent };
}

/** True when two slide models write the same file (source places aside). */
export function sameSlide(a: Slide, b: Slide): boolean {
  return a === b || serializeSlide(stripSourcePlaces(a)) === serializeSlide(stripSourcePlaces(b));
}

/** Moves `data-section` markers on loaded slides into the index (one step, not undoable). */
function adoptSections(index: DeckIndex, slides: Record<string, SlideEntry>): DeckIndex {
  let next = index;
  const order = resolveOrder(index.order, Object.keys(slides));
  for (const id of order) {
    const entry = slides[id]!;
    const description = entry.slide.section;
    if (description === undefined || entry.held) continue;
    const deck = sectionedDeck(next, order);
    if (!deck.sections.some((s) => s.start === id)) {
      const added = addSectionAtSlide(deck, id, description);
      if (added) next = { ...next, sections: sectionsMap(added.sections) };
    }
    const { section: _drop, ...rest } = entry.slide;
    slides[id] = { ...entry, slide: rest as Slide };
  }
  return next;
}

/* -------------------------------------------------------------------------- */
/* Store                                                                       */
/* -------------------------------------------------------------------------- */

export const useDeck = create<DeckState>()(keepingPageNumbers((set, get) => ({
  status: 'loading',
  error: null,
  title: '',
  readOnly: true,
  viewOnly: true,
  index: newDeckIndex(),
  indexSaved: null,
  indexHash: null,
  indexError: null,
  slides: {},
  trash: {},
  undo: [],
  redo: [],
  edits: 0,
  kept: [],
  save: 'saved',
  revision: 0,
  sceneJs: '',

  setSceneJs(text) {
    if (get().sceneJs !== text) set({ sceneJs: text });
  },

  load({ title, readOnly, index: indexFile, slides: files }) {
    const parsed = indexFile.text === null ? null : editableDeckIndex(indexFile.text);
    const index = parsed?.index ?? newDeckIndex(title);
    const faces = deckFaces(index);
    const slides: Record<string, SlideEntry> = {};
    for (const [id, file] of Object.entries(files)) {
      const read = readSlide(id, file.text, faces);
      slides[id] = { ...read, saved: read.slide, savedText: file.text, hash: file.hash };
    }
    const indexSaved = parsed?.index ?? (readOnly ? index : null);
    const locked = readOnly || !!parsed?.error;
    let next = index;
    if (!readOnly && !parsed?.error) next = adoptSections(index, slides);
    set({
      status: 'ready',
      error: null,
      title,
      viewOnly: readOnly,
      readOnly: locked,
      index: next,
      indexSaved,
      indexHash: indexFile.hash,
      indexError: parsed?.error ?? null,
      slides,
      trash: {},
      save: locked ? 'readonly' : 'saved',
      revision: get().revision + 1,
    });
  },

  fail(message) {
    set({ status: 'error', error: message });
  },

  setSave(save) {
    if (get().readOnly && save !== 'readonly') return;
    set({ save });
  },

  apply(label, change, options = {}) {
    const state = get();
    if (state.readOnly) return;
    const slides = { ...state.slides };
    const trash = { ...state.trash };
    const step: HistoryStep = { label, slides: {}, at: Date.now(), coalesce: options.coalesce, focus: options.focus };
    for (const [id, next] of Object.entries(change.slides ?? {})) {
      const current = slides[id];
      if (current?.held) continue;
      const before = current?.slide ?? null;
      if (before === next) continue;
      step.slides[id] = { before, after: next };
      if (next === null) {
        if (current) {
          delete slides[id];
          trash[id] = current;
        }
      } else if (current) {
        slides[id] = { ...current, slide: next };
      } else {
        slides[id] = restoredEntry(trash[id], next);
        delete trash[id];
      }
    }
    let index = state.index;
    if (change.index && change.index !== state.index && !state.indexError) {
      step.index = { before: state.index, after: change.index };
      index = change.index;
    }
    if (Object.keys(step.slides).length === 0 && !step.index) return;
    let undo = state.undo;
    const top = undo[undo.length - 1];
    if (top && step.coalesce && top.coalesce === step.coalesce && step.at - top.at < COALESCE_MS) {
      const merged: HistoryStep = { ...top, at: step.at, slides: { ...top.slides } };
      for (const [id, change] of Object.entries(step.slides)) {
        merged.slides[id] = { before: top.slides[id]?.before ?? change.before, after: change.after };
      }
      if (step.index) merged.index = { before: top.index?.before ?? step.index.before, after: step.index.after };
      undo = [...undo.slice(0, -1), merged];
    } else {
      undo = [...undo, step].slice(-LIMITS.undo);
    }
    // The redo steps end here, and the oldest undo step may: so do the deleted slides only they could bring back.
    set({ slides, trash: heldTrash(trash, undo), index, undo, redo: [], edits: state.edits + 1, revision: state.revision + 1 });
  },

  undoStep() {
    return travel(get, set, 'undo');
  },

  redoStep() {
    return travel(get, set, 'redo');
  },

  rereadSlides() {
    const state = get();
    const faces = deckFaces(state.index);
    const slides = { ...state.slides };
    let changed = false;
    for (const [id, entry] of Object.entries(slides)) {
      if (!canReread(entry)) continue;
      const read = readSlide(id, entry.savedText, faces);
      slides[id] = { ...entry, ...read, saved: read.slide, source: undefined, base: undefined };
      changed = true;
    }
    if (changed) set({ slides });
  },

  acknowledge(sent, hashes) {
    const state = get();
    const slides = { ...state.slides };
    const trash = { ...state.trash };
    let { indexSaved, indexHash } = state;
    if (sent.index) {
      indexSaved = sent.index.index;
      indexHash = hashes[DECK_PATH] ?? indexHash;
    }
    for (const [id, { slide, text }] of Object.entries(sent.slides)) {
      const entry = slides[id];
      const hash = hashes[`project/slides/${id}.html`] ?? null;
      if (entry) {
        // A source slide re-read from what was written knows where its new elements live.
        let source: Slide | undefined;
        let saved = slide;
        if (sourceDeck && !isFlatSlideHtml(text)) {
          const read = readSlide(id, text, deckFaces(state.index), entry.place);
          if (!read.held) {
            // Its place may have moved while the save was on its way: what is saved has the numbers of the place now.
            saved = withGeneratedLines(slide, read.slide);
            if (sameSlide(read.slide, saved)) source = read.slide;
          }
        }
        // The first file this tab writes over is the one the models were read from: kept while they point into it.
        const was = entry.source ?? entry.saved;
        const base = entry.mergedSource ?? entry.base ?? (entry.savedText !== null && was && !isFlatSlideHtml(entry.savedText) ? { text: entry.savedText, slide: was } : undefined);
        const savedTooLarge = text.length * 3 > LIMITS.slideFileBytes && new TextEncoder().encode(text).length > LIMITS.slideFileBytes;
        slides[id] = { ...entry, saved, savedText: text, hash, source, base, mergedSource: undefined, writtenAt: Date.now(), gone: undefined, savedTooLarge };
      } else if (trash[id]) trash[id] = { ...trash[id]!, saved: slide, savedText: text, hash };
    }
    for (const id of sent.deleted) {
      // The file is gone. The entry stays in the trash, so that an undo writes the file back as it was.
      if (trash[id]) trash[id] = { ...trash[id]!, hash: null };
      // The delete was undone while it was on its way: the slide is here and its file is not.
      else if (slides[id]) slides[id] = { ...slides[id]!, hash: null, gone: true };
    }
    set({ slides, trash, indexSaved, indexHash });
  },

  remoteIndex(text, hash) {
    const state = get();
    if (text === null) {
      if (state.indexError || state.viewOnly) {
        set({ indexHash: null });
        return;
      }
      // deck.json was deleted: write ours back on the next save.
      set({ indexSaved: null, indexHash: null, revision: state.revision + 1 });
      return;
    }
    const parsed = editableDeckIndex(text);
    if (parsed.error) {
      set({ indexError: parsed.error, indexHash: hash, readOnly: true, save: 'readonly' });
      return;
    }
    const theirs = parsed.index;
    const base = state.indexSaved ?? theirs;
    const merged = state.index === state.indexSaved ? theirs : mergeDeckIndex(base, state.index, theirs);
    // The slide size follows the index before anything renders at the new size.
    setSlideSize(merged.size);
    const resumed = !!state.indexError && !state.viewOnly;
    set({
      index: merged, indexSaved: theirs, indexHash: hash, indexError: null,
      readOnly: state.viewOnly, save: resumed ? 'saved' : state.save,
      revision: state.revision + (resumed || merged !== theirs ? 1 : 0),
    });
  },

  remoteSlide(id, text, hash) {
    return takeRemoteSlide(get, set, id, text, hash);
  },

  bringBack(position) {
    const state = get();
    const item = state.kept[position];
    if (!item || !state.slides[item.id]) return;
    state.apply(uiText('Bring back your version'), { slides: { [item.id]: { ...item.slide, id: item.id } } }, { focus: item.id });
    set({ kept: get().kept.filter((_, i) => i !== position) });
  },

  resolveConflict(id, choice, copyId) {
    const state = get();
    const entry = state.slides[id];
    if (state.readOnly || !entry?.conflict) return;
    const { conflict } = entry;
    const slides = { ...state.slides };
    const kept = [...state.kept];
    let index = state.index;
    if (choice === 'mine') {
      // Overwrite theirs: write ours with their hash as ifMatch.
      if (conflict.theirsSlide) kept.unshift({ id, slide: conflict.theirsSlide, reason: 'mine-chosen', at: Date.now() });
      const mine = { slide: entry.slide, text: slideText(entry.slide, entry) };
      slides[id] = { ...entry, mergedSource: mine, conflict: undefined, saved: conflict.theirsSlide, savedText: conflict.theirsText, hash: conflict.theirsHash };
    } else if (choice === 'theirs' || conflict.theirsText === null) {
      kept.unshift({ id, slide: entry.slide, reason: 'theirs-chosen', at: Date.now() });
      if (conflict.theirsText === null) delete slides[id];
      else {
        const read = readSlide(id, conflict.theirsText, deckFaces(state.index));
        slides[id] = { ...read, saved: read.slide, savedText: conflict.theirsText, hash: conflict.theirsHash };
      }
    } else {
      // Keep theirs in place and add mine as a new slide right after it.
      const newId = copyId!;
      const read = readSlide(id, conflict.theirsText, deckFaces(state.index));
      slides[id] = { ...read, saved: read.slide, savedText: conflict.theirsText, hash: conflict.theirsHash };
      slides[newId] = { slide: { ...entry.slide, id: newId }, saved: null, savedText: null, hash: null, diagnostics: [] };
      const order = resolveOrder(index.order, Object.keys(slides).filter((s) => s !== newId));
      const at = order.indexOf(id);
      index = { ...index, order: [...order.slice(0, at + 1), newId, ...order.slice(at + 1)] };
    }
    // History steps that touch this slide no longer apply.
    const undo = state.undo.filter((step) => !(id in step.slides));
    set({ slides, index, kept: kept.slice(0, KEPT_MAX), undo, redo: [], revision: state.revision + 1 });
  },

  restoreKept(position, newId) {
    const state = get();
    const item = state.kept[position];
    if (!item) return;
    const order = deckOrder(state);
    const at = order.indexOf(item.id);
    const nextOrder = at < 0 ? [...order, newId] : [...order.slice(0, at + 1), newId, ...order.slice(at + 1)];
    state.apply(uiText('Restore kept slide'), { slides: { [newId]: { ...item.slide, id: newId } }, index: { ...state.index, order: nextOrder } }, { focus: newId });
    set({ kept: get().kept.filter((_, i) => i !== position) });
  },

  dismissKept(position) {
    set({ kept: get().kept.filter((_, i) => i !== position) });
  },
})));

/** Applies someone else's version of a slide (see {@link DeckState.remoteSlide}). */
function takeRemoteSlide(get: () => DeckState, set: (partial: Partial<DeckState>) => void, id: string, text: string | null, hash: string | null): RemoteOutcome {
  const state = get();
  const found = state.slides[id] ?? state.trash[id];
  const inTrash = !state.slides[id] && Boolean(state.trash[id]);
  if (text === null) {
    if (!found) return 'same';
    if (inTrash) {
      // Deleted here too: nothing is left to delete. The entry stays, so that an undo writes the file back as it was.
      if (found.hash === null) return 'same';
      set({ trash: { ...state.trash, [id]: { ...found, hash: null } } });
      return 'applied';
    }
    // This tab's own delete, already taken back: the file is about to be written again.
    if (found.gone) return 'same';
    if (found.slide === found.saved || found.held) {
      const slides = { ...state.slides };
      delete slides[id];
      set({ slides });
      return 'applied';
    }
    set({ slides: { ...state.slides, [id]: { ...found, conflict: { theirsText: null, theirsHash: null, theirsSlide: null, reason: 'deleted' } } } });
    return 'conflict';
  }
  // A slide that is new here is read at the place it comes to.
  if (!state.slides[id]) sourcePlaces = placesOf(state.index, [...Object.keys(state.slides), id]);
  const read = readSlide(id, text, deckFaces(state.index));
  if (!found) {
    set({ slides: { ...state.slides, [id]: { ...read, saved: read.slide, savedText: text, hash } } });
    return 'applied';
  }
  if (inTrash) {
    if (found.hash !== null && found.savedText === text) {
      // The file this tab is about to delete, as it was: it stays deleted.
      set({ trash: { ...state.trash, [id]: { ...found, hash } } });
      return 'same';
    }
    // They wrote a slide we deleted: theirs comes back.
    const trash = { ...state.trash };
    delete trash[id];
    set({ trash, slides: { ...state.slides, [id]: { ...read, saved: read.slide, savedText: text, hash } } });
    return 'applied';
  }
  // The file is there again, whoever wrote it.
  const entry: SlideEntry = found.gone ? { ...found, gone: undefined } : found;
  if (entry.savedText === text) {
    set({ slides: { ...state.slides, [id]: { ...entry, hash } } });
    return 'same';
  }
  const dirty = entry.slide !== entry.saved && !entry.held;
  if (!dirty) {
    // Our version came back (someone put it back): the notice about losing it is settled.
    const settled = state.kept.filter((item) => !(item.reason === 'overwritten' && item.id === id && item.text === text));
    // A save made at the same moment replaced the one this tab just made: keep ours to bring back.
    const overwritten =
      entry.writtenAt !== undefined && entry.savedText !== null && entry.saved !== null && Date.now() - entry.writtenAt <= OVERWRITE_WINDOW_MS && settled.length === state.kept.length;
    const kept = overwritten ? [{ id, slide: entry.saved!, reason: 'overwritten' as const, at: Date.now(), text: entry.savedText! }, ...settled].slice(0, KEPT_MAX) : settled;
    set({ kept, slides: { ...state.slides, [id]: { ...read, saved: read.slide, savedText: text, hash } } });
    return overwritten ? 'overwritten' : 'applied';
  }
  if (sourceDeck ? !read.held && sameSlide(entry.slide, read.slide) : slideText(entry.slide) === text) {
    set({ slides: { ...state.slides, [id]: { ...entry, saved: entry.slide, savedText: text, hash } } });
    return 'same';
  }
  // Concurrent changes to different elements or properties can share a single line of HTML.
  if (entry.savedText !== null && !read.held) {
    const merged = mergeSlideFiles(entry.savedText, slideText(entry.slide, entry), text);
    if (merged !== null) {
      const theirs = { ...read, saved: read.slide, savedText: text, hash };
      if (merged === text) {
        set({ slides: { ...state.slides, [id]: theirs } });
        return 'merged';
      }
      const mine = readSlide(id, merged, deckFaces(state.index));
      if (!mine.held) {
        // Shown as ours, saved over theirs (their hash is the next write's ifMatch).
        const mergedSource = { slide: mine.slide, text: merged };
        const slides = { ...state.slides, [id]: { ...theirs, slide: mine.slide, mergedSource } };
        // A single pending edit now runs from the remote slide to the merged one.
        // Reversing it must leave the other person's changes in place.
        const undo = state.undo.slice();
        const top = undo.at(-1), step = top?.slides[id];
        if (top && step?.after === entry.slide && step.before === entry.saved) {
          undo[undo.length - 1] = { ...top, slides: { ...top.slides, [id]: { before: read.slide, after: mine.slide } } };
        }
        set({ slides, undo, revision: state.revision + 1 });
        return 'merged';
      }
    }
  }
  set({ slides: { ...state.slides, [id]: { ...entry, conflict: { theirsText: text, theirsHash: hash, theirsSlide: read.held ? null : read.slide, reason: 'changed' } } } });
  return 'conflict';
}

/**
 * Undo or redo one step. Slides edited elsewhere since the step are left as
 * they are; a step left with nothing to change leaves the history.
 */
function travel(get: () => DeckState, set: (partial: Partial<DeckState>) => void, direction: 'undo' | 'redo'): UndoOutcome {
  const state = get();
  if (state.readOnly) return { done: false, spared: [] };
  const stack = direction === 'undo' ? state.undo : state.redo;
  const step = stack[stack.length - 1];
  if (!step) return { done: false, spared: [] };
  const expect = (side: { before: Slide | null; after: Slide | null }): Slide | null => (direction === 'undo' ? side.after : side.before);
  const target = (side: { before: Slide | null; after: Slide | null }): Slide | null => (direction === 'undo' ? side.before : side.after);

  const elsewhere = new Set(Object.entries(step.slides).filter(([id, side]) => (state.slides[id]?.slide ?? null) !== expect(side) || state.slides[id]?.held).map(([id]) => id));
  const spared = [...elsewhere].map((id) => state.index.order.indexOf(id) + 1).filter((n) => n > 0).sort((a, b) => a - b);
  const slides: Record<string, Slide | null> = {};
  for (const [id, side] of Object.entries(step.slides)) if (!elsewhere.has(id)) slides[id] = target(side);
  const orderChanged = step.index !== undefined && state.index !== (direction === 'undo' ? step.index.after : step.index.before);
  let index: DeckIndex | undefined;
  if (step.index) {
    const wanted = direction === 'undo' ? step.index.before : step.index.after;
    // Keep their other index changes: replay only this step's change onto the current index.
    index = orderChanged ? mergeDeckIndex(direction === 'undo' ? step.index.after : step.index.before, state.index, wanted) : wanted;
  }
  if (Object.keys(slides).length === 0 && (index === undefined || index === state.index)) {
    // Nothing left to change: the step is forgotten.
    set(direction === 'undo' ? { undo: state.undo.slice(0, -1) } : { redo: state.redo.slice(0, -1) });
    return { done: false, spared };
  }
  // Apply without recording a new step.
  const nextSlides = { ...state.slides };
  const trash = { ...state.trash };
  for (const [id, slide] of Object.entries(slides)) {
    const current = nextSlides[id];
    if (slide === null) {
      if (current) {
        delete nextSlides[id];
        trash[id] = current;
      }
    } else if (current) nextSlides[id] = { ...current, slide };
    else {
      nextSlides[id] = restoredEntry(trash[id], slide);
      delete trash[id];
    }
  }
  const undo = direction === 'undo' ? state.undo.slice(0, -1) : [...state.undo, step];
  const redo = direction === 'undo' ? [...state.redo, step] : state.redo.slice(0, -1);
  set({ slides: nextSlides, trash, index: index ?? state.index, undo, redo, edits: state.edits + 1, revision: state.revision + 1 });
  return { done: true, focus: step.focus ?? Object.keys(slides)[0], spared };
}

/** The serialized index (what a save writes). */
export function indexText(index: DeckIndex): string {
  return serializeDeckIndex(index);
}
