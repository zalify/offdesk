/**
 * The "All comments" panel lists the film's comments under its chapters (its scenes, or the chapters it marks): one
 * part per chapter, named by its label or "Scene N" with its start time, the chapter at the playhead marked "Viewing".
 */

import { useMemo, type ReactElement } from 'react';
import { AllComments, type AgentBadge, type CommentPages } from '@openartifactsai/editor-kit/react';
import { selectChapters, selectParts, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { sceneNumber } from '../timeline/words.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import { revealTime, type VideoAnchor } from './anchor-place.ts';
import { chapterAt, commentChapters } from './chapters.ts';
import { filmComments } from './comments.ts';
import { useVersions } from '../versions/store.ts';

function useFilmPages(): CommentPages<VideoAnchor> | null {
  const loaded = useFilm((s) => s.meta !== null);
  const parts = useFilm(selectParts);
  const marks = useFilm(selectChapters);
  const chapters = useMemo(() => commentChapters(parts, marks), [parts, marks]);
  const showing = usePlayback((s) => (chapters.length > 1 ? Math.max(0, chapterAt(chapters, s.time)) : -1));
  // The chapters are the version on show's: comments made in another version are on none of them.
  const version = useVersions((s) => s.view.version);
  return useMemo(() => {
    if (!loaded) return null;
    return {
      pages: chapters.map((chapter, index) => ({ id: String(index), name: chapter.label === '' ? sceneNumber(index + 1) : chapter.label, detail: formatPlaybackTime(chapter.at) })),
      open: showing < 0 ? null : String(showing),
      pageOf: (anchor) =>
        anchor.kind === 'film' || (anchor.view?.version ?? null) !== version ? null : String(Math.max(0, chapterAt(chapters, revealTime(anchor, useFilm.getState().clock)))),
    };
  }, [loaded, chapters, showing, version]);
}

/** The panel, with the film's chapters as its parts. */
export function FilmAllComments({ agent, top, hint }: { agent: AgentBadge; top: number; hint: string }): ReactElement {
  const pages = useFilmPages();
  return <AllComments comments={filmComments} agent={agent} top={top} hint={hint} pages={pages} />;
}
