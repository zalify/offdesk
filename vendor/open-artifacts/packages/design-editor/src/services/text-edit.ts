/**
 * The editor's half of in-place text editing: what a board reports while
 * text is edited (the formats at the caret, a link to set, the edit's end)
 * and the format bar's commands, which act on the board's selection.
 */

import { uiText } from '../i18n/locale.ts';
import { linkBlock } from '../lib/link-edit.ts';
import { importTextOutcome, isTextEditable, resolveElement, type BoardEvent, type TextFormat } from '@openartifactsai/dc';
import { toast } from '@openartifactsai/ui';
import { importTargets } from '../lib/text-edit.ts';
import { templateOf } from './agent.ts';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { attributeSelection, edit, tryEdit } from './commands.ts';
import { refuseLocked } from './locks.ts';
import { createElement } from 'react';
import { TextNotSaved } from '../components/TextNotSaved.tsx';
import { announce } from './announce.ts';
import type { Address, BoardOp } from '../lib/ops.ts';
import { commitTextEdit, textEditFinished } from './text-commit.ts';
import { boardApi } from './frames.ts';
import { endPlacedText } from './board-draw.ts';
import { elementsIn } from '../lib/selection.ts';

/** Marks chrome that may take focus without ending the text edit (the format bar and its popups). */
export const KEEP_TEXT_EDIT = 'data-text-edit-keep';

let lastPointerDown: { target: EventTarget | null; at: number } = { target: null, at: 0 };
if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (event) => (lastPointerDown = { target: event.target, at: performance.now() }), true);
}

/** True when focus went to (or the pointer just went down in) chrome that keeps an edit going. */
export function focusInKeepChrome(): boolean {
  if (document.activeElement?.closest?.(`[${KEEP_TEXT_EDIT}]`)) return true;
  const target = lastPointerDown.target as Element | null;
  return Boolean(target?.closest?.(`[${KEEP_TEXT_EDIT}]`)) && performance.now() - lastPointerDown.at < 1000;
}

/** True when focus went to chrome that keeps the edit going, or back to the board's own frame. */
function focusKeepsTextEdit(board: string): boolean {
  if (focusInKeepChrome()) return true;
  const active = document.activeElement;
  return active instanceof HTMLIFrameElement && active.dataset.board === board;
}

/** Handles a board's text editing reports; true when the event was one. */
export function textEditEvent(board: string, event: BoardEvent): boolean {
  const view = useView.getState();
  switch (event.type) {
    case 'text-state':
      if (view.textEdit?.board !== board) return true;
      if (event.active) {
        view.patchTextEdit({ tid: event.tid, plain: event.plain, formats: event.formats });
        const words = event.words;
        view.setPickedWords(words && !words.typed ? { board, tid: event.tid, text: words.text, at: words.at } : null);
      }
      return true;
    case 'link-edit':
      if (view.textEdit?.board === board) {
        const source = useDocument.getState().boards[board]?.source;
        const element = source && templateOf(source).elements[view.textEdit.tid];
        const reason = element && linkBlock(element);
        if (reason) {
          boardApi(board)?.cancelLinkEdit();
          toast.add({ title: reason });
        } else view.patchTextEdit({ link: { href: event.href, collapsed: event.collapsed, host: event.host === true, rect: event.rect } });
      }
      return true;
    case 'text-blur':
      // Focus moving to the format bar keeps the edit; anywhere else (or out of the app) ends it.
      setTimeout(() => {
        const current = useView.getState().textEdit;
        if (current?.board !== board) return;
        if (document.hasFocus() && focusKeepsTextEdit(board)) return;
        commitTextEdit();
      }, 0);
      return true;
    case 'text-commit': {
      const selection = view.selection;
      const item = elementsIn(selection, board).find((i) => i.tid === event.tid);
      view.setTextEdit(null);
      const finish = (written: boolean) => {
        textEditFinished(board, written);
        return true;
      };
      if (event.target?.kind === 'prop') {
        const { prop } = event.target;
        if (event.text === event.target.value) return finish(true);
        const overrides = useView.getState().overrides[board];
        if (!edit(board, { kind: 'props', values: { [prop]: event.text } })) return finish(false);
        if (overrides && Object.hasOwn(overrides, prop)) {
          useView.getState().setOverride(board, prop, event.text);
        }
        return finish(true);
      }
      if (event.target?.kind === 'import') {
        // Words of a component instance: written where the instance gets them.
        const source = useDocument.getState().boards[board]?.source;
        const element = source && item ? resolveElement(templateOf(source), item.tid, item.path) : null;
        if (!source || !item || !element) {
          textNotSaved([event.text]);
          return finish(false);
        }
        const outcome = importTextOutcome(event.target, event.text, importTargets(source, element, useView.getState().overrides[board]));
        if (outcome.kind === 'refuse') toast.add({ title: uiText('Ask the agent to edit this code component.') });
        else if (outcome.kind === 'toolong') toast.add({ title: uiText('That text is too long to edit on the canvas.') });
        else if (outcome.kind === 'notnumber') toast.add({ title: uiText('This value must be a number.') });
        else if (outcome.kind === 'commit') return finish(edit(board, { kind: 'importText', target: { tid: item.tid, path: item.path }, key: event.target.key, words: event.target.words, text: event.text }));
        return finish(outcome.kind === 'noop');
      }
      if (event.target?.kind === 'script') {
        const { start, end, quote, value } = event.target;
        return finish(event.text === value || edit(board, { kind: 'scriptText', start, end, quote, value, text: event.text }));
      }
      const empty = event.text.trim() === '' && !/<(img|svg|video|picture)\b/i.test(event.html);
      // New text emptied in its first edit goes away.
      if (endPlacedText(board, event.tid, empty)) return finish(true);
      // Every word deleted: keep the text as it was (an empty element is lost on the canvas).
      if (empty) return finish(true);
      // Words that can't be written are handed back, with a way to copy them.
      const outcome = item ? tryEdit(board, { kind: 'richText', target: { tid: item.tid, path: item.path }, html: event.html, words: event.text, ...(event.link != null ? { link: event.link } : {}) }) : null;
      if (outcome?.kind === 'locked') refuseLocked();
      else if (outcome?.kind !== 'done') textNotSaved([event.text]);
      // A link just set is selected next.
      else if (event.link != null && outcome.created.length) view.select({ kind: 'elements', board, items: outcome.created.map((address) => ({ ...address, instance: 0 })) });
      return finish(outcome?.kind === 'done');
    }
    case 'text-cancel':
      view.setTextEdit(null);
      if (event.unsaved !== undefined) textNotSaved([event.unsaved]);
      textEditFinished(board, event.unsaved === undefined);
      endPlacedText(board, event.tid, false);
      return true;
    default:
      return false;
  }
}

/** Said when typed words could not be written: the file stays as it was, and the words can be copied. */
export const TEXT_NOT_SAVED = uiText('Couldn\u2019t save that change \u2014 reverted.');

/**
 * Hands back words that could not be written (oldest first). `again`
 * reopens the text with them; it is offered only while that text is there
 * to edit.
 */
export function textNotSaved(words: string[], again?: () => boolean): void {
  toast.add({ type: 'warning', title: TEXT_NOT_SAVED, description: createElement(TextNotSaved, { words, again }) });
}

/** Said when the words could not be put back into their text. */
export const EDIT_AGAIN_FAILED = uiText('Couldn\u2019t open that text. Use Copy text to get your words.');

/**
 * Hands back the typed words of text edits that no longer applied after a
 * change made elsewhere. The last one can be reopened with its words while
 * its element is still there and editable.
 */
export function lostTextEdits(board: string, ops: BoardOp[]): void {
  const edits = ops.filter((op): op is Extract<BoardOp, { kind: 'richText' }> => op.kind === 'richText' && Boolean(op.words?.trim()));
  if (!edits.length) return;
  const words = [...new Set(edits.map((op) => op.words!))];
  const last = edits.at(-1)!;
  textNotSaved(words, editableAt(board, last.target) ? () => reopenText(board, last) : undefined);
}

function editableAt(board: string, target: Address): boolean {
  const source = useDocument.getState().boards[board]?.source;
  const element = source ? resolveElement(templateOf(source), target.tid, target.path) : null;
  return Boolean(element && isTextEditable(element));
}

/** Opens the text an edit was for, holding the edit's words, all selected. */
function reopenText(board: string, op: Extract<BoardOp, { kind: 'richText' }>): boolean {
  const doc = useDocument.getState();
  if (doc.readOnly || !editableAt(board, op.target)) return false;
  const api = boardApi(board);
  if (!api) return false;
  if (!commitTextEdit()) return false;
  const view = useView.getState();
  const item = { tid: op.target.tid, path: op.target.path, instance: 0 };
  view.select({ kind: 'elements', board, items: [item] });
  view.setTextEdit({ board, tid: item.tid });
  if (!api.editText(item.tid, 0, { caret: 'all', seed: op.html, props: {}, literals: [] })) {
    view.setTextEdit(null);
    return false;
  }
  announce(uiText('Editing text. Press Escape when done'));
  return true;
}

/** The board whose text is being edited, if any. */
function editing(): { board: string; plain: boolean } | null {
  const { textEdit } = useView.getState();
  return textEdit ? { board: textEdit.board, plain: textEdit.plain === true } : null;
}

/** Applies a format to the selection of the text being edited. */
export function formatEditedText(format: TextFormat): void {
  const current = editing();
  if (!current || current.plain || useDocument.getState().readOnly) return;
  boardApi(current.board)?.formatText(format);
}

/** Sets (or with `''`, removes) the link the board asked for. */
export function applyEditedTextLink(href: string): void {
  const { textEdit } = useView.getState();
  if (!textEdit?.link) return;
  const { host } = textEdit.link;
  useView.getState().patchTextEdit({ link: null });
  const api = boardApi(textEdit.board);
  if (host) {
    // The edited element is the link: end the edit, then set its own address.
    if (!commitTextEdit()) return;
    attributeSelection('href', href.trim() || null);
    return;
  }
  api?.applyLink(href.trim());
}

/** Closes the link prompt without a change. */
export function cancelEditedTextLink(): void {
  const { textEdit } = useView.getState();
  if (!textEdit?.link) return;
  useView.getState().patchTextEdit({ link: null });
  boardApi(textEdit.board)?.cancelLinkEdit();
  announce(uiText('Link details closed. Still editing text. Escape again when done'));
}
