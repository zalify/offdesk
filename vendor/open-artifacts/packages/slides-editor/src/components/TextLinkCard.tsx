/**
 * The card of the link the caret is in while text is typed into: the
 * address, and Open, Copy link, Edit and Remove. Tab from the text moves into
 * it, Escape gives the focus back to the text; focus leaving both ends the
 * editing as it would from the text.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { LinkCard, errorToast, isComposingKey, toast } from '@openartifactsai/ui';
import { announce, isApplePlatform, writeClipboardText } from '@openartifactsai/editor-kit';
import { activeEditor, LINK_CARD, relinkSelection } from './TextEditor.tsx';
import { typedLink } from '../lib/link.ts';
import { isLinkKey } from '../lib/shortcut-keys.ts';
import { openAddress } from '../services/location.ts';
import { maybeSession } from '../services/session.ts';
import { useView } from '../state/view.ts';

/** The link the caret is in, inside the text being typed into. */
function caretLink(): HTMLAnchorElement | null {
  const editor = activeEditor();
  const node = document.getSelection()?.anchorNode ?? null;
  const element = node instanceof Element ? node : node?.parentElement;
  const anchor = element?.closest('a');
  return anchor && editor?.contains(anchor) ? anchor : null;
}

/** Focuses the text again, with the caret at the end of `anchor`. */
function returnTo(anchor: HTMLAnchorElement): void {
  const editor = activeEditor();
  if (!editor) return;
  editor.focus({ preventScroll: true });
  if (!anchor.isConnected) return;
  const range = document.createRange();
  range.selectNodeContents(anchor);
  range.collapse(false);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/**
 * Runs an editing command on the whole link, through the browser so that
 * undo while typing takes it back, and leaves the caret after its text.
 */
function onLink(anchor: HTMLAnchorElement, command: 'createLink' | 'unlink', value?: string): void {
  const editor = activeEditor();
  if (!editor || !anchor.isConnected) return;
  editor.focus({ preventScroll: true });
  const range = document.createRange();
  range.selectNodeContents(anchor);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  if (command === 'createLink' && value) relinkSelection(editor, value);
  else {
    document.execCommand('styleWithCSS', false, 'false');
    document.execCommand(command, false, value);
  }
  selection?.collapseToEnd();
}

export async function copyLink(target: string): Promise<boolean> {
  try {
    await writeClipboardText(target, maybeSession()?.shell);
    toast.add({ title: uiText('Link copied') });
    return true;
  } catch {
    errorToast({ title: uiText('Could not copy link'), description: target });
    return false;
  }
}

export function TextLinkCard(): ReactNode {
  const editing = useView((s) => s.textEdit !== null);
  const [link, setLink] = useState<HTMLAnchorElement | null>(null);
  const [revision, setRevision] = useState(0);
  const [editNow, setEditNow] = useState(false);
  useEffect(() => {
    if (!link || !link.isConnected) return;
    const apple = isApplePlatform();
    const address = link.getAttribute('href');
    announce(uiFormat`Link, ${address}. ${apple ? 'Option+Return' : 'Alt+Enter'} to open, ${apple ? 'Command' : 'Ctrl'}+K to edit.`);
  }, [link]);

  useEffect(() => {
    if (!editing) {
      setLink(null);
      return;
    }
    let dismissed: HTMLAnchorElement | null = null;
    const follow = (): void => {
      if (document.activeElement?.closest(`[${LINK_CARD}]`)) return;
      const anchor = caretLink();
      if (!anchor || anchor !== dismissed) dismissed = null;
      setLink(dismissed ? null : anchor);
      setEditNow(false);
    };
    const press = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isComposingKey(event) || !activeEditor()?.contains(event.target as Node)) return;
      const anchor = caretLink();
      if (!anchor) return;
      if (event.key === 'Escape' && document.querySelector(`[${LINK_CARD}]`)) {
        dismissed = anchor;
        setLink(null);
        announce(uiText('Link details closed. Press Escape again to finish editing text.'));
      } else if (event.key === 'Enter' && event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        if (!event.repeat) openAddress(anchor.href);
      } else if (isLinkKey(event, isApplePlatform()) && document.getSelection()?.isCollapsed) {
        if (!event.repeat) {
          dismissed = null;
          setLink(anchor);
          setEditNow(true);
          setRevision((n) => n + 1);
        }
      } else return;
      event.preventDefault();
      event.stopPropagation();
    };
    follow();
    document.addEventListener('selectionchange', follow);
    document.addEventListener('keydown', press, true);
    return () => {
      document.removeEventListener('selectionchange', follow);
      document.removeEventListener('keydown', press, true);
    };
  }, [editing]);

  if (!link || !link.isConnected || !activeEditor()) return null;
  const target = link.getAttribute('href') ?? '';
  return createPortal(
    <div
      {...{ [LINK_CARD]: '' }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        // Focus going nowhere (another window, a control in the card removed) is not leaving the text.
        if (next === null) return;
        if (next instanceof Node && (event.currentTarget.contains(next) || activeEditor()?.contains(next))) return;
        if (next instanceof Element && next.closest('[data-open-artifacts-format-bar]')) return;
        useView.getState().endTextEdit();
      }}
    >
      <LinkCard
        key={`${target}:${revision}`}
        link={link}
        target={target}
        href={link.href}
        normalize={typedLink}
        invalidMessage={uiText('Enter a web or email address')}
        className="z-[1000]"
        editOnOpen={editNow}
        onOpen={openAddress}
        onCopy={(address) => void copyLink(address)}
        onEdit={(address) => {
          setEditNow(false);
          onLink(link, 'createLink', address);
          setRevision((n) => n + 1);
          return true;
        }}
        onRemove={() => onLink(link, 'unlink')}
        onReturn={() => returnTo(link)}
      />
    </div>,
    document.body,
  );
}
