import { isSafeHref } from '@openartifactsai/slides-core';
import { storedJson } from '@openartifactsai/editor-kit';
import { SLIDE_FRAGMENT } from '@openartifactsai/protocol';
import { editorInCard } from '../lib/inline-view.ts';
import { deckLink, linkedSlide, onlySuffix, readSlideLink, type OnlyPlace } from '../lib/slide-link.ts';
import { deckOrder, useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { session } from './session.ts';

export function localSlide(href: string): string | null {
  return deckLink(href, location.href, deckOrder(useDeck.getState()));
}

/** Follow a link from the canvas, a text field or a link card. */
export function openAddress(href: string): void {
  const id = localSlide(href);
  if (id) {
    const view = useView.getState();
    if (view.textEdit) view.endTextEdit();
    if (view.mode !== 'edit') view.setMode('edit');
    view.showSlide(id);
  } else if (isSafeHref(href)) window.open(href, '_blank', 'noopener,noreferrer');
}

/** The marker distinguishes numeric slide ids from older positional links. */
export function slideHash(id: string): string {
  return `#slide-~${id}`;
}

/** True for a slide link that asks for the slide on its own. */
function asksSlideOnly(hash: string): boolean {
  return readSlideLink(hash)?.only === true;
}

export function slideFromHash(hash: string = location.hash): string | null {
  const link = readSlideLink(hash);
  return link ? linkedSlide(link, deckOrder(useDeck.getState())) : null;
}

function positionStore(storage: () => Storage) {
  return storedJson<string>(`open-artifacts-slides:position:${session().artifact.id}`, value => typeof value === 'string' ? value : null, storage);
}

/** Explicit links win over the last slide seen in this tab or artifact. */
export function initialSlide(order = deckOrder(useDeck.getState())): string | null {
  const saved = editorInCard() ? null : positionStore(() => sessionStorage).read() ?? positionStore(() => localStorage).read();
  const link = readSlideLink(location.hash);
  return (link && linkedSlide(link, order)) ?? (saved && order.includes(saved) ? saved : order[0] ?? null);
}

/** The place last reported, to answer a link to a slide that is not there. */
let reported: string | null = null;

function showPlace(hash: string): void {
  reported = hash;
  if (location.hash !== hash) history.replaceState(history.state, '', hash);
  session().shell?.currentSlide(hash);
}

/** A slide can be on screen in either the editor or the presenter; shown on its own, the place says where. */
export function reportSlide(id: string, only?: OnlyPlace): void {
  showPlace(slideHash(id) + (only ? onlySuffix(only) : ''));
  if (editorInCard()) return;
  positionStore(() => sessionStorage).write(id);
  positionStore(() => localStorage).write(id);
}

export function startLocationSync(): void {
  const shell = session().shell;
  function report(): void {
    const current = useView.getState().current;
    if (current) reportSlide(current);
  }

  function follow(hash: string): void {
    if (!SLIDE_FRAGMENT.test(hash)) return;
    const id = slideFromHash(hash);
    const view = useView.getState();
    if (!id) {
      if (reported) showPlace(reported);
      else report();
      return;
    }
    if (asksSlideOnly(hash)) {
      if (view.mode !== 'edit') view.setMode('edit');
      view.present({ start: id, speaker: false, only: true });
      return;
    }
    if (view.presenting) {
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      view.present(null);
    }
    if (view.mode !== 'edit') view.setMode('edit');
    if (id === view.current) { report(); return; }
    view.showSlide(id);
  }

  const opening = location.hash;
  if (asksSlideOnly(opening)) follow(opening);
  else report();
  useView.subscribe((state, previous) => {
    if (state.current !== previous.current) report();
  });
  shell?.onCommand(command => {
    if (command.cmd === 'goto_slide') follow(command.hash);
  });
  window.addEventListener('hashchange', () => follow(location.hash));
}
