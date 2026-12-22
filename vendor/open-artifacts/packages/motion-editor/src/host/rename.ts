/**
 * Edit details renames the film: the Shell asks the page, which writes the new title to `film/meta` (where the film
 * keeps it, and where exports and the agent read it) and says how that went.
 */

import { FILM_META_PATH, isPlainObject, newFilmMeta } from '@openartifactsai/motion-core';
import type { ChromeCommand, ChromeRenameState } from '@openartifactsai/runtime';
import { useWorking } from '../stores/working.ts';
import { storedFilmDocuments, whenFilmWritten, writeStoredFilmDocuments } from './live-film.ts';
import { maybeSession } from './session.ts';
import { onShellCommand } from './shell.ts';

/** Writes `title` as the film's title. */
export async function renameFilm(title: string): Promise<ChromeRenameState> {
  const record = newFilmMeta(title, new Date());
  const clean = record.title;
  if (clean === '') return 'failed';
  if (useWorking.getState().readOnlyReason !== null) return 'refused';
  const meta = storedFilmDocuments().get(FILM_META_PATH);
  const was = isPlainObject(meta) ? meta : { v: 1 };
  if (was['title'] === clean) return 'done';
  if (!writeStoredFilmDocuments(new Map([[FILM_META_PATH, { ...was, title: record.title, updatedAt: record.updatedAt }]]))) return 'refused';
  const outcome = await whenFilmWritten([FILM_META_PATH]);
  return outcome === 'saved' ? 'done' : outcome === 'refused' ? 'refused' : 'failed';
}

/** Answers the Shell's `rename`. */
export function answerRenames(): () => void {
  return onShellCommand((command: ChromeCommand) => {
    if (command.cmd !== 'rename') return;
    const { request } = command;
    void renameFilm(command.title).then((state) => {
      if (request !== undefined) maybeSession()?.shell?.renameState(request, state);
    });
  });
}
