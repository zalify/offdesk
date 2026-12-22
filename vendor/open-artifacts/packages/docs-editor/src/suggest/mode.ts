/**
 * Editing or Suggesting: whether the person's own edits change the text or become suggestions of theirs. The mode is
 * remembered per doc in this browser; only someone who may edit the doc suggests (a commenter's page writes nothing).
 * The page also keeps the suggestions it started, so their cards are the person's before the tab is read again.
 */
import { announce } from '@openartifactsai/editor-kit';
import type { DocState } from '@openartifactsai/docs-core';
import { create } from 'zustand';
import { getDocs, useDocs } from '../app/store.ts';

export const MODE_WORDS = {
  editing: 'Editing',
  editingHint: 'Change the text directly',
  commenting: 'Commenting',
  commentingHint: 'Comment without changing the text',
  suggesting: 'Suggesting',
  suggestingHint: 'Your edits become suggestions',
  viewing: 'Viewing',
  viewingHint: 'Hide suggestions and comments',
  viewingOn: 'Viewing on',
  viewingOff: 'Viewing off',
  viewingFailed: 'Can\u2019t show Viewing right now.',
  previewFinalText: 'Preview final text',
  previewFinalTextTip: 'Shows the text with changes applied.',
  previewFinalTextHint: 'Preview with changes applied. Your edits become suggestions.',
  finalTextOn: 'Final text on. Your edits become suggestions.',
  finalTextOffEditing: 'Final text off. Showing suggestions, in Editing mode.',
  finalTextOffSuggesting: 'Final text off. Showing suggestions, in Suggesting mode.',
  finalTextTriggerOn: 'Preview final text is on',
  finalTextDeletedNotice: 'That text is already marked for deletion. Turn off Preview final text to edit here.',
  finalTextPeerNotice: 'That change crosses someone else\u2019s suggestion. Turn off Preview final text to edit here.',
  what: 'mode',
  tip: 'Mode',
  saidOn: 'Suggesting on',
  saidOff: 'Suggesting off',
} as const;

interface ModeState {
  /** The doc the mode is for. */
  doc: string | null;
  suggesting: boolean;
  /** Viewing: the tab is read as its text stands, without suggestions or comments, and nothing is edited. */
  viewing: boolean;
  /** Preview final text: hides deletions and suggestion styling; edits become suggestions. */
  finalText: boolean;
}

export const useSuggestMode = create<ModeState>(() => ({ doc: null, suggesting: false, viewing: false, finalText: false }));

const keyOf = (doc: string) => `open-artifacts.docs.suggesting.${doc}`;

function remembered(doc: string): boolean {
  try {
    return globalThis.localStorage?.getItem(keyOf(doc)) === '1';
  } catch {
    return false;
  }
}

function remember(doc: string, on: boolean): void {
  try {
    if (on) globalThis.localStorage?.setItem(keyOf(doc), '1');
    else globalThis.localStorage?.removeItem(keyOf(doc));
  } catch {
    // Not kept: the mode lasts while the page is open.
  }
}

/** Whether the person's edits become suggestions now: Suggesting or Preview final text is on and they may write. */
const proposesEdits = (state: ModeState) => !state.viewing && (state.suggesting || state.finalText);
export const useProposedEdits = (): boolean => useSuggestMode(proposesEdits);
export const suggestingNow = (): boolean => proposesEdits(useSuggestMode.getState()) && getDocs().writable;

/** Switches the mode (and says so); remembered for the doc. Picking the mode Viewing sat over just leaves Viewing. */
export function setSuggesting(on: boolean): void {
  const { doc, suggesting, viewing } = useSuggestMode.getState();
  if (suggesting === on) {
    if (viewing) {
      useSuggestMode.setState({ viewing: false });
      announce(MODE_WORDS.viewingOff);
    }
    return;
  }
  useSuggestMode.setState({ suggesting: on, viewing: false });
  if (doc) remember(doc, on);
  announce(on ? MODE_WORDS.saidOn : MODE_WORDS.saidOff);
}

/** Turns Viewing on (and says so); it lasts while the page is open. */
export function setViewing(on: boolean): void {
  if (useSuggestMode.getState().viewing === on) return;
  useSuggestMode.setState({ viewing: on, ...(on ? { finalText: false } : {}) });
  announce(on ? MODE_WORDS.viewingOn : MODE_WORDS.viewingOff);
}

/** Toggles Preview final text (and says so); it lasts while the page is open. */
export function setFinalText(on: boolean): void {
  const { finalText, suggesting } = useSuggestMode.getState();
  if (finalText === on) return;
  useSuggestMode.setState({ finalText: on, ...(on ? { viewing: false } : {}) });
  announce(on ? MODE_WORDS.finalTextOn : suggesting ? MODE_WORDS.finalTextOffSuggesting : MODE_WORDS.finalTextOffEditing);
}

export const useViewing = (): boolean => useSuggestMode(state => state.viewing);
export const useFinalText = (): boolean => useSuggestMode(state => state.finalText && !state.viewing);

// The mode follows the doc the page shows.
function follow(): void {
  const doc = getDocs().project?.id ?? null;
  if (doc === useSuggestMode.getState().doc) return;
  useSuggestMode.setState({ doc, suggesting: doc ? remembered(doc) : false, viewing: false, finalText: false });
}
follow();
useDocs.subscribe(follow);

// ---- the page's own suggestions ---------------------------------------------------------------------------------

const started = new Set<string>();

/** A new suggestion's id, kept as one this page started. */
export function newSuggestionId(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  const id = `sg_${Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')}`;
  started.add(id);
  return id;
}

/** Whether this page started the suggestion (its record may not name the person until the tab is read again). */
export const startedHere = (id: string): boolean => started.has(id);

/** Whether suggestion `id` is the person\u2019s own: started on this page, or theirs and not made by their agent. */
export function mineIn(shadow: Pick<DocState, 'suggestions'>, me: string | null, id: string): boolean {
  if (startedHere(id)) return true;
  const info = shadow.suggestions?.[id];
  return !!me && !!info && info.by === me && info.via !== 'agent';
}
