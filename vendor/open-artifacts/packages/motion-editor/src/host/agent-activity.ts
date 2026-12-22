/**
 * Follows the `agent` capability's status into the working store. A busy mark with no agent to do the work is not
 * work, and a short pause between two steps is not the end of it ({@link WORKING_GRACE_MS}). An agent that waits on
 * the person's answer is still at work, and waits on them; but a turn that began on an unfinished film and now only
 * waits, with the film whole, reads as finished, so the person can edit what it made while they answer.
 */

import type { AgentCapability, AgentStatus } from '@openartifactsai/runtime';
import { watchAgentStatus } from '@openartifactsai/editor-kit';
import { missingScenes } from '@openartifactsai/motion-core';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';

/** Whether the film on show is whole: its scenes file says final and no scene is missing. null: no film yet. */
export function filmWhole(): boolean | null {
  const { film, scenes } = useFilm.getState();
  if (film === null) return null;
  return scenes?.stage === 'final' && missingScenes(scenes, new Set(film.modules.map((module) => module.name))).length === 0;
}

export const WORKING_GRACE_MS = 2000;
/** A request the agent never takes up stops showing as asked after this long. */
export const ASKED_FORGET_MS = 60_000;

/** One pending timeout at a time: `start` replaces it (or, with `keep`, leaves a running one be), `stop` drops it. */
function oneTimeout() {
  let handle: ReturnType<typeof setTimeout> | null = null;
  return {
    get running(): boolean {
      return handle !== null;
    },
    start(ms: number, then: () => void): void {
      if (handle !== null) clearTimeout(handle);
      handle = setTimeout(() => {
        handle = null;
        then();
      }, ms);
    },
    stop(): void {
      if (handle !== null) clearTimeout(handle);
      handle = null;
    },
  };
}

export function watchAgentActivity(agent: AgentCapability | null | undefined): () => void {
  const idle = oneTimeout();
  const forgetAsked = oneTimeout();
  /** The host says the agent is at work (busy, or waiting on the person). */
  let atWork = false;
  /** At work, but shown as done: it only waits on a whole film it was making. */
  let doneWaiting = false;
  /** Whether the film was unfinished when this turn began; null: not known yet. */
  let unfinishedAtStart: boolean | null = null;
  const clearIdle = (): void => idle.stop();
  const afterGrace = (then: () => void): void => {
    if (!idle.running) idle.start(WORKING_GRACE_MS, then);
  };
  const unfinished = (): boolean | null => {
    const whole = filmWhole();
    return whole === null ? null : !whole;
  };
  const onlyWaits = (): boolean => unfinishedAtStart === true && useWorking.getState().waitsOnYou && filmWhole() === true;
  const decide = (): void => {
    const shown = useWorking.getState().activity === 'working';
    if (atWork) {
      if (!shown && !doneWaiting) unfinishedAtStart = unfinished();
      else if (unfinishedAtStart === null) unfinishedAtStart = unfinished();
      if (!onlyWaits()) {
        doneWaiting = false;
        clearIdle();
        useWorking.setState({ activity: 'working' });
        return;
      }
      if (shown)
        afterGrace(() => {
          doneWaiting = true;
          useWorking.setState({ activity: 'idle', asked: null });
        });
      else doneWaiting = true;
      return;
    }
    if (shown)
      afterGrace(() => {
        doneWaiting = false;
        useWorking.setState({ activity: 'idle', asked: null });
      });
    else {
      if (useWorking.getState().activity !== 'idle') useWorking.setState({ activity: 'idle' });
      if (doneWaiting) afterGrace(() => (doneWaiting = false));
    }
  };
  const stopStatus = watchAgentStatus(agent, (status: AgentStatus) => {
    const waitsOnYou = status.available && status.waitingForPerson === true;
    useWorking.setState({ available: status.available, name: status.name || 'Agent', wakesIdle: status.wakesIdle !== false, unowned: status.unowned === true, waitsOnYou });
    atWork = status.available && (status.busy || waitsOnYou);
    if (atWork) clearIdle();
    decide();
  });
  const stopFilm = useFilm.subscribe((now, before) => {
    if (now.film === before.film && now.scenes === before.scenes) return;
    if (atWork) {
      clearIdle();
      decide();
    } else if (unfinishedAtStart === null && (useWorking.getState().activity === 'working' || doneWaiting)) unfinishedAtStart = unfinished();
  });
  const stopAsked = useWorking.subscribe((state, previous) => {
    if (state.asked === previous.asked) return;
    if (state.asked === null) forgetAsked.stop();
    else forgetAsked.start(ASKED_FORGET_MS, () => useWorking.setState({ asked: null }));
  });
  return () => {
    idle.stop();
    forgetAsked.stop();
    stopAsked();
    stopFilm();
    stopStatus();
  };
}
