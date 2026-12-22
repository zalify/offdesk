/**
 * Cut, copy and paste of template elements, artboards and notes.
 *
 * A copy goes to the system clipboard as HTML (the elements' source, so it
 * pastes into other apps) with the full payload embedded in a marker, and
 * is also kept in memory for pastes the browser does not route through a
 * paste event (keys pressed inside an artboard frame, the context menu).
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  applySplices,
  attributeValue,
  elementChildren,
  elementPath,
  elementSource,
  holdsText,
  parseTemplate,
  setStyle,
  styleMap,
  VOID_ELEMENTS,
  type HtmlElement,
  type TemplateModel,
} from '@openartifactsai/dc';
import { addNoteCopies, isLockedObject, noteFontSize, notesOnPage, withoutLock } from '@openartifactsai/design-core';
import { create } from 'zustand';
import { withContents } from './note-metrics.ts';
import { staticBoards, systemPayload } from '../lib/board-paste.ts';
import { clipboardData, joinedPayload, payloadFromHtml, remapBoardReferences, type ClipboardPayload, type ElementsPayload, type MixedPayload, type ObjectsPayload } from '../lib/clipboard-data.ts';
import { toast } from '@openartifactsai/ui';
import { pastedFromCanvas } from '../lib/clipboard-images.ts';
import { bringImages, fromAnotherTab, portableCopy, prepareImages } from './clipboard-images.ts';
import { canAddNotes } from './canvas-room.ts';
import { placeImages } from './images.ts';
import { placeVideos } from './videos.ts';
import { looksLikeVideo, VIDEO_MESSAGES } from '../lib/video-files.ts';
import { freeBoardName } from '../lib/frame.ts';
import { looksLikeHtml, sanitizeHtml, textParagraphs } from '../lib/sanitize.ts';
import { pasteRoute, type PasteContext, type PasteField } from '../lib/paste-route.ts';
import { PASTE_SAYS, pasteVerdict } from '../lib/host-paste.ts';
import type { Address } from '../lib/ops.ts';
import { isElementLocked, LOCKED_REASON, withoutLocks } from '../lib/locks.ts';
import { useDocument } from '../state/document.ts';
import { useView, type ElementSelection, type Selection } from '../state/view.ts';
import { elementsIn, selectionFrom, type BoardElements } from '../lib/selection.ts';
import { templateOf } from './agent.ts';
import { addNote, anyElementLocked, deleteSelection, edit, removeMixedElements, resolvedGroups, selectedElements, tryEdit, viewportCenter } from './commands.ts';
import { boardApi, frameOf } from './frames.ts';
import { maybeSession } from './session.ts';
import { localPage, useLinkedArtifacts } from './linked-artifacts.ts';
import { liveElementOf, standaloneHtml } from './capture.ts';
import { carriedCss, dependsOnArtboard, helmetFor, renderedMarkup } from './carry.ts';
import { isTextField, modKey, writeClipboard, writeClipboardText } from '@openartifactsai/editor-kit';
import { refuseIfLocked, refuseLocked } from './locks.ts';
import { noteTextOf, staggeredSpot, textNoteSize } from '../lib/notes.ts';
import { announce } from './announce.ts';
import { settledInsert } from './insert-place.ts';
import { layerPasteBoard, pasteAsLayers, type LayerPlace } from './paste-into.ts';
import { boundsOf } from '../lib/paste-layers.ts';

export { clipboardData, payloadFromHtml, type ClipboardPayload };

let memory: ClipboardPayload | null = null;

/** True when something was copied in this tab. */
export function hasClipboard(): boolean {
  return memory !== null;
}

/* --------------------------------- copy ---------------------------------- */

/** The payload of a selection (the current one by default), or `null` when nothing is selected. */
export function selectionPayload(selection: Selection = useView.getState().selection, sourcesOnly = false): ClipboardPayload | null {
  if (selection.kind === 'elements') {
    const [selected] = resolvedGroups([selection]);
    if (!selected) return null;
    if (sourcesOnly) return { kind: 'elements', board: selected.board, html: selected.elements.map(el => elementSource(selected.model, el)) };
    return elementsPayload(selected.board, selected.model, selected.elements, selection.items);
  }
  if (selection.kind === 'mixed') {
    const canvas = useDocument.getState().canvas;
    const elements = resolvedGroups(selection.elements).map((group) => {
      if (sourcesOnly) return { kind: 'elements' as const, board: group.board, html: group.elements.map(el => elementSource(group.model, el)) };
      const part = elementsPayload(group.board, group.model, group.elements, elementsIn(selection, group.board));
      // Where the artboard sat: pasted as layers into one artboard, the parts keep their places on the canvas.
      const entry = canvas.boards[group.board];
      return entry ? { ...part, at: { x: entry.x, y: entry.y } } : part;
    });
    // Copies carry the elements only: artboards and notes are not copied along.
    return joinedPayload(elements);
  }
  if (selection.kind === 'objects' && (selection.boards.length || selection.notes.length)) {
    const doc = useDocument.getState();
    const all = withContents(doc.canvas, selection.boards, selection.notes);
    const boards = all.boards.flatMap((path) => {
      const entry = doc.canvas.boards[path];
      const source = doc.boards[path]?.source;
      return entry && source ? [{ path, entry: withoutLock(entry), source }] : [];
    });
    // Copies never carry a lock.
    const notes = all.notes.flatMap((id) => (doc.canvas.notes[id] ? [withoutLock(doc.canvas.notes[id]!)] : []));
    return { kind: 'objects', boards, notes };
  }
  return null;
}

/** Where this editor runs: pastes into the same artboard of the same project keep the source. */
const here = () => location.pathname;

/** Standalone HTML larger than this is left out (other apps get the source). */
const MAX_STANDALONE = 2 * 1024 * 1024;

/** The payload of copied elements, with what they need to look the same elsewhere. */
export function elementsPayload(board: string, model: TemplateModel, elements: HtmlElement[], items: readonly ElementSelection[], options: { keepLocks?: boolean } = {}): ElementsPayload {
  // Copies never carry a lock; elements moved elsewhere keep theirs.
  const unlocked = options.keepLocks ? (markup: string) => markup : withoutLocks;
  const html = elements.map((el) => unlocked(elementSource(model, el)));
  const payload: ElementsPayload = { kind: 'elements', board, html, from: here() };
  try {
    const itemOf = (el: HtmlElement): ElementSelection => {
      const tid = model.tidOf.get(el)!;
      return items.find((item) => item.tid === tid) ?? { tid, path: elementPath(model, el), instance: 0 };
    };
    const lives = elements.map((el) => liveElementOf(board, itemOf(el), { descend: false, svg: false }));
    const rendered = elements.map((_el, index) => (lives[index] && dependsOnArtboard(html[index]!) ? unlocked(renderedMarkup(model, lives[index]!)) : null));
    if (rendered.some((markup) => markup !== null)) payload.rendered = rendered;
    const present = lives.filter((live): live is Element => live !== null);
    const css = carriedCss(present);
    if (css.length) payload.css = css;
    const boxes = boardApi(board)?.measure(elements.map((el) => model.tidOf.get(el)!), null);
    if (boxes && boxes.length === elements.length) payload.boxes = boxes.map(({ left, top, width, height, computed }) => ({ left, top, width, height, computed }));
    const shown = elements.map((el) => liveElementOf(board, itemOf(el), { descend: false })).filter((live): live is Element => live !== null);
    if (shown.length === elements.length) {
      const standalone = shown.map((live) => standaloneHtml(live)).join('\n');
      if (standalone && standalone.length <= MAX_STANDALONE) payload.standalone = standalone;
    }
  } catch {
    // The page could not be read: the source alone.
  }
  return payload;
}

/** The markup to paste into an artboard: the source in its own artboard, else what renders the same there. */
function markupFor(payload: ElementsPayload, board: string, html = payload.html): { html: string; helmet?: string } {
  const same = payload.board === board && (payload.from ?? here()) === here();
  if (same) return { html: html.join('\n') };
  return {
    html: html.map((markup, index) => payload.rendered?.[index] ?? markup).join('\n'),
    helmet: helmetFor(payload.css, frameOf(board)?.contentDocument),
  };
}

/** Copies the selection into memory; returns what was copied. */
export function copySelection(): ClipboardPayload | null {
  const payload = selectionPayload();
  if (payload) memory = payload;
  return payload;
}

/**
 * Copies, then deletes the selection; nothing when any of it is locked.
 * A selection across files cuts its elements only: its artboards and notes
 * stay selected.
 */
export function cutSelection(): ClipboardPayload | null {
  if (useDocument.getState().readOnly) return null;
  const { selection } = useView.getState();
  if (selection.kind === 'mixed') {
    if (anyElementLocked(selection.elements)) {
      refuseLocked();
      return null;
    }
    const payload = selectionPayload(selection);
    if (!payload) return null;
    memory = payload;
    if (removeMixedElements(selection)) announce(uiText('Cut'));
    return payload;
  }
  if (refuseIfLocked()) return null;
  const payload = copySelection();
  if (payload?.kind === 'objects' && payload.boards.length && payload.notes.some(note => note.kind === 'section')) {
    const title = uiText('Copied, not cut. A section that holds artboards can\u2019t be cut, so delete it once you\u2019ve pasted it.');
    toast.add({ title });
    announce(title);
    return payload;
  }
  if (payload) deleteSelection();
  return payload;
}

/**
 * Copy for callers without a clipboard event: writes the system clipboard
 * when the browser (or, where it keeps the clipboard from the framed editor,
 * the Shell) lets us. The in-page copy is kept either way.
 */
export function copyToSystem(cut = false): void {
  const payload = cut ? cutSelection() : copySelection();
  if (!payload) return;
  const { html, text } = clipboardData(portableCopy(payload));
  const shell = maybeSession()?.shell;
  void writeClipboard({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) }, shell)
    .catch(() => writeClipboardText(text, shell))
    .catch(() => undefined);
}

/* --------------------------------- paste --------------------------------- */

/** The single top-level element of a template (its root), if it has one. */
function rootElement(model: TemplateModel) {
  const tops = elementChildren(model.nodes).filter((el) => el.tag !== 'helmet');
  return tops.length === 1 ? tops[0]! : null;
}

/** Tags that hold words or inline content: pasted blocks go next to them, not inside. */
const TEXTUAL = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'span', 'a', 'button', 'label', 'strong', 'em', 'b', 'i', 'u', 's', 'code',
  'small', 'sub', 'sup', 'mark', 'q', 'cite', 'abbr', 'time', 'pre', 'blockquote', 'figcaption', 'caption', 'legend',
  'option', 'textarea', 'select', 'svg', 'canvas', 'video', 'audio', 'picture', 'table', 'thead', 'tbody', 'tr', 'ul', 'ol',
  'script', 'style', 'helmet', 'sc-for', 'sc-if', 'dc-import', 'x-import',
]);

/** True when pasted elements can go inside this element. */
function holdsPaste(element: HtmlElement): boolean {
  if (isElementLocked(element)) return false;
  if (VOID_ELEMENTS.has(element.tag) || element.closeStart < 0 || TEXTUAL.has(element.tag) || holdsText(element)) return false;
  for (let up = element.parent; up; up = up.parent) if (up.tag === 'svg' || up.tag === 'sc-for' || up.tag === 'dc-import' || up.tag === 'x-import') return false;
  return true;
}

type PasteTarget = { board: string; target: Address | null; position: 'after' | 'last-child' };

/**
 * Where pasted elements go: inside a single selected container, after the
 * selection, or inside an artboard's root; `locked` when that artboard is
 * locked, `null` when there is no artboard to paste into.
 */
function pasteTarget(fallbackBoard: string | null, html = ''): PasteTarget | 'locked' | null {
  const where = pastePlace(fallbackBoard, html);
  return where && isLockedObject(useDocument.getState().canvas.boards[where.board]) ? 'locked' : where;
}

/** True when a paste would go into a locked artboard (Paste is disabled then). */
export function pasteIntoLocked(): boolean {
  return pasteTarget(null) === 'locked';
}

function pastePlace(fallbackBoard: string | null, html: string): PasteTarget | null {
  const doc = useDocument.getState();
  const { selection } = useView.getState();
  const intoBoard = (board: string) => {
    const source = doc.boards[board]?.source;
    if (!source) return null;
    const model = templateOf(source);
    const root = rootElement(model);
    return { board, target: root ? { tid: model.tidOf.get(root)!, path: [elementChildren(model.nodes).indexOf(root)] } : null, position: 'last-child' as const };
  };
  const selected = selectedElements();
  if (selected) {
    const last = selected.elements[selected.elements.length - 1]!;
    const address = { tid: selected.model.tidOf.get(last)!, path: elementPath(selected.model, last) };
    // A single selected container takes the paste, unless it is what was
    // copied: a copy of the artboard's root pasted onto it goes after it,
    //.
    if (selected.elements.length === 1 && holdsPaste(last) && elementSource(selected.model, last).trim() !== html.trim()) {
      return { board: selected.board, target: address, position: 'last-child' };
    }
    return { board: selected.board, target: address, position: 'after' };
  }
  if (selection.kind === 'objects' && selection.boards.length === 1) return intoBoard(selection.boards[0]!);
  if (fallbackBoard && doc.canvas.boards[fallbackBoard]) return intoBoard(fallbackBoard);
  return null;
}

/** Inserts copied elements at the paste target and selects them. */
function pasteElements(payload: ElementsPayload): boolean {
  const where = pasteTarget(payload.board, payload.html.join('\n'));
  if (where === 'locked') {
    refuseLocked();
    return false;
  }
  if (!where) {
    toast.add({ title: uiText('Select an artboard to paste into') });
    return false;
  }
  const { html, helmet } = markupFor(payload, where.board);
  const at = settledInsert(where.board, where, html);
  return edit(where.board, { kind: 'insert', target: at.target, position: at.position, html, helmet }, { selectCreated: true });
}

/**
 * Adds copies of artboards and notes to the current page, offset from the
 * originals, or centred on `at` (a world point).
 */
function pasteObjects(payload: ObjectsPayload, at?: { x: number; y: number }): void {
  const doc = useDocument.getState();
  if (!canAddNotes(doc.canvas, payload.notes.length, 'paste')) return;
  const all = at ? boundsOf([...payload.boards.map(({ entry }) => ({ x: entry.x, y: entry.y, w: entry.w, h: entry.h })), ...payload.notes.map((note) => ({ x: note.x, y: note.y, w: note.w ?? 0, h: note.h ?? 0 }))]) : null;
  const shift = all && at ? { x: Math.round(at.x - all.x - all.w / 2), y: Math.round(at.y - all.y - all.h / 2) } : null;
  const view = useView.getState();
  const nudge = payload.notes.some(note => note.kind === 'section') ? 40 : 24;
  const firstPage = doc.canvas.pages[0]?.id;
  const page = view.page && view.page !== firstPage ? view.page : undefined;
  const taken = new Set([...Object.keys(doc.boards), ...Object.keys(doc.canvas.boards)]);
  const boards: string[] = [];
  const names = new Map<string, string>();
  for (const { path } of payload.boards) {
    const name = freeBoardName(path.replace(/\.dc\.html$/, '').replace(/^.*\//, ''), taken);
    taken.add(name);
    names.set(path, name);
  }
  for (const { path, entry, source } of payload.boards) {
    const name = names.get(path)!;
    const { page: _page, ...rest } = withoutLock(entry);
    useDocument.getState().createBoard(name, remapBoardReferences(source, path, names), { ...rest, x: entry.x + (shift?.x ?? 40), y: entry.y + (shift?.y ?? 40), ...(page ? { page } : {}) });
    boards.push(name);
  }
  let notes: string[] = [];
  if (payload.notes.length) {
    useDocument.getState().updateCanvas((canvas) => {
      // Copies of a group form a new group of their own.
      const copied = addNoteCopies(canvas, payload.notes, (note) => {
        const { page: _page, ...rest } = withoutLock(note);
        return { ...rest, x: note.x + (shift?.x ?? nudge), y: note.y + (shift?.y ?? nudge), ...(page ? { page } : {}) };
      });
      notes = copied.ids;
      return copied.canvas;
    });
  }
  view.select({ kind: 'objects', boards, notes });
}

/** Where pasted elements go in one artboard: after its selected elements, else at the end of its root. */
function placeIn(board: string): PasteTarget | null {
  const source = useDocument.getState().boards[board]?.source;
  if (!source) return null;
  const model = templateOf(source);
  const selected = elementsIn(useView.getState().selection, board);
  const [group] = selected.length ? resolvedGroups([{ board, items: selected }]) : [];
  const last = group?.elements[group.elements.length - 1];
  if (last) return { board, target: { tid: model.tidOf.get(last)!, path: elementPath(model, last) }, position: 'after' };
  const root = rootElement(model);
  return { board, target: root ? { tid: model.tidOf.get(root)!, path: [elementChildren(model.nodes).indexOf(root)] } : null, position: 'last-child' };
}

/** Toast when the elements of a selection across files had nowhere to go. */
export const MIXED_PASTE_PARTLY = uiText('Pasted \u2014 elements whose artboard isn\u2019t here or is locked were left out');

/**
 * Pastes the elements of a selection across files as one undo step: each
 * artboard's elements go back into that artboard (when it is here and not
 * locked); selects what was pasted.
 */
function pasteMixed(payload: MixedPayload): void {
  const doc = useDocument.getState();
  let left = 0;
  const made = doc.transact((cancel) => {
    const elements: BoardElements[] = [];
    for (const part of payload.elements) {
      const entry = useDocument.getState().canvas.boards[part.board];
      const where = entry && !isLockedObject(entry) ? placeIn(part.board) : null;
      if (!where) {
        left++;
        continue;
      }
      const { html, helmet } = markupFor(part, where.board);
      const at = settledInsert(where.board, where, html);
      const outcome = tryEdit(where.board, { kind: 'insert', target: at.target, position: at.position, html, helmet });
      if (outcome.kind === 'done' && outcome.created.length) elements.push({ board: where.board, items: outcome.created.map((address) => ({ ...address, instance: 0 })) });
      else left++;
    }
    if (!elements.length) {
      cancel();
      return null;
    }
    return { boards: [], notes: [], elements };
  });
  if (!made) {
    toast.add({ title: uiText('Select an artboard to paste into') });
    return;
  }
  useView.getState().select(selectionFrom(made));
  if (left) toast.add({ title: MIXED_PASTE_PARTLY });
  else announce(uiText('Pasted'));
}

interface BoardPaste {
  payload: Extract<ClipboardPayload, { kind: 'objects' }>;
  page: string | null;
  menuBoard: string | null;
}

export const useBoardPaste = create<{ pending: BoardPaste | null }>(() => ({ pending: null }));

export function finishBoardPaste(choice: 'cancel' | 'static' | 'code'): void {
  const { pending } = useBoardPaste.getState();
  useBoardPaste.setState({ pending: null });
  if (choice === 'cancel' || !pending || useDocument.getState().readOnly) return;
  if (useView.getState().page !== pending.page) {
    toast.add({ title: uiText('The paste destination changed. Select where to paste and try again.') });
    return;
  }
  const copy = choice === 'static' ? staticBoards(pending.payload) : pending.payload;
  pasteAccepted(copy, pending.menuBoard);
}

async function receiveCopy(payload: ClipboardPayload): Promise<ClipboardPayload | null> {
  try {
    const copy = await bringImages(payload);
    if (copy && memory === payload) memory = copy;
    return copy;
  } catch {
    toast.add({ title: uiText('Couldn\u2019t read these images. Copy them again.') });
    return null;
  }
}

/**
 * Pastes a payload: into an artboard as positioned layers when there is one
 * to paste into (`menuBoard`, the artboard the context menu was opened on,
 * comes first), else where an ordinary paste goes.
 */
export function pastePayload(payload: ClipboardPayload, menuBoard: string | null = null): void {
  if (useDocument.getState().readOnly) return;
  // Confirm before importing the pictures. Cancelling must not create files.
  if (payload.kind === 'objects' && payload.boards.length && (payload.externalCode || fromAnotherTab(payload))) {
    useBoardPaste.setState({ pending: { payload, page: useView.getState().page, menuBoard } });
    return;
  }
  pasteAccepted(payload, menuBoard);
}

function pasteAccepted(payload: ClipboardPayload, menuBoard: string | null): void {
  if (!fromAnotherTab(payload)) return placePayload(payload, menuBoard);
  void receiveCopy(payload).then(copy => {
    if (!copy) return;
    const edits = useDocument.getState().edits;
    placePayload(copy, menuBoard);
    if (useDocument.getState().edits > edits) announce(pastedFromCanvas(copy));
  });
}

function placePayload(payload: ClipboardPayload, menuBoard: string | null): void {
  if (useDocument.getState().readOnly) return;
  const canvasOnly = payload.kind === 'objects' && (payload.externalCode || payload.notes.some(note => note.kind === 'section'));
  const board = canvasOnly ? null : layerPasteBoard(payload, menuBoard);
  if (board) {
    const outcome = pasteAsLayers(payload, board, layerPlace(board));
    if (outcome.kind === 'done') return;
    if (outcome.kind === 'canvas' && payload.kind === 'objects') {
      pasteObjects(payload, outcome.at);
      return;
    }
  }
  if (payload.kind === 'elements') pasteElements(payload);
  else if (payload.kind === 'mixed') pasteMixed(payload);
  else useDocument.getState().transact(() => pasteObjects(payload));
}

/** Markup for pasted plain text: sanitized HTML when it is markup, else paragraphs. */
export function textMarkup(text: string): string {
  if (looksLikeHtml(text)) {
    const html = sanitizeHtml(text);
    if (html) {
      // Inline-only markup gets a paragraph of its own.
      const tops = elementChildren(parseTemplate(html).nodes);
      const blocks = tops.some((el) => !INLINE.has(el.tag));
      return blocks ? html : `<p style="margin: 0">${html}</p>`;
    }
  }
  return textParagraphs(text);
}

const INLINE = new Set(['a', 'abbr', 'b', 'br', 'cite', 'code', 'em', 'i', 'img', 'kbd', 'mark', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u']);

/** Pastes plain text from another app: a paragraph (or sanitized markup) in an artboard, or a sticky note. */
export function pasteText(text: string): void {
  if (useDocument.getState().readOnly || !text.trim()) return;
  const html = textMarkup(text);
  const where = pasteTarget(null, html);
  if (where === 'locked') refuseLocked();
  else if (where) {
    const at = settledInsert(where.board, where, html);
    edit(where.board, { kind: 'insert', target: at.target, position: at.position, html }, { selectCreated: true });
  } else {
    pasteTextNote(text);
  }
}

/** The longest text a paste turns into a note. */
export const MAX_PASTED_NOTE_TEXT = 10_000;
/** How wide a pasted text note grows before its text is scaled down. */
const TEXT_NOTE_WIDTH = 1200;

let measuring: CanvasRenderingContext2D | null = null;
function measureText(fontSize: number): (line: string) => number {
  measuring ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  const context = measuring;
  if (!context) return (line) => line.length * fontSize * 0.55;
  context.font = `400 ${fontSize}px ${getComputedStyle(document.body).fontFamily || 'sans-serif'}`;
  return (line) => context.measureText(line).width;
}

/**
 * Pasted text that lands outside every artboard: a text note at medium size,
 * centred in the view (stepped aside from a note already there), selected
 * but not being edited.
 */
function pasteTextNote(text: string): void {
  const clean = noteTextOf(text);
  if (!clean.trim()) return;
  if (clean.length > MAX_PASTED_NOTE_TEXT) {
    toast.add({ title: uiText('That text is too long to paste as a note') });
    return;
  }
  const href = localPage(clean.trim());
  const fontSize = noteFontSize('m');
  const size = href ? { w: 640, h: 112 } : textNoteSize(clean, fontSize, measureText(fontSize), TEXT_NOTE_WIDTH);
  const center = viewportCenter();
  const { canvas } = useDocument.getState();
  const taken = notesOnPage(canvas, useView.getState().page).map((id) => canvas.notes[id]!);
  const at = staggeredSpot({ x: center.x - size.w / 2, y: center.y - size.h / 2 }, taken);
  if (href) {
    const id = addNote('link', at, { href, w: size.w, h: size.h });
    if (id) {
      useLinkedArtifacts.setState({ pasted: id });
      announce(uiText('Link card added'));
    }
    return;
  }
  if (!addNote('title1', at, { text: clean, size: 'm', bold: false, maxW: TEXT_NOTE_WIDTH })) return;
  useView.getState().setNoteEdit(null);
  announce(uiText('Text added'));
}

/**
 * Paste for callers without a clipboard event (context menu, frame keys).
 * `fromMenu`: the context menu's Paste, which pastes into the artboard it
 * was opened on.
 */
export async function pasteFromSystem(fromMenu = false): Promise<void> {
  if (useDocument.getState().readOnly) return;
  const menuBoard = fromMenu ? (menuPoint?.board ?? null) : null;
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      if (item.types.includes('text/html')) {
        const payload = systemPayload(await (await item.getType('text/html')).text());
        if (payload) {
          memory = payload;
          pastePayload(payload, menuBoard);
          return;
        }
      }
    }
    for (const item of items) {
      const type = item.types.find(t => t.startsWith('image/'));
      const video = item.types.find(t => t.startsWith('video/'));
      if (video) {
        const blob = await item.getType(video);
        await placeVideos([new File([blob], `Pasted video.${video.slice(6).replace('quicktime', 'mov')}`, { type: video })], menuPoint?.world ?? viewportCenter(), 'pasted', menuPoint?.board);
        return;
      }
      if (!type) continue;
      const blob = await item.getType(type);
      const file = new File([blob], `Pasted image.${type.slice(6).replace('jpeg', 'jpg')}`, { type });
      await placeImages([file], menuPoint?.world ?? viewportCenter(), menuPoint?.board);
      return;
    }
    for (const item of items) {
      if (item.types.includes('text/plain')) {
        const text = await (await item.getType('text/plain')).text();
        if (!text.trim() || (memory && clipboardData(memory).text === text)) break;
        pasteText(text);
        return;
      }
    }
  } catch {
    // No permission to read: fall back to what this tab copied.
  }
  if (memory) pastePayload(memory, menuBoard);
  else if (!useDocument.getState().readOnly) toast.add({ title: pasteHint() });
}

function pasteHint(): string {
  const shortcut = `${modKey()}V`;
  return uiFormat`Nothing copied in this Design to paste. Press ${shortcut} to paste an image or something copied elsewhere.`;
}

/** Why the context menu's Paste is off for the artboard it was opened on, or null. */
export function menuPasteRefusal(): string | null {
  if (!menuPoint) return null;
  if (isLockedObject(useDocument.getState().canvas.boards[menuPoint.board])) return LOCKED_REASON;
  // The menu reads the system clipboard where the browser lets it; otherwise only what this tab copied.
  if (memory || typeof navigator.clipboard?.read === 'function') return null;
  return pasteHint();
}

/** Where layers pasted into an artboard go: its freeform container, else its root. */
export function layerPlace(board: string): LayerPlace | null {
  const source = useDocument.getState().boards[board]?.source;
  const api = boardApi(board);
  if (!source || !api) return null;
  const model = templateOf(source);
  const container = freeformContainer(board)?.container ?? rootElement(model);
  const info = container ? api.inspect(model.tidOf.get(container)!) : null;
  const border = (side: string) => parseFloat(info?.computed[`border-${side}-width`] ?? '0') || 0;
  const box = info
    ? { x: info.rect.x + border('left'), y: info.rect.y + border('top'), w: info.rect.width - border('left') - border('right'), h: info.rect.height - border('top') - border('bottom') }
    : { x: 0, y: 0, w: useDocument.getState().canvas.boards[board]?.w ?? 0, h: useDocument.getState().canvas.boards[board]?.h ?? 0 };
  return { model, container, box, anchor: Boolean(info && info.computed.position === 'static') };
}

/* ------------------------------- paste here ------------------------------- */

let menuPoint: { board: string; world: { x: number; y: number } } | null = null;

/** Records where the context menu was opened (an artboard and a world point), or `null`. */
export function setMenuPoint(point: typeof menuPoint): void {
  menuPoint = point;
}

const FREEFORM = new Set(['div', 'section', 'main', 'article']);

/**
 * The container of a freeform artboard that "Paste here" places into: the
 * root (or its single plain container) when it holds only positioned
 * elements; `null` for artboards laid out in the flow.
 */
function freeformContainer(board: string): { model: TemplateModel; container: HtmlElement | null } | null {
  const source = useDocument.getState().boards[board]?.source;
  const api = boardApi(board);
  if (!source || !api) return null;
  const model = templateOf(source);
  const position = (el: HtmlElement) => api.inspect(model.tidOf.get(el)!)?.computed.position ?? 'static';
  const inFlow = (el: HtmlElement) => !['absolute', 'fixed'].includes(position(el));
  const tops = elementChildren(model.nodes).filter((el) => el.tag !== 'helmet');
  if (tops.length !== 1) return tops.some(inFlow) ? null : { model, container: null };
  let container = tops[0]!;
  if (holdsText(container) || VOID_ELEMENTS.has(container.tag)) return null;
  const flow = elementChildren(container).filter((el) => el.tag !== 'helmet' && inFlow(el));
  if (flow.length === 1 && FREEFORM.has(flow[0]!.tag) && !holdsText(flow[0]!) && position(flow[0]!) === 'static' && elementChildren(container).length === 1) container = flow[0]!;
  else if (flow.length) return null;
  return { model, container };
}

/** True when the context menu can offer "Paste here". */
export function canPasteHere(): boolean {
  return Boolean(menuPoint && !useDocument.getState().readOnly && !isLockedObject(useDocument.getState().canvas.boards[menuPoint.board]) && (memory || 'clipboard' in navigator) && freeformContainer(menuPoint.board));
}

/** Gives one element's markup an absolute position, without margins. */
function positioned(html: string, left: number, top: number): string | null {
  const model = parseTemplate(html.trim());
  const tops = elementChildren(model.nodes);
  if (tops.length !== 1 || model.nodes.some((node) => node.type === 'text' && node.value.trim())) return null;
  const element = tops[0]!;
  const patch: Record<string, string | null> = {};
  for (const property of Object.keys(styleMap(attributeValue(element, 'style') ?? ''))) if (property.startsWith('margin')) patch[property] = null;
  Object.assign(patch, { position: 'absolute', left: `${Math.round(left)}px`, top: `${Math.round(top)}px`, right: 'auto', bottom: 'auto', margin: '0px' });
  return applySplices(model.text, setStyle(model, element, patch));
}

/** Pastes one copied element at the point the context menu was opened. */
export async function pasteHere(): Promise<void> {
  const point = menuPoint;
  if (!point || useDocument.getState().readOnly) return;
  if (isLockedObject(useDocument.getState().canvas.boards[point.board])) {
    refuseLocked();
    return;
  }
  let payload: ClipboardPayload | null = null;
  let text = '';
  try {
    for (const item of await navigator.clipboard.read()) {
      if (item.types.includes('text/html')) payload ??= systemPayload(await (await item.getType('text/html')).text());
      if (!payload && item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
    }
  } catch {
    // No permission: what this tab copied.
  }
  if (!payload && !text) payload = memory;
  let html: string;
  let helmet: string | undefined;
  let pasted: string | undefined;
  if (payload?.kind === 'elements') {
    if (payload.html.length !== 1) {
      toast.add({ title: uiText('Paste here places one copied element at a time. Use Paste for several.') });
      return;
    }
    const copy = fromAnotherTab(payload) ? await receiveCopy(payload) : payload;
    if (copy?.kind !== 'elements' || useDocument.getState().readOnly) return;
    if (copy !== payload) pasted = pastedFromCanvas(copy);
    ({ html, helmet } = markupFor(copy, point.board));
  } else if (payload) {
    pastePayload(payload);
    return;
  } else if (text.trim()) {
    html = textMarkup(text);
  } else {
    if (!useDocument.getState().readOnly) toast.add({ title: pasteHint() });
    return;
  }

  const place = freeformContainer(point.board);
  const entry = useDocument.getState().canvas.boards[point.board];
  const api = boardApi(point.board);
  if (!place || !entry || !api || isLockedObject(entry) || useDocument.getState().readOnly) return;
  const { model, container } = place;
  const rect = container ? api.inspect(model.tidOf.get(container)!) : null;
  const borderLeft = parseFloat(rect?.computed['border-left-width'] ?? '0') || 0;
  const borderTop = parseFloat(rect?.computed['border-top-width'] ?? '0') || 0;
  const left = point.world.x - entry.x - (rect ? rect.rect.x + borderLeft : 0);
  const top = point.world.y - entry.y - (rect ? rect.rect.y + borderTop : 0);
  const markup = positioned(html, left, top);
  if (!markup) {
    toast.add({ title: uiText('Paste here places one copied element at a time. Use Paste for several.') });
    return;
  }
  const key = `paste-here-${Date.now()}`;
  const target = container ? { tid: model.tidOf.get(container)!, path: elementPath(model, container) } : null;
  // The container anchors the pasted element.
  if (container && rect?.computed.position === 'static') edit(point.board, { kind: 'style', targets: [target!], patch: { position: 'relative' } }, { coalesce: key });
  const placed = edit(point.board, { kind: 'insert', target, position: 'last-child', html: markup, helmet }, { selectCreated: true, coalesce: key });
  if (placed && pasted) announce(pasted);
}

/* -------------------------------- install -------------------------------- */

/** True when the event belongs to a text field or a text selection on the page. */
function nativeTarget(event: ClipboardEvent): boolean {
  if (isTextField(event.target)) return true;
  const selection = document.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.toString());
}

/** A control's kind for routing a paste. */
function fieldOf(node: EventTarget | null): PasteField {
  if (!(node instanceof HTMLElement)) return 'none';
  if (node instanceof HTMLTextAreaElement || node.isContentEditable) return 'text';
  return isTextField(node) || node instanceof HTMLSelectElement ? 'input' : 'none';
}

/** What a paste event lands in. */
function pasteContext(event: ClipboardEvent): PasteContext {
  const data = event.clipboardData;
  const types = data ? [...data.files].map((file) => file.type) : [];
  const focused = document.activeElement;
  const selection = document.getSelection();
  return {
    media: types.some((type) => type.startsWith('image/')) ? 'image' : types.some((type) => type.startsWith('video/')) ? 'video' : null,
    hasText: Boolean(data?.getData('text/plain')),
    focus: fieldOf(focused),
    target: fieldOf(event.target),
    panelFocus: Boolean(focused?.closest('[data-properties-panel]')),
    selectionInFocus: Boolean(focused && focused !== document.body && selection && !selection.isCollapsed && selection.anchorNode && focused.contains(selection.anchorNode)),
    popupOpen: Boolean(document.querySelector(POPUP_SELECTOR)),
  };
}

/** Open menus, lists, popups and dialogs (a toast is not one). */
const POPUP_SELECTOR = '[role="menu"], [role="listbox"], [role="dialog"]:not([data-toast]), [role="alertdialog"]:not([data-toast])';

/** Installs the window's copy / cut / paste handlers. */
export function installClipboard(onFiles: (files: File[]) => void): () => void {
  const stop = prepareImages(() => selectionPayload(useView.getState().selection, true));
  const write = (event: ClipboardEvent, cut: boolean): void => {
    if (nativeTarget(event)) return;
    const payload = cut ? cutSelection() : copySelection();
    if (!payload || !event.clipboardData) return;
    const { html, text } = clipboardData(portableCopy(payload));
    event.clipboardData.setData('text/html', html);
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
  };
  const onCopy = (event: ClipboardEvent) => write(event, false);
  const onCut = (event: ClipboardEvent) => write(event, true);
  const onPaste = (event: ClipboardEvent): void => {
    const data = event.clipboardData;
    const route = pasteRoute(pasteContext(event));
    if (route.to === 'control') return;
    if (route.to === 'none') {
      event.preventDefault();
      toast.add({ title: route.message });
      return;
    }
    if (useDocument.getState().readOnly && data && [...data.files].some(looksLikeVideo)) {
      event.preventDefault();
      toast.add({ title: VIDEO_MESSAGES.readOnly });
      return;
    }
    if (useDocument.getState().readOnly || !data) return;
    const files = [...data.files].filter((file) => file.type.startsWith('image/') || looksLikeVideo(file));
    if (files.length) {
      event.preventDefault();
      onFiles(files);
      return;
    }
    const html = data.getData('text/html');
    const payload = systemPayload(html);
    if (payload) {
      event.preventDefault();
      memory = payload;
      pastePayload(payload);
      return;
    }
    const text = data.getData('text/plain');
    // Another app's paste: pictures only in its HTML, or nothing at all behind its marker.
    const verdict = pasteVerdict({ html, text });
    if (verdict?.kind === 'nothing') {
      event.preventDefault();
      toast.add({ title: PASTE_SAYS.nothing });
      return;
    }
    if (verdict?.kind === 'pictures') {
      event.preventDefault();
      onFiles(verdict.pictures.map((picture) => new File([picture.bytes as BlobPart], picture.name, { type: picture.type })));
      return;
    }
    if (text) {
      event.preventDefault();
      pasteText(text);
      if (verdict?.kind === 'text-only') toast.add({ title: PASTE_SAYS.textOnly });
    }
  };
  window.addEventListener('copy', onCopy);
  window.addEventListener('cut', onCut);
  window.addEventListener('paste', onPaste);
  return () => {
    stop();
    window.removeEventListener('copy', onCopy);
    window.removeEventListener('cut', onCut);
    window.removeEventListener('paste', onPaste);
  };
}
