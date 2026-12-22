import type { CommentThread } from '@openartifactsai/runtime';
import { involvesMe, isOwn, isReactionThread } from '../comments/threads.ts';

export interface Visit {
  at: number;
  rev: number;
}

export function previousVisit(raw: string | null): Visit | null {
  const [at, rev] = (raw ?? '').split('/').map(Number);
  return at && Number.isSafeInteger(at) && at > 0 && Number.isSafeInteger(rev) && rev >= 0 ? { at, rev } : null;
}

export function turnOf(thread: CommentThread, me: string | null): 'you' | 'others' | null {
  if (thread.status !== 'open' || isReactionThread(thread)) return null;
  const messages = thread.messages;
  const last = messages.at(-1);
  if (!last) return null;
  const assignment = messages.findLast(message => message.assignee !== undefined)?.assignee;
  if (assignment) return assignment === me ? 'you' : 'others';
  return !isOwn(last.author, me) && involvesMe(thread, me) ? 'you' : 'others';
}
