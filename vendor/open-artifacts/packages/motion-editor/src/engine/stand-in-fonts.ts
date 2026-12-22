/**
 * A font file the film lists but can no longer serve is drawn from Google Fonts instead: the family it is listed under
 * in the film's own `fonts`, or the one its file name tells, when the catalog has that family.
 */

import {
  CUT_SOURCE_NAME,
  GOOGLE_FONT_LIMITS,
  PLAIN_SUBSET_LETTER,
  RETYPED_MODULE,
  SCENES_MODULE,
  collectShownCodePoints,
  filmShownText,
  fontFileSubsetLetter,
  parseJsonRecord,
  parseUnicodeRanges,
  readSlotFontFiles,
  standInFontFace,
  type FilmAsset,
  type FontFetcher,
  type FontModule,
  type OwnFontFileFace,
} from '@openartifactsai/motion-core';

/** What stands in for a font file: the fetched bytes (`upright`: an italic file's family, fetched upright), `unshown`
 * when the face holds none of the letters the film shows, `null` when there is none. */
export type StandInFont = { bytes: ArrayBuffer; upright: boolean } | 'unshown' | null;

export interface StandInFontsInput {
  script: string;
  modules: readonly FontModule[];
  assets: readonly FilmAsset[];
  fetcher: FontFetcher | undefined;
  /** Says what was done, for the console. */
  note(text: string): void;
}

const isFontAsset = (asset: FilmAsset): boolean => asset.mime.startsWith('font/');

/** Whether two weight ranges share a weight. */
const weightsMeet = ([lowA, highA]: readonly [number, number], [lowB, highB]: readonly [number, number]): boolean => Math.max(lowA, lowB) <= Math.min(highA, highB);

/** How the film's own `fonts` list a file, and whether an upright file of its family covers the same weights. */
export function ownFaceOfFile(file: string, modules: readonly FontModule[], assets: readonly FilmAsset[]): OwnFontFileFace | undefined {
  const scenes = parseJsonRecord(modules.find((module) => module.name === SCENES_MODULE)?.text);
  for (const family of Object.values(readSlotFontFiles(scenes?.fonts))) {
    const entry = family?.files.find((item) => item.file === file);
    if (family === undefined || entry === undefined) continue;
    const uploaded = new Set(assets.filter(isFontAsset).map((asset) => asset.name));
    const hasUpright = family.files.some((item) => item.style === 'normal' && weightsMeet(item.holds, entry.holds) && uploaded.has(item.file));
    return { family: family.family, style: entry.style, holds: entry.holds, hasUpright };
  }
  return undefined;
}

const holdsPoint = (range: string, point: number): boolean => range === '' || (parseUnicodeRanges(range) ?? []).some(([from, to]) => from <= point && point <= to);

/** Reads stand-ins for font files one at a time as they are found missing; the letters the film shows are read once. */
export function standInFontReader({ script, modules, assets, fetcher, note }: StandInFontsInput): (file: string) => Promise<StandInFont> {
  let shown: number[] | undefined;
  const shownPoints = (): number[] => {
    shown ??= collectShownCodePoints(
      filmShownText([
        { name: CUT_SOURCE_NAME, kind: 'js', text: script },
        ...modules,
        { name: '', kind: 'json', text: modules.find((module) => module.name === RETYPED_MODULE)?.text ?? '' },
      ]),
    );
    return shown;
  };
  return async (file) => {
    const wanted = standInFontFace(file, ownFaceOfFile(file, modules, assets));
    if (wanted === null || fetcher === undefined) return null;
    const letter = fontFileSubsetLetter(file, wanted.family) ?? PLAIN_SUBSET_LETTER;
    const results = await fetcher([{ family: wanted.family, weights: [wanted.weight] }], () => [letter]).catch(() => []);
    const faces = results.find((result) => result.family === wanted.family)?.faces ?? [];
    const face = faces.find((item) => holdsPoint(item.range, letter));
    if (face === undefined) return null;
    const points = shownPoints();
    if (letter !== PLAIN_SUBSET_LETTER && points.length <= GOOGLE_FONT_LIMITS.points && !points.some((point) => holdsPoint(face.range, point))) return 'unshown';
    if (wanted.italic) note(`font asset ${file} is drawn from Google Fonts in the upright ${wanted.family}, since its own file is no longer served.`);
    return { bytes: face.bytes.slice().buffer, upright: wanted.asUpright };
  };
}
