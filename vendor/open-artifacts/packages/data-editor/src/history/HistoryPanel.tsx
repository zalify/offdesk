/**
 * The History panel's content: the versions by day (each earlier one with a
 * Restore that shows on hover or focus, and a note people who can edit write
 * under it), and one version's changes with line diffs and Restore. The version open here is shown on the page with today's
 * data. With shared drafts, the open draft heads the list (its own page shows
 * what publishing it would change) and discarded drafts sit among the
 * versions, each with Restore.
 */

import { uiFormat } from '../i18n/locale.ts';
import { ArrowLeft, Bot, ChevronRight, LoaderCircle, Pencil } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { announce } from '@openartifactsai/editor-kit';
import type { HistoryFileDiff, HistoryVersion } from '@openartifactsai/runtime';
import { Button, ConfirmDialog, IconButton, cn, diffHunks, diffLines, diffStats, groupVersions, isComposingKey, toast, type DiffHunk } from '@openartifactsai/ui';
import { useStyleEditor } from '../design/style.ts';
import { useEditFlow } from '../drafts/edit-flow.ts';
import { useDraftFlow } from '../drafts/flow.ts';
import { usePersonName } from '../drafts/people.ts';
import { discardFromHistory, restoreSharedDraft, seeShared, useSharedDraft } from '../drafts/shared-flow.ts';
import { useDocument } from '../state/document.ts';
import { useDrafts } from '../state/drafts.ts';
import {
  DISCARD_LABEL,
  OPEN_DRAFT_LABEL,
  PUBLISHED_LABEL,
  PUBLISHING_LABEL,
  RESTORE_DRAFT_LABEL,
  discardedDraftTitle,
  restoreDraftLabel,
} from '../drafts/words.ts';
import { isDraftForArtifact, planSharedPublish, type PastDraftHead } from '@openartifactsai/data-core';
import {
  ADD_NOTE_LABEL,
  AGENT_VERSION_LABEL,
  BACK_TO_VERSIONS_LABEL,
  CANCEL_NOTE_LABEL,
  CURRENT_VERSION_LABEL,
  EDIT_NOTE_LABEL,
  HISTORY_UNREADABLE_MESSAGE,
  IS_NOW_MESSAGE,
  NOTE_FAILED_MESSAGE,
  NOTE_REMOVED_MESSAGE,
  NOTE_SAVED_MESSAGE,
  NO_VERSIONS_MESSAGE,
  NO_VERSIONS_TITLE,
  RESTORED_MESSAGE,
  RESTORE_EARLIER_TITLE,
  RESTORE_LABEL,
  RESTORING_LABEL,
  SAVE_NOTE_LABEL,
  SAVING_NOTE_LABEL,
  SOMEONE_LABEL,
  TOO_MUCH_CHANGED_MESSAGE,
  VERSIONS_LABEL,
  VERSIONS_REMOVED_MESSAGE,
  addNoteLabel,
  VERSION_CHANGE_LABELS,
  VERSION_MARK_LABELS,
  datasetTitleOf,
  describeDataVersion,
  describeDraftChanges,
  describeVersionDiffChange,
  describeVersionRowLabel,
  editNoteLabel,
  formatVersionDay,
  formatVersionTime,
  hadPageBefore,
  historyPathOf,
  isPageFilePath,
  listDraftChanges,
  listVersionChanges,
  noteToSave,
  restoreEarlierDescription,
  restoreVersionLabel,
  versionByline,
  versionChangeName,
  versionDayLabel,
  versionDiffSides,
  versionWho,
  versionsWereRemoved,
  type DraftChange,
  type VersionChange,
} from './describe.ts';
import { historyCapability, keepTypedNote, openDraftPage, openVersion, restoreVersion, restoreVersionNow, setVersionNote, useVersionHistory } from './store.ts';

/** Lines of context around a change. */
const DIFF_CONTEXT_LINES = 2;

function Who({ version, who }: { version: HistoryVersion; who: string }): ReactNode {
  if (who === '') return null;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[12px] text-chrome-muted">
      {version.author.kind === 'agent' ? (
        <Bot className="size-3.5 flex-none" aria-hidden="true" />
      ) : (
        <span aria-hidden="true" className="flex size-4 flex-none items-center justify-center rounded-full bg-chrome-hover text-[9px] font-semibold uppercase text-chrome-fg">
          {who.slice(0, 1)}
        </span>
      )}
      <span className="truncate" title={who}>
        {version.author.kind === 'agent' ? AGENT_VERSION_LABEL : who}
      </span>
    </span>
  );
}

/**
 * Restoring from the list waits while something else holds the page: hand edits, unsaved style changes, a draft
 * being saved, or the agent's turn on the draft held here. (A version's own page still offers Restore.)
 */
function useRestoreHeld(): boolean {
  const editing = useEditFlow((state) => state.phase !== 'off');
  const styling = useStyleEditor((state) => state.pending !== null);
  const saving = useDraftFlow((state) => state.saving);
  const waiting = useDraftFlow((state) => state.view.waiting);
  const publishing = useSharedDraft((state) => state.publishing !== null);
  return editing || styling || saving || waiting || publishing;
}

/** How far ahead of this clock a draft's change time may be and still be told (clocks differ), ms. */
const DRAFT_WHEN_MS = 600_000;

/** Who changed the shared draft: the first editor's name, with the agent when it did too ("" for no one). */
function useDraftWho(editors: readonly string[] | undefined, agent: boolean | undefined): string {
  const first = editors?.[0] ?? '';
  const name = usePersonName(first);
  if (first === '') return agent === true ? AGENT_VERSION_LABEL : '';
  const who = name || SOMEONE_LABEL;
  return agent === true ? `${who} + ${AGENT_VERSION_LABEL}` : who;
}

/** Opens the shared draft's own page and puts the draft on the page. */
function openSharedDraft(): void {
  openDraftPage(true);
  seeShared(true);
}

/** The shared draft's row at the top of the list: when it last changed, who changed it, and Discard on hover. */
function OpenDraftRow({ now }: { now: number }): ReactNode {
  const head = useSharedDraft((state) => state.view.head);
  const publishing = useSharedDraft((state) => state.publishing !== null);
  const looks = useSharedDraft((state) => state.looks);
  const who = useDraftWho(head?.editors, head?.agent);
  if (head === null) return null;
  const changed = head.changed !== undefined && head.changed <= now + DRAFT_WHEN_MS ? formatVersionDay(head.changed, now) : null;
  const chip = publishing ? PUBLISHING_LABEL : changed !== null ? OPEN_DRAFT_LABEL : null;
  const label = changed === null ? describeVersionRowLabel(OPEN_DRAFT_LABEL, false, who) : who === '' ? uiFormat`${changed}, draft` : uiFormat`${changed}, draft, ${who}`;
  return (
    <li className="group/version relative" data-open-draft="">
      <button
        type="button"
        data-row-main=""
        aria-label={label}
        onClick={() => (publishing ? undefined : openSharedDraft())}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start outline-none hover:bg-chrome-hover focus-visible:ring-2 focus-visible:ring-chrome-focus"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2 text-[13px] text-chrome-fg">
            {changed ?? OPEN_DRAFT_LABEL}
            {chip === null ? null : <span className="text-[11px] text-chrome-muted">{chip}</span>}
          </span>
          {who === '' ? null : <span className="truncate text-[12px] text-chrome-muted">{who}</span>}
        </span>
      </button>
      {publishing || looks ? null : (
        <Button size="sm" onClick={discardFromHistory} className={ROW_RESTORE_CLASS}>
          {DISCARD_LABEL}
        </Button>
      )}
    </li>
  );
}

/** A discarded draft's row, with Restore. */
function DiscardedDraftRow({ draft, now }: { draft: PastDraftHead; now: number }): ReactNode {
  const name = usePersonName(draft.by) || SOMEONE_LABEL;
  const restoring = useSharedDraft((state) => state.restoringIds.has(draft.id));
  const when = formatVersionDay(draft.at, now);
  return (
    <li className="relative flex items-center gap-2 px-2 py-1.5" data-draft={draft.id}>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[13px] text-chrome-fg">{when}</span>
        <span className="truncate text-[12px] text-chrome-muted" title={name}>
          {discardedDraftTitle(name)}
        </span>
      </span>
      <Button size="sm" aria-label={restoreDraftLabel(when)} aria-busy={restoring || undefined} disabled={restoring} onClick={() => void restoreSharedDraft(draft)}>
        {restoring ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : null}
        {restoring ? RESTORING_LABEL : RESTORE_DRAFT_LABEL}
      </Button>
    </li>
  );
}

/** The discarded drafts History lists (to people who can edit), newest first. */
function useDiscardedDrafts(): PastDraftHead[] {
  const heads = useDrafts((state) => state.heads);
  const on = useSharedDraft((state) => state.on);
  return useMemo(
    () =>
      on
        ? heads
            .filter((head): head is PastDraftHead => head.kind === 'past' && head.what === 'discarded' && isDraftForArtifact(head, null))
            .sort((left, right) => right.at - left.at)
        : [],
    [heads, on],
  );
}

/** Shown while the row is hovered, holds focus or is busy. Invisible, it still takes focus, so the keyboard reaches it. */
const SHOWN_ON_ROW_HOVER = cn(
  'opacity-0 pointer-events-none',
  'group-hover/version:opacity-100 group-hover/version:pointer-events-auto',
  'group-focus-within/version:opacity-100 group-focus-within/version:pointer-events-auto',
  'aria-busy:opacity-100 aria-busy:pointer-events-auto',
);
/** On a touch screen, where nothing is hovered. */
const SHOWN_ON_TOUCH = cn(
  '[@media(hover:none)]:opacity-100 [@media(hover:none)]:pointer-events-auto',
  '[@media(pointer:coarse)]:opacity-100 [@media(pointer:coarse)]:pointer-events-auto',
);
const HIDDEN_ON_TOUCH = '[@media(hover:none)]:hidden [@media(pointer:coarse)]:hidden';

/**
 * A row's Restore (and a draft row's Discard): shown on a precise pointer only, never on touch, where the version's
 * own page has Restore.
 */
const ROW_RESTORE_CLASS = cn('absolute end-2 top-1/2 -translate-y-1/2', SHOWN_ON_ROW_HOVER, HIDDEN_ON_TOUCH);

/** Brings version `n` back from its row, staying on the list; a toast says how it went. */
async function restoreFromList(n: number): Promise<void> {
  seeShared(false);
  const problem = await restoreVersionNow(n);
  toast.add(problem === null ? { title: RESTORED_MESSAGE } : { title: problem, type: 'error', timeout: 10_000 });
}

/** A note's text, keeping its line breaks, with what follows it (its edit button) at the end of its last line. */
function VersionNote({ note, after }: { note: string; after?: ReactNode }): ReactNode {
  return (
    <p dir="auto" className="whitespace-pre-wrap break-words text-[12px] leading-[18px] text-chrome-muted">
      <span className={after === undefined ? undefined : 'pe-7'}>{note}</span>
      {after}
    </p>
  );
}

/** The tallest a note field grows before it scrolls, px (12rem). */
const NOTE_FIELD_MAX_PX = 192;

/** A field that grows with its text, up to {@link NOTE_FIELD_MAX_PX}; the caret starts at the end. */
function NoteField({ value, label, readOnly, focus, onChange }: { value: string; label: string; readOnly: boolean; focus: boolean; onChange(value: string): void }): ReactNode {
  const field = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const element = field.current;
    if (element === null) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight + element.offsetHeight - element.clientHeight, NOTE_FIELD_MAX_PX)}px`;
  }, [value]);
  return (
    <textarea
      ref={field}
      rows={2}
      autoFocus={focus}
      aria-label={label}
      placeholder={ADD_NOTE_LABEL}
      value={value}
      readOnly={readOnly}
      onChange={(event) => onChange(event.target.value)}
      onFocus={(event) => event.target.setSelectionRange(event.target.value.length, event.target.value.length)}
      style={{ maxHeight: NOTE_FIELD_MAX_PX }}
      className="w-full resize-none overflow-y-auto rounded-control border border-chrome-line bg-transparent px-2 py-1.5 text-[12px] leading-[18px] text-chrome-fg outline-none placeholder:text-chrome-muted focus-visible:ring-2 focus-visible:ring-chrome-focus"
    />
  );
}

/**
 * A version's note field, under its row: Save writes it (an empty note removes it), Cancel or Escape closes it
 * unchanged. A note that did not save stays open, with a toast. What is typed is kept until the field closes, so
 * the field comes back with it (and without taking the focus) after the list redraws.
 */
function NoteEditor({ version, onDone }: { version: HistoryVersion; onDone(): void }): ReactNode {
  const [typed] = useState(() => useVersionHistory.getState().typedNotes.get(version.n));
  const [text, setText] = useState(typed ?? version.note ?? '');
  const type = (next: string): void => {
    setText(next);
    keepTypedNote(version.n, next);
  };
  const [saving, setSaving] = useState(false);
  const label = version.note === undefined ? ADD_NOTE_LABEL : EDIT_NOTE_LABEL;
  const save = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (saving) return;
    const note = noteToSave(text, version.note);
    if (note === null) return onDone();
    setSaving(true);
    void setVersionNote(version.n, note).then((saved) => {
      setSaving(false);
      if (!saved) return void toast.add({ title: NOTE_FAILED_MESSAGE, type: 'error' });
      announce(note === '' ? NOTE_REMOVED_MESSAGE : NOTE_SAVED_MESSAGE);
      onDone();
    });
  };
  return (
    <div
      className="col-start-1 row-start-2 -mt-1 px-2 pb-2.5"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || isComposingKey(event.nativeEvent)) return;
        event.preventDefault();
        event.stopPropagation();
        if (!saving) onDone();
      }}
    >
      <form className="flex flex-col gap-1.5" onSubmit={save}>
        <NoteField value={text} label={label} readOnly={saving} focus={typed === undefined} onChange={type} />
        <div role="group" aria-label={label} className="flex gap-1">
          <Button type="submit" variant="primary" size="sm" aria-busy={saving || undefined} aria-disabled={saving || undefined}>
            {saving ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : null}
            {saving ? SAVING_NOTE_LABEL : SAVE_NOTE_LABEL}
          </Button>
          <Button variant="ghost" size="sm" disabled={saving} onClick={onDone}>
            {CANCEL_NOTE_LABEL}
          </Button>
        </div>
      </form>
    </div>
  );
}

function VersionRow({ version, now, held }: { version: HistoryVersion; now: number; held: boolean }): ReactNode {
  const at = Date.parse(version.at);
  const when = formatVersionDay(at, now);
  const who = versionWho(version.author);
  const current = version.current === true;
  const draftWaits = useSharedDraft((state) => state.view.ready);
  const canRestore = useVersionHistory((state) => state.canRestore);
  const restoring = useVersionHistory((state) => state.restoring);
  const busy = useVersionHistory((state) => state.restoringN === version.n);
  const offered = canRestore && !current && !held;
  const [confirming, setConfirming] = useState(false);
  const confirmed = useRef(false);
  const rowButton = useRef<HTMLButtonElement | null>(null);
  const restoreButton = useRef<HTMLButtonElement | null>(null);
  const [editingNote, setEditingNote] = useState(() => useVersionHistory.getState().typedNotes.has(version.n));
  const noteButton = useRef<HTMLButtonElement | null>(null);
  const noteWasOpen = useRef(false);
  // The note field went away with the focus in it, which leaves the focus nowhere: it goes to the row's pencil.
  useEffect(() => {
    if (editingNote) {
      noteWasOpen.current = true;
      return;
    }
    if (!noteWasOpen.current) return;
    noteWasOpen.current = false;
    const nowhere = document.activeElement === null || document.activeElement === document.body;
    if (nowhere && document.hasFocus()) noteButton.current?.focus();
  }, [editingNote]);
  const closeNote = (): void => {
    keepTypedNote(version.n, null);
    setEditingNote(false);
  };
  // Something took hold of the page while the question was open: it goes away unanswered.
  if (confirming && !offered) setConfirming(false);
  return (
    <li className="group/version relative grid">
      <button
        ref={rowButton}
        type="button"
        data-version={version.n}
        data-row-main=""
        aria-label={describeVersionRowLabel(when, current, who)}
        onClick={() => {
          // The artifact as it is now: the published one, not the draft.
          if (current) seeShared(false);
          openVersion(version.n);
        }}
        className="col-start-1 row-start-1 flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-start outline-none hover:bg-chrome-hover focus-visible:ring-2 focus-visible:ring-chrome-focus"
      >
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2 text-[13px] text-chrome-fg">
            {formatVersionTime(at)}
            {current ? <span className="text-[11px] text-chrome-muted">{draftWaits ? PUBLISHED_LABEL : CURRENT_VERSION_LABEL}</span> : null}
          </span>
          <Who version={version} who={who} />
        </span>
        <ChevronRight className="size-3.5 flex-none text-chrome-muted" aria-hidden="true" />
      </button>
      <span className="pointer-events-none col-start-1 row-start-1 me-2 flex items-center gap-1 self-center justify-self-end">
        {canRestore && version.note === undefined && !editingNote ? (
          <IconButton
            ref={noteButton}
            size="sm"
            label={ADD_NOTE_LABEL}
            aria-label={addNoteLabel(when)}
            data-version-note-add={version.n}
            icon={<Pencil className="size-3.5" aria-hidden="true" />}
            onClick={() => setEditingNote(true)}
            className={cn(SHOWN_ON_ROW_HOVER, SHOWN_ON_TOUCH)}
          />
        ) : null}
        {offered || busy ? (
          <Button
            ref={restoreButton}
            size="sm"
            data-version-restore={version.n}
            aria-label={restoreVersionLabel(when)}
            aria-busy={busy || undefined}
            disabled={restoring}
            onClick={() => setConfirming(true)}
            className={cn(SHOWN_ON_ROW_HOVER, HIDDEN_ON_TOUCH)}
          >
            {busy ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : null}
            {busy ? RESTORING_LABEL : RESTORE_LABEL}
          </Button>
        ) : null}
      </span>
      {editingNote ? (
        <NoteEditor version={version} onDone={closeNote} />
      ) : version.note !== undefined ? (
        <div className="pointer-events-none col-start-1 row-start-2 -mt-1 px-2 pb-2.5" data-version-note={version.n}>
          <VersionNote
            note={version.note}
            after={
              canRestore ? (
                <IconButton
                  ref={noteButton}
                  size="sm"
                  label={EDIT_NOTE_LABEL}
                  aria-label={editNoteLabel(when)}
                  icon={<Pencil className="size-3.5" aria-hidden="true" />}
                  onClick={() => setEditingNote(true)}
                  className="pointer-events-auto -my-1 -ms-6 align-top opacity-0 group-hover/version:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 [@media(pointer:coarse)]:opacity-100"
                />
              ) : undefined
            }
          />
        </div>
      ) : null}
      <ConfirmDialog
        open={confirming && offered}
        onOpenChange={(open) => {
          if (open) confirmed.current = false;
          setConfirming(open);
        }}
        title={RESTORE_EARLIER_TITLE}
        description={restoreEarlierDescription(when)}
        confirmLabel={RESTORE_LABEL}
        initialFocus="cancel"
        finalFocus={() => (confirmed.current ? rowButton.current : restoreButton.current)}
        onConfirm={() => {
          confirmed.current = true;
          void restoreFromList(version.n);
        }}
      />
    </li>
  );
}

function VersionList({ versions, now }: { versions: readonly HistoryVersion[]; now: number }): ReactNode {
  const days = useMemo(() => groupVersions(versions), [versions]);
  const held = useRestoreHeld();
  const draftOpen = useSharedDraft((state) => state.view.ready);
  const discarded = useDiscardedDrafts();
  const none = versions.length === 0 || (versions.length === 1 && versions[0]!.current === true);
  // Each discarded draft goes before the first version older than it; what is left goes at the end.
  const left = [...discarded];
  const discardedSince = (at: number): ReactNode[] => {
    const older = left.findIndex((draft) => draft.at < at);
    return left.splice(0, older < 0 ? left.length : older).map((draft) => <DiscardedDraftRow key={draft.id} draft={draft} now={now} />);
  };
  if (none && !draftOpen && discarded.length === 0)
    return (
      <div role="note" className="flex flex-col gap-1 p-4">
        <p className="text-[13px] font-medium text-chrome-fg">{NO_VERSIONS_TITLE}</p>
        <p className="text-[12px] text-chrome-muted">{NO_VERSIONS_MESSAGE}</p>
      </div>
    );
  return (
    <>
      <div aria-label={VERSIONS_LABEL} role="list" className="flex flex-col gap-3 p-2">
        {draftOpen ? (
          <ul role="listitem" className="flex flex-col">
            <OpenDraftRow now={now} />
          </ul>
        ) : null}
        {days.map((day, index) => (
          <section key={day.key} role="listitem" aria-label={versionDayLabel(day.date.getTime(), now)} className="flex flex-col">
            <h4 className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-chrome-muted">{versionDayLabel(day.date.getTime(), now)}</h4>
            <ul className="flex flex-col">
              {day.runs.flatMap((run) =>
                run.versions.flatMap((version) => [...discardedSince(Date.parse(version.at)), <VersionRow key={version.n} version={version} now={now} held={held} />]),
              )}
              {index === days.length - 1 ? discardedSince(-Infinity) : null}
            </ul>
          </section>
        ))}
        {days.length === 0 && left.length > 0 ? <ul className="flex flex-col">{discardedSince(-Infinity)}</ul> : null}
      </div>
      {versionsWereRemoved(versions) ? <p className="px-4 pb-4 text-[11px] text-chrome-muted">{VERSIONS_REMOVED_MESSAGE}</p> : null}
    </>
  );
}

function DiffLines({ hunks }: { hunks: readonly DiffHunk[] }): ReactNode {
  return (
    <>
      {hunks.map((hunk, index) => (
        <pre key={index} className="overflow-x-auto rounded-md border border-chrome-line font-mono text-[11px] leading-[17px]">
          {hunk.lines.map((line, lineIndex) => {
            const mark = line.op === ' ' ? null : line.op;
            return (
              <span
                key={lineIndex}
                className={cn('block min-w-max whitespace-pre px-2', mark === '+' && 'bg-success/10', mark === '-' && 'bg-danger/10', mark === null && 'text-chrome-muted')}
              >
                {mark !== null ? (
                  <span className={cn('inline-block w-3 select-none', mark === '+' ? 'text-success' : 'text-danger')}>
                    <span aria-hidden="true">{mark === '+' ? '+' : '−'}</span>
                    <span className="sr-only">{VERSION_MARK_LABELS[mark]}</span>
                  </span>
                ) : (
                  <span className="inline-block w-3" />
                )}
                {line.text + '\n'}
              </span>
            );
          })}
        </pre>
      ))}
    </>
  );
}

/** One changed document: its line diff, folded under a tally for page files. */
function ChangeDiff({ change, name, diff }: { change: VersionChange; name: string; diff: HistoryFileDiff | undefined }): ReactNode {
  const hunks = useMemo(() => {
    if (diff === undefined || diff.binary === true || diff.tooLarge === true) return null;
    const [was, now] = versionDiffSides(change.path, diff.before, diff.after);
    return diffHunks(diffLines(was, now), DIFF_CONTEXT_LINES);
  }, [change.path, diff]);
  const body =
    diff === undefined ? null : hunks === null ? (
      <p className="text-[12px] text-chrome-muted">{TOO_MUCH_CHANGED_MESSAGE}</p>
    ) : (
      <DiffLines hunks={hunks} />
    );
  if (!isPageFilePath(change.path))
    return (
      <section aria-label={name} className="flex flex-col gap-1.5">
        <h4 className="flex items-center justify-between gap-2 text-[12px] text-chrome-muted">
          <span className="truncate">{name}</span>
          {change.kind === 'edited' ? null : <span>{VERSION_CHANGE_LABELS[change.kind]}</span>}
        </h4>
        {body}
      </section>
    );
  const tally = hunks === null ? null : diffStats(hunks.flatMap((hunk) => hunk.lines));
  return (
    <details aria-label={name} className="group flex flex-col gap-1.5">
      <summary
        aria-label={describeVersionDiffChange(name, change.kind, tally)}
        className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-md text-[12px] text-chrome-muted outline-none focus-visible:ring-2 focus-visible:ring-chrome-focus [&::-webkit-details-marker]:hidden"
      >
        <span className="flex min-w-0 items-center gap-1">
          <ChevronRight className="size-3 flex-none transition-transform group-open:rotate-90" aria-hidden="true" />
          <span className="truncate">{name}</span>
        </span>
        <span aria-hidden="true" className="flex gap-1.5">
          {VERSION_CHANGE_LABELS[change.kind]}
          {tally !== null && tally.added > 0 ? <span className="text-success">+{tally.added}</span> : null}
          {tally !== null && tally.removed > 0 ? <span className="text-danger">−{tally.removed}</span> : null}
        </span>
      </summary>
      <div className="mt-1.5 flex flex-col gap-1.5">{body}</div>
    </details>
  );
}

interface VersionReads {
  diffs: Map<string, HistoryFileDiff>;
  pageBefore: boolean | undefined;
}

/** Reads each change's before and after, and what the dashboard held before the version. */
function useVersionReads(version: HistoryVersion, changes: readonly VersionChange[]): VersionReads | null {
  const [reads, setReads] = useState<VersionReads | null>(null);
  useEffect(() => {
    const history = historyCapability();
    if (history === null) return;
    let live = true;
    setReads(null);
    const diffs = Promise.all(
      changes.map((change) =>
        history.diff(version.n, historyPathOf(change.path)).then(
          (diff): [string, HistoryFileDiff] | null => [change.path, diff],
          () => null,
        ),
      ),
    );
    const files = history.files(version.n).then(
      (listing) => hadPageBefore(version, Object.keys(listing)),
      () => undefined,
    );
    void Promise.all([diffs, files]).then(([found, pageBefore]) => {
      if (live) setReads({ diffs: new Map(found.filter((entry): entry is [string, HistoryFileDiff] => entry !== null)), pageBefore });
    });
    return () => {
      live = false;
    };
  }, [version, changes]);
  return reads;
}

function VersionDetail({ version, versions, now }: { version: HistoryVersion; versions: readonly HistoryVersion[]; now: number }): ReactNode {
  const changes = useMemo(() => listVersionChanges(version), [version]);
  const reads = useVersionReads(version, changes);
  const canRestore = useVersionHistory((state) => state.canRestore);
  const restoring = useVersionHistory((state) => state.restoring);
  const problem = useVersionHistory((state) => state.problem);
  const titles = useMemo(() => {
    const found: Record<string, string> = {};
    for (const [path, diff] of reads?.diffs ?? []) {
      const title = datasetTitleOf(diff.after) || datasetTitleOf(diff.before);
      if (title !== '') found[path] = title;
    }
    return found;
  }, [reads]);
  const restored = version.restoredFrom === undefined ? undefined : versions.find((item) => item.n === version.restoredFrom);
  const oldest = versions[versions.length - 1]?.n === version.n;
  const description = describeDataVersion(version, {
    restoredAt: restored === undefined ? undefined : Date.parse(restored.at),
    pageBefore: reads?.pageBefore,
    titles,
    oldest,
    now,
  });
  const isNow = version.current === true;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        <div className="flex flex-col gap-0.5">
          <h3 className="text-[13px] font-medium text-chrome-fg">{formatVersionDay(Date.parse(version.at), now)}</h3>
          <p className="text-[13px] text-chrome-muted">{versionByline(versionWho(version.author), description)}</p>
          {version.note === undefined ? null : (
            <div className="mt-1">
              <VersionNote note={version.note} />
            </div>
          )}
        </div>
        {reads === null ? (
          <LoaderCircle className="size-4 animate-spin text-chrome-muted" aria-hidden="true" />
        ) : (
          changes.map((change) => <ChangeDiff key={change.path} change={change} name={versionChangeName(change, titles)} diff={reads.diffs.get(change.path)} />)
        )}
      </div>
      <div className="flex flex-col gap-2 border-t border-chrome-line p-3">
        {problem !== null || isNow ? (
          <p className="text-[12px] text-chrome-muted" role={problem !== null ? 'alert' : undefined}>
            {problem ?? IS_NOW_MESSAGE}
          </p>
        ) : null}
        {!isNow && canRestore ? (
          <Button variant="primary" className="self-end" disabled={restoring} aria-busy={restoring || undefined} onClick={() => void restoreVersion(version.n)}>
            {restoring ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : null}
            {restoring ? RESTORING_LABEL : RESTORE_LABEL}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** What publishing the shared draft would change, against the published documents. */
function useDraftChanges(): { changes: DraftChange[]; titles: Record<string, string>; pageBefore: boolean } {
  const docs = useSharedDraft((state) => state.view.docs);
  const live = useDocument((state) => state.documents);
  const content = useDocument((state) => state.content);
  return useMemo(() => {
    const changes = listDraftChanges(planSharedPublish(docs).write, live);
    const titles: Record<string, string> = {};
    for (const change of changes) {
      const title = datasetTitleOf(change.after) || datasetTitleOf(change.before);
      if (title !== '') titles[change.path] = title;
    }
    return { changes, titles, pageBefore: content.files.length > 0 };
  }, [docs, live, content]);
}

/** The shared draft's own page: when it last changed, who changed it, and what publishing it would change. */
function DraftDetail({ now }: { now: number }): ReactNode {
  const head = useSharedDraft((state) => state.view.head);
  const who = useDraftWho(head?.editors, head?.agent);
  const { changes, titles, pageBefore } = useDraftChanges();
  const changed = head?.changed !== undefined && head.changed <= now + DRAFT_WHEN_MS ? formatVersionDay(head.changed, now) : null;
  const title = describeDraftChanges(changes, { titles, pageBefore });
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        <div className="flex flex-col gap-0.5">
          <h3 className="flex items-baseline gap-2 text-[13px] font-medium text-chrome-fg">
            {changed ?? OPEN_DRAFT_LABEL}
            {changed === null ? null : <span className="text-[11px] font-normal text-chrome-muted">{OPEN_DRAFT_LABEL}</span>}
          </h3>
          <p className="text-[13px] text-chrome-muted">{versionByline(who, title)}</p>
        </div>
        {changes.map((change) => (
          <ChangeDiff
            key={change.path}
            change={change}
            name={versionChangeName(change, titles)}
            diff={{ path: historyPathOf(change.path), n: 0, op: change.kind === 'removed' ? 'deleted' : change.kind, before: change.before, after: change.after }}
          />
        ))}
      </div>
    </div>
  );
}

/** The panel's content; the toolbar or app owner frames it (title, close) and opens it with `toggleVersionHistory`. */
export function HistoryPanel(): ReactNode {
  const versions = useVersionHistory((state) => state.versions);
  const failed = useVersionHistory((state) => state.failed);
  const opened = useVersionHistory((state) => state.opened);
  const draftOpened = useVersionHistory((state) => state.draftOpened);
  const draftReady = useSharedDraft((state) => state.view.ready);
  const publishing = useSharedDraft((state) => state.publishing !== null);
  // The draft was published or discarded: its page goes back to the list.
  const draftGone = draftOpened && !draftReady && !publishing;
  useEffect(() => {
    if (draftGone) openDraftPage(false);
  }, [draftGone]);
  const now = Date.now();
  if (versions === null)
    return failed ? (
      <p className="p-4 text-[13px] text-chrome-muted">{HISTORY_UNREADABLE_MESSAGE}</p>
    ) : (
      <div className="flex justify-center p-4">
        <LoaderCircle className="size-4 animate-spin text-chrome-muted" aria-hidden="true" />
      </div>
    );
  const version = opened === null ? undefined : versions.find((item) => item.n === opened);
  const draftShown = draftOpened && draftReady;
  if (version === undefined && !draftShown) return <VersionList versions={versions} now={now} />;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-2 pt-2">
        <Button variant="ghost" size="sm" onClick={() => openVersion(null)}>
          <ArrowLeft className="size-3.5" aria-hidden="true" />
          {BACK_TO_VERSIONS_LABEL}
        </Button>
      </div>
      {version === undefined ? <DraftDetail now={now} /> : <VersionDetail key={version.n} version={version} versions={versions} now={now} />}
    </div>
  );
}
