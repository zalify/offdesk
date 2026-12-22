/**
 * Starting a film from an empty page. The first title or shape added makes a 16:9 film with one empty scene, then is
 * added to it once the film plays; anything asked for meanwhile waits its turn. All of it is one undo step, "Add
 * scene", and undoing it leaves the page empty again.
 */

import { create } from 'zustand';
import { FILM_SCRIPT_PATH, NEW_TITLE, SCENES_MODULE, blankFilm, newBlankSceneId, sceneModuleName, BLANK_BASE_CSS_MODULE } from '@openartifactsai/motion-core';
import { filmFor } from '../clips/add-video.ts';
import { changesSince, moduleDocuments, pushChangeStep } from '../clips/edits.ts';
import { useComments } from '../comments/comments.ts';
import { dropUndo, topUndo, type UndoEntry } from '../engine/undo.ts';
import { filmSource, writeFilmDocuments, type FilmDocuments } from '../host/live-film.ts';
import { useFilm } from '../stores/film.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import * as words from './words.ts';

/** The longest a fading veil stays, should its fade never end (a page in the background). */
export const BLANK_VEIL_MS = 2000;

/** What a start was asked for, shown on the veil while the film comes up. */
export type BlankAdd = 'title' | 'rect' | 'oval' | 'line' | 'arrow' | 'media';

/** The veil over the picture while a started film comes up: what was asked for first, and whether it is fading. */
export interface BlankVeil {
  first: BlankAdd | null;
  out: boolean;
}

interface Pending {
  id: string;
  /** What each waiting add is, in order. */
  kinds: Array<BlankAdd | null>;
  /** The documents before the film was started. */
  before: FilmDocuments;
  /** The undo history's top before the film was started. */
  under: UndoEntry | null;
  waits: Array<() => void>;
}

interface BlankStartState {
  pending: Pending | null;
  veil: BlankVeil | null;
}

export const useBlankStart = create<BlankStartState>()(() => ({ pending: null, veil: null }));

/** The film has nothing in it yet: no cut, no scenes, no modules. */
export function filmIsEmpty(documents: FilmDocuments = filmSource.documents()): boolean {
  const film = filmFor(documents);
  return film.script.trim() === '' && film.scenes === null && film.moduleCount === 0;
}

/** A film can be started here now: the page can write, nothing is being made, and the film is empty. */
export function blankStartOpen(): boolean {
  return (
    filmSource.loaded() &&
    editingShown(useWorking.getState()) &&
    useWorking.getState().activity !== 'working' &&
    !useComments.getState().on &&
    filmIsEmpty()
  );
}

/** A film is being started, or can be. */
export const blankStartOffered = (): boolean => useBlankStart.getState().pending !== null || blankStartOpen();

/** Whether the page offers starting a film (the empty page's tools). */
export const useBlankStartOffered = (): boolean => {
  const pending = useBlankStart((s) => s.pending !== null);
  useFilm((s) => s.revision);
  const shown = useWorking((s) => editingShown(s) && s.activity !== 'working');
  const commenting = useComments((s) => s.on);
  return pending || (shown && !commenting && filmIsEmpty());
};

/**
 * Runs `add` in the film: right away when there is one; on an empty page, once a film has been started for it.
 * `false` when it could not be done or started.
 */
export function addInFilm(add: () => void, kind: BlankAdd | null = null): boolean {
  const pending = useBlankStart.getState().pending;
  if (pending !== null) {
    useBlankStart.setState({ pending: { ...pending, waits: [...pending.waits, add], kinds: [...pending.kinds, kind] } });
    return true;
  }
  if (!filmIsEmpty()) {
    add();
    return true;
  }
  if (!blankStartOpen()) return false;
  const before = new Map(filmSource.documents());
  const id = newBlankSceneId();
  const texts = blankFilm(filmFor(before), id);
  if (texts === null) return false;
  const changes = moduleDocuments(
    new Map([
      [SCENES_MODULE, texts.scenes],
      [sceneModuleName(id), texts.module],
      [BLANK_BASE_CSS_MODULE, texts.css],
    ]),
    before,
  );
  changes.set(FILM_SCRIPT_PATH, { code: texts.script });
  const under = topUndo();
  if (!writeFilmDocuments(changes)) return false;
  const { before: was, after: is } = changesSince(before);
  pushChangeStep(was, is, words.ADD_SCENE, words.ADD_SCENE_STALE);
  useBlankStart.setState({ pending: { id, before, under, waits: [add], kinds: [kind] }, veil: { first: kind, out: false } });
  return true;
}

/** Adds what waited once the started film plays, and makes the start and the adds one undo step. */
function addWaiting(pending: Pending): void {
  useBlankStart.setState({ pending: null });
  for (const add of pending.waits) add();
  const { before, after } = changesSince(pending.before);
  // The film's own step and each add's step become one.
  let top = topUndo();
  while (top !== null && top !== pending.under && dropUndo(top)) top = topUndo();
  if (after.size > 0) pushChangeStep(before, after, words.ADD_SCENE, words.ADD_SCENE_STALE);
  const fading: BlankVeil = { first: pending.kinds[0] ?? null, out: true };
  useBlankStart.setState({ veil: fading });
  setTimeout(() => {
    if (useBlankStart.getState().veil === fading) useBlankStart.setState({ veil: null });
  }, BLANK_VEIL_MS);
}

/** Watches the started film: adds what waited once it plays; forgets it when it is gone. */
export function watchBlankStart(): () => void {
  return useFilm.subscribe((state) => {
    const pending = useBlankStart.getState().pending;
    if (pending === null) return;
    const listed = state.scenes?.scenes.some((scene) => scene.id === pending.id) === true;
    if (!listed) {
      if (state.film !== null && filmIsEmpty()) useBlankStart.setState({ pending: null, veil: null });
      return;
    }
    if (state.stage === 'ready' && state.meta?.scenes?.some((scene) => scene.id === pending.id) === true)
      setTimeout(() => {
        if (useBlankStart.getState().pending === pending) addWaiting(pending);
      });
  });
}

/** The veil has faded away. */
export function veilFaded(): void {
  if (useBlankStart.getState().veil?.out === true) useBlankStart.setState({ veil: null });
}

/** The words typed on the veil's title, before the film came up: none when left as they were. */
export const EARLY_TITLE = '[data-early-title]';
export function earlyTitle(): { text: string | undefined; typing: boolean } {
  const field = document.querySelector<HTMLInputElement>(EARLY_TITLE);
  const typing = field !== null && document.activeElement === field && document.hasFocus() && !field.readOnly;
  return { text: field === null || field.value === NEW_TITLE.text ? undefined : field.value, typing };
}
