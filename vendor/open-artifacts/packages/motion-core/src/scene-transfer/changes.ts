import type { Film, FilmModule } from '../index.ts';
import { splitModule } from '../film/split.ts';
import { isPlainObject, parseJsonRecord, type JsonObject } from '../json.ts';
import { MAX_ASSETS, MAX_FILM_SECONDS, MAX_MODULES, MAX_SCENES } from '../limits.ts';
import {
  type AssetMime,
  HAND_TITLES_MODULE,
  LAID_MODULE,
  RECUT_MODULE,
  RETOUCHED_MODULE,
  SCENES_MODULE,
  TUNED_MODULE,
  assetDocumentPath,
  moduleDocumentPath,
  sceneModuleName,
  FILM_SCRIPT_PATH,
  FILM_META_PATH,
  modulePartOf,
  LOCAL_VIDEO_REF_PATTERN,
} from '../names.ts';
import { MAX_RECUT_SCENES, MAX_SPLIT_SCENES, parseRecutRecord, type RecutRecord } from '../records/recut.ts';
import { sourcePieces } from '../records/recut-trims.ts';
import { placedSceneIds, setSceneOrder } from '../records/scene-order.ts';
import { newLaidId } from '../records/laid.ts';
import { FILM_PROMPT } from '../scenes-file.ts';
import {
  asList,
  digest,
  groupOf,
  mapFonts,
  moduleText,
  sceneOrigin,
  sceneStamp,
  withinGroup,
  type ScenePacket,
  type TransferFile,
  type TransferFault,
} from './packet.ts';

export type SceneWrites = Map<string, JsonObject | null>;
export interface TransferPlan {
  id: string;
  group: string;
  same: boolean;
  assets: Map<string, string>;
  uploads: { name: string; file: TransferFile }[];
}
function pieces(scenes: readonly JsonObject[], record: RecutRecord) {
  return sourcePieces(
    scenes.map((s) => ({ id: String(s.id), dur: Number(s.dur) })),
    record,
  );
}

// The file enumerates complete scenes. A paste can be between any two pieces of the edit.
// Rewrite only placement keys, leaving other changes and any extra fields in the record intact.
function positionRows(rows: JsonObject[], source: string[], play: string[]): JsonObject[] {
  if (source.length !== play.length || new Set(source).size !== play.length || !play.every((id) => source.includes(id)))
    throw new Error('Scene list changed');
  const order = setSceneOrder({ scenes: [] }, source, play);
  if (!order.scenes.length && !rows.some((row) => row.place !== undefined)) return rows;
  const marks = new Map(order.scenes.flatMap((row) => (row.target.by === 'id' && row.place ? [[row.target.id, row.place] as const] : [])));
  const result: JsonObject[] = [];
  for (const row of rows) {
    const { place: _old, ...next } = row;
    if (typeof row.id === 'string' && marks.has(row.id)) {
      next.place = marks.get(row.id);
      marks.delete(row.id);
    }
    if (Object.keys(next).length > 1) result.push(next);
  }
  for (const [id, place] of marks) result.push({ id, place });
  if (result.length > MAX_RECUT_SCENES) throw new Error('No room for more scene positions');
  return result;
}

const vacant = (film: Film) => !film.modules.length && !film.script.trim();
export const containsScene = (film: Film, packet: ScenePacket) => sceneStamp(film, packet.key) === packet.sum;
export function transferCheck(film: Film, packet: ScenePacket, count = 0, played = 0): TransferFault | null {
  const scenes = vacant(film) ? [] : asList(film)?.scenes;
  if (!scenes || film.cut || (film.assets.some((a) => LOCAL_VIDEO_REF_PATTERN.test(a.ref)) && !containsScene(film, packet))) return 'list';
  if (scenes.length >= MAX_SCENES || pieces(scenes, parseRecutRecord(moduleText(film, RECUT_MODULE))).length >= MAX_SPLIT_SCENES)
    return 'scenes';
  const time = Number(isPlainObject(packet.cut.dur) ? packet.cut.dur.v : packet.entry.dur);
  if (scenes.reduce((sum, s) => sum + Number(s.dur), packet.entry.dur) > MAX_FILM_SECONDS || played + time > MAX_FILM_SECONDS) return 'length';
  if (film.assets.length + count > MAX_ASSETS || film.storedModules.length + 1 > MAX_MODULES) return 'files';
  return null;
}

function newSceneId(film: Film, base: string, random: () => number) {
  const taken = new Set(asList(film)?.scenes.map((s) => s.id));
  for (const row of parseRecutRecord(moduleText(film, RECUT_MODULE)).scenes) if (row.target.by === 'id') taken.add(row.target.id);
  const first = Math.floor(random() * 46656);
  for (let i = 0; i < 46656; i++) {
    const key = base.slice(0, 26) + '-c' + ((first + i) % 46656).toString(36).padStart(3, '0');
    if (!taken.has(key) && moduleText(film, sceneModuleName(key)) === undefined) return key;
  }
  throw new Error('No more scene names');
}

export type AssetMatch = (file: TransferFile, asset: { name: string; ref: string; mime: AssetMime }) => Promise<boolean>;
/** Reuse identical bytes, never a name alone. A repeated paste can share the dependency set of the first. */
export async function prepareTransfer(film: Film, packet: ScenePacket, match: AssetMatch, random = Math.random): Promise<TransferPlan> {
  const id = newSceneId(film, packet.id, random);
  const same = containsScene(film, packet);
  const assets = new Map<string, string>();
  const uploads: TransferPlan['uploads'] = [];
  if (same) return { id, group: '', same, assets, uploads };
  const roots = new Set(film.assets.map((a) => a.name.split('.')[0]));
  for (const file of packet.files) {
    let found = false;
    for (const candidate of film.assets) {
      if (file.mime !== candidate.mime || !(await match(file, candidate))) continue;
      assets.set(file.name, candidate.name);
      found = true;
      break;
    }
    if (found) continue;
    let name = file.name;
    for (let i = 2; roots.has(name.split('.')[0]); i++) {
      const stem = (file.name.split('.')[0] ?? 'file').slice(0, 40);
      const extension = file.name.match(/\.[^.]{1,12}$/)?.[0] ?? '';
      name = stem + '-' + i + extension;
    }
    roots.add(name.split('.')[0]);
    assets.set(file.name, name);
    uploads.push({ name, file });
  }
  const group = digest([
    ...packet.set.flatMap((m) => [m.name, m.text]),
    ...packet.files.flatMap((f) => [f.name, f.data, assets.get(f.name) ?? '']),
  ]);
  return { id, group, same, assets, uploads };
}

function modulesToWrites(film: Film, modules: Map<string, FilmModule | null>) {
  const out: SceneWrites = new Map();
  const remove = new Set<string>();
  for (const old of film.storedModules) {
    const root = modulePartOf(old.name)?.base ?? old.name;
    if (modules.has(root)) remove.add(old.name);
  }
  for (const [name, mod] of modules) {
    if (!mod) continue;
    const docs = splitModule(mod.name, mod.kind, mod.text);
    if (!docs) return null;
    for (const item of docs) {
      remove.delete(item.name);
      out.set(moduleDocumentPath(item.name), { ...item.document });
    }
  }
  for (const name of remove) out.set(moduleDocumentPath(name), null);
  const existing = new Set(film.storedModules.map((m) => m.name));
  for (const [path, value] of out) {
    const name = path.slice('modules/'.length);
    if (value) existing.add(name);
    else existing.delete(name);
  }
  return existing.size <= MAX_MODULES ? out : null;
}
type ModuleEdits = Map<string, FilmModule | null>;
function change(edits: ModuleEdits, name: string, text: unknown) {
  edits.set(name, { name, kind: 'json', text: JSON.stringify(text) });
}
function modifyRows(film: Film, edits: ModuleEdits, name: string, key: string, update: (rows: JsonObject[]) => JsonObject[]) {
  const prev = moduleText(film, name);
  const record = prev === undefined ? ({ v: 1 } as JsonObject) : parseJsonRecord(prev);
  if (!record || record.v !== 1) throw new Error('Unreadable record ' + name);
  const rows = record[key];
  const list = Array.isArray(rows) ? rows.filter(isPlainObject) : [];
  const next = update(list);
  if (next === list || JSON.stringify(next) === JSON.stringify(list)) return;
  if (next.length === 0 && !Object.keys(record).some((k) => k !== key && k !== 'v' && k !== 'about')) edits.set(name, null);
  else change(edits, name, { ...record, [key]: next });
}
const records = [
  [TUNED_MODULE, 'values', 'tuned'],
  [RETOUCHED_MODULE, 'layers', 'looks'],
  [HAND_TITLES_MODULE, 'titles', 'titles'],
  [LAID_MODULE, 'items', 'laid'],
] as const;

function transferEdits(film: Film, edits: ModuleEdits, planned: TransferPlan, packet: ScenePacket) {
  const { id, assets, same } = planned;
  for (const [name, field, source] of records) {
    const data = parseJsonRecord(packet[source])?.[field];
    if (!Array.isArray(data) || !data.length) continue;
    modifyRows(film, edits, name, field, (rows) => {
      const result = rows.slice();
      const used = new Set(rows.map((item) => String(item.id)));
      for (const item of data.filter(isPlainObject)) {
        if (source === 'looks') {
          if (typeof item.id === 'string' && item.id.startsWith(packet.key + ':'))
            result.push({ ...item, id: id + item.id.slice(packet.key.length) });
          continue;
        }
        if (item.scene !== packet.key) continue;
        const copy: JsonObject = { ...item, scene: id };
        if (source === 'titles' || source === 'laid') {
          const key = newLaidId(used);
          used.add(key);
          copy.id = key;
          if (source === 'laid' && item.kind !== 'shape') {
            if (item.kind !== 'photo') continue;
            const original = packet.files.find((f) => (f.was ?? f.name) === item.asset);
            const mapped = same ? item.asset : original ? assets.get(original.name) : undefined;
            if (!mapped) continue;
            copy.asset = mapped;
          }
        }
        result.push(copy);
      }
      return result;
    });
  }
}

export function pasteTransfer(
  film: Film,
  packet: ScenePacket,
  planned: TransferPlan,
  after: string | null,
  refs: ReadonlyMap<string, string>,
  title: string,
): SceneWrites | TransferFault {
  const { id, group, same, assets, uploads } = planned;
  const issue = transferCheck(film, packet, uploads.length);
  if (issue) return issue;
  if (
    same !== containsScene(film, packet) ||
    moduleText(film, sceneModuleName(id)) !== undefined ||
    uploads.some((x) => !refs.has(x.name) || film.assets.some((a) => a.name === x.name))
  )
    return 'changed';
  const edits: ModuleEdits = new Map();
  const schema = parseJsonRecord(packet.set.find((m) => m.name === SCENES_MODULE)?.text);
  if (!schema) return 'format';
  const fonts = mapFonts(schema.fonts, (name) => assets.get(name) ?? name);
  const { width, height, fps, lang, background } = schema;
  const fresh = vacant(film);
  const list = fresh
    ? { v: 1, stage: 'final', prompt: FILM_PROMPT, width, height, fps, lang, background, fonts, scenes: [] as JsonObject[] }
    : asList(film);
  if (!list || list.scenes.some((s) => s.id === id)) return 'list';
  const recut = parseRecutRecord(moduleText(film, RECUT_MODULE));
  const before = pieces(list.scenes, recut);
  const selected = before.find((p) => p.id === after);
  if ((after !== null && !selected) || before.some((p) => p.id === id)) return 'changed';
  const anchor = list.scenes.findIndex((s) => s.id === (selected?.piece?.of ?? after));
  const scenes = list.scenes.slice();
  scenes.splice(anchor < 0 ? scenes.length : anchor + 1, 0, { ...packet.entry, id });
  change(edits, SCENES_MODULE, { ...list, scenes });
  const primary = same ? (moduleText(film, sceneModuleName(packet.key)) ?? packet.code) : packet.code;
  const code = same && sceneOrigin(primary) ? primary : `kit.from('${group}', '${packet.id}');\n${primary}`;
  const module = sceneModuleName(id);
  edits.set(module, { name: module, kind: 'js', text: code });
  if (!same)
    for (const source of packet.set) {
      if (fresh && source.name === 'base.css') edits.set(source.name, source);
      const name = withinGroup(group, source.name);
      const text = source.name === SCENES_MODULE ? JSON.stringify({ ...schema, fonts, assets: Object.fromEntries(assets) }) : source.text;
      const existing = moduleText(film, name);
      if (existing !== undefined && existing !== text) return 'changed';
      if (existing === undefined) edits.set(name, { ...source, name, text });
    }
  try {
    const play = placedSceneIds(
      before.map((p) => p.id),
      recut,
    );
    play.splice(after === null ? play.length : play.indexOf(after) + 1, 0, id);
    const source = pieces(scenes, recut).map((p) => p.id);
    modifyRows(film, edits, RECUT_MODULE, 'scenes', (rows) =>
      positionRows(Object.keys(packet.cut).length ? [...rows, { ...packet.cut, id }] : rows, source, play),
    );
    transferEdits(film, edits, planned, packet);
  } catch {
    return 'format';
  }
  const updates = modulesToWrites(film, edits);
  if (!updates) return 'files';
  if (fresh) updates.set(FILM_SCRIPT_PATH, { code: 'window.CUT = kit.scenes();' });
  if (!film.meta) updates.set(FILM_META_PATH, { v: 1, title, updatedAt: '' });
  for (const { name, file } of uploads) {
    const { mime, w, h } = file;
    updates.set(assetDocumentPath(name), { ref: refs.get(name), mime, ...(w && h ? { w, h } : {}) });
  }
  return updates;
}

/** Remove a copy. Its dependencies live for as long as another scene uses the same set. */
export function removeTransfer(film: Film, id: string): SceneWrites | null {
  const name = sceneModuleName(id);
  const source = sceneOrigin(moduleText(film, name) ?? '');
  const list = asList(film);
  if (!source || !list || list.scenes.length <= 1 || !list.scenes.some((s) => s.id === id)) return null;
  const edits: ModuleEdits = new Map([[name, null]]);
  const rest = list.scenes.filter((s) => s.id !== id);
  change(edits, SCENES_MODULE, { ...list, scenes: rest });
  const used = rest.some((s) => sceneOrigin(moduleText(film, sceneModuleName(String(s.id))) ?? '')?.group === source.group);
  if (source.group && !used) for (const mod of film.modules) if (groupOf(mod.name) === source.group) edits.set(mod.name, null);
  try {
    for (const [file, field, what] of records)
      modifyRows(film, edits, file, field, (rows) =>
        rows.filter((row) => (what === 'looks' ? !String(row.id).startsWith(id + ':') : row.scene !== id)),
      );
    const recut = parseRecutRecord(moduleText(film, RECUT_MODULE));
    const source = pieces(rest, recut).map((p) => p.id);
    const play = placedSceneIds(
      pieces(list.scenes, recut).map((p) => p.id),
      recut,
    ).filter((key) => source.includes(key));
    modifyRows(film, edits, RECUT_MODULE, 'scenes', (rows) =>
      positionRows(
        rows.filter((row) => row.id !== id && (!isPlainObject(row.split) || row.split.of !== id)),
        source,
        play,
      ),
    );
  } catch {
    return null;
  }
  return modulesToWrites(film, edits);
}
