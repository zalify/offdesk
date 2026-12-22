import type { DeckIndex, Slide } from '@openartifactsai/slides-core';
import type { WordBoxes } from './words.ts';

export interface SceneArrival {
  id: string;
  html: string;
  seconds: number;
  t: number;
  boxes: WordBoxes;
  notes: string;
}

export const displayedScenes = new WeakMap<HTMLElement, Pick<SceneArrival, 't' | 'boxes'>>();

export function arrivalSeconds(index: Pick<DeckIndex, 'moves'>, from: string, to: string): number {
  const entry = index.moves?.[`${from}>${to}`] ?? index.moves?.[`${from}->${to}`] ?? index.moves?.[to];
  return typeof entry === 'number' ? entry : entry?.seconds ?? entry?.duration ?? 2.2;
}

/** Keep just the outgoing frame's own input, never a chain of earlier transitions. */
export function sceneArrival(root: HTMLElement | null, from: Slide, to: Slide, deck: DeckIndex): SceneArrival | undefined {
  const previous = from.children.find(node => node.kind === 'embed' && node.scene);
  if (previous?.kind !== 'embed' || !to.children.some(node => node.kind === 'embed' && node.scene)) return;
  const seconds = arrivalSeconds(deck, from.id, to.id);
  if (seconds === 0) return;
  const saved = root && displayedScenes.get(root);
  return { id: from.id, html: previous.html, notes: from.notes, seconds, t: saved?.t ?? 0, boxes: saved?.boxes ?? {} };
}

/** Estimate narration beats from sentence lengths, allowing a short pause at each boundary. */
export function narrationTimes(notes: string) {
  let cursor = 0;
  const cue: number[] = [];
  for (const clause of notes.split(/[.!?;\u3002\uff1f\uff01\uff1b\n]+/u)) {
    const words = clause.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}]+/gu);
    if (!words) continue;
    cue.push(cursor);
    cursor += Math.max(0.8, words.length / 2.8 + 0.3);
  }
  return { cue: cue.length ? cue : [0], hold: Math.max(3, cursor || 6) };
}
