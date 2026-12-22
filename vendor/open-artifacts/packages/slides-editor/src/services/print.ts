/**
 * Printing the deck: every slide that is not skipped, at full size, one to a
 * page, through the browser's print dialog. Only the slides print; the editor
 * around them does not.
 */

import { uiText } from '../i18n/locale.ts';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { SLIDE_HEIGHT, SLIDE_WIDTH, type Slide } from '@openartifactsai/slides-core';
import { deckOrder, useDeck } from '../state/deck.ts';
import { assertMayExport } from '@openartifactsai/editor-kit';
import { maybeSession } from './session.ts';
import { fontsReady } from '../render/fonts.ts';
import { embedStillsReady } from '../render/embed-still.ts';
import { PrintDeck } from '../components/PrintDeck.tsx';

export const PRINT_LOADING = uiText('This is still loading. You can print when it\u2019s done.');
export const PRINT_NOTHING = uiText('This can\u2019t be printed as it is. You may be able to export a PDF instead.');

const ROOT_ID = 'open-artifacts-print';
/** How long printing waits for pictures to load. */
const PICTURES_WAIT_MS = 5000;

// The deck's aspect ratio is applied after the module loads.
const printStyles = (): string =>
  `#${ROOT_ID}{position:fixed;left:-100000px;top:0;pointer-events:none}` +
  `@media print{@page{size:${SLIDE_WIDTH}px ${SLIDE_HEIGHT}px;margin:0}` +
  `html,body{margin:0!important;padding:0!important;background:#fff!important;overflow:visible!important;height:auto!important}` +
  `body>:not(#${ROOT_ID}){display:none!important}` +
  `#${ROOT_ID}{position:static!important;left:auto!important}` +
  `#${ROOT_ID}>[data-print-slide]{print-color-adjust:exact;-webkit-print-color-adjust:exact}}`;

/** Why the deck can't be printed now, or null when it can. */
export function printRefusal(): string | null {
  const deck = useDeck.getState();
  if (deck.status !== 'ready') return PRINT_LOADING;
  if (typeof window.print !== 'function') return uiText('This browser cannot print slides. Download the deck as a PDF instead.');
  return printableSlides().length === 0 ? PRINT_NOTHING : null;
}

/** The slides that print, in order. */
function printableSlides(): { id: string; slide: Slide }[] {
  const deck = useDeck.getState();
  return deckOrder(deck).flatMap((id) => {
    const entry = deck.slides[id];
    return entry && !entry.held && !entry.slide.hidden ? [{ id, slide: entry.slide }] : [];
  });
}

const frames = (): Promise<void> => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));

/** Waits until the pictures in `root` have loaded (or failed), for at most a few seconds. */
async function picturesLoaded(root: HTMLElement): Promise<void> {
  const images = [...root.querySelectorAll('img')];
  const stop = new AbortController();
  const pending = images.map(async (img) => {
    if (!img.complete) await new Promise<void>((done) => {
      const options = { once: true, signal: stop.signal };
      img.addEventListener('load', () => done(), options);
      img.addEventListener('error', () => done(), options);
    });
    await img.decode?.().catch(() => {});
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.all(pending),
      new Promise<void>((done) => { timer = setTimeout(done, PICTURES_WAIT_MS); }),
    ]);
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

let printing = false;

/** Opens the print dialog with the deck's slides. Returns the reason when it can't. */
export async function printDeck(): Promise<string | null> {
  const refusal = printRefusal();
  if (printing) return uiText('A print job is already in progress.');
  if (refusal !== null) return refusal;
  printing = true;
  const style = document.createElement('style');
  style.textContent = printStyles();
  const host = document.createElement('div');
  host.id = ROOT_ID;
  host.setAttribute('aria-hidden', 'true');
  document.head.append(style);
  document.body.append(host);
  const root = createRoot(host);
  let stopped = false;
  let fallback: ReturnType<typeof setTimeout> | undefined;
  const done = (): void => {
    if (stopped) return;
    stopped = true;
    clearTimeout(fallback);
    window.removeEventListener('afterprint', done);
    window.removeEventListener('pagehide', done);
    root.unmount();
    host.remove();
    style.remove();
    printing = false;
  };
  try {
    await assertMayExport(maybeSession()?.downloads);
    root.render(createElement(PrintDeck, { slides: printableSlides() }));
    await frames();
    await Promise.all([fontsReady(), embedStillsReady(host)]);
    await picturesLoaded(host);
    await frames();
    await assertMayExport(maybeSession()?.downloads);
    window.addEventListener('afterprint', done, { once: true });
    window.addEventListener('pagehide', done, { once: true });
    window.print();
    // A dismissed dialog need not send afterprint. Each attempt owns just its own surface.
    if (!stopped) fallback = setTimeout(done, 1500);
    return null;
  } catch (error) {
    done();
    throw error;
  }
}
