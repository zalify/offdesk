/**
 * Folded headings: what follows a folded heading, up to the next heading of its level or above, is hidden. Folds are
 * the viewer's own, kept by the heading's id for the page's life.
 */
import type { Node as PMNode } from 'prosemirror-model';
import { type Command, type EditorState, Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view';
import { announce, isApplePlatform } from '@openartifactsai/editor-kit';
import { schema } from './schema.ts';

export const foldKey = new PluginKey<ReadonlySet<string>>('docFold');

const levelOf = (node: PMNode) => (node.type === schema.nodes.paragraph ? ((node.attrs.heading as number | null) ?? 0) : 0);

export function foldedIds(state: EditorState): ReadonlySet<string> {
  return foldKey.getState(state) ?? new Set();
}

function boundary(node: PMNode, level: number): boolean {
  const heading = levelOf(node);
  return node.type === schema.nodes.pending || node.attrs.footnote != null || (heading > 0 && heading <= level);
}

function sectionAt(doc: PMNode, index: number): boolean {
  if (index + 1 >= doc.childCount) return false;
  const heading = doc.child(index);
  const level = levelOf(heading);
  return !!level && !!heading.attrs.bid && !!heading.textContent.trim() && !boundary(doc.child(index + 1), level);
}

/** The outermost folded section containing this position. */
export function foldHiding(state: EditorState, pos: number): string | null {
  const folded = foldedIds(state);
  if (!folded.size) return null;
  const { doc } = state;
  const at = doc.resolve(pos).index(0);
  let hiddenBy: PMNode | null = null;
  for (let index = 0; index <= at && index < doc.childCount; index++) {
    const node = doc.child(index);
    if (hiddenBy && boundary(node, levelOf(hiddenBy))) hiddenBy = null;
    if (at === index) return hiddenBy?.attrs.bid ?? null;
    if (!hiddenBy && folded.has(node.attrs.bid) && sectionAt(doc, index)) hiddenBy = node;
  }
  return null;
}

/** Where the heading with id `bid` starts, among the blocks a fold can hide. */
export function headingPos(doc: PMNode, bid: string): number | null {
  let found: number | null = null;
  doc.forEach((node, pos) => {
    if (found === null && levelOf(node) && node.attrs.bid === bid) found = pos;
  });
  return found;
}

function foldButton(view: EditorView, bid: string, closed: boolean): HTMLButtonElement {
  const button = view.dom.ownerDocument.createElement('button');
  button.type = 'button';
  button.className = 'doc-fold-button';
  button.contentEditable = 'false';
  button.title = closed ? 'Expand section' : 'Collapse section';
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-expanded', String(!closed));
  if (view.editable) button.setAttribute('aria-keyshortcuts', isApplePlatform() ? 'Meta+Alt+Enter' : 'Control+Alt+Enter');
  const toggle = () => {
    const focused = button.matches(':focus');
    toggleFold(bid)(view.state, view.dispatch);
    const pos = headingPos(view.state.doc, bid);
    if (focused && pos !== null) (view.nodeDOM(pos) as HTMLElement | null)?.querySelector<HTMLButtonElement>('.doc-fold-button')?.focus({ preventScroll: true });
  };
  button.onmousedown = event => event.preventDefault();
  button.onclick = event => {
    event.stopPropagation();
    toggle();
  };
  // Native buttons activate on Space up or Enter down. Suppress held Enter and keep the editor off those keys.
  button.onkeydown = event => {
    if (event.key === 'Enter' && event.repeat) event.preventDefault();
    if (!view.editable || (event.key !== 'Tab' && event.key !== 'Escape')) return;
    event.preventDefault();
    event.stopPropagation();
    const pos = headingPos(view.state.doc, bid);
    if (pos === null) return;
    const { doc, tr } = view.state;
    view.dispatch(tr.setSelection(TextSelection.create(doc, pos + doc.nodeAt(pos)!.nodeSize - 1)).setMeta('addToHistory', false));
    view.focus();
  };
  return button;
}

function decorations(doc: PMNode, folded: ReadonlySet<string>): DecorationSet {
  const decos: Decoration[] = [];
  let hiding = 0;
  doc.forEach((node, pos, index) => {
    if (hiding && boundary(node, hiding)) hiding = 0;
    if (hiding) {
      decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'doc-folded-away' }));
    } else if (sectionAt(doc, index)) {
      const id: string = node.attrs.bid;
      const closed = folded.has(id);
      if (closed) hiding = levelOf(node);
      decos.push(Decoration.node(pos, pos + node.nodeSize, { class: closed ? 'doc-heading doc-heading-folded' : 'doc-heading' }));
      decos.push(Decoration.widget(pos + 1, view => foldButton(view, id, closed), {
        side: -1, key: id + ':' + closed, stopEvent: () => true, ignoreSelection: true,
      }));
    }
  });
  return DecorationSet.create(doc, decos);
}

export function foldPlugin(): Plugin<ReadonlySet<string>> {
  let cachedDoc: PMNode | undefined;
  let cachedIds: ReadonlySet<string> | undefined;
  let cached = DecorationSet.empty;
  return new Plugin<ReadonlySet<string>>({
    key: foldKey,
    state: {
      init: () => new Set(),
      apply: (tr, value) => {
        const toggle = tr.getMeta(foldKey) as string | undefined;
        if (!toggle) return value;
        const next = new Set(value);
        if (next.has(toggle)) next.delete(toggle);
        else next.add(toggle);
        return next;
      },
    },
    props: {
      decorations(state) {
        const ids = foldedIds(state);
        if (state.doc !== cachedDoc || ids !== cachedIds) {
          cachedDoc = state.doc;
          cachedIds = ids;
          cached = decorations(state.doc, ids);
        }
        return cached;
      },
    },
  });
}

/** Folds or unfolds a heading by its id. */
export const toggleFold =
  (bid: string): Command =>
  (state, dispatch) => {
    const { doc, selection } = state;
    const start = headingPos(doc, bid);
    if (start === null) return false;
    const index = doc.resolve(start).index(0);
    if (!sectionAt(doc, index)) return false;
    if (!dispatch) return true;
    const tr = state.tr.setMeta(foldKey, bid).setMeta('addToHistory', false);
    const end = start + doc.child(index).nodeSize;
    if (!foldedIds(state).has(bid) && selection.to >= end) {
      let limit = end;
      for (let i = index + 1; i < doc.childCount && !boundary(doc.child(i), levelOf(doc.child(index))); i++) limit += doc.child(i).nodeSize;
      if (selection.from < limit) tr.setSelection(TextSelection.create(doc, end - 1));
    }
    dispatch(tr);
    return true;
  };

/** Unfolds every folded heading that hides `pos`, the outer ones first (one per heading level at most). */
export function unfoldTo(view: EditorView, pos: number): boolean {
  let opened = false;
  for (let tries = 0; tries < 6; tries++) {
    const heading = foldHiding(view.state, pos);
    if (!heading) break;
    toggleFold(heading)(view.state, view.dispatch);
    opened = true;
  }
  return opened;
}

/** Folds or unfolds the heading the cursor is in. */
export const toggleFoldHere: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.depth !== 1) return false;
  const node = $from.parent;
  if (!levelOf(node) || !node.attrs.bid) return false;
  const changed = toggleFold(node.attrs.bid)(state, dispatch);
  if (changed && dispatch) announce(foldedIds(state).has(node.attrs.bid) ? 'Section expanded' : 'Section collapsed');
  return changed;
};
