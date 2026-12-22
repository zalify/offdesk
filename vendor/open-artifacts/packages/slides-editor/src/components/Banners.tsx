/**
 * Banners above the stage: why the deck is read-only, unsaved changes found
 * from an earlier visit, a slide changed elsewhere at the same time (mine /
 * theirs / keep both; independent edits merge automatically),
 * versions set aside by such a choice, a save made at the same moment that
 * replaced this tab's (compare / bring back), and a slide held read-only by
 * errors in its file.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { focusStage } from '../lib/focus-landing.ts';
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { create } from 'zustand';
import { AlertTriangle, Bot, Columns2, History, Info, Lock, RotateCcw, Undo2, X } from 'lucide-react';
import { newSlideId, serializeDeckIndex, slideNotShownParts } from '@openartifactsai/slides-core';
import { Button, Dialog, FieldTextArea, IconButton, cn, isComposingKey } from '@openartifactsai/ui';
import { deckOrder, isDirty, useDeck } from '../state/deck.ts';
import { useOrder } from '../state/outline.ts';
import { useView } from '../state/view.ts';
import { askAgentToFix, useAgent } from '../services/agent.ts';
import { useRecoveryState, changedSinceOffer, discardRecovery, outlineMoved, restoreRecovery, type RecoveryOffer } from '../services/recovery.ts';
import { retryNow, retryReads, schedule } from '../services/sync.ts';
import { useFeedback } from '../services/save-feedback.ts';
import { problemSummary, recoveryHint } from '../services/save-state.ts';
import { SlideThumb } from './SlideThumb.tsx';
import { landAfterDismissPress } from '../lib/focus-landing.ts';
import { offerWords } from '../lib/recovery-offer.ts';
import { fixPromptOwner } from '../lib/fix-prompt.ts';
import { ImportPanel, ImportSummaryDialog, useImportUi } from '../import/ImportPanel.tsx';

/** "Compare": this tab's overwritten version beside the slide as it is now. */
function CompareDialog({ position, onClose }: { position: number; onClose: () => void }): ReactNode {
  const item = useDeck((s) => s.kept[position]);
  const now = useDeck((s) => (item ? s.slides[item.id]?.slide : undefined));
  if (!item) return null;
  const bringBack = (): void => {
    useDeck.getState().bringBack(position);
    useView.getState().showSlide(item.id);
    schedule(0);
    onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={uiText('Compare versions')}
      description={uiText('Your version was replaced by a save made at the same moment.')}
      className="w-[min(52rem,calc(100vw-2rem))]"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {uiText('Keep current')}
          </Button>
          <Button variant="primary" icon={<RotateCcw className="size-3.5" />} onClick={bringBack} disabled={!now}>
            {uiText('Bring back yours')}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <figure className="flex flex-col gap-1.5">
          <figcaption className="text-xs text-fg-muted">{uiText('Yours')}</figcaption>
          <div className="overflow-hidden rounded-[4px] shadow-[0_0_0_1px_var(--chrome-line)]">
            <SlideThumb slide={item.slide} />
          </div>
        </figure>
        <figure className="flex flex-col gap-1.5">
          <figcaption className="text-xs text-fg-muted">{uiText('Current')}</figcaption>
          <div className="overflow-hidden rounded-[4px] shadow-[0_0_0_1px_var(--chrome-line)]">{now ? <SlideThumb slide={now} /> : <div className="aspect-video bg-surface-2" />}</div>
        </figure>
      </div>
    </Dialog>
  );
}

/** Unsaved changes found at boot, waiting for the person's choice; `changed`: listed slides that changed since it appeared. */
export const useRecoveryOffer = create<{ offer: RecoveryOffer | null; changed: readonly string[]; set(offer: RecoveryOffer | null): void; noteChanged(ids: readonly string[]): void }>()(
  (set, get) => ({
    offer: null,
    changed: [],
    set(offer) {
      set({ offer, changed: [] });
    },
    noteChanged(ids) {
      const known = get().changed;
      const added = ids.filter((id) => !known.includes(id));
      if (added.length) set({ changed: [...known, ...added] });
    },
  }),
);

interface BannerProps {
  tone: 'info' | 'warning' | 'danger';
  icon: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  onPointerDownCapture?: () => void;
}

/** One banner row. */
function Banner({ tone, icon, children, actions, onKeyDown, onPointerDownCapture }: BannerProps): ReactNode {
  return (
    <div
      onKeyDown={onKeyDown}
      onPointerDownCapture={onPointerDownCapture}
      role="status"
      className={cn(
        'flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b px-3 py-1.5 text-xs',
        tone === 'info' && 'border-line bg-surface-2 text-fg',
        tone === 'warning' && 'border-warning/30 bg-warning/10 text-fg',
        tone === 'danger' && 'border-danger/30 bg-danger/10 text-fg',
      )}
    >
      <span className={cn('shrink-0', tone === 'warning' && 'text-warning', tone === 'danger' && 'text-danger', tone === 'info' && 'text-fg-muted')}>{icon}</span>
      <span className="min-w-0 flex-1">{children}</span>
      {actions ? (
        // Most actions close the banner: the focus then goes to the page below, not back to the top.
        <span className="flex shrink-0 items-center gap-1" onClickCapture={(event) => landAfterDismissPress(event.nativeEvent, event.currentTarget)}>
          {actions}
        </span>
      ) : null}
    </div>
  );
}

/** "about 5 minutes ago" for a timestamp. */
function minutesAgo(at: number): string {
  const minutes = Math.round((Date.now() - at) / 60000);
  if (minutes < 1) return uiText('moments ago');
  if (minutes < 60) return minutes === 1 ? uiText('about 1 minute ago') : uiFormat`about ${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return hours === 1 ? uiText('about 1 hour ago') : uiFormat`about ${hours} hours ago`;
  return uiFormat`${Math.round(hours / 24)} days ago`;
}

/**
 * The offer to restore unsaved changes from an earlier visit. Dismissing it
 * (× or Escape) only hides it: the copy stays for the next visit. When a
 * listed slide changes while it waits, it warns that Restore replaces the
 * newer version.
 */
function RecoveryBanner({ offer, order }: { offer: RecoveryOffer; order: readonly string[] }): ReactNode {
  const slides = useDeck((s) => s.slides);
  const noted = useRecoveryOffer((s) => s.changed);
  const changedNow = changedSinceOffer(offer, { slides });
  const changedKey = changedNow.join('\n');
  useEffect(() => {
    if (changedKey) useRecoveryOffer.getState().noteChanged(changedKey.split('\n'));
  }, [changedKey]);
  const changed = new Set([...noted, ...changedNow]);
  const changedOutline = useDeck(s => !!offer.index && outlineMoved(offer, serializeDeckIndex(s.index)));
  const words = changedOutline ? {
    sentence: uiText('The slide order, sections or title changed. Restoring your unsaved changes will replace the newer outline.'),
    discard: uiText('Keep newer version'),
  } : offerWords(
    Object.keys(offer.slides).map((id) => ({ number: order.indexOf(id) + 1, changed: changed.has(id) })),
    offer.index !== undefined,
    minutesAgo(offer.at),
  );
  // The offer's words when a pointer last went down on it: a click counts only on the words it began on.
  const pressedOn = useRef<string | null>(null);
  const dismiss = (): void => {
    useRecoveryOffer.getState().set(null);
    focusStage();
  };
  const answer = (event: MouseEvent<HTMLButtonElement>, choice: () => void): void => {
    const began = pressedOn.current;
    pressedOn.current = null;
    if (event.detail >= 2 || (event.detail !== 0 && began !== words.sentence)) return;
    choice();
    focusStage();
  };
  return (
    <Banner
      tone="warning"
      icon={<History className="size-3.5" />}
      onPointerDownCapture={() => (pressedOn.current = words.sentence)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || isComposingKey(event.nativeEvent)) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) dismiss();
      }}
      actions={
        <>
          <Button
            size="sm"
            variant="primary"
            onClick={(event) =>
              answer(event, () => {
                if (!restoreRecovery(offer)) return;
                useRecoveryOffer.getState().set(null);
                schedule(0);
              })
            }
          >
            {uiText('Restore')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={(event) =>
              answer(event, () => {
                discardRecovery(offer);
                useRecoveryOffer.getState().set(null);
              })
            }
          >
            {words.discard}
          </Button>
          <IconButton size="sm" label={uiText('Dismiss')} noTooltip icon={<X className="size-3.5" />} onClick={(event) => answer(event, () => useRecoveryOffer.getState().set(null))} />
        </>
      }
    >
      {words.sentence}
    </Banner>
  );
}

/**
 * A slide held read-only by errors in its file, with "Ask the agent to fix".
 * When the request cannot be sent, it is shown for the person to copy.
 */
function HeldBanner({ slideId, held, agentName }: { slideId: string; held: string; agentName: string | null }): ReactNode {
  const [unsent, setUnsent] = useState<string | null>(null);
  // A click into the field selects everything; its mouseup would put the caret down instead.
  const selectedByFocus = useRef(false);
  return (
    <>
      <Banner
        tone="warning"
        icon={<AlertTriangle className="size-3.5" />}
        actions={
          agentName !== null ? (
            <Button size="sm" variant="ghost" icon={<Bot className="size-3.5" />} onClick={() => void askAgentToFix([slideId]).then(setUnsent)}>
              {uiFormat`Ask ${agentName} to fix`}
            </Button>
          ) : null
        }
      >
        {uiText('This slide\'s file has errors, so it\'s read-only here:')} {held}
      </Banner>
      {unsent !== null ? (
        <div className="shrink-0 border-b border-warning/30 bg-warning/5 px-3 py-2">
          <FieldTextArea
            label={uiText('Copy this and paste it to the agent:')}
            readOnly
            autosize
            size="xs"
            value={unsent}
            className="max-h-32 font-mono"
            onFocus={(event) => {
              event.currentTarget.select();
              selectedByFocus.current = true;
            }}
            onMouseUp={(event) => {
              if (selectedByFocus.current) event.preventDefault();
              selectedByFocus.current = false;
            }}
          />
        </div>
      ) : null}
    </>
  );
}

/** The banners. */
export function Banners(): ReactNode {
  const readOnly = useDeck((s) => s.readOnly);
  const status = useDeck((s) => s.status);
  const dirty = useDeck(isDirty);
  const save = useDeck((s) => s.save);
  const { problem, read, waiting } = useFeedback();
  const persisted = useRecoveryState(s => s.persisted);
  const indexError = useDeck((s) => s.indexError);
  const kept = useDeck((s) => s.kept);
  const current = useView((s) => s.current);
  const entry = useDeck((s) => (current ? s.slides[current] : undefined));
  const conflicts = useDeck((s) => s.slides);
  const importing = useDeck((s) => s.index.importing);
  const importingNow = useImportUi(s => s.stage !== null);
  const offer = useRecoveryOffer((s) => s.offer);
  const agent = useAgent((s) => s.status);
  const order = useOrder();
  const [comparing, setComparing] = useState<number | null>(null);
  if (status !== 'ready') return null;

  const conflicted = Object.keys(conflicts).filter((id) => conflicts[id]!.conflict);
  const out: ReactNode[] = [];

  if (readOnly) {
    out.push(
      <Banner key="ro" tone={indexError || dirty ? 'warning' : 'info'} icon={<Lock className="size-3.5" />}>
        {indexError
          ? /newer/i.test(indexError)
            ? uiText('This presentation was saved by a newer version of Slides and opens read-only here. Reload with an updated editor.')
            : uiFormat`Saving is paused. Fix the outline to resume editing. ${indexError}`
          : uiText("View only. You don't have permission to edit this presentation.")}
        {dirty && ` ${recoveryHint(persisted)}`}
      </Banner>,
    );
  } else if (dirty && save === 'offline' && problem) {
    out.push(
      <Banner key="save" tone="warning" icon={<AlertTriangle className="size-3.5" />}
        actions={<Button size="sm" variant="ghost" onClick={retryNow}>{uiText('Retry save')}</Button>}>
        {problemSummary(problem)} {recoveryHint(persisted)}
      </Banner>,
    );
  } else if (waiting && dirty) {
    out.push(<Banner key="waiting" tone="info" icon={<History className="size-3.5" />}>{uiText('Your changes are waiting to save.')}</Banner>);
  }

  if (read) {
    out.push(
      <Banner key="loading" tone={read === 'busy' ? 'info' : 'warning'} icon={<History className="size-3.5" />}
        actions={read === 'failed' ? <Button size="sm" variant="ghost" onClick={retryReads}>{uiText('Retry loading')}</Button> : null}>
        {read === 'busy' ? uiText('Loading recent changes\u2026') : uiText('Could not load recent changes. Showing the last available version.')}
      </Banner>,
    );
  }

  const large = order.flatMap((id, i) => conflicts[id]?.savedTooLarge ? [i + 1] : []);
  if (large.length) {
    out.push(
      <Banner key="large" tone="warning" icon={<AlertTriangle className="size-3.5" />}>
        {large.length === 1 ? uiFormat`Slide ${large[0]} was saved but exceeds 1 MB.` : uiFormat`Slides ${large.join(', ')} were saved but exceed 1 MB each.`}
        {' '}{uiText('The editor cannot display files this large after reload. Reduce image sizes or split the content across slides.')}
      </Banner>,
    );
  }

  if (offer && !readOnly) out.push(<RecoveryBanner key="recovery" offer={offer} order={order} />);

  for (const id of conflicted) {
    const conflict = conflicts[id]!.conflict!;
    const n = order.indexOf(id) + 1;
    const resolve = (choice: 'mine' | 'theirs' | 'copy'): void => {
      const state = useDeck.getState();
      const copyId = choice === 'copy' ? newSlideId(new Set([...Object.keys(state.slides), ...Object.keys(state.trash)])) : undefined;
      state.resolveConflict(id, choice, copyId);
      if (copyId) useView.getState().showSlide(copyId);
      schedule(0);
    };
    out.push(
      <Banner
        key={`conflict-${id}`}
        tone="danger"
        icon={<AlertTriangle className="size-3.5" />}
        actions={
          conflict.reason === 'deleted' ? (
            <>
              <Button size="sm" variant="primary" onClick={() => resolve('mine')}>
                {uiText('Keep my version')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => resolve('theirs')}>
                {uiText('Delete it')}
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="primary" onClick={() => resolve('mine')}>
                {uiText('Use mine')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => resolve('theirs')}>
                {uiText('Use theirs')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => resolve('copy')}>
                {uiText('Save mine as a copy')}
              </Button>
            </>
          )
        }
      >
        {conflict.reason === 'deleted'
          ? uiFormat`Slide ${n} was deleted elsewhere while you were editing it.`
          : uiFormat`Slide ${n} was changed elsewhere at the same time as you. Choose which version to keep.`}
        {id !== current ? (
          <button type="button" className="ml-1 text-accent hover:underline" onClick={() => useView.getState().showSlide(id)}>
            {uiText('Show it')}
          </button>
        ) : null}
      </Banner>,
    );
  }

  kept.slice(0, 3).forEach((item, position) => {
    const n = Math.max(1, deckOrder(useDeck.getState()).indexOf(item.id) + 1);
    if (item.reason === 'overwritten') {
      out.push(
        <Banner
          key={`kept-${item.at}-${item.id}`}
          tone="warning"
          icon={<Undo2 className="size-3.5" />}
          actions={
            <>
              <Button size="sm" variant="ghost" icon={<Columns2 className="size-3.5" />} onClick={() => setComparing(position)}>
                {uiText('Compare')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon={<RotateCcw className="size-3.5" />}
                disabled={readOnly}
                onClick={() => {
                  useDeck.getState().bringBack(position);
                  useView.getState().showSlide(item.id);
                  schedule(0);
                }}
              >
                {uiText('Bring back')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => useDeck.getState().dismissKept(position)}>
                {uiText('Dismiss')}
              </Button>
            </>
          }
        >
          {uiText('A save made at the same moment replaced your changes to slide')} {n}.
        </Banner>,
      );
      return;
    }
    out.push(
      <Banner
        key={`kept-${item.at}-${item.id}`}
        tone="info"
        icon={<Undo2 className="size-3.5" />}
        actions={
          <>
            <Button
              size="sm"
              variant="ghost"
              icon={<RotateCcw className="size-3.5" />}
              onClick={() => {
                const state = useDeck.getState();
                const newId = newSlideId(new Set([...Object.keys(state.slides), ...Object.keys(state.trash)]));
                state.restoreKept(position, newId);
                useView.getState().showSlide(newId);
                schedule(0);
              }}
            >
              {uiText('Restore as new slide')}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => useDeck.getState().dismissKept(position)}>
              {uiText('Dismiss')}
            </Button>
          </>
        }
      >
        {item.reason === 'mine-chosen'
          ? uiFormat`The other version of slide ${n} was set aside.`
          : uiFormat`Your version of slide ${n} was set aside.`}
      </Banner>,
    );
  });

  if (entry?.held && current) {
    // Keyed by the slide and its errors: a request shown for copying goes when either changes.
    out.push(<HeldBanner key={`held-${fixPromptOwner(current, entry)}`} slideId={current} held={entry.held} agentName={agent.available && !readOnly ? agent.name : null} />);
  }

  if (entry && !entry.held && slideNotShownParts(entry.slide).length > 0) {
    out.push(
      <Banner key={`not-shown-${current}`} tone="info" icon={<Info className="size-3.5" />}>
        {uiText('Part of this slide can\u2019t be shown, but it\u2019s still saved.')}
      </Banner>,
    );
  }

  if (importing && !readOnly) {
    out.push(
      <Banner
        key="importing"
        tone="info"
        icon={<Info className="size-3.5" />}
        actions={<ImportPanel resume />}
      >
        {importingNow ? uiText('Adding slides\u2026') : uiText('This import didn\u2019t finish. Choose the same file to import the rest.')}
      </Banner>,
    );
  }

  if (!out.length) return <ImportSummaryDialog />;
  return (
    <div className="flex shrink-0 flex-col">
      {out}
      {comparing !== null ? <CompareDialog position={comparing} onClose={() => setComparing(null)} /> : null}
      <ImportSummaryDialog />
    </div>
  );
}
