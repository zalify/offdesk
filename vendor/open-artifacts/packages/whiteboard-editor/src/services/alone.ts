/** Learns from the host whether the board is one person's (`state/alone.ts`). */

import { useCollabPeers } from '../collab/peers.ts';
import { useAlone } from '../state/alone.ts';
import { maybeSession } from './session.ts';

/**
 * Asks the host who has the board: with no live room, or nobody but the
 * owner and no other person here (the owner's other tabs and the agent
 * do not count), it is one person's. Someone else arriving makes it shared. Returns the stop of the watch.
 */
export function learnWhetherAlone(): () => void {
  const room = maybeSession()?.room;
  const me = maybeSession()?.viewer.id;
  let owned = !room;
  const settle = (): void => {
    const others = [...useCollabPeers.getState().peers.values()].some((peer) => peer.kind === 'person' && peer.user !== me);
    const alone = owned && !others;
    if (useAlone.getState().alone !== alone) useAlone.setState({ alone });
  };
  settle();
  if (room?.participants) {
    void room
      .participants()
      .then((people) => {
        owned = people.length <= 1;
        settle();
      })
      .catch(() => undefined);
  }
  return useCollabPeers.subscribe(settle);
}
