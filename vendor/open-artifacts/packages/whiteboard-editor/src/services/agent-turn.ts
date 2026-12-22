/**
 * The agent's turn on the open page (see `lib/agent-turn.ts`), bound to the
 * agent's status, the edits arriving from it, the person's own edits and
 * what other people select. `useTurn` is what the board draws: the framed
 * items, the agent's cursor and the line saying what it did.
 *
 * An edit counts as the agent's when the agent wrote that item's document a
 * moment before it arrived; other people's edits and items they select are
 * left alone.
 */

import { create } from 'zustand';
import { elementIdOfPath } from '@openartifactsai/whiteboard-core';
import { useCollabPeers } from '../collab/peers.ts';
import { createTurn, REST_TURN, TURN_DONE_MS, turnDoneLine, type Turn, type TurnState } from '../lib/agent-turn.ts';
import { onLocalChange, onRemoteChange, useBoard } from '../state/board.ts';
import { startEntrances } from './entrance.ts';
import { useAgent } from './agent.ts';
import { announce } from './announce.ts';
import { maybeSession } from './session.ts';

interface TurnStore {
  turn: TurnState;
  /** What the agent did in the turn that just ended, while it shows. */
  done: string | undefined;
}

export const useTurn = create<TurnStore>()(() => ({ turn: REST_TURN, done: undefined }));

/** An agent write counts toward the edit that shows it this long, ms. */
const AGENT_WRITE_MS = 5000;

let current: Turn | null = null;

/** The agent works or waits in a turn now. */
export function turnActive(): boolean {
  const { phase } = useTurn.getState().turn;
  return phase === 'working' || phase === 'waits';
}

/** The agent's turns are followed on this page. */
export function turnTracked(): boolean {
  return current !== null;
}

/** How many times the agent changed each existing item this turn. */
export function turnChanges(): ReadonlyMap<string, number> {
  return useTurn.getState().turn.times;
}

/** Starts following the agent's turns (not for people who only view); returns a function that stops. */
export function startAgentTurn(): () => void {
  if (current || document.documentElement.hasAttribute('data-frame-capture')) return () => undefined;
  const session = maybeSession();
  if (session !== null && !session.canEdit) return () => undefined;
  let cancelDone: ReturnType<typeof setTimeout> | undefined;
  const clearDone = (): void => {
    if (cancelDone !== undefined) clearTimeout(cancelDone);
    cancelDone = undefined;
    if (useTurn.getState().done !== undefined) useTurn.setState({ done: undefined });
  };
  const turn = createTurn({
    elements: () => useBoard.getState().board.content.elements,
    working: () => useAgent.getState().busy,
    waits: () => useAgent.getState().waitingForPerson === true,
    showing: () => false,
    now: () => Date.now(),
    after(ms, run) {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    began: clearDone,
    ended(result) {
      const line = turnDoneLine(useAgent.getState().name, result);
      announce(line);
      clearDone();
      useTurn.setState({ done: line });
      cancelDone = setTimeout(clearDone, TURN_DONE_MS);
    },
  });
  current = turn;
  const offTurn = turn.subscribe(() => useTurn.setState({ turn: turn.state() }));

  // The items the agent wrote a moment ago.
  const reveal = startEntrances();
  const wrote = new Map<string, number>();
  const byAgent = (id: string): boolean => {
    const at = wrote.get(id);
    return at !== undefined && Date.now() - at <= AGENT_WRITE_MS;
  };
  const offDb =
    session?.db.onChange((event) => {
      if (event.author !== 'agent') return;
      const now = Date.now();
      for (const [id, at] of wrote) if (now - at > AGENT_WRITE_MS) wrote.delete(id);
      for (const path of Object.keys(event.changes)) {
        const id = elementIdOfPath(path);
        if (id !== undefined) wrote.set(id, now);
      }
    }) ?? (() => undefined);

  // Once every listener heard the store's change event, so the agent's writes are known.
  const offRemote = onRemoteChange((next, previous) =>
    queueMicrotask(() => {
      if (current !== turn) return;
      turn.changed(previous.content.elements, next.content.elements, byAgent);
      reveal.changed(previous.content.elements, next.content.elements, byAgent);
      // The newest item the agent added is where it is now.
      const known = new Set(previous.content.elements.map((element) => element.id));
      const newest = next.content.elements.filter((element) => !known.has(element.id) && element.type !== 'arrow' && byAgent(element.id)).at(-1);
      if (newest !== undefined) turn.point(newest.id);
    }),
  );
  const offLocal = onLocalChange((next, previous) => turn.changed(previous.content.elements, next.content.elements, () => false));
  const offAgent = useAgent.subscribe((state, previous) => {
    if (state.busy !== previous.busy || state.waitingForPerson !== previous.waitingForPerson) turn.activity();
  });
  // What other people select is theirs.
  const disownSelected = (): void => {
    const ids: string[] = [];
    for (const peer of useCollabPeers.getState().peers.values()) if (peer.kind === 'person') ids.push(...peer.selection);
    if (ids.length > 0) turn.disown(ids);
  };
  const offPeers = useCollabPeers.subscribe(disownSelected);
  const offTurnStart = turn.subscribe(() => {
    if (turnActive()) disownSelected();
  });
  const onVisibility = (): void => {
    if (document.visibilityState === 'hidden') turn.deaf();
    else turn.activity();
  };
  document.addEventListener('visibilitychange', onVisibility);
  turn.activity();

  return () => {
    reveal.dispose();
    offTurnStart();
    offTurn();
    offDb();
    offRemote();
    offLocal();
    offAgent();
    offPeers();
    document.removeEventListener('visibilitychange', onVisibility);
    turn.dispose();
    clearDone();
    current = null;
    useTurn.setState({ turn: REST_TURN, done: undefined });
  };
}
