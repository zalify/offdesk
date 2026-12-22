/**
 * The scenes a person hid from the film, as an export leaves them out. A scene added from a video, photo or
 * recording that is hidden all through plays nothing and keeps no name; the speech, titles and laid items of what
 * is hidden go, and the files only they used are no longer kept on the chance some code builds their names.
 * Pure: the film's modules and the parts it plays come in.
 */

import type { FilmModule } from '../documents.ts';
import { isMediaSceneId } from '../media-names.ts';
import { HAND_TITLES_MODULE, LAID_MODULE, RECUT_MODULE, SCENES_MODULE, SCENE_MODULE_PREFIX } from '../names.ts';
import { blankSceneModule } from '../video-clips/blank.ts';
import { readRawScenes, writeRawScenes } from '../video-clips/film.ts';
import { clipSceneForm } from '../video-clips/form.ts';
import { parsePhotoSceneModule } from '../video-clips/photo.ts';
import { readRecordingModule, recordingFaceAsset, recordingSceneModule, takeFilesId } from '../video-clips/recording.ts';
import { readSaidLine, saidLineCode, type SaidLine } from '../video-clips/said.ts';
import { readVersionOneRecord } from './common.ts';
import { fitTitleTimes, titlesOnScene } from './hand-title-times.ts';
import { parseHandTitles, serializeHandTitles, type HandTitle } from './hand-titles.ts';
import { laidSceneKey, parseLaidRecord, serializeLaidRecord, type LaidItem } from './laid.ts';
import { goneSceneIds, parseRecutRecord, serializeRecutRecord, type GoneListedScene } from './recut.ts';
import { splitScenes } from './recut-trims.ts';
import { laidStandIn } from './laid-stand-in.ts';

/** A part the film plays, as the cut reads it: its scene's key, and the scene it is a piece of when it was split. */
export interface PlayedPart {
  key: string | null;
  piece?: { of: string };
}

export interface CutFilm {
  modules: FilmModule[];
  /** Files of what the cut left out: kept only when something still names them. */
  leftFiles: Set<string>;
}

/** A scene module made from something added by hand: the scene, what it plays from, and its files. */
interface AddedScene {
  id: string;
  /** The video, photo or recording it plays; scenes split from one share it. */
  source: string;
  files: string[];
}

function addedSceneIn(module: FilmModule, mimeOf: (name: string) => string | undefined): AddedScene | null {
  if (!module.name.startsWith(SCENE_MODULE_PREFIX) || !module.name.endsWith('.js')) return null;
  const id = module.name.slice(SCENE_MODULE_PREFIX.length, -'.js'.length);
  if (!isMediaSceneId(id, true)) return null;
  const take = readRecordingModule(module.text);
  if (take !== null) {
    const recording = takeFilesId(take) ?? take.id;
    return { id, source: recording, files: [...take.parts.map(([file]) => file), recordingFaceAsset(recording)] };
  }
  const photo = parsePhotoSceneModule(module.text);
  if (photo !== null) return { id, source: photo.asset, files: [photo.asset] };
  const clip = clipSceneForm(module.text, id, mimeOf);
  return clip === null ? null : { id, source: clip.asset, files: [clip.asset] };
}

const overlaps = (line: SaidLine, from: number, to: number): boolean => line.at < to && line.at + line.dur > from;

/** A clip scene whose sibling went: only the captions said while it plays stay. */
function withCaptionsIn(module: FilmModule, id: string, seconds: number, mimeOf: (name: string) => string | undefined): string {
  const take = readRecordingModule(module.text);
  if (take !== null) {
    const said = take.said ?? [];
    const kept = said.filter((line) => overlaps(line, take.from, take.from + seconds));
    if (kept.length === said.length) return module.text;
    const { said: _said, ...rest } = take;
    return recordingSceneModule(kept.length > 0 ? { ...rest, said: kept } : rest);
  }
  const form = clipSceneForm(module.text, id, mimeOf);
  const line = readSaidLine(module.text);
  if (form === null || line === null) return module.text;
  const kept = line.lines.filter((each) => overlaps(each, form.from, form.from + seconds));
  if (kept.length === line.lines.length) return module.text;
  return module.text.slice(0, line.start) + saidLineCode(kept) + module.text.slice(line.end);
}

function listedScenes(text: string | undefined): GoneListedScene[] {
  const raw = text === undefined ? null : readRawScenes(text);
  if (raw === null) return [];
  return raw.scenes.flatMap((scene) => (typeof scene.id === 'string' && typeof scene.dur === 'number' ? [{ id: scene.id, dur: scene.dur }] : []));
}

/** Titles of hidden scenes go; once some go, every title keeps the times it shows at, fitted to its scene. */
function cutTitles(text: string, hidden: ReadonlySet<string>, lengths: ReadonlyMap<string, number>): string | null {
  const titles = parseHandTitles(text);
  const kept = titles.filter((title) => !hidden.has(title.scene));
  if (kept.length === titles.length) return text;
  const fitted = kept.map((title): HandTitle => {
    const length = lengths.get(title.scene);
    if (length === undefined) return title;
    const fit = fitTitleTimes(title, length, titlesOnScene(kept, title));
    return fit === title || fit.to !== undefined ? fit : { ...fit, to: length };
  });
  return serializeHandTitles(fitted);
}

/** Laid items and mutes of scenes that do not play go (a moved video keeps its stand-in), with sounds of files that went. */
function cutLaid(text: string, playing: ReadonlySet<string>, goneFiles: ReadonlySet<string>, dropped: Set<string>): string | null {
  const record = parseLaidRecord(text);
  const stays = (item: LaidItem): boolean => playing.has(item.scene) && !(item.kind === 'sound' && item.asset !== undefined && goneFiles.has(item.asset));
  const items = record.items.flatMap((item) => {
    if (stays(item)) return [item];
    if (item.asset !== undefined) dropped.add(item.asset);
    return laidStandIn(item);
  });
  const mutes = record.mutes.filter((mute) => playing.has(mute.scene));
  const same = items.length === record.items.length && items.every((item, index) => item === record.items[index]) && mutes.length === record.mutes.length;
  return same ? text : serializeLaidRecord({ ...record, items, mutes });
}

/** A hidden scene added by hand is listed under its id, with no description. */
function unnamedScenes(text: string, ids: ReadonlySet<string>): string {
  const raw = readRawScenes(text);
  if (raw === null || !raw.scenes.some((scene) => typeof scene.id === 'string' && ids.has(scene.id))) return text;
  const scenes = raw.scenes.map((scene) => {
    if (typeof scene.id !== 'string' || !ids.has(scene.id)) return scene;
    const { desc: _desc, ...rest } = scene;
    return { ...rest, name: scene.id };
  });
  return writeRawScenes(raw, scenes);
}

/** Names given by hand to hidden scenes go. */
function unnamedRecut(text: string, hidden: ReadonlySet<string>): string | null {
  const raw = readVersionOneRecord(text, 'scenes');
  if (raw === null) return text;
  const record = parseRecutRecord(raw);
  const named = (id: string | undefined): boolean => id !== undefined && hidden.has(id);
  if (!record.scenes.some((entry) => entry.name !== undefined && named(entry.target.by === 'id' ? entry.target.id : undefined))) return text;
  const scenes = record.scenes.map((entry) => {
    if (entry.name === undefined || !named(entry.target.by === 'id' ? entry.target.id : undefined)) return entry;
    const { name: _name, ...rest } = entry;
    return rest;
  });
  return serializeRecutRecord({ ...record, scenes });
}

const withText = (module: FilmModule, text: string | null): FilmModule[] => (text === null ? [] : [text === module.text ? module : { ...module, text }]);

/**
 * The film's modules with what it does not play cut out. `played` are the parts the film plays; with a part that
 * has no scene (chapters), nothing is cut.
 */
export function cutForExport(modules: readonly FilmModule[], played: readonly PlayedPart[], mimeOf: (name: string) => string | undefined): CutFilm {
  const unchanged: CutFilm = { modules: [...modules], leftFiles: new Set() };
  if (played.length === 0 || played.some((part) => part.key === null)) return unchanged;
  const textOf = (name: string): string | undefined => modules.find((module) => module.name === name)?.text;
  const scenes = listedScenes(textOf(SCENES_MODULE));
  const recutText = textOf(RECUT_MODULE);
  const recutRaw = recutText === undefined ? null : readVersionOneRecord(recutText, 'scenes');
  const recut = recutRaw === null ? { scenes: [] } : parseRecutRecord(recutRaw);
  const pieces = splitScenes(scenes, recut);
  const playingKeys = new Set(played.map((part) => part.key));
  const hidden = new Set([...goneSceneIds(recut, pieces)].filter((id) => !playingKeys.has(id)));
  const sourceOf = (piece: { id: string; piece?: { of: string } }): string => piece.piece?.of ?? piece.id;
  const playingSources = new Set(played.map((part) => part.piece?.of ?? part.key));
  const wholly = new Set(
    pieces.filter((piece) => hidden.has(piece.id) && !playingSources.has(sourceOf(piece)) && pieces.every((other) => sourceOf(other) !== sourceOf(piece) || hidden.has(other.id))).map(sourceOf),
  );
  const lengths = new Map(pieces.map((piece) => [piece.id, piece.dur]));
  const added = new Map<string, AddedScene>();
  for (const module of modules) {
    const scene = addedSceneIn(module, mimeOf);
    if (scene !== null) added.set(module.name, scene);
  }
  const goneAdded = [...added.values()].filter((scene) => wholly.has(scene.id));
  const goneFiles = new Set(goneAdded.flatMap((scene) => scene.files));
  const goneSources = new Set(goneAdded.map((scene) => scene.source));
  const laidKeys = new Set(played.map((part, index) => laidSceneKey(part.key, index)));
  const dropped = new Set<string>();

  const cut = modules.flatMap((module): FilmModule[] => {
    const scene = added.get(module.name);
    if (scene !== undefined) {
      if (scenes.length > 0 && !scenes.some((each) => each.id === scene.id)) return [];
      if (wholly.has(scene.id)) return withText(module, blankSceneModule(scene.id));
      const length = lengths.get(scene.id);
      if (goneSources.has(scene.source) && length !== undefined) return withText(module, withCaptionsIn(module, scene.id, length, mimeOf));
      return [module];
    }
    if (module.name === HAND_TITLES_MODULE && readVersionOneRecord(module.text, 'titles') !== null) return withText(module, cutTitles(module.text, hidden, lengths));
    if (module.name === LAID_MODULE && readVersionOneRecord(module.text, 'items') !== null) return withText(module, cutLaid(module.text, laidKeys, goneFiles, dropped));
    if (hidden.size > 0 && module.name === SCENES_MODULE) return withText(module, unnamedScenes(module.text, new Set(goneAdded.map((each) => each.id))));
    if (hidden.size > 0 && module.name === RECUT_MODULE) return withText(module, unnamedRecut(module.text, hidden));
    return [module];
  });
  return { modules: cut, leftFiles: new Set([...goneFiles, ...dropped]) };
}
