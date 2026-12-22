/**
 * The version history as agents reach it: the reserved actions the daemon and a host run on an artifact
 * (`Artifact {action: "history"}`, `read` with `at`, and a host recording its own writes).
 *
 * | Action | Arguments | Answer |
 * | --- | --- | --- |
 * | `open-artifacts.history.list` | `{all?}` | `{versions, more?}`: newest first, after catching up with the files |
 * | `open-artifacts.history.read` | `{n, paths?, encoding?}` | `{n, files}`: the files version `n` left (all of them without `paths`) |
 * | `open-artifacts.history.start` | `{}` | `{started}`: an empty history first records the files as they are |
 * | `open-artifacts.history.record` | `{paths, author: {id, name}}` | `{n}`: a host's write of `paths`, as that agent's |
 *
 * Paths are the agent's (`project/canvas.json`, `db/elements/n1.json`); the history keeps a document as `db/elements/n1`.
 * A doc and a Sheet keep their own versions, so these actions refuse them.
 */

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { HISTORY_ACTIONS } from '@openartifactsai/protocol';
import type { HistoryAuthor, HistoryVersion } from '@openartifactsai/runtime/capabilities';
import { DB_DIR, DbStore } from '@openartifactsai/server-sdk/db';
import { HttpError } from './http.ts';
import { History, textOf } from './history.ts';
import { catchUpHistory, docBytes, isTrackedPath, versionView, type DocFilter, type HistoryHost } from './history-host.ts';
import { ArtifactStore, PROJECT_DIR } from './store.ts';
import { TYPES, historyTracksOf, type TypeName } from './types.ts';

/** Whether `name` is one of the history's reserved actions ({@link HISTORY_ACTIONS}). */
export const isHistoryAction = (name: string): boolean => name.startsWith('open-artifacts.history.');

/** Versions `list` answers without `all`. */
export const HISTORY_LISTED = 30;
/** Files one `read` answers with their content. */
const MAX_READ_PATHS = 50;

/** How the call reaches the artifact: its folder and type, and its history host while it is open. */
export interface HistoryTarget {
  root: string;
  type: TypeName;
  /** The open artifact's history; absent: the folder is read as it is. */
  host?: HistoryHost | null;
  /** Runs a task in the open artifact's queue (absent: at once). */
  run?<T>(task: () => Promise<T>): Promise<T>;
}

/** A version as an agent sees it: the page's view, and whether its author may still add to it (`open`). */
export type AgentHistoryVersion = HistoryVersion & { open?: true };

/** An agent's path → the history's (`db/a/b.json` → `db/a/b`); null: the history does not keep it. */
export function historyPathOf(path: string): string | null {
  const clean = path.replace(/^\/+/, '');
  if (clean.startsWith(`${PROJECT_DIR}/`)) return clean;
  if (clean.startsWith(`${DB_DIR}/`) && clean.endsWith('.json')) return clean.slice(0, -'.json'.length);
  return null;
}

/** The history's path → an agent's (`db/a/b` → `db/a/b.json`). */
export function agentPathOf(path: string): string {
  return path.startsWith(`${DB_DIR}/`) ? `${path}.json` : path;
}

function refuseOwnVersions(type: TypeName): void {
  const store = TYPES[type].store;
  if (store === 'doc') {
    throw new HttpError(400, 'unsupported', 'A doc keeps its versions per tab, not here.', {
      fix: 'List a tab\'s versions with Artifact {action: "call", url, name: "read", args: {call: {ref: {object: "node", id: "<tab>"}, payload: {kind: "history"}}}}, and read one with its rev.',
    });
  }
  if (store === 'workbook') {
    throw new HttpError(400, 'unsupported', 'A Sheet keeps its versions in its own edit log, not here.', {
      fix: 'The person sees them in the page\'s History panel.',
    });
  }
}

/** The history of the target, open or read from its folder. */
function historyOf(target: HistoryTarget): History {
  return target.host?.history ?? new History(target.root);
}

const run = <T>(target: HistoryTarget, task: () => Promise<T>): Promise<T> => (target.run ? target.run(task) : task());

/** Records whatever changed on disk since the newest version (as the open artifact's host does when a page connects). */
async function catchUp(target: HistoryTarget, history: History, tracks: DocFilter | undefined): Promise<void> {
  if (target.host) await target.host.catchUp();
  else await catchUpHistory(history, target.root, TYPES[target.type].store === 'db', undefined, tracks);
}

/** `version` refused: it is not kept (too old, or never made). */
function noSuchVersion(history: History, n: number): HttpError {
  const versions = history.versions();
  const latest = versions.at(-1)?.n;
  const oldest = versions[0]?.n;
  return new HttpError(404, 'not_found', latest === undefined ? 'This artifact has no versions yet.' : `There is no version ${n}: the versions kept are ${oldest} to ${latest}.`, {
    ...(latest !== undefined ? { latest, oldest } : {}),
    fix: 'Artifact {action: "history", url} lists the versions kept.',
  });
}

/** What `paths` (agent paths) hold on disk now, as history changes; paths the history does not keep are left out. */
async function contentsOnDisk(root: string, paths: readonly string[], tracks: DocFilter | undefined): Promise<Map<string, Buffer | null>> {
  const store = new ArtifactStore(root);
  const db = new DbStore(root);
  const changes = new Map<string, Buffer | null>();
  for (const path of paths) {
    const kept = historyPathOf(path);
    if (!kept || !isTrackedPath(kept, tracks)) continue;
    if (kept.startsWith(`${DB_DIR}/`)) {
      let data: unknown = null;
      try {
        data = db.readDoc(kept.slice(DB_DIR.length + 1));
      } catch {
        // Unreadable: as if gone.
      }
      changes.set(kept, data ? docBytes(data) : null);
      continue;
    }
    try {
      changes.set(kept, await readFile(store.resolve(kept)));
    } catch {
      changes.set(kept, null);
    }
  }
  return changes;
}

function authorOf(raw: unknown): HistoryAuthor {
  const given = raw && typeof raw === 'object' ? (raw as { id?: unknown; name?: unknown }) : {};
  const id = typeof given.id === 'string' && given.id ? given.id.slice(0, 200) : 'agent';
  const name = typeof given.name === 'string' && given.name.trim() ? given.name.trim().slice(0, 200) : 'Agent';
  return { kind: 'agent', id, name };
}

/** Version `n` of the artifact at `root`, checked: refused for a type that keeps its own versions, `not_found` when not kept. */
export function keptVersion(root: string, type: TypeName, n: unknown): number {
  refuseOwnVersions(type);
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) {
    throw new HttpError(400, 'invalid_argument', 'at: a version number, as the history lists them.', { fix: 'Artifact {action: "history", url} lists the versions.' });
  }
  const history = new History(root);
  if (!history.version(n)) throw noSuchVersion(history, n);
  return n;
}

/** Top-level entries of an artifact folder a copy at a version leaves out: the history, the agent's channel, uploads (read from the folder itself). */
const NOT_COPIED = new Set(['history', '_agent', '_blobs']);

/**
 * Writes into the empty folder `dir` the artifact at `root` as version `n` left it, for a page to show read-only: what the
 * history keeps (page files, documents) as that version holds it, and the rest of the folder as it is now (links are not
 * followed). Assumes {@link keptVersion} passed. A file whose content the history no longer keeps is left out.
 */
export async function writeVersionCopy(root: string, type: TypeName, n: number, dir: string): Promise<void> {
  const tracks = historyTracksOf(type);
  const copy = async (from: string, to: string, top: boolean): Promise<void> => {
    await mkdir(to, { recursive: true });
    for (const entry of await readdir(from, { withFileTypes: true })) {
      if (top && NOT_COPIED.has(entry.name)) continue;
      if (entry.isDirectory()) await copy(join(from, entry.name), join(to, entry.name), false);
      else if (entry.isFile()) await writeFile(join(to, entry.name), await readFile(join(from, entry.name)));
    }
  };
  await copy(root, dir, true);
  // What the history keeps comes from version n alone: today's page files and documents go first.
  const store = new ArtifactStore(dir);
  for (const path of Object.keys(await store.list())) await rm(join(dir, ...path.split('/')), { force: true });
  const db = new DbStore(dir);
  if (TYPES[type].store === 'db') for (const { path } of db.listAll()) if (isTrackedPath(`${DB_DIR}/${path}`, tracks)) db.delete(path);
  const history = new History(root);
  for (const [path, sha] of history.stateAt(n) ?? []) {
    const bytes = history.read(sha);
    if (!bytes) continue;
    if (path.startsWith(`${DB_DIR}/`)) {
      db.set(path.slice(DB_DIR.length + 1), JSON.parse(bytes.toString('utf8')));
      continue;
    }
    const file = join(dir, ...path.split('/'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
}

/** Answers one of {@link HISTORY_ACTIONS}. */
export async function runHistoryAction(name: string, target: HistoryTarget, args: Record<string, unknown>): Promise<unknown> {
  refuseOwnVersions(target.type);
  const tracks = historyTracksOf(target.type);
  const history = historyOf(target);
  switch (name) {
    case HISTORY_ACTIONS.list: {
      if (args.all !== undefined && typeof args.all !== 'boolean') throw new HttpError(400, 'invalid_argument', 'all: true lists every kept version.');
      await run(target, () => catchUp(target, history, tracks));
      const versions = history.versions();
      const changes = history.fileChanges();
      const newest = versions.at(-1);
      const open = history.newestOpen();
      const shown = args.all === true ? [...versions] : versions.slice(-HISTORY_LISTED);
      const out: AgentHistoryVersion[] = shown.reverse().map((v) => {
        const view: AgentHistoryVersion = versionView(v, (changes.get(v.n) ?? []).map((f) => ({ ...f, path: agentPathOf(f.path) })), v === newest);
        if (v === newest && open) view.open = true;
        return view;
      });
      const more = versions.length - shown.length;
      return { versions: out, ...(more > 0 ? { more } : {}) };
    }
    case HISTORY_ACTIONS.read: {
      const n = args.n;
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) throw new HttpError(400, 'invalid_argument', 'n: a version number, from the history.');
      if (args.encoding !== undefined && args.encoding !== 'base64') throw new HttpError(400, 'invalid_argument', 'encoding: "base64", or leave it out for text.');
      const base64 = args.encoding === 'base64';
      const state = history.version(n) ? history.stateAt(n) : null;
      if (!state) throw noSuchVersion(history, n);
      if (args.paths === undefined) {
        const files = [...state].map(([path, sha]) => ({ path: agentPathOf(path), sha256: sha, size: history.size(sha) ?? 0 })).sort((a, b) => a.path.localeCompare(b.path));
        if (!base64) return { n, files };
      }
      const paths =
        args.paths === undefined
          ? [...state.keys()].map(agentPathOf).sort()
          : Array.isArray(args.paths) && args.paths.every((p) => typeof p === 'string' && p)
            ? (args.paths as string[])
            : null;
      if (!paths) throw new HttpError(400, 'invalid_argument', 'paths: a list of files of the artifact.');
      if (!base64 && paths.length > MAX_READ_PATHS) throw new HttpError(400, 'invalid_argument', `paths: at most ${MAX_READ_PATHS} files at once.`);
      const files = paths.map((path) => {
        const kept = historyPathOf(path);
        const sha = kept ? state.get(kept) : undefined;
        if (!sha) return { path, sha256: null, note: `It did not exist after version ${n}.` };
        const bytes = history.read(sha);
        if (!bytes) return { path, sha256: sha, note: 'Its content is no longer kept.' };
        if (base64) return { path, sha256: sha, size: bytes.byteLength, content: bytes.toString('base64'), encoding: 'base64' };
        const text = textOf(bytes);
        return typeof text === 'string' ? { path, sha256: sha, size: bytes.byteLength, content: text } : { path, sha256: sha, size: bytes.byteLength, binary: true };
      });
      return { n, files };
    }
    case HISTORY_ACTIONS.start:
      return run(target, async () => {
        if (!history.empty) return { started: false };
        await catchUp(target, history, tracks);
        return { started: true };
      });
    case HISTORY_ACTIONS.record: {
      if (!Array.isArray(args.paths) || !args.paths.every((p) => typeof p === 'string')) throw new HttpError(400, 'invalid_argument', 'paths: the files written.');
      const who = authorOf(args.author);
      const paths = args.paths as string[];
      return run(target, async () => {
        const changes = await contentsOnDisk(target.root, paths, tracks);
        if (!changes.size) return { n: null };
        if (target.host) return { n: target.host.recordChanges(changes, who)?.n ?? null };
        return { n: history.record(changes, who)?.n ?? null };
      });
    }
    default:
      throw new HttpError(404, 'unknown_action', `No action ${name}.`);
  }
}
