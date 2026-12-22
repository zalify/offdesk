/**
 * "Add at playhead" from the Media tab: the file laid over the film where the playhead is, shown whole (`fit:
 * contain`). A picture fills the frame as far as its shape lets it (a see-through logo sits further in) for a few
 * seconds, ending by the film's end; a video plays its whole length, carrying the words and description it had.
 */

import {
  MAX_LAID_DESC_CHARS,
  MAX_RECORDING_FILM_SECONDS,
  PHOTO_DEFAULT_SECONDS,
  cleanLaidName,
  cleanPhotoDesc,
  clipSceneCaptions,
  isMediaSceneId,
  isPageAddedFile,
  laidFilmEnd,
  laidSaidFields,
  laidStart,
  namesFile,
  placeLaidAt,
  type Film,
  type LaidItem,
  type LaidPart,
  type LaidRecord,
} from '@openartifactsai/motion-core';
import { toast } from '@openartifactsai/ui';
import { layOver } from '../laid/add.ts';
import { laidNow } from '../laid/state.ts';
import { NO_ROOM } from '../laid/words.ts';
import { ADD_AT_PLAYHEAD } from './words.ts';
import { pictureBox } from './box.ts';
import type { MediaItem } from './items.ts';


const downToThousandths = (seconds: number): number => Math.floor(seconds * 1000) / 1000;

/** What a video brings along: what a laid copy of it says and its description, else its scene's captions and description. */
function carried(film: Film, record: LaidRecord, asset: string): Pick<LaidItem, 'said' | 'lang' | 'desc'> {
  const laid = record.items.find((item) => item.asset === asset && item.kind === 'video');
  if (laid !== undefined) return { ...laidSaidFields(laid.said ?? [], laid.lang), ...(laid.desc !== undefined ? { desc: laid.desc } : {}) };
  const scene = film.modules
    .map((module) => (/^scene-.+\.js$/.test(module.name) && namesFile(module.text, asset) ? module.name.slice(6, -3) : ''))
    .find((id) => isMediaSceneId(id));
  if (scene === undefined) return {};
  const module = film.modules.find((entry) => entry.name === `scene-${scene}.js`);
  const lines = module === undefined ? [] : (clipSceneCaptions(module.text)?.lines ?? []);
  const entry = film.scenes?.ok === true ? film.scenes.file.scenes.find((one) => one.id === scene) : undefined;
  const desc = cleanPhotoDesc(entry?.desc ?? '', MAX_LAID_DESC_CHARS);
  return { ...laidSaidFields(lines), ...(desc !== '' ? { desc } : {}) };
}

export interface LayFacts {
  film: Film;
  record: LaidRecord;
  parts: readonly LaidPart[];
  /** The film's shape, width over height. */
  filmRatio: number;
  /** Where the playhead is. */
  time: number;
  /** The picture's shape, or the video's length (once known). */
  ratio?: number;
  seconds?: number;
  logo: boolean;
}

/** Where the item is laid: the playhead, or for a picture early enough to end by the film's end. */
function layTime(item: MediaItem, facts: LayFacts, end: number): number {
  return item.kind === 'image' ? Math.max(0, Math.min(facts.time, end - PHOTO_DEFAULT_SECONDS)) : facts.time;
}

const filmEnd = (film: Film, record: LaidRecord, parts: readonly LaidPart[]): number =>
  laidFilmEnd(parts, record.items, (name) => film.assets.find((asset) => asset.name === name)?.mime.startsWith('video/') === true);

/** The new laid item for `item`, or `null` when nothing of it fits on the timeline. */
export function mediaLaidItem(item: MediaItem, facts: LayFacts, id: string): LaidItem | null {
  const { film, record, parts } = facts;
  const end = filmEnd(film, record, parts);
  const named = cleanLaidName(!isPageAddedFile(item.asset.name) || item.uses.some((use) => use.scene !== undefined) ? item.name : record.items.find((laid) => laid.asset === item.asset.name)?.name);
  const base: LaidItem = { id, kind: item.kind === 'image' ? 'photo' : 'video', asset: item.asset.name, ...(named !== undefined ? { name: named } : {}), scene: '', at: 0, dur: 1, fit: 'contain' };
  const placed = placeLaidAt(base, parts, layTime(item, facts, end));
  const start = placed.scene === '' ? null : laidStart({ ...placed, kind: 'video' }, parts);
  if (start === null) return null;
  if (item.kind === 'image') {
    const ratio = facts.ratio ?? facts.filmRatio;
    return { ...placed, kind: 'photo', dur: downToThousandths(Math.min(PHOTO_DEFAULT_SECONDS, end - start)), box: pictureBox(ratio, facts.filmRatio, facts.logo) };
  }
  const dur = downToThousandths(Math.min(facts.seconds ?? 0, MAX_RECORDING_FILM_SECONDS - start));
  return dur < 0.1 ? null : { ...placed, kind: 'video', dur, ...carried(film, record, item.asset.name) };
}

/** Lays `item` at the playhead as one undo step ("Add at playhead"); says why when it cannot. */
export function addMediaAtPlayhead(item: MediaItem, facts: Omit<LayFacts, 'record'>): string | null {
  const now = laidNow();
  const first = mediaLaidItem(item, { ...facts, record: now }, '');
  if (first === null) {
    toast.add({ title: NO_ROOM });
    return null;
  }
  return layOver((record, next) => mediaLaidItem(item, { ...facts, record }, next) ?? { ...first, id: next }, {
    at: layTime(item, { ...facts, record: now }, filmEnd(facts.film, now, facts.parts)),
    label: ADD_AT_PLAYHEAD,
  });
}
