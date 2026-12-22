/**
 * Keeping an installed design system up to date (`ds-sync`, the stale copy
 * note of `check`, and the copy status a design's Theme tab shows). A design
 * or a deck holds a copy of each of its design systems under
 * `project/ds/<folder>/` and a `designSystems` record in its index
 * (`project/canvas.json`, `project/deck.json`) whose `artifact` names the
 * system the copy came from: its address (`open-artifacts://artifact/<id>`),
 * or, in records written before addresses, its folder. A copy never changes
 * by itself, so when the system is edited the copy falls behind with no sign
 * of it.
 *
 * {@link compareSystems} lists the copied files whose bytes differ from the
 * system's (by SHA-256), and {@link syncSystems} copies them again and stamps
 * the record's `copiedAt`. Only files the copy already has are compared and
 * copied: what to bring over is the system README's call, made at install
 * time. Where the system's files come from is a {@link SourceFiles}: a folder
 * on this computer, or what the daemon or a cloud host serves for an address
 * ({@link ResolveSource}).
 */

import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { artifactIdOf, artifactUrl } from '@openartifactsai/protocol';
import type { CheckFinding, TypeName } from './types.ts';

const FOLDER = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const MAX_FILES = 2000;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const SYSTEM_INDEX = 'design-system.json';

/** The index file (under `project/`) that records a type's installed systems. */
export const SYSTEM_RECORD_INDEX: Partial<Record<TypeName, string>> = { design: 'canvas.json', slides: 'deck.json' };

/** One `designSystems` record. */
export interface SystemRecord {
  title: string;
  namespace: string;
  artifact: string;
  copiedAt?: string;
}

/**
 * A system's files, as one source serves them. Paths are below the system's `project/` folder, `/`-separated (the
 * copy keeps them at the same paths under `ds/<folder>/`).
 */
export interface SourceFiles {
  /** SHA-256 (hex) of each asked file the system has; a file it lacks is left out. */
  hashes(paths: readonly string[]): Promise<Map<string, string>>;
  /** One file's bytes, or null when the system has no such file. */
  read(path: string): Promise<Uint8Array | null>;
}

/** Where a record's system was found. */
export interface FoundSource {
  /** How the system is named in what people read: its folder, or its address. */
  label: string;
  /** The system's address, when it is an artifact this server knows (an older record naming a folder is rewritten to it by a sync). */
  url?: string;
  files: SourceFiles;
}

/** Finds a record's system: `null` when it is not there (or not the asker's to open); `reason` says why, for the CLI. */
export type ResolveSource = (record: SystemRecord) => Promise<FoundSource | { reason: string } | null>;

/** How one installed copy compares with its source. */
export interface SystemDiff {
  namespace: string;
  title: string;
  /** The source system, as {@link FoundSource.label} names it, when one was found. */
  source?: string;
  /** The source's address, when known. */
  url?: string;
  /** Why nothing was compared. */
  skipped?: string;
  /** Files whose bytes differ from the source's. */
  changed: string[];
  /** Files the source no longer has: they stay in the copy until someone removes them. */
  removed: string[];
  /** The copy has no folder at all. */
  missing?: boolean;
  /** When the record says it was copied. */
  copiedAt?: string;
}

/** One system after `ds-sync`. */
export interface SyncResult extends SystemDiff {
  copied: string[];
}

/** The index's `designSystems` entries that name a usable folder. */
export function readRecords(project: string, indexFile: string): SystemRecord[] {
  let index: unknown;
  try {
    index = JSON.parse(readFileSync(join(project, indexFile), 'utf8'));
  } catch {
    return [];
  }
  const list = (index as { designSystems?: unknown } | null)?.designSystems;
  const records = Array.isArray(list) ? list : list && typeof list === 'object' ? Object.values(list) : [];
  const out: SystemRecord[] = [];
  for (const raw of records) {
    const r = raw as { namespace?: unknown; title?: unknown; artifact?: unknown; copiedAt?: unknown } | null;
    if (typeof r?.namespace !== 'string' || !FOLDER.test(r.namespace)) continue;
    out.push({
      namespace: r.namespace,
      title: typeof r.title === 'string' ? r.title : r.namespace,
      artifact: typeof r.artifact === 'string' ? r.artifact : '',
      ...(typeof r.copiedAt === 'string' ? { copiedAt: r.copiedAt } : {}),
    });
  }
  return out;
}

/** The artifact a record's `artifact` names by address (`open-artifacts://artifact/<id>`), or null (a folder, or nothing). */
export function recordArtifactId(artifact: string): string | null {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(artifact.trim()) ? artifactIdOf(artifact) : null;
}

/** A real file or folder, not a link: nothing outside the two folders is read or written. */
function plain(path: string, want: 'file' | 'dir'): boolean {
  try {
    const info = lstatSync(path);
    return !info.isSymbolicLink() && (want === 'file' ? info.isFile() : info.isDirectory());
  } catch {
    return false;
  }
}

/** Every file under `dir`, as `/`-separated paths below it. */
function walk(dir: string, prefix = '', out: string[] = []): string[] {
  for (const entry of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    if (out.length >= MAX_FILES) break;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(dir, rel, out);
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

/** A plain file's bytes under `project`, when every folder on the way is plain too and it is not too large. */
function plainFile(project: string, rel: string): string | null {
  const parts = rel.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..')) return null;
  for (let i = 1; i < parts.length; i++) if (!plain(join(project, ...parts.slice(0, i)), 'dir')) return null;
  const file = join(project, ...parts);
  return plain(file, 'file') ? file : null;
}

/** A system folder's `project/` as a {@link SourceFiles}. */
export function folderFiles(project: string): SourceFiles {
  return {
    async hashes(paths) {
      const out = new Map<string, string>();
      for (const rel of paths) {
        const file = plainFile(project, rel);
        if (!file || statSync(file).size > MAX_FILE_BYTES) continue;
        out.set(rel, sha256(readFileSync(file)));
      }
      return out;
    },
    async read(rel) {
      const file = plainFile(project, rel);
      return file ? readFileSync(file) : null;
    },
  };
}

/**
 * A served system's files (a cloud host's manifest: `project/<path>` → its SHA-256, and a reader of
 * `project/<path>`) as a {@link SourceFiles}.
 */
export function manifestFiles(manifest: () => Promise<Record<string, { etag: string }>>, read: (path: string) => Promise<Uint8Array | null>): SourceFiles {
  let listed: Promise<Record<string, { etag: string }>> | null = null;
  return {
    async hashes(paths) {
      listed ??= manifest();
      const all = await listed;
      const out = new Map<string, string>();
      for (const rel of paths) {
        const entry = all[`project/${rel}`];
        if (entry && Object.hasOwn(all, `project/${rel}`)) out.set(rel, entry.etag);
      }
      return out;
    },
    read: (rel) => read(`project/${rel}`),
  };
}

/** The folder a system keeps its files in (`<its root>/project`). */
const projectOf = (candidate: string): string => (candidate.endsWith('/project') || candidate.endsWith('\\project') ? candidate : join(candidate, 'project'));

/**
 * The source's `project/` folder. `artifact` is the system's folder as the
 * installing agent was given it: absolute, or relative to the folder it
 * worked in, which is not recorded. So the working directory, the artifact
 * folder and its parent are tried, then each folder further up; a guess
 * counts only when it holds a design system. A web address has no folder here.
 */
function sourceProject(artifact: string, root: string, from: string | undefined): { project?: string; reason?: string } {
  const given = from ?? artifact;
  if (!given) return { reason: 'the record names no source folder; pass --from <system folder>' };
  if (!from && /^[a-z][a-z0-9+.-]*:\/\//i.test(given)) return { reason: `its source is ${given}, which is not a folder on this machine; pass --from <system folder>` };
  const candidates = isAbsolute(given) ? [given] : [resolve(given), resolve(root, given), resolve(root, '..', given)];
  for (const candidate of candidates) {
    const project = projectOf(candidate);
    if (plain(join(project, SYSTEM_INDEX), 'file') || (from !== undefined && plain(project, 'dir'))) return { project };
  }
  if (!from && !isAbsolute(given)) {
    let dir = resolve(root, '..');
    for (let up = dirname(dir); up !== dir; up = dirname(dir)) {
      dir = up;
      const project = projectOf(resolve(dir, given));
      if (plain(join(project, SYSTEM_INDEX), 'file')) return { project };
    }
  }
  return { reason: `its source folder ${given} was not found${from ? '' : ` (tried from ${process.cwd()} and the folders above the artifact); pass --from <system folder>`}` };
}

/** The system of a record by its folder (`from`, or the folder the record names): the way of a computer with no daemon. */
export function folderSource(root: string, from?: string): ResolveSource {
  return async (record) => {
    const found = sourceProject(record.artifact, root, from);
    return found.project ? { label: dirname(found.project), files: folderFiles(found.project) } : { reason: found.reason ?? 'not found' };
  };
}

/** One system: which of the copy's files differ from the source's. */
export async function compareSystem(project: string, record: SystemRecord, resolveSource: ResolveSource): Promise<SystemDiff & { found?: FoundSource }> {
  const diff: SystemDiff = { namespace: record.namespace, title: record.title, changed: [], removed: [], ...(record.copiedAt ? { copiedAt: record.copiedAt } : {}) };
  const found = await resolveSource(record);
  if (!found || 'reason' in found) return { ...diff, skipped: found?.reason ?? 'its source was not found' };
  diff.source = found.label;
  if (found.url) diff.url = found.url;
  const copy = join(project, 'ds', record.namespace);
  if (!plain(project, 'dir') || !plain(join(project, 'ds'), 'dir') || !plain(copy, 'dir')) return { ...diff, missing: true, found };
  const mine = walk(copy).filter((rel) => plain(join(copy, rel), 'file'));
  const theirs = await found.files.hashes(mine);
  for (const rel of mine) {
    const hash = theirs.get(rel);
    if (hash === undefined) {
      diff.removed.push(rel);
      continue;
    }
    const file = join(copy, rel);
    if (statSync(file).size > MAX_FILE_BYTES) continue;
    if (sha256(readFileSync(file)) !== hash) diff.changed.push(rel);
  }
  return { ...diff, found };
}

/** Every record, or the one of `namespace`. */
export async function compareSystems(project: string, indexFile: string, resolveSource: ResolveSource, namespace?: string): Promise<Array<SystemDiff & { found?: FoundSource }>> {
  const records = readRecords(project, indexFile);
  if (namespace !== undefined) {
    const one = records.filter((r) => r.namespace === namespace);
    if (one.length === 0) {
      const names = records.map((r) => r.namespace);
      throw new Error(`No designSystems record has namespace ${JSON.stringify(namespace)}${names.length ? ` (it has: ${names.join(', ')})` : ' (it has none)'}.`);
    }
    return Promise.all(one.map((r) => compareSystem(project, r, resolveSource)));
  }
  return Promise.all(records.map((r) => compareSystem(project, r, resolveSource)));
}

/**
 * A warning for each installed copy that has fallen behind its source (for
 * `check`). Nothing for a source that cannot be found.
 */
export async function staleCopyFindings(root: string, type: TypeName, resolveSource: ResolveSource = folderSource(root)): Promise<CheckFinding[]> {
  const indexFile = SYSTEM_RECORD_INDEX[type];
  if (!indexFile) return [];
  const findings: CheckFinding[] = [];
  for (const diff of await compareSystems(join(root, 'project'), indexFile, resolveSource)) {
    if (diff.changed.length === 0 && diff.removed.length === 0) continue;
    const parts: string[] = [];
    if (diff.changed.length) parts.push(`${diff.changed.length} changed (${diff.changed.slice(0, 3).join(', ')}${diff.changed.length > 3 ? ', …' : ''})`);
    if (diff.removed.length) parts.push(`${diff.removed.length} gone from the source`);
    findings.push({
      file: `ds/${diff.namespace}/`,
      level: 'warning',
      message: `Stale copy: ds/${diff.namespace}/ is behind its source system ${diff.source}: ${parts.join(', ')}. A copy never changes by itself: the Theme tab's Sync copies the changed files again, as \`open-artifacts-type-server ds-sync <dir> ${diff.namespace}\` does (add --check to list them).`,
    });
  }
  return findings;
}

/**
 * Sets `copiedAt` of the records in `stamped` (and, for those `rename` maps, `artifact` to the system's address),
 * keeping the index's layout and every other key.
 */
function stamp(project: string, indexFile: string, stamped: Set<string>, rename: Map<string, string>, now: string): void {
  const file = join(project, indexFile);
  const text = readFileSync(file, 'utf8');
  const index = JSON.parse(text) as { designSystems?: unknown };
  const list = index.designSystems;
  const records = Array.isArray(list) ? list : list && typeof list === 'object' ? Object.values(list) : [];
  for (const r of records) {
    const record = r as { namespace?: unknown; copiedAt?: unknown; artifact?: unknown } | null;
    if (!record || typeof record.namespace !== 'string') continue;
    if (stamped.has(record.namespace)) record.copiedAt = now;
    const url = rename.get(record.namespace);
    if (url) record.artifact = url;
  }
  const indent = /^\{\n/.test(text) ? (/\n( +|\t)"/.exec(text)?.[1] ?? 2) : undefined;
  const out = JSON.stringify(index, null, indent);
  const temp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(temp, text.endsWith('\n') ? `${out}\n` : out);
  renameSync(temp, file);
}

/** `ds-sync`'s options: `from` is the system's folder (over what the record names); `resolve` finds a system by address. */
export interface SyncOptions {
  namespace?: string;
  from?: string;
  check?: boolean;
  resolve?: ResolveSource;
}

/**
 * Copies every changed file again (bytes as they are), then stamps the records that changed; a record that still names
 * its system by folder, found as an artifact with an address, is rewritten to that address. `check`: only compare.
 */
export async function syncSystems(root: string, type: TypeName, opts: SyncOptions = {}): Promise<SyncResult[]> {
  const indexFile = SYSTEM_RECORD_INDEX[type];
  if (!indexFile) throw new Error(`ds-sync works on designs and decks; this is a ${type}.`);
  const project = join(root, 'project');
  const resolveSource = opts.from !== undefined || !opts.resolve ? folderSource(root, opts.from) : opts.resolve;
  const diffs = await compareSystems(project, indexFile, resolveSource, opts.namespace);
  const results: SyncResult[] = [];
  const stamped = new Set<string>();
  const rename = new Map<string, string>();
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const records = new Map(readRecords(project, indexFile).map((r) => [r.namespace, r]));
  for (const { found, ...diff } of diffs) {
    const result: SyncResult = { ...diff, copied: [] };
    if (!opts.check && found && !diff.missing) {
      for (const rel of diff.changed) {
        const bytes = await found.files.read(rel);
        if (!bytes) continue;
        const target = join(project, 'ds', diff.namespace, ...rel.split('/'));
        const temp = `${target}.${randomUUID()}.tmp`;
        writeFileSync(temp, bytes, { flag: 'wx' });
        renameSync(temp, target);
        result.copied.push(rel);
      }
      if (result.copied.length) stamped.add(diff.namespace);
      const record = records.get(diff.namespace);
      if (found.url && record && !recordArtifactId(record.artifact)) rename.set(diff.namespace, found.url);
    }
    results.push(result);
  }
  if (stamped.size || rename.size) {
    stamp(project, indexFile, stamped, rename, now);
    for (const r of results) if (stamped.has(r.namespace)) r.copiedAt = now;
  }
  return results;
}

/** A record's address from an artifact id (for resolvers that know the id). */
export const systemUrl = (id: string): string => artifactUrl(id);
