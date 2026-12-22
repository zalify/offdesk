/** A tab row's count of open comments, while comments show. */
import type { ReactNode } from 'react';
import { useDocs } from '../app/store.ts';
import { docComments, useThreads } from '../comments/store.ts';
import { isReactionThread } from '../comments/threads.ts';

export const openCommentsSaid = (count: number): string => `${count} open ${count === 1 ? 'comment' : 'comments'}`;

export function TabCommentCount({ tab }: { tab: string }): ReactNode {
  const hidden = useDocs(state => state.comments === 'hidden');
  const count = useThreads(state => state.threads.filter(thread => thread.status === 'open' && !isReactionThread(thread) && docComments.anchorOf(thread).tab === tab).length);
  if (hidden || count === 0) return null;
  return (
    <>
      <span aria-hidden="true" className="ml-1 shrink-0 rounded-full bg-chrome-hover px-1.5 text-[11px] leading-4 tabular-nums text-chrome-muted group-hover/row:hidden" data-testid="tab-comment-count">
        {count}
      </span>
      <span className="sr-only">{`, ${openCommentsSaid(count)}`}</span>
    </>
  );
}
