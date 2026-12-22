/** Overview / What's new panel: who changed what, mentions & replies, and on-demand change recap. */
import { changesSinceVisit, lastVisit } from './Activity.tsx';
import { announce } from '@openartifactsai/editor-kit';
import type { DocVersion } from '@openartifactsai/runtime/doc-api';
import { Button } from '@openartifactsai/ui';
import { CheckCircle2, LoaderCircle, MessageSquare, Sparkles, Users } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { maybeSession } from '../app/session.ts';
import { revealThread } from '../comments/actions.ts';
import { docComments, myName, useThreads } from '../comments/store.ts';
import { loadHistory } from '../history/data.ts';
import { useVersionHistory } from '../history/store.ts';
import {
  readOverviewPrefs,
  summarizeOverview,
  writeOverviewAutoOpen,
  writeOverviewSummarizeOnOpen,
} from './overview.ts';
import { ask, requestFailure } from './requests.ts';
import { closeWork } from './store.ts';

const EMPTY_VERSIONS: readonly DocVersion[] = [];

export function OverviewPanel({ tab }: { tab: string }): ReactNode {
  const threads = useThreads(state => state.threads);
  const versions = useVersionHistory(state => (state.tab === tab && state.versions ? state.versions : EMPTY_VERSIONS));
  const [prefs, setPrefs] = useState(readOverviewPrefs);
  const [recap, setRecap] = useState<string[] | null>(null);
  const [recapBusy, setRecapBusy] = useState(false);
  const [recapError, setRecapError] = useState('');
  const since = lastVisit(tab);
  const pending = useRef<AbortController | null>(null);
  const canSample = !!maybeSession()?.sample;

  useEffect(() => {
    void loadHistory(tab);
  }, [tab]);

  const summary = useMemo(
    () =>
      summarizeOverview(
        threads,
        versions,
        myName() ?? '',
        tab,
        thread => docComments.anchorOf(thread).tab,
        since?.at,
      ),
    [threads, versions, tab, since],
  );

  const runRecap = async () => {
    const sample = maybeSession()?.sample;
    if (!sample || !since || pending.current) return;
    setRecapBusy(true);
    setRecapError('');
    const ctrl = new AbortController();
    pending.current = ctrl;
    try {
      const edits = await changesSinceVisit(tab, since);
      if (ctrl.signal.aborted) return;
      const comments = threads
        .filter(thread => (docComments.anchorOf(thread).tab ?? tab) === tab)
        .flatMap(thread => thread.messages.filter(message => Date.parse(message.editedAt ?? message.at) > since.at))
        .map(message => ({ author: message.author.name, text: message.text }));
      if (!edits.length && !comments.length) {
        setRecap([]);
        return;
      }
      const answer = await ask(sample, 'summary', {
        tab: JSON.stringify({ edits, comments }),
        request: 'Summarize changes and new comments since the last visit. Distinguish edits from discussion.',
      }, ctrl.signal);
      if (ctrl.signal.aborted) return;
      if ('notes' in answer) {
        setRecap(answer.notes.map(n => (n.title ? `${n.title}: ${n.text}` : n.text)));
        announce('Recap ready');
      }
    } catch (err) {
      if (!ctrl.signal.aborted) setRecapError(requestFailure(err));
    } finally {
      if (pending.current === ctrl) {
        pending.current = null;
        setRecapBusy(false);
      }
    }
  };

  useEffect(() => {
    if (prefs.summarizeOnOpen && canSample && recap === null && !recapBusy) {
      void runRecap();
    }
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  const waitingTotal = summary.waitingInTab.length;

  return (
    <div className="flex flex-col gap-4" data-testid="overview-panel">
      {summary.caughtUp ? (
        <div className="flex items-center gap-2 rounded-lg border border-chrome-line bg-chrome-hover/40 p-3 text-chrome-muted">
          <CheckCircle2 className="size-4 shrink-0 text-chrome-accent" />
          <span>All caught up</span>
        </div>
      ) : (
        <div className="text-xs font-medium text-chrome-muted">
          {waitingTotal > 0
            ? `${waitingTotal} ${waitingTotal === 1 ? 'thing' : 'things'} waiting for you`
            : 'Nothing waiting for you in this tab'}
          {summary.assignedCount > 0 ? ` \u00b7 ${summary.assignedCount} assigned to you` : ''}
        </div>
      )}

      {canSample && since ? (
        <section className="space-y-2 rounded-lg border border-chrome-line p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 font-semibold">
              <Sparkles className="size-3.5 text-chrome-accent" />
              Recap changes
            </h3>
            <Button size="sm" disabled={recapBusy} onClick={() => void runRecap()}>
              {recapBusy ? (
                <>
                  <LoaderCircle className="mr-1 size-3.5 animate-spin" />
                  Summarizing\u2026
                </>
              ) : recap ? (
                'Refresh'
              ) : (
                'Recap changes'
              )}
            </Button>
          </div>
          {recapError ? <p className="text-xs text-danger" role="alert">{recapError}</p> : null}
          {recap && recap.length > 0 ? (
            <ul className="list-disc space-y-1 pl-4 text-xs text-chrome-fg">
              {recap.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          ) : recap ? (
            <p className="text-xs text-chrome-muted">No notable changes to recap.</p>
          ) : (
            <p className="text-xs text-chrome-muted">Get a short summary of this tab\u2019s main points and next steps.</p>
          )}
        </section>
      ) : null}

      <section className="space-y-2">
        <h3 className="flex items-center gap-1.5 font-semibold">
          <MessageSquare className="size-3.5 text-chrome-muted" />
          Mentions and replies
        </h3>
        {summary.waitingInTab.length ? (
          <div className="flex flex-col gap-1">
            {summary.waitingInTab.map(item => {
              const last = item.thread.messages.at(-1);
              return (
                <button
                  key={item.thread.id}
                  type="button"
                  className="block w-full rounded-md border border-chrome-line px-2.5 py-2 text-left hover:bg-chrome-hover"
                  onClick={() => {
                    closeWork(false);
                    void revealThread(item.thread);
                  }}
                >
                  <div className="text-[11px] font-medium text-chrome-accent">{item.label}</div>
                  <div className="mt-0.5 line-clamp-2 text-xs text-chrome-fg">
                    <b>{last?.author.name}</b>: {last?.text}
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-chrome-muted">No open mentions or replies in this tab.</p>
        )}
        {summary.otherTabsCount > 0 ? (
          <p className="text-xs text-chrome-muted">
            More in other tabs ({summary.otherTabsCount})
          </p>
        ) : null}
      </section>

      <section className="space-y-2">
        <h3 className="flex items-center gap-1.5 font-semibold">
          <Users className="size-3.5 text-chrome-muted" />
          Who changed what
        </h3>
        {summary.contributors.length ? (
          <ul className="space-y-1.5 text-xs">
            {summary.contributors.map(entry => (
              <li key={entry.name} className="flex items-center justify-between rounded-md bg-chrome-hover/40 px-2.5 py-1.5">
                <span className="font-medium text-chrome-fg">{entry.name}</span>
                <span className="text-chrome-muted">
                  {entry.edits} {entry.edits === 1 ? 'version' : 'versions'}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-chrome-muted">No saved edits recorded yet.</p>
        )}
      </section>

      <div className="space-y-2 border-t border-chrome-line pt-3 text-xs text-chrome-muted">
        <label className="flex cursor-pointer items-center justify-between gap-2">
          <span>{prefs.autoOpen ? 'Open Overview automatically' : 'Don\u2019t open Overview automatically'}</span>
          <input
            type="checkbox"
            checked={prefs.autoOpen}
            onChange={event => {
              const next = event.target.checked;
              writeOverviewAutoOpen(next);
              setPrefs(prev => ({ ...prev, autoOpen: next }));
              announce(next ? 'Overview opens automatically' : 'Overview will stay closed until opened');
            }}
          />
        </label>
        {canSample ? (
          <label className="flex cursor-pointer items-center justify-between gap-2">
            <span>Summarize on open</span>
            <input
              type="checkbox"
              checked={prefs.summarizeOnOpen}
              onChange={event => {
                const next = event.target.checked;
                writeOverviewSummarizeOnOpen(next);
                setPrefs(prev => ({ ...prev, summarizeOnOpen: next }));
              }}
            />
          </label>
        ) : null}
      </div>
    </div>
  );
}
