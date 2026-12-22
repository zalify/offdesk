import { decodeFilm, filmModule, type Film } from './film/decode.ts';
import { parseJsonRecord } from './json.ts';
import { namesFile } from './media-names.ts';
import { LAID_MODULE, RECUT_MODULE, SCENES_MODULE, isPageOnlyRecord, sceneIdOfModule } from './names.ts';
import { parseLaidRecord } from './records/laid.ts';
import { semitoneRate } from './records/sound-edits.ts';
import { clipSceneForm, roundToMs } from './video-clips/form.ts';
import { clipTrimRange } from './video-clips/trim.ts';
import { readFilmVersions, versionFilmDocuments, type FilmDocumentMap } from './versions.ts';
import type { FileInterval } from './local-footage.ts';

export const previewTag = 'Open Artifacts Video Preview 1';

export function tagPreview(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const text = new TextEncoder().encode('free' + previewTag);
  const data = new Uint8Array(bytes.length + 4 + text.length);
  data.set(bytes);
  new DataView(data.buffer).setUint32(bytes.length, text.length + 4);
  data.set(text, bytes.length + 4);
  return data;
}

/** Only a single continuous excerpt can be shared. Never guess at file times in a custom scene. */
export function joinedPreview(uses: readonly FileInterval[]): FileInterval | null {
  const spans = [...uses].sort((a, b) => a.at - b.at);
  const first = spans[0];
  if (!first || !Number.isFinite(first.at) || first.at < 0) return null;
  let end = first.at + first.dur;
  for (const { at, dur } of spans) {
    if (!Number.isFinite(at + dur) || !(dur > 0) || at - end > 2) return null;
    end = Math.max(end, at + dur);
  }
  const at = roundToMs(Math.max(first.at - 0.5, 0));
  const dur = roundToMs(Math.min(300, end + 0.5 - at));
  return at + dur + 0.001 >= end ? { at, dur } : null;
}
function fromFilm(film: Film, name: string): FileInterval[] | null {
  if (film.cut || namesFile(film.script, name)) return null;
  const spans: FileInterval[] = [];
  const scenes = filmModule(film, SCENES_MODULE)?.text;
  const recut = filmModule(film, RECUT_MODULE)?.text ?? null;
  for (const mod of film.modules) {
    if (isPageOnlyRecord(mod.name) || mod.name === SCENES_MODULE || mod.name === RECUT_MODULE || !namesFile(mod.text, name, mod.kind !== 'json'))
      continue;
    const id = sceneIdOfModule(mod.name);
    if (!id || !scenes) return null;
    const form = clipSceneForm(mod.text, id, (key) => film.assets.find((asset) => asset.name === key)?.mime);
    if (!form || form.asset !== name) return null;
    const slice = clipTrimRange({ module: mod.text, scenes, recut }, form, null);
    if (!slice) return null;
    spans.push({ at: slice.start, dur: slice.end - slice.start });
  }
  const laid = parseLaidRecord(parseJsonRecord(filmModule(film, LAID_MODULE)?.text));
  for (const item of laid.items) {
    if (item.asset !== name || item.kind === 'photo' || item.hidden) continue;
    spans.push({ at: item.from ?? 0, dur: item.dur * semitoneRate(item.pitch) });
  }
  return spans;
}

/** Shared files can appear in multiple versions. Include each use before asking for permission. */
export function previewRanges(stored: FilmDocumentMap, names: readonly string[]): Map<string, FileInterval> {
  const versions = readFilmVersions(stored);
  const result = new Map<string, FileInterval>();
  if (versions.cut || !names.length) return result;
  const films = [null, ...versions.records.map((r) => r.id)].map((id) => decodeFilm(versionFilmDocuments(stored, id, versions)));
  for (const name of names) {
    const all = films.map((f) => fromFilm(f, name));
    if (all.some((r) => r === null)) continue;
    const ready = joinedPreview(all.flatMap((s) => s ?? []));
    if (ready) result.set(name, ready);
  }
  return result;
}
