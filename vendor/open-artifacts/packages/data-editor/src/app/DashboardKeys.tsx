import { uiText } from '../i18n/locale.ts';
import { useEffect, useEffectEvent, useRef, useState, type ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { isApplePlatform } from '@openartifactsai/editor-kit';
import { ALT, MOD, SHIFT, ShortcutsSheet, type SheetGroup, type SheetRow } from '@openartifactsai/editor-kit/react';
import { isComposingKey, shortcutLetter } from '@openartifactsai/ui/keys';
import { redoPageEdit, undoPageEdit } from '../drafts/edit-flow.ts';
import { hasOpenOverlay } from '../edit/marks.tsx';
import { pageComments, useComments } from './comments.ts';

function groups(editable: boolean, comments: boolean): SheetGroup[] {
  const row = (label: string, key: string): SheetRow => ({ label, keys: [key] });
  const general = [
    row(uiText('Find in page'), `${MOD}F`),
    row(uiText('Next match'), `${MOD}G`),
    row(uiText('Previous match'), `${SHIFT}${MOD}G`),
    row(uiText('Show or hide Sources'), `${MOD}\\`),
    row(uiText('Keyboard shortcuts'), `${MOD}/`),
  ];
  if (comments) general.push(row(uiText('Comment on selection'), `${ALT}${MOD}M`));
  if (editable) general.unshift(row(uiText('Undo'), `${MOD}Z`), row(uiText('Redo'), `${SHIFT}${MOD}Z`), row(uiText('Save'), `${MOD}S`));
  const list = [{ title: uiText('General'), rows: general }];
  if (editable) list.push(
    { title: uiText('Text'), rows: [
      row(uiText('Bold'), `${MOD}B`),
      row(uiText('Italic'), `${MOD}I`),
      row(uiText('Link'), `${MOD}K`),
      row(uiText('Line break'), `${SHIFT}Enter`),
    ] },
    { title: uiText('Objects'), rows: [
      row(uiText('Select the next item'), 'Tab'),
      row(uiText('Edit text or open the source'), 'Enter'),
      row(uiText('Use a link or control'), `${MOD}Enter`),
      row(uiText('Card actions'), `${SHIFT}F10`),
      row(uiText('Delete'), 'Delete'),
    ] },
  );
  return list;
}

type ReturnPoint = { element: HTMLElement; restore: () => void };

function remember(): ReturnPoint | null {
  const element = document.activeElement;
  if (!(element instanceof HTMLElement) || element === document.body) return null;
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    const { selectionStart: start, selectionEnd: end, selectionDirection } = element;
    return { element, restore() {
      if (start !== null && end !== null && element.selectionStart !== null) element.setSelectionRange(start, end, selectionDirection ?? 'none');
    } };
  }
  const selection = document.getSelection();
  const first = selection?.anchorNode;
  const last = selection?.focusNode;
  const start = selection?.anchorOffset ?? 0;
  const end = selection?.focusOffset ?? 0;
  return { element, restore() {
    if (first?.isConnected && last?.isConnected && element.contains(first) && element.contains(last)) {
      const size = (node: Node) => node instanceof Text ? node.length : node.childNodes.length;
      selection?.setBaseAndExtent(first, Math.min(start, size(first)), last, Math.min(end, size(last)));
    }
  } };
}

/** The sheet can borrow focus in the middle of a text visit without committing it. */
export function DashboardKeys({ editable }: { editable: boolean }): ReactElement {
  const [open, show] = useState(false);
  const back = useRef<ReturnPoint | null>(null);
  const comments = useComments(state => state.available) && pageComments.canComment();
  const resume = (): false => {
    const point = back.current;
    back.current = null;
    if (point?.element.isConnected) {
      point.element.focus({ preventScroll: true });
      point.restore();
    } else if (point) document.querySelector<HTMLElement>('[data-dash-content]')?.focus({ preventScroll: true });
    return false;
  };
  const key = useEffectEvent((event: KeyboardEvent) => {
    if (!event.isTrusted || event.defaultPrevented || isComposingKey(event)) return;
    // The dialog can be visible for a frame while the selection still owns focus.
    if (open && event.key === 'Escape') {
      event.stopImmediatePropagation();
      event.preventDefault();
      show(false);
      return;
    }
    if (!(isApplePlatform() ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
    const letter = shortcutLetter(event);
    if (!open && comments && event.altKey && !event.shiftKey && (letter === 'm' || event.code === 'KeyM') && !hasOpenOverlay()) {
      const button = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-dash-comment-selection]')).find(el => el.offsetWidth && !el.disabled);
      if (button) {
        event.preventDefault();
        if (!event.repeat) button.click();
      }
      return;
    }
    if (event.altKey) return;
    if (open && back.current && (event.shiftKey ? /^[zv]$/ : /^[zyxv]$/).test(letter)) {
      const editing = back.current.element.isContentEditable && back.current.element.closest('[data-dash-content]');
      event.stopImmediatePropagation();
      flushSync(() => show(false));
      resume();
      if (editing && (letter === 'z' || letter === 'y')) {
        event.preventDefault();
        if (event.shiftKey || letter === 'y') redoPageEdit();
        else undoPageEdit();
      }
      return;
    }
    if (event.key !== '/' || (event.shiftKey && (event.code === 'Slash' || (event.target instanceof HTMLElement && event.target.isContentEditable)))) return;
    if (!open && (hasOpenOverlay() || document.querySelector('[role="listbox"]'))) return;
    event.preventDefault();
    if (event.repeat) return;
    if (!open) back.current = remember();
    show(!open);
  });
  useEffect(() => {
    const hold = (event: FocusEvent) => {
      if (event.target === back.current?.element) event.stopImmediatePropagation();
    };
    // Stay ahead of the visit's capture listener even when the sheet changes state.
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', hold, true);
    window.addEventListener('focusout', hold, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', hold, true);
      window.removeEventListener('focusout', hold, true);
    };
  }, []);
  return <ShortcutsSheet title={uiText('Keyboard shortcuts')} open={open} groups={groups(editable, comments)} onOpenChange={show} finalFocus={resume} />;
}
