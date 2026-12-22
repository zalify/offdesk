/**
 * Footnotes on the page: a number in the text (a `footnote` node) and its note, the paragraphs at the doc's end with the
 * same key. The page numbers them in the order the numbers appear, keeps each number paired with one note as people
 * type, cut and paste, and moves between a number and its note from the keyboard.
 */
import { isComposingKey } from '@openartifactsai/ui/keys';
import { footnoteKeyFrom, footnoteKeyOf } from '@openartifactsai/docs-core';
import { announce } from '@openartifactsai/editor-kit';
import { Fragment, type Node as PMNode } from 'prosemirror-model';
import { type Command, type EditorState, NodeSelection, Plugin, PluginKey, Selection, TextSelection, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { formatChord } from '../selbar/chords.ts';
import { isSyncedTransaction } from './binding.ts';
import { schema } from './schema.ts';
import { suggesting } from './style-keys.ts';

const { nodes } = schema;

export const FOOTNOTE_CHORD = 'Mod-Alt-f';

export const FOOTNOTE_WORDS = {
  label: 'Footnote',
  inserted: 'Inserted Footnote. Now in its note.',
  number: (n: string) => `Footnote ${n}`,
  noteName: (n: string) => `Footnote ${n}.`,
  selected: 'Footnote selected',
  selectedEnter: 'Footnote selected, press Enter to go to its note',
  inNote: 'Now in the footnote’s note.',
  inNoteKeys: (keys: string) => `Now in the footnote’s note. Press ${keys} to go back to its number.`,
  back: 'Back at the footnote’s number.',
  removed: (count: number) => (count === 1 ? 'Removed footnote and its note.' : 'Removed footnotes and their notes.'),
} as const;

/** The key a text block is a note of, or null. */
export const noteKey = (node: PMNode | null | undefined): number | null => (node?.type === nodes.paragraph ? footnoteKeyOf(node.attrs.footnote) : null);

const markerKey = (node: PMNode | null | undefined): number | null => (node?.type === nodes.footnote ? footnoteKeyOf(node.attrs.footnote) : null);

/** Where the footnotes are in a doc: positions are the doc's own. */
export interface FootnoteShape {
  /** Numbers in the text, in order. */
  numbers: { pos: number; key: number }[];
  /** Notes at the root, a run of paragraphs with one key each. */
  notes: { from: number; to: number; key: number }[];
  /** Body blocks after the first note. */
  strays: { from: number; to: number }[];
  /** Numbers inside notes. */
  inNotes: number[];
  /** Note paragraphs below the root (in a list, a quote, a table). */
  nested: { pos: number; node: PMNode }[];
  /** Notes made headings. */
  headed: number[];
}

const shapes = new WeakMap<PMNode, FootnoteShape>();

export function footnoteShape(doc: PMNode): FootnoteShape {
  const known = shapes.get(doc);
  if (known) return known;
  const shape: FootnoteShape = { numbers: [], notes: [], strays: [], inNotes: [], nested: [], headed: [] };
  doc.forEach((node, offset) => {
    const key = noteKey(node);
    node.descendants((child, pos) => {
      const at = offset + 1 + pos;
      const number = markerKey(child);
      if (number !== null) (key === null ? shape.numbers.push({ pos: at, key: number }) : shape.inNotes.push(at));
      if (child.isTextblock && noteKey(child) !== null) shape.nested.push({ pos: at, node: child });
      return true;
    });
    const end = offset + node.nodeSize;
    if (key === null) {
      if (shape.notes.length) shape.strays.push({ from: offset, to: end });
      return;
    }
    if (node.attrs.heading) shape.headed.push(offset);
    const last = shape.notes.at(-1);
    if (last && last.key === key && last.to === offset) last.to = end;
    else shape.notes.push({ from: offset, to: end, key });
  });
  shapes.set(doc, shape);
  return shape;
}

/** The numbers readers see, by key: 1, 2, 3… in the order the numbers first appear. */
export function footnoteNumbering(doc: PMNode): Map<number, number> {
  const numbering = new Map<number, number>();
  for (const { key } of footnoteShape(doc).numbers) if (!numbering.has(key)) numbering.set(key, numbering.size + 1);
  return numbering;
}

/**
 * Where a new note for a number at `pos` goes: before the note of the first number after it, else after the last note,
 * else at the doc's end.
 */
export function notePlace(doc: PMNode, pos: number): number {
  const { numbers, notes } = footnoteShape(doc);
  const starts = new Map(notes.map(note => [note.key, note.from]));
  for (const number of numbers) {
    if (number.pos < pos) continue;
    const from = starts.get(number.key);
    if (from !== undefined) return from;
  }
  return notes.at(-1)?.to ?? doc.content.size;
}

/** A key no footnote in the doc uses. */
export function freshFootnoteKey(doc: PMNode): number {
  const taken = new Set<number>();
  const { numbers, notes } = footnoteShape(doc);
  for (const { key } of [...numbers, ...notes]) taken.add(key);
  return footnoteKeyFrom(`${Date.now()}:${Math.random()}`, taken);
}

/** A footnote fits at a place in a paragraph's text that is not itself a note. */
export function canInsertFootnote(state: EditorState, pos = state.selection.to): boolean {
  const $pos = state.doc.resolve(pos);
  if (!$pos.parent.inlineContent || $pos.parent.type.spec.code || !$pos.parent.canReplaceWith($pos.index(), $pos.index(), nodes.footnote!)) return false;
  return $pos.depth === 0 || noteKey($pos.node(1)) === null;
}

/** A number at `pos` and an empty note in its place, the caret in the note. */
export function insertFootnoteAt(tr: Transaction, pos: number, key = freshFootnoteKey(tr.doc)): Transaction {
  tr.insert(pos, nodes.footnote!.create({ footnote: key }));
  const place = notePlace(tr.doc, pos + 1);
  tr.insert(place, nodes.paragraph!.create({ footnote: key }));
  return tr.setSelection(TextSelection.create(tr.doc, place + 1)).scrollIntoView();
}

/** Goes to the note of the number at `pos`, making the note when it has none. */
function toNote(state: EditorState, pos: number): Transaction | null {
  const key = markerKey(state.doc.nodeAt(pos));
  if (key === null) return null;
  const { tr } = state;
  const note = footnoteShape(state.doc).notes.find(each => each.key === key);
  if (note) return tr.setSelection(TextSelection.create(tr.doc, note.to - 1)).scrollIntoView();
  const place = notePlace(state.doc, pos + 1);
  tr.insert(place, nodes.paragraph!.create({ footnote: key }));
  return tr.setSelection(TextSelection.create(tr.doc, place + 1)).scrollIntoView();
}

/** From a note (the caret at `pos`), back to just after its number. */
function toNumber(state: EditorState, pos = state.selection.from): Transaction | null {
  const $pos = state.doc.resolve(pos);
  const key = $pos.depth > 0 ? noteKey($pos.node(1)) : null;
  const number = key === null ? undefined : footnoteShape(state.doc).numbers.find(each => each.key === key);
  return number ? state.tr.setSelection(TextSelection.create(state.doc, number.pos + 1)).scrollIntoView() : null;
}

/** How a footnote goes in while suggesting: set by the suggestions, which write it as one. */
let suggestFootnote: ((view: EditorView) => boolean) | null = null;
export const setFootnoteSuggester = (write: (view: EditorView) => boolean) => {
  suggestFootnote = write;
};

/** The views where someone went back to a number with the keys: they need not be told the keys again. */
const knowsTheWayBack = new WeakSet<HTMLElement>();

/** ⌘⌥F: in a note, back to its number; elsewhere, a new footnote at the caret. */
export const footnoteCommand: Command = (state, dispatch, view) => {
  const back = toNumber(state);
  if (back) {
    if (dispatch) {
      dispatch(back);
      if (view) knowsTheWayBack.add(view.dom);
      announce(FOOTNOTE_WORDS.back);
    }
    return true;
  }
  if (!canInsertFootnote(state)) return false;
  if (suggesting()) return !!view && !!dispatch && (suggestFootnote?.(view) ?? false);
  if (dispatch) {
    const tr = state.tr;
    if (!state.selection.empty) tr.deleteSelection();
    dispatch(insertFootnoteAt(tr, tr.selection.to));
    announce(FOOTNOTE_WORDS.inserted);
  }
  return true;
};

function goToNote(view: EditorView, pos: number): boolean {
  const tr = toNote(view.state, pos);
  if (!tr) return false;
  // Making a missing note is an edit a suggestion can't hold yet.
  if (suggesting() && tr.docChanged) return false;
  view.dispatch(tr);
  view.focus();
  announce(knowsTheWayBack.has(view.dom) ? FOOTNOTE_WORDS.inNote : FOOTNOTE_WORDS.inNoteKeys(formatChord(FOOTNOTE_CHORD)));
  return true;
}

// ---- keeping numbers and notes paired ------------------------------------------------------------------------------

const keysOf = (items: readonly { key: number }[]) => new Set(items.map(item => item.key));

/**
 * After a person's edit: each number has one note, a number taken out takes its note, notes are plain paragraphs at
 * the end, and no number sits in a note. Notes whose numbers were cut are kept in `cut`, so pasting the number brings
 * its note back.
 */
function pairUp(transactions: readonly Transaction[], before: EditorState, state: EditorState, cut: Map<number, Fragment>): { tr: Transaction; removed: number } | null {
  const old = footnoteShape(before.doc);
  const now = footnoteShape(state.doc);
  const quiet = !now.notes.length && !now.numbers.length && !now.inNotes.length && !now.nested.length && !old.notes.length;
  if (quiet) return null;
  const tr = state.tr;
  // Notes are plain paragraphs.
  for (const pos of now.headed) tr.setNodeMarkup(pos, undefined, { ...tr.doc.nodeAt(pos)!.attrs, heading: null });
  // A note paragraph below the root is plain text there.
  for (const { pos } of now.nested) tr.setNodeMarkup(tr.mapping.map(pos), undefined, { ...tr.doc.nodeAt(tr.mapping.map(pos))!.attrs, footnote: null });
  // A number inside a note goes.
  for (const pos of [...now.inNotes].reverse()) tr.delete(tr.mapping.map(pos), tr.mapping.map(pos) + 1);
  // Numbers whose note went: their notes go too, kept in case the numbers are pasted back.
  let shape = footnoteShape(tr.doc);
  const numbersNow = keysOf(shape.numbers);
  const gone = [...keysOf(old.numbers)].filter(key => !numbersNow.has(key));
  let removed = 0;
  for (const key of gone) {
    const runs = shape.notes.filter(note => note.key === key);
    if (!runs.length) continue;
    const kept: PMNode[] = [];
    for (const run of runs) tr.doc.nodesBetween(run.from, run.to, node => (kept.push(node.type.create({ ...node.attrs, bid: null }, node.content, node.marks)), false));
    cut.set(key, Fragment.fromArray(kept));
    for (const run of [...runs].reverse()) tr.delete(run.from, run.to);
    removed++;
    shape = footnoteShape(tr.doc);
  }
  // A number seen twice (copied in the doc): the newer copy gets a key of its own and a copy of the note.
  const counts = new Map<number, number>();
  for (const { key } of shape.numbers) counts.set(key, (counts.get(key) ?? 0) + 1);
  const oldPositions = new Set(old.numbers.map(number => transactions.reduce((pos, each) => each.mapping.map(pos), number.pos)).map(pos => tr.mapping.map(pos)));
  for (const [key, count] of counts) {
    if (count < 2) continue;
    const copies = footnoteShape(tr.doc).numbers.filter(number => number.key === key);
    const keep = copies.find(copy => oldPositions.has(copy.pos)) ?? copies[0]!;
    for (const copy of copies) {
      if (copy === keep) continue;
      const fresh = freshFootnoteKey(tr.doc);
      tr.setNodeMarkup(copy.pos, undefined, { footnote: fresh });
      const note = footnoteShape(tr.doc).notes.find(each => each.key === key);
      if (note) cut.set(fresh, copyNote(tr.doc, note, fresh));
    }
  }
  // A number without a note: its note back (from a cut), else an empty one.
  shape = footnoteShape(tr.doc);
  const noted = keysOf(shape.notes);
  const placed = new Set<number>();
  for (const number of shape.numbers) {
    if (noted.has(number.key) || placed.has(number.key)) continue;
    placed.add(number.key);
    const place = notePlace(tr.doc, tr.mapping.map(number.pos) + 1);
    const saved = cut.get(number.key);
    tr.insert(place, saved ? withKey(saved, number.key) : nodes.paragraph!.create({ footnote: number.key }));
  }
  // Body blocks among the notes move up, before them.
  shape = footnoteShape(tr.doc);
  if (shape.strays.length && shape.notes.length) {
    for (const stray of [...shape.strays].reverse()) {
      const at = footnoteShape(tr.doc).notes[0]!.from;
      const slice = tr.doc.slice(stray.from, stray.to);
      tr.delete(stray.from, stray.to);
      tr.insert(at, slice.content);
    }
  }
  return tr.docChanged ? { tr, removed } : null;
}

function copyNote(doc: PMNode, note: { from: number; to: number }, key: number): Fragment {
  const out: PMNode[] = [];
  doc.nodesBetween(note.from, note.to, node => (out.push(node.type.create({ ...node.attrs, bid: null, footnote: key }, node.content, node.marks)), false));
  return Fragment.fromArray(out);
}

function withKey(fragment: Fragment, key: number): Fragment {
  const out: PMNode[] = [];
  fragment.forEach(node => out.push(node.type.create({ ...node.attrs, bid: null, footnote: key }, node.content, node.marks)));
  return Fragment.fromArray(out);
}

/** Taking out a note while its number stays is refused: the number takes its note with it. */
function dropsLiveNote(tr: Transaction, before: EditorState): boolean {
  if (!tr.docChanged) return false;
  const old = footnoteShape(before.doc);
  if (!old.notes.length) return false;
  const now = footnoteShape(tr.doc);
  const numbers = keysOf(now.numbers);
  const notes = keysOf(now.notes);
  return old.notes.some(note => numbers.has(note.key) && !notes.has(note.key) && keysOf(old.numbers).has(note.key));
}

/** Backspace at a note's start or Delete at the end of the line before the notes: the note stays apart. */
function acrossNoteEdge(state: EditorState, dir: -1 | 1): boolean {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.depth < 1) return false;
  // Only at the very edge of the top-level block: its first place going back, its last going forward.
  const top = $from.node(1);
  const edge = dir < 0 ? Selection.atStart(top).from : Selection.atEnd(top).to;
  if ($from.pos !== $from.start(1) + edge) return false;
  const beside = state.doc.maybeChild($from.index(0) + dir);
  const here = noteKey(top);
  const there = noteKey(beside);
  if (here === there) return false;
  const numbers = keysOf(footnoteShape(state.doc).numbers);
  return [here, there].some(key => key !== null && numbers.has(key));
}

/** What typed at a line's start makes a list, a heading, a quote or code: in a note, it stays text. */
const BLOCK_PREFIX = /^\s*(?:[-*+>]\s|#{1,6}\s|\d{1,9}[.)]\s|\[[ xX]?\]\s|`{3}|~{3}|-{3}|\*{3}|_{3}|—-)$/;

const footnoteNumbersKey = new PluginKey<DecorationSet>('docFootnoteNumbers');

function numberDecorations(doc: PMNode): DecorationSet {
  const numbering = footnoteNumbering(doc);
  if (!numbering.size) return DecorationSet.empty;
  const decorations: Decoration[] = [];
  for (const { pos, key } of footnoteShape(doc).numbers) {
    const n = String(numbering.get(key));
    decorations.push(Decoration.node(pos, pos + 1, { 'data-number': n, 'aria-label': FOOTNOTE_WORDS.number(n) }));
  }
  let previous: number | null = null;
  doc.forEach((node, offset) => {
    const key = noteKey(node);
    const n = key === null ? undefined : numbering.get(key);
    if (n !== undefined && key !== previous) {
      const shown = String(n);
      const named = !node.attrs.heading && !node.attrs.suggestOp ? { role: 'doc-footnote', 'aria-roledescription': FOOTNOTE_WORDS.number(shown) } : {};
      decorations.push(Decoration.node(offset, offset + node.nodeSize, { 'data-number': shown, 'data-footnote-name': FOOTNOTE_WORDS.noteName(shown), ...named }));
    }
    previous = key;
  });
  return DecorationSet.create(doc, decorations);
}

export function footnotesPlugin(): Plugin {
  const cut = new Map<number, Fragment>();
  // After going to a note with Enter, a held Enter types nothing more in it.
  let wentWithEnter = false;
  let removed = 0;
  return new Plugin({
    key: footnoteNumbersKey,
    state: {
      init: (_config, state) => numberDecorations(state.doc),
      apply: (tr, old) => (tr.docChanged ? numberDecorations(tr.doc) : old),
    },
    filterTransaction: (tr, state) => isSyncedTransaction(tr) || !!tr.getMeta('appendedTransaction') || !dropsLiveNote(tr, state),
    appendTransaction(transactions, before, state) {
      if (!transactions.some(tr => tr.docChanged) || transactions.some(isSyncedTransaction) || suggesting()) return null;
      const fixed = pairUp(transactions, before, state, cut);
      if (!fixed) return null;
      removed += fixed.removed;
      return fixed.tr;
    },
    view: () => ({
      update(view, previous) {
        if (removed) {
          announce(FOOTNOTE_WORDS.removed(removed));
          removed = 0;
        }
        const { selection } = view.state;
        if (selection instanceof NodeSelection && selection.node.type === nodes.footnote && !(previous.selection instanceof NodeSelection && previous.selection.from === selection.from))
          announce(view.editable ? FOOTNOTE_WORDS.selectedEnter : FOOTNOTE_WORDS.selected);
      },
    }),
    props: {
      decorations: state => footnoteNumbersKey.getState(state),
      handleKeyDown(view, event) {
        if (!event.repeat) wentWithEnter = false;
        const { selection } = view.state;
        const plainEnter = event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !isComposingKey(event);
        if (wentWithEnter && plainEnter) return true;
        if (plainEnter && selection instanceof NodeSelection && selection.node.type === nodes.footnote) {
          if (goToNote(view, selection.from)) wentWithEnter = true;
          return true;
        }
        const dir = event.key === 'Backspace' ? -1 : event.key === 'Delete' ? 1 : 0;
        return dir !== 0 && !event.metaKey && !event.altKey && !event.ctrlKey && acrossNoteEdge(view.state, dir);
      },
      handleTextInput(view, from, to, text) {
        const $from = view.state.doc.resolve(from);
        if (noteKey($from.parent) === null || !text) return false;
        if (!BLOCK_PREFIX.test($from.parent.textBetween(0, $from.parentOffset, undefined, ' ') + text)) return false;
        if (suggesting()) return false;
        view.dispatch(view.state.tr.insertText(text, from, to));
        return true;
      },
      handleClickOn(view, _pos, node, nodePos, _event, direct) {
        if (!direct || node.type !== nodes.footnote || !view.editable || suggesting()) return false;
        // A number whose note is missing: clicking it makes the note.
        if (footnoteShape(view.state.doc).notes.some(note => note.key === markerKey(node))) return false;
        return goToNote(view, nodePos);
      },
      handleDoubleClickOn(view, _pos, node, nodePos, _event, direct) {
        if (!direct || node.type !== nodes.footnote || !view.editable) return false;
        return goToNote(view, nodePos);
      },
      handleDoubleClick(view, pos, event) {
        // On a note's number (drawn before its first line): back to the number in the text.
        const $pos = view.state.doc.resolve(pos);
        if ($pos.depth < 1) return false;
        const dom = view.nodeDOM($pos.before(1));
        if (!(dom instanceof HTMLElement) || !dom.hasAttribute('data-number') || noteKey($pos.node(1)) === null) return false;
        const { left, right, bottom } = view.coordsAtPos($pos.start(1));
        const rtl = getComputedStyle(dom).direction === 'rtl';
        if (event.clientY > bottom || (rtl ? event.clientX <= right : event.clientX >= left)) return false;
        const tr = toNumber(view.state, $pos.start(1));
        if (!tr) return false;
        view.dispatch(tr);
        announce(FOOTNOTE_WORDS.back);
        return true;
      },
    },
  });
}
