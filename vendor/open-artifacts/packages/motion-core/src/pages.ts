import { SCENES_MODULE, VERSIONS_COLLECTION } from './names.ts';
import {
  FILM_FIRST_PATH,
  FILM_VERSIONS_PATH,
  MAX_VERSION_MODULE_COUNT,
  addVersionWrites,
  blankVersionWrites,
  cleanVersionName,
  readFilmVersions,
  versionDocuments,
  versionOrder,
  versionSource,
  versionWriteRefusal,
  type FilmDocumentMap,
  type FilmVersions,
  type VersionPage,
  type VersionSourceRefusal,
} from './versions.ts';
import type { JsonObject } from './json.ts';

type Id = string | null;
export interface FilmPage {
  id: Id;
  name: string;
  versions: Id[];
  /** The original on the first page, otherwise prefer a version that has a scene list. */
  open: Id;
}

export const pageOf = (versions: FilmVersions, id: Id) => versions.records.find((r) => r.id === id)?.page;
function defaultVersion(versions: FilmVersions, order: Id[]): Id {
  if (order.includes(null)) return null;
  return order.find((id) => id !== null && versions.modules.get(id)?.has(SCENES_MODULE)) ?? order[0] ?? null;
}
export function filmPages(versions: FilmVersions): FilmPage[] {
  const pages = new Map<Id, VersionPage>();
  for (const { page } of versions.records) if (page && !pages.has(page.id)) pages.set(page.id, page);
  const order = versionOrder(versions);
  const collect = (id: Id, name: string): FilmPage => {
    const members = order.filter((key) => (pageOf(versions, key)?.id ?? null) === id);
    return { id, name, versions: members, open: defaultVersion(versions, members) };
  };
  const sorted = [...pages.values()].sort((a, b) => a.n - b.n || (a.id < b.id ? -1 : 1));
  const asPage = (p: VersionPage) => collect(p.id, p.name);
  return [
    ...sorted.filter((p) => p.n < 0).map(asPage),
    collect(null, versions.first?.page ?? ''),
    ...sorted.filter((p) => p.n >= 0).map(asPage),
  ];
}
export function pageForVersion(versions: FilmVersions, version: Id) {
  return filmPages(versions).find((p) => p.versions.includes(version)) ?? filmPages(versions).find((p) => p.id === null)!;
}
export function versionAfterRemoval(versions: FilmVersions, gone: readonly string[]) {
  const pages = filmPages(versions);
  const i = pages.findIndex((p) => p.versions.includes(gone[0] ?? null));
  const rest = pages[i]?.versions.filter((id) => id === null || !gone.includes(id));
  if (rest?.length) return defaultVersion(versions, rest);
  return (pages[i - 1] ?? pages[i + 1])?.open ?? null;
}

type Writes = Map<string, JsonObject | null>;
const path = (id: string) => VERSIONS_COLLECTION + '/' + id;
function updatePages(documents: FilmDocumentMap, versions: FilmVersions, adjust: (page: VersionPage) => Partial<VersionPage> | null): Writes {
  const writes: Writes = new Map();
  const seen = new Map<string, VersionPage>();
  for (const record of versions.records) {
    const page = record.page,
      stored = documents.get(path(record.id));
    if (!page || !stored) continue;
    const original = seen.get(page.id) ?? page;
    seen.set(page.id, original);
    const patch = adjust(original);
    if (!patch) continue;
    const next = { ...original, ...patch };
    if (next.n !== page.n || next.name !== page.name) writes.set(path(record.id), { ...stored, page: next });
  }
  return writes;
}
export function renamePageWrites(documents: FilmDocumentMap, id: Id, title: string): Writes {
  const name = cleanVersionName(title);
  if (!name) return new Map();
  if (id === null) return new Map([[FILM_FIRST_PATH, { v: 1, name: '', ...documents.get(FILM_FIRST_PATH), page: name }]]);
  return updatePages(documents, readFilmVersions(documents), (page) => (page.id === id ? { name } : null));
}
export function reorderPageWrites(documents: FilmDocumentMap, id: Id, index: number): Writes {
  const versions = readFilmVersions(documents);
  const order = filmPages(versions).map((p) => p.id);
  const from = order.indexOf(id);
  if (from < 0 || from === index || index < 0 || index >= order.length) return new Map();
  order.splice(index, 0, ...order.splice(from, 1));
  return updatePages(documents, versions, (p) => ({ n: order.indexOf(p.id) - order.indexOf(null) }));
}
export function deletePageWrites(documents: FilmDocumentMap, id: Id): Writes {
  const versions = readFilmVersions(documents);
  const out: Writes = new Map();
  if (!id || versions.cut || versions.unread) return out;
  const members = versions.records.filter((r) => r.page?.id === id);
  for (const record of members) for (const key of versionDocuments(documents, record.id).keys()) out.set(key, null);
  if (members.length && members.length === versions.records.length && versions.marked) out.set(FILM_VERSIONS_PATH, null);
  return out;
}

function nextId(prefix: string, taken: Set<string | null>, random: () => number) {
  const base = Math.floor(random() * 36 ** 6);
  for (let i = 0; ; i++) {
    const id = prefix + ((base + i) % 36 ** 6).toString(36).padStart(6, '0');
    if (!taken.has(id)) {
      taken.add(id);
      return id;
    }
  }
}
function freshPage(versions: FilmVersions, title: string, random: () => number): VersionPage {
  const current = versions.records.flatMap((r) => (r.page ? [r.page] : []));
  return {
    id: nextId('p', new Set(current.map((p) => p.id)), random),
    name: cleanVersionName(title),
    n: 1 + Math.max(0, ...current.map((p) => p.n)),
  };
}
export function sendVersionWrites(
  documents: FilmDocumentMap,
  version: string,
  destination: Id | { name: string },
  random = Math.random,
): Writes {
  const versions = readFilmVersions(documents);
  const entry = documents.get(path(version));
  const writes: Writes = new Map();
  if (!entry || !versions.records.some((r) => r.id === version)) return writes;
  const { page: _, ...rest } = entry;
  if (destination === null) writes.set(path(version), rest);
  else {
    const page =
      typeof destination === 'string'
        ? versions.records.find((r) => r.page?.id === destination)?.page
        : freshPage(versions, destination.name, random);
    if (page) writes.set(path(version), { ...rest, page });
  }
  return writes;
}

/** Build the whole change against a working copy. A failed duplication cannot leave a partial page. */
export function createPageWrites(
  documents: FilmDocumentMap,
  name: string,
  most: number,
  copy?: Id,
  random = Math.random,
): { writes: Writes; open: string; page: VersionPage } | VersionSourceRefusal | 'most' | 'size' {
  const before = readFilmVersions(documents);
  if (before.unread || before.cut) return 'files';
  const page = freshPage(before, name, random);
  const pages = filmPages(before);
  const index = pages.findIndex((p) => p.id === copy);
  const ids = copy === undefined ? [null] : (pages[index]?.versions ?? []);
  const used = new Set(before.used);
  const working = new Map(documents);
  const writes: Writes = new Map();
  const add = (changes: Writes) => {
    for (const [key, value] of changes) {
      if (value !== null) working.set(key, value);
      else working.delete(key);
      writes.set(key, value);
    }
  };
  let open: string | undefined;
  for (const id of ids) {
    const source = copy === undefined ? null : versionSource(documents, before, id);
    if (source === 'making') continue;
    if (typeof source === 'string') return source;
    const current = readFilmVersions(working);
    if (current.records.length + 1 >= most) return 'most';
    const key = nextId('v', used, random);
    const label = id === null ? before.first?.name : before.records.find((r) => r.id === id)?.name;
    add(source ? addVersionWrites(current, key, label ?? '', source, page) : blankVersionWrites(current, key, page));
    open ??= key;
  }
  if (!open) return 'making';
  if (index !== -1) add(reorderPageWrites(working, page.id, index + 1));
  const after = readFilmVersions(working);
  if (
    after.cut ||
    after.unread ||
    [...after.modules.values()].reduce((n, s) => n + s.size, 0) > MAX_VERSION_MODULE_COUNT ||
    versionWriteRefusal(documents, writes)
  )
    return 'size';
  return { writes, open, page: pageOf(after, open) ?? page };
}

export function pageLinkTarget(versions: FilmVersions, fragment: string): Id | undefined {
  const found = /^#(page|version)-([a-z][a-z0-9]{0,15})(?:-(?:watch|(?:watch-)?t\d{1,6}(?:\.\d{1,3})?))?$/.exec(fragment);
  if (!found) return undefined;
  const id = found[2]!;
  if (found[1] === 'version') return versions.records.find((r) => r.id === id)?.id;
  const page = id === 'first' ? null : id;
  return filmPages(versions).find((p) => p.id === page)?.open;
}
export const versionFragment = (id: Id, fragment: string) =>
  id === null ? fragment : '#version-' + id + (fragment ? '-' + fragment.slice(1) : '');
export function withinVersion(fragment: string) {
  return fragment.replace(/^#(?:page|version)-[a-z][a-z0-9]{0,15}-/, '#');
}
