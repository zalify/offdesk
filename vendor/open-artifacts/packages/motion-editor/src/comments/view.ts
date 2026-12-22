/**
 * Comments in a film with versions or aspect ratios belong to the view they were made in: the page shows those of the
 * view on the stage, and opening one from the list shows its view.
 */

import { keepViewRatio, MAIN_FILM_VIEW, sameFilmView, versionFilmDocuments, type AnchorView, type CommentAnchor, type FilmView } from '@openartifactsai/motion-core';
import { videoFlags } from '../host/flags.ts';
import { storedFilmDocuments } from '../host/live-film.ts';
import { showView } from '../versions/lens.ts';
import { useVersions } from '../versions/store.ts';
import type { VideoAnchor } from './anchor-place.ts';

const viewsOn = (): boolean => videoFlags().versions || videoFlags().ratios;
const asView = (view: AnchorView | undefined): FilmView => view ?? MAIN_FILM_VIEW;

/** The view a comment made now belongs to (`undefined`: the first version at its own ratio). */
export function commentView(): AnchorView | undefined {
  const { view } = useVersions.getState();
  return !viewsOn() || sameFilmView(view, MAIN_FILM_VIEW) ? undefined : { version: view.version, ratio: view.ratio };
}

/** A new anchor, made in the view on the stage. */
export function inCurrentView<T extends CommentAnchor>(anchor: T): T {
  const view = commentView();
  return view === undefined || anchor.view !== undefined ? anchor : { ...anchor, view };
}

/** Whether a thread's pin and marks show with the view on the stage (all do when the film has one view). */
export function shownInView(anchor: VideoAnchor, view: FilmView = useVersions.getState().view): boolean {
  return anchor.kind === 'film' || !viewsOn() || sameFilmView(asView(anchor.view), view);
}

/** How long a comment opened as the page loads waits for its version to be read. */
const VERSIONS_WAIT_MS = 5000;

/** Shows the view a comment was made in, when the film has it (or once it has, while the page loads). */
export function showCommentView(anchor: VideoAnchor): void {
  if (anchor.kind === 'film' || !viewsOn()) return;
  const wanted = asView(anchor.view);
  const show = (): boolean => {
    const { versions } = useVersions.getState();
    if (wanted.version !== null && !versions.records.some((record) => record.id === wanted.version)) return false;
    const kept = keepViewRatio(versionFilmDocuments(storedFilmDocuments(), wanted.version, versions), wanted);
    showView(kept);
    return kept.ratio === wanted.ratio;
  };
  if (show()) return;
  const stop = useVersions.subscribe((state, previous) => {
    if (state.versions !== previous.versions && show()) done();
  });
  const timer = setTimeout(() => done(), VERSIONS_WAIT_MS);
  function done(): void {
    stop();
    clearTimeout(timer);
  }
}
