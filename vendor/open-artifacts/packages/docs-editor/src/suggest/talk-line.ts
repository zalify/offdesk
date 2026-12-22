/** The words a talk on a suggestion shows once the suggestion is no longer pending, and how its anchor records that. */
import type { AnchorTalk, DocAnchor, TalkGone } from '../comments/anchor.ts';

export const PLAIN: Record<TalkGone, string> = { accepted: 'Accepted', rejected: 'Rejected', withdrawn: 'Withdrawn', closed: 'No longer pending' };
const BY: Record<TalkGone, (name: string) => string> = {
  accepted: name => `Accepted by ${name}`,
  rejected: name => `Rejected by ${name}`,
  withdrawn: name => `Withdrawn by ${name}`,
  closed: name => `No longer pending by ${name}`,
};

/** The line a closed talk shows: how its suggestion went, and by whom when that is known. */
export function closedTalkLine(closed: NonNullable<AnchorTalk['closed']>, name: string | null): string {
  return name ? BY[closed.gone](name) : PLAIN[closed.gone];
}

/** The anchor with its talk marked as gone this way (or open again, with `gone` null). */
export function withTalkClosed(anchor: DocAnchor, gone: TalkGone | null, by?: string): DocAnchor {
  if (!anchor.talk) return anchor;
  const talk: AnchorTalk = gone ? { suggestion: anchor.talk.suggestion, closed: { gone, ...(by ? { by } : {}) } } : { suggestion: anchor.talk.suggestion };
  return { ...anchor, talk };
}
