/**
 * The part view in the running editor (lib/part-view.ts has the rules): whether this page is one, the artboard it
 * shows, and the place it tells the Shell. Settled once, when the editor starts, so the page's own address changing
 * later does not turn it on or off.
 */

import { create } from 'zustand';
import { useDocument } from '../state/document.ts';
import { partFragment, partOf, readPartView, type PartShown } from '../lib/part-view.ts';

let asked: boolean | null = null;

/** Whether this page was asked for the part view (read the first time, then kept). */
export function isPartView(): boolean {
  if (asked === null) asked = typeof window !== 'undefined' && readPartView(window);
  return asked;
}

/** The artboard the part view shows; `null` before the canvas is loaded, or when the link named none (the canvas shows). */
export const usePart = create<{ shown: PartShown | null }>()(() => ({ shown: null }));

/** Called with each place the part view comes to (for the Shell). */
const listeners = new Set<(hash: string) => void>();

/** The fragment of what the part view shows, or `null` when it shows none. */
export function partPlace(): string | null {
  const { shown } = usePart.getState();
  return shown ? partFragment(shown, useDocument.getState().canvas) : null;
}

/** Listens for the places the part view comes to. */
export function onPartPlace(listener: (hash: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function show(next: PartShown): void {
  const { shown } = usePart.getState();
  if (shown?.path !== next.path || shown.play !== next.play || shown.preview !== next.preview) usePart.setState({ shown: next });
  const hash = partPlace();
  if (hash) for (const listener of listeners) listener(hash);
}

/**
 * Starts the part view at the artboard in the address, once the canvas is loaded. Returns whether it shows one: a
 * link to no artboard (or a page) leaves the canvas as it is.
 */
export function startPartView(): boolean {
  if (!isPartView()) return false;
  const shown = partOf(location.hash, useDocument.getState().canvas);
  if (shown) usePart.setState({ shown });
  return shown !== null;
}

/**
 * Shows the artboard a fragment names (a host's `goto`): an artboard link moves there; any other place leaves the
 * view where it is and says where that is. A preview stays a preview. Returns whether it moved.
 */
export function gotoPart(hash: string): boolean {
  const shown = partOf(hash, useDocument.getState().canvas);
  const current = usePart.getState().shown;
  if (shown) show({ ...shown, preview: shown.preview || current?.preview === true });
  else if (current) show(current);
  return shown !== null;
}

/** A prototype link followed in the part view: the artboard it reaches plays there (in the preview, if it is one). */
export function followPart(path: string): boolean {
  if (!useDocument.getState().canvas.boards[path]) return false;
  show({ path, play: true, preview: usePart.getState().shown?.preview === true });
  return true;
}
