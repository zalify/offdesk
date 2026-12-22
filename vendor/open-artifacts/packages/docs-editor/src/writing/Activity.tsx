import { committed } from '@openartifactsai/docs-core';
import type { CommentThread } from '@openartifactsai/runtime';
import { type ReactNode, useEffect, useState } from 'react';
import { docClient } from '../app/doc-client.ts';
import { maybeSession } from '../app/session.ts';
import { getDocs } from '../app/store.ts';
import { revealThread } from '../comments/actions.ts';
import { docComments, myName, useThreads } from '../comments/store.ts';
import { compareVersions } from '../history/compare.ts';
import { loadVersion } from '../history/data.ts';
import { getHistory, versionKey } from '../history/store.ts';
import { revealSuggestion } from '../suggest/decide.ts';
import { useOpenSuggestions } from '../suggest/model.ts';
import { sentenceText } from '../suggest/summary.ts';
import { previousVisit, turnOf, type Visit } from './activity.ts';
import { closeWork } from './store.ts';

const visits = new Map<string, Visit | null>();

export const lastVisit = (tab: string): Visit | null => visits.get(tab) ?? null;

export async function changesSinceVisit(tab: string, since: Visit): Promise<string[]> {
  const sync = docClient().openTabOf(tab)?.sync;
  if (!sync || sync.serverRev <= since.rev) return [];
  await loadVersion(tab, since.rev);
  const before = getHistory().docs[versionKey(tab, since.rev)];
  if (!before) throw new Error('Couldn\u2019t load what changed.');
  return compareVersions(before, committed(sync.shadow)).changes.map(change => change.summary);
}

/** Keep a revision and time per visit. No tab text is stored in the browser. */
export function rememberTab(tab: string): () => void {
  const session = maybeSession();
  const sync = docClient().openTabOf(tab)?.sync;
  if (!session || !sync) return () => {};
  const key = `oa-docs.visit.${session.viewer.id}.${getDocs().project?.id}.${tab}`;
  const save = () => {
    try {
      localStorage.setItem(key, `${Date.now()}/${sync.serverRev}`);
    } catch {
      // Storage is optional.
    }
  };
  try {
    if (!visits.has(tab)) visits.set(tab, previousVisit(localStorage.getItem(key)));
  } catch {
    visits.set(tab, null);
  }
  save();
  window.addEventListener('pagehide', save);
  return () => {
    save();
    window.removeEventListener('pagehide', save);
  };
}

const row = 'block w-full rounded-md px-2 py-2 text-left hover:bg-chrome-hover focus-visible:outline-chrome-focus';

function threadRow(thread: CommentThread): ReactNode {
  const last = thread.messages.at(-1);
  return (
    <button
      key={thread.id}
      className={row}
      onClick={() => {
        closeWork(false);
        void revealThread(thread);
      }}
    >
      <b>{last?.author.name}</b> · {last?.text}
    </button>
  );
}

export function Activity({ tab, catchUp }: { tab: string; catchUp: boolean }): ReactNode {
  const threads = useThreads(state => state.threads).filter(thread => {
    const anchor = docComments.anchorOf(thread);
    return anchor.tab === tab || anchor.tab === null;
  });
  const cards = useOpenSuggestions(state => (state.tab === tab ? state.cards : null)) ?? [];
  if (catchUp) return <Changes tab={tab} threads={threads} />;
  const byTurn = (turn: 'you' | 'others') => {
    const messages = threads.filter(thread => turnOf(thread, myName()) === turn);
    const choices = cards.filter(card => (card.mine && !card.agent) === (turn === 'others'));
    return (
      <section>
        <h3 className="font-semibold">{turn === 'you' ? 'Waiting for you' : 'Waiting on others'}</h3>
        {messages.map(threadRow)}
        {choices.map(card => (
          <button
            key={card.id}
            className={row}
            onClick={() => {
              closeWork(false);
              revealSuggestion(card.id, true);
            }}
          >
            {card.agent ? 'Agent' : 'Suggestion'} · {sentenceText(card.sentence)}
          </button>
        ))}
        {!choices.length && !messages.length && <p className="py-2 text-chrome-muted">Nothing pending</p>}
      </section>
    );
  };
  return (
    <>
      {byTurn('you')}
      {byTurn('others')}
    </>
  );
}

function Changes({ tab, threads }: { tab: string; threads: CommentThread[] }): ReactNode {
  const since = visits.get(tab);
  const [changes, setChanges] = useState<string[] | null>(null);
  useEffect(() => {
    if (!since) return;
    let gone = false;
    void changesSinceVisit(tab, since).then(
      items => {
        if (!gone) setChanges(items);
      },
      () => {
        if (!gone) setChanges(['Couldn’t load what changed.']);
      },
    );
    return () => {
      gone = true;
    };
  }, [since, tab]);
  if (!since) return <>First visit, so no changes to show.</>;
  if (!changes) return <>Looking for changes</>;
  const updates = threads.filter(thread => thread.messages.some(message => Date.parse(message.editedAt ?? message.at) > since.at));
  return (
    <>
      <h3 className="font-semibold">Changes since your last visit</h3>
      <p className="text-xs text-chrome-muted">{new Date(since.at).toLocaleString()}</p>
      {!changes.length && !updates.length && <p>No new text or comments.</p>}
      {changes.map((text, index) => (
        <p key={index}>{text}</p>
      ))}
      {updates.map(threadRow)}
    </>
  );
}
