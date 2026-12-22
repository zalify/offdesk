/**
 * Embeds from outside their view: which embeds are stopped, and what the
 * keyboard can do with one.
 *
 * - Enter on a selected embed that runs *uses* it: its frame gets the
 *   keyboard until Escape inside it comes back to the board
 *   ({@link enterEmbed}).
 * - Enter on an embed stopped for taking the keyboard or for not
 *   responding, or one not responding now, runs it again
 *   ({@link runEmbedAgain}); so does its view's "Run it again" button.
 * - F2 still edits the HTML.
 *
 * A stop is kept here, by element and HTML, so it outlasts the view (an
 * embed scrolled away and back stays stopped) and ends when the HTML is
 * edited. Each mounted frame registers how to hand it the keyboard
 * ({@link registerEmbedFrame}).
 *
 * No React and no DOM beyond moving focus, so it is unit-tested.
 */

import { create } from 'zustand';
import { type ElementId, type HtmlElement } from '@openartifactsai/whiteboard-core';
import { announce, announceIfIdle } from '../services/announce.ts';
import { useSelection } from '../state/selection.ts';
import { canRunEmbedAgain, embedRefusal, EMBED_RUNS_AGAIN_MESSAGE, EMBED_SILENCE_MESSAGES, EMBED_SILENT_STOPS_SAY_MS, type EmbedShown, type EmbedStopReason } from './embed.ts';

/** A stopped embed: why, and the HTML it was stopped running. */
export interface EmbedStop {
  html: string;
  reason: EmbedStopReason;
}

interface EmbedStopsState {
  /** Stopped embeds by element. */
  stops: ReadonlyMap<ElementId, EmbedStop>;
  /** What each mounted embed shows (left out: empty, refused, or stopped for good). */
  shown: ReadonlyMap<ElementId, EmbedShown>;
}

/** The stopped embeds. */
export const useEmbedStops = create<EmbedStopsState>()(() => ({ stops: new Map(), shown: new Map() }));

/** Records what the view of embed `id` shows (`undefined`: nothing the keyboard can run). */
export function setEmbedShown(id: ElementId, shown: EmbedShown | undefined): void {
  const current = useEmbedStops.getState().shown;
  if (current.get(id) === shown) return;
  const next = new Map(current);
  if (shown === undefined) next.delete(id);
  else next.set(id, shown);
  useEmbedStops.setState({ shown: next });
}

type RunAgainListener = (id: ElementId) => void;
const runAgainListeners = new Set<RunAgainListener>();

let silentStops = 0;

/** Notes an embed stopped for not responding; the board says how many it stopped once they settle. */
export function noteEmbedSilentStop(): void {
  silentStops += 1;
  if (silentStops > 1) return;
  setTimeout(() => {
    const count = silentStops;
    silentStops = 0;
    announceIfIdle(EMBED_SILENCE_MESSAGES.stopped(count));
  }, EMBED_SILENT_STOPS_SAY_MS);
}

/** Listens to embeds being run again after not responding; returns a function that stops listening. */
export function onEmbedRunAgain(listener: RunAgainListener): () => void {
  runAgainListeners.add(listener);
  return () => runAgainListeners.delete(listener);
}

/** Why the embed `id` running `html` is stopped, if it is (a stop of other HTML no longer counts). */
export function embedStopFor(stops: ReadonlyMap<ElementId, EmbedStop>, id: ElementId, html: string): EmbedStopReason | undefined {
  const stop = stops.get(id);
  return stop !== undefined && stop.html === html ? stop.reason : undefined;
}

/** Stops the embed `id` running `html`. */
export function stopEmbed(id: ElementId, html: string, reason: EmbedStopReason): void {
  const stops = new Map(useEmbedStops.getState().stops);
  stops.set(id, { html, reason });
  useEmbedStops.setState({ stops });
}

/** Forgets the stop of embed `id`, so it runs again. */
export function clearEmbedStop(id: ElementId): void {
  const current = useEmbedStops.getState().stops;
  if (!current.has(id)) return;
  const stops = new Map(current);
  stops.delete(id);
  useEmbedStops.setState({ stops });
}

/**
 * What an embed is to the keyboard: `'runs'` (Enter uses it), `'off'`
 * (stopped for taking the keyboard or for not responding, or not
 * responding now; Enter runs it again), or `undefined` (empty, refused or
 * stopped for good: Enter edits it like any item).
 */
export function embedKeyState(
  element: HtmlElement,
  stops: ReadonlyMap<ElementId, EmbedStop> = useEmbedStops.getState().stops,
  shown: ReadonlyMap<ElementId, EmbedShown> = useEmbedStops.getState().shown,
): 'runs' | 'off' | undefined {
  if (element.html.trim() === '' || embedRefusal(element.html) !== undefined) return undefined;
  const reason = embedStopFor(stops, element.id, element.html);
  if (reason !== undefined) return canRunEmbedAgain(reason) ? 'off' : undefined;
  return shown.get(element.id) === 'hung' ? 'off' : 'runs';
}

/** What Enter does to a selected embed: use it, run it again, or nothing special. */
export function embedEnterAction(element: HtmlElement): 'use' | 'run-again' | undefined {
  const state = embedKeyState(element);
  return state === 'runs' ? 'use' : state === 'off' ? 'run-again' : undefined;
}

/* ------------------------------------------------------------------------ */
/* Frames                                                                   */
/* ------------------------------------------------------------------------ */

/** What a mounted embed frame offers the keyboard, and the board's picture. */
export interface EmbedFrameControl {
  /** Hands the frame the keyboard (it is selected alone first). */
  use(): void;
  /** Whether the frame's page is running and can be drawn. */
  drawable?(): boolean;
  /** The frame's page drawn `width` × `height` pixels; `null` when it could not be. */
  shoot?(width: number, height: number): Promise<ImageData | null>;
}

const frames = new Map<ElementId, EmbedFrameControl>();

/** Registers the mounted frame of embed `id`; returns a function that unregisters it. */
export function registerEmbedFrame(id: ElementId, control: EmbedFrameControl): () => void {
  frames.set(id, control);
  return () => {
    if (frames.get(id) === control) frames.delete(id);
  };
}

/** Whether embed `id` has a running frame that can draw its page. */
export function embedDrawable(id: ElementId): boolean {
  return frames.get(id)?.drawable?.() === true;
}

/** Embed `id`'s page drawn `width` × `height` pixels; `null` when it has no running frame or could not be drawn. */
export async function shootEmbed(id: ElementId, width: number, height: number): Promise<ImageData | null> {
  return (await frames.get(id)?.shoot?.(width, height)) ?? null;
}

/** Uses embed `id` (Enter on it): selects it alone and hands its frame the keyboard. `false` when it has no frame. */
export function enterEmbed(id: ElementId): boolean {
  const frame = frames.get(id);
  if (frame === undefined) return false;
  useSelection.getState().select([id]);
  frame.use();
  return true;
}

/** The board's own focus home (its surface). */
export function focusBoardHome(): void {
  if (typeof document === 'undefined') return;
  document.querySelector<HTMLElement>('.wb-surface')?.focus({ preventScroll: true });
}

/** Whether a DOM node is in the selection's bar. */
export function isInSelectionBar(node: EventTarget | null | undefined): boolean {
  if (typeof Element === 'undefined' || !(node instanceof Element)) return false;
  return node.closest('[data-wb-region="selection"]') !== null;
}

/**
 * Runs a stopped or unresponsive embed again: selects it alone, keeps the
 * keyboard on the board, and says so. One that was not responding shows
 * that it is starting before its frame loads again, and other embeds that
 * are holding up the page are stopped with it.
 */
export function runEmbedAgain(id: ElementId): void {
  const kept = useEmbedStops.getState().stops.get(id)?.reason === 'keyboard';
  useSelection.getState().select([id]);
  clearEmbedStop(id);
  focusBoardHome();
  if (!kept) for (const listener of [...runAgainListeners]) listener(id);
  announce(EMBED_RUNS_AGAIN_MESSAGE);
}
