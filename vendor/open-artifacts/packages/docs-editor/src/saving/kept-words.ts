/**
 * Words a tab could not save (someone else took out the text they went into, or the doc refused them), kept at the top
 * of the page until the person copies them back in or deletes them, so nothing typed is lost without a trace. They are
 * kept on this page only: a reload lets them go.
 */
import { create } from 'zustand';

export interface KeptWords {
  id: number;
  /** The tab they were typed in: they show while it is open. */
  tab: string;
  /** The whole text, a line for each place it went in. */
  text: string;
}

interface KeptState {
  items: KeptWords[];
}

export const useKeptWords = create<KeptState>(() => ({ items: [] }));

let lastId = 0;

/** Keeps `text` from `tab` at the top of the page. Nothing to keep, nothing kept. */
export function keepWords(tab: string, text: string): void {
  if (!text.trim()) return;
  const item = { id: ++lastId, tab, text };
  useKeptWords.setState(state => ({ items: [...state.items, item] }));
}

/** Lets one kept text go. */
export function deleteKeptWords(id: number): void {
  useKeptWords.setState(state => ({ items: state.items.filter(item => item.id !== id) }));
}

/** How many kept texts show before the rest fold under a line that says how many more there are. */
export const KEPT_SHOWN = 3;

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

export const KEPT_TRAY_WORDS = {
  line: 'This text couldn’t be put back. Copy it and paste it where you want it:',
  copy: 'Copy',
  copied: 'Copied',
  /** The text is selected for the person to copy, when the page may not. */
  manual: isMac ? 'Press ⌘C' : 'Press Ctrl+C',
  delete: 'Delete text',
  deleteTitle: 'Delete this text?',
  deleteBody: 'This cannot be undone.',
  cancel: 'Cancel',
  more: (n: number) => `${n} more ${n === 1 ? 'snippet is' : 'snippets are'} kept here — nothing is dropped.`,
  showAll: 'Show all',
  showFewer: 'Show fewer',
  /** Said in the notice of words that were kept. */
  kept: 'It’s kept at the top of the page.',
} as const;
