/**
 * "Send to agent": a small composer for a request about what is selected.
 * The agent receives the text, the selected elements (fenced as data) and
 * the current view context.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { Bot, Copy, Send, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, IconButton, isComposingKey } from '@openartifactsai/ui';
import { useView } from '../state/view.ts';
import { session } from '../services/session.ts';
import { useDocument } from '../state/document.ts';
import { noteName } from '../lib/comment-anchors.ts';
import { copyAgentRequest, selectedElements, sendToAgent, useAgent } from '../services/agent.ts';
import { MOD } from '@openartifactsai/editor-kit';
import { selectionCounts, selectionSummary } from '../lib/selection.ts';

/** What the request is about, in words. */
function useSubject(): string {
  const selection = useView((s) => s.selection);
  const notes = useDocument(s => s.canvas.notes);
  if (selection.kind === 'elements') {
    const count = selection.items.length;
    const first = selectedElements()[0];
    if (count === 1 && first) return first.label ? `${first.kind}: \u201c${first.label}\u201d` : uiFormat`a ${first.kind} element`;
    return uiFormat`${count} elements in ${selection.board.replace(/\.dc\.html$/, '')}`;
  }
  if (selection.kind === 'mixed') {
    return selectionSummary(selectionCounts(selection), 'on');
  }
  if (selection.kind === 'objects') {
    const parts = [];
    if (selection.boards.length) parts.push(selection.boards.length === 1 ? selection.boards[0]!.replace(/\.dc\.html$/, '') : uiFormat`${selection.boards.length} artboards`);
    if (selection.notes.length) parts.push(selection.notes.length === 1 ? noteName(notes[selection.notes[0]!]) : uiFormat`${selection.notes.length} objects`);
    return parts.length > 1 ? uiFormat`${parts[0]} and ${parts[1]}` : parts[0] ?? uiText('what is on screen');
  }
  return uiText('what is on screen');
}

export function Composer() {
  const open = useView((s) => s.composer);
  const setComposer = useView((s) => s.setComposer);
  const status = useAgent((s) => s.status);
  const subject = useSubject();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const selection = useView(s => s.selection);
  const [manual, setManual] = useState<string | null>(null);
  const attempt = useRef(0);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) requestAnimationFrame(() => area.current?.focus());
  }, [open]);

  useEffect(() => {
    setManual(null);
    return () => { attempt.current++; };
  }, [open, selection, text]);

  if (!open) return null;

  const copy = async () => {
    const id = ++attempt.current;
    const fallback = await copyAgentRequest(text);
    if (id === attempt.current) setManual(fallback);
  };

  const submit = async (): Promise<void> => {
    if (!text.trim() || sending) return;
    if (!session().agent) {
      await copy();
      return;
    }
    setSending(true);
    const result = await sendToAgent(text);
    setSending(false);
    if (result && result.status !== 'failed') {
      setText('');
      setComposer(false);
    }
  };

  return (
    <div className="pointer-events-auto w-[min(560px,calc(100vw-32px))] rounded-xl bg-surface p-2 shadow-popup">
      <div className="flex items-center gap-2 px-1 pb-1.5 text-[12px] text-fg-muted">
        <Bot className="size-3.5" />
        <span className="flex-1 truncate">
          {uiText("About")} <span className="text-fg">{subject}</span>
        </span>
        <IconButton size="sm" label={uiText("Close")} icon={<X className="size-3.5" />} onClick={() => setComposer(false)} />
      </div>
      <textarea
        aria-label={uiText("Ask the agent")}
        ref={area}
        value={text}
        rows={3}
        placeholder={!session().agent ? uiText('No agent is connected. Copy the request to your chat.') : status.available ? uiText('Describe the change you want\u2026') : uiText('No agent is connected. Your request will wait until one checks this design.')}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (isComposingKey(event.nativeEvent)) return;
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void submit();
          } else if (event.key === 'Escape') {
            setComposer(false);
          }
        }}
        className="block w-full resize-none rounded-lg border border-line bg-surface-2 p-2 text-[13px] text-fg outline-none placeholder:text-fg-subtle focus:border-accent"
      />
      {manual && (
        <label className="mt-2 block text-xs text-fg-muted">
          {uiText("Copy this and paste it to the agent")}
          <textarea
            aria-label={uiText("Copy this and paste it to the agent")}
            className="mt-1 block max-h-40 w-full rounded-lg border border-line bg-surface-2 p-2 text-fg focus:border-accent"
            rows={4}
            autoFocus
            readOnly
            value={manual}
            onFocus={event => event.currentTarget.select()}
            onKeyDown={event => {
              event.stopPropagation();
              if (event.key !== 'Escape' || isComposingKey(event.nativeEvent)) return;
              event.preventDefault();
              setManual(null);
              area.current?.focus();
            }}
          />
        </label>
      )}
      <div className="flex items-center justify-between gap-2 pt-1.5">
        {!status.available ? (
          <Button icon={<Copy className="size-3.5" />} disabled={!text.trim()} onClick={() => void copy()}>{uiText("Copy for chat")}</Button>
        ) : <span className="px-1 text-[11px] text-fg-subtle">{MOD}{uiText("Enter to send")}</span>}
        {session().agent && (
          <Button variant="primary" icon={<Send className="size-3.5" />} disabled={!text.trim() || sending} onClick={() => void submit()}>
            {sending ? uiText('Sending\u2026') : uiText('Send')}
          </Button>
        )}
      </div>
    </div>
  );
}
