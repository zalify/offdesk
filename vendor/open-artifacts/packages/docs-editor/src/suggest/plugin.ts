/**
 * The suggestions in the text: the looked-at one outlined, a suggested line break, paragraph break, join or empty
 * block given a sign. It also
 * follows the caret and the pointer into suggestions, and lets the undo keys take back a decision made right before.
 */
import { type Block, findBlock } from '@openartifactsai/docs-core';
import { keymap } from 'prosemirror-keymap';
import type { Node as PMNode } from 'prosemirror-model';
import { type EditorState, Plugin, PluginKey, type Transaction } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { maybeDocClient } from '../app/doc-client.ts';
import { getDocs, setDocs } from '../app/store.ts';
import { useEditor } from '../editor/format.ts';
import { keepOthersCells } from '../tables/undo-kept.ts';
import { erasedIn, rememberErased } from '../sync/erased.ts';
import { editingMoveWaits } from './table-shape.ts';
import { isSyncedTransaction } from '../editor/binding.ts';
import { isBreakNode, schema } from '../editor/schema.ts';
import { refreshOpenSuggestions } from './model.ts';
import { rangesOf, suggestionAt } from './positions.ts';
import { getSuggest, setSuggest, showNotice } from './store.ts';
import { suggestingNow } from './mode.ts';
import { announce } from '@openartifactsai/editor-kit';

/** What the page tells the plugin to draw. */
export interface SuggestUi {
  /** The suggestions the text outlines: one id, or several apart by spaces. */
  highlight: string | null;
}

interface SuggestPluginState extends SuggestUi {
  /** Bumped by each edit of the person's own (not a change the sync shows): the undo keys then undo text again. */
  editSerial: number;
  /** Bumped when the person moves the selection. */
  selectSerial: number;
  signs: DecorationSet;
  marks: DecorationSet;
}

const SUGGEST_MARKS = new Set([schema.marks.suggestIns, schema.marks.suggestDel, schema.marks.suggestFormat, schema.marks.suggestSetting]);

/** Said when an edit (or a paste) of the person's own took out whole suggestions their undo can bring back. */
export const ERASE_TOOK = { one: 'Your edit also removed a pending suggestion. Undoing that edit brings it back.', several: 'Your edit also removed pending suggestions. Undoing that edit brings them back.' };
export const PASTE_TOOK = { one: 'Your paste replaced a pending suggestion. Undo to bring it back.', several: 'Your paste replaced pending suggestions. Undo to bring them back.' };

/** Said when an undo or redo put back words whose suggestion the doc no longer has. */
export const UNDO_LEFT_SUGGESTED = 'Undo restored the saved text, but not the suggested text.';

const isHistory = (tr: Transaction): boolean => !!tr.getMeta('history$');

/**
 * Undo or redo (not in Suggesting) can bring back words of a suggestion an edit took out, marks and all; outside
 * Suggesting the doc only takes words a suggestion adds when that suggestion is still open (they join it), and turns
 * the whole step down otherwise. In what the step put back, words a suggestion added whose suggestion is gone stay out,
 * and words a suggestion struck or reformatted come back as plain text.
 */
function withoutPutBackSuggestions(steps: readonly Transaction[], state: EditorState, erased: (id: string) => boolean = () => false): Transaction | null {
  const ranges: Array<[number, number]> = [];
  steps.forEach((step, at) => {
    const later = steps.slice(at + 1);
    step.mapping.maps.forEach((map, index) => {
      map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        if (newEnd <= newStart) return;
        let from = step.mapping.slice(index + 1).map(newStart, -1);
        let to = step.mapping.slice(index + 1).map(newEnd, 1);
        for (const next of later) [from, to] = [next.mapping.map(from, -1), next.mapping.map(to, 1)];
        if (to > from) ranges.push([from, to]);
      });
    });
  });
  if (!ranges.length) return null;
  const inside = (pos: number, size: number) => ranges.some(([from, to]) => pos >= from && pos + size <= to);
  const idsOf = (node: PMNode): string[] => [
    ...(typeof node.attrs.suggestId === 'string' && node.attrs.suggestId ? [node.attrs.suggestId] : []),
    ...node.marks.filter(mark => SUGGEST_MARKS.has(mark.type) && typeof mark.attrs.suggestId === 'string').map(mark => mark.attrs.suggestId as string),
  ];
  // Suggestions that still have words or blocks the step did not put back: still open, so what it adds may join them.
  const open = new Set<string>();
  state.doc.descendants((node, pos) => {
    if (!inside(pos, node.nodeSize)) for (const id of idsOf(node)) open.add(id);
    return true;
  });
  const tr = state.tr;
  const added: Array<[number, number]> = [];
  const shaped: number[] = [];
  state.doc.descendants((node, pos) => {
    if (!inside(pos, node.nodeSize)) return true;
    const id = node.attrs.suggestId;
    if (typeof id === 'string' && id && node.attrs.suggestOp === 'wrap' && !open.has(id)) shaped.push(pos);
    if (typeof id === 'string' && id && !((node.attrs.suggestOp === 'ins' || node.attrs.suggestOp === 'wrap') && open.has(id))) tr.setNodeMarkup(pos, undefined, { ...node.attrs, suggestId: null, suggestOp: null });
    for (const mark of node.marks) {
      if (!SUGGEST_MARKS.has(mark.type)) continue;
      // Words of a suggestion the person's own edit took out whole keep its marks: the write brings it back.
      if ((mark.type === schema.marks.suggestIns || mark.type === schema.marks.suggestDel) && erased(mark.attrs.suggestId)) continue;
      if (mark.type === schema.marks.suggestIns) {
        if (!open.has(mark.attrs.suggestId)) added.push([pos, pos + node.nodeSize]);
      } else tr.removeMark(pos, pos + node.nodeSize, mark);
    }
    return true;
  });
  const merged = added.sort((a, b) => b[0] - a[0]).filter((range, at, all) => at === 0 || range[1] <= all[at - 1]![0]);
  for (const [from, to] of merged) tr.delete(from, to);
  // A quote, list or caption a gone suggestion put round its blocks goes again; the blocks stay.
  for (const pos of shaped.reverse()) {
    const at = tr.mapping.map(pos, -1);
    const node = tr.doc.nodeAt(at);
    if (!node || node.attrs.suggestOp || !node.type.spec.content) continue;
    const inner: PMNode[] = [];
    node.forEach(child => {
      if (child.type.name === 'listItem') child.forEach(grand => void inner.push(grand));
      else inner.push(child);
    });
    tr.replaceWith(at, at + node.nodeSize, inner);
  }
  return tr.docChanged ? tr : null;
}

/** The open tab's sync, if any. */
function openSync() {
  const client = maybeDocClient();
  const tab = useEditor.getState().tab;
  return client && tab ? (client.openTabOf(tab)?.sync ?? null) : null;
}

/**
 * Suggestions an edit of the person's own took out whole, each only words added or struck (a block or format part
 * can't be written back): their ids. Each other kind of suggestion, and one still partly there, is left out.
 */
export function takenOut(before: PMNode, after: PMNode): string[] {
  const kinds = (doc: PMNode) => {
    const found = new Map<string, boolean>();
    doc.descendants(node => {
      const own = node.attrs.suggestId;
      if (typeof own === 'string' && own) found.set(own, false);
      for (const mark of node.marks) {
        if (!SUGGEST_MARKS.has(mark.type) || typeof mark.attrs.suggestId !== 'string') continue;
        const words = mark.type === schema.marks.suggestIns || mark.type === schema.marks.suggestDel;
        found.set(mark.attrs.suggestId, (found.get(mark.attrs.suggestId) ?? true) && words);
      }
      return true;
    });
    return found;
  };
  const now = kinds(after);
  return [...kinds(before)].filter(([id, words]) => words && !now.has(id)).map(([id]) => id);
}

/** Whether a block of the open tab holds words or blocks another person or the agent wrote. */
function othersWroteIn(bid: string): boolean {
  const client = maybeDocClient();
  const tab = useEditor.getState().tab;
  const place = client && tab ? findBlock(client.openTabOf(tab)?.sync.shadow ?? { rev: 0, blocks: [] }, bid) : null;
  if (!client || !place) return false;
  const foreign = (block: Block): boolean =>
    (block.inline ?? []).some(item => !client.wroteHere(item.id)) || (block.children ?? []).some(child => !client.wroteHere(child.id) || foreign(child));
  return foreign(place.block);
}

export const suggestKey = new PluginKey<SuggestPluginState>('docSuggest');

const SIGN_LINE = '↵';
const SIGN_BLOCK = '¶';

function sign(text: string, op: string): HTMLElement {
  const span = document.createElement('span');
  span.className = `doc-suggest-sign doc-suggest-sign-${op}`;
  span.setAttribute('aria-hidden', 'true');
  span.textContent = text;
  return span;
}

const markedOp = (node: PMNode): string | null => {
  for (const mark of node.marks) {
    if (mark.type === schema.marks.suggestIns) return 'ins';
    if (mark.type === schema.marks.suggestDel) return 'del';
  }
  return null;
};

/**
 * A sign after each suggested line break; at the start of a paragraph break's words (added) or of a block proposed to
 * join the one before (struck), the break between them; inside each empty block a suggestion adds or strikes.
 */
function signsOf(doc: PMNode): DecorationSet {
  const decorations: Decoration[] = [];
  const atStart = (pos: number, op: 'ins' | 'del') => decorations.push(Decoration.widget(pos + 1, () => sign(SIGN_BLOCK, op), { side: -1, ignoreSelection: true, key: `break-${op}` }));
  doc.descendants((node, pos) => {
    if (node.type === schema.nodes.hardBreak) {
      const op = markedOp(node);
      if (op) decorations.push(Decoration.widget(pos, () => sign(SIGN_LINE, op), { side: -1, ignoreSelection: true, key: `line-${op}` }));
      return false;
    }
    if (isBreakNode(node)) {
      atStart(pos, 'ins');
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'doc-suggest-break' }));
      return false;
    }
    if (node.isTextblock && node.attrs.suggestOp === 'join') {
      atStart(pos, 'del');
      return false;
    }
    if (node.isTextblock && node.content.size === 0 && typeof node.attrs.suggestId === 'string' && node.attrs.suggestId) {
      const op = node.attrs.suggestOp === 'del' ? 'del' : 'ins';
      decorations.push(Decoration.widget(pos + 1, () => sign(SIGN_BLOCK, op), { side: 1, ignoreSelection: true, key: `block-${op}` }));
      return false;
    }
    return true;
  });
  return DecorationSet.create(doc, decorations);
}

function marksOf(doc: PMNode, ui: SuggestUi): DecorationSet {
  const decorations: Decoration[] = [];
  for (const id of ui.highlight?.split(' ') ?? [])
    for (const range of rangesOf(doc, id))
      decorations.push(
        range.block ? Decoration.node(range.from, range.to, { class: 'doc-suggest-focused' }) : Decoration.inline(range.from, range.to, { class: 'doc-suggest-focused' }),
      );
  return DecorationSet.create(doc, decorations);
}

function apply(tr: Transaction, value: SuggestPluginState, _before: EditorState, state: EditorState): SuggestPluginState {
  const synced = isSyncedTransaction(tr);
  const meta = tr.getMeta(suggestKey) as Partial<SuggestUi> | undefined;
  let next = value;
  if (tr.docChanged) next = { ...value, signs: signsOf(state.doc), editSerial: synced ? value.editSerial : value.editSerial + 1 };
  if (tr.selectionSet && !synced) next = { ...next, selectSerial: next.selectSerial + 1 };
  if (meta && 'highlight' in meta && meta.highlight !== next.highlight) next = { ...next, ...meta };
  if (next !== value && (tr.docChanged || meta)) next = { ...next, marks: marksOf(state.doc, next) };
  return next;
}

/** The person's edits counted so far in the editor's state: a decision remembers it, the undo keys compare. */
export const editSerialOf = (state: EditorState): number => suggestKey.getState(state)?.editSerial ?? 0;

/** Tells the editor what to draw; only dispatches when something changed. */
export function showUi(view: EditorView, ui: Partial<SuggestUi>): void {
  const current = suggestKey.getState(view.state);
  if (!current) return;
  if ('highlight' in ui && ui.highlight !== current.highlight) view.dispatch(view.state.tr.setMeta(suggestKey, ui).setMeta('addToHistory', false));
}

function suggestionUnder(view: EditorView, target: EventTarget | null): string | null {
  if (!(target instanceof Element)) return null;
  const element = target.closest('[data-suggest-id]');
  if (!element || !view.dom.contains(element)) return null;
  return element.getAttribute('data-suggest-id');
}

/** How long the pointer may be off a suggestion's words (on its way to the card) before they count as left. */
const LEAVE_MS = 250;
let leaving = 0;

function pointAt(id: string | null): void {
  window.clearTimeout(leaving);
  if (id) {
    if (getSuggest().hoveredText !== id) setSuggest({ hoveredText: id });
    return;
  }
  if (getSuggest().hoveredText === null) return;
  leaving = window.setTimeout(() => setSuggest({ hoveredText: null }), LEAVE_MS);
}

export interface SuggestPluginOptions {
  /** The undo keys right after a decision: takes it back and answers true, or answers false to undo text. */
  undoDecision(state: EditorState): boolean;
  /** The redo keys right after the undo keys took a decision back: makes it again and answers true. */
  redoDecision(state: EditorState): boolean;
}

export function suggestPlugins(options: SuggestPluginOptions): Plugin[] {
  const ui = new Plugin<SuggestPluginState>({
    key: suggestKey,
    state: {
      init: (_config, state) => ({ highlight: null, editSerial: 0, selectSerial: 0, signs: signsOf(state.doc), marks: DecorationSet.empty }),
      apply,
    },
    filterTransaction(tr) {
      if (!tr.docChanged || suggestingNow() || isSyncedTransaction(tr) || isHistory(tr)) return true;
      const why = editingMoveWaits(tr.before, tr.doc);
      if (!why) return true;
      queueMicrotask(() => {
        showNotice(why);
        announce(why);
      });
      return false;
    },
    appendTransaction(transactions, before, state) {
      if (suggestingNow()) return null;
      const own = transactions.filter(tr => tr.docChanged && !isSyncedTransaction(tr));
      const sync = openSync();
      if (own.length && sync) {
        // An edit or paste of the person's own (or a redo of one) took suggestions out whole: kept here for the undo;
        // the edit says so.
        const gone = takenOut(before.doc, state.doc).filter(id => sync.shadow.suggestions?.[id]);
        for (const id of gone) rememberErased(sync.tab, id, sync.shadow.suggestions![id]!);
        if (gone.length && !own.some(isHistory)) {
          const words = own.some(tr => tr.getMeta('uiEvent') === 'paste') ? PASTE_TOOK : ERASE_TOOK;
          const line = gone.length > 1 ? words.several : words.one;
          queueMicrotask(() => {
            showNotice(line);
            announce(line);
          });
        }
      }
      if (!own.some(isHistory)) return null;
      const kept = keepOthersCells(transactions, before.doc, state, othersWroteIn);
      if (kept) {
        queueMicrotask(() => {
          showNotice(kept.said);
          announce(kept.said);
        });
        return kept.tr;
      }
      const erased = sync ? erasedIn(sync.tab) : () => undefined;
      const tr = withoutPutBackSuggestions(transactions, state, id => !!erased(id));
      if (!tr) return null;
      queueMicrotask(() => {
        showNotice(UNDO_LEFT_SUGGESTED);
        announce(UNDO_LEFT_SUGGESTED);
      });
      return tr;
    },
    props: {
      decorations(state) {
        const value = suggestKey.getState(state);
        if (!value) return null;
        return value.marks === DecorationSet.empty ? value.signs : value.signs.add(state.doc, value.marks.find());
      },
      handleDOMEvents: {
        mouseover(view, event) {
          pointAt(suggestionUnder(view, event.target));
          return false;
        },
        mouseleave() {
          pointAt(null);
          return false;
        },
      },
    },
    view() {
      // An undo wrote back a suggestion's words to bring it back (`bringsBack`), and the server had no record of it any
      // more: its struck words came back plain, the words it added didn't.
      const stopHearing = maybeDocClient()?.onAnswer((_tab, answer) => {
        const results = Array.isArray(answer.results) ? (answer.results as Array<{ notRevived?: unknown }>) : [];
        if (!results.some(result => typeof result.notRevived === 'string')) return;
        showNotice(UNDO_LEFT_SUGGESTED);
        announce(UNDO_LEFT_SUGGESTED);
      });
      return {
        destroy() {
          stopHearing?.();
        },
        update(view, before) {
          const now = suggestKey.getState(view.state);
          const prior = suggestKey.getState(before);
          if (view.state.doc !== before.doc) refreshOpenSuggestions();
          if (now && prior && now.selectSerial !== prior.selectSerial) {
            const id = suggestionAt(view.state);
            if (id !== getDocs().focusedSuggestion && (id || view.hasFocus())) setDocs({ focusedSuggestion: id });
          }
        },
      };
    },
  });
  const redoDecision = (state: EditorState) => options.redoDecision(state);
  return [keymap({ 'Mod-z': state => options.undoDecision(state), 'Mod-Shift-z': redoDecision, 'Mod-y': redoDecision }), ui];
}
