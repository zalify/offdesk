/**
 * Following another person on the canvas: the view goes to their page and
 * shows what they see, and keeps up as they move. A press, wheel or key on
 * the canvas, Escape, or Stop ends it; so does their leaving.
 */

import { create } from 'zustand';
import { isTextField } from '@openartifactsai/editor-kit';
import { useView, MIN_ZOOM } from '../state/view.ts';
import { useDocument } from '../state/document.ts';
import { usePresence, type DesignPeer } from './presence.ts';
import { glideTo, haltGlide, viewportSize } from './viewport.ts';
import { announce } from './announce.ts';
import { FOLLOW_WORDS, cameraShowing } from '../lib/peer-follow.ts';

export { FOLLOW_WORDS, peersByPage } from '../lib/peer-follow.ts';

interface PeerFollowState {
  /** The person followed, by presence id, and the name they had. */
  id: string | null;
  name: string;
}

export const usePeerFollow = create<PeerFollowState>(() => ({ id: null, name: '' }));

/** Last place gone to, so the same view isn't glided to again. */
let lastPlace = '';

function goTo(peer: DesignPeer): void {
  const state = peer.state;
  if (!state?.view) return;
  const place = JSON.stringify([state.page, state.view]);
  if (place === lastPlace) return;
  lastPlace = place;
  const view = useView.getState();
  const pages = useDocument.getState().canvas.pages ?? [];
  if (state.page && state.page !== view.page && pages.some((page) => page.id === state.page)) view.setPage(state.page);
  glideTo(cameraShowing(state.view, viewportSize, MIN_ZOOM), 300);
}

/** Ends following; `say` is what a screen reader hears. */
export function stopFollowingPeer(say?: string): void {
  const { id, name } = usePeerFollow.getState();
  if (!id) return;
  usePeerFollow.setState({ id: null, name: '' });
  lastPlace = '';
  haltGlide();
  announce(say ?? FOLLOW_WORDS.stopped(name));
}

/** Follows a person (or stops, when they are already followed). */
export function followPeer(peer: DesignPeer): void {
  if (usePeerFollow.getState().id === peer.id) {
    stopFollowingPeer();
    return;
  }
  usePeerFollow.setState({ id: peer.id, name: peer.name });
  lastPlace = '';
  announce(FOLLOW_WORDS.started(peer.name));
  goTo(peer);
}


let started = false;

/** Keeps the view with the person followed, and ends following when the viewer takes over. */
export function startPeerFollow(): void {
  if (started) return;
  started = true;
  usePresence.subscribe((state) => {
    const { id, name } = usePeerFollow.getState();
    if (!id) return;
    const peer = state.peers.find((each) => each.id === id);
    if (!peer) stopFollowingPeer(FOLLOW_WORDS.left);
    else if (!peer.state?.view) stopFollowingPeer(FOLLOW_WORDS.gone(name));
    else goTo(peer);
  });
  const onCanvas = (target: EventTarget | null) => target instanceof Element && target.closest('[data-canvas-surface]') !== null;
  const takeOver = (event: Event): void => {
    if (usePeerFollow.getState().id && onCanvas(event.target)) stopFollowingPeer();
  };
  window.addEventListener('pointerdown', takeOver, true);
  window.addEventListener('wheel', takeOver, { capture: true, passive: true });
  window.addEventListener(
    'keydown',
    (event) => {
      if (!usePeerFollow.getState().id) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (isTextField(target)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        stopFollowingPeer();
      } else if (!['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(event.key) && target?.closest('[data-follow-chip]') == null) {
        stopFollowingPeer();
      }
    },
    true,
  );
}
