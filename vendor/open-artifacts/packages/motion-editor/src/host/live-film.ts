/**
 * Live sync of the film's documents (`film/*`, `modules/*`, `assets/*`) over the session's store. The value is the
 * documents by path; the engine decodes them. The page writes only its own records (`modules/recut.json`…) through
 * {@link writeFilmDocument}. Leaving or hiding the page sends what is waiting; the Shell is told the save state.
 */

import { uiText } from '../i18n/labels.ts';
import type { ChromeCommand, ChromeReport } from '@openartifactsai/runtime';
import { createLiveStore, localStorageCache, LiveWriteError, type DocumentValue, type LiveCodec, type LiveSnapshot, type LiveStore, type SyncTransport } from '@openartifactsai/live-store';
import { jsonValueDepth } from '@openartifactsai/live-store/json';
import { DB_LIMITS } from '@openartifactsai/runtime/capabilities';
import { FILM_COLLECTIONS, FILM_META_PATH, FILM_SCRIPT_PATH, VERSION_COLLECTIONS, isReplaceOnlyPath, storeWriteRefusal } from '@openartifactsai/motion-core';
import { toast } from '@openartifactsai/ui';
import { createRestoreGuard } from '../history/history.ts';
import { useWorking } from '../stores/working.ts';
import { session } from './session.ts';
import { onShellCommand, setShellReport, useShellDraws } from './shell.ts';

/** The film's documents by store path. */
export type FilmDocuments = ReadonlyMap<string, DocumentValue>;

/** What the engine reads of the live film. */
export interface FilmSource {
  documents(): FilmDocuments;
  /** The store has answered (or a saved copy is shown). */
  loaded(): boolean;
  /** Told after every change of the documents; `remote`: someone else made it. */
  subscribe(listener: (remote: boolean) => void): () => void;
}

const EMPTY: FilmDocuments = new Map();

export function refuseFilmDocument(value: unknown): string | undefined {
  const bytes = new TextEncoder().encode(JSON.stringify(value) ?? '').length;
  if (bytes > DB_LIMITS.maxDocumentBytes) return uiText('it is larger than {0} KB', Math.floor(DB_LIMITS.maxDocumentBytes / 1024));
  if (jsonValueDepth(value, DB_LIMITS.maxDepth + 1) > DB_LIMITS.maxDepth) return uiText('it nests deeper than {0} levels', DB_LIMITS.maxDepth);
  return undefined;
}

function sameDocuments(a: FilmDocuments, b: FilmDocuments): boolean {
  if (a.size !== b.size) return false;
  for (const [path, data] of a) if (b.get(path) !== data) return false;
  return true;
}

export function createFilmCodec(): LiveCodec<FilmDocuments> {
  return {
    collections: [...FILM_COLLECTIONS, ...VERSION_COLLECTIONS, 'sources'],
    metaPath: FILM_META_PATH,
    keepsNulls: true,
    decompose: (value) => new Map(value),
    compose: (documents) => ({ value: new Map(documents) }),
    replaceOnly: (path) => isReplaceOnlyPath(path),
    refuse: (_path, value) => refuseFilmDocument(value),
    share: (previous, next) => (sameDocuments(previous, next) ? previous : next),
  };
}

let store: LiveStore<FilmDocuments> | null = null;
const { withSavedFilm, restoring } = createRestoreGuard(() => store);
export { withSavedFilm };
let stopSync: (() => void) | null = null;
const listeners = new Set<(remote: boolean) => void>();

/**
 * What the page shows of the stored documents and where its writes go: another version or aspect ratio is read
 * through one, the film itself without.
 */
export interface FilmLens {
  view(stored: FilmDocuments): FilmDocuments;
  route(changes: ReadonlyMap<string, DocumentValue | null>, stored: FilmDocuments): ReadonlyMap<string, DocumentValue | null>;
}

let lens: FilmLens | null = null;
let seen: { stored: FilmDocuments; lens: FilmLens | null; view: FilmDocuments } | null = null;

/** Every stored document, versions included, whatever the page shows. */
export const storedFilmDocuments = (): FilmDocuments => store?.value() ?? EMPTY;

function viewOf(stored: FilmDocuments): FilmDocuments {
  if (lens === null) return stored;
  if (seen !== null && seen.stored === stored && seen.lens === lens) return seen.view;
  const view = lens.view(stored);
  seen = { stored, lens, view: seen !== null && sameDocuments(seen.view, view) ? seen.view : view };
  return seen.view;
}

/** Reads and writes the film through `next` (`null`: as stored); what the page shows changes at once. */
export function setFilmLens(next: FilmLens | null): void {
  if (lens === next) return;
  lens = next;
  for (const listener of [...listeners]) listener(false);
}

export const filmSource: FilmSource = {
  documents: () => viewOf(storedFilmDocuments()),
  loaded: () => {
    const state = store?.getSnapshot().loadState;
    return state === 'live' || state === 'cached';
  },
  subscribe(listener) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
};

let lastRefusal: { reason: string; at: number } | null = null;

/** What a person is told when a change would grow a document or a collection past what the store holds. */
export const storeFullMessage = (reason: string): string => uiText('Not saved: {0}. Make it smaller or delete something first.', reason);

/**
 * Replaces or deletes (`null`) stored documents as they are, in one change. A change the store would refuse (a
 * document or a collection grown past its size) is not made: the person is told why, and nothing changes.
 */
export function writeStoredFilmDocuments(changes: ReadonlyMap<string, DocumentValue | null>): boolean {
  if (store === null || restoring()) return false;
  const refusal = storeWriteRefusal(store.value(), changes);
  if (refusal !== null) {
    const now = Date.now();
    // Typing on past the size refuses every key: one toast says it, not one per key.
    if (lastRefusal === null || lastRefusal.reason !== refusal || now - lastRefusal.at > 4000) toast.add({ title: storeFullMessage(refusal), type: 'error' });
    lastRefusal = { reason: refusal, at: now };
    return false;
  }
  const next = new Map(store.value());
  for (const [path, data] of changes) {
    if (data === null) next.delete(path);
    else next.set(path, data);
  }
  return store.commit(next);
}

/** Replaces a document, or with `null` deletes it; `false` when the page may not write now. */
export function writeFilmDocument(path: string, data: DocumentValue | null): boolean {
  return writeFilmDocuments(new Map([[path, data]]));
}

/** Replaces or deletes (`null`) several documents in one change, so the film never shows half of it. */
export function writeFilmDocuments(changes: ReadonlyMap<string, DocumentValue | null>): boolean {
  if (store === null) return false;
  return writeStoredFilmDocuments(lens === null ? changes : lens.route(changes, store.value()));
}

/** Writes this page made that the store has not confirmed yet. */
export function filmPending(): number {
  return store?.getSnapshot().pending ?? 0;
}

/** How a write ended: the store has it, refused it, or the page can no longer write. */
export type FilmSaveOutcome = 'saved' | 'refused' | 'locked';

/** Ends once the store has the page's changes of these documents. */
export async function whenFilmWritten(paths: readonly string[]): Promise<FilmSaveOutcome> {
  if (store === null) return 'locked';
  void store.flush();
  try {
    await store.whenWritten(paths);
    return 'saved';
  } catch (error) {
    return error instanceof LiveWriteError && error.code === 'refused' ? 'refused' : 'locked';
  }
}

/** Where the store stands: its sync status and whether the page has it live. */
export function filmSaveState(): { status: LiveSnapshot<FilmDocuments>['status']; live: boolean } {
  const snapshot = store?.getSnapshot();
  return { status: snapshot?.status ?? 'loading', live: snapshot?.loadState === 'live' };
}

/** Sends every waiting write now. */
export function flushFilm(): Promise<void> {
  return store?.flush() ?? Promise.resolve();
}

function shellSaved(snapshot: LiveSnapshot<FilmDocuments>): ChromeReport['saved'] {
  switch (snapshot.status) {
    case 'ready':
      return 'saved';
    // Edits waiting out the write debounce: on their way, not failed.
    case 'dirty':
      return 'saving';
    case 'error':
      return snapshot.loadState === 'failed' && snapshot.pending === 0 ? undefined : 'unsaved';
    case 'saving':
      return 'saving';
    case 'offline':
    case 'cached':
      return 'reconnecting';
    case 'readonly':
      return 'readonly';
    case 'loading':
      return undefined;
    default: {
      const never: never = snapshot.status;
      return never;
    }
  }
}

function syncState(snapshot: LiveSnapshot<FilmDocuments>): 'connecting' | 'cached' | 'live' | 'unavailable' {
  switch (snapshot.loadState) {
    case 'loading':
      return 'connecting';
    case 'cached':
      return 'cached';
    case 'live':
      return 'live';
    case 'failed':
      return 'unavailable';
    default: {
      const never: never = snapshot.loadState;
      return never;
    }
  }
}

const hasScript = (documents: FilmDocuments): boolean => {
  const code = documents.get(FILM_SCRIPT_PATH)?.code;
  return typeof code === 'string' && code.trim() !== '';
};

/** Starts live sync; calling it again does nothing. */
export function startLiveFilm(): () => void {
  if (store !== null) return () => undefined;
  const { db, viewer, canEdit } = session();
  const transport: SyncTransport = {
    get: (path) => db.get(path),
    list: (collection) => db.list(collection),
    listing: async (collection) => (db.listing ? db.listing(collection) : { documents: await db.list(collection) }),
    // Paths come from the codec, which writes only well-formed document paths.
    write: (writes) => db.write(writes as Parameters<typeof db.write>[0]),
    onChange: (listener) => db.onChange(listener),
  };
  const live = createLiveStore<FilmDocuments>({
    transport,
    codec: createFilmCodec(),
    initial: EMPTY,
    readOnly: !canEdit,
    cache: localStorageCache(`video-saved-copy:${typeof location === 'undefined' ? '' : location.pathname}:${viewer.id}`),
  });
  store = live;
  let lastNotice: number | undefined;
  const stops: (() => void)[] = [];

  const publish = (): void => {
    const snapshot = live.getSnapshot();
    useWorking.setState({ sync: syncState(snapshot) });
    if (snapshot.notice !== undefined && snapshot.notice.id !== lastNotice) {
      lastNotice = snapshot.notice.id;
      toast.add({ title: snapshot.notice.message });
    }
    setShellReport({ saved: shellSaved(snapshot), leaveLosesWork: snapshot.pending > 0, hasContent: hasScript(snapshot.value) });
  };
  stops.push(
    live.subscribe((change) => {
      publish();
      if (!change.valueChanged) return;
      if (change.remote) useWorking.setState({ lastFilmWriteAt: Date.now() });
      for (const listener of [...listeners]) listener(change.remote);
    }),
  );
  publish();

  stops.push(
    onShellCommand((command: ChromeCommand) => {
      if (command.cmd !== 'action' || command.id !== 'save_now') return;
      live.retry();
      void live.flush();
    }),
  );

  const onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (live.getSnapshot().pending === 0) return;
    void live.flush();
    if (!useShellDraws.getState().framed) event.preventDefault();
  };
  const onHide = (): void => {
    if (document.visibilityState === 'hidden') void live.flush();
  };
  const onPageHide = (): void => void live.flush();
  window.addEventListener('beforeunload', onBeforeUnload);
  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onHide);
  stops.push(() => {
    window.removeEventListener('beforeunload', onBeforeUnload);
    window.removeEventListener('pagehide', onPageHide);
    document.removeEventListener('visibilitychange', onHide);
  });

  stopSync = () => {
    for (const stop of stops.reverse()) stop();
  };
  return () => {
    stopSync?.();
    stopSync = null;
    store = null;
    seen = null;
    void live.flush().finally(() => live.dispose());
  };
}
