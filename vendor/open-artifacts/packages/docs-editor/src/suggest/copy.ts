/**
 * Copying, cutting, pasting and dragging words that hold pending suggestions, in Editing.
 *
 * The clipboard gets the document as it stands until the suggestions are decided: words a suggestion adds are left
 * out, words it crosses out go as plain words, and blocks lose the suggestion they were part of. A cut and a drag
 * leave suggested words where they are and take the rest. What a copy held is remembered, so pasting it back over the
 * same suggestion, or after a suggestion in it has been decided, is refused.
 */
import { Fragment, type Mark, type Node as PMNode, Slice } from 'prosemirror-model';
import { type EditorState, Plugin, TextSelection, type Transaction } from 'prosemirror-state';
import { dropPoint } from 'prosemirror-transform';
import type { EditorView } from 'prosemirror-view';
import { announce } from '@openartifactsai/editor-kit';
import { isSuggestionMark } from '../editor/schema.ts';
import { suggestingNow } from './mode.ts';
import { showNotice } from './store.ts';

export const CLIPBOARD_WORDS = {
  leftOut: 'Some suggested text in what you copied was left out.',
  onlySuggested: 'Nothing was copied: what you selected can\u2019t be copied until the suggestion is accepted.',
  notMade: 'Couldn\u2019t copy. Try again.',
  cutLeft: 'Some suggested text in what you cut stayed where it was.',
  pasteOver: 'Nothing was pasted: the place you pasted into holds a pending suggestion. Paste it somewhere else.',
  pasteOfRejected: 'Nothing was pasted: a suggestion in what you copied has changed since you copied it. Copy the text again.',
  dragLeft: 'Some suggested text in what you dragged stayed where it was; the rest moved.',
  dragCopyLeft: 'The suggested additions in what you dragged were not copied; the rest was.',
  dragCopyOnly: 'Nothing was copied: all the text you dragged is still only suggested, and can be copied once it is accepted.',
  dragMoveNotMade: 'That move was not made, so nothing changed; select it again and try once more.',
  dragCopyNotMade: 'That copy was not made, so nothing changed; select it again and try once more.',
  dragGone: 'Nothing changed: what you were dragging was removed while you were dragging it.',
  crossesPending: 'That change would move something into or out of a pending suggestion, so nothing changed; accept or reject that suggestion, then try again.',
};

/** Shown at the foot of the page and read out. */
function say(text: string): void {
  showNotice(text);
  announce(text);
}

export interface StandingCopy {
  slice: Slice;
  /** Something a suggestion adds was left out. */
  leftOut: boolean;
  /** Anything other than space is left to copy. */
  held: boolean;
}

const adds = (marks: readonly Mark[]) => marks.some(mark => mark.type.name === 'suggestIns');
const suggested = (marks: readonly Mark[]) => marks.some(isSuggestionMark);

/** Which inline content a copy or a move takes: a copy takes all but added words, a move only unsuggested ones. */
type Takes = (marks: readonly Mark[]) => boolean;
const COPY_TAKES: Takes = marks => !adds(marks);
const MOVE_TAKES: Takes = marks => !suggested(marks);

function standing(node: PMNode, takes: Takes, found: { leftOut: boolean; held: boolean }): PMNode | null {
  if (node.isInline) {
    if (!takes(node.marks)) {
      found.leftOut = true;
      return null;
    }
    if (!node.isText || /\S/.test(node.text ?? '')) found.held = true;
    return node.mark(node.marks.filter(mark => !isSuggestionMark(mark)));
  }
  const children: PMNode[] = [];
  node.forEach(child => {
    const kept = standing(child, takes, found);
    if (kept) children.push(kept);
  });
  const content = Fragment.from(children);
  const added = node.attrs.suggestOp === 'ins';
  if (added && node.childCount > 0 && content.size === 0) return null;
  if (!node.type.validContent(content) || (node.isLeaf && added)) {
    found.leftOut = true;
    return null;
  }
  if (node.isLeaf) found.held = true;
  const attrs = 'suggestId' in node.attrs ? { ...node.attrs, suggestId: null, suggestOp: null } : node.attrs;
  return node.type.create(attrs, content, node.marks.filter(mark => !isSuggestionMark(mark)));
}

function standingWith(slice: Slice, takes: Takes): StandingCopy {
  const found = { leftOut: false, held: false };
  const children: PMNode[] = [];
  slice.content.forEach(node => {
    const kept = standing(node, takes, found);
    if (kept) children.push(kept);
  });
  const content = Fragment.from(children);
  const open = Slice.maxOpen(content);
  const trimmed = new Slice(content, Math.min(slice.openStart, open.openStart), Math.min(slice.openEnd, open.openEnd));
  return { slice: trimmed, leftOut: found.leftOut, held: found.held };
}

/** `slice` as it stands before its pending suggestions are decided. */
export function standingCopy(slice: Slice): StandingCopy {
  return standingWith(slice, COPY_TAKES);
}

/** The ranges of `from`\u2013`to` whose inline content `takes` lets go, last first so they can be deleted in order. */
function takenRanges(doc: PMNode, from: number, to: number, takes: Takes): [number, number][] {
  const ranges: [number, number][] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isInline) return true;
    if (!takes(node.marks)) return false;
    const start = Math.max(pos, from);
    const end = Math.min(pos + node.nodeSize, to);
    const last = ranges[ranges.length - 1];
    if (last && last[1] === start) last[1] = end;
    else if (end > start) ranges.push([start, end]);
    return false;
  });
  return ranges.reverse();
}

/** The suggestions anything in `from`\u2013`to` belongs to; with `kept`, only those whose words stay (crossed out, restyled). */
function suggestionsIn(doc: PMNode, from: number, to: number, kept = false): Set<string> {
  const ids = new Set<string>();
  doc.nodesBetween(from, to, node => {
    for (const mark of node.marks) {
      if (isSuggestionMark(mark) && (!kept || mark.type.name !== 'suggestIns')) ids.add(String(mark.attrs.suggestId));
    }
    if (!kept && typeof node.attrs.suggestId === 'string') ids.add(node.attrs.suggestId);
    return true;
  });
  return ids;
}

function openSuggestions(doc: PMNode): Set<string> {
  return suggestionsIn(doc, 0, doc.content.size);
}

/** What one copy put on the clipboard, and the suggestions it held. */
interface Copied {
  plain: string;
  /** Every suggestion the copied words were part of. */
  ids: Set<string>;
  /** The suggestions whose words were copied as plain words. */
  kept: Set<string>;
}

const COPIES_KEPT = 20;
const sameText = (text: string) => text.replace(/\s+/g, ' ').trim();

export type PasteRefusal = 'pasteOver' | 'pasteOfRejected';

/** Why pasting `plain` over `from`\u2013`to` is refused, going by what the copy that made it held; or null. */
export function pasteRefusal(doc: PMNode, copies: readonly Copied[], plain: string, from: number, to: number): PasteRefusal | null {
  const text = sameText(plain);
  if (!text) return null;
  const copy = copies.findLast(item => sameText(item.plain) === text);
  if (!copy) return null;
  const open = openSuggestions(doc);
  if ([...copy.kept].some(id => !open.has(id))) return 'pasteOfRejected';
  if (from < to && [...suggestionsIn(doc, from, to)].some(id => copy.ids.has(id))) return 'pasteOver';
  return null;
}

export type DropOutcome = { tr: Transaction; said: keyof typeof CLIPBOARD_WORDS } | { said: keyof typeof CLIPBOARD_WORDS } | null;

/**
 * Dropping words dragged from the text (`dragged`, what the drag picked up) at `at`, when they hold suggested words: a
 * move takes the unsuggested words from the selection and leaves the rest, a copy takes all but the added words. Null
 * when nothing dragged is suggested (the editor's own drop does).
 */
export function dropSuggested(state: EditorState, dragged: Slice, at: number, move: boolean): DropOutcome {
  const takes = move ? MOVE_TAKES : COPY_TAKES;
  if (!standingWith(dragged, takes).leftOut) return null;
  const { selection } = state;
  if (selection.empty || !(selection instanceof TextSelection)) return { said: 'dragGone' };
  const { from, to } = selection;
  const copy = standingWith(selection.content(), takes);
  if (!copy.leftOut) return { said: 'dragGone' };
  if (!copy.held) return { said: move ? 'crossesPending' : 'dragCopyOnly' };
  if (move && at > from && at < to) return { said: 'dragMoveNotMade' };
  try {
    const point = dropPoint(state.doc, at, copy.slice) ?? at;
    const tr = state.tr;
    tr.replaceRange(point, point, copy.slice);
    const placed = tr.mapping.map(point);
    if (move) for (const [start, end] of takenRanges(state.doc, from, to, takes)) tr.delete(tr.mapping.map(start), tr.mapping.map(end));
    const end = tr.mapping.map(point, 1);
    tr.setSelection(TextSelection.between(tr.doc.resolve(Math.min(placed, end)), tr.doc.resolve(end)));
    tr.doc.check();
    return { tr: tr.setMeta('uiEvent', 'drop'), said: move ? 'dragLeft' : 'dragCopyLeft' };
  } catch {
    return { said: move ? 'dragMoveNotMade' : 'dragCopyNotMade' };
  }
}

/**
 * Cutting the selection, which holds suggested words: the clipboard gets it as a copy would, and only the words outside
 * any suggestion go from the page. Null when nothing in it is suggested (the editor's own cut does).
 */
export function cutSuggested(state: EditorState): { tr: Transaction | null; copy: StandingCopy } | null {
  const { from, to } = state.selection;
  const content = state.selection.content();
  if (!standingWith(content, MOVE_TAKES).leftOut) return null;
  const copy = standingCopy(content);
  const ranges = takenRanges(state.doc, from, to, MOVE_TAKES);
  if (!copy.held || !ranges.length) return { tr: null, copy };
  const tr = state.tr;
  for (const [start, end] of ranges) tr.delete(start, end);
  return { tr: tr.scrollIntoView().setMeta('uiEvent', 'cut'), copy };
}

/** Puts `slice` on the clipboard the way the editor would; false when it could not be made. */
function putOnClipboard(view: EditorView, data: DataTransfer, slice: Slice): boolean {
  try {
    const { dom, text } = view.serializeForClipboard(slice);
    data.clearData();
    data.setData('text/html', dom.innerHTML);
    data.setData('text/plain', text);
    return true;
  } catch {
    data.clearData();
    return false;
  }
}

/** The copy, cut, paste and drop rules above: a copy in any mode, the rest in Editing. */
export function clipboardSuggestionsPlugin(): Plugin {
  const copies: Copied[] = [];
  const remember = (state: EditorState, plain: string) => {
    const { from, to } = state.selection;
    copies.push({ plain, ids: suggestionsIn(state.doc, from, to), kept: suggestionsIn(state.doc, from, to, true) });
    if (copies.length > COPIES_KEPT) copies.shift();
  };
  /** A copy with no suggestion in it: an earlier copy of the same words no longer speaks for what is pasted. */
  const forget = (view: EditorView, slice: Slice) => {
    if (!copies.length) return;
    let text: string;
    try {
      text = sameText(view.serializeForClipboard(slice).text);
    } catch {
      return;
    }
    for (let index = copies.length - 1; index >= 0; index--) if (sameText(copies[index]!.plain) === text) copies.splice(index, 1);
  };

  return new Plugin({
    props: {
      handleDOMEvents: {
        copy: (view, event) => copyOrCut(view, event, false),
        cut: (view, event) => copyOrCut(view, event, true),
      },
      handlePaste(view, event) {
        if (suggestingNow() || !view.editable) return false;
        const plain = event.clipboardData?.getData('text/plain') ?? '';
        const { from, to } = view.state.selection;
        const refused = pasteRefusal(view.state.doc, copies, plain, from, to);
        if (!refused) return false;
        say(CLIPBOARD_WORDS[refused]);
        return true;
      },
      handleDrop(view, event, _slice, moved) {
        // Only a drag of words from the text: a block dragged by its handle moves whole, as it did.
        const dragging = view.dragging as { slice: Slice; node?: unknown } | null;
        if (suggestingNow() || !dragging || dragging.node || !view.editable) return false;
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (!at) return false;
        const outcome = dropSuggested(view.state, dragging.slice, at.pos, moved);
        if (!outcome) return false;
        event.preventDefault();
        let said = outcome.said;
        if ('tr' in outcome) {
          const before = view.state.doc;
          view.focus();
          view.dispatch(outcome.tr);
          // The page put the change back (it could not be saved): nothing moved, so the sentence says so.
          if (view.state.doc.eq(before)) said = moved ? 'dragMoveNotMade' : 'dragCopyNotMade';
        }
        say(CLIPBOARD_WORDS[said]);
        return true;
      },
    },
  });

  function copyOrCut(view: EditorView, event: ClipboardEvent, cut: boolean): boolean {
    const data = event.clipboardData;
    const { selection } = view.state;
    if (!data || selection.empty) return false;
    if (suggestionsIn(view.state.doc, selection.from, selection.to).size === 0) {
      forget(view, selection.content());
      return false;
    }
    if (cut) {
      if (!view.editable || suggestingNow()) return false;
      const made = cutSuggested(view.state);
      if (!made) return false;
      event.preventDefault();
      if (!made.copy.held) {
        say(CLIPBOARD_WORDS.onlySuggested);
        return true;
      }
      if (!putOnClipboard(view, data, made.copy.slice)) {
        say(CLIPBOARD_WORDS.notMade);
        return true;
      }
      remember(view.state, data.getData('text/plain'));
      if (made.tr) view.dispatch(made.tr);
      say(CLIPBOARD_WORDS.cutLeft);
      return true;
    }
    const copy = standingCopy(selection.content());
    event.preventDefault();
    if (copy.leftOut && !copy.held) {
      say(CLIPBOARD_WORDS.onlySuggested);
      return true;
    }
    if (!putOnClipboard(view, data, copy.slice)) {
      say(CLIPBOARD_WORDS.notMade);
      return true;
    }
    remember(view.state, data.getData('text/plain'));
    if (copy.leftOut) say(CLIPBOARD_WORDS.leftOut);
    return true;
  }
}
