/**
 * The page's frame: the top bar (title, save state, undo, "Send to agent"),
 * the conflict bar, the read-only notice and the composer.
 */

import { itemLabel, sectionName } from '../i18n/items.ts';
import { uiFormat, uiText } from '../i18n/locale.ts';
import { Bot, ChevronDown, GitCompare, Keyboard, Loader2, Lock, Redo2, RefreshCw, Send, Undo2, Wrench, Workflow, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Button, Dialog, IconButton, Menu, MenuItem, ScrollBody, cn, diffLines, isComposingKey } from '@openartifactsai/ui';
import { stepHistory } from '../services/announce.ts';
import { useTransfer } from '../services/transfer.ts';
import { isDirty, useFiles } from '../state/files.ts';
import { useModel } from '../state/model.ts';
import { useView } from '../state/view.ts';
import { REQUESTS, sendPrepared, sendToAgent, useAgent } from '../services/agent.ts';
import { retrySync, keepMine, saveMineAsCopy, takeTheirs } from '../services/sync.ts';
import { maybeSession } from '../services/session.ts';
import { canComment, systemComments, useComments } from '../services/comments.ts';
import { changesSinceSync, useHistory, type SyncChange } from '../services/history.ts';
import { AgentIndicator } from './Activity.tsx';
import { HistoryButton, PeerAvatars } from './Collab.tsx';
import { ALT, MOD, SHIFT, storedJson } from '@openartifactsai/editor-kit';
import { CommentsButton, ShortcutsSheet, useShellDraw, type SheetGroup } from '@openartifactsai/editor-kit/react';

const SAVE_LABEL = {
  saved: uiText('Saved'),
  dirty: uiText('Unsaved changes'),
  saving: uiText('Saving\u2026'),
  offline: uiText('Offline \u2014 retrying'),
  readonly: uiText('View only'),
} as const;

/** Only advertise commands the current viewer can use. */
function KeyboardHelp() {
  const open = useView((s) => s.shortcuts);
  const editable = useFiles((s) => !s.readOnly && !s.preview);
  const comments = useComments((s) => s.available) && canComment();
  const setOpen = (shortcuts: boolean) => useView.setState({ shortcuts });
  const title = uiText('Keyboard shortcuts');
  const chord = `${MOD}/`;
  const groups: SheetGroup[] = [{
    title: uiText('General'),
    rows: [
      ...(editable ? [
        { label: uiText('Undo'), keys: [`${MOD}Z`] },
        { label: uiText('Redo'), keys: [`${MOD}${SHIFT}Z`] },
        { label: uiText('Save'), keys: [`${MOD}S`] },
      ] : []),
      { label: uiText('Find'), keys: [`${MOD}F`] },
      ...(comments ? [{ label: uiText('Comment'), keys: [`${MOD}${ALT}M`] }] : []),
      ...(maybeSession()?.isOwner ? [{ label: uiText('Send to agent'), keys: [`${MOD}'`] }] : []),
      { label: uiText('Next region'), keys: ['F6'] },
      { label: title, keys: [chord] },
    ],
  }];
  if (editable) groups.push({
    title: uiText('Text'),
    rows: [
      { label: uiText('Bold'), keys: [`${MOD}B`] },
      { label: uiText('Italic'), keys: [`${MOD}I`] },
      { label: uiText('Link'), keys: [`${MOD}K`] },
      { label: uiText('Bulleted list'), keys: [`${MOD}${SHIFT}8`] },
      { label: uiText('Numbered list'), keys: [`${MOD}${SHIFT}7`] },
    ],
  });
  return <>
    <IconButton label={title} shortcut={chord} className="max-sm:hidden" icon={<Keyboard className="size-4" />} onClick={() => setOpen(true)} />
    <ShortcutsSheet open={open} title={title} onOpenChange={setOpen} groups={groups} />
  </>;
}

/** Keep both steps at hand, even after a step changes which one is available. */
function HistoryCommands() {
  const undo = useFiles((state) => state.undo.length > 0);
  const redo = useFiles((state) => state.redo.length > 0);
  const label = uiText('Undo or redo');
  const whyUndo = !undo ? uiText('Nothing to undo yet') : undefined;
  const whyRedo = !redo ? uiText('Nothing to redo') : undefined;
  return (
    <Menu align="end" trigger={
      <Button size="sm" variant="ghost" className="gap-0.5 px-1" aria-label={label} title={label}>
        <Undo2 className="size-4" /><ChevronDown className="size-3" />
      </Button>
    }>
      <MenuItem stays icon={<Undo2 className="size-4" />} keys={{ mod: true, key: 'z' }}
        disabled={!undo} title={whyUndo} description={whyUndo} onSelect={() => stepHistory(false)}>{uiText('Undo')}</MenuItem>
      <MenuItem stays icon={<Redo2 className="size-4" />} keys={{ mod: true, shift: true, key: 'z' }}
        disabled={!redo} title={whyRedo} description={whyRedo} onSelect={() => stepHistory(true)}>{uiText('Redo')}</MenuItem>
    </Menu>
  );
}

/** The top bar. */
export function TopBar() {
  const model = useModel();
  const save = useFiles((s) => s.save);
  const paused = useTransfer((s) => s.paused || s.disconnected);
  const editable = useFiles((s) => !s.readOnly && !s.preview);
  const openComposer = useView((s) => s.openComposer);
  const commentsAvailable = useComments((s) => s.available);
  const s = maybeSession();
  const inShell = Boolean(s?.shell);
  const owner = Boolean(s?.isOwner);
  // In a Shell its bar shows the title, the save state and the agent: the page keeps only its own controls.
  const shellSaved = useShellDraw(s?.shell, 'saved');
  return (
    <header data-system-tools="" className="flex min-h-12 shrink-0 items-center gap-1 border-b border-line bg-surface px-2 sm:gap-2 sm:px-3">
      {shellSaved ? (
        <div className="min-w-0 flex-1 truncate text-[11px] text-fg-subtle">{model.index.lastChange ? uiFormat`Last change by ${model.index.lastChange.by}` : null}</div>
      ) : (
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold text-fg">{model.index.title || uiText('Design system')}</div>
          <div className="flex items-center gap-1.5 text-[11px] text-fg-subtle">
            <span className={cn('size-1.5 rounded-full', save === 'saved' ? 'bg-success' : save === 'offline' ? 'bg-warning' : save === 'readonly' ? 'bg-fg-subtle' : 'bg-accent')} />
            {save === 'offline' && paused ? uiText('Saving paused') : SAVE_LABEL[save]}
            {model.index.lastChange ? <span className="hidden truncate sm:block">{uiFormat`\xb7 last change by ${model.index.lastChange.by}`}</span> : null}
          </div>
        </div>
      )}
      <PeerAvatars />
      <KeyboardHelp />
      {/* Outside a Shell the page offers its own Comments and History buttons. */}
      {commentsAvailable && !inShell ? <CommentsButton comments={systemComments} /> : null}
      {!inShell ? <HistoryButton /> : null}
      {editable && <HistoryCommands />}
      {inShell ? null : <AgentIndicator />}
      {owner ? (
        <Button aria-label={uiText('Send to agent')} title={uiText('Send to agent')} className="max-sm:px-2" variant="primary" icon={<Bot className="size-3.5" />} onClick={() => openComposer()}>
          <span className="max-sm:sr-only">{uiText('Send to agent')}</span>
        </Button>
      ) : null}
    </header>
  );
}

/** Explain what has reached disk and what still depends on this tab. */
export function TransferBar() {
  const { refresh, missingListing, draft, disconnected, paused, waiting } = useTransfer();
  const readOnly = useFiles((s) => s.readOnly);
  const preview = useFiles((s) => s.preview);
  const save = useFiles((s) => s.save);
  const pending = useFiles(isDirty);
  const [slow, setSlow] = useState(false);
  // A retried load keeps its failure up, with Retry busy, until the new attempt has an answer.
  const [reloading, setReloading] = useState(false);
  useEffect(() => {
    if (refresh !== 'reading') { setSlow(false); return; }
    const id = setTimeout(() => setSlow(true), 500);
    return () => clearTimeout(id);
  }, [refresh]);
  if (preview !== null) return null;
  const failed = refresh === 'failed' || missingListing || reloading;
  const message = failed ? uiText('The latest content failed to load. Click to retry.')
    : readOnly && pending ? uiText('Your last changes have not been saved.')
    : disconnected ? uiText('Not saved yet. The server couldn\u2019t be reached.')
    : paused ? uiText('Saving stopped after an error.')
    : save === 'offline' ? uiText('Changes are waiting to save.')
    : waiting ? uiText('Saving is taking longer than usual.')
    : slow && refresh === 'reading' ? uiText('Loading the latest content\u2026') : null;
  if (!message) return null;
  const recover = draft === 'stored' ? uiText('This tab can recover your draft for up to 3 days. Keep it open until the save finishes.')
    : uiText('Your edit is kept only while this tab stays open. Copy what you need before you reload.');
  const retry = failed || (!readOnly && (save === 'offline' || paused || disconnected));
  return (
    <div role="status" className="flex items-center gap-2 border-b border-warning/40 bg-warning/10 px-4 py-2 text-[12px]">
      <span className="min-w-0 flex-1">{message} {pending ? recover : null}</span>
      {retry ? (
        <Button
          size="sm"
          aria-busy={reloading || undefined}
          icon={reloading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : undefined}
          onClick={() => {
            if (reloading) return;
            if (!failed) { void retrySync(); return; }
            setReloading(true);
            void retrySync().finally(() => setReloading(false));
          }}
        >{uiText('Retry')}</Button>
      ) : null}
    </div>
  );
}

/** Notice for systems the page must not edit, with what the owner can do about it. */
export function ReadOnlyBar() {
  const reason = useFiles((s) => s.readOnlyReason);
  const caution = useId();
  const busy = useAgent((s) => s.status.busy);
  const readOnly = useFiles((s) => s.readOnly);
  const previewing = useFiles((s) => s.preview !== null);
  const historyAvailable = useHistory((s) => s.available);
  const [sent, setSent] = useState(false);
  const revoked = useTransfer((s) => s.accessLost);
  const [diffOpen, setDiffOpen] = useState(false);
  if (!readOnly || previewing) return null;
  const s = maybeSession();
  const role = s?.viewer.role;
  const owner = Boolean(s?.isOwner && s.agent);
  const text = revoked ? uiText('You can no longer edit this design system.')
    : reason === 'index'
      ? uiText('Editing is paused until design-system.json has a valid files index and creation or conversion marker.')
      : reason === 'code'
      ? uiText('This design system is synced from code. Change it in the code and sync again.')
      : reason === 'off'
        ? uiText('Editing is turned off until this design system is set up and cleaned up.')
        : role === 'commenter'
          ? uiText('You can view and comment on this design system.')
          : uiText('You can view this design system but not change it.');
  const request = async (prepared: string): Promise<void> => {
    const result = await sendPrepared(prepared);
    if (result && result.status !== 'failed') setSent(true);
  };
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-1.5 text-[12px] text-fg-muted">
      <Lock className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">{text}</span>
      {reason === 'code' && historyAvailable ? (
        <Button size="sm" variant="ghost" icon={<GitCompare className="size-3.5" />} onClick={() => setDiffOpen(true)}>
          {uiText('Changes since last sync')}
        </Button>
      ) : null}
      {reason === 'code' && owner ? (
        <Button size="sm" icon={<RefreshCw className="size-3.5" />} disabled={sent} onClick={() => void request(REQUESTS.resyncFromCode)}>
          {sent ? uiText('Resync requested') : uiText('Resync from code')}
        </Button>
      ) : null}
      {reason === 'off' && owner && !revoked ? (
        <>
          <span id={caution}>{uiText('Setup can replace existing files. Review the changes before sharing.')}</span>
          <Button size="sm" aria-describedby={caution} variant="primary" icon={<Wrench className="size-3.5" />} disabled={sent || busy} onClick={() => void request(REQUESTS.finishSetup)}>
            {sent ? uiText('Sent to the agent') : uiText('Finish setting up')}
          </Button>
        </>
      ) : null}
      {diffOpen ? <SyncDiffDialog onClose={() => setDiffOpen(false)} /> : null}
    </div>
  );
}

/** "Changes since last sync": files changed after the last code sync (or what that sync changed). */
function SyncDiffDialog({ onClose }: { onClose(): void }) {
  const [state, setState] = useState<{
    loading: boolean;
    title: string;
    files: SyncChange[];
  }>({ loading: true, title: '', files: [] });
  useEffect(() => {
    let live = true;
    changesSinceSync().then(
      (result) => {
        if (!live) return;
        if (!result)
          setState({
            loading: false,
            title: uiText('No sync from code is in the history yet.'),
            files: [],
          });
        else {
          const when = new Date(result.since.at).toLocaleString();
          setState({
            loading: false,
            title: result.later ? uiFormat`Changed since the sync of ${when} (version ${result.since.n})` : uiFormat`What the sync of ${when} changed (nothing changed since)`,
            files: result.files,
          });
        }
      },
      (error: unknown) =>
        live &&
        setState({
          loading: false,
          title: error instanceof Error ? error.message : String(error),
          files: [],
        }),
    );
    return () => {
      live = false;
    };
  }, []);
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={uiText('Changes since last sync')}
      description={state.loading ? uiText('Reading the history\u2026') : state.title}
      className="w-[min(56rem,calc(100vw-2rem))]"
    >
      {state.loading ? (
        <Loader2 className="mx-auto size-5 animate-spin text-fg-subtle" />
      ) : (
        <ScrollBody className="max-h-[60vh] space-y-3 overflow-auto">
          {state.files.map((file) => (
            <div key={file.path} className="rounded-lg border border-line">
              <div className="border-b border-line bg-surface-2 px-2 py-1 font-mono text-[12px] text-fg">
                {file.path}
                {file.before === null ? uiText(' (added)') : file.after === null ? uiText(' (deleted)') : ''}
              </div>
              <pre className="overflow-x-auto p-2 font-mono text-[11px] leading-relaxed">
                {diffLines(file.before, file.after)
                  .filter((line, i, all) => line.op !== ' ' || all.slice(Math.max(0, i - 2), i + 3).some((near) => near.op !== ' '))
                  .slice(0, 400)
                  .map((line, i) => (
                    <div key={i} className={cn(line.op === '-' && 'bg-danger/10 text-danger', line.op === '+' && 'bg-success/10 text-success')}>
                      {line.op === ' ' ? '  ' : `${line.op} `}
                      {line.text}
                    </div>
                  ))}
              </pre>
            </div>
          ))}
        </ScrollBody>
      )}
    </Dialog>
  );
}

/** An editable import may still need a final review. A system that explicitly
 * locks editing instead uses the permanent setup action in ReadOnlyBar. */
export function SetupNotice() {
  const { index } = useModel();
  const owner = maybeSession();
  const readOnly = useFiles((s) => s.readOnly);
  const busy = useAgent((s) => s.status.busy);
  const [sent, setSent] = useState(false);
  const caution = useId();
  const store = storedJson(`open-artifacts:design-system:${owner?.artifact.id}:setup`, (value) => value === true, () => window.sessionStorage);
  const [dismissed, setDismissed] = useState(() => store.read());
  const source = index.source as { app?: unknown; upgradedAt?: unknown } | undefined;
  const imported = typeof source?.app === 'string' && source.app.length > 0;
  if (!owner?.isOwner || !owner.agent || readOnly || !imported || dismissed || index.upgraded != null || source?.upgradedAt != null) return null;
  const finish = async () => {
    const answer = await sendPrepared(REQUESTS.finishImport);
    if (answer && answer.status !== 'failed') setSent(true);
  };
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-2 text-[12px] text-fg">
      <span className="min-w-0 flex-1 basis-48" id={caution}>{uiText('Review this imported system. Finishing setup may replace files.')}</span>
      <Button size="sm" icon={<Wrench className="size-3.5" />} aria-describedby={caution} disabled={sent || busy} onClick={() => void finish()}>
        {sent ? uiText('Sent to the agent') : uiText('Finish setting up')}
      </Button>
      <IconButton size="sm" label={uiText('Dismiss setup notice')} icon={<X className="size-3.5" />} onClick={() => { store.write(true); setDismissed(true); }} />
    </div>
  );
}

/** A banner while the last change came from a pipeline (CI): edits here will be overwritten by its next run. */
export function PipelineBanner() {
  const { lastChange } = useModel().index;
  const via = lastChange?.via ?? '';
  const by = lastChange?.by ?? '';
  const stamp = JSON.stringify(lastChange);
  const [hidden, setHidden] = useState('');
  if (hidden === stamp || !/^ci\b/i.test(via)) return null;
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface-2 px-4 py-1.5 text-[12px] text-fg-muted">
      <Workflow className="size-3.5 shrink-0" />
      <span className="min-w-0 flex-1">
        {uiFormat`Last updated by a pipeline (${by ? `${via}, ${by}` : via}). Changes here may be replaced on its next run. Edit the source to keep them.`}
      </span>
      <IconButton size="sm" label={uiText('Dismiss pipeline notice')} icon={<X className="size-3.5" />} onClick={() => setHidden(stamp)} />
    </div>
  );
}

/** A minimal line diff (longest common subsequence), for the conflict dialog. */
function lineDiff(a: string, b: string): { kind: 'same' | 'mine' | 'theirs'; text: string }[] {
  const x = a.split('\n');
  const y = b.split('\n');
  if (x.length * y.length > 4_000_000) return [...x.map((text) => ({ kind: 'mine' as const, text })), ...y.map((text) => ({ kind: 'theirs' as const, text }))];
  const table = Array.from({ length: x.length + 1 }, () => new Uint32Array(y.length + 1));
  for (let i = x.length - 1; i >= 0; i--) for (let j = y.length - 1; j >= 0; j--) table[i]![j] = x[i] === y[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const out: { kind: 'same' | 'mine' | 'theirs'; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) {
      out.push({ kind: 'same', text: x[i]! });
      i++;
      j++;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) out.push({ kind: 'mine', text: x[i++]! });
    else out.push({ kind: 'theirs', text: y[j++]! });
  }
  while (i < x.length) out.push({ kind: 'mine', text: x[i++]! });
  while (j < y.length) out.push({ kind: 'theirs', text: y[j++]! });
  return out;
}

/** The conflict bar: one row per file both sides changed. */
export function ConflictBar() {
  const conflicts = useFiles((s) => s.conflicts);
  const readOnly = useFiles((s) => s.readOnly);
  const texts = useFiles((s) => s.texts);
  const [selected, setDiff] = useState<string | null>(null);
  const diff = conflicts.find((item) => item.path === selected) ?? null;
  if (!conflicts.length) return null;
  return (
    <div className="flex shrink-0 flex-col gap-1 border-b border-warning/40 bg-warning/10 px-4 py-2 text-[12px] text-fg">
      {conflicts.map((conflict) => (
        <div key={conflict.path} className="flex flex-wrap items-center gap-2">
          <GitCompare className="size-3.5 shrink-0 text-warning" />
          <span className="min-w-0 flex-1">
            {conflict.recovered ? uiFormat`${conflict.path} has unsaved edits recovered from this tab.`
              : conflict.theirs === null ? uiFormat`${conflict.path} was deleted elsewhere while you were editing it.`
                : uiFormat`${conflict.path} was changed elsewhere while you were editing it.`}
          </span>
          <Button size="sm" variant="ghost" onClick={() => setDiff(conflict.path)}>
            {uiText('See changes')}
          </Button>
          <Button size="sm" onClick={() => takeTheirs(conflict.path)}>
            {uiText('Use theirs')}
          </Button>
          <Button size="sm" disabled={readOnly} onClick={() => keepMine(conflict.path)}>
            {uiText('Keep mine')}
          </Button>
          {!readOnly && typeof texts[conflict.path] === 'string' ? (
            <Button size="sm" onClick={() => saveMineAsCopy(conflict.path)}>
              {uiText('Keep as copy')}
            </Button>
          ) : null}
        </div>
      ))}
      <Dialog
        open={diff !== null}
        onOpenChange={(open) => !open && setDiff(null)}
        title={diff ? uiFormat`Changes to ${diff.path}` : ''}
        description={uiText('Lines marked \u2212 are only in your version; lines marked + only in theirs.')}
        className="w-[min(56rem,calc(100vw-2rem))]"
      >
        {diff ? (
          <ScrollBody className="max-h-[60vh] overflow-auto rounded-lg bg-surface-2 p-2">
            <pre className="font-mono text-[12px] leading-relaxed">
              {lineDiff(texts[diff.path] ?? '', diff.theirs ?? '').map((line, index) => (
                <div key={index} className={cn(line.kind === 'mine' && 'bg-danger/10 text-danger', line.kind === 'theirs' && 'bg-success/10 text-success')}>
                  {line.kind === 'mine' ? '− ' : line.kind === 'theirs' ? '+ ' : '  '}
                  {line.text}
                </div>
              ))}
            </pre>
          </ScrollBody>
        ) : null}
      </Dialog>
    </div>
  );
}

/** What a request from the composer is about. */
function useSubject(): string {
  const focus = useView((s) => s.focus);
  const section = useView((s) => s.section);
  return focus ? itemLabel(focus) : sectionName(section);
}

/** The "Send to agent" composer. */
export function Composer() {
  const open = useView((s) => s.composer);
  const draft = useView((s) => s.draft);
  const close = useView((s) => s.closeComposer);
  const status = useAgent((s) => s.status);
  const subject = useSubject();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setText(draft);
    requestAnimationFrame(() => {
      const element = area.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
    });
  }, [open, draft]);

  if (!open || !maybeSession()?.isOwner) return null;
  const submit = async (): Promise<void> => {
    if (!text.trim() || sending) return;
    setSending(true);
    const result = await sendToAgent(text);
    setSending(false);
    if (result && result.status !== 'failed') {
      setText('');
      close();
    }
  };
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4">
      <div className="pointer-events-auto w-[min(560px,100%)] rounded-xl bg-surface p-2 shadow-popup">
        <div className="flex items-center gap-2 px-1 pb-1.5 text-[12px] text-fg-muted">
          <Bot className="size-3.5" />
          <span className="flex-1 truncate">
            {uiText('About')} <span className="text-fg">{subject}</span>
          </span>
          <IconButton size="sm" label={uiText('Close')} icon={<X className="size-3.5" />} onClick={close} />
        </div>
        <textarea
          ref={area}
          value={text}
          rows={3}
          placeholder={status.available ? uiText('Describe the change you want\u2026') : uiText('No agent is connected. Your request will wait until one checks this design system.')}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (isComposingKey(event.nativeEvent)) return;
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void submit();
            } else if (event.key === 'Escape') {
              event.stopPropagation();
              close();
            }
          }}
          className="block w-full resize-none rounded-lg border border-line bg-surface-2 p-2 text-[13px] text-fg outline-none placeholder:text-fg-subtle focus:border-accent"
        />
        <div className="flex items-center justify-between gap-2 pt-1.5">
          <span className="px-1 text-[11px] text-fg-subtle">{MOD}{uiText('Enter to send')}</span>
          <Button variant="primary" icon={<Send className="size-3.5" />} disabled={!text.trim() || sending} onClick={() => void submit()}>
            {sending ? uiText('Sending\u2026') : uiText('Send')}
          </Button>
        </div>
      </div>
    </div>
  );
}
