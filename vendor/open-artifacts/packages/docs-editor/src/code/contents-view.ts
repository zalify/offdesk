/**
 * A table of contents drawn on the page: a row for each heading it lists, kept in step with the tab's headings;
 * selected whole, never typed in. A row is its link from edge to edge and lights up under the pointer; the top rows
 * name groups when rows sit under them. Enter on it reaches its links; on a link, the arrow keys move between them,
 * and Escape or Tab goes back to the block. Its actions are in the menu of the dots beside it (BlockDots.tsx), which the
 * bar keys (F6) reach. In a version preview, one the version dropped is drawn as a card that says so, without its links.
 */
import { FROM_BLOCK_MENU } from '../suggest/whole-blocks.ts';
import { announce, modKey } from '@openartifactsai/editor-kit';
import type { Node as PMNode } from 'prosemirror-model';
import { NodeSelection, Plugin } from 'prosemirror-state';
import type { Decoration, EditorView, NodeView, ViewMutationRecord } from 'prosemirror-view';
import { CONTENTS_REMOVED } from '../history/compare.ts';
import { blockDropped } from '../history/preview-doc.ts';
import { followDocLink } from '../selbar/navigate.ts';
import {
  CONTENTS_DELETED,
  CONTENTS_EMPTY,
  CONTENTS_NAME,
  type ContentsHint,
  type HintLessons,
  contentsBeside,
  contentsSelected,
  freshLessons,
  hintsToSay,
  isPageContents,
  pageContents,
  selectedContents,
  stillOnContents,
  wholeContents,
} from './contents.ts';

/** The tables of contents each editor shows, to draw again when its headings change. */
const shown = new WeakMap<EditorView, Set<ContentsView>>();

/** What `drawn` holds while the card for a dropped table of contents is up. */
const GONE = 'gone';

/** Which ways on from a selected table of contents each editor's reader has used or been told, for as long as the page is open. */
const lessons = new WeakMap<EditorView, HintLessons>();

function lessonsOf(view: EditorView): HintLessons {
  let held = lessons.get(view);
  if (!held) lessons.set(view, (held = freshLessons()));
  return held;
}

export class ContentsView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private node: PMNode;
  private readonly view: EditorView;
  private readonly getPos: () => number | undefined;
  private readonly list: HTMLElement;
  private drawn: string | null = null;
  /** Tab was pressed on a link: when it comes up, the block is selected again. */
  private tabbing = false;
  /** Dropped by the version a preview shows: a card in its place. */
  private gone: boolean;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined, decorations: readonly Decoration[] = []) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;
    this.gone = blockDropped(decorations);
    this.dom = document.createElement('div');
    this.dom.className = 'code-block contents-block';
    this.list = document.createElement('nav');
    this.list.className = 'contents-list';
    this.list.contentEditable = 'false';
    this.list.setAttribute('aria-label', CONTENTS_NAME);
    const pre = document.createElement('pre');
    this.contentDOM = document.createElement('code');
    pre.append(this.contentDOM);
    this.dom.append(this.list, pre);
    this.list.addEventListener('mousedown', this.press);
    this.list.addEventListener('click', this.follow);
    this.list.addEventListener('keydown', this.keys);
    this.list.addEventListener('keyup', this.keysUp);
    this.list.addEventListener('focusout', this.leftLinks);
    let views = shown.get(view);
    if (!views) shown.set(view, (views = new Set()));
    views.add(this);
    this.marks();
    this.refresh();
  }

  private marks(): void {
    const set = (name: string, value: unknown) => (typeof value === 'string' && value ? this.dom.setAttribute(name, value) : this.dom.removeAttribute(name));
    set('data-bid', this.node.attrs.bid);
    set('data-suggest-id', this.node.attrs.suggestId);
    set('data-suggest-op', this.node.attrs.suggestId ? (this.node.attrs.suggestOp ?? 'ins') : null);
    set('data-language', this.node.attrs.language);
    this.dom.classList.toggle('contents-gone', this.gone);
  }

  /** Draws the links again when the headings they come from changed (or the card, once, for a dropped one). */
  refresh(): void {
    if (this.gone) {
      if (this.drawn === GONE) return;
      this.drawn = GONE;
      const label = document.createElement('span');
      label.className = 'contents-gone-label';
      label.textContent = CONTENTS_REMOVED;
      this.list.replaceChildren(label);
      this.list.removeAttribute('data-grouped');
      return;
    }
    const lines = pageContents(this.view.state.doc);
    const key = JSON.stringify(lines);
    if (key === this.drawn) return;
    this.drawn = key;
    // A link that had the keyboard keeps it, at the same place in the list, when the rows are drawn again.
    const doc = this.list.ownerDocument;
    const focused = doc.hasFocus() ? [...this.list.querySelectorAll('a')].indexOf(doc.activeElement as HTMLAnchorElement) : -1;
    this.list.toggleAttribute('data-grouped', lines.some(line => line.group));
    if (!lines.length) {
      const note = document.createElement('div');
      note.className = 'contents-empty';
      note.textContent = CONTENTS_EMPTY;
      this.list.replaceChildren(note);
    } else {
      this.list.replaceChildren(
        ...lines.map(line => {
          const row = document.createElement('div');
          row.className = 'contents-row';
          row.setAttribute('dir', 'auto');
          if (line.indent > 0) row.dataset.indent = String(line.indent);
          const item = document.createElement(line.href ? 'a' : 'span');
          item.className = 'contents-line';
          if (line.href) item.setAttribute('href', line.href);
          item.textContent = line.text;
          row.append(item);
          return row;
        }),
      );
    }
    if (focused < 0) return;
    const links = this.list.querySelectorAll<HTMLElement>('a');
    const again = links[Math.min(focused, links.length - 1)];
    if (again) again.focus({ preventScroll: true });
    // No link left to hold the keyboard: the block takes it back, once this update is over.
    else if (this.view.editable) queueMicrotask(() => !this.view.isDestroyed && this.selectWhole());
  }

  /**
   * Gives the text its focus back and selects the block whole: focus first, so the page has the keyboard by the time
   * the selection is announced (what is said depends on it).
   */
  private selectWhole(): void {
    this.view.focus();
    const at = this.getPos();
    const { state } = this.view;
    if (at !== undefined) this.view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, at)));
  }

  /** A press anywhere on the block but a link (between the groups, beside the empty note) selects it whole. */
  private readonly press = (event: MouseEvent): void => {
    const onLink = event.target instanceof Element && !!event.target.closest('a');
    if (onLink || event.button) return;
    event.preventDefault();
    this.selectWhole();
  };

  private readonly follow = (event: MouseEvent): void => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    const href = link?.getAttribute('href');
    if (!href || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    followDocLink(href);
  };

  private readonly keys = (event: KeyboardEvent): void => {
    const links = [...this.list.querySelectorAll<HTMLElement>('a')];
    const at = links.indexOf(event.target as HTMLElement);
    if (at < 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      links[Math.min(Math.max(at + (event.key === 'ArrowDown' ? 1 : -1), 0), links.length - 1)]!.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      links[event.key === 'Home' ? 0 : links.length - 1]!.focus();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      this.selectWhole();
    } else if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey) {
      // Tab leaves the links for the block (when the key comes up, so the next field doesn't take it).
      event.preventDefault();
      this.tabbing = true;
    }
  };

  private readonly keysUp = (event: KeyboardEvent): void => {
    if (event.key !== 'Tab' || !this.tabbing) return;
    this.tabbing = false;
    this.selectWhole();
  };

  private readonly leftLinks = (): void => {
    this.tabbing = false;
  };

  selectNode(): void {
    this.dom.classList.add('ProseMirror-selectednode');
  }

  deselectNode(): void {
    this.dom.classList.remove('ProseMirror-selectednode');
  }

  /** The first link, for Enter on the selected block. */
  firstLink(): HTMLElement | null {
    return this.list.querySelector('a');
  }

  update(node: PMNode, decorations: readonly Decoration[]): boolean {
    if (!isPageContents(node)) return false;
    this.node = node;
    const gone = blockDropped(decorations);
    if (gone !== this.gone) [this.gone, this.drawn] = [gone, null];
    this.marks();
    this.refresh();
    return true;
  }

  stopEvent(event: Event): boolean {
    return event.target instanceof Node && this.list.contains(event.target);
  }

  ignoreMutation(mutation: ViewMutationRecord): boolean {
    return !this.contentDOM.contains(mutation.target);
  }

  destroy(): void {
    shown.get(this.view)?.delete(this);
    this.list.removeEventListener('mousedown', this.press);
    this.list.removeEventListener('click', this.follow);
    this.list.removeEventListener('keydown', this.keys);
    this.list.removeEventListener('keyup', this.keysUp);
    this.list.removeEventListener('focusout', this.leftLinks);
  }
}

/**
 * Takes out the table of contents at `at` (by a key or from its bar) and gives the text its keyboard back. In
 * Suggesting mode a whole block can't be taken out yet (the page says so): the block stays, so nothing is said.
 */
export function deleteContents(view: EditorView, at: number): void {
  const before = view.state.doc;
  const node = before.nodeAt(at);
  if (!view.editable || !node || !isPageContents(node)) return;
  const tr = view.state.tr.setSelection(NodeSelection.create(before, at));
  view.dispatch(tr.deleteSelection().setMeta(FROM_BLOCK_MENU, true).scrollIntoView());
  view.focus();
  if (!view.state.doc.eq(before)) announce(CONTENTS_DELETED);
}

/**
 * What is said when a table of contents is selected: Enter reaches its links, and the bar keys its actions. Where it
 * can be changed and the page has the keyboard, each way on is named until the reader has used it, again only after
 * two minutes away from tables of contents (`hintsToSay`).
 */
function selectedWords(view: EditorView, now: number): string {
  const offered: ContentsHint[] = [];
  if (view.editable && view.dom.ownerDocument.hasFocus()) {
    if (pageContents(view.state.doc).some(line => line.href !== null)) offered.push('links');
    offered.push('actions');
  }
  const say = hintsToSay(lessonsOf(view), offered, now);
  return contentsSelected(say.has('links'), say.has('actions') ? `${modKey()}F6` : null);
}

/** The bar keys: F6 (with or without the modifier), or Alt-F10. */
const barKey = (event: KeyboardEvent): boolean => (event.key === 'F6' ? !event.shiftKey && !event.altKey : event.code === 'F10' && event.altKey);

const ARROWS: Record<string, { dir: -1 | 1; edge: 'up' | 'down' | 'left' | 'right' }> = {
  ArrowUp: { dir: -1, edge: 'up' },
  ArrowLeft: { dir: -1, edge: 'left' },
  ArrowDown: { dir: 1, edge: 'down' },
  ArrowRight: { dir: 1, edge: 'right' },
};

/** An arrow key at the edge of a block selects the table of contents beside it. */
function arrowOnto(view: EditorView, arrow: (typeof ARROWS)[string]): boolean {
  const target = contentsBeside(view.state, arrow.dir, view.endOfTextblock(arrow.edge));
  if (target) view.dispatch(view.state.tr.setSelection(target).scrollIntoView());
  return !!target;
}

/** A key on a selected table of contents: Enter reaches its links, Backspace or Delete takes it out. */
function keyOnContents(view: EditorView, key: string, at: number): boolean {
  switch (key) {
    case 'Enter': {
      const drawn = [...(shown.get(view) ?? [])].find(item => item.dom === view.nodeDOM(at));
      const link = drawn?.firstLink();
      link?.focus();
      if (link && link.ownerDocument.activeElement === link) lessonsOf(view).links.learned = true;
      return true;
    }
    case 'Backspace':
    case 'Delete':
      if (!view.editable) return false;
      deleteContents(view, at);
      return true;
    default:
      return false;
  }
}

/**
 * Keeps tables of contents whole: a caret landing in one selects it, arrows onto one from the text beside select it,
 * Enter reaches its links, and deleting it says so. Every edit draws them again. Selecting one says so, with the ways
 * on the reader hasn't used yet; a bar key pressed on one counts as having used the bar.
 */
export function contentsPlugin(): Plugin {
  return new Plugin({
    appendTransaction(_transactions, _old, state) {
      const whole = wholeContents(state);
      return whole ? state.tr.setSelection(whole) : null;
    },
    props: {
      handleKeyDown(view, event) {
        if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return false;
        const arrow = ARROWS[event.key];
        if (arrow) return arrowOnto(view, arrow);
        const selected = selectedContents(view.state);
        return selected ? keyOnContents(view, event.key, selected.pos) : false;
      },
    },
    view(editorView) {
      const learnBar = (event: KeyboardEvent): void => {
        if (barKey(event) && editorView.editable && editorView.hasFocus() && selectedContents(editorView.state)) lessonsOf(editorView).actions.learned = true;
      };
      const win = editorView.dom.ownerDocument.defaultView;
      win?.addEventListener('keydown', learnBar, true);
      let wasOn = !!selectedContents(editorView.state);
      return {
        update(view, previous) {
          if (!previous.doc.eq(view.state.doc)) for (const item of shown.get(view) ?? []) item.refresh();
          const now = Date.now();
          if (wasOn) stillOnContents(lessonsOf(view), now);
          const on = selectedContents(view.state);
          wasOn = !!on;
          if (on && selectedContents(previous)?.node !== on.node) announce(selectedWords(view, now));
        },
        destroy() {
          win?.removeEventListener('keydown', learnBar, true);
        },
      };
    },
  });
}
