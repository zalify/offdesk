/**
 * The suggestion card the keyboard is on: when someone else changes its suggestion the card says so, and when someone
 * else decides it while the keyboard is on it, that is said.
 */
import { announce } from '@openartifactsai/editor-kit';
import { create } from 'zustand';
import { useOpenSuggestions } from './model.ts';
import { sentenceText } from './summary.ts';

export const FOCUSED_CARD_WORDS = {
  changed: 'This suggestion has changed',
  gone: 'The suggestion you were on is no longer pending',
} as const;

/** The card whose suggestion changed under the keyboard, until the keyboard leaves it. */
export const useChangedCard = create<{ id: string | null }>(() => ({ id: null }));

const decidedHere = new Set<string>();
const madeHere = new Set<string>();
/** A decision this page made: its card closing is not news. */
export const markDecidedHere = (ids: readonly string[]): void =>
  ids.forEach(id => {
    decidedHere.add(id);
    madeHere.delete(id);
    madeHere.add(id);
    if (madeHere.size > 256) madeHere.delete(madeHere.values().next().value!);
  });
/** Whether this page decided suggestion `id`. */
export const wasDecidedHere = (id: string): boolean => madeHere.has(id);

const CARD = '[data-suggest-card]';
const cardOf = (node: EventTarget | null): string | null => (node instanceof Element ? (node.closest(CARD)?.getAttribute('data-suggest-card') ?? null) : null);

let on: string | null = null;
let wait: ReturnType<typeof setTimeout> | null = null;

function leave(): void {
  if (wait) clearTimeout(wait);
  wait = null;
  if (useChangedCard.getState().id !== null) useChangedCard.setState({ id: null });
}

/** Starts following which card the keyboard is on; once per page. */
export function watchFocusedCard(doc: Document = document): void {
  doc.addEventListener('focusin', event => {
    const id = cardOf(event.target);
    if (id !== on) leave();
    on = id;
  });
  doc.addEventListener('focusout', event => {
    if (cardOf(event.relatedTarget) === on) return;
    // A card taken out of the page drops the keyboard without saying where; its removal is read below.
    if (event.target instanceof Element && !event.target.isConnected) return;
    leave();
    on = null;
  });
  useOpenSuggestions.subscribe((now, before) => {
    if (!on || now.tab !== before.tab) return;
    const was = before.cards.find(card => card.id === on);
    if (!was) return;
    const card = now.cards.find(card => card.id === on);
    if (!card) {
      const id = on;
      on = null;
      leave();
      if (decidedHere.delete(id)) return;
      queueMicrotask(() => {
        if (cardOf(doc.activeElement) === null) announce(FOCUSED_CARD_WORDS.gone);
      });
      return;
    }
    if (sentenceText(card.sentence) === sentenceText(was.sentence) || wait) return;
    const id = on;
    wait = setTimeout(() => {
      wait = null;
      if (on !== id || !doc.hasFocus()) return;
      announce(FOCUSED_CARD_WORDS.changed);
      useChangedCard.setState({ id });
    }, 250);
  });
}
