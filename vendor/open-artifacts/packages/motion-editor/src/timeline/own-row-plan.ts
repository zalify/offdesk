/**
 * What taking a video scene off the strip into a row of its own writes: `scenes.json` without the scene, and
 * `laid.json` with its video laid, whole, at the start of the scene that followed it: as loud and fitted as it was,
 * with its captions and their language, its description, and the scene it was and the one after it. What was laid on
 * the scene goes along to where it played, and its titles to the scene that now plays there. A score that needs the
 * scene's start keeps it on the strip.
 */

import {
  HAND_TITLES_MODULE,
  MAX_LAID_DESC_CHARS,
  MAX_LAID_ITEMS,
  MAX_LAID_SECONDS,
  MAX_LAID_VIDEOS,
  LAID_MODULE,
  MIN_LAID_SECONDS,
  SCENES_MODULE,
  cleanLaidName,
  cleanPhotoDesc,
  clipCaptionLang,
  clipSceneCaptions,
  clipSceneForm,
  fullFrameClipLook,
  handTitlesVersion,
  isExtraScoreTakeModule,
  isLaidMuted,
  laidPartAt,
  laidSaidFields,
  laidSceneKey,
  laidSpan,
  laidTextFits,
  laidVideosLeftOut,
  newLaidId,
  parseHandTitles,
  parseLaidRecord,
  removeVideoScene,
  sceneModuleName,
  scoreSurvivesScene,
  serializeHandTitles,
  serializeLaidRecord,
  titleParts,
  titleSpan,
  titleTimesOnParts,
  type ClockPart,
  type HandTitle,
  type LaidItem,
  type LaidPart,
  type LaidRecord,
  type TitlePart,
  type VideoSceneFilm,
} from '@openartifactsai/motion-core';

/** A card dragged this far (px) past the strip's bottom edge goes to its own row when let go. */
export const OWN_ROW_DROP_SLACK_PX = 14;
/** What was laid on the scene lands just inside where it played, not on the edge before it. */
const SOUND_NUDGE = 0.0001;
/** What was laid past the film's new end lands this far (s) before it, so it keeps some of the film. */
const SOUND_END_ROOM = 0.5;

/** The pointer is far enough past the strip's bottom edge for the card to go to its own row. */
export const pastStripBottom = (y: number, bottom: number): boolean => y > bottom + OWN_ROW_DROP_SLACK_PX;

const round = (value: number): number => Math.round(value * 1000) / 1000;

/** The laid rows' parts once the part at `index` has gone. */
function partsWithout(parts: readonly ClockPart[], index: number): LaidPart[] {
  const gone = parts[index]?.playDur ?? 0;
  return parts.flatMap((part, at): LaidPart[] => {
    if (at === index) return [];
    const place = at < index ? at : at - 1;
    return [{ key: laidSceneKey(part.key, place), start: at < index ? part.playStart : part.playStart - gone, dur: part.playDur, label: part.label }];
  });
}

export interface OwnRowInput {
  parts: readonly ClockPart[];
  index: number;
  laid: LaidRecord;
  film: VideoSceneFilm;
  /** The type of each of the film's files, by name. */
  mimeOf: (asset: string) => string | undefined;
  /** The laid item's id; a new one when not given. */
  id?: string;
}

export interface OwnRowPlan {
  scenes: string;
  laid: string;
  item: LaidItem;
  /** `hand-titles.json` with the scene's titles moved, when it had any. */
  titles: string | null;
}

/** Laid items in the window `start`–`end` (played seconds) that are drawn under titles, not sound. */
const backPictureIn = (item: LaidItem, parts: readonly LaidPart[], start: number, end: number): boolean => {
  const span = item.kind === 'sound' || item.layer === 'front' ? null : laidSpan(item, parts);
  return span !== null && span.start < end - SOUND_NUDGE && span.start + item.dur > start + SOUND_NUDGE;
};

/** The scene's place among the scenes of `scenes.json`: the next one's id, and its description. */
function sceneEntry(film: VideoSceneFilm, sceneId: string): { next?: string; desc: string } {
  let scenes: unknown[] = [];
  try {
    const parsed: unknown = JSON.parse(film.modules.get(SCENES_MODULE) ?? '{}');
    const list = parsed !== null && typeof parsed === 'object' ? (parsed as { scenes?: unknown }).scenes : undefined;
    if (Array.isArray(list)) scenes = list.filter((entry): entry is { id: string } => entry !== null && typeof entry === 'object' && typeof (entry as { id?: unknown }).id === 'string');
  } catch {
    scenes = [];
  }
  const entries = scenes as Array<{ id: string; desc?: unknown }>;
  const at = entries.findIndex((entry) => entry.id === sceneId);
  const desc = entries[at]?.desc;
  const next = at < 0 ? undefined : entries[at + 1]?.id;
  return { ...(next === undefined ? {} : { next }), desc: typeof desc === 'string' ? cleanPhotoDesc(desc, MAX_LAID_DESC_CHARS) : '' };
}

/** The titles on the scene, moved to wherever they showed once it has gone; `null` when none move. */
function movedTitles(film: VideoSceneFilm, sceneId: string, before: readonly TitlePart[], after: readonly TitlePart[]): HandTitle[] | null {
  const text = film.modules.get(HAND_TITLES_MODULE) ?? null;
  if (text === null || handTitlesVersion(parseJson(text)) !== 'ours') return null;
  const titles = parseHandTitles(parseJson(text));
  let moved = false;
  const next = titles.map((title) => {
    const span = title.scene === sceneId ? titleSpan(title, before) : null;
    if (span === null || after.length === 0) return title;
    moved = true;
    return { ...title, ...titleTimesOnParts(after, span.at, span.end) };
  });
  return moved ? next : null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const titlePartsOf = (parts: ReadonlyArray<{ key: string | null; filmDur: number; playStart: number; playDur: number; trimFrom?: number }>): TitlePart[] =>
  titleParts(parts.map((part) => ({ key: part.key, nat: part.filmDur, p0: part.playStart, dur: part.playDur, ...(part.trimFrom === undefined ? {} : { start: part.trimFrom }) })));

/** Whether a scene's code speaks of captions: a `captions:` option, or the `SAID` lines a recorded scene keeps. */
function namesCaptions(code: string): boolean {
  const startsWord = (at: number): boolean => !/\w/u.test(code[at - 1] ?? ' ');
  for (let at = code.indexOf('captions'); at !== -1; at = code.indexOf('captions', at + 1)) {
    if (startsWord(at) && code.slice(at + 'captions'.length).trimStart().startsWith(':')) return true;
  }
  for (let at = code.indexOf('SAID'); at !== -1; at = code.indexOf('SAID', at + 1)) {
    if (startsWord(at) && !/\w/u.test(code[at + 4] ?? ' ')) return true;
  }
  return false;
}

/** What moving the part at `index` to its own row writes; `null` when it cannot go. */
export function planOwnRow({ parts, index, laid, film, mimeOf, id }: OwnRowInput): OwnRowPlan | null {
  const part = parts[index];
  const next = parts[index + 1];
  const sceneId = part?.key ?? null;
  if (part === undefined || sceneId === null || part.piece !== undefined || next?.key == null) return null;
  const module = film.modules.get(sceneModuleName(sceneId)) ?? null;
  const form = module === null ? null : clipSceneForm(module, sceneId, mimeOf);
  const look = module === null ? null : fullFrameClipLook(module, sceneId, mimeOf);
  if (module === null || form === null || look === null || !film.assets.has(form.asset)) return null;
  const score = film.modules.get('score.js');
  if (score !== undefined && !scoreSurvivesScene(score, sceneId)) return null;
  if ([...film.modules].some(([name, text]) => isExtraScoreTakeModule(name) && !scoreSurvivesScene(text, sceneId))) return null;
  if (laid.items.length >= MAX_LAID_ITEMS || laid.items.filter((item) => item.kind === 'video').length >= MAX_LAID_VIDEOS) return null;
  const dur = round(Math.min(MAX_LAID_SECONDS, part.filmDur));
  if (dur < MIN_LAID_SECONDS) return null;
  const captions = clipSceneCaptions(module);
  // Captions the page cannot read would be lost on the way.
  if (captions === null && namesCaptions(module)) return null;
  const before = parts.map((each, at): LaidPart => ({ key: laidSceneKey(each.key, at), start: each.playStart, dur: each.playDur, label: each.label }));
  const after = partsWithout(parts, index);
  const name = cleanLaidName(part.label);
  const from = form.from + (part.trimFrom ?? 0);
  const level = isLaidMuted(laid, sceneId, form.asset) ? 0 : look.level;
  const place = film.modules.has(SCENES_MODULE) ? sceneEntry(film, sceneId) : { desc: '' };
  const lang = clipCaptionLang(module);
  const item: LaidItem = {
    id: id ?? newLaidId(laid.items.map((each) => each.id)),
    kind: 'video',
    asset: form.asset,
    scene: after[index]!.key,
    at: next.piece === undefined ? 0 : round(next.piece.from),
    dur,
    ...(from > 0 ? { from: round(from) } : {}),
    ...(level < 1 ? { level } : {}),
    fit: look.fit,
    ...(name === undefined ? {} : { name }),
    ...laidSaidFields(captions?.lines ?? [], lang),
    was: sceneId,
    ...(place.next === undefined ? {} : { next: place.next }),
    ...(place.desc === '' ? {} : { desc: place.desc }),
  };
  const end = after.reduce((most, each) => Math.max(most, each.start + each.dur), 0);
  const landing = (start: number): number => (start > end - MIN_LAID_SECONDS ? Math.max(0, end - SOUND_END_ROOM) : start + SOUND_NUDGE);
  const kept = laid.items.map((each) => {
    const span = each.scene === sceneId ? laidSpan(each, before) : null;
    if (span === null) return each;
    const time = landing(span.start);
    const there = after[laidPartAt(after, time)];
    return there === undefined ? each : { ...each, scene: there.key, at: round(Math.max(0, time - there.start)) };
  });
  // Over whatever was drawn under titles while the scene played, so it shows as it did.
  const under = laid.items.findLastIndex((each) => backPictureIn(each, before, part.playStart, part.playStart + part.playDur));
  const record: LaidRecord = { ...laid, items: kept.toSpliced(under + 1, 0, item) };
  if (laidVideosLeftOut(record.items, after).has(item.id)) return null;
  const text = serializeLaidRecord(record);
  if (text === null || parseLaidRecord(text).items.every((each) => each.id !== item.id) || !laidTextFits(text)) return null;
  const goneTitles = movedTitles(film, sceneId, titlePartsOf(parts), titlePartsOf(parts.filter((_, at) => at !== index).map((each, at) => (at < index ? each : { ...each, playStart: each.playStart - part.playDur }))));
  const titles = goneTitles === null ? null : serializeHandTitles(goneTitles);
  if (goneTitles !== null && titles === null) return null;
  const modules = new Map([...film.modules, [LAID_MODULE, text]]);
  if (titles !== null) modules.set(HAND_TITLES_MODULE, titles);
  const removed = removeVideoScene({ ...film, modules }, sceneId, form.asset);
  if (removed === null || removed.removed.assetGone) return null;
  return { scenes: removed.scenes, laid: text, item, titles };
}
