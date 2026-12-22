/**
 * Suggesting mode in the text: the person's own edits are written as suggestions of theirs instead of changes. Typing,
 * Backspace and Delete, Enter, formatting, paste and cut are each worked out as ops (typing.ts) and written to the tab's
 * sync, which shows them in the editor at once; the editor's own change never goes through. A quote, list or caption
 * put round blocks or taken off them, a picture's crop, size or alignment, a block's settings and whole blocks taken out
 * are suggested too (planShape, planSettings, block-settings.ts, whole-blocks.ts). Whatever else would change the text
 * (a table's shape) is refused with a line saying so. Others' writes, the binding's patches and the editor's own fix-ups pass untouched.
 *
 * An input method composes in the text as usual; once it is done, what it wrote is taken back and written as a
 * suggestion. Undo takes back the person's last suggestion still open (it is withdrawn); Redo brings it back.
 */
import { planBlockSettings } from './block-settings.ts';
import { planTableShape } from './table-shape.ts';
import { FROM_BLOCK_MENU, planBlockDelete } from './whole-blocks.ts';
import { type DocState, Refusal, proposalIds, walk } from '@openartifactsai/docs-core';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { announce, isApplePlatform as isApple } from '@openartifactsai/editor-kit';
import { Plugin, Selection, TextSelection, type EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type OpenTab, docClient } from '../app/doc-client.ts';
import { getDocs } from '../app/store.ts';
import { isSyncedTransaction, pmDocOf, posOfIdPlace } from '../editor/binding.ts';
import { FOOTNOTE_WORDS, freshFootnoteKey, notePlace, setFootnoteSuggester } from '../editor/footnotes.ts';
import { useEditor } from '../editor/format.ts';
import { schema } from '../editor/schema.ts';
import { decide, redoDecisionByKeys, undoDecisionByKeys, undoLastDecision } from './decide.ts';
import { MODE_WORDS, mineIn, newSuggestionId, suggestingNow, useSuggestMode } from './mode.ts';
import { markDecidedHere } from './focused-card.ts';
import { getSuggest, setSuggest, showNotice } from './store.ts';
import { closeTalks } from './talks.ts';
import {
  type Caret,
  type Plan,
  type PlanContext,
  REFUSALS,
  flattenSlice,
  intentOf,
  marksAt,
  planDeleteChar,
  planEnter,
  planFootnote,
  planFormat,
  planInsert,
  planRemove,
  planSettings,
  planShape,
  splitHalf,
  textContent,
} from './typing.ts';

/** The meta of transactions this file makes itself (a caret placed, a composition taken back): they pass. */
const MINE = 'docSuggesting';

const said = (why: string) => showNotice(why.charAt(0).toUpperCase() + why.slice(1));

const PEER_CODES = new Set(['others_pending', 'in_suggestion', 'not_yours']);

/** The words for a write the model refused. */
export const refusalWords = (code: string): string => (PEER_CODES.has(code) ? REFUSALS.peer : REFUSALS.notYet);

/** Whether the person may add to a suggestion: one this page started, or one recorded as theirs (not their agent's). */

/** A plan's context over the tab as the editor shows it. */
export function contextOf(state: EditorState, open: OpenTab): PlanContext {
  const shadow = open.binding.shadow;
  const me = getDocs().me?.id ?? null;
  const writer = docClient().writer;
  return {
    state,
    shadow,
    mine: id => mineIn(shadow, me, id),
    // The write takes these ids for what it adds (the model moves the session on past them).
    take: count => Array.from({ length: count }, (_, index) => `${writer.sess}.${writer.next + index}`),
    fresh: newSuggestionId,
  };
}

// ---- the suggestions the person wrote here, for Undo -------------------------------------------------------------

/** What Undo takes back, last first: a suggestion of the person's (withdrawn), or someone else's they rejected (back). */
type Undoable = string | { rejected: string };
const recent = new Map<string, Undoable[]>();
/** The suggestion Undo withdrew last, which Redo brings back. */
let withdrawn: { tab: string; id: string } | null = null;
let undoing = false;

export const FORMAT_REJECTED_OTHERS = 'Your formatting change rejected other people\u2019s suggestions in the selection. Undo brings them back one at a time.';

function noteRecent(tab: string, id: string, rejected: readonly string[] = []): void {
  const list = (recent.get(tab) ?? []).filter(each => each !== id);
  for (const other of rejected) list.push({ rejected: other });
  list.push(id);
  recent.set(tab, list.slice(-50));
  withdrawn = null;
}

/** Said when Undo in Suggesting finds the person's suggestion already decided or removed. */
export const CLOSED = 'That suggestion was already decided or removed, so there was nothing here to undo.';
export const CLOSED_PASSED = 'That suggestion was already decided or removed, so undo passed over it.';

export const UNDO_SHARED = 'Undo can\u2019t take back that suggestion now: someone else has added to it. Accept or reject it on its card.';

/** Whether suggestion `id` adds anything this page did not write: someone else added to it. */
function addedFromElsewhere(doc: DocState, id: string, sess: string): boolean {
  const elsewhere = (item: { id: string; suggest?: { id: string; op: string } }) => item.suggest?.id === id && item.suggest.op === 'ins' && !item.id.startsWith(`${sess}.`);
  return [...walk(doc.blocks)].some(({ block }) => elsewhere(block) || (block.inline ?? []).some(elsewhere));
}

function undoSuggestion(open: OpenTab): void {
  if (undoing) return;
  const list = recent.get(open.id) ?? [];
  const live = new Set(proposalIds(open.sync.shadow.blocks));
  let passed = false;
  while (list.length) {
    const top = list[list.length - 1]!;
    if (typeof top === 'string' ? live.has(top) : !live.has(top.rejected)) break;
    passed ||= typeof top === 'string';
    list.pop();
  }
  const id = list.pop();
  if (passed) {
    const line = id ? CLOSED_PASSED : CLOSED;
    said(line);
    announce(line);
  }
  if (!id) return;
  if (typeof id !== 'string') {
    // Someone else's suggestion this person's formatting rejected: the decision is taken back, one at a time.
    undoing = true;
    setSuggest({ last: { tab: open.id, ids: [id.rejected], verdict: 'reject', editSerial: -1 } });
    void undoLastDecision().finally(() => {
      undoing = false;
    });
    return;
  }
  if (addedFromElsewhere(open.sync.shadow, id, open.sync.sess)) {
    said(UNDO_SHARED);
    announce(UNDO_SHARED);
    return;
  }
  undoing = true;
  void decide(open.id, [id], 'withdraw').finally(() => {
    undoing = false;
    const last = getSuggest().last;
    if (last?.verdict === 'withdraw' && last.ids.length === 1 && last.ids[0] === id) {
      // Undo again goes further back; Redo takes this back.
      setSuggest({ last: { ...last, editSerial: -1 } });
      withdrawn = { tab: open.id, id };
    }
  });
}

function redoSuggestion(open: OpenTab): void {
  const last = getSuggest().last;
  if (!withdrawn || withdrawn.tab !== open.id || last?.verdict !== 'withdraw' || last.ids[0] !== withdrawn.id) return;
  const id = withdrawn.id;
  withdrawn = null;
  void undoLastDecision().then(() => {
    const list = recent.get(open.id) ?? [];
    list.push(id);
    recent.set(open.id, list);
  });
}

// ---- writing a plan ----------------------------------------------------------------------------------------------

function openOf(view: EditorView): OpenTab | null {
  const { tab, view: shown } = useEditor.getState();
  if (!tab || shown !== view) return null;
  return docClient().openTabOf(tab);
}

function placeCaret(view: EditorView, open: OpenTab, caret: Caret): void {
  // A format change moves no text: the selection is where the person left it.
  if ('stay' in caret) return;
  const doc = view.state.doc;
  let selection: Selection | null = null;
  if ('bid' in caret) {
    const pos = posOfIdPlace(doc, open.binding.shadow, caret);
    if (pos !== null) selection = TextSelection.create(doc, pos);
  } else selection = Selection.near(doc.resolve(Math.max(0, Math.min(caret.near, doc.content.size))), caret.bias);
  if (!selection) return;
  view.dispatch(view.state.tr.setSelection(selection).setMeta(MINE, true).setMeta('addToHistory', false).scrollIntoView());
}

/** Writes a plan: its ops to the tab's sync (the editor is shown them), then the caret. False when nothing was written. */
export function runPlan(view: EditorView, open: OpenTab, plan: Plan | null): boolean {
  if (!plan) return false;
  if (plan.kind === 'refuse') {
    const finalText = useSuggestMode.getState().finalText && !useSuggestMode.getState().viewing;
    if (finalText && plan.why === REFUSALS.peer) said(MODE_WORDS.finalTextPeerNotice);
    else if (finalText && plan.why === REFUSALS.typedInDeletion) said(MODE_WORDS.finalTextDeletedNotice);
    else said(plan.why);
    return false;
  }
  if (plan.kind === 'move') {
    placeCaret(view, open, plan.caret);
    return false;
  }
  try {
    open.sync.write(plan.ops);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    said(refusalWords(error.code));
    return false;
  }
  noteRecent(open.id, plan.id, plan.rejected);
  if (plan.rejected?.length) {
    // Rejected in the same write as the new suggestion: their cards and talks close as for a Reject.
    markDecidedHere(plan.rejected);
    void closeTalks(plan.rejected, 'reject');
    if (plan.rejected.length >= 2) said(FORMAT_REJECTED_OTHERS);
  }
  // An edit since the last decision: the undo keys no longer take that decision back.
  const last = getSuggest().last;
  if (last && last.editSerial !== -1) setSuggest({ last: { ...last, editSerial: -1 } });
  placeCaret(view, open, plan.caret);
  return true;
}

// ---- the keys ----------------------------------------------------------------------------------------------------

/** The text of a block before (`dir` -1) or after the caret, a chip as one character. */
function besideCaret(state: EditorState, dir: -1 | 1): string {
  const { $head } = state.selection;
  return dir < 0 ? state.doc.textBetween($head.start(), $head.pos, undefined, '￼') : state.doc.textBetween($head.pos, $head.end(), undefined, '￼');
}

function deletePlan(state: EditorState, ctx: PlanContext, event: KeyboardEvent, dir: -1 | 1): Plan | null {
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return { kind: 'refuse', why: REFUSALS.notYet };
  if (!selection.empty) return planRemove(ctx, selection.from, selection.to, dir);
  const apple = isApple();
  const line = apple ? event.metaKey : false;
  const word = apple ? event.altKey : event.ctrlKey;
  if (line || word) {
    const text = besideCaret(state, dir);
    const span = line ? text : dir < 0 ? (text.match(/\S*\s*$/u)?.[0] ?? '') : (text.match(/^\s*\S*/u)?.[0] ?? '');
    if (span.length) {
      const pos = selection.head;
      return dir < 0 ? planRemove(ctx, pos - span.length, pos, -1) : planRemove(ctx, pos, pos + span.length, 1);
    }
  }
  return planDeleteChar(ctx, selection.head, dir);
}

export function suggestionHistory(state: EditorState, redo: boolean, checkOnly = false): boolean {
  if ((redo ? redoDecisionByKeys : undoDecisionByKeys)(state, checkOnly)) return true;
  const { view, tab } = useEditor.getState();
  if (!suggestingNow() || !view || !tab || undoing || getSuggest().busy) return false;
  const open = openOf(view);
  if (!open) return false;
  if (redo ? withdrawn?.tab !== tab || withdrawn.id !== getSuggest().last?.ids[0] : !recent.get(tab)?.length) return false;
  if (!checkOnly) (redo ? redoSuggestion : undoSuggestion)(open);
  return true;
}

function handleKey(view: EditorView, event: KeyboardEvent): boolean {
  if (!suggestingNow() || view.composing || isComposingKey(event)) return false;
  const open = openOf(view);
  if (!open) return false;
  const state = view.state;
  const mod = isApple() ? event.metaKey : event.ctrlKey;
  const key = event.key;
  if (mod && !event.altKey && (key === 'z' || key === 'Z' || key === 'y')) {
    const redo = key === 'y' || event.shiftKey;
    suggestionHistory(state, redo);
    return true;
  }
  if (key === 'Backspace' || key === 'Delete') {
    runPlan(view, open, deletePlan(state, contextOf(state, open), event, key === 'Backspace' ? -1 : 1));
    return true;
  }
  if (key === 'Enter' && !mod && !event.altKey) {
    const { selection } = state;
    if (!(selection instanceof TextSelection) || !selection.empty) {
      said(REFUSALS.notYet);
      return true;
    }
    const ctx = contextOf(state, open);
    if (event.shiftKey) {
      const code = selection.$head.parent.type === schema.nodes.codeBlock;
      runPlan(view, open, planInsert(ctx, selection.head, selection.head, code ? textContent('\n') : [{ type: 'hardBreak' }]));
    } else runPlan(view, open, planEnter(ctx, selection.head));
    return true;
  }
  return false;
}

// ---- an input method's words -------------------------------------------------------------------------------------

/** An input method is composing, or has just finished and its words are not written yet. */
let composing = false;

/** What the input method wrote, taken back: the editor's change undone, and the words it wrote, as a plan's input. */
function takeBack(state: EditorState, open: OpenTab): { tr: Transaction; from: number; to: number; content: Record<string, unknown>[] } | 'same' | null {
  const before = pmDocOf(open.binding.shadow);
  const doc = state.doc;
  const start = before.content.findDiffStart(doc.content);
  if (start === null) return 'same';
  let { a: endA, b: endB } = before.content.findDiffEnd(doc.content)!;
  const overlap = start - Math.min(endA, endB);
  if (overlap > 0) {
    endA += overlap;
    endB += overlap;
  }
  const tr = state.tr.replace(start, endB, before.slice(start, endA)).setMeta(MINE, true).setMeta('addToHistory', false);
  if (!tr.doc.eq(before)) tr.replaceWith(0, tr.doc.content.size, before.content);
  const $a = before.resolve(start);
  const $b = doc.resolve(start);
  const one = $a.parent.isTextblock && $a.sameParent(before.resolve(endA)) && $b.parent.isTextblock && $b.sameParent(doc.resolve(endB));
  if (!one) return { tr, from: -1, to: -1, content: [] };
  const flat = flattenSlice(doc.slice(start, endB), $b.parent.type === schema.nodes.codeBlock);
  return { tr, from: start, to: endA, content: flat.content };
}

/** The words an input method wrote, written as a suggestion (after the editor's own change was taken back). */
function writeComposed(view: EditorView, open: OpenTab, from: number, to: number, content: Record<string, unknown>[]): void {
  if (from < 0) {
    said(REFUSALS.notYet);
    return;
  }
  const state = view.state;
  const ctx = contextOf(state, open);
  const marks = marksAt(state, from, to);
  const withMarks = content.map(node => (node.type === 'text' && marks.length && !node.marks ? { ...node, marks } : node));
  runPlan(view, open, planInsert(ctx, from, to, withMarks));
}

function settleComposition(view: EditorView): void {
  if (!composing || view.composing) return;
  composing = false;
  const open = openOf(view);
  if (!open) return;
  const back = takeBack(view.state, open);
  if (!back || back === 'same') return;
  view.dispatch(back.tr);
  writeComposed(view, open, back.from, back.to, back.content);
}

// ---- the plugin --------------------------------------------------------------------------------------------------

let current: EditorView | null = null;

/** Lets a transaction that changes the text through, in Suggesting mode, or turns it into a suggestion (or a refusal). */
function letThrough(tr: Transaction, state: EditorState): boolean {
  if (!tr.docChanged || !suggestingNow()) return true;
  if (isSyncedTransaction(tr) || tr.getMeta(MINE) || tr.getMeta('appendedTransaction') || tr.getMeta('composition') !== undefined) return true;
  const view = current;
  if (!view || view.state !== state || view.composing || composing) return true;
  const open = openOf(view);
  if (!open) return true;
  const intent = intentOf(tr);
  const shaped = intent.kind === 'refuse' ? (planSettings(contextOf(state, open), tr) ?? planBlockSettings(contextOf(state, open), tr) ?? planTableShape(contextOf(state, open), tr) ?? planShape(contextOf(state, open), tr)) : null;
  let plan: Plan | null;
  if (shaped) plan = shaped;
  else if (intent.kind === 'refuse') plan = { kind: 'refuse', why: intent.why };
  else {
    const ctx = contextOf(state, open);
    if (intent.kind === 'format') plan = planFormat(ctx, intent.ranges, intent.add, intent.remove);
    else if (intent.kind === 'remove') plan = planBlockDelete(ctx, intent.from, intent.to, tr.getMeta(FROM_BLOCK_MENU) === true) ?? planRemove(ctx, intent.from, intent.to, -1);
    else plan = planInsert(ctx, intent.from, intent.to, intent.content.length ? intent.content : []);
  }
  // A line an open suggestion splits in two takes no other change of shape (an indent, among others) yet.
  if (plan?.kind === 'refuse' && plan.why === REFUSALS.notYet) {
    const bid = state.selection.$from.parent.attrs.bid;
    if (typeof bid === 'string' && splitHalf(open.sync.shadow, bid)) plan = { kind: 'refuse', why: REFUSALS.splitHome };
  }
  // Written once this dispatch is over, over the text it was worked out for.
  queueMicrotask(() => {
    if (view.state.doc !== state.doc || openOf(view) !== open) {
      if (plan?.kind !== 'refuse') said(REFUSALS.changed);
      return;
    }
    runPlan(view, open, plan);
  });
  return false;
}

setFootnoteSuggester(view => {
  const open = openOf(view);
  if (!open) return false;
  const state = view.state;
  const pos = state.selection.to;
  if (runPlan(view, open, planFootnote(contextOf(state, open), pos, freshFootnoteKey(state.doc), notePlace(state.doc, pos)))) announce(FOOTNOTE_WORDS.inserted);
  return true;
});

export function suggestingPlugin(): Plugin {
  return new Plugin({
    view(view) {
      current = view;
      return {
        destroy() {
          if (current === view) current = null;
        },
      };
    },
    filterTransaction: letThrough,
    appendTransaction(transactions, _old, state) {
      // The input method's last words came in after it finished: taken back before the binding writes them.
      const view = current;
      if (!composing || !view || view.composing || !suggestingNow()) return null;
      if (!transactions.some(tr => tr.docChanged && !isSyncedTransaction(tr) && !tr.getMeta(MINE))) return null;
      const open = openOf(view);
      if (!open) return null;
      composing = false;
      const back = takeBack(state, open);
      if (!back || back === 'same') return null;
      queueMicrotask(() => writeComposed(view, open, back.from, back.to, back.content));
      return back.tr;
    },
    props: {
      handleTextInput(view, from, to, text) {
        if (!suggestingNow() || view.composing) return false;
        const open = openOf(view);
        if (!open) return false;
        const state = view.state;
        const code = state.doc.resolve(from).parent.type === schema.nodes.codeBlock;
        runPlan(view, open, planInsert(contextOf(state, open), from, to, textContent(code ? text : text.replace(/\r?\n/g, ' '), code ? [] : marksAt(state, from, to))));
        return true;
      },
      handleKeyDown: handleKey,
      handlePaste(view, _event, slice) {
        if (!suggestingNow()) return false;
        const open = openOf(view);
        if (!open) return false;
        const state = view.state;
        const { from, to } = state.selection;
        const flat = flattenSlice(slice, state.selection.$from.parent.type === schema.nodes.codeBlock);
        if (!flat.content.length) {
          said(flat.leftOut ? REFUSALS.uploads : REFUSALS.notYet);
          return true;
        }
        if (runPlan(view, open, planInsert(contextOf(state, open), from, to, flat.content))) {
          if (flat.leftOut) said(REFUSALS.uploadsLeftOut);
          else if (flat.joined) said(REFUSALS.flattened);
        }
        return true;
      },
      handleDrop() {
        if (!suggestingNow()) return false;
        said(REFUSALS.notYet);
        return true;
      },
      handleDOMEvents: {
        compositionstart(view) {
          if (!suggestingNow()) return false;
          const open = openOf(view);
          if (!open) return false;
          // Words the input method writes over are struck first; it then writes at the caret.
          const { selection } = view.state;
          if (!selection.empty) runPlan(view, open, planRemove(contextOf(view.state, open), selection.from, selection.to, 1));
          composing = true;
          return false;
        },
        compositionend(view) {
          if (!composing) return false;
          // After the editor read the last of the input method's words in.
          setTimeout(() => settleComposition(view), 0);
          return false;
        },
      },
    },
  });
}
