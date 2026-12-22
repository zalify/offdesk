/**
 * Keeps the versions store in step with the stored documents and shows the film through the open view: another
 * version's documents as the film's, the film at another aspect ratio, and the page's writes sent where they belong.
 */

import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import {
  MAIN_FILM_VIEW,
  ORPHAN_VERSION_WAIT_MS,
  SCENES_MODULE,
  documentsInViewRatio,
  dropStrayWrites,
  filmExtraRatios,
  filmScenesSize,
  keepViewRatio,
  moduleDocumentPath,
  pageLinkTarget,
  versionAfterRemoval,
  readFilmVersions,
  routeVersionWrites,
  sameFilmView,
  sameShape,
  scenesWriteAtOwnSize,
  versionFilmDocuments,
  type FilmView,
  type FilmVersions,
} from '@openartifactsai/motion-core';
import type { DocumentValue } from '@openartifactsai/live-store';
import { clearUndo } from '../engine/undo.ts';
import { videoFlags } from '../host/flags.ts';
import { filmSource, setFilmLens, storedFilmDocuments, writeStoredFilmDocuments, type FilmDocuments, type FilmLens } from '../host/live-film.ts';
import { session } from '../host/session.ts';
import { onShellCommand } from '../host/shell.ts';
import { sizeLabel } from './custom-ratio.ts';
import { useVersions } from './store.ts';
import * as words from './words.ts';
import { canSwapViews, swapKind, swapView } from '../player/view-swap.ts';

/** The documents a view plays, read from the stored ones. */
export function viewDocuments(stored: FilmDocuments, view: FilmView, versions: FilmVersions = readFilmVersions(stored)): ReadonlyMap<string, DocumentValue> {
  const film = versionFilmDocuments(stored, view.version, versions);
  return videoFlags().ratios ? documentsInViewRatio(film, view) : film;
}

function lensFor(view: FilmView): FilmLens {
  return {
    view: (stored) => viewDocuments(stored, view),
    route(changes, stored) {
      const own = view.ratio === null ? null : filmScenesSize(versionFilmDocuments(stored, view.version));
      const sized = new Map(changes);
      const scenes = moduleDocumentPath(SCENES_MODULE);
      const scenesData = sized.get(scenes);
      if (own !== null && scenesData !== undefined && scenesData !== null) sized.set(scenes, scenesWriteAtOwnSize(scenesData, own));
      return view.version === null ? sized : routeVersionWrites(view.version, sized);
    },
  };
}

/** Shows a view; the film on the page changes at once. */
export function showView(view: FilmView): void {
  const current = useVersions.getState().view;
  if (sameFilmView(current, view)) return;
  useVersions.setState({ view });
  if (current.version !== view.version) clearUndo();
  setFilmLens(sameFilmView(view, MAIN_FILM_VIEW) ? null : lensFor(view));
}

/**
 * Shows a view the person picked: another version cross-fades the page, another ratio moves the picture to its new
 * box (see {@link swapView}).
 */
export function pickView(view: FilmView): void {
  const current = useVersions.getState().view;
  if (sameFilmView(current, view)) return;
  const kind = current.version !== view.version ? (canSwapViews() ? 'page' : null) : /^Apple/.test(navigator.vendor ?? '') ? null : swapKind();
  swapView(kind, () => showView(view));
}

/** Follows the stored documents; stops with the page. */
export function startVersions(): () => void {
  const flags = videoFlags();
  if (!flags.versions && !flags.ratios) return () => undefined;
  const strays = new Map<string, number>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let listed = new Set<string>();
  let place = typeof location === 'undefined' ? '' : location.hash;

  const dropStrays = (): void => {
    timer = undefined;
    const now = Date.now();
    const due = [...strays].filter(([, since]) => now - since >= ORPHAN_VERSION_WAIT_MS).map(([id]) => id);
    if (due.length === 0 || !session().canEdit) return;
    for (const id of due) strays.delete(id);
    writeStoredFilmDocuments(dropStrayWrites(storedFilmDocuments(), due));
  };

  const follow = (): void => {
    const stored = storedFilmDocuments();
    const versions = flags.versions ? readFilmVersions(stored) : readFilmVersions(new Map());
    const state = useVersions.getState();
    let view = state.view;
    if (place && filmSource.loaded()) {
      const version = pageLinkTarget(versions, place);
      place = '';
      if (version !== undefined) view = { version, ratio: null };
    }
    if (view.version !== null && !versions.records.some((record) => record.id === view.version)) {
      const near = versionAfterRemoval(state.versions, [view.version]);
      view = { version: versions.records.some((r) => r.id === near) ? near : null, ratio: view.ratio };
      toast.add({ title: words.OPEN_DELETED });
    }
    view = keepViewRatio(versionFilmDocuments(stored, view.version, versions), view);
    const now = Date.now();
    for (const id of versions.strays) if (!strays.has(id)) strays.set(id, now);
    for (const id of [...strays.keys()]) if (!versions.strays.includes(id)) strays.delete(id);
    if (strays.size > 0 && timer === undefined) timer = setTimeout(dropStrays, ORPHAN_VERSION_WAIT_MS);
    const shapes = filmExtraRatios(versionFilmDocuments(stored, view.version, versions));
    const ratios = new Set(shapes.map((shape) => shape.ratio));
    const came = shapes.filter((shape) => !listed.has(shape.ratio) && state.waiting.some((one) => sameShape(one, shape)));
    listed = ratios;
    if (came.length > 0) announce(words.ready(came.map(sizeLabel)));
    useVersions.setState({
      versions,
      waiting: state.waiting.filter((one) => !shapes.some((shape) => sameShape(shape, one))),
    });
    if (!sameFilmView(view, state.view)) showView(view);
  };

  follow();
  const stop = filmSource.subscribe(follow);
  const route = (hash: string) => {
    if (!/^#(?:page|version)-/.test(hash)) return;
    place = hash;
    useVersions.setState({grid:false});
    follow();
  };
  const stopPlace = onShellCommand((command) => { if (command.cmd === 'goto_moment') route(command.hash); });
  const changed = () => route(location.hash);
  window.addEventListener('hashchange',changed);
  return () => {
    stop();
    window.removeEventListener('hashchange',changed);
    stopPlace();
    if (timer !== undefined) clearTimeout(timer);
    setFilmLens(null);
    useVersions.setState({ view: MAIN_FILM_VIEW, grid: false });
  };
}
