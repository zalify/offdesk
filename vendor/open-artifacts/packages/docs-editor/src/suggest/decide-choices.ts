/**
 * What "Accept all" and "Reject all" offer: one row for every open suggestion, or, when they aren't all of one kind, a
 * submenu that picks whose: the ones in the selection, the person's agent's, the person's own, or everyone's.
 */
import type { Verdict } from './store.ts';

export type Whose = 'selection' | 'agent' | 'mine' | 'everyone';

export interface DecideChoice {
  whose: Whose;
  ids: string[];
}

export interface Decidable {
  id: string;
  agent: boolean;
  mine: boolean;
}

export const WHOSE_WORDS: Record<Whose, string> = {
  selection: 'In your selection',
  agent: 'Your Agent’s',
  mine: 'Yours',
  everyone: 'Everyone’s',
};

/** The row's name: "Accept all 4", or "Accept suggestions" over a submenu. */
export function allLabel(verdict: Verdict, count: number | null): string {
  const word = verdict === 'accept' ? 'Accept' : 'Reject';
  return count === null ? `${word} suggestions` : `${word} all ${count}`;
}

/**
 * The choices for the open suggestions (`selected`: the ones the selection touches). Empty: fewer than two are open,
 * or they are all of one kind and the selection holds none or all of them, so one row does.
 */
export function decideChoices(cards: readonly Decidable[], selected: readonly string[]): DecideChoice[] {
  if (cards.length < 2) return [];
  const open = new Set(cards.map(card => card.id));
  const inSelection = selected.filter(id => open.has(id));
  const partial = inSelection.length > 0 && inSelection.length < cards.length;
  const groups: DecideChoice[] = [
    { whose: 'agent' as const, ids: cards.filter(card => card.agent && card.mine).map(card => card.id) },
    { whose: 'mine' as const, ids: cards.filter(card => card.mine && !card.agent).map(card => card.id) },
  ].filter(group => group.ids.length > 0);
  // Someone else's are a kind of their own, though only Everyone's picks them.
  const others = cards.some(card => !card.mine);
  const oneKind = groups.length + (others ? 1 : 0) === 1;
  if (oneKind && !partial) return [];
  const all: DecideChoice = { whose: 'everyone', ids: cards.map(card => card.id) };
  // All the agent's, or all yours: that row already holds every one of them.
  const allInOneRow = oneKind && groups.length === 1;
  return [...(partial ? [{ whose: 'selection' as const, ids: inSelection }] : []), ...groups, ...(allInOneRow ? [] : [all])];
}
