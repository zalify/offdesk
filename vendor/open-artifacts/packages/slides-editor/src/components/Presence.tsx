/**
 * Presence and following in the slides editor: PresenceView.tsx drawn from
 * the shared presence store (peers, with their colors), the agent store
 * (follow state) and others' cursors.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useMemo, useState, type ReactNode } from 'react';
import { MenuCheckboxItem, MenuSeparator } from '@openartifactsai/ui';
import { useShallow } from 'zustand/react/shallow';
import { followAgent, followedName, FOLLOW_AGENT, useAgent, usePresence, type PeerView } from '../services/agent.ts';
import { offersCursorsRow, toggleOthersCursors, useCursors, useCursorsShown, type CursorView } from '../services/cursors.ts';
import { FollowingBanner, PeerCursorLayer, PresenceMenu, type PresencePeer } from './PresenceView.tsx';

function presencePeer(peer: PeerView): PresencePeer {
  const where = peer.state?.slideIndex ? uiFormat`On slide ${peer.state.slideIndex}` : undefined;
  const drawn = { id: peer.id, name: peer.name, kind: peer.kind, color: peer.color };
  return where ? { ...drawn, where } : drawn;
}

function usePresencePeers(): PresencePeer[] {
  const peers = usePresence((s) => s.peers);
  return useMemo(() => peers.map(presencePeer), [peers]);
}

/** The avatars card at the top right, with the follow menu. */
export function PresenceCard(): ReactNode {
  const peers = usePresencePeers();
  const { following, leading, followers, status } = useAgent(useShallow((s) => ({ following: s.following, leading: s.leading, followers: s.followers, status: s.status })));
  const agentPeer = peers.find((p) => p.kind === 'agent');
  const followingAgent = following === FOLLOW_AGENT || (agentPeer !== undefined && following === agentPeer.id);
  return (
    <PresenceMenu
      peers={peers}
      following={following}
      leading={leading}
      followers={followers}
      agent={status.available ? { name: status.name, following: followingAgent } : null}
      onFollow={(id) => useAgent.getState().follow(id)}
      onLead={(on) => useAgent.getState().setLeading(on)}
      onFollowAgent={(on) => (on ? followAgent() : useAgent.getState().follow(null))}
    />
  );
}

/** "Following Ana · Esc to stop" at the top of the stage while following someone. */
export function FollowingPill(): ReactNode {
  const peers = usePresence((s) => s.peers);
  const name = useAgent((s) => followedName(s, peers));
  const leading = useAgent((s) => s.leading);
  const followers = useAgent((s) => s.followers);
  return <FollowingBanner name={name} leading={leading} followers={followers} onStop={() => (name ? useAgent.getState().follow(null) : useAgent.getState().setLeading(false))} />;
}

/** Peers' cursors over one grid tile. */
export function TileCursors({ id }: { id: string }): ReactNode {
  return <SlideCursors id={id} on="grid" />;
}

/** Peers' cursors over the slide on the stage. */
export function StageCursors({ id }: { id: string }): ReactNode {
  return <SlideCursors id={id} on="stage" />;
}

function SlideCursors({ id, on }: { id: string; on: CursorView }): ReactNode {
  const cursors = useCursors((s) => s.cursors);
  const shown = useCursorsShown((s) => s.shown);
  const peers = usePresencePeers();
  const here = useMemo(
    () => (shown ? Object.entries(cursors).filter(([, cursor]) => cursor.slideId === id && cursor.on === on).map(([peerId, cursor]) => ({ peerId, x: cursor.x, y: cursor.y })) : []),
    [cursors, id, on, shown],
  );
  return <PeerCursorLayer cursors={here} peers={peers} />;
}

/** "Show others’ cursors", for the slide menus: once hidden, or while another person is here. */
export function OthersCursorsRow(): ReactNode {
  const shown = useCursorsShown((s) => s.shown);
  // Decided when the menu opens, so the row does not come and go under the pointer.
  const [offered] = useState(() => offersCursorsRow(usePresence.getState().peers));
  if (!offered) return null;
  return (
    <>
      <MenuSeparator />
      <MenuCheckboxItem checked={shown} closeOnClick onCheckedChange={() => toggleOthersCursors()}>
        {uiText('Show others\u2019 cursors')}
      </MenuCheckboxItem>
    </>
  );
}
