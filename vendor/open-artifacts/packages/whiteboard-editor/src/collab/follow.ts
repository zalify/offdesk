/**
 * Following and "Follow me".
 *
 * Following a peer eases this page's camera toward the board area they see
 * (their published `view`, clear of their chrome) on every frame, until the
 * person moves the view themselves, presses Escape, the peer leaves or the
 * peer starts following this page back. When they are on another page of
 * the board, that page opens first (not while the person is typing in an
 * item, and at most once a second). The page publishes whom it follows
 * (`follows`), so a leader can count followers and a loop can end.
 *
 * "Follow me" publishes a `leading` serial; other pages follow a new serial
 * on their own (a few times a minute at most, so nobody is dragged around
 * by a stream of requests) and stop when the leader stops.
 */

import { uiText } from '../i18n/locale.ts';
import { boardPages, cameraFittingArea, easeCameraToward, FIRST_PAGE_ID } from '@openartifactsai/whiteboard-core';
import { toast } from '@openartifactsai/ui';
import { clampZoom } from '../lib/camera.ts';
import { openPage } from '../services/pages.ts';
import { maybeSession } from '../services/session.ts';
import { useBoard } from '../state/board.ts';
import { useCamera, zoomRange } from '../state/camera.ts';
import { usePresence } from '../state/presence.ts';
import { useSelection } from '../state/selection.ts';
import { announce } from './announce.ts';
import { allowAutoFollow, FOLLOW_STOP_WORDS, followsBack, LEADING_REBROADCAST_MS, peerViewArea } from './follow-rules.ts';
import { useCollabPeers } from './peers.ts';
import { publishPresence } from './presence.ts';

export { allowAutoFollow, AUTO_FOLLOW_WINDOW_MS, followerCount, LEADING_REBROADCAST_MS, MAX_AUTO_FOLLOWS, peerViewArea } from './follow-rules.ts';

/** True when a camera write came from the follow loop, not the person. */
let driving = false;

/** The least time between two page turns while following, ms. */
const FOLLOW_TURN_GAP_MS = 1000;

/** Why "Follow me" is not offered. */
export const FOLLOW_MESSAGES = {
  viewOnly: uiText('With view-only access you cannot ask others to follow'),
  alone: uiText('Nobody else here can follow right now'),
} as const;

/** Starts following and "Follow me"; returns a function that stops. */
export function startFollow(): () => void {
  const session = maybeSession();
  if (!session?.room) return () => {};
  // Only editors ask everyone to follow them (commenters and viewers follow).
  const canLead = session.canEdit;
  const stops: Array<() => void> = [];

  // ---- following: ease toward the peer's view every frame ----
  let frame = 0;
  let last = 0;
  let turnedAt = -Infinity;
  const step = (time: number): void => {
    frame = 0;
    const id = usePresence.getState().following;
    if (id === null) return;
    const peer = useCollabPeers.getState().peers.get(id);
    const theirPage = peer === undefined ? undefined : (peer.page ?? FIRST_PAGE_ID);
    const { page: open, whole } = useBoard.getState();
    if (theirPage !== undefined && theirPage !== open && boardPages(whole.content).some((listed) => listed.id === theirPage)) {
      if (time - turnedAt >= FOLLOW_TURN_GAP_MS && useSelection.getState().editing === null) {
        turnedAt = time;
        driving = true;
        try {
          openPage(theirPage);
        } finally {
          driving = false;
        }
      }
      last = time;
      frame = requestAnimationFrame(step);
      return;
    }
    const area = peer ? peerViewArea(peer) : undefined;
    const state = useCamera.getState();
    if (area) {
      const { min, max } = zoomRange();
      const viewport = { w: state.width, h: state.height, top: state.insets.top, bottom: state.insets.bottom };
      const target = cameraFittingArea(area, viewport, (zoom) => clampZoom(zoom, min, max));
      const next = easeCameraToward(state.camera, target, last === 0 ? 16 : Math.min(100, time - last), { w: state.width, h: state.height });
      driving = true;
      try {
        state.setCamera(next);
      } finally {
        driving = false;
      }
    }
    last = time;
    frame = requestAnimationFrame(step);
  };
  const run = (): void => {
    if (frame === 0) {
      last = 0;
      frame = requestAnimationFrame(step);
    }
  };
  stops.push(() => {
    if (frame !== 0) cancelAnimationFrame(frame);
    frame = 0;
  });

  // Who is followed changes: publish and announce it, and start or stop the loop.
  let autoFollowed: string | null = null;
  let followedSince = 0;
  let followedName: string | undefined;
  /** What to say when following ends next, when it is not the person stopping it. */
  let stopWords: string | undefined;
  stops.push(
    usePresence.subscribe((state, previous) => {
      if (state.following === previous.following) return;
      if (state.following !== autoFollowed) autoFollowed = null;
      publishPresence({ follows: state.following });
      if (state.following !== null) {
        followedSince = Date.now();
        followedName = useCollabPeers.getState().peers.get(state.following)?.name;
        stopWords = undefined;
        announce(FOLLOW_STOP_WORDS.began(followedName ?? 'someone'));
        run();
      } else if (previous.following !== null) {
        const gone = !useCollabPeers.getState().peers.has(previous.following);
        announce(stopWords ?? (gone ? FOLLOW_STOP_WORDS.left : FOLLOW_STOP_WORDS.stopped(followedName)));
        stopWords = undefined;
      }
    }),
  );
  // The person followed follows this page back: following ends.
  stops.push(
    useCollabPeers.subscribe((state) => {
      const id = usePresence.getState().following;
      if (id === null) return;
      const peer = state.peers.get(id);
      if (peer !== undefined) followedName = peer.name;
      if (!followsBack(peer, session.peerId, followedSince, Date.now())) return;
      stopWords = FOLLOW_STOP_WORDS.stopped(peer?.name);
      usePresence.getState().follow(null);
    }),
  );

  // Moving the view yourself stops following.
  stops.push(
    useCamera.subscribe((state, previous) => {
      if (!driving && state.camera !== previous.camera && state.width === previous.width && state.height === previous.height && usePresence.getState().following !== null) {
        usePresence.getState().follow(null);
      }
    }),
  );
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented || usePresence.getState().following === null) return;
    usePresence.getState().follow(null);
  };
  window.addEventListener('keydown', onKey);
  stops.push(() => window.removeEventListener('keydown', onKey));

  // ---- leading: "Follow me" ----
  let serial = 0;
  let rebroadcast: ReturnType<typeof setInterval> | undefined;
  const lead = (on: boolean): void => {
    if (rebroadcast !== undefined) clearInterval(rebroadcast);
    rebroadcast = undefined;
    if (!on) {
      publishPresence({ leading: null });
      return;
    }
    serial = Date.now();
    publishPresence({ leading: serial });
    rebroadcast = setInterval(() => publishPresence({ leading: serial }), LEADING_REBROADCAST_MS);
  };
  stops.push(
    usePresence.subscribe((state, previous) => {
      if (state.leading === previous.leading) return;
      if (state.leading && !canLead) {
        toast.add({ title: FOLLOW_MESSAGES.viewOnly });
        usePresence.getState().setLeading(false);
        return;
      }
      lead(state.leading);
      if (state.leading && useCollabPeers.getState().peers.size === 0) toast.add({ title: FOLLOW_MESSAGES.alone });
      announce(state.leading ? uiText('You asked everyone to follow you') : uiText('Stopped asking others to follow'));
    }),
  );
  stops.push(() => {
    if (rebroadcast !== undefined) clearInterval(rebroadcast);
    if (usePresence.getState().leading) publishPresence({ leading: null });
    if (usePresence.getState().following !== null) publishPresence({ follows: null });
  });

  // ---- others' "Follow me": follow new serials, unfollow when they stop ----
  const seen = new Map<string, number>();
  let autoTimes: number[] = [];
  stops.push(
    useCollabPeers.subscribe((state) => {
      for (const [id, peer] of state.peers) {
        const known = seen.get(id);
        if (peer.leading === undefined) {
          seen.delete(id);
          if (known !== undefined && autoFollowed === id && usePresence.getState().following === id) {
            autoFollowed = null;
            stopWords = FOLLOW_STOP_WORDS.unasked(peer.name);
            usePresence.getState().follow(null);
          }
          continue;
        }
        if (known === peer.leading) continue;
        seen.set(id, peer.leading);
        if (usePresence.getState().leading || usePresence.getState().following === id) continue;
        const decision = allowAutoFollow(autoTimes, Date.now());
        autoTimes = decision.times;
        if (!decision.allowed) continue;
        usePresence.getState().follow(id);
        autoFollowed = id;
      }
      for (const id of [...seen.keys()]) if (!state.peers.has(id)) seen.delete(id);
    }),
  );

  if (usePresence.getState().following !== null) {
    followedSince = Date.now();
    publishPresence({ follows: usePresence.getState().following });
    run();
  }
  return () => {
    for (const stop of stops.reverse()) stop();
  };
}
