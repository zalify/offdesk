import { useMemo } from 'react';
import { create } from 'zustand';
import { TWEAKS_SETTINGS, fieldlessTextBoxes, withoutCopyNodes, type EditableWord, type RetypedLine, type ShownText, type TextBox } from '@openartifactsai/motion-core';
import { selectParts, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { partIndexAt } from '../layers/stretch.ts';
import { filmScan, inSteadyOrder, sceneOwnSites, wordList } from './text-model.ts';

export interface TextState {
  /** The stage's text nodes while it is watched (paused), else none. */
  nodes: readonly ShownText[];
  /** The stage is watched and has not told its text nodes yet. */
  waiting: boolean;
  /** The retyped lines the stage on show was loaded with. */
  shown: readonly RetypedLine[];
  /** Lines this page just wrote, ahead of the decoded film; `null` once it caught up. */
  typed: readonly RetypedLine[] | null;
  /** The line whose field has focus, as it was then, and the list's order then. */
  held: EditableWord | null;
  order: readonly string[] | null;
  /** The line under the pointer on the picture or in the panel. */
  near: string | null;
  /** A word clicked on the picture: its field takes focus (`seq` tells two clicks on one word apart). */
  /** The line whose field the panel shows; `quiet`: scrolled to without focus (a tap, which would raise the keyboard). */
  asked: { id: string; seq: number; quiet?: true } | null;
}

let asks = 0;

export const useText = create<TextState>()(() => ({ nodes: [], waiting: false, shown: [], typed: null, held: null, order: null, near: null, asked: null }));

const NO_LINES: readonly RetypedLine[] = [];

/** The lines as typed: this page's latest write, else the film's record. */
export function useTypedLines(): readonly RetypedLine[] {
  const typed = useText((s) => s.typed);
  const recorded = useFilm((s) => s.records.retyped?.lines ?? NO_LINES);
  return typed ?? recorded;
}

/** The lines listed under Text and laid over the picture, and the boxes of words the code gives no field. */
export function useEditableWords(): { words: EditableWord[]; fieldless: TextBox[] } {
  const film = useFilm((s) => s.film);
  const scenes = useFilm((s) => s.scenes);
  const nodes = useText((s) => s.nodes);
  const shown = useText((s) => s.shown);
  const held = useText((s) => s.held);
  const order = useText((s) => s.order);
  const typed = useTypedLines();
  const retouched = useFilm((s) => s.records.retouched);
  const parts = useFilm(selectParts);
  const scene = usePlayback((s) => (s.playing || scenes === null ? null : (parts[partIndexAt(parts, s.time)]?.key ?? null)));
  return useMemo(() => {
    const sites = sceneOwnSites(film, filmScan(film)?.sites ?? [], scene);
    const words = wordList({ nodes, keptLine: held?.line ?? null, sites, shown, typed, elsewhere: TWEAKS_SETTINGS.elsewhere && scenes !== null, retouched });
    return { words: inSteadyOrder(words, order, held), fieldless: fieldlessTextBoxes({ nodes: withoutCopyNodes(nodes), sites, shown, typed }) };
  }, [film, scenes, scene, nodes, shown, typed, held, order, retouched]);
}

/** The word tapped last on the picture (asked for quietly): it stays marked, and typing on it goes to its field. */
export const tappedWord = (state: Pick<TextState, 'asked'>): string | null => (state.asked?.quiet === true ? state.asked.id : null);

/** A key that types or moves the caret in a field (no shortcut, and not Space, which presses the word). */
export function isWordTypingKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>): boolean {
  if (event.metaKey || (event.ctrlKey && !event.altKey)) return false;
  return (event.key.length === 1 && event.key !== ' ') || CARET_KEYS.has(event.key);
}

const CARET_KEYS = new Set(['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

/** Tab with no modifier. */
export const isPlainTabKey = (event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'metaKey' | 'ctrlKey' | 'altKey'>): boolean =>
  event.key === 'Tab' && !event.shiftKey && !event.metaKey && !event.ctrlKey && !event.altKey;

/** Asks the panel to focus the field of the line `id`, or with `quiet` only to scroll to it. */
export function askForWord(id: string, quiet = false): void {
  asks += 1;
  useText.setState({ asked: { id, seq: asks, ...(quiet ? { quiet: true as const } : {}) } });
}
