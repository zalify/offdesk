import { DEFAULT_NARRATION_LIMITS } from '@openartifactsai/motion-audio';
import { previewFor } from '../footage/files.ts';
import {
  CLIP_MUSIC_MODULE,
  mutedMedia,
  EXPORT_SETTINGS,
  HAND_TITLES_MODULE,
  RETOUCHED_MODULE,
  TUNED_MODULE,
  filmLineTypefaces,
  type Film,
  type FilmAsset,
  type FilmModule,
} from '@openartifactsai/motion-core';
import { namesAnimFile, namesMotifs } from '@openartifactsai/motion-stage';
import type { RenderMode, StageAsset, StageFaces, StageFilm, StageModule } from '@openartifactsai/motion-stage';
import type { StandInFont } from './stand-in-fonts.ts';

/** Reads an asset's bytes (`null`: not to be had) and the URL a clip streams from. */
export interface AssetReader {
  bytes(ref: string): Promise<ArrayBuffer | null>;
  /** A portable export always uses the explicitly shared excerpt, even on the owner's computer. */
  preview?: typeof previewFor;
  url(ref: string): string | null;
}

/** Clips and sound stream from their URL; pictures, fonts and documents arrive as bytes, which a snapshot can see. */
export const streamsFromUrl = (mime: string): boolean => mime.startsWith('video/') || mime.startsWith('audio/');

/**
 * Modules the stage runs. `retouched.json` is left out: the stage takes it as a `retouch` message, so a change by
 * hand to how things look shows without a reload. `hand-titles.json` likewise comes as a `titles` message.
 */
export function stageModules(film: { modules: readonly FilmModule[] }): StageModule[] {
  return film.modules
    .filter((module) => module.name !== RETOUCHED_MODULE && module.name !== HAND_TITLES_MODULE && module.name !== CLIP_MUSIC_MODULE)
    .map((module) => ({ name: module.name, kind: module.kind, text: module.text }));
}

async function stageAsset(asset: FilmAsset, reader: AssetReader, standIn?: (file: string) => Promise<StandInFont>): Promise<StageAsset | 'unshown' | null> {
  const base = { name: asset.name, mime: asset.mime, w: asset.w ?? 0, h: asset.h ?? 0, ...(asset.dur ? { dur: asset.dur } : {}) };
  if (streamsFromUrl(asset.mime)) {
    const copy = (reader.preview ?? previewFor)(asset);
    const url = reader.url(copy?.ref ?? asset.ref);
    return url === null ? null : { ...base, url, ...(copy ? { preview: { at: copy.at, dur: copy.dur } } : {}) };
  }
  const bytes = await reader.bytes(asset.ref);
  // The port transfers nothing, so the kept buffer is copied by structured clone, never detached.
  if (bytes !== null) return asset.mime !== 'application/json' || readsAsJson(bytes) ? { ...base, bytes } : null;
  if (standIn === undefined || !asset.mime.startsWith('font/')) return null;
  const font = await standIn(asset.name);
  if (font === null || font === 'unshown') return font;
  return { ...base, mime: 'font/woff2', bytes: font.bytes, ...(font.upright ? { upright: true } : {}) };
}

/** True when the bytes are UTF-8 text that parses as JSON: a JSON asset that does not is left out. */
export function readsAsJson(bytes: ArrayBuffer): boolean {
  try {
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    return true;
  } catch {
    return false;
  }
}

/** A 1×1 PNG with nothing in it. */
const BLANK_PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII='), (char) => char.charCodeAt(0));
const BLANK_SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>');

/**
 * The film for stills, with a blank picture (an empty SVG for an SVG) in place of each picture that could not be read,
 * so a frame still draws where the film shows one.
 */
export function withBlankPictures<Loaded extends { assets: StageAsset[] }>(stageFilm: Loaded, assets: readonly FilmAsset[], missing: readonly string[]): Loaded {
  const blanks: StageAsset[] = assets
    .filter((asset) => missing.includes(asset.name) && asset.mime.startsWith('image/'))
    .map((asset) => ({ name: asset.name, mime: asset.mime, w: asset.w ?? 0, h: asset.h ?? 0, bytes: (asset.mime === 'image/svg+xml' ? BLANK_SVG : BLANK_PNG).slice().buffer }));
  return blanks.length === 0 ? stageFilm : { ...stageFilm, assets: [...stageFilm.assets, ...blanks] };
}

/** The code the stage runs (records applied, see `applied-film.ts`) and the typefaces it declares. */
export interface StageCode {
  script: string;
  modules: readonly FilmModule[];
  faces: StageFaces | null;
}

let animPlayer: Promise<string | null> | null = null;

/** The player for animation files, fetched the first time a film needs it. */
function loadAnimPlayer(): Promise<string | null> {
  animPlayer ??= import('virtual:motion-stage-anim').then(
    (loaded) => loaded.default,
    () => {
      animPlayer = null;
      return null;
    },
  );
  return animPlayer;
}

let motifs: Promise<string | null> | null = null;

/** The motifs' script, fetched the first time a film draws with `kit.motifs`. */
function loadMotifs(): Promise<string | null> {
  motifs ??= import('virtual:motion-stage-motifs').then(
    (loaded) => loaded.default,
    () => {
      motifs = null;
      return null;
    },
  );
  return motifs;
}

/**
 * What the stage loads for a film; assets that cannot be had are left out (the film's own code then says so). A font
 * file that cannot be had is drawn from `standIn` when it gives one; one whose stand-in holds none of the letters the
 * film shows is left out without a word.
 */
export async function buildStageFilm(
  film: Film,
  code: StageCode,
  mode: RenderMode,
  reader: AssetReader,
  standIn?: (file: string) => Promise<StandInFont>,
): Promise<{ stageFilm: StageFilm; missing: string[] }> {
  const texts = [code.script, ...code.modules.map((module) => module.text)];
  const [loaded, player, drawn] = await Promise.all([
    Promise.all(film.assets.map((asset) => stageAsset(asset, reader, standIn))),
    namesAnimFile(texts) ? loadAnimPlayer() : null,
    namesMotifs(texts) ? loadMotifs() : null,
  ]);
  const assets: StageAsset[] = [];
  const missing: string[] = [];
  loaded.forEach((asset, index) => {
    if (asset === 'unshown') return;
    if (asset !== null) assets.push(asset);
    else missing.push(film.assets[index]?.name ?? '');
  });
  const silentMedia = Array.from(mutedMedia(film));
  const unlinked = film.assets.filter((a) => a.local && missing.includes(a.name)).map((a) => a.name);
  return {
    stageFilm: {
      ...(unlinked.length ? { unlinked } : {}),
      ...(silentMedia.length ? { silentMedia } : {}),
      script: code.script,
      modules: stageModules(code),
      assets,
      faces: code.faces,
      narration: { maxLines: DEFAULT_NARRATION_LIMITS.maxLines, maxLineSeconds: DEFAULT_NARRATION_LIMITS.maxLineSeconds },
      clippedTextWaitMs: EXPORT_SETTINGS.clippedTextWaitMs,
      mode,
      ...(player !== null ? { animPlayer: player } : {}),
      ...(drawn !== null ? { motifs: drawn } : {}),
    },
    missing,
  };
}

/** A key that changes whenever what the stage loads changes (the retouch record aside; the records it applies are modules). */
export function stageKey(film: Film): string {
  const modules = stageModules(film)
    .filter((entry) => entry.name !== TUNED_MODULE)
    .map((module) => `${module.name}\u0000${module.kind}\u0000${module.text}`);
  const assets = film.assets.map((asset) => `${asset.name}\u0000${asset.ref}\u0000${asset.mime}\u0000${asset.w ?? ''}x${asset.h ?? ''}`);
  // A typeface picked for a line is loaded with the film's own, so a new pick loads the film again.
  const typefaces = filmLineTypefaces(film.modules).map((request) => `${request.id}\u0000${request.weights.join(' ')}`);
  for (const asset of film.assets) if (asset.local || asset.excerpt) modules.push(JSON.stringify([asset.name, asset.ref, previewFor(asset)]));
  for (const name of mutedMedia(film)) modules.push(`silent:${name}`);
  if (film.scenes?.ok) modules.push('durations:' + film.scenes.file.scenes.map((s) => s.dur).join(','));
  return [film.script, modules.join('\u0001'), assets.join('\u0001'), typefaces.join('\u0001')].join('\u0002');
}
