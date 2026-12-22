/**
 * Loading, autosave, generated files and changes made elsewhere.
 *
 * - Load: the listing, then the text files every view needs (index, tokens,
 *   READMEs, previews, type declarations, generated files), a limited number
 *   at a time, each tried again while the server fails or the connection
 *   drops. Everything else (component sources, libraries, archived files) is
 *   read when opened.
 * - Save: shortly after a change, one batch with only the paths that differ
 *   from the server, each guarded by `ifMatch`, plus the generated files
 *   (`tokens.css`, `manifest.json`, `api/**`, the README's usage block) when
 *   they are out of date. The index records the change (`lastChange`).
 * - Conflicts: a generated file is simply regenerated; the index is merged
 *   key by key, `tokens.json` token by token (a field both sides changed
 *   keeps theirs), other text files line by line. A file that cannot be
 *   merged raises the conflict bar and is not written until the viewer
 *   chooses.
 * - Remote changes: applied in place; a file with unsaved local changes is
 *   handled like a conflict.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { hasMarker, fileRole, generateSystemFiles } from '@openartifactsai/design-system-core';
import { isArtifactError, type ConflictPath, type PublishBatch } from '@openartifactsai/runtime';
import { toast } from '@openartifactsai/ui';
import { dirtyPaths, fromDisk, isDirty, toDisk, useFiles, type AckFile, type FilesState, type ListedFile } from '../state/files.ts';
import { deriveModel } from '../state/model.ts';
import { noteAgentEdit } from './activity.ts';
import { Revisions } from '../lib/revisions.ts';
import { lostAccess, useTransfer } from './transfer.ts';
import { prepareRecovery, startRecovery } from './recovery.ts';
import { autoMerge } from '../lib/merge.ts';
import { createFileReader } from '../lib/read-retry.ts';
import { artifactPath, projectPath, session } from './session.ts';
import { indexText as textOfIndex } from '../lib/index-text.ts';
import { forgetEditsTo } from './announce.ts';

/** Delay between the last change and the save, ms. */
const SAVE_DELAY = 700;
/** Conflict retries per save. */
const MAX_RETRIES = 4;
const INDEX = 'design-system.json';

let timer: ReturnType<typeof setTimeout> | null = null;
let saving: Promise<void> | null = null;
let failures = 0;
let retryAt = 0;
let firstEdit = 0;
const readLatest = createFileReader({ transient: () => false });
const refresh = new Revisions(syncFile, (state) => {
  if (state !== useTransfer.getState().refresh) useTransfer.setState({ refresh: state });
  if (state === 'idle') schedule();
});

/** Files the page writes itself; agents never do. */
export function isGenerated(path: string): boolean {
  return path === 'tokens.css' || path === 'manifest.json' || path.startsWith('api/');
}

/** Text files read at load. */
function isEager(path: string): boolean {
  if (/^assets\/[^/]+\/README\.md$/i.test(path)) return true;
  return ['index', 'tokens', 'tokens-css', 'manifest', 'readme', 'section', 'bundle', 'types', 'component-preview', 'component-readme', 'component-types', 'api-card'].includes(
    fileRole(path),
  );
}

/** Files the page can show and edit as text. */
export function isTextPath(path: string): boolean {
  return /\.(md|mdx|json|html?|css|js|mjs|ts|tsx|jsx|txt|svg|xml|csv|ya?ml)$/i.test(path);
}

/** Loads the project. */
export async function loadSystem(): Promise<void> {
  const { artifact, canEdit } = session();
  const store = useFiles.getState();
  // Listen before taking the snapshot. Eager reads and draft comparisons can
  // take several seconds, and an update in that interval is not replayed.
  let opening = true;
  let missed = false;
  let unsubscribe: (() => void) | undefined;
  try {
    unsubscribe = artifact.onChange((event) => {
      if (opening) missed = true;
      else if (event.resync) void refreshListing();
      else void applyRemote(event.changes, { author: event.author });
    });
    const [title, raw] = await Promise.all([artifact.title(), artifact.list()]);
    const listing: Record<string, ListedFile> = {};
    for (const [path, entry] of Object.entries(raw)) {
      const project = projectPath(path);
      if (project && !project.startsWith('_blobs/')) listing[project] = { hash: entry.sha256, size: entry.size };
    }
    const server: Record<string, string> = {};
    const read = createFileReader({ transient: (error) => isArtifactError(error, 'unavailable') });
    await Promise.all(
      Object.keys(listing)
        .filter(isEager)
        .map(async (path) => {
          server[path] = await read(() => artifact.readText(artifactPath(path)));
        }),
    );
    const mode = editingMode(server[INDEX]);
    store.load({ opening: true, title, readOnly: !canEdit || mode !== null, listing, server });
    useFiles.setState({ readOnlyReason: canEdit ? mode : null });
    if (missed) {
      missed = false;
      await refreshListing();
    }
    await startRecovery();
    opening = false;
    if (missed) await refreshListing();
    useTransfer.setState({ disconnected: navigator.onLine === false });
    useFiles.setState({ status: 'ready' });
  } catch (error) {
    unsubscribe?.();
    store.fail(error instanceof Error ? error.message : String(error));
    return;
  }
  useFiles.subscribe((state, previous) => {
    if (state.texts !== previous.texts) schedule();
  });
  window.addEventListener('offline', () => {
    useTransfer.setState({ disconnected: true });
    if (timer) clearTimeout(timer);
    timer = null;
    if (!useFiles.getState().readOnly) useFiles.getState().setSave('offline');
  });
  window.addEventListener('online', () => void retrySync(true));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && isDirty(useFiles.getState())) void flush();
  });
  // A window switch is temporary. Leaving the page for good must finish a pending field first.
  const commitField = () => {
    const field = document.activeElement;
    if (field instanceof HTMLElement && field.closest('main') && field.matches('input, textarea')) field.blur();
  };
  window.addEventListener('beforeunload', commitField, true);
  window.addEventListener('pagehide', commitField);
  window.addEventListener('beforeunload', (event) => {
    if (isDirty(stashed ?? useFiles.getState())) {
      void flush();
      event.preventDefault();
    } else if (uploading) event.preventDefault();
  });
  // Bring generated files up to date with what the agent wrote.
  schedule(0);
}

/** `editing` of an index text: `"off"` and `"code"` make the page read-only. */
function editingMode(indexText: string | undefined): FilesState['readOnlyReason'] {
  try {
    const index = JSON.parse(indexText ?? '{}');
    if (!hasMarker(index) || typeof index.v !== 'number' || index.v < 3 || index.layout !== 'files') return 'index';
    const editing = index.editing;
    return editing === 'off' || editing === 'code' ? editing : null;
  } catch {
    return 'index';
  }
}

/** Reads a file that was not loaded yet. */
export async function ensureLoaded(path: string): Promise<void> {
  const state = useFiles.getState();
  const entry = state.listing[path];
  if (!entry || path in state.server || state.reading[path] === entry || !isTextPath(path)) return;
  state.setReading(path, entry);
  const current = () => useFiles.getState().listing[path] === entry;
  try {
    const { preview } = state;
    const history = session().history;
    const text = preview !== null && history ? await history.read(preview, artifactPath(path)) : await session().artifact.readText(artifactPath(path));
    if (current()) useFiles.getState().acknowledge({ [path]: { text, ...entry } });
  } catch (error) {
    if (current()) toast.add({ title: uiFormat`Could not read ${path}`, description: error instanceof Error ? error.message : String(error), type: 'error' });
  } finally {
    const now = useFiles.getState();
    if (now.reading[path] === entry) now.setReading(path, null);
  }
}

/** Raw files can be incomplete while typing. Save on blur or an explicit save,
 * but keep a recoverable working copy and compare it with other writers now. */
export function finishEditingFile(path: string): void {
  if (useTransfer.getState().editingFile !== path) return;
  useTransfer.setState({ editingFile: null });
  schedule();
}

/** Coalesce typing, but do not let continuous input postpone a save indefinitely
 * or defeat a backoff requested after a failed write. */
export function schedule(delay = SAVE_DELAY): void {
  const state = useFiles.getState();
  if (state.readOnly || state.status !== 'ready') return;
  const { disconnected, paused } = useTransfer.getState();
  if (disconnected || paused || retryAt) state.setSave('offline');
  else if (isDirty(state)) state.setSave('dirty');
  if (timer) clearTimeout(timer);
  timer = null;
  if (useTransfer.getState().editingFile !== null) return;
  if (disconnected || paused || refresh.has(INDEX) || listingRead || useTransfer.getState().missingListing) return;
  const now = Date.now();
  if (!firstEdit) firstEdit = now;
  const due = Math.max(retryAt, Math.min(now + delay, firstEdit + 5000));
  timer = setTimeout(() => void flush(), Math.max(0, due - now));
}

let uploading = 0;

/** Runs an upload; leaving the page before it ends asks first. */
export async function whileUploading<T>(upload: () => Promise<T>): Promise<T> {
  uploading++;
  try {
    return await upload();
  } finally {
    uploading--;
  }
}

/** Resume immediately after reconnecting or a manual retry. */
export async function retrySync(checkFiles = false): Promise<void> {
  failures = retryAt = 0;
  useTransfer.setState({ disconnected: false, paused: false });
  if (checkFiles || useTransfer.getState().missingListing) await refreshListing();
  await refresh.retry();
  await flush();
}

/** What a save sent, to tell afterwards whether the working copy may follow the server. */
type Sent = Record<string, { shown: string | null | undefined; disk: string | null }>;

/** Builds the next batch: the viewer's changes, the index with `lastChange`, then generated files. */
function collect(): { batch: PublishBatch; sent: Sent } {
  const state = useFiles.getState();
  const conflicted = new Set(state.conflicts.map((c) => c.path));
  const batch: PublishBatch = {};
  const sent: Sent = {};
  const put = (path: string, disk: string | null): void => {
    batch[artifactPath(path)] = disk === null ? null : { content: disk, ifMatch: state.listing[path]?.hash ?? null };
    sent[path] = { shown: state.texts[path], disk };
  };

  const changed = dirtyPaths(state).filter((path) => !conflicted.has(path) && !refresh.has(path) && !isGenerated(path));
  for (const path of changed) {
    const text = state.texts[path];
    put(path, text === null || text === undefined ? null : toDisk(path, text, state.server[path]));
  }

  // The index records who changed what, when the viewer changed anything.
  let indexText = state.texts[INDEX] ?? undefined;
  if (changed.length && indexText !== undefined && !conflicted.has(INDEX)) {
    try {
      const index = JSON.parse(indexText) as Record<string, unknown>;
      index.lastChange = { by: session().viewer.name, at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), via: 'page' };
      indexText = textOfIndex(index);
      put(INDEX, indexText);
    } catch {
      // An index that does not parse is written as the viewer left it.
    }
  }

  // Never publish output derived from a tentative local version.
  if (conflicted.size || refresh.pending) return { batch, sent };
  for (const [path, text] of Object.entries(generatedFiles(indexText))) {
    if (text === null ? path in state.listing : text !== state.server[path]) put(path, text);
  }
  return { batch, sent };
}

/** The generated files as they should be now (`null`: remove). */
function generatedFiles(indexText: string | undefined): Record<string, string | null> {
  const state = useFiles.getState();
  const model = deriveModel(state);
  if (model.empty || model.indexError) return {};
  const files = new Map(model.files);
  if (indexText !== undefined) files.set(INDEX, indexText);
  // The previous manifest's islands are read from disk, not the working copy.
  const disk = state.server['manifest.json'];
  if (disk !== undefined) files.set('manifest.json', disk);
  const out = generateSystemFiles({ files, fallbackTitle: state.title });
  // Cards of components that are gone, including ones never loaded.
  for (const path of Object.keys(state.listing)) if (path.startsWith('api/') && !(path in out)) out[path] = null;
  // The README is rewritten only once its text is here.
  if (model.readme && typeof state.texts[model.readme.path] !== 'string') delete out[model.readme.path];
  return out;
}

/** Saves now (coalescing with a save already running). */
export async function flush(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  firstEdit = 0;
  while (saving) await saving;
  const { disconnected, paused } = useTransfer.getState();
  if (useFiles.getState().readOnly || useFiles.getState().status !== 'ready' || listingRead || useTransfer.getState().missingListing || disconnected || paused || refresh.has(INDEX)) return;
  if (Date.now() < retryAt) return schedule();
  const slow = setTimeout(() => useTransfer.setState({ waiting: true }), 3000);
  saving = saveBatch().finally(() => {
    clearTimeout(slow);
    if (useTransfer.getState().waiting) useTransfer.setState({ waiting: false });
    saving = null;
  });
  await saving;
}

async function saveBatch(): Promise<void> {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (useFiles.getState().readOnly || refresh.has(INDEX) || useTransfer.getState().disconnected) return;
    const { batch, sent } = collect();
    if (Object.keys(batch).length === 0) break;
    useFiles.getState().setSave('saving');
    try {
      const result = await session().artifact.publish(batch);
      if (Object.keys(batch).some((path) => batch[path] === null ? result.hashes[path] !== null : !result.hashes[path])) {
        throw new Error(uiText('The server did not confirm every file.'));
      }
      const ack: Record<string, AckFile> = {};
      for (const [path, hash] of Object.entries(result.hashes)) {
        const project = projectPath(path);
        if (!project || !sent[project]) continue;
        const { shown, disk } = sent[project];
        // The working copy follows what we wrote unless the viewer changed it since: then it is kept for the next save.
        const adopt = useFiles.getState().texts[project] === shown;
        ack[project] = disk === null ? { hash: null, adopt, keep: !adopt } : { text: disk, hash: hash ?? '', adopt, keep: !adopt };
      }
      useFiles.getState().acknowledge(ack);
      failures = retryAt = 0;
      break;
    } catch (error) {
      if (isArtifactError(error, 'conflict') && attempt < MAX_RETRIES) {
        await resolveConflicts(error.paths ?? []);
        continue;
      }
      if (lostAccess(error)) return;
      failures++;
      const delayed = [200, 2000, 5000][failures - 1];
      const paused = delayed === undefined || isArtifactError(error, 'invalid') || isArtifactError(error, 'not_found');
      retryAt = Date.now() + (delayed ?? 0);
      useTransfer.setState({ paused });
      schedule();
      return;
    }
  }
  const state = useFiles.getState();
  if (state.readOnly) return;
  if (isDirty(state) && dirtyPaths(state).some((path) => !refresh.has(path) && !state.conflicts.some((c) => c.path === path))) {
    schedule();
  } else {
    failures = retryAt = 0;
    state.setSave(useTransfer.getState().disconnected ? 'offline' : isDirty(state) ? 'dirty' : 'saved');
  }
}

/** Reads the files that lost a race and merges or flags each. */
async function resolveConflicts(paths: readonly ConflictPath[]): Promise<void> {
  const changes: Record<string, string | null> = {};
  for (const conflict of paths) changes[conflict.path] = conflict.actual;
  await applyRemote(changes, { force: true });
}

let listingRead: Promise<void> | undefined;
let again = false;
const authors = new Map<string, string | undefined>();

/** Reconcile missed events when the host stream reconnects. A newer push or a
 * save receipt wins over the listing fetched for the previous connection. */
function refreshListing(): Promise<void> {
  if (listingRead) {
    again = true;
    return listingRead;
  }
  listingRead = (async () => {
    do {
      again = false;
      while (saving) await saving;
      const before = (stashed ?? useFiles.getState()).listing;
      try {
        const files = await session().artifact.list();
        const now = (stashed ?? useFiles.getState()).listing;
        const changes: Record<string, string | null> = {};
        const paths = new Set([...Object.keys(before).map(artifactPath), ...Object.keys(files)]);
        for (const path of paths) {
          const key = projectPath(path);
          if (!key || before[key] !== now[key] || refresh.has(key) || (held && path in held)) continue;
          const hash = files[path]?.sha256 ?? null;
          if (hash !== (before[key]?.hash ?? null)) changes[path] = hash;
        }
        useTransfer.setState({ missingListing: false });
        await applyRemote(changes);
      } catch {
        useTransfer.setState({ missingListing: true });
      }
    } while (again);
  })().finally(() => {
    listingRead = undefined;
    schedule();
  });
  return listingRead;
}

/**
 * Applies changes made elsewhere. `changes` maps artifact paths to their new
 * hash (`null`: deleted). Changes we already have are skipped.
 */
export async function applyRemote(changes: Record<string, string | null>, options: { force?: boolean; author?: string | undefined } = {}): Promise<void> {
  // An echo may arrive before the save receipt. Let the receipt install its hashes
  // first. A conflict handled by the save itself cannot wait for that save.
  if (!options.force) while (saving) await saving;
  const state = useFiles.getState();
  if (state.preview !== null) {
    held = { ...held, ...changes };
    return;
  }
  const incoming: Record<string, string | null> = {};
  for (const [path, hash] of Object.entries(changes)) {
    const project = projectPath(path);
    if (!project || project.startsWith('_blobs/')) continue;
    if (!options.force && !refresh.has(project) && state.listing[project]?.hash === hash) continue;
    incoming[project] = hash;
    authors.set(project, options.author);
  }
  if (Object.keys(incoming).length) await refresh.update(incoming);
}

async function syncFile(path: string, hash: string | null, current: () => boolean): Promise<void> {
  const initial = useFiles.getState();
  const needsText = isEager(path) || path in initial.server || path in initial.texts || initial.reading[path];
  const text = hash && needsText ? await readLatest(() => session().artifact.readText(artifactPath(path))) : null;
  if (!current()) return;
  // Re-evaluate the local side *after* the read. A viewer may have started typing,
  // undone an edit or opened another version while the request was in flight.
  const state = useFiles.getState();
  const author = authors.get(path);
  authors.delete(path);
  const mine = state.texts[path] ?? null;
  const dirty = dirtyPaths(state).includes(path) && !isGenerated(path);
  const prior = state.conflicts.find((c) => c.path === path);
  const disk = text === null ? null : fromDisk(path, text);
  if (!dirty || mine === disk) {
    state.acknowledge({ [path]: text === null ? { hash, adopt: true } : { text, hash, adopt: true } });
    if (prior) state.resolveConflict(path);
  } else {
    const merged = !prior && mine !== null && disk !== null && path in state.server
      ? autoMerge(path, fromDisk(path, state.server[path]!), mine, disk) : null;
    if (merged && text !== null) {
      state.acknowledge({ [path]: { text, hash, keep: true } });
      useFiles.setState({ texts: { ...useFiles.getState().texts, [path]: merged.text } });
      if (path !== INDEX && !merged.theirsKept.length) toast.add({
        title: uiFormat`Merged changes to ${path}`, description: uiText('Your edits and the ones made elsewhere touched different parts. Both are kept.'),
      });
    } else {
      state.addConflict({ path, mine, theirs: text, theirsHash: hash, ...(prior?.recovered ? { recovered: true } : {}) });
    }
  }
  if (author === 'agent' && !dirty) noteAgentEdit(path, state.server[path], text);
  if (path === INDEX && session().canEdit && !useTransfer.getState().accessLost) {
    const mode = editingMode(text ?? undefined);
    if (mode !== state.readOnlyReason) {
      if (mode === null) {
        await prepareRecovery(current);
        if (!current() || useTransfer.getState().accessLost) return;
      }
      useFiles.setState({ readOnly: mode !== null, readOnlyReason: mode, save: mode ? 'readonly' : 'saved' });
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Previewing a version                                                        */
/* -------------------------------------------------------------------------- */

/** The working state while a version is previewed. */
let stashed: Pick<FilesState, 'listing' | 'server' | 'texts' | 'readOnly' | 'save' | 'undo' | 'redo' | 'conflicts'> | null = null;
/** Remote changes that arrived during a preview. */
let held: Record<string, string | null> | null = null;

/**
 * Shows version `n` read-only: saves first, then swaps the store's files
 * for the version's (every view reads them as usual). Rejects when the
 * version cannot be read.
 */
export async function enterPreview(n: number, current: () => boolean): Promise<void> {
  const history = session().history;
  if (!history) return;
  if (useFiles.getState().preview === null) await flush();
  if (!current()) return;
  const raw = await history.files(n);
  if (!current()) return;
  const listing: Record<string, ListedFile> = {};
  for (const [path, entry] of Object.entries(raw)) {
    const project = projectPath(path);
    if (project) listing[project] = { hash: entry.sha256, size: entry.size };
  }
  const server: Record<string, string> = {};
  await Promise.all(
    Object.keys(listing)
      .filter(isEager)
      .map(async (path) => {
        server[path] = await history.read(n, artifactPath(path));
      }),
  );
  // A write or refresh may have started while the history was loading.
  while (saving) await saving;
  if (!current()) return;
  const state = useFiles.getState();
  if (state.preview === null) {
    authors.clear();
    held = Object.fromEntries(Object.entries(refresh.take()).map(([path, hash]) => [artifactPath(path), hash]));
    stashed = { listing: state.listing, server: state.server, texts: state.texts, readOnly: state.readOnly, save: state.save, undo: state.undo, redo: state.redo, conflicts: state.conflicts };
  }
  const texts: Record<string, string> = {};
  for (const [path, text] of Object.entries(server)) texts[path] = fromDisk(path, text);
  useFiles.setState({ preview: n, listing, server, texts, reading: {}, readOnly: true, save: 'readonly', undo: [], redo: [], conflicts: [] });
}

/** Back to the current files; changes that arrived meanwhile are applied. */
export async function exitPreview(): Promise<void> {
  if (useFiles.getState().preview === null || !stashed) return;
  useFiles.setState({ ...stashed, reading: {}, preview: null });
  stashed = null;
  const changes = held;
  held = null;
  if (changes) await applyRemote(changes);
  schedule();
}

/* -------------------------------------------------------------------------- */
/* Conflict choices                                                            */
/* -------------------------------------------------------------------------- */

/** Takes their version and drops ours. */
export function takeTheirs(path: string): void {
  const state = useFiles.getState();
  const conflict = state.conflicts.find((c) => c.path === path);
  if (!conflict || refresh.has(path)) return;
  state.acknowledge({ [path]: conflict.theirs === null ? { hash: null, adopt: true } : { text: conflict.theirs, hash: conflict.theirsHash, adopt: true } });
  state.resolveConflict(path);
  forgetEditsTo(path);
  schedule();
}

/** Keeps ours: the next save overwrites theirs. */
export function keepMine(path: string): void {
  const state = useFiles.getState();
  const conflict = state.conflicts.find((c) => c.path === path);
  if (!conflict || state.readOnly || refresh.has(path)) return;
  state.acknowledge({ [path]: conflict.theirs === null ? { hash: null, keep: true } : { text: conflict.theirs, hash: conflict.theirsHash, keep: true } });
  state.resolveConflict(path);
  schedule(0);
}

/** Keeps the other version at its path and saves ours as `name-mine.ext`, adding a number if needed. */
export function saveMineAsCopy(path: string): void {
  const state = useFiles.getState();
  const conflict = state.conflicts.find((c) => c.path === path);
  const mine = state.texts[path];
  if (!conflict || typeof mine !== 'string' || state.readOnly || refresh.has(path)) return;
  const dot = path.lastIndexOf('.');
  const stem = dot > path.lastIndexOf('/') ? path.slice(0, dot) : path;
  const ext = dot > path.lastIndexOf('/') ? path.slice(dot) : '';
  let copy = `${stem}-mine${ext}`;
  for (let n = 2; copy in state.listing || typeof state.texts[copy] === 'string'; n++) copy = `${stem}-mine-${n}${ext}`;
  takeTheirs(path);
  useFiles.getState().edit({ [copy]: mine });
  toast.add({ title: uiText('Created a copy of your edits'), description: copy });
}

/* -------------------------------------------------------------------------- */
/* Binary files                                                                */
/* -------------------------------------------------------------------------- */

/** Base64 of bytes. */
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Writes uploaded files into the project (fonts, assets kept as files). Not undoable. */
export async function writeFiles(files: { path: string; data: Blob }[]): Promise<boolean> {
  const state = useFiles.getState();
  if (state.readOnly || !files.length) return false;
  const batch: PublishBatch = {};
  for (const file of files) {
    batch[artifactPath(file.path)] = {
      content: toBase64(new Uint8Array(await file.data.arrayBuffer())),
      encoding: 'base64',
      ifMatch: state.listing[file.path]?.hash ?? null,
    };
  }
  try {
    const result = await session().artifact.publish(batch);
    const ack: Record<string, AckFile> = {};
    for (const file of files) {
      const hash = result.hashes[artifactPath(file.path)];
      if (hash) ack[file.path] = { hash, size: file.data.size, ...(isTextPath(file.path) ? { text: await file.data.text() } : {}) };
    }
    useFiles.getState().acknowledge(ack);
    return true;
  } catch (error) {
    if (lostAccess(error)) return false;
    toast.add({ title: uiText('Upload failed'), description: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** Apply folder moves and their index metadata in one publish, so a failed move leaves the group intact. */
export async function publishAssetMove(moves: Map<string, string>, index: Record<string, unknown>): Promise<boolean> {
  const state = useFiles.getState();
  if (state.readOnly || state.preview !== null || isDirty(state)) return false;
  const indexText = textOfIndex(index);
  const batch: PublishBatch = { [artifactPath(INDEX)]: { content: indexText, ifMatch: state.listing[INDEX]?.hash ?? null } };
  try {
    for (const [from, to] of moves) {
      if (!state.listing[from] || state.listing[to]) throw new Error(uiFormat`Cannot move ${from} to ${to}.`);
      const bytes = await session().artifact.readBytes(artifactPath(from));
      batch[artifactPath(to)] = { content: toBase64(bytes), encoding: 'base64', ifMatch: null };
      batch[artifactPath(from)] = null;
    }
    const latest = useFiles.getState();
    if (latest.readOnly || latest.preview !== null || isDirty(latest) || latest.listing[INDEX]?.hash !== state.listing[INDEX]?.hash ||
        [...moves].some(([from, to]) => latest.listing[to] || latest.listing[from]?.hash !== state.listing[from]?.hash)) {
      throw new Error(uiText('Files changed during the move. Try again after they sync.'));
    }
    const { hashes } = await session().artifact.publish(batch);
    const ack: Record<string, AckFile> = { [INDEX]: { text: indexText, hash: hashes[artifactPath(INDEX)]! } };
    for (const [from, to] of moves) {
      const text = state.server[from];
      ack[from] = { hash: null };
      ack[to] = { hash: hashes[artifactPath(to)]!, size: state.listing[from]!.size, ...(text === undefined ? {} : { text }) };
    }
    useFiles.getState().acknowledge(ack);
    return true;
  } catch (error) {
    if (lostAccess(error)) return false;
    toast.add({ title: uiText('Could not move the assets'), description: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/** Moves a file (rename, or archive into `archived/`). Not undoable. */
export async function moveFile(from: string, to: string): Promise<boolean> {
  const state = useFiles.getState();
  const entry = state.listing[from];
  if (state.readOnly || !entry || to in state.listing) return false;
  try {
    const bytes = await session().artifact.readBytes(artifactPath(from));
    const result = await session().artifact.publish({
      [artifactPath(to)]: { content: toBase64(bytes), encoding: 'base64', ifMatch: null },
      [artifactPath(from)]: null,
    });
    const text = state.server[from];
    const hash = result.hashes[artifactPath(to)] ?? '';
    useFiles.getState().acknowledge({
      [from]: { hash: null, adopt: true },
      [to]: text === undefined ? { hash, size: entry.size } : { text, hash, adopt: true },
    });
    return true;
  } catch (error) {
    if (lostAccess(error)) return false;
    toast.add({ title: uiFormat`Could not move ${from}`, description: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

/**
 * Deletes project files at once (binary or text; the history keeps them).
 * Generated files and the index are left alone. Returns the paths deleted.
 */
export async function deleteFiles(paths: readonly string[]): Promise<string[]> {
  const state = useFiles.getState();
  if (state.readOnly) return [];
  const doomed = paths.filter((path) => path !== INDEX && !isGenerated(path) && (path in state.listing || typeof state.texts[path] === 'string'));
  if (!doomed.length) return [];
  const batch: PublishBatch = {};
  for (const path of doomed) if (path in state.listing) batch[artifactPath(path)] = null;
  try {
    if (Object.keys(batch).length) await session().artifact.publish(batch);
    const acknowledged: Parameters<FilesState['acknowledge']>[0] = {};
    for (const path of doomed) acknowledged[path] = { hash: null, adopt: true };
    useFiles.getState().acknowledge(acknowledged);
    // A file never saved only lived in the working copy.
    const texts = { ...useFiles.getState().texts };
    for (const path of doomed) if (!(path in state.listing)) delete texts[path];
    useFiles.setState({ texts });
    return doomed;
  } catch (error) {
    if (lostAccess(error)) return [];
    toast.add({ title: uiText('Could not delete'), description: error instanceof Error ? error.message : String(error) });
    return [];
  }
}
