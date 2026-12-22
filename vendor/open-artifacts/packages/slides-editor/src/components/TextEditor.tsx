/**
 * In-place text editing. While a text element (or a table cell) is being
 * typed into, the stage draws it through this editor instead of the normal
 * renderer: the same tag, classes and style, made contentEditable, with its
 * content owned by the browser rather than React. Typing is read back into
 * runs and saved as one coalesced undo step per editing session.
 */

import { uiText } from '../i18n/locale.ts';
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode, type RefObject } from 'react';
import {
  DEFAULT_TEXT,
  labelContent,
  shapeText,
  normalizeRuns,
  pathKey,
  runsEqual,
  setCellRuns,
  stepTableCell,
  updateNodeAt,
  type ListNode,
  type NodePath,
  type SlideNode,
  tableCellStyles,
  type StyleMap,
  type TableNode,
  type TextBoxNode,
  type TextNode,
} from '@openartifactsai/slides-core';
import { toReactStyle, withItemMargin } from '../render/css.ts';
import { inputSettled, registerInput } from '../services/typing.ts';
import { useTextFit } from '../render/fit.ts';
import { RunsView, useRenderOptions } from '../render/SlideView.tsx';
import { blocksToHtml, indentItems, itemLevel, setListLevels, startsNestedItem, itemsToHtml, refreshListItems, readBlocks, readItems, readRuns, runsToHtml } from '../lib/richtext.ts';
import { isComposingKey, shortcutLetter, toast } from '@openartifactsai/ui';
import { linkAround, linkMissed } from '../lib/editor-link.ts';
import { changeWords, sizeWords, wordAppearance } from '../lib/edit-words.ts';
import { paintedMarks } from '../lib/copied-style.ts';
import { isLinkKey, undoRedoKey } from '../lib/shortcut-keys.ts';
import { escapeFirstWords } from '../lib/history-words.ts';
import { cleanPaste, pasteNote } from '../lib/paste-clean.ts';
import { takePlainAsked } from '../services/clipboard.ts';
import { useDeck } from '../state/deck.ts';
import { isStrikeKey, listKey, textAlignKey, textSizeKey } from '../lib/text-keys.ts';
import { indentCaretLine } from '../lib/line-indent.ts';
import { alignSelectionText, stepSelectionTextSize, toggleSelectionList } from '../services/text-commands.ts';
import { shownFontSize } from './properties/resolve.ts';
import { announce, isApplePlatform } from '@openartifactsai/editor-kit';
import { useUi } from '../state/ui.ts';
import { useView } from '../state/view.ts';
import { changeSlide, leaveReentry, noteEditorMounted, reentryHistory, reentryKey, settleFreshTextBox } from '../services/commands.ts';
import { isContextMenuKey } from '../lib/context-click.ts';

/* -------------------------------------------------------------------------- */
/* The active editor                                                           */
/* -------------------------------------------------------------------------- */

/** The element being typed into, for the format bar. */
let active: HTMLElement | null = null;
/** The selection inside it, kept while a format popover has the focus. */
let savedRange: Range | null = null;
/** Where the next editor puts the caret (client coordinates of the double click). */
let pendingCaret: { x: number; y: number } | null = null;

/** Sets where the next editing session puts the caret. */
export function setPendingCaret(point: { x: number; y: number } | null): void {
  pendingCaret = point;
}

/** The element being typed into, if any. */
export function activeEditor(): HTMLElement | null {
  return active && active.isConnected ? active : null;
}

/** Focuses the editor again with the selection it had when it lost the focus. */
export function focusEditor(): void {
  const el = activeEditor();
  if (!el) return;
  el.focus({ preventScroll: true });
  if (savedRange) {
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(savedRange);
  }
}

/** Focuses the editor again with the caret after its last character. */
export function focusEditorAtEnd(): void {
  const el = activeEditor();
  const selection = window.getSelection();
  if (!el || !selection) return;
  el.focus({ preventScroll: true });
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** How many characters of the editor's text come before the caret (the selection kept while a popup had the focus), or null. */
export function editorCaretOffset(): number | null {
  const el = activeEditor();
  const selection = window.getSelection();
  const range = savedRange ?? (selection?.rangeCount ? selection.getRangeAt(0) : null);
  if (!el || !range || !el.contains(range.endContainer)) return null;
  const before = document.createRange();
  before.selectNodeContents(el);
  before.setEnd(range.endContainer, range.endOffset);
  return before.toString().length;
}

/** Focuses the editor with the caret after `offset` characters of its text, in the same line or item they end in. */
export function focusEditorAt(offset: number): void {
  const el = activeEditor();
  const selection = window.getSelection();
  if (!el || !selection) return;
  el.focus({ preventScroll: true });
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = offset;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (left <= length) {
      range.setStart(node, left);
      range.collapse(true);
      break;
    }
    left -= length;
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

/** The table cell whose menu the keyboard just asked for, and when. */
let menuFromKeyboard: { slideId: string; path: NodePath; cell: readonly [number, number]; at: number } | null = null;

/**
 * True when the menu opening on this cell was asked for from the keyboard
 * (the menu key or Shift+F10 while typing in it). Read once per menu.
 */
export function cellMenuFromKeyboard(slideId: string, path: NodePath, cell: readonly [number, number]): boolean {
  const asked = menuFromKeyboard;
  menuFromKeyboard = null;
  if (!asked || performance.now() - asked.at > 1000) return false;
  return asked.slideId === slideId && pathKey(asked.path) === pathKey(path) && asked.cell[0] === cell[0] && asked.cell[1] === cell[1];
}

/** True when the selection inside the editor is collapsed (nothing selected). */
export function editorSelectionCollapsed(): boolean {
  const range = savedRange ?? (window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : null);
  return !range || range.collapsed;
}

/** Runs a formatting command on the editor's selection. */
export function formatEditor(command: 'bold' | 'italic' | 'underline' | 'strikeThrough' | 'superscript' | 'subscript' | 'foreColor' | 'hiliteColor' | 'createLink' | 'unlink' | 'removeFormat', value?: string): void {
  const el = activeEditor();
  if (!el) return;
  focusEditor();
  document.execCommand('styleWithCSS', false, command === 'foreColor' || command === 'hiliteColor' ? 'true' : 'false');
  document.execCommand(command, false, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

export function sizeSelectedWords(size: number): boolean {
  const el = activeEditor();
  return Boolean(el && sizeWords(el, editorRange(el), { size }));
}

/** The link both ends of the editor's selection (or its caret) sit in, if any. */
function selectionLink(el: HTMLElement, range: Range | null): HTMLAnchorElement | null {
  if (!range) return null;
  const link = linkAround<Node>(range.startContainer, range.endContainer, el);
  return link instanceof HTMLAnchorElement ? link : null;
}

/** True when the editor's selection or caret is inside a link. */
export function editorSelectionInLink(): boolean {
  const el = activeEditor();
  const range = savedRange ?? (window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : null);
  return Boolean(el && selectionLink(el, range));
}

/** The selection inside the editor: the live one while it has the focus, else the one kept when it lost it. */
function editorRange(el: HTMLElement): Range | null {
  const selection = window.getSelection();
  if (document.activeElement === el && selection?.rangeCount) {
    const range = selection.getRangeAt(0);
    if (el.contains(range.commonAncestorContainer)) return range;
  }
  return savedRange;
}

/** The address of the link the editor's selection sits in, if any. */
export function editorSelectionHref(): string | null {
  const el = activeEditor();
  return el ? (selectionLink(el, editorRange(el))?.getAttribute('href') ?? null) : null;
}

/** A copy of the editor's selection (live or kept), to measure it after the focus has left the text. */
export function editorSelectionRange(): Range | null {
  const el = activeEditor();
  return el ? (editorRange(el)?.cloneRange() ?? null) : null;
}

/** Links the editor's selection to `href` (see {@link relinkSelection}). */
export function linkEditorSelection(href: string): void {
  const el = activeEditor();
  if (!el) return;
  focusEditor();
  relinkSelection(el, href);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * Links the current selection in `el` to `href`, through the browser so that
 * undo while typing takes it back. A selection inside a link changes that
 * whole link's address rather than nesting a new link in it; when the address
 * read back is not `href`, the links are removed and made again.
 */
export function relinkSelection(el: HTMLElement, href: string): void {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const around = selectionLink(el, selection.getRangeAt(0));
  if (around) {
    const whole = document.createRange();
    whole.selectNodeContents(around);
    selection.removeAllRanges();
    selection.addRange(whole);
  }
  document.execCommand('styleWithCSS', false, 'false');
  document.execCommand('createLink', false, href);
  const readBack = () => (selection.rangeCount ? (selectionLink(el, selection.getRangeAt(0))?.getAttribute('href') ?? null) : null);
  if (linkMissed(readBack(), href)) {
    document.execCommand('unlink');
    document.execCommand('createLink', false, href);
  }
}

/** True when the editor's selection has a mark. */
export function editorHasMark(command: 'bold' | 'italic' | 'underline'): boolean {
  if (!activeEditor()) return false;
  try {
    return document.queryCommandState(command);
  } catch {
    return false;
  }
}

/** Marks the card of the link the caret is in (`TextLinkCard`). */
export const LINK_CARD = 'data-open-artifacts-link-card';

/** Moves the focus to the link card, when one is showing. */
function focusLinkCard(): boolean {
  const first = document.querySelector<HTMLElement>(`[${LINK_CARD}] button`);
  first?.focus();
  return Boolean(first);
}

/** True when a focus change stays within the editing session (format bar, its popovers, the link card). */
function staysInSession(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(`[data-open-artifacts-format-bar],[${LINK_CARD}]`));
}

/* -------------------------------------------------------------------------- */
/* Committing                                                                  */
/* -------------------------------------------------------------------------- */

/** Reads the edited element back into a node. Returns null when nothing changed. */
function readNode(node: SlideNode, el: HTMLElement, cell?: readonly [number, number]): SlideNode | null {
  switch (node.kind) {
    case 'shape': {
      if (node.shape === 'line') return null;
      const changed = readNode(shapeText(node), el);
      if (!changed || (changed.kind !== 'text' && changed.kind !== 'list')) return null;
      return labelContent(node, changed);
    }
    case 'text': {
      const runs = readRuns(el);
      return runsEqual(runs, node.runs) ? null : { ...node, runs };
    }
    case 'list': {
      const items = readItems(el);
      const same = items.length === node.items.length && items.every((item, i) => runsEqual(item.runs, node.items[i]!.runs) && (item.level ?? 0) === (node.items[i]!.level ?? 0));
      return same ? null : { ...node, items };
    }
    case 'textbox': {
      const blocks = readBlocks(el, node.blocks);
      const before = JSON.stringify(node.blocks);
      return JSON.stringify(blocks) === before ? null : { ...node, blocks };
    }
    case 'table': {
      if (!cell) return null;
      // The cell's own editor is the cell.
      const mark = `[data-open-artifacts-cell="${cell[0]}:${cell[1]}"]`;
      const target = el.matches(mark) ? el : el.querySelector<HTMLElement>(mark);
      const current = node.rows[cell[0]]?.cells[cell[1]];
      if (!target || !current) return null;
      const runs = readRuns(target);
      return runsEqual(runs, current.runs) ? null : setCellRuns(node, cell[0], cell[1], normalizeRuns(runs));
    }
    default:
      return null;
  }
}

/** Saves the editor's content into the slide (one coalesced step per session). */
function commit(slideId: string, path: NodePath, el: HTMLElement, cell: readonly [number, number] | undefined, session: string): void {
  changeSlide(
    slideId,
    uiText('Edit text'),
    (slide) => {
      let changed = false;
      const next = updateNodeAt(slide, path, (node) => {
        const updated = readNode(node, el, cell);
        if (!updated) return node;
        changed = true;
        return updated;
      });
      return changed ? next : null;
    },
    { coalesce: session },
  );
}

/* -------------------------------------------------------------------------- */
/* The editor                                                                  */
/* -------------------------------------------------------------------------- */

/** Props of {@link TextEditor}. */
export interface TextEditorProps {
  insideShape?: boolean;
  node: TextNode | ListNode | TextBoxNode | TableNode;
  path: NodePath;
  slideId: string;
  cell?: readonly [number, number];
}

/** Places the caret: at the pending point, else selects placeholder text, else at the end. */
function placeCaret(el: HTMLElement, placeholder: boolean): void {
  const selection = window.getSelection();
  if (!selection) return;
  let range: Range | null = null;
  if (pendingCaret) {
    const doc = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
    const pos = doc.caretPositionFromPoint?.(pendingCaret.x, pendingCaret.y);
    if (pos && el.contains(pos.offsetNode)) {
      range = document.createRange();
      range.setStart(pos.offsetNode, pos.offset);
    } else {
      const legacy = (document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }).caretRangeFromPoint?.(pendingCaret.x, pendingCaret.y);
      if (legacy && el.contains(legacy.startContainer)) range = legacy;
    }
    pendingCaret = null;
  }
  if (!range) {
    range = document.createRange();
    range.selectNodeContents(el);
    if (!placeholder) range.collapse(false);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

/** Wires one contentEditable element: content, focus, input, keys and blur. */
function useEditable(
  ref: RefObject<HTMLElement | null>,
  props: TextEditorProps,
  html: () => string,
  options: { lineBreakOnEnter: boolean; placeholder: boolean },
): void {
  const { slideId, path, cell } = props;
  const session = useRef(`text:${slideId}:${pathKey(path)}:${cell?.join(':') ?? ''}:${Date.now()}`);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // A placeholder break in a fresh editing host can abort the first
    // composition when the browser removes it, repeating the first syllable.
    const initial = html();
    el.innerHTML = initial === '<br>' ? '' : initial;
    active = el;
    savedRange = null;
    el.focus({ preventScroll: true });
    placeCaret(el, options.placeholder);
    const restored = useView.getState().textEdit?.caret;
    if (restored !== undefined) focusEditorAt(restored);
    noteEditorMounted(slideId, path, cell);
    let pending = false;
    type IndentChange = { list: HTMLElement; before: number[]; after: number[]; text: string };
    const indents: IndentChange[] = [];
    const redos: IndentChange[] = [];
    const listNode = (list: HTMLElement) => {
      if (props.node.kind === 'list') return props.node;
      if (props.node.kind !== 'textbox') return undefined;
      const block = props.node.blocks[Array.from(el.children).indexOf(list)];
      return block?.kind === 'list' ? block : undefined;
    };
    let composing = false;
    const startComposition = (): void => {
      composing = true;
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
    };
    const flush = (): void => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (!pending || composing) return;
      pending = false;
      commit(slideId, path, el, cell, session.current);
    };
    // Whether this cell has typing of its own to undo (the browser keeps it).
    let typed = false;
    const onInput = (): void => {
      typed = true;
      pending = true;
      if (composing) return;
      if (props.node.kind === 'list') refreshListItems(el, props.node);
      else if (props.node.kind === 'textbox') {
        for (const list of el.querySelectorAll<HTMLElement>(':scope > ul,:scope > ol')) {
          const block = listNode(list);
          if (block) refreshListItems(list, block);
        }
      }
      leaveReentry();
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, 400);
    };
    const finishComposition = (): void => {
      composing = false;
      if (pending) onInput();
      inputSettled();
    };
    const onKey = (event: KeyboardEvent): void => {
      if (!isComposingKey(event) && event.altKey && (event.metaKey || event.ctrlKey) && !event.shiftKey) {
        const range = editorRange(el);
        const letter = shortcutLetter(event);
        if (range && !range.collapsed && (letter === 'c' || letter === 'v')) {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat) return;
          const view = useView.getState();
          if (letter === 'c') {
            view.setStyleClipboard(wordAppearance(props.node, range));
            toast.add({ title: uiText('Style copied') });
          } else if (view.styleClipboard?.family === 'text') {
            const copied = view.styleClipboard;
            changeWords(el, range, (marks) => paintedMarks(copied, marks));
          }
          return;
        }
      }
      if (!isComposingKey(event) && (props.node.kind === 'list' || props.node.kind === 'textbox')) {
        const action = undoRedoKey(event);
        const from = action === 'redo' ? redos : indents;
        const change = action && from.at(-1);
        if (change && el.contains(change.list) && change.text === change.list.textContent) {
          const current = Array.from(change.list.children, itemLevel);
          const expected = action === 'redo' ? change.before : change.after;
          if (current.length === expected.length && current.every((n, i) => n === expected[i])) {
            event.preventDefault();
            event.stopPropagation();
            from.pop();
            (action === 'redo' ? indents : redos).push(change);
            setListLevels(change.list, action === 'redo' ? change.after : change.before);
            onInput();
            return;
          }
        }
      }
      // Back in a cell after a command from its menu, before typing: the held key's repeats and history are the deck's.
      const back = reentryKey(slideId, path, cell, event);
      if (back) {
        event.preventDefault();
        event.stopPropagation();
        if (back !== 'drop') reentryHistory(back);
        return;
      }
      // In a table cell with nothing typed yet, undo and redo would reach past the cell: say how to get there.
      const history = cell && props.node.kind === 'table' && !typed && !isComposingKey(event) ? undoRedoKey(event) : null;
      if (history) {
        event.preventDefault();
        event.stopPropagation();
        const deck = useDeck.getState();
        announce(escapeFirstWords(history, (history === 'undo' ? deck.undo : deck.redo).length > 0));
        return;
      }
      // The menu key in a table cell opens the cell's menu there; typing comes back to the cell after it.
      if (cell && props.node.kind === 'table' && isContextMenuKey(event) && !isComposingKey(event)) {
        event.preventDefault();
        event.stopPropagation();
        if (event.repeat) return;
        flush();
        menuFromKeyboard = { slideId, path, cell, at: performance.now() };
        const box = el.getBoundingClientRect();
        el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: box.left + Math.min(box.width / 2, 24), clientY: box.bottom - 4 }));
        return;
      }
      if (!isComposingKey(event) && props.node.kind !== 'table') {
        const apple = isApplePlatform();
        const align = textAlignKey(event, apple);
        const list = props.node.kind === 'text' || props.node.kind === 'list' ? listKey(event, apple) : null;
        const size = textSizeKey(event, apple);
        if (align || list || size || isStrikeKey(event, apple)) {
          event.preventDefault();
          event.stopPropagation();
          if (event.repeat) return;
          if (size && sizeWords(el, editorRange(el), { step: size })) return;
          if (!align && !list && !size) {
            formatEditor('strikeThrough');
            return;
          }
          flush();
          const caret = editorCaretOffset();
          if (align) alignSelectionText(align);
          else if (list) toggleSelectionList(list);
          else if (size) stepSelectionTextSize(size, shownFontSize);
          setTimeout(() => {
            if (active !== el) return;
            if (caret === null) focusEditor();
            else focusEditorAt(caret);
          }, 0);
          return;
        }
      }
      // Tab goes to the card of the link the caret is in; elsewhere outside lists and tables, Tab and Shift+Tab indent the caret's line.
      if (event.key === 'Tab' && !isComposingKey(event) && !event.altKey && !event.ctrlKey && !event.metaKey && props.node.kind !== 'list' && props.node.kind !== 'table') {
        const list = window.getSelection()?.anchorNode?.parentElement?.closest('ul,ol');
        const onLink = !event.shiftKey && !(list && el.contains(list)) && focusLinkCard();
        if (onLink) {
          event.preventDefault();
          return;
        }
        if (!(list && el.contains(list))) {
          event.preventDefault();
          const before = el.textContent;
          indentCaretLine(el, event.shiftKey);
          announce(el.textContent === before ? uiText('This line has no indent. Escape ends the edit.') : event.shiftKey ? uiText('Indent removed') : uiText('Line indented'));
          onInput();
          return;
        }
      }
      if (event.key === 'Escape') {
        // Escape while composing dismisses the input method's candidates, nothing more.
        if (isComposingKey(event)) return;
        event.preventDefault();
        event.stopPropagation();
        flush();
        useView.getState().endTextEdit();
        return;
      }
      // ⌘K with text selected opens the format bar's link field; a caret in a link is handled by TextLinkCard.
      if (isLinkKey(event, isApplePlatform())) {
        event.preventDefault();
        const range = editorRange(el);
        if (!isComposingKey(event) && !event.repeat && range && !range.collapsed) useUi.getState().requestLink();
        return;
      }
      if (cell && props.node.kind === 'table' && (event.key === 'Tab' || event.key === 'Enter')) {
        if (isComposingKey(event) || event.altKey) return;
        event.preventDefault();
        event.stopPropagation();
        flush();
        const next = event.metaKey || event.ctrlKey ? null : stepTableCell(props.node, cell, event.key, event.shiftKey);
        if (next) useView.getState().startTextEdit({ slideId, path, cell: next });
        else useView.getState().endTextEdit();
        return;
      }
      if (event.key === 'Enter' && (options.lineBreakOnEnter || event.shiftKey) && !isComposingKey(event)) {
        event.preventDefault();
        document.execCommand('insertLineBreak');
        return;
      }
      if ((event.key === 'Tab' || event.key === 'Backspace') && !event.altKey && !event.metaKey && !event.ctrlKey &&
          !isComposingKey(event) && (props.node.kind === 'list' || props.node.kind === 'textbox')) {
        const list = props.node.kind === 'list' ? el : window.getSelection()?.anchorNode?.parentElement?.closest<HTMLElement>('ul,ol');
        if (!list || !el.contains(list) || (event.key === 'Backspace' && !startsNestedItem(list))) return;
        event.preventDefault();
        event.stopPropagation();
        const before = Array.from(list.children, itemLevel);
        const node = listNode(list);
        const styled = Boolean(node?.levels || node?.markerColors || node?.levelTags);
        const by = event.key === 'Backspace' || event.shiftKey ? -1 : 1;
        if (indentItems(list, by, styled)) {
          indents.push({ list, before, after: Array.from(list.children, itemLevel), text: list.textContent ?? '' });
          redos.length = 0;
          onInput();
        } else announce(by === -1 ? uiText('Already at the first level') : uiText('This item cannot be indented further.'));
        return;
      }
    };
    const onPaste = (event: ClipboardEvent): void => {
      // Paste plain text only: formatting from elsewhere is not part of the subset.
      event.preventDefault();
      event.stopPropagation();
      const data = event.clipboardData;
      const before = { text: data?.getData('text/plain') ?? '', html: data?.getData('text/html') ?? '', files: Array.from(data?.files ?? []) };
      const cleaned = cleanPaste(before, takePlainAsked());
      const note = pasteNote(before, cleaned, true);
      if (note) toast.add({ title: note });
      if (cleaned === 'nothing') return;
      document.execCommand('insertText', false, cleaned.text);
    };
    const onBlur = (event: FocusEvent): void => {
      const selection = window.getSelection();
      if (selection?.rangeCount && el.contains(selection.getRangeAt(0).startContainer)) savedRange = selection.getRangeAt(0).cloneRange();
      if (staysInSession(event.relatedTarget)) return;
      flush();
    };
    const releaseInput = registerInput({ id: slideId, composing: () => composing, flush, caret: editorCaretOffset });
    el.addEventListener('compositionstart', startComposition);
    el.addEventListener('compositionend', finishComposition);
    el.addEventListener('input', onInput);
    el.addEventListener('keydown', onKey);
    el.addEventListener('paste', onPaste);
    el.addEventListener('blur', onBlur);
    document.execCommand('defaultParagraphSeparator', false, 'p');
    return () => {
      el.removeEventListener('compositionstart', startComposition);
      el.removeEventListener('compositionend', finishComposition);
      el.removeEventListener('input', onInput);
      el.removeEventListener('keydown', onKey);
      el.removeEventListener('paste', onPaste);
      el.removeEventListener('blur', onBlur);
      // The element may already be detached; its content is still readable.
      flush();
      releaseInput();
      settleFreshTextBox(slideId, path, typed);
      if (active === el) active = null;
      savedRange = null;
    };
    // The editor mounts once per session; later model changes must not reset the typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}

const editableProps = {
  contentEditable: true,
  suppressContentEditableWarning: true,
  spellCheck: true,
  'data-open-artifacts-editing': '',
} as const;

function TextNodeEditor(props: TextEditorProps & { node: TextNode }): ReactNode {
  const { node, path } = props;
  const ref = useRef<HTMLElement>(null);
  const options = useRenderOptions();
  // The content goes in first: fitting an editor that is still empty finds that it fits, and drops the fit.
  useEditable(ref, props, () => runsToHtml(node.runs), { lineBreakOnEnter: true, placeholder: runsText(node) === DEFAULT_TEXT });
  useTextFit(ref, node.fit, [node]);
  const Tag = node.tag;
  const style = toReactStyle(node.style, { resolveUrl: options.resolveSrc });
  return <Tag ref={ref as RefObject<HTMLHeadingElement>} className="open-artifacts-text" data-open-artifacts-path={props.insideShape ? undefined : pathKey(path)} data-open-artifacts-kind={props.insideShape ? undefined : 'text'} style={style} {...editableProps} />;
}

function ListEditor(props: TextEditorProps & { node: ListNode }): ReactNode {
  const { node, path } = props;
  const ref = useRef<HTMLElement>(null);
  const options = useRenderOptions();
  useEditable(ref, props, () => itemsToHtml(node), { lineBreakOnEnter: false, placeholder: false });
  useTextFit(ref, node.fit, [node]);
  const Tag = node.tag;
  return <Tag ref={ref as RefObject<never>} className="open-artifacts-list" data-open-artifacts-path={props.insideShape ? undefined : pathKey(path)} data-open-artifacts-kind={props.insideShape ? undefined : 'list'} style={withItemMargin(toReactStyle(node.style, { resolveUrl: options.resolveSrc }), node.itemMargin)} start={node.start} reversed={node.reversed} {...editableProps} />;
}

function TextBoxEditor(props: TextEditorProps & { node: TextBoxNode }): ReactNode {
  const { node, path } = props;
  const ref = useRef<HTMLDivElement>(null);
  const options = useRenderOptions();
  const placeholder = node.blocks.length === 1 && node.blocks[0]!.kind === 'text' && runsText(node.blocks[0]!) === DEFAULT_TEXT;
  useEditable(ref, props, () => blocksToHtml(node.blocks), { lineBreakOnEnter: false, placeholder });
  useTextFit(ref, node.fit, [node]);
  const style = toReactStyle(node.style, { resolveUrl: options.resolveSrc }) as CSSProperties & Record<string, string | number>;
  if (node.indent !== undefined) style['--open-artifacts-indent'] = `${node.indent}px`;
  return <div ref={ref} className="open-artifacts-textbox" data-open-artifacts-path={pathKey(path)} data-open-artifacts-kind="textbox" style={style} {...editableProps} />;
}

/** One table cell being typed into. */
function CellEditor(props: TextEditorProps & { resolved: StyleMap; node: TableNode; cell: readonly [number, number] }): ReactNode {
  const { node, cell } = props;
  const ref = useRef<HTMLTableCellElement>(null);
  const data = node.rows[cell[0]]!.cells[cell[1]]!;
  useEditable(ref, props, () => runsToHtml(data.runs), { lineBreakOnEnter: true, placeholder: false });
  const Cell = data.tag;
  return <Cell ref={ref} data-open-artifacts-cell={`${cell[0]}:${cell[1]}`} style={toReactStyle(props.resolved)} {...editableProps} />;
}

function TableEditor(props: TextEditorProps & { node: TableNode }): ReactNode {
  const { node, path, cell } = props;
  const styles = tableCellStyles(node);
  const ref = useRef<HTMLDivElement>(null);
  const options = useRenderOptions();
  useTextFit(ref, node.fit, [node]);
  return (
    <div ref={ref} className="open-artifacts-tablebox" data-open-artifacts-path={pathKey(path)} data-open-artifacts-kind="table" style={toReactStyle(node.style, { resolveUrl: options.resolveSrc })}>
      <table className="open-artifacts-table">
        <tbody>
          {node.rows.map((row, r) => (
            <tr key={r} style={toReactStyle(row.style)}>
              {row.cells.map((c, k) => {
                if (cell && cell[0] === r && cell[1] === k) {
                  // Keyed per edited cell, so switching cells remounts (React never reuses browser-owned content).
                  return <CellEditor key={`edit-${r}-${k}`} {...props} node={node} cell={[r, k]} resolved={styles(r, k)} />;
                }
                const Cell = c.tag;
                return (
                  <Cell key={`view-${r}-${k}`} data-open-artifacts-cell={`${r}:${k}`} style={toReactStyle(styles(r, k))}>
                    <RunsView runs={c.runs} linkable={false} />
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function runsText(node: { runs: readonly { text: string }[] }): string {
  return node.runs.map((r) => r.text).join('');
}

/** Draws the node being edited. */
export function TextEditor(props: TextEditorProps): ReactNode {
  switch (props.node.kind) {
    case 'text':
      return <TextNodeEditor {...props} node={props.node} />;
    case 'list':
      return <ListEditor {...props} node={props.node} />;
    case 'textbox':
      return <TextBoxEditor {...props} node={props.node} />;
    case 'table':
      return <TableEditor {...props} node={props.node} />;
  }
}
