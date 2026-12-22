import { pathProblem } from '@openartifactsai/design-system-core';
import { stashFresh, storedJson } from '@openartifactsai/editor-kit';
import { dirtyPaths, fromDisk, useFiles } from '../state/files.ts';
import { useTransfer } from './transfer.ts';
import { artifactPath, session } from './session.ts';

interface Draft {
  at: number;
  edits: Record<string, string | null>;
}

// The file that grants editing can arrive after the rest of the system.
// Do not let the first update to a read-only page erase an older draft.
let pending: Draft | null = null;

/** Preload any lazy files before exposing the draft or allowing a new edit. */
export async function prepareRecovery(current: () => boolean): Promise<void> {
  const draft = pending;
  if (!draft) return;
  const { artifact } = session();
  const loaded: Record<string, { text: string; hash: string }> = {};
  for (const path of Object.keys(draft.edits)) {
    const disk = useFiles.getState();
    const entry = disk.listing[path];
    if (entry && !(path in disk.server)) {
      const text = await artifact.readText(artifactPath(path));
      if (!current()) return;
      loaded[path] = { text, hash: entry.hash };
    }
  }
  const now = useFiles.getState();
  for (const [path, entry] of Object.entries(loaded)) {
    if (!now.listing[path] || path in now.server) delete loaded[path];
    else if (now.listing[path]?.hash !== entry.hash) throw new Error('The file changed during recovery');
  }
  if (Object.keys(loaded).length) now.acknowledge(loaded);
}

function offerDraft(): void {
  const state = useFiles.getState();
  if (!pending || state.preview !== null || state.readOnly) return;
  const edits = pending.edits;
  pending = null;
  const changes: Draft['edits'] = {};
  for (const [path, mine] of Object.entries(edits)) {
    const theirs = state.server[path] ?? null;
    if (mine === (theirs === null ? null : fromDisk(path, theirs))) continue;
    changes[path] = mine;
    state.addConflict({ path, mine, theirs, theirsHash: state.listing[path]?.hash ?? null, recovered: true });
  }
  state.edit(changes);
}

/** A restored tab retains its unsent edits without mixing drafts from two simultaneous editors. */
export async function startRecovery(): Promise<void> {
  const { artifact } = session();
  const key = `open-artifacts:design-system:${artifact.id}:draft`;
  const storage = storedJson<Draft>(key, (value) => {
    const draft = value as Partial<Draft> | null;
    if (!draft || typeof draft.at !== 'number' || !stashFresh(draft.at, Date.now()) || !draft.edits || typeof draft.edits !== 'object') return null;
    if (Object.entries(draft.edits).some(([path, text]) => pathProblem(path) || path.startsWith('api/') || (text !== null && typeof text !== 'string'))) return null;
    return { at: draft.at, edits: draft.edits };
  }, () => window.sessionStorage);
  pending = session().canEdit ? storage.read() : null;
  if (!useFiles.getState().readOnly) {
    await prepareRecovery(() => true);
    offerDraft();
  }
  const save = () => {
    const state = useFiles.getState();
    if (pending || state.readOnly || state.preview !== null) return;
    const paths = dirtyPaths(state);
    if (!paths.length) {
      storage.clear();
      if (useTransfer.getState().draft !== 'none') useTransfer.setState({ draft: 'none' });
      return;
    }
    // Writes here need a receipt: storage might be disabled or full.
    try {
      const draft: Draft = { at: Date.now(), edits: Object.fromEntries(paths.map((path) => [path, state.texts[path] ?? null])) };
      window.sessionStorage.setItem(key, JSON.stringify(draft));
      if (useTransfer.getState().draft !== 'stored') useTransfer.setState({ draft: 'stored' });
    } catch {
      if (useTransfer.getState().draft !== 'blocked') useTransfer.setState({ draft: 'blocked' });
    }
  };
  save();
  useFiles.subscribe((state, prev) => {
    if (prev.readOnly && !state.readOnly) offerDraft();
    if (state.texts !== prev.texts || state.server !== prev.server || state.readOnly !== prev.readOnly) save();
  });
}
