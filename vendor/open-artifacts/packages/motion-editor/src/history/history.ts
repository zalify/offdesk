import { uiText } from '../i18n/labels.ts';
import { readVersionFiles } from '@openartifactsai/editor-kit';
import { FILM_COLLECTIONS, VERSION_COLLECTIONS, isPlainObject, type JsonObject } from '@openartifactsai/motion-core';
import type { LiveSnapshot } from '@openartifactsai/live-store';
import type { HistoryCapability } from '@openartifactsai/runtime';
import type { HistoryPanelSource } from '@openartifactsai/ui';
import type { FilmDocuments } from '../host/live-film.ts';

const collections = new Set([...FILM_COLLECTIONS, ...VERSION_COLLECTIONS]);

/** Rebuild only the saved film and its alternate cuts. Never fill gaps from the open film. */
export async function readSavedFilm(history: Pick<HistoryCapability, 'files' | 'read'>, n: number): Promise<FilmDocuments> {
  let wanted: string[] = [];
  const files = await readVersionFiles(history, n, (paths) => {
    wanted = paths.filter((path) => {
      const [root, collection, id, extra] = path.split('/');
      return root === 'db' && collections.has(collection) && !!id && extra === undefined;
    });
    return wanted;
  });
  const documents = new Map<string, JsonObject>();
  for (const [path, text] of files) {
    const value: unknown = JSON.parse(text);
    if (!isPlainObject(value)) throw new Error(uiText('Cannot preview invalid document {0}.', path));
    documents.set(path.slice(3), value);
  }
  const missing = wanted.find((path) => !documents.has(path.slice(3)));
  if (missing) throw new Error(uiText('Cannot read {0} in version {1}.', missing, n));
  return documents;
}

interface FilmSync {
  flush(): Promise<void>;
  getSnapshot(): Pick<LiveSnapshot<FilmDocuments>, 'pending' | 'status' | 'loadState'>;
}

/** Exclude new local writes from the final flush through the host restore. Remote updates still flow in. */
export function createRestoreGuard(current: () => FilmSync | null) {
  let locked: FilmSync | null = null;
  async function withSavedFilm<T>(restore: () => Promise<T>): Promise<T> {
    const live = current();
    if (!live || locked === live) throw new Error(uiText('Wait for the film to finish loading or restoring.'));
    locked = live;
    try {
      await live.flush();
      // A flush can resolve with a write waiting for a retry or a connection.
      const snapshot = live.getSnapshot();
      if (current() !== live || snapshot.pending !== 0 || snapshot.loadState !== 'live' || snapshot.status !== 'ready') {
        throw new Error(uiText('Save the current film before restoring a version.'));
      }
      return await restore();
    } finally {
      if (locked === live) locked = null;
    }
  }
  return { withSavedFilm, restoring: () => locked !== null && locked === current() };
}

/** The role limits the controls. Recheck the host's permission after saving, even for a single file. */
export function filmHistorySource(
  history: HistoryPanelSource,
  allowed: () => boolean,
  withSavedFilm: <T>(restore: () => Promise<T>) => Promise<T>,
): HistoryPanelSource {
  return {
    async list() {
      const listing = await history.list();
      return { ...listing, canRestore: allowed() && listing.canRestore };
    },
    onChange: (listener) => history.onChange(listener),
    dismissNotice: (id) => history.dismissNotice(id),
    diff: (n, path) => history.diff(n, path),
    async restore(n, paths) {
      const denied = uiText('You no longer have permission to restore this film.');
      if (!allowed()) throw new Error(denied);
      return withSavedFilm(async () => {
        if (!(await history.list()).canRestore || !allowed()) throw new Error(denied);
        return history.restore(n, paths);
      });
    },
  };
}
