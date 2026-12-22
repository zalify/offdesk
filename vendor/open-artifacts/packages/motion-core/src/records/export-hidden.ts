/**
 * What an export takes of a film: what was hidden by hand stays out of it, and so do the files only that used.
 * Pure: the page export and the code export both run their film through it.
 */

import type { FilmAsset, FilmModule } from '../documents.ts';
import { HAND_TITLES_MODULE, LAID_MODULE } from '../names.ts';
import { addedFileTag, buildsAddedName, isMediaSceneModule, isRecordingFace, namesFile } from '../media-names.ts';
import { readVersionOneRecord } from './common.ts';
import { parseHandTitles, serializeHandTitles } from './hand-titles.ts';
import { laidVoiceOn } from './laid-takes.ts';
import { cutForExport, type PlayedPart } from './export-cut.ts';
import { isLaidTake, parseLaidRecord, serializeLaidRecord, type LaidItem, type LaidRecord } from './laid.ts';
import { laidStandIn } from './laid-stand-in.ts';

export { LEFT_OUT_ASSET, laidStandIn } from './laid-stand-in.ts';

const LISTS_ASSETS = /assets\s*\.\s*list/;

/** The takes' files nobody hears: a take is heard only through its face, with the recording's own voice on. */
export function unheardTakeFiles(record: LaidRecord): Set<string> {
  const heard = (take: LaidItem): boolean =>
    laidVoiceOn(record, 'own') && record.items.some((item) => item.asset === take.asset && item.face !== undefined && (item.level ?? 1) > 0);
  return new Set(record.items.filter((item) => isLaidTake(item) && !heard(item)).map((item) => item.asset!));
}

const isOurs = (text: string, key: string): boolean => readVersionOneRecord(text, key) !== null;

function withText(module: FilmModule, text: string | null): FilmModule[] {
  if (text === null) return [];
  return text === module.text ? [module] : [{ ...module, text }];
}

export interface ExportedFilmParts {
  script: string;
  modules: readonly FilmModule[];
  assets: readonly FilmAsset[];
}

/**
 * The film as it is exported. Hidden titles and laid items are left out (a moved video keeps a stand-in), and with
 * a hidden video the sound split from it; a file only they showed goes too, unless it is not one added by hand or
 * something still names it. With the parts the film `played` (`null` when it cannot tell), the scenes hidden from it
 * are cut out as well (see {@link cutForExport}), a file added by hand goes when nothing names it and no code could
 * build its name, and a take's file goes when nobody hears it. `leftOut` are modules the export does not carry: what
 * they name does not count.
 */
export function filmForExport<T extends ExportedFilmParts>(film: T, leftOut: readonly string[], played: readonly PlayedPart[] | null): T {
  const laidModule = film.modules.find((module) => module.name === LAID_MODULE && isOurs(module.text, 'items'));
  const laid = laidModule === undefined ? { items: [], mutes: [] } : parseLaidRecord(laidModule.text);
  const titlesModule = film.modules.find((module) => module.name === HAND_TITLES_MODULE && isOurs(module.text, 'titles'));
  const titles = titlesModule === undefined ? [] : parseHandTitles(titlesModule.text);
  const anyHidden = laid.items.some((item) => item.hidden === true) || titles.some((title) => title.hidden === true);
  if (!anyHidden && played === null) return film;

  const shownElsewhere = (item: LaidItem): boolean => laid.items.some((other) => other !== item && other.asset === item.asset && other.kind !== 'sound' && other.hidden !== true);
  const hiddenFiles = new Set(laid.items.flatMap((item) => (item.hidden === true && item.asset !== undefined && !shownElsewhere(item) ? [item.asset] : [])));
  const items = laid.items.flatMap((item) => {
    if (item.hidden === true) return laidStandIn(item);
    if (item.kind === 'sound' && item.asset !== undefined && hiddenFiles.has(item.asset)) return [];
    return [item];
  });
  const shown = film.modules.flatMap((module) => {
    if (module === titlesModule && titles.some((title) => title.hidden === true)) return withText(module, serializeHandTitles(titles.filter((title) => title.hidden !== true)));
    const changed = items.length !== laid.items.length || items.some((item, index) => item !== laid.items[index]);
    if (module === laidModule && changed) return withText(module, serializeLaidRecord({ ...laid, items }));
    return [module];
  });
  const mimeOf = (name: string): string | undefined => film.assets.find((asset) => asset.name === name)?.mime;
  const cut = played === null ? { modules: shown, leftFiles: new Set<string>() } : cutForExport(shown, played, mimeOf);
  const modules = cut.modules;
  const carried = modules.filter((module) => !leftOut.includes(module.name));
  const named = (name: string, texts: readonly string[]): boolean => texts.some((text) => text.includes(name) || namesFile(text, name));
  const recordTexts = [film.script, ...carried.filter((module) => module.name !== LAID_MODULE).map((module) => module.text)];
  let assets = film.assets.filter((asset) => !hiddenFiles.has(asset.name) || addedFileTag(asset.name) === null || named(asset.name, recordTexts));

  if (played !== null) {
    const keptLaid = modules.find((module) => module.name === LAID_MODULE && isOurs(module.text, 'items'));
    const keptRecord = keptLaid === undefined ? null : parseLaidRecord(keptLaid.text);
    const texts = [film.script, ...carried.map((module) => (module === keptLaid && keptRecord !== null ? JSON.stringify(keptRecord.items) : module.text))];
    const code = [film.script, ...modules.filter((module) => module.kind !== 'json' && module.kind !== 'text' && !isMediaSceneModule(module.name)).map((module) => module.text)];
    const listsAll = code.some((text) => LISTS_ASSETS.test(text));
    const unheard = keptRecord === null ? new Set<string>() : unheardTakeFiles(keptRecord);
    const codeMayBuild = (name: string, id: string): boolean => !isRecordingFace(name) && !cut.leftFiles.has(name) && (listsAll || code.some((text) => buildsAddedName(text) || text.includes(id)));
    assets = assets.filter((asset) => {
      if (unheard.has(asset.name)) return false;
      const id = addedFileTag(asset.name);
      return id === null || texts.some((text) => text.includes(asset.name)) || code.some((text) => namesFile(text, asset.name)) || codeMayBuild(asset.name, id);
    });
  }
  return { ...film, modules, assets };
}
