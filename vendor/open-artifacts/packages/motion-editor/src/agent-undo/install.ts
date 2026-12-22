/**
 * After each turn of the agent that changed the film, a toast offers to take the change back; the change also joins
 * the page's undo history, so Mod+Z takes it back too. Undo writes the film's documents back exactly as they were,
 * once a read of the whole store shows nothing newer would be lost.
 */

import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { FILM_COLLECTIONS, VERSIONS_CUT_AT, missingScenes } from '@openartifactsai/motion-core';
import type { DocumentValue } from '@openartifactsai/live-store';
import { dropUndo, nextRedo, pushUndo, redo, topUndo, undo, undoneEntry, heldEntry, useUndo } from '../engine/undo.ts';
import { videoFlags } from '../host/flags.ts';
import { filmSaveState, filmSource, refuseFilmDocument, storedFilmDocuments, whenFilmWritten, writeStoredFilmDocuments } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import { useVersions } from '../versions/store.ts';
import { SLOW_CHECK_MS, agentUndoWriting, sayingOnce, makeAgentChangeStep, type AgentStep, type StepPorts } from './step.ts';
import { readStoredFilm, TurnWatcher, type StoredFilm, type TurnClock } from './turns.ts';
import * as words from './words.ts';
import { whenReady } from '../edit-tools/when-ready.ts';
import * as toolWords from '../edit-tools/words.ts';

/** After the film is written back, the focus stays on Play this long (the film redraws under it). */
export const PLAY_FOCUS_MS = 20_000;
/** The Play button, where the focus goes once the film is written back. */
export const PLAY_BUTTON_SELECTOR = 'button[data-video-play]';

const clock: TurnClock = {
  now: () => Date.now(),
  after: (ms, run) => {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

const inView = (): boolean => typeof document === 'undefined' || document.visibilityState === 'visible';

/** The page shows the film itself (not another version), may write it, and the agent's turns can be watched. */
const on = (): boolean => maybeSession()?.canEdit === true && useWorking.getState().readOnlyReason === null && useVersions.getState().view.version === null;

function ready(): boolean {
  if (!on() || !filmSaveState().live) return false;
  const { film, scenes } = useFilm.getState();
  if (film === null || film.script.trim() === '') return false;
  return scenes === null || missingScenes(scenes, new Set(film.modules.map((module) => module.name))).length === 0;
}

/** Every document of the film, read from the store now (not as the page has it). */
async function readWholeStore(): Promise<StoredFilm> {
  const db = maybeSession()?.db;
  if (db === undefined) throw new Error('no store');
  const lists = await Promise.all(FILM_COLLECTIONS.map((collection) => db.list(collection)));
  if (lists.some((list) => list.length >= VERSIONS_CUT_AT)) throw new Error('more than one read holds');
  return new Map(lists.flat().map((document): [string, DocumentValue] => [document.path, document.data]));
}

const read = (): ReturnType<typeof readStoredFilm> => readStoredFilm(readWholeStore, clock);

/** The film is saved as far as the page can tell (or the page is offline, which the undo then says): the Undo button may act. */
function undoReady(): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const { status, live } = filmSaveState();
  return live && (status === 'ready' || status === 'readonly');
}

/** Why nothing may be written back now, or `null`. */
function busy(watcher: TurnWatcher, unoffered: () => boolean): string | null {
  if (watcher.running) return words.AGENT_WORKING;
  if (watcher.open || unoffered()) return words.NOT_READY;
  const { status, live } = filmSaveState();
  if ((typeof navigator !== 'undefined' && navigator.onLine === false) || status === 'error' || status === 'offline') return words.CANT_CHECK;
  if (!live || (status !== 'ready' && status !== 'readonly') || agentUndoWriting()) return words.NOT_READY;
  return null;
}

let stopPlayFocus: () => void = () => undefined;

/** The focus goes to Play, and back to it while the film redraws, unless the person moves it. */
function focusPlay(): void {
  stopPlayFocus();
  if (typeof document === 'undefined') return;
  const play = (): void => document.querySelector<HTMLElement>(PLAY_BUTTON_SELECTOR)?.focus({ preventScroll: true });
  play();
  const lost = (): void =>
    void setTimeout(() => {
      if (document.activeElement === null || document.activeElement === document.body) play();
    });
  const moved = (event: FocusEvent): void => {
    if (event.target instanceof Element && !event.target.matches(PLAY_BUTTON_SELECTOR)) stopPlayFocus();
  };
  document.addEventListener('focusout', lost);
  const stopTimer = clock.after(PLAY_FOCUS_MS, () => stopPlayFocus());
  queueMicrotask(() => document.addEventListener('focusin', moved));
  stopPlayFocus = () => {
    document.removeEventListener('focusout', lost);
    document.removeEventListener('focusin', moved);
    stopTimer();
    stopPlayFocus = () => undefined;
  };
}

interface Offer {
  step: AgentStep;
  words: string;
  began: number;
}

/** Watches the agent's turns while the page runs; stops with it. */
export function startAgentUndo(): () => void {
  if (!videoFlags().undoAgent) return () => undefined;
  const startedAt = clock.now();
  let steps: AgentStep[] = [];
  let made = 0;
  let offer: Offer | null = null;
  let shown: { offer: Offer; id: string; checking: () => void } | null = null;
  /** The toast's Undo button last pressed: when it goes while it has the focus, the focus goes back to Play. */
  let button: HTMLElement | null = null;
  const focusInToast = (): boolean => button !== null && document.activeElement !== null && button.contains(document.activeElement);

  const say = sayingOnce(clock, (text, sticky) => {
    // The toast's button had the focus: what it says now goes to a new toast, and the focus back to Play.
    if (focusInToast()) focusPlay();
    return toast.add({ title: text, ...(sticky ? { timeout: 0 } : {}) });
  });

  const close = (): void => {
    if (shown === null) return;
    const { id } = shown;
    shown.checking();
    shown = null;
    if (focusInToast()) focusPlay();
    button = null;
    toast.close(id);
  };

  /** Closes the toast once it no longer offers what it can do. */
  const look = (): void => {
    if (offer === null) return close();
    const { step } = offer;
    if (watcher.running || !on() || topUndo() !== step || !step.holds()) {
      offer = null;
      return close();
    }
    if (shown !== null || !inView()) return;
    // A turn that ended before the page came back is not offered.
    if (offer.began < startedAt) {
      offer = null;
      return;
    }
    show(offer);
  };

  const show = (current: Offer): void => {
    let stopSlow: () => void = () => undefined;
    const id: string = toast.add({
      title: current.words,
      timeout: 0,
      actionProps: {
        children: words.UNDO,
        onClick: (event) => {
          button = event.currentTarget;
          stopSlow();
          // The button waits while the film is still saving, then acts.
          const waited = !undoReady();
          if (waited) toast.update(id, { actionProps: { children: toolWords.UPDATING_ANIMATION, 'aria-busy': true } });
          stopSlow = whenReady(undoReady, () => run(waited));
        },
      },
      onClose: () => {
        if (shown?.id === id) shown = null;
        if (offer === current) offer = null;
      },
    });
    const run = (waited: boolean): void => {
      if (waited) toast.update(id, { actionProps: { children: words.UNDO } });
      stopSlow = clock.after(SLOW_CHECK_MS, () => toast.update(id, { actionProps: { children: words.CHECKING, 'aria-busy': true } }));
      void current.step.press().then((why) => {
        stopSlow();
        if (shown?.id !== id) {
          if (why !== null) say(why);
          return;
        }
        toast.update(id, { description: why ?? undefined, actionProps: { children: words.UNDO } });
      });
    };
    shown = { offer: current, id, checking: () => stopSlow() };
  };

  const ports = (watcher: TurnWatcher): StepPorts => ({
    stored: storedFilmDocuments,
    read,
    write: writeStoredFilmDocuments,
    saved: whenFilmWritten,
    subscribe: (listener) => filmSource.subscribe(listener),
    busy: () => busy(watcher, () => made > 0),
    readOnly: () => !on(),
    inView,
    say,
    close: (id) => toast.close(id),
    announce,
    writes: () => {
      close();
      if (document.activeElement !== null && document.activeElement !== document.body) focusPlay();
    },
    again: (step) => {
      offer = { step, words: words.NOT_SAVED, began: Number.POSITIVE_INFINITY };
      look();
    },
    steps: () => steps,
    history: { top: topUndo, next: nextRedo, undone: undoneEntry, undo, redo, drop: dropUndo },
    clock,
  });

  const watcher: TurnWatcher = new TurnWatcher({
    stored: storedFilmDocuments,
    read,
    ready,
    live: () => filmSaveState().live,
    inView,
    clock,
    made(change) {
      made++;
      queueMicrotask(() => {
        made--;
        const step = makeAgentChangeStep(change, ports(watcher), refuseFilmDocument);
        pushUndo(step);
        steps = [...steps.filter(heldEntry), step];
        close();
        offer = change.seen && step.holds() ? { step, words: words.AGENT_CHANGED, began: change.began } : null;
        look();
      });
    },
  });
  watcher.activity(useWorking.getState().activity);
  watcher.waits(useWorking.getState().waitsOnYou);
  const stops = [
    useWorking.subscribe((state, before) => {
      if (state.waitsOnYou !== before.waitsOnYou) watcher.waits(state.waitsOnYou);
      if (state.activity === before.activity) return look();
      if (state.activity === 'working') for (const step of steps) step.passed();
      watcher.activity(state.activity);
      look();
    }),
    filmSource.subscribe((remote) => {
      watcher.changed(remote);
      look();
    }),
    useUndo.subscribe(look),
    useVersions.subscribe((state, before) => void (state.view !== before.view && look())),
  ];
  const visible = (): void => {
    watcher.viewChanged();
    look();
  };
  document.addEventListener('visibilitychange', visible);
  return () => {
    for (const stop of stops) stop();
    document.removeEventListener('visibilitychange', visible);
    watcher.stop();
    stopPlayFocus();
    close();
  };
}
