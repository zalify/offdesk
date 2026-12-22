/** Pieces shared by the section views. */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { Plus } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { addEntry, freeTokenName, storedTokenList, type RawEntry } from '@openartifactsai/design-system-core';
import { Button, Menu, blurredWithWindow, cn, isComposingKey, shortcutLetter } from '@openartifactsai/ui';
import { useFiles } from '../state/files.ts';
import { useModel } from '../state/model.ts';
import { anchorId, useView, type Focus } from '../state/view.ts';
import { storedStyleCount } from '../lib/type-edit.ts';
import { editTokens } from '../services/edit.ts';
import { announceAdded } from '../services/announce.ts';
import { findPassage } from '../lib/search.ts';
import { serializeAnchor } from '../lib/comment-anchors.ts';

/** True when the viewer may edit. */
export function useEditable(): boolean {
  const readOnly = useFiles((s) => s.readOnly);
  const tokensError = useModel().tokensError;
  return !readOnly && !tokensError;
}

/** Counts in the section headings, including a single token, file or group. */
export function counted(count: number, noun: 'component' | 'token' | 'file' | 'group' | 'text style'): string {
  switch (noun) {
    case 'component': return count === 1 ? uiText('1 component') : uiFormat`${count} components`;
    case 'token': return count === 1 ? uiText('1 token') : uiFormat`${count} tokens`;
    case 'file': return count === 1 ? uiText('1 file') : uiFormat`${count} files`;
    case 'group': return count === 1 ? uiText('1 group') : uiFormat`${count} groups`;
    case 'text style': return count === 1 ? uiText('1 text style') : uiFormat`${count} text styles`;
  }
}

/** Keep the normal heading (including the author's note) and flag partially read families beside it. */
function ReadCount({ family, shown }: { family: string; shown: number }) {
  const { raw } = useModel();
  const total = family === 'type' ? storedStyleCount(raw) : storedTokenList(family, raw[family])?.length ?? 0;
  return total > shown ? <p className="mt-1 text-xs text-warning">{uiFormat`Showing ${shown} of ${total}`}</p> : null;
}

/** A section's title, description and actions. */
export function PageHeader({ title, description, actions, coverage }: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  coverage?: { family: string; shown: number };
}) {
  return (
    <div className="ds-heading mb-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
      <div className="min-w-0 flex-1">
        <h1 className="text-[22px] font-semibold tracking-tight text-fg">{title}</h1>
        {description ? <div className="mt-1 text-[13px] text-fg-muted">{description}</div> : null}
        {coverage && <ReadCount {...coverage} />}
      </div>
      {actions ? <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

/** Notes from reading tokens.json (dropped values and the like). */
export function TokenNotes({ filter }: { filter?: (message: string) => boolean }) {
  const { tokenNotes, tokensError } = useModel();
  const notes = tokenNotes.filter((note) => !filter || filter(note.message));
  if (!tokensError && !notes.length) return null;
  return (
    <div className="mb-6 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[12px] text-fg">
      {tokensError ? <p>{tokensError}</p> : null}
      {notes.slice(0, 8).map((note, index) => (
        <p key={index}>{note.message}</p>
      ))}
      {notes.length > 8 ? <p className="text-fg-muted">{uiFormat`\u2026and ${notes.length - 8} more.`}</p> : null}
    </div>
  );
}

/**
 * Text that becomes an input on click (usage notes, samples). Commits on
 * Enter or blur; Escape cancels. Shift+Enter adds a line in multiline mode.
 */
export function InlineText({
  value,
  onCommit,
  placeholder,
  readOnly,
  multiline = false,
  className,
}: {
  value: string;
  onCommit(value: string): void;
  placeholder: string;
  readOnly: boolean;
  multiline?: boolean;
  className?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const opened = useRef(value);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing) setDraft(value);
  }, [value, editing]);
  useEffect(() => {
    const element = ref.current;
    if (!editing || !element) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
  }, [draft, editing]);

  if (!editing) {
    return (
      <button
        type="button"
        disabled={readOnly}
        onClick={() => {
          opened.current = value;
          setDraft(value);
          setEditing(true);
          requestAnimationFrame(() => {
            const field = ref.current;
            field?.focus();
            if (field) field.setSelectionRange(field.value.length, field.value.length);
          });
        }}
        className={cn(
          'block w-full rounded px-1 -mx-1 text-left text-[12px] leading-snug disabled:cursor-default',
          !readOnly && 'hover:bg-hover',
          value ? 'text-fg-muted' : 'italic text-fg-subtle',
          className,
        )}
      >
        {value || (readOnly ? '' : placeholder)}
      </button>
    );
  }
  const commit = (close = true): void => {
    if (close) setEditing(false);
    if (draft === opened.current) return;
    opened.current = draft;
    if (draft.trim() !== value) onCommit(draft.trim());
  };
  return (
    <textarea
      dir="auto"
      ref={ref}
      rows={1}
      value={draft}
      onChange={(event) => setDraft(multiline ? event.target.value : event.target.value.replace(/\n/g, ' '))}
      onBlur={(event) => { if (!blurredWithWindow(event.currentTarget)) commit(); }}
      onKeyDown={(event) => {
        if (isComposingKey(event.nativeEvent)) return;
        if ((event.metaKey || event.ctrlKey) && !event.altKey && shortcutLetter(event) === 's') {
          commit(false);
        } else if (event.key === 'Escape') {
          setDraft(value);
          setEditing(false);
        } else if (event.key === 'Enter' && !(multiline && event.shiftKey)) {
          event.preventDefault();
          commit();
        }
      }}
      className={cn('-mx-1 block w-[calc(100%+0.5rem)] resize-none overflow-hidden rounded border border-accent bg-surface px-1 text-[12px] leading-snug text-fg outline-none', className)}
    />
  );
}

/** Scrolls to and highlights the anchor the view asks for, once rendered. */
export function useAnchor(): void {
  const anchor = useView((s) => s.anchor);
  const passage = useView((s) => s.passage);
  useEffect(() => {
    if (!anchor) return;
    const frame = requestAnimationFrame(() => {
      const root = document.getElementById(anchor);
      const element = root && passage ? findPassage(root, passage) : root;
      if (element) {
        element.scrollIntoView({ block: anchor.startsWith('ds-page-') ? 'start' : 'center' });
        if (!anchor.startsWith('ds-page-') && matchMedia('(prefers-reduced-motion: reduce)').matches) {
          element.dataset.located = '';
          setTimeout(() => delete element.dataset.located, 1400);
        } else if (!anchor.startsWith('ds-page-')) element.animate([{ boxShadow: '0 0 0 3px var(--color-accent, #3b82f6)' }, { boxShadow: '0 0 0 0 transparent' }], { duration: 1400, easing: 'ease-out' });
      }
      useView.getState().clearAnchor();
    });
    return () => cancelAnimationFrame(frame);
  }, [anchor, passage]);
}

/**
 * Props for focusable rows: click focuses the item for "Send to agent"; in
 * comment mode it opens the item's comments (with a composer), and the row
 * under the pointer is outlined.
 */
export function useFocusProps(focus: Focus) {
  const current = useView((s) => s.focus);
  const active = current?.kind === focus.kind && current.name === focus.name && current.family === focus.family;
  return {
    'data-focused': active || undefined,
    'data-comment-item': serializeAnchor(focus),
    onFocus: () => { if (!active) useView.getState().setFocus(focus); },
    onClick: () => useView.getState().setFocus(focus),
  };
}

/** "Add token" for a list family. */
export function AddTokenButton({ family, stem, entry }: { family: string; stem: string; entry: Omit<RawEntry, 'name'> }) {
  const editable = useEditable();
  if (!editable) return null;
  return (
    <Button
      icon={<Plus className="size-3.5" />}
      // A held Enter adds one token, not one per key repeat.
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.repeat) event.preventDefault();
      }}
      onClick={() => {
        let name = '';
        if (!editTokens((current) => {
          name = freeTokenName(current, family, stem);
          return addEntry(current, family, { name, ...entry });
        })) return;
        announceAdded(name);
        useView.getState().setFocus({ kind: 'token', family, name });
        useView.getState().go(useView.getState().section, anchorId('token', name));
      }}
    >
      {uiText('Add token')}
    </Button>
  );
}

/** A menu opened at a pointer position (a right-click menu). */
export function ContextMenu({ at, onClose, children }: { at: { x: number; y: number } | null; onClose(): void; children: ReactNode }) {
  if (!at) return null;
  return (
    <Menu
      open
      onOpenChange={(open) => !open && onClose()}
      align="start"
      trigger={<span aria-hidden="true" className="pointer-events-none fixed size-px" style={{ left: at.x, top: at.y }} />}
    >
      {children}
    </Menu>
  );
}

/** Formats a byte count. */
export function formatSize(bytes: number | undefined): string {
  if (bytes === undefined) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
