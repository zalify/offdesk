/**
 * A right-click on a chip (a date, a person, a dropdown) in editable text opens its own menu: Copy, Duplicate and
 * Delete chip. Each item finds the chip again when it runs, so one removed while the menu was open is not acted on.
 */
import { announce } from '@openartifactsai/editor-kit';
import type { Mark, Node as PMNode } from 'prosemirror-model';
import { type EditorState, NodeSelection, Plugin, Selection, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { create } from 'zustand';
import { isSuggestionMark } from '../editor/schema.ts';
import { suggestingNow } from '../suggest/mode.ts';
import { showNotice } from '../suggest/store.ts';
import { pagePoint } from '../tables/store.ts';

export const CHIP_WORDS = {
  copy: 'Copy',
  duplicate: 'Duplicate',
  remove: 'Delete chip',
  gone: 'That chip was removed or changed while the menu was open, so nothing was done; right-click it again if it is still there.',
  copyFailed: 'The browser would not copy from that menu; the chip is selected \u2014 press \u2318C (Ctrl+C elsewhere) to copy it.',
  onlySuggested: 'That chip is part of a pending suggestion, so it wasn\u2019t duplicated. Try again once it\u2019s accepted.',
};

const CHIP_TYPES = new Set(['date', 'mention', 'dropdown']);
const CHIP_SELECTOR = '.doc-date, .doc-mention, .doc-dropdown, [data-dropdown]';

export interface ChipMenuAt {
  /** The chip's element; the menu finds the chip from it each time an item runs. */
  element: HTMLElement;
  left: number;
  top: number;
}

export const useChipMenu = create<{ open: ChipMenuAt | null }>(() => ({ open: null }));

function say(text: string): void {
  showNotice(text);
  announce(text);
}

/** The chip `element` draws, where it is now; null once it is gone from the page. */
export function chipOf(view: EditorView, element: Element): { pos: number; node: PMNode } | null {
  if (!element.isConnected || !view.dom.contains(element)) return null;
  let pos: number;
  try {
    pos = view.posAtDOM(element, 0);
  } catch {
    return null;
  }
  for (const at of [pos, pos - 1]) {
    const node = at >= 0 ? view.state.doc.nodeAt(at) : null;
    if (node && CHIP_TYPES.has(node.type.name) && view.nodeDOM(at) === element) return { pos: at, node };
  }
  return null;
}

/** Whether the chip at `pos` stands in the document as it is, not only in a pending suggestion. */
export function chipStands(state: EditorState, pos: number): boolean {
  const $at = state.doc.resolve(pos);
  const blocks = Array.from({ length: $at.depth }, (_, index) => $at.node(index + 1));
  const pending = (marks: readonly Mark[]) => marks.some(isSuggestionMark);
  return !!$at.nodeAfter && !pending($at.nodeAfter.marks) && blocks.every(block => block.attrs.suggestId == null);
}

/** A copy of the chip at `pos` right after it (after any chips that follow it), with the cursor after the copy. */
export function duplicateChip(state: EditorState, pos: number): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || !CHIP_TYPES.has(node.type.name)) return null;
  let at = pos + node.nodeSize;
  for (let next = state.doc.nodeAt(at); next && next.isInline && !next.isText; next = state.doc.nodeAt(at)) at += next.nodeSize;
  const copy = node.type.create({ ...node.attrs }, null, node.marks.filter(mark => !isSuggestionMark(mark)));
  const tr = state.tr.insert(at, copy);
  return tr.setSelection(Selection.near(tr.doc.resolve(at + copy.nodeSize)));
}

/** The chip at `pos` taken out, with the cursor where it was. */
export function deleteChip(state: EditorState, pos: number): Transaction | null {
  const node = state.doc.nodeAt(pos);
  if (!node || !CHIP_TYPES.has(node.type.name)) return null;
  const tr = state.tr.delete(pos, pos + node.nodeSize);
  return tr.setSelection(Selection.near(tr.doc.resolve(pos)));
}

function found(view: EditorView, open: ChipMenuAt): { pos: number; node: PMNode } | null {
  const chip = chipOf(view, open.element);
  if (!chip) say(CHIP_WORDS.gone);
  return chip;
}

export function copyChip(view: EditorView, open: ChipMenuAt): void {
  const chip = found(view, open);
  if (!chip) return;
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, chip.pos)));
  view.focus();
  let copied = false;
  try {
    copied = view.dom.ownerDocument.execCommand('copy');
  } catch {
    copied = false;
  }
  if (!copied) say(CHIP_WORDS.copyFailed);
}

export function duplicateChipAt(view: EditorView, open: ChipMenuAt): void {
  const chip = found(view, open);
  if (!chip) return;
  if (!suggestingNow() && !chipStands(view.state, chip.pos)) {
    say(CHIP_WORDS.onlySuggested);
    const after = chip.pos + chip.node.nodeSize;
    view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(after))));
    return;
  }
  const tr = duplicateChip(view.state, chip.pos);
  if (!tr) return;
  view.dispatch(tr);
  view.focus();
}

export function deleteChipAt(view: EditorView, open: ChipMenuAt): void {
  const chip = found(view, open);
  if (!chip) return;
  const tr = deleteChip(view.state, chip.pos);
  if (!tr) return;
  view.dispatch(tr);
  view.focus();
}

/** Opens a chip's menu on a right-click on it, unless it is part of a larger selection. */
export function chipMenuPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        contextmenu(view, event) {
          if (!view.editable || !(event.target instanceof Element)) return false;
          const element = event.target.closest<HTMLElement>(CHIP_SELECTOR);
          const chip = element ? chipOf(view, element) : null;
          if (!element || !chip) return false;
          const { selection } = view.state;
          const end = chip.pos + chip.node.nodeSize;
          const within = !selection.empty && !(selection.from === chip.pos && selection.to === end) && selection.ranges.some(range => range.$from.pos <= chip.pos && end <= range.$to.pos);
          if (within) return false;
          const at = pagePoint(view.dom, event.clientX, event.clientY);
          if (!at) return false;
          event.preventDefault();
          useChipMenu.setState({ open: { element, ...at } });
          return true;
        },
      },
    },
  });
}
