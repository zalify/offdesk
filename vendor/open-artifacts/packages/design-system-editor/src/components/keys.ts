/** Keyboard shortcuts of the page. */

import { isApplePlatform, isTextField } from '@openartifactsai/editor-kit';
import { COMMITTED_FIELD_ATTRIBUTE, isComposingKey, shortcutLetter } from '@openartifactsai/ui';
import { stepHistory } from '../services/announce.ts';
import { useView } from '../state/view.ts';
import { explainReadOnly } from '../services/transfer.ts';
import { maybeSession } from '../services/session.ts';
import { retrySync } from '../services/sync.ts';
import { installRegionKeys } from '../services/regions.ts';
import { runCollabShortcut } from '../services/collab.ts';

const IS_MAC = isApplePlatform();

/** Installs the shortcuts; returns the uninstaller. */
export function installKeyboard(): () => void {
  const release = installRegionKeys();
  // Suppress the browser's Save As before a field handles the key. Let the field
  // publish its draft before trying to flush writes, even if it stops bubbling.
  const save = (event: KeyboardEvent): void => {
    if (isComposingKey(event) || event.altKey || !(IS_MAC ? event.metaKey : event.ctrlKey) || shortcutLetter(event) !== 's') return;
    event.preventDefault();
    if (!event.repeat) setTimeout(() => { if (!explainReadOnly()) void retrySync(); }, 0);
  };
  const onKey = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || isComposingKey(event)) return;
    const mod = IS_MAC ? event.metaKey : event.ctrlKey;
    const key = shortcutLetter(event);
    const view = useView.getState();
    const popup = openPopup('[data-modal-dialog], [role=menu], [role=listbox]');
    if (mod && !event.altKey && event.key === '/' && (!event.shiftKey || !/^(Slash|BracketLeft|Digit[78])$/.test(event.code))) {
      if (popup && !view.shortcuts) return;
      event.preventDefault();
      if (!event.repeat) useView.setState({ shortcuts: !view.shortcuts });
      return;
    }
    if (view.shortcuts) return;
    if (!popup && mod && !event.shiftKey && !event.repeat) {
      if (event.altKey && key === 'm' && runCollabShortcut({ key: 'c', meta: false, shift: false, alt: false })) {
        event.preventDefault();
        return;
      }
      if (!event.altKey && event.key === "'" && maybeSession()?.isOwner) {
        event.preventDefault();
        if (!view.composer) view.openComposer();
        return;
      }
    }
    if (mod && (key === 'k' || key === 'f') && !isTextField(event.target)) {
      event.preventDefault();
      document.querySelector<HTMLInputElement>('[data-search]')?.focus();
      return;
    }
    if (isTextField(event.target)) {
      // Return, a step or a drag has already committed this number. Ordinary drafts keep native undo.
      const history = mod && !event.altKey && (key === 'z' || key === 'y');
      if (!history || !(event.target instanceof HTMLInputElement) || !event.target.hasAttribute(COMMITTED_FIELD_ATTRIBUTE)) return;
    }
    if (key === 'c' && !mod && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.repeat &&
        !openPopup('[role=dialog], [role=menu], [role=listbox]') &&
        runCollabShortcut({ key, meta: false, shift: false, alt: false })) {
      event.preventDefault();
      return;
    }
    if (mod && (key === 'z' || key === 'y') && explainReadOnly()) { event.preventDefault(); return; }
    if (mod && key === 'z') {
      event.preventDefault();
      stepHistory(event.shiftKey);
    } else if (mod && key === 'y') {
      event.preventDefault();
      stepHistory(true);
    } else if (key === 'escape') {
      if (view.composer) view.closeComposer();
      else if (runCollabShortcut({ key: event.key, meta: mod, shift: event.shiftKey, alt: event.altKey })) return;
      else view.setFocus(null);
    }
  };
  const onPaste = (event: ClipboardEvent) => {
    if (!event.defaultPrevented && !isTextField(event.target) && event.target instanceof Element && event.target.closest('main')) explainReadOnly();
  };
  window.addEventListener('paste', onPaste);
  window.addEventListener('keydown', save, true);
  window.addEventListener('keydown', onKey);
  return () => {
    release();
    window.removeEventListener('paste', onPaste);
    window.removeEventListener('keydown', save, true);
    window.removeEventListener('keydown', onKey);
  };
}

/**
 * A popup still open: one closing (its exit transition, `data-ending-style`) no longer counts, so C right after Escape
 * closed a swatch's picker turns comment mode on.
 */
function openPopup(selector: string): boolean {
  return [...document.querySelectorAll(selector)].some((element) => !element.closest('[data-ending-style]'));
}
