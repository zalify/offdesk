import type { ClockPart } from '../clock.ts';
import type { FilmAsset, FilmModule } from '../documents.ts';
import { type Film, filmModule } from '../film/index.ts';
import { isPlainObject, isFiniteNumber, parseJsonRecord, utf8Bytes, type JsonObject } from '../json.ts';
import { MAX_ASSETS, MAX_MODULES, MAX_SCRIPT_CHARS, MAX_FILM_SECONDS } from '../limits.ts';
import {
  isFilmName,
  isSceneId,
  isModuleKind,
  isAssetMime,
  isUnsplitModule,
  sceneModuleName,
  SCENES_MODULE,
  RECUT_MODULE,
  HAND_TITLES_MODULE,
  TUNED_MODULE,
  LAID_MODULE,
  RETOUCHED_MODULE,
  REFACED_MODULE,
  type AssetMime,
} from '../names.ts';
import { isStillLaidKind, parseLaidRecord } from '../records/laid.ts';
import { parseHandTitles, serializeHandTitles } from '../records/hand-titles.ts';
import { parseRetouchedRecord, serializeRetouchedRecord } from '../records/retouched.ts';
import { readTuning, tuningText } from '../controls/tuning.ts';
import { FILM_PROMPT } from '../scenes-file.ts';

export const SCENE_BYTES = 8 * 1024 * 1024;
export const CLIPBOARD_FORMAT = 'motion-scene';
export interface TransferFile {
  name: string;
  was?: string;
  mime: AssetMime;
  data: string;
  w?: number;
  h?: number;
}
export interface ScenePacket {
  kind: typeof CLIPBOARD_FORMAT;
  v: 1;
  id: string;
  key: string;
  sum: string;
  entry: JsonObject & { dur: number; name: string };
  cut: JsonObject;
  code: string;
  set: FilmModule[];
  files: TransferFile[];
  looks: string | null;
  titles: string | null;
  tuned: string | null;
  laid: string | null;
}

export const groupOf = (name: string) => /^from-([a-f\d]{8})\./.exec(name)?.[1] ?? null;
export const withinGroup = (id: string, name: string) => (id ? `from-${id}.${name}` : name);
export function sceneOrigin(text: string) {
  const match = /^kit\.from\((['"])([\da-f]{8}|)\1,\s*(['"])([a-z][a-z0-9-]{0,31})\3\);?\r?\n?/.exec(text);
  return match ? { group: match[2] ?? '', id: match[4] ?? '', source: text.slice(match[0].length) } : null;
}
/** A film's generative drawings are keyed by its first local scene in filename order.
 * Keep the name, including the extension, across a transfer even when the scene is renamed. */
export function drawingKey(modules: Iterable<{ name: string; text: string }>): string {
  let first = '';
  for (const { name, text } of modules) {
    if (!name.startsWith('scene') || text.startsWith('kit.from(')) continue;
    if (!first || name < first) first = name;
  }
  return first;
}

const shared = /^(?:scenes\.json|base\.css|shared(?:-\d+-.+)?\.js)$/;
const reserved = /^(?:scene-|score(?:-\d+)?\.js$|narration\.js$|(?:look|plan|art)\.json$)/;
const reusable = (name: string) => !isUnsplitModule(name) && groupOf(name) === null && !reserved.test(name);

export function digest(values: Iterable<string>) {
  let h = 2166136261;
  for (const value of values) {
    for (let i = 0; i < value.length; i++) h = Math.imul(h ^ value.charCodeAt(i), 16777619);
    h = Math.imul(h ^ 255, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
export function moduleText(film: Film, name: string) {
  return filmModule(film, name)?.text;
}
export function asList(film: Film) {
  const rec = parseJsonRecord(moduleText(film, SCENES_MODULE));
  if (!rec || !Array.isArray(rec.scenes) || !rec.scenes.every(isPlainObject)) return null;
  return { ...rec, scenes: rec.scenes } as JsonObject & { scenes: JsonObject[] };
}

function fromGroup(film: Film, group: string) {
  return film.modules.flatMap((m) => {
    if (group && groupOf(m.name) !== group) return [];
    const name = m.name.slice(withinGroup(group, '').length);
    return reusable(name) ? [{ name, kind: m.kind, text: m.text }] : [];
  });
}
export function sceneStamp(film: Film, key: string) {
  const code = moduleText(film, sceneModuleName(key));
  if (!code) return null;
  const modules = fromGroup(film, sceneOrigin(code)?.group ?? '');
  const list = asList(film);
  return digest([
    code,
    drawingKey(film.modules),
    JSON.stringify([list?.width, list?.height, list?.background, list?.fonts]),
    ...film.assets.flatMap((a) => [a.name, a.mime, a.ref]),
    ...modules.filter((m) => m.name !== SCENES_MODULE).flatMap((m) => [m.name, m.text]),
  ]);
}

/** A name can be written in full, by its stem or as the prefix of a numbered series. */
function mentions(body: string, name: string) {
  const stem = name.split('.')[0] ?? name;
  if (body.includes(name)) return true;
  const prefix = /^[^_.-]+[-_]/.exec(stem)?.[0];
  return ['"', "'", '`'].some(
    (q) => body.includes(q + stem + q) || (!!prefix && (body.includes(q + prefix + q) || body.includes(q + prefix + '${'))),
  );
}

function dependencies(film: Film, group: string, source: string) {
  const pending = fromGroup(film, group);
  const set: FilmModule[] = [];
  let more = [source];
  while (more.length) {
    const linked = pending.filter((m) => !set.includes(m) && (shared.test(m.name) || more.some((text) => mentions(text, m.name))));
    more = linked.filter((m) => m.name !== SCENES_MODULE).map((m) => m.text);
    set.push(...linked);
  }
  return set;
}

export function mapFonts(fonts: unknown, rename: (name: string) => string) {
  if (!isPlainObject(fonts)) return {};
  return Object.fromEntries(
    Object.entries(fonts).map(([slot, face]) => {
      if (!isPlainObject(face) || !Array.isArray(face.files)) return [slot, face];
      const files = face.files.map((f) => (isPlainObject(f) && typeof f.file === 'string' ? { ...f, file: rename(f.file) } : f));
      return [slot, { ...face, files }];
    }),
  );
}

export type TransferFault = 'scene' | 'video' | 'big' | 'list' | 'scenes' | 'length' | 'files' | 'changed' | 'missing' | 'paste' | 'format';
export type SceneFileReader = (asset: FilmAsset) => Promise<{ data: string; bytes: number } | null>;
export async function packScene(film: Film, part: ClockPart, read?: SceneFileReader): Promise<ScenePacket | TransferFault> {
  const key = part.piece?.of ?? part.key;
  if (!key || !part.key) return 'scene';
  const entry = asList(film)?.scenes.find((s) => s.id === key);
  const text = moduleText(film, sceneModuleName(key));
  const stamp = sceneStamp(film, key);
  if (!entry || !text || typeof entry.dur !== 'number' || !stamp || film.cut) return 'scene';
  const origin = sceneOrigin(text),
    id = origin?.id ?? key,
    group = origin?.group ?? '',
    code = origin?.source ?? text;
  const set = dependencies(film, group, code);
  const record = set.find((m) => m.name === SCENES_MODULE);
  const manifest = parseJsonRecord(record?.text);
  if (!record || !manifest || !Array.isArray(manifest.scenes)) return 'scene';
  const aliases = new Map<string, string>();
  if (isPlainObject(manifest.assets))
    for (const [name, asset] of Object.entries(manifest.assets)) if (typeof asset === 'string') aliases.set(asset, name);
  const fonts = parseJsonRecord(moduleText(film, REFACED_MODULE))?.slots;
  const slots = mapFonts(
    { ...(isPlainObject(manifest.fonts) ? manifest.fonts : {}), ...(!group && isPlainObject(fonts) ? fonts : {}) },
    (name) => aliases.get(name) ?? name,
  );
  const { width, height, background, lang, fps } = manifest;
  const list = manifest.scenes.filter(isPlainObject).map(({ id, dur, enter }) => ({ id, dur, enter }));
  record.text = JSON.stringify({
    v: 1,
    prompt: FILM_PROMPT,
    stage: 'final',
    width,
    height,
    fps,
    background,
    lang,
    fonts: slots,
    scenes: list,
    things: group ? manifest.things : drawingKey(film.modules),
  });
  if (moduleText(film, withinGroup(group, 'narration.js')) !== undefined)
    set.push({ name: 'narration.js', kind: 'js', text: 'kit.narration(() => []);' });
  const from = (part.piece?.from ?? 0) + (part.trimFrom ?? 0);
  const rows = parseLaidRecord(moduleText(film, LAID_MODULE)).items.filter((i) => i.scene === key && isStillLaidKind(i.kind));
  const items = rows.flatMap((row) => {
    const at = part.piece ? ((row.at - from) * part.playDur) / part.filmDur : row.at;
    if (at < 0 || at >= part.playDur) return [];
    return [{ ...row, at, dur: Math.max(0.1, Math.min(part.playDur - at, row.dur)) }];
  });
  const files: TransferFile[] = [];
  let left = SCENE_BYTES;
  const used = film.assets
    .flatMap((asset) => {
      if (group && !aliases.has(asset.name) && !items.some((i) => i.asset === asset.name)) return [];
      const name = aliases.get(asset.name) ?? asset.name;
      const required = mentions(code, name) || record.text.includes(JSON.stringify(name)) || items.some((i) => i.asset === asset.name);
      if (!required && !set.some((m) => m !== record && mentions(m.text, name))) return [];
      return [{ name, asset, required }];
    })
    .sort((a, b) => Number(b.required) - Number(a.required));
  for (const { asset, name, required } of used) {
    if (asset.mime.startsWith('video/')) {
      if (required) return 'video';
      continue;
    }
    if (!read) continue;
    const file = await read(asset);
    if (!file || file.bytes > left) {
      if (required) return file ? 'big' : 'missing';
      continue;
    }
    left -= file.bytes;
    const { mime, w, h } = asset;
    files.push({ name, was: asset.name !== name ? asset.name : undefined, mime, w, h, data: file.data });
  }
  if (
    [code, ...set.map((m) => m.text)].some((s) => utf8Bytes(JSON.stringify(s)) > MAX_SCRIPT_CHARS - 200) ||
    set.some((m) => !isFilmName(withinGroup(stamp, m.name)))
  )
    return 'big';
  const scene = { ...entry };
  delete scene.id;
  if (part.key !== key) delete scene.enter;
  const cut: JsonObject = {};
  if (part.filmDur < entry.dur - 1e-6) cut.trim = { was: entry.dur, from, to: from + part.filmDur };
  if (Number(part.filmDur) !== part.playDur) cut.dur = { was: part.filmDur, v: part.playDur };
  const recut = parseJsonRecord(moduleText(film, RECUT_MODULE));
  if (Array.isArray(recut?.scenes)) {
    const override = recut.scenes.find((s) => isPlainObject(s) && s.id === part.key);
    if (isPlainObject(override) && isPlainObject(override.enter)) cut.enter = override.enter;
  }
  const { layers } = parseRetouchedRecord(moduleText(film, RETOUCHED_MODULE));
  return {
    v: 1,
    kind: CLIPBOARD_FORMAT,
    key,
    sum: stamp,
    id,
    code,
    entry: { ...scene, name: part.label, dur: entry.dur },
    cut,
    set,
    files,
    looks: serializeRetouchedRecord({ layers: layers.filter((l) => l.id.startsWith(key + ':')) }),
    titles: serializeHandTitles(parseHandTitles(moduleText(film, HAND_TITLES_MODULE)).filter((t) => t.scene === key)),
    tuned: tuningText(readTuning(moduleText(film, TUNED_MODULE)).filter((t) => t.scene === key)),
    laid: items.length ? JSON.stringify({ v: 1, items, mutes: [] }) : null,
  };
}

function validImport(m: unknown) {
  return (
    isPlainObject(m) &&
    isFilmName(m.name) &&
    isFilmName(withinGroup('00000000', m.name)) &&
    (reusable(m.name) || m.name === 'narration.js') &&
    isModuleKind(m.kind) &&
    typeof m.text === 'string' &&
    m.text.length <= MAX_SCRIPT_CHARS
  );
}
export function readPacket(value: unknown): ScenePacket | null {
  if (
    !isPlainObject(value) ||
    value.kind !== CLIPBOARD_FORMAT ||
    value.v !== 1 ||
    !isSceneId(value.key) ||
    !isSceneId(value.id) ||
    typeof value.sum !== 'string' ||
    !/^[a-f0-9]{8}$/.test(value.sum) ||
    typeof value.code !== 'string' ||
    value.code.length > MAX_SCRIPT_CHARS ||
    !Array.isArray(value.set) ||
    value.set.length > MAX_MODULES ||
    !value.set.every(validImport) ||
    !isPlainObject(value.entry) ||
    !isPlainObject(value.cut) ||
    !isFiniteNumber(value.entry.dur) ||
    value.entry.dur <= 0 ||
    value.entry.dur > MAX_FILM_SECONDS ||
    typeof value.entry.name !== 'string' ||
    !Array.isArray(value.files) ||
    value.files.length > MAX_ASSETS
  )
    return null;
  for (const key of ['looks', 'titles', 'tuned', 'laid']) if (value[key] != null && typeof value[key] !== 'string') return null;
  const listed = new Set<string>();
  let total = 0;
  for (const file of value.files) {
    if (
      !isPlainObject(file) ||
      !isFilmName(file.name) ||
      listed.has(file.name) ||
      (file.was != null && !isFilmName(file.was)) ||
      !isAssetMime(file.mime) ||
      file.mime.startsWith('video/') ||
      typeof file.data !== 'string' ||
      !/^[\w+/]*={0,2}$/.test(file.data) ||
      file.data.length % 4 !== 0 ||
      (file.w != null && !isFiniteNumber(file.w)) ||
      (file.h != null && !isFiniteNumber(file.h))
    )
      return null;
    total += (file.data.length / 4) * 3 - (file.data.endsWith('==') ? 2 : file.data.endsWith('=') ? 1 : 0);
    if (total > SCENE_BYTES) return null;
    listed.add(file.name);
  }
  const manifest = parseJsonRecord(value.set.find((m) => m.name === SCENES_MODULE)?.text);
  if (!manifest || !Array.isArray(manifest.scenes) || !manifest.scenes.some((s) => isPlainObject(s) && s.id === value.id)) return null;
  const { entry, cut } = value;
  const clean = { ...entry };
  delete clean.id;
  const timing: JsonObject = {};
  for (const k of ['dur', 'trim', 'enter']) if (isPlainObject(cut[k])) timing[k] = cut[k];
  return { ...value, entry: { ...clean, name: entry.name, dur: entry.dur }, cut: timing } as ScenePacket;
}
