/**
 * The rules of following, without side effects (unit-tested): the board
 * area a peer sees, and how often another page's "Follow me" is followed
 * on its own.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { followViewArea, type Box } from '@openartifactsai/whiteboard-core';
import type { CollabPeer } from './peers.ts';

/** How often a leader publishes its serial again (ms), for late joiners. */
export const LEADING_REBROADCAST_MS = 3000;

export { AUTO_FOLLOW_WINDOW_MS, FOLLOW_LOOP_GRACE_MS, MAX_AUTO_FOLLOWS, allowAutoFollow, followerCount, followsBack } from '@openartifactsai/editor-kit';

/** The board area a peer sees: their published view, else their camera and viewport. */
export function peerViewArea(peer: CollabPeer): Box | undefined {
  if (peer.view) return peer.view;
  if (peer.camera && peer.viewport) return followViewArea(peer.camera, { w: peer.viewport.w, h: peer.viewport.h, top: 0, bottom: 0 });
  return undefined;
}

/** Who asks everyone to follow now: of the others with a place on the board, the latest to ask. */
export function askingPeer(peers: Iterable<CollabPeer>, selfId: string): CollabPeer | undefined {
  let latest: CollabPeer | undefined;
  for (const peer of peers) {
    if (peer.id === selfId || peer.kind !== 'person' || peer.leading === undefined || peerViewArea(peer) === undefined) continue;
    if (latest === undefined || peer.leading > (latest.leading ?? 0)) latest = peer;
  }
  return latest;
}

/** What a screen reader hears when following begins and ends. */
export const FOLLOW_STOP_WORDS = {
  began: (name: string): string => uiFormat`Following ${name}. Press Escape to stop.`,
  stopped: (name: string | undefined): string => (name === undefined ? uiText('Stopped following them.') : uiFormat`Stopped following ${name}.`),
  left: uiText('The person you were following left.'),
  unasked: (name: string): string => uiFormat`${name} is no longer asking everyone to follow.`,
} as const;
