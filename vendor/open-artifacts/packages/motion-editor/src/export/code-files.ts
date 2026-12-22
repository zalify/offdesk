/**
 * The code exports: the standalone page (the film and its player in one HTML file that plays offline) and the source
 * ZIP (the film's files, its fonts with their licences, and the page as index.html). The page's film is built the way
 * the engine builds the one on show, with a person's records applied, but every asset is carried as bytes.
 */

import {
  CLIP_MUSIC_MODULE,
  FETCHED_FONTS_MODULE,
  HAND_TITLES_MODULE,
  RECOLORED_MODULE,
  REFACED_MODULE,
  RETOUCHED_MODULE,
  RETYPED_MODULE,
  SCENES_MODULE,
  filmForExport,
  filmModule,
  exportedRetouchedText,
  withRefacedSceneFonts,
  type Film,
} from '@openartifactsai/motion-core';
import { buildSourceZip, standaloneFile, type ExportedFile, type FilmFacts, type SourceFont, type SourceZip } from '@openartifactsai/motion-export';
import type { StageAsset, StageFilm } from '@openartifactsai/motion-stage';
// Load the scripts with the editor so an open tab can still export after a rebuild replaces its assets.
import audioScript from 'virtual:motion-standalone-audio';
import playerScript from 'virtual:motion-stage-player';
import runtimeScript from 'virtual:motion-stage-runtime';
import { applyFilmRecords } from '../engine/applied-film.ts';
import { useCameUp } from '../engine/came-up.ts';
import { filmStageFaces } from '../engine/film-faces.ts';
import type { FilmRecords } from '../engine/records.ts';
import { readFilmRecords } from '../engine/records.ts';
import { buildStageFilm } from '../engine/stage-film.ts';
import { portableAssets } from './portable.ts';
import { sharedCopy } from '../footage/files.ts';
import { pageFontsIo } from '../host/fonts.ts';
import { useFilm } from '../stores/film.ts';
import { exportFonts, licenceNotices } from './fonts.ts';

export interface CodeInput {
  film: Film;
  records: FilmRecords;
  facts: FilmFacts;
  /** The stage's background colour. */
  background: string | undefined;
  /** The film has sound, so the page carries its audio script. */
  sounds: boolean;
  /** The score as a MIDI file for the source ZIP; null to leave it out. */
  midi: Uint8Array | null;
  transcript?: string;
  signal: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** The records the film on show plays with: without the colors, or the colors and the lines, when it could not play with them. */
export function recordsOnShow(records: FilmRecords): FilmRecords {
  const { original, fell } = useCameUp.getState();
  if (original) return { ...records, retyped: null, recolored: null };
  if (fell) return { ...records, recolored: null };
  return records;
}

/** Records the exports have already written into the code; what they name does not keep a file. */
const WRITTEN_IN: readonly string[] = [RETYPED_MODULE, RECOLORED_MODULE, REFACED_MODULE, FETCHED_FONTS_MODULE];

/** The film as the exports carry it: what was hidden by hand and the scenes hidden from it left out, with the files nothing uses any more. */
export function exportedFilm(film: Film): Film {
  const parts = useFilm.getState().clock?.parts ?? [];
  return filmForExport(film, WRITTEN_IN, parts.length > 0 && parts.every((part) => part.key !== null) ? parts : null);
}

/** The film as the standalone page plays it: records applied, typefaces on, every asset inlined. */
export async function offlineStageFilm(shown: Film, prepared?: Map<string, ArrayBuffer>): Promise<StageFilm> {
  const film = exportedFilm(shown);
  const copies = prepared ?? (await portableAssets(film));
  const records = readFilmRecords(film);
  const applied = applyFilmRecords(film, recordsOnShow(records));
  // Storing fetched families is the editor's business, not an export's.
  const io = { builtin: pageFontsIo.builtin, fetcher: pageFontsIo.fetcher, stored: pageFontsIo.stored };
  const fonts = await filmStageFaces(applied.script, applied.modules, io);
  const { stageFilm } = await buildStageFilm(film, { script: applied.script, modules: applied.modules, faces: fonts.faces }, 'final', {
    bytes: async (ref) => copies.get(ref) ?? null,
    preview: sharedCopy,
    url: (ref) => (copies.has(ref) ? '' : null),
  });
  const assets = stageFilm.assets.flatMap((asset): StageAsset[] => {
    const source = film.assets.find((own) => own.name === asset.name);
    if (!source) return [];
    const bytes = copies.get(sharedCopy(source)?.ref ?? source.ref);
    if (!bytes) return [];
    const copy = sharedCopy(source);
    const { url: _, preview: __, ...rest } = asset;
    return [{ ...rest, bytes, ...(copy ? { preview: { at: copy.at, dur: copy.dur } } : {}) }];
  });
  // The page takes the look changed by hand as a message; a page with no host reads it as a module.
  const retouched = records.retouched === null ? null : exportedRetouchedText(records.retouched);
  // Likewise the titles a person wrote.
  const titles = filmModule(film, HAND_TITLES_MODULE);
  return {
    ...stageFilm,
    modules: [
      ...stageFilm.modules,
      ...(retouched === null ? [] : [{ name: RETOUCHED_MODULE, kind: 'json' as const, text: retouched }]),
      ...(titles === undefined ? [] : [{ name: HAND_TITLES_MODULE, kind: 'json' as const, text: titles.text }]),
    ],
    assets,
  };
}

async function pageFile(input: CodeInput, fonts: readonly SourceFont[], copies: Map<string, ArrayBuffer>): Promise<ExportedFile> {
  const film = await offlineStageFilm(input.film, copies);
  input.signal.throwIfAborted();
  return standaloneFile({
    title: input.facts.title,
    film,
    ...(input.transcript ? { transcript: input.transcript } : {}),
    runtimeScript,
    playerScript,
    audioScript: input.sounds ? audioScript : null,
    ...(input.background !== undefined ? { background: input.background } : {}),
    // Only typefaces the page puts on travel with it; a film without faces shows in the viewer's own fonts.
    licences: film.faces === null ? [] : licenceNotices(fonts),
  });
}

export async function exportStandalonePage(input: CodeInput): Promise<ExportedFile> {
  return pageFile(input, await exportFonts(input.film, input.records), await portableAssets(exportedFilm(input.film), input.signal));
}

/** The film as its code says it once a person's words, colors and typefaces are written in. */
export function sourceFilm(film: Film, records: FilmRecords): Film {
  const applied = applyFilmRecords(film, recordsOnShow(records));
  const refaced = records.refaced;
  const modules =
    refaced === null
      ? applied.modules
      : applied.modules.map((module) =>
          module.name === SCENES_MODULE ? { ...module, text: withRefacedSceneFonts(module.text, refaced) } : module,
        );
  return { ...film, script: applied.script, modules: modules.filter((m) => m.name !== CLIP_MUSIC_MODULE) };
}

/** The folder goes out without its index.html when the page cannot be made (too large, say). */
export async function exportSourceZip(input: CodeInput): Promise<SourceZip> {
  const fonts = await exportFonts(input.film, input.records);
  const prepared = exportedFilm(input.film);
  const copies = await portableAssets(prepared, input.signal);
  const page = await pageFile(input, fonts, copies).catch(() => null);
  input.signal.throwIfAborted();
  const standalone = page === null ? null : await page.blob.text();
  const { title: _title, ...facts } = input.facts;
  return buildSourceZip({
    title: input.facts.title,
    film: sourceFilm(prepared, input.records),
    ...(input.transcript ? { transcript: input.transcript } : {}),
    readAsset: async (asset) => {
      const bytes = copies.get(sharedCopy(asset)?.ref ?? asset.ref) ?? null;
      return bytes === null ? null : new Uint8Array(bytes);
    },
    standalone,
    fonts,
    facts,
    midi: input.midi,
    signal: input.signal,
    ...(input.onProgress !== undefined ? { onProgress: input.onProgress } : {}),
  });
}
