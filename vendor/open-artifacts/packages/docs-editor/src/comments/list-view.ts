/** Opening and closing the comments list beside the page. */
import { afterList, listOpening } from '../app/panels.ts';
import { getDocs, setDocs, useDocs } from '../app/store.ts';

/** Closes the comments list: the comments show again as they did before it opened. */
export function closeCommentList(): void {
  const docs = getDocs();
  if (docs.comments === 'all') setDocs({ comments: afterList(docs) });
}

/** Opens the comments list, or closes it. */
export function toggleCommentList(): void {
  if (getDocs().comments === 'all') closeCommentList();
  else setDocs({ comments: 'all' });
}

useDocs.subscribe((state, before) => {
  const opening = listOpening(state, before);
  if (opening) setDocs(opening);
});
