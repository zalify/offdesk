/** Most automatic follows of new "Follow me" requests in {@link AUTO_FOLLOW_WINDOW_MS}. */
export const MAX_AUTO_FOLLOWS = 3;

/** The window {@link MAX_AUTO_FOLLOWS} counts over (ms). */
export const AUTO_FOLLOW_WINDOW_MS = 60_000;

interface Follower {
  kind: 'person' | 'agent';
  follows?: string;
}

/** The person followed can follow back this long after following began before it ends the follow (ms). */
export const FOLLOW_LOOP_GRACE_MS = 1500;

/** The followed peer now follows this page back, past the grace after following began. */
export function followsBack(peer: Follower | undefined, selfId: string, since: number, now: number): boolean {
  return peer !== undefined && peer.follows === selfId && now - since > FOLLOW_LOOP_GRACE_MS;
}

/** How many people follow this page. */
export function followerCount(peers: Iterable<Follower>, selfId: string): number {
  let count = 0;
  for (const peer of peers) if (peer.kind === 'person' && peer.follows === selfId) count += 1;
  return count;
}

/**
 * Decides whether a new "Follow me" serial is followed automatically:
 * at most {@link MAX_AUTO_FOLLOWS} in the window. Returns the kept times.
 */
export function allowAutoFollow(times: readonly number[], now: number): { allowed: boolean; times: number[] } {
  const recent = times.filter((time) => now - time < AUTO_FOLLOW_WINDOW_MS);
  if (recent.length >= MAX_AUTO_FOLLOWS) return { allowed: false, times: recent };
  return { allowed: true, times: [...recent, now] };
}
