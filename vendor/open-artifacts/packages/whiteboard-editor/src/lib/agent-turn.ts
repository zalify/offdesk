/**
 * The agent's turn on the board: from when it starts working until a moment
 * after it stops. It remembers which existing items the agent changed (the
 * last few are framed on the board), how often each changed (following
 * counts every change as new), the item it is at, and, when the turn ends,
 * how many items it added or changed.
 *
 * Pure: the board, the agent's status and time come from a {@link TurnHost}.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { isPageMintedElementId, type BoardElement } from '@openartifactsai/whiteboard-core';

export type TurnPhase = 'rest' | 'working' | 'waits' | 'fading';

export interface TurnState {
  phase: TurnPhase;
  /** Existing items the agent changed this turn, oldest first (the newest {@link TURN_MARKS_MAX}). */
  marks: readonly string[];
  /** How many times the agent changed each existing item this turn. */
  times: ReadonlyMap<string, number>;
  /** The item the agent is at (its latest change, or the one appearing). */
  at: string | undefined;
  /** The turn ended a moment ago. */
  justEnded: boolean;
}

export const REST_TURN: TurnState = { phase: 'rest', marks: [], times: new Map(), at: undefined, justEnded: false };

/** Items framed at once. */
export const TURN_MARKS_MAX = 8;
/** The marks fade out this long before the turn rests, ms. */
export const TURN_FADE_MS = 420;
/** The turn counts as just ended this long after it rests, ms. */
export const TURN_JUST_ENDED_MS = 3600;
/** The line saying what the agent did shows this long, ms. */
export const TURN_DONE_MS = 8000;
/** The agent's work must be quiet this long before the turn ends, ms. */
export const TURN_QUIET_MS = 2000;
/** While items are still appearing, the end waits and checks again this often, ms. */
const SHOWING_RETRY_MS = 200;

/** What a turn did: how many items it changed, and whether it only added them. */
export interface TurnResult {
  count: number;
  onlyAdded: boolean;
}

export interface TurnHost {
  /** The open page's items. */
  elements(): readonly BoardElement[];
  /** The agent is working. */
  working(): boolean;
  /** The agent waits on the person's answer in the chat. */
  waits(): boolean;
  /** New items are still appearing one after another. */
  showing(): boolean;
  now(): number;
  after(ms: number, run: () => void): () => void;
  began(): void;
  ended(result: TurnResult): void;
}

export interface Turn {
  state(): TurnState;
  subscribe(listener: () => void): () => void;
  /** The agent's status changed. */
  activity(): void;
  /**
   * The open page changed from `previous` to `next`. `byAgent` says which
   * items the agent changed; every other change is the person's or someone
   * else's, and the turn lets go of those items.
   */
  changed(previous: readonly BoardElement[], next: readonly BoardElement[], byAgent: (id: string) => boolean): void;
  /** The agent is at this item (one appearing); `undefined` when at none. */
  point(id: string | undefined): void;
  /** Items others claimed or selected: no longer counted as the agent's. */
  disown(ids: Iterable<string>): void;
  /** The page went away (another page opened, the tab hidden): what follows is not compared with before. */
  deaf(): void;
  dispose(): void;
}

/** Items that count only when nothing else changed. */
const isMinor = (element: BoardElement | undefined): boolean => element?.type === 'arrow' || element?.type === 'sticker';

const same = (a: BoardElement | undefined, b: BoardElement | undefined): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

export function createTurn(host: TurnHost): Turn {
  let state = REST_TURN;
  /** Each changed item: as it was before the turn's first change to it, and as it is now. */
  let net = new Map<string, { was: BoardElement | undefined; now: BoardElement | undefined }>();
  let disowned = new Set<string>();
  let workingNow = false;
  let lastWorkingAt = -Infinity;
  let cancelEnd: (() => void) | undefined;
  const listeners = new Set<() => void>();

  const set = (next: TurnState): void => {
    state = next;
    for (const listener of [...listeners]) listener();
  };
  const active = (): boolean => state.phase === 'working' || state.phase === 'waits';

  const end = (): void => {
    if (host.showing()) {
      cancelEnd = host.after(SHOWING_RETRY_MS, end);
      return;
    }
    const changes = [...net.values()].filter((change) => !same(change.was, change.now));
    net = new Map();
    set({ ...state, phase: 'fading', justEnded: true });
    cancelEnd = host.after(TURN_FADE_MS, () => {
      set({ ...state, phase: 'rest', marks: [], at: undefined });
      cancelEnd = host.after(TURN_JUST_ENDED_MS, () => set({ ...state, justEnded: false }));
    });
    const count = changes.filter((change) => !isMinor(change.now ?? change.was)).length || changes.length;
    if (count > 0) host.ended({ count, onlyAdded: changes.every((change) => change.was === undefined) });
  };

  /** Lets go of `ids`: the turn no longer counts or frames them. */
  const release = (ids: ReadonlySet<string>): void => {
    for (const id of ids) net.delete(id);
    if (![...ids].some((id) => state.times.has(id) || id === state.at)) return;
    const marks = state.marks.filter((id) => !ids.has(id));
    set({
      ...state,
      marks,
      times: new Map([...state.times].filter(([id]) => !ids.has(id))),
      at: state.at !== undefined && ids.has(state.at) ? marks.at(-1) : state.at,
    });
  };

  return {
    state: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    activity() {
      const [working, waits] = [host.working(), host.waits()];
      if (workingNow) lastWorkingAt = host.now();
      workingNow = working && !waits;
      if (!working && !waits) {
        if (active()) {
          cancelEnd?.();
          cancelEnd = host.after(TURN_QUIET_MS, end);
        }
        return;
      }
      cancelEnd?.();
      cancelEnd = undefined;
      const phase: TurnPhase = waits ? 'waits' : 'working';
      if (active()) {
        if (phase !== state.phase) set({ ...state, phase });
        return;
      }
      net = new Map();
      disowned = new Set();
      host.began();
      set({ ...REST_TURN, phase });
    },
    changed(previous, next, byAgent) {
      if (!active()) return;
      const before = new Map(previous.map((element) => [element.id, element]));
      const after = new Map(next.map((element) => [element.id, element]));
      const theirs = new Set<string>();
      const recent = workingNow || host.now() - lastWorkingAt <= TURN_QUIET_MS;
      let { marks, at } = state;
      const times = new Map(state.times);
      for (const [id, now] of after) {
        const was = before.get(id);
        if (disowned.has(id) || same(was, now)) continue;
        if (!recent || !byAgent(id)) {
          theirs.add(id);
          continue;
        }
        if (was === undefined && isPageMintedElementId(id, host.now()) && !net.has(id)) continue;
        const known = net.get(id);
        net.set(id, { was: known === undefined ? was : known.was, now });
        if (was === undefined || isMinor(now)) continue;
        at = id;
        if (known === undefined || known.was !== undefined) {
          marks = [...marks.filter((mark) => mark !== id), id].slice(-TURN_MARKS_MAX);
          times.set(id, (times.get(id) ?? 0) + 1);
        }
      }
      for (const [id, was] of before) {
        if (after.has(id) || disowned.has(id)) continue;
        if (!recent || !byAgent(id)) {
          theirs.add(id);
          continue;
        }
        net.set(id, { was: net.has(id) ? net.get(id)?.was : was, now: undefined });
      }
      if (marks !== state.marks || at !== state.at) set({ ...state, marks, times, at });
      if (theirs.size > 0) release(theirs);
    },
    point(id) {
      if (active() && id !== state.at && (id === undefined || !disowned.has(id))) set({ ...state, at: id });
    },
    disown(ids) {
      if (!active()) return;
      const fresh = new Set([...ids].filter((id) => !disowned.has(id)));
      if (fresh.size === 0) return;
      for (const id of fresh) disowned.add(id);
      release(fresh);
    },
    deaf() {
      workingNow = false;
      lastWorkingAt = -Infinity;
    },
    dispose() {
      cancelEnd?.();
      listeners.clear();
    },
  };
}

/** The agent as the subject of a sentence: its name, or "The agent" for the generic one. */
export function agentSubject(name: string): string {
  const trimmed = name.trim();
  return trimmed === '' || /^agent$/i.test(trimmed) ? uiText('The agent') : trimmed;
}

/** What the turn says. */
export const TURN_WORDS = {
  waiting: uiText('Waiting for you in the chat'),
  added: (name: string, count: number): string => (count === 1 ? uiFormat`${agentSubject(name)} added ${count} item` : uiFormat`${agentSubject(name)} added ${count} items`),
  updated: (name: string, count: number): string => (count === 1 ? uiFormat`${agentSubject(name)} updated ${count} item` : uiFormat`${agentSubject(name)} updated ${count} items`),
} as const;

/** The line for a finished turn. */
export function turnDoneLine(name: string, result: TurnResult): string {
  return result.onlyAdded ? TURN_WORDS.added(name, result.count) : TURN_WORDS.updated(name, result.count);
}
