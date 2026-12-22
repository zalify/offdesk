/**
 * A film's other versions. The first version is the film itself (`film/script`, `modules/*`); each other one has a
 * record `versions/<id>` (`{"v":1,"name","n"}`), its code in `version-modules/<id>.<module>` and the page's records of
 * hand edits in `version-edits/<id>.<record>`. The title and the uploads in `assets/` are common to all. `film/first`
 * holds the first version's own name and, once another version took its place, that version's old id. Pure: the
 * documents come in and go out as path → data maps.
 */

import { isPlainObject, parseJsonRecord, storeBytes, type JsonObject } from './json.ts';
import { MAX_CHAPTER_LABEL_CHARS, MAX_MODULES, collectionBudget } from './limits.ts';
import { storeWriteRefusal } from './store-budget.ts';
import {
  ASSETS_COLLECTION,
  CLIP_MUSIC_MODULE,
  FETCHED_FONTS_MODULE,
  FILM_COLLECTION,
  FILM_META_PATH,
  FILM_SCRIPT_PATH,
  MODULES_COLLECTION,
  SCENES_MODULE,
  VERSIONS_COLLECTION,
  VERSION_EDITS_COLLECTION,
  VERSION_MODULES_COLLECTION,
  isPageOnlyRecord,
  modulePartOf,
} from './names.ts';
import { missingScenes, parseScenesFile } from './scenes-file.ts';
import { VERSION_SETTINGS } from './settings.ts';
import { FILM_COVER_PATH } from './cover.ts';
import { isFirstLooksModule } from './first-looks.ts';

export type FilmDocumentMap = ReadonlyMap<string, JsonObject>;

/** The id of a version other than the first: a lower-case letter, then up to 15 lower-case letters and digits. */
export const VERSION_ID_PATTERN = /^[a-z][a-z0-9]{0,15}$/;
/** The script every other version plays. */
export const VERSION_SCRIPT = 'window.CUT = kit.scenes();';
/** `film/versions`: set while the film has other versions. */
export const FILM_VERSIONS_PATH = `${FILM_COLLECTION}/versions`;
/** `film/first`: the first version's name, and `was`, the id it had while it was another version. */
export const FILM_FIRST_PATH = `${FILM_COLLECTION}/first`;
/** A copy's `vary` when the version it varies is the first. */
export const FIRST_VARY = 'first';
/** A copy's `vary` once the version it varied is gone. */
export const GONE_VARY = 'gone';
/** The page reads this many documents of each version collection, by id; a collection that holds as many is cut short. */
export const VERSIONS_CUT_AT = 1000;
/** A version may not be made while the version modules number more than this. */
export const MAX_VERSION_MODULE_COUNT = 900;
/** The page shows this many versions besides the first at most. */
export const MAX_VERSION_RECORDS = 32;
/** How many versions a film may have, the first counted, unless a setting says otherwise. */
export const DEFAULT_MOST_VERSIONS: number = VERSION_SETTINGS.most;
export const MIN_MOST_VERSIONS = 2;
export const MAX_MOST_VERSIONS = 32;
/** Code or edits of a version that has no record are dropped this long after the page first sees them. */
export const ORPHAN_VERSION_WAIT_MS = 30_000;

export const isVersionId = (value: unknown): value is string => typeof value === 'string' && VERSION_ID_PATTERN.test(value);

/** How many versions a film may have, the setting clamped to 2…32. */
export function mostVersions(setting: unknown): number {
  if (typeof setting !== 'number' || !Number.isFinite(setting)) return DEFAULT_MOST_VERSIONS;
  return Math.min(MAX_MOST_VERSIONS, Math.max(MIN_MOST_VERSIONS, Math.round(setting)));
}

/** A version's name as shown: hidden characters as spaces, runs of space as one, trimmed, 48 characters at most. */
export function cleanVersionName(name: unknown): string {
  if (typeof name !== 'string') return '';
  const flat = name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(flat).slice(0, MAX_CHAPTER_LABEL_CHARS).join('').trim();
}

/** A page is stored on each of its versions so removing the last one removes the page. */
export interface VersionPage {
  id: string;
  name: string;
  n: number;
}

export interface VersionRecord {
  page?: VersionPage;
  id: string;
  name: string;
  /** Orders the strip: below 0 stands before the first version, from 2 after it. */
  n: number;
  /** Started empty on the page, to be made later. */
  blank?: true;
  /** A copy made to be varied: the id of the version it copies, or {@link FIRST_VARY}. */
  vary?: string;
}

/** What `film/first` says of the first version. */
export interface FirstVersion {
  /** The opening page always contains the original. Only its title can be changed. */
  page?: string;
  name: string;
  /** The id it had as another version, before it became the first. */
  was?: string;
}

/** `film/first` as the page reads it: `null` when it says nothing. */
export function readFirstVersion(data: JsonObject | undefined): FirstVersion | null {
  if (data === undefined || data.v !== 1) return null;
  const name = cleanVersionName(data.name);
  const was = isVersionId(data.was) ? data.was : undefined;
  const page = cleanVersionName(data.page);
  if (!name && !was && !page) return null;
  return {name, ...(was ? {was} : {}), ...(page ? {page} : {})};
}

function readRecord(id: string, data: JsonObject): VersionRecord {
  const record: VersionRecord = { id, name: cleanVersionName(data.name), n: typeof data.n === 'number' && Number.isFinite(data.n) ? data.n : 0 };
  const page = data.page;
  if (isPlainObject(page) && isVersionId(page.id)) {
    record.page = {id:page.id, name:cleanVersionName(page.name), n:typeof page.n === 'number' && Number.isFinite(page.n) ? page.n : 1};
  }
  if (data.blank === true) record.blank = true;
  if (isVersionId(data.vary)) record.vary = data.vary;
  return record;
}

/** `<version id>.<module>` split at its first dot, or `null`. */
export function splitVersionDocId(docId: string): { version: string; name: string } | null {
  const match = /^([^.]+)\.(.*)$/s.exec(docId);
  if (match === null || !isVersionId(match[1])) return null;
  return { version: match[1]!, name: match[2]! };
}

const byRecord = (a: VersionRecord, b: VersionRecord): number => a.n - b.n || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The documents of one collection as the page reads them: by id, the first {@link VERSIONS_CUT_AT}. */
function readWindow(documents: FilmDocumentMap, collection: string): { entries: Array<[string, JsonObject]>; cut: boolean } {
  const prefix = `${collection}/`;
  const all: Array<[string, JsonObject]> = [];
  for (const [path, data] of documents) {
    if (!path.startsWith(prefix)) continue;
    const id = path.slice(prefix.length);
    if (id !== '' && !id.includes('/')) all.push([id, data]);
  }
  all.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return { entries: all.slice(0, VERSIONS_CUT_AT), cut: all.length >= VERSIONS_CUT_AT };
}

/** A record's text without its top-level `about` (the page's note to the agent, which a version's copy leaves out). */
export function withoutAbout(text: string): string {
  if (!text.includes('about')) return text;
  const parsed = parseJsonRecord(text, Number.MAX_SAFE_INTEGER);
  if (parsed === null || !Object.hasOwn(parsed, 'about')) return text;
  const { about: _about, ...rest } = parsed;
  return JSON.stringify(rest);
}

const isRecordModule = (name: string): boolean => isPageOnlyRecord(name) || isPageOnlyRecord(modulePartOf(name)?.base ?? '');

/** What the page knows of a film's other versions. */
export interface FilmVersions {
  /** In strip order (by `n`, then id), {@link MAX_VERSION_RECORDS} at most. */
  records: VersionRecord[];
  /** Each recorded version's module documents, by module name (records of hand edits left out). */
  modules: Map<string, Map<string, JsonObject>>;
  /** Each version's records of hand edits, by record name (`about` left out). */
  edits: Map<string, Map<string, JsonObject>>;
  /** A version collection holds {@link VERSIONS_CUT_AT} documents or more: the page reads only the first. */
  cut: boolean;
  /** More records than the page shows. */
  unread: boolean;
  /** Ids with code or edits but no record: what a deleted version left, or a version the agent is still recording. */
  strays: string[];
  /** Every id seen anywhere (records, code, edits): never given to a new version. */
  used: Set<string>;
  /** `film/versions` is set. */
  marked: boolean;
  /** What `film/first` says, if anything. */
  first: FirstVersion | null;
}

export function readFilmVersions(documents: FilmDocumentMap): FilmVersions {
  const records: VersionRecord[] = [];
  const recordWindow = readWindow(documents, VERSIONS_COLLECTION);
  const recorded = new Set<string>();
  let unparsed = false;
  for (const [id, data] of recordWindow.entries) {
    recorded.add(id);
    if (!isVersionId(id)) continue;
    // A record the page can't read still counts: nothing it writes may drop it.
    if (data.v !== 1) unparsed = true;
    else records.push(readRecord(id, data));
  }
  records.sort(byRecord);
  const unread = records.length > MAX_VERSION_RECORDS || unparsed;
  const first = readFirstVersion(documents.get(FILM_FIRST_PATH));
  records.splice(MAX_VERSION_RECORDS);
  const shown = new Set(records.map((record) => record.id));
  const used = new Set<string>([...recorded].filter(isVersionId));
  if (first?.was !== undefined) used.add(first.was);
  const modules = new Map<string, Map<string, JsonObject>>();
  const strays = new Set<string>();
  const moduleWindow = readWindow(documents, VERSION_MODULES_COLLECTION);
  for (const [docId, data] of moduleWindow.entries) {
    const at = splitVersionDocId(docId);
    if (at === null) continue;
    used.add(at.version);
    if (!recorded.has(at.version)) strays.add(at.version);
    if (isRecordModule(at.name) || isFirstLooksModule(at.name) || typeof data.text !== 'string' || !shown.has(at.version)) continue;
    const list = modules.get(at.version) ?? new Map<string, JsonObject>();
    list.set(at.name, data);
    modules.set(at.version, list);
  }
  const edits = new Map<string, Map<string, JsonObject>>();
  const editWindow = readWindow(documents, VERSION_EDITS_COLLECTION);
  for (const [docId, data] of editWindow.entries) {
    const at = splitVersionDocId(docId);
    if (at === null) continue;
    used.add(at.version);
    if (!recorded.has(at.version)) strays.add(at.version);
    if (at.name === CLIP_MUSIC_MODULE || !isPageOnlyRecord(at.name) || typeof data.text !== 'string') continue;
    const list = edits.get(at.version) ?? new Map<string, JsonObject>();
    list.set(at.name, { ...data, text: withoutAbout(data.text) });
    edits.set(at.version, list);
  }
  const cut = recordWindow.cut || moduleWindow.cut || editWindow.cut;
  return {
    records,
    modules,
    edits,
    cut,
    unread,
    strays: cut ? [] : [...strays].sort(),
    used,
    marked: documents.has(FILM_VERSIONS_PATH),
    first,
  };
}

const hasScenes = (names: Iterable<string>): boolean => {
  for (const name of names) if (name === SCENES_MODULE || modulePartOf(name)?.base === SCENES_MODULE) return true;
  return false;
};

/** A version's own module document as the film's would be: the version's mark `of` left out. */
function asFilmModule(data: JsonObject): JsonObject {
  const { of: _of, ...rest } = data;
  return rest;
}

/**
 * The documents version `id` plays, as the film's: `film/meta` and `assets/*` of the film, its own modules and records
 * of hand edits as `modules/*` (the film's fetched fonts when it has none of its own), and the fixed script once its
 * scenes are in. `null` (or an id with no record) is the film itself.
 */
export function versionFilmDocuments(documents: FilmDocumentMap, id: string | null, versions: FilmVersions = readFilmVersions(documents)): Map<string, JsonObject> {
  if (id === null || !versions.records.some((record) => record.id === id)) {
    const film = new Map<string, JsonObject>();
    for (const [path, data] of documents) if (isFilmPath(path)) film.set(path, data);
    return film;
  }
  const out = new Map<string, JsonObject>();
  for (const [path, data] of documents) if (path === FILM_META_PATH || path === `${MODULES_COLLECTION}/${CLIP_MUSIC_MODULE}` || path.startsWith(`${ASSETS_COLLECTION}/`)) out.set(path, data);
  const own = versions.modules.get(id) ?? new Map<string, JsonObject>();
  const edits = versions.edits.get(id) ?? new Map<string, JsonObject>();
  for (const [name, data] of edits) out.set(`${MODULES_COLLECTION}/${name}`, asFilmModule(data));
  if (!edits.has(FETCHED_FONTS_MODULE)) {
    const fonts = documents.get(`${MODULES_COLLECTION}/${FETCHED_FONTS_MODULE}`);
    if (fonts !== undefined) out.set(`${MODULES_COLLECTION}/${FETCHED_FONTS_MODULE}`, fonts);
  }
  for (const [name, data] of own) out.set(`${MODULES_COLLECTION}/${name}`, asFilmModule(data));
  if (hasScenes(own.keys())) out.set(FILM_SCRIPT_PATH, { code: VERSION_SCRIPT });
  return out;
}

const isFilmPath = (path: string): boolean =>
  (path.startsWith(`${FILM_COLLECTION}/`) && path !== FILM_VERSIONS_PATH && path !== FILM_FIRST_PATH && path !== FILM_COVER_PATH) || path.startsWith(`${MODULES_COLLECTION}/`) || path.startsWith(`${ASSETS_COLLECTION}/`);

/**
 * Where a write the page makes to version `id`'s film (`modules/<name>`, `film/meta`, `assets/<name>`) goes in the
 * store: a record of hand edits to `version-edits/<id>.<record>`, any other module to `version-modules/<id>.<module>`,
 * the title and uploads where they are. `null`: the version's script, which is fixed and never written.
 */
export function versionWritePath(id: string, path: string): string | null {
  if (path === FILM_SCRIPT_PATH) return null;
  if (!path.startsWith(`${MODULES_COLLECTION}/`) || path === `${MODULES_COLLECTION}/${CLIP_MUSIC_MODULE}`) return path;
  const name = path.slice(MODULES_COLLECTION.length + 1);
  return isPageOnlyRecord(name) ? `${VERSION_EDITS_COLLECTION}/${id}.${name}` : `${VERSION_MODULES_COLLECTION}/${id}.${name}`;
}

/** The writes the page's change to version `id`'s film makes in the store (`null` deletes). */
export function routeVersionWrites(id: string, changes: ReadonlyMap<string, JsonObject | null>): Map<string, JsonObject | null> {
  const routed: Array<[string, JsonObject | null]> = [...changes].flatMap(([path, data]): Array<[string, JsonObject | null]> => {
    const stored = versionWritePath(id, path);
    if (stored === null) return [];
    const kept = stored !== path && data !== null ? { ...data, of: id } : data;
    return [[stored, kept]];
  });
  const out = new Map(routed);
  return out;
}

/** Why a version can't be made now: `most` (as many as the film may have), `size` (the store is too full). */
export type VersionBlock = 'most' | 'size';

export function versionCreateBlock(documents: FilmDocumentMap, versions: FilmVersions, most: number): VersionBlock | null {
  if (versions.records.length + 1 >= most || versions.unread) return 'most';
  let count = 0;
  let bytes = 0;
  for (const [path, data] of documents)
    if (path.startsWith(`${VERSION_MODULES_COLLECTION}/`)) {
      count++;
      bytes += storeBytes(data);
    }
  // A new version copies the film's modules, so they count as if already among the versions'.
  let filmCount = 0;
  let filmBytes = 0;
  for (const [path, data] of documents)
    if (path.startsWith(`${MODULES_COLLECTION}/`)) {
      filmCount++;
      filmBytes += storeBytes(data);
    }
  return count + filmCount > MAX_VERSION_MODULE_COUNT || bytes + filmBytes > collectionBudget(VERSION_MODULES_COLLECTION) ? 'size' : null;
}

/** An id for a new version: `v` and six base-36 digits, never one used before. */
export function newVersionId(versions: Pick<FilmVersions, 'used' | 'records'>, random: () => number = Math.random): string {
  for (;;) {
    const id = `v${Math.floor(random() * 36 ** 6)
      .toString(36)
      .padStart(6, '0')}`;
    if (!versions.used.has(id) && !versions.records.some((record) => record.id === id)) return id;
  }
}

/** Why version `id` can't be copied: `files` (the store is read cut short), `older` (a film with its own script), `making` (no scenes yet). */
export type VersionSourceRefusal = 'files' | 'older' | 'making';

export interface VersionSource {
  modules: Map<string, JsonObject>;
  edits: Map<string, JsonObject>;
}

/** What a Duplicate of version `id` (`null`: the first) copies, or why it can't. */
export function versionSource(documents: FilmDocumentMap, versions: FilmVersions, id: string | null): VersionSource | VersionSourceRefusal {
  if (id === null) {
    const modules = new Map<string, JsonObject>();
    const edits = new Map<string, JsonObject>();
    for (const [path, data] of documents) {
      if (!path.startsWith(`${MODULES_COLLECTION}/`)) continue;
      const name = path.slice(MODULES_COLLECTION.length + 1);
      if (name === CLIP_MUSIC_MODULE || isFirstLooksModule(name)) continue;
      if (isPageOnlyRecord(name)) edits.set(name, typeof data.text === 'string' ? { ...data, text: withoutAbout(data.text) } : data);
      else if (!isRecordModule(name)) modules.set(name, data);
    }
    if (modules.size + edits.size > MAX_MODULES) return 'files';
    const script = documents.get(FILM_SCRIPT_PATH)?.code;
    const code = typeof script === 'string' ? script.trim() : '';
    if (code !== '' && code !== VERSION_SCRIPT) return 'older';
    return hasScenes(modules.keys()) ? { modules, edits } : 'making';
  }
  if (versions.cut) return 'files';
  const modules = versions.modules.get(id);
  if (!versions.records.some((record) => record.id === id) || modules === undefined || !hasScenes(modules.keys())) return 'making';
  return { modules: new Map([...modules].map(([name, data]) => [name, asFilmModule(data)])), edits: new Map(versions.edits.get(id) ?? []) };
}

/** The documents of a new version `id` named `name`, copied from `source`, placed after the others; `film/versions` set. */
export function addVersionWrites(versions: FilmVersions, id: string, name: string, source: VersionSource, page?: VersionPage): Map<string, JsonObject> {
  const n = Math.max(1, ...versions.records.map((record) => record.n)) + 1;
  const out = new Map<string, JsonObject>();
  if (!versions.marked) out.set(FILM_VERSIONS_PATH, { v: 1 });
  for (const [module, data] of source.modules) out.set(`${VERSION_MODULES_COLLECTION}/${id}.${module}`, { ...data, of: id });
  for (const [record, data] of source.edits) out.set(`${VERSION_EDITS_COLLECTION}/${id}.${record}`, { ...data, of: id });
  out.set(`${VERSIONS_COLLECTION}/${id}`, { v: 1, name: cleanVersionName(name), n, ...(page ? { page } : {}) });
  return out;
}

/** Every stored document of version `id`: its record, code and records of hand edits. */
export function versionDocuments(documents: FilmDocumentMap, id: string): Map<string, JsonObject> {
  const out = new Map<string, JsonObject>();
  const record = `${VERSIONS_COLLECTION}/${id}`;
  for (const [path, data] of documents)
    if (path === record || path.startsWith(`${VERSION_MODULES_COLLECTION}/${id}.`) || path.startsWith(`${VERSION_EDITS_COLLECTION}/${id}.`)) out.set(path, data);
  return out;
}

/** Deleting version `id`: its documents gone, and `film/versions` with them when no other version is left. */
export function deleteVersionWrites(documents: FilmDocumentMap, versions: FilmVersions, id: string): Map<string, null> {
  const out = new Map<string, null>();
  for (const path of versionDocuments(documents, id).keys()) out.set(path, null);
  if (versions.marked && !versions.records.some((record) => record.id !== id)) out.set(FILM_VERSIONS_PATH, null);
  return out;
}

/**
 * Renaming version `id` (`null`: the first, in `film/first`): its record with the new name, no longer a copy waiting to
 * be varied; `null` when it has no record or the name is empty.
 */
export function renameVersionWrite(documents: FilmDocumentMap, id: string | null, name: string): [string, JsonObject] | null {
  const clean = cleanVersionName(name);
  if (clean === '') return null;
  if (id === null) {
    const first = readFirstVersion(documents.get(FILM_FIRST_PATH));
    return [FILM_FIRST_PATH, { v: 1, name: clean, ...(first?.page ? { page: first.page } : {}), ...(first?.was !== undefined ? { was: first.was } : {}) }];
  }
  const path = `${VERSIONS_COLLECTION}/${id}`;
  const record = documents.get(path);
  if (record === undefined) return null;
  const { vary: _vary, ...rest } = record;
  return [path, { ...rest, name: clean }];
}

/** The stores' writes that drop versions with no record (`ids`), once they have waited long enough. */
export function dropStrayWrites(documents: FilmDocumentMap, ids: readonly string[]): Map<string, null> {
  const out = new Map<string, null>();
  for (const id of ids) for (const path of versionDocuments(documents, id).keys()) out.set(path, null);
  return out;
}

/** The record named `Copy of …` a Duplicate gets. */
export const copyName = (name: string): string => cleanVersionName(`Copy of ${name}`);

/** Whether a store write would be refused (a document over the size, or a collection grown past its budget); the reason. */
export function versionWriteRefusal(documents: FilmDocumentMap, changes: ReadonlyMap<string, JsonObject | null>): string | null {
  for (const [path, data] of changes) if (data !== null && !isPlainObject(data)) return `${path} is not a document`;
  return storeWriteRefusal(documents, changes);
}

/** The strip's order: versions numbered below 0, the first (`null`), then the rest. */
export function versionOrder(versions: Pick<FilmVersions, 'records'>): Array<string | null> {
  const before: string[] = [];
  const after: string[] = [];
  for (const { id, n } of versions.records) (n < 0 ? before : after).push(id);
  return [...before, null, ...after];
}

/** Where version `id` counts when the page names it to the agent: the first is 1, the others follow by their `n`. */
export function versionPlace(versions: Pick<FilmVersions, 'records'>, id: string | null): number {
  if (id === null) return 1;
  const at = versions.records.findIndex((record) => record.id === id);
  return at < 0 ? 1 : at + 2;
}

/** The records' writes that put them in `order` (one `null` for the first): `n` counts from the first, either way. */
function orderWrites(documents: FilmDocumentMap, records: readonly VersionRecord[], order: ReadonlyArray<string | null>): Map<string, JsonObject> {
  const out = new Map<string, JsonObject>();
  const firstAt = order.indexOf(null);
  order.forEach((id, at) => {
    if (id === null) return;
    const n = at < firstAt ? at - firstAt : at - firstAt + 1;
    const record = records.find((one) => one.id === id);
    const path = `${VERSIONS_COLLECTION}/${id}`;
    const stored = documents.get(path);
    if (record !== undefined && stored !== undefined && record.n !== n) out.set(path, { ...stored, n });
  });
  return out;
}

/** Moving version `id` (`null`: the first) before `before` (`undefined`: to the end): the records whose `n` changes. */
export function moveVersionWrites(documents: FilmDocumentMap, versions: FilmVersions, id: string | null, before?: string | null): Map<string, JsonObject> {
  const order = versionOrder(versions);
  if (!order.includes(id) || id === before) return new Map();
  const next = order.filter((one) => one !== id);
  const at = before === undefined ? -1 : next.indexOf(before);
  next.splice(at < 0 ? next.length : at, 0, id);
  return orderWrites(documents, versions.records, next);
}

/** An empty version `id` after the others, for the agent (or the person) to make: no code yet. */
export function blankVersionWrites(versions: FilmVersions, id: string, page?: VersionPage): Map<string, JsonObject> {
  const n = Math.max(1, ...versions.records.map((record) => record.n)) + 1;
  const out = new Map<string, JsonObject>();
  if (!versions.marked) out.set(FILM_VERSIONS_PATH, { v: 1 });
  out.set(`${VERSIONS_COLLECTION}/${id}`, { v: 1, name: '', n, blank: true, ...(page ? { page } : {}) });
  return out;
}

/** A version started empty that has no scenes yet. */
export function isBlankVersion(versions: FilmVersions, id: string): boolean {
  return versions.records.some((record) => record.id === id && record.blank === true) && !hasScenes(versions.modules.get(id)?.keys() ?? []);
}

/** How many copies wait to be varied from version `of` (`null`: the first). */
export const variationCount = (versions: Pick<FilmVersions, 'records'>, of: string | null): number =>
  versions.records.filter((record) => record.vary === (of ?? FIRST_VARY)).length;

/**
 * Copies of version `of` (`null`: the first) for the agent to vary, one per id, placed right after it and named by
 * `names`; each record's `vary` names `of`.
 */
export function variationWrites(
  documents: FilmDocumentMap,
  versions: FilmVersions,
  of: string | null,
  source: VersionSource,
  copies: ReadonlyArray<{ id: string; name: string }>,
): Map<string, JsonObject> {
  const out = new Map<string, JsonObject>();
  if (!versions.marked) out.set(FILM_VERSIONS_PATH, { v: 1 });
  const order = versionOrder(versions);
  const at = order.indexOf(of);
  const next = [...order.slice(0, at + 1), ...copies.map((copy) => copy.id), ...order.slice(at + 1)];
  const firstAt = next.indexOf(null);
  for (const [path, data] of orderWrites(documents, versions.records, next)) out.set(path, data);
  const page = versions.records.find((r) => r.id === of)?.page;
  copies.forEach((copy) => {
    const place = next.indexOf(copy.id);
    const n = place < firstAt ? place - firstAt : place - firstAt + 1;
    for (const [module, data] of source.modules) out.set(`${VERSION_MODULES_COLLECTION}/${copy.id}.${module}`, { ...data, of: copy.id });
    for (const [record, data] of source.edits) out.set(`${VERSION_EDITS_COLLECTION}/${copy.id}.${record}`, { ...data, of: copy.id });
    out.set(`${VERSIONS_COLLECTION}/${copy.id}`, { v: 1, name: cleanVersionName(copy.name), n, vary: of ?? FIRST_VARY, ...(page ? { page } : {}) });
  });
  return out;
}

/** Version `id` has its scenes, every one of them written. */
function versionComplete(modules: ReadonlyMap<string, JsonObject> | undefined): boolean {
  if (modules === undefined || !hasScenes(modules.keys())) return false;
  const scenes = parseScenesFile(modules.get(SCENES_MODULE)?.text);
  return scenes.ok && missingScenes(scenes.file, new Set(modules.keys())).length === 0;
}

/**
 * The version that becomes the first when the first is deleted: the nearest whole one after it in the strip (else
 * before it), a version made by the agent before a copy still to be varied. `null`: none can.
 */
export function versionToPromote(versions: FilmVersions): string | null {
  if (versions.cut) return null;
  const order = versionOrder({ records: versions.records.filter((record) => !record.page) });
  const at = order.indexOf(null);
  const whole = [...order.slice(at + 1), ...order.slice(0, at).reverse()].filter((id): id is string => id !== null && versionComplete(versions.modules.get(id)));
  return whole.find((id) => !versions.records.some((record) => record.id === id && record.vary !== undefined)) ?? whole[0] ?? null;
}

/**
 * Deleting the first version: version `id`'s code and hand edits become the film's (the film's fetched fonts kept when
 * it has none), its own documents go, `film/first` names it, and copies waiting to vary the old first are left with
 * nothing to vary. `null`: it can't take the first's place.
 */
export function promoteVersionWrites(documents: FilmDocumentMap, versions: FilmVersions, id: string): Map<string, JsonObject | null> | null {
  const record = versions.records.find((one) => one.id === id);
  const modules = versions.modules.get(id);
  if (record === undefined || record.page || versions.cut || modules === undefined || !hasScenes(modules.keys())) return null;
  const edits = versions.edits.get(id) ?? new Map<string, JsonObject>();
  const out = new Map<string, JsonObject | null>();
  for (const path of documents.keys()) if (path.startsWith(`${MODULES_COLLECTION}/`) && path !== `${MODULES_COLLECTION}/${CLIP_MUSIC_MODULE}`) out.set(path, null);
  const fonts = `${MODULES_COLLECTION}/${FETCHED_FONTS_MODULE}`;
  if (!edits.has(FETCHED_FONTS_MODULE) && documents.has(fonts)) out.delete(fonts);
  for (const [name, data] of edits) out.set(`${MODULES_COLLECTION}/${name}`, asFilmModule(data));
  for (const [name, data] of modules) out.set(`${MODULES_COLLECTION}/${name}`, asFilmModule(data));
  out.set(FILM_SCRIPT_PATH, { ...documents.get(FILM_SCRIPT_PATH), code: VERSION_SCRIPT });
  for (const path of versionDocuments(documents, id).keys()) out.set(path, null);
  out.set(FILM_FIRST_PATH, { v: 1, name: record.name, was: id, ...(versions.first?.page ? { page: versions.first.page } : {}) });
  const rest = versions.records.filter((one) => one.id !== id);
  const order = versionOrder(versions)
    .filter((one) => one !== null)
    .map((one) => (one === id ? null : one));
  for (const [path, data] of orderWrites(documents, rest, order)) out.set(path, data);
  for (const one of rest) {
    if (one.vary !== FIRST_VARY && one.vary !== id) continue;
    const path = `${VERSIONS_COLLECTION}/${one.id}`;
    const stored = out.get(path) ?? documents.get(path);
    if (stored) out.set(path, { ...stored, vary: one.vary === FIRST_VARY ? GONE_VARY : FIRST_VARY });
  }
  if (rest.length === 0 && !versions.unread && versions.marked) out.set(FILM_VERSIONS_PATH, null);
  return out;
}
