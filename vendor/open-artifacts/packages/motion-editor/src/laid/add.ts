/**
 * Adding to what is laid over the film: a shape drawn on the picture, or a photo or a video from a file, placed at
 * the playhead on the scene there. Each is one undo step.
 */

import type { LocalPart } from '../footage/prepare.ts';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import {
  ASSET_MIMES,
  MAX_LAID_ITEMS,
  MAX_LAID_SECONDS,
  MAX_PAGE_VIDEO_BYTES,
  assetDocumentPath,
  laidHasRoom,
  laidSpan,
  newLaidId,
  placeLaidAt,
  upsertLaidItem,
  type LaidBox,
  type LaidWord,
  type LaidItem,
  type LaidRecord,
  type LaidShape,
} from '@openartifactsai/motion-core';
import { filmSource, writeFilmDocument } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { changeLaid, laidBlock, laidEndNow, laidNow, laidParts, selectLaid } from './state.ts';
import { LOCKED_WHY } from '../objects/words.ts';
import { NEW_LAID_SECONDS, centredBox, layInTurn, laidDisplayName, newShapeInk, shapeItem, type InTurn } from './model.ts';
import { currentInks } from '../titles/actions.ts';
import * as words from './words.ts';
import { pictureBox } from '../media/box.ts';

/** Why nothing can be laid now, or `null`. */
export function addBlock(record: LaidRecord = laidNow()): string | null {
  const block = laidBlock();
  if (block !== null) return block;
  if (laidParts().length === 0) return words.NO_SCENES;
  if (!laidHasRoom(record)) return words.NO_ROOM;
  return null;
}

function aspect(): number {
  const meta = useFilm.getState().meta;
  return meta !== null && meta.height > 0 ? meta.width / meta.height : 16 / 9;
}

/**
 * The new item placed at `at` (the playhead by default), on top of the others, as one undo step named `label`; `said`
 * is read out in place of the "added" toast.
 */
export function layOver(make: (record: LaidRecord, id: string) => LaidItem, { at, label = words.ADD_LAID, said }: { at?: number; label?: string; said?: string } = {}): string | null {
  const block = addBlock();
  if (block !== null) {
    toast.add({ title: block });
    return null;
  }
  let id = '';
  let name = '';
  const written = changeLaid(
    label,
    (record) => {
      id = newLaidId(record.items.map((item) => item.id));
      const item = placeLaidAt(make(record, id), laidParts(), at ?? usePlayback.getState().time);
      name = laidDisplayName(upsertLaidItem(record, item).items, item);
      return upsertLaidItem(record, item);
    },
  );
  if (written === null) return null;
  selectLaid(id);
  if (said !== undefined) announce(said);
  else toast.add({ title: words.added(name) });
  return id;
}

export function addShape(shape: LaidShape): string | null {
  const time = usePlayback.getState().time;
  const parts = laidParts();
  const end = laidEndNow();
  return layOver((record, id) => {
    const showing = record.items.filter((item) => {
      if (item.kind !== 'shape' || item.hidden === true) return false;
      const span = laidSpan(item, parts, end);
      return span !== null && span.start <= time && time < span.end;
    }).length;
    return shapeItem(shape, record, id, aspect(), newShapeInk(currentInks()), showing);
  });
}

const PICTURE_MIMES = ASSET_MIMES.filter((mime) => mime.startsWith('image/'));
const VIDEO_MIMES = ['video/mp4', 'video/webm'];

/** A name for the new asset: none of the film's. */
function assetName(base: string): string {
  const documents = filmSource.documents();
  for (let n = 1; ; n += 1) {
    const name = `${base}-${n}`;
    if (!documents.has(assetDocumentPath(name))) return name;
  }
}

function pictureSize(url: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ w: image.naturalWidth, h: image.naturalHeight });
    image.onerror = () => reject(new Error('not a picture'));
    image.src = url;
  });
}

function videoFacts(url: string): Promise<{ w: number; h: number; dur: number }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.onloadedmetadata = () => resolve({ w: video.videoWidth, h: video.videoHeight, dur: video.duration });
    video.onerror = () => reject(new Error('not a video'));
    video.src = url;
  });
}

/** Stores `file` as a new asset of the film: its name and what it is; says why when it cannot. */
async function storeMediaFile(file: File, kind: 'photo' | 'video'): Promise<{ name: string; facts: { w: number; h: number; dur: number } } | null> {
  const assets = maybeSession()?.assets ?? null;
  const mimes: readonly string[] = kind === 'photo' ? PICTURE_MIMES : VIDEO_MIMES;
  if (!mimes.includes(file.type) || (kind === 'video' && file.size > MAX_PAGE_VIDEO_BYTES)) {
    toast.add({ title: kind === 'photo' ? words.NOT_A_PICTURE : words.NOT_A_VIDEO });
    return null;
  }
  const local = URL.createObjectURL(file);
  let facts: { w: number; h: number; dur: number };
  try {
    facts = kind === 'photo' ? { ...(await pictureSize(local)), dur: NEW_LAID_SECONDS } : await videoFacts(local);
  } catch {
    toast.add({ title: kind === 'photo' ? words.NOT_A_PICTURE : words.NOT_A_VIDEO });
    return null;
  } finally {
    URL.revokeObjectURL(local);
  }
  if (assets === null) {
    toast.add({ title: words.COULDNT_STORE });
    return null;
  }
  const name = assetName(kind === 'photo' ? 'photo' : 'video');
  let url: string;
  try {
    url = (await assets.upload(file, { name })).url;
  } catch {
    toast.add({ title: words.COULDNT_STORE });
    return null;
  }
  if (!writeFilmDocument(assetDocumentPath(name), { ref: url, mime: file.type, w: facts.w, h: facts.h })) {
    toast.add({ title: words.COULDNT_STORE });
    return null;
  }
  return { name, facts };
}

/** Stores `file` as a new asset and lays it at the playhead; says why when it cannot. */
export async function addMediaFile(file: File, kind: 'photo' | 'video'): Promise<string | null> {
  const block = addBlock();
  if (block !== null) {
    toast.add({ title: block });
    return null;
  }
  const stored = await storeMediaFile(file, kind);
  if (stored === null) return null;
  const { name, facts } = stored;
  const ratio = facts.h > 0 ? facts.w / facts.h : 1;
  const label = file.name.replace(/\.[^.]+$/, '').trim().slice(0, 60);
  return layOver((record, id) => ({
    id,
    kind,
    asset: name,
    ...(label !== '' && !/[\p{Cc}\p{Cf}]/u.test(label) ? { name: label } : {}),
    scene: '',
    at: 0,
    dur: kind === 'video' && Number.isFinite(facts.dur) && facts.dur > 0.1 ? Math.min(facts.dur, 300) : NEW_LAID_SECONDS,
    box: centredBox(0.4, ratio, aspect()),
    ...(kind === 'video' ? { from: 0, level: 1 } : {}),
  }));
}

/** Lays an asset the film already has (`kind` by its mime) at the playhead; for other parts of the page to call. */
export function layAsset(asset: string, kind: 'photo' | 'video', size: { w: number; h: number }, dur?: number): string | null {
  const ratio = size.h > 0 ? size.w / size.h : 1;
  return layOver((record, id) => ({
    id,
    kind,
    asset,
    scene: '',
    at: 0,
    dur: dur !== undefined && dur > 0.1 ? Math.min(dur, 300) : NEW_LAID_SECONDS,
    box: centredBox(0.4, ratio, aspect()),
    ...(kind === 'video' ? { from: 0, level: 1 } : {}),
  }));
}

/**
 * Stores a video part another part of the page made (trimmed and converted already) and lays it on its own row at
 * the playhead, shown whole inside the picture (`fit: contain`); `said` is read out once it is in. One undo step takes
 * it off again. The new item's id, or why it could not go in.
 */
export async function layVideoPart(
  video: Blob,
  size: { w: number; h: number },
  dur: number,
  said: string,
  local?: LocalPart,
  from = 0,
  captions?: LaidWord[],
): Promise<{ id: string } | { problem: string }> {
  const block = addBlock();
  if (block !== null) return { problem: block };
  const assets = maybeSession()?.assets ?? null;
  if (assets === null) return { problem: words.COULDNT_STORE };
  const name = assetName('video');
  let url: string;
  try {
    url = local?.ref ?? (await assets.upload(video, { name })).url;
  } catch {
    return { problem: words.COULDNT_STORE };
  }
  if (!writeFilmDocument(assetDocumentPath(name), local ?? { ref: url, mime: video.type, w: size.w, h: size.h }))
    return { problem: words.COULDNT_STORE };
  const id = layOver(
    (record, next) => ({
      id: next,
      kind: 'video',
      asset: name,
      scene: '',
      at: 0,
      dur: Math.min(Math.max(dur, 0.1), MAX_LAID_SECONDS),
      fit: 'contain',
      from,
      ...(captions?.length ? { said: captions } : {}),
      level: 1,
    }),
    { said },
  );
  return id === null ? { problem: words.COULDNT_STORE } : { id };
}

/**
 * Stores a picked photo and lays it on its own row at the playhead: as big as the picture lets it, centred, shown whole,
 * for `length` seconds or until the film ends; `desc` says what it shows. The new item's id, or why it could not go in.
 */
export async function layPhotoPart(
  photo: Blob,
  shape: { w: number; h: number; logo: boolean },
  length: number,
  desc: string,
  said: string,
): Promise<{ id: string } | { problem: string }> {
  const block = addBlock();
  if (block !== null) return { problem: block };
  const assets = maybeSession()?.assets ?? null;
  if (assets === null) return { problem: words.COULDNT_STORE };
  const name = assetName('photo');
  let url: string;
  try {
    url = (await assets.upload(photo, { name })).url;
  } catch {
    return { problem: words.COULDNT_STORE };
  }
  if (!writeFilmDocument(assetDocumentPath(name), { ref: url, mime: photo.type, w: shape.w, h: shape.h })) return { problem: words.COULDNT_STORE };
  const left = (useFilm.getState().meta?.duration ?? 0) - usePlayback.getState().time;
  const id = layOver(
    (record, next) => ({
      id: next,
      kind: 'photo',
      asset: name,
      scene: '',
      at: 0,
      dur: Math.min(MAX_LAID_SECONDS, Math.max(0.1, left > 0.1 ? Math.min(length, left) : length)),
      fit: 'contain',
      box: pictureBox(shape.h > 0 ? shape.w / shape.h : 1, aspect(), shape.logo),
      ...(desc === '' ? {} : { desc }),
    }),
    { said },
  );
  return id === null ? { problem: words.COULDNT_STORE } : { id };
}

/** A prepared file of several to lay on rows one after another. */
export interface FileInTurn {
  local?: LocalPart;
  from?: number;
  file: Blob;
  kind: 'photo' | 'video';
  w: number;
  h: number;
  seconds: number;
  /** A photo that is a logo, set on a plate. */
  logo?: boolean;
  desc?: string;
}

/** Where `lengths` would go laid one after another from the playhead, or `null` when the rows can't take them all. */
export function planInTurn(files: readonly InTurn[], record: LaidRecord = laidNow()): { starts: number[]; seconds: number[] } | null {
  if (laidBlock() !== null || laidParts().length === 0 || record.items.length + files.length > MAX_LAID_ITEMS) return null;
  if (files.some((file) => file.seconds > MAX_LAID_SECONDS)) return null;
  return layInTurn(files, usePlayback.getState().time, laidEndNow(record));
}

/**
 * Stores several files and lays each on a row of its own, one after another from the playhead, as one undo step
 * named `label`. `null` when the rows can't take them all; else the new items' ids, or why they could not go in.
 */
export async function layFilesInTurn(files: readonly FileInTurn[], label: string): Promise<{ ids: string[] } | { problem: string } | null> {
  const plan = planInTurn(files.map((file) => ({ seconds: file.seconds, photo: file.kind === 'photo' })));
  if (plan === null) return null;
  const assets = maybeSession()?.assets ?? null;
  if (assets === null) return { problem: words.COULDNT_STORE };
  const names: string[] = [];
  for (const file of files) {
    const name = assetName(file.kind);
    try {
      const url = file.local?.ref ?? (await assets.upload(file.file, { name })).url;
      if (!writeFilmDocument(assetDocumentPath(name), file.local ?? { ref: url, mime: file.file.type, w: file.w, h: file.h }))
        return { problem: words.COULDNT_STORE };
    } catch {
      return { problem: words.COULDNT_STORE };
    }
    names.push(name);
  }
  const ids: string[] = [];
  const written = changeLaid(label, (now) => {
    let next = now;
    ids.length = 0;
    for (const [index, file] of files.entries()) {
      const id = newLaidId(next.items.map((item) => item.id));
      ids.push(id);
      const dur = plan.seconds[index]!;
      const item: LaidItem =
        file.kind === 'photo'
          ? {
              id,
              kind: 'photo',
              asset: names[index]!,
              scene: '',
              at: 0,
              dur,
              fit: 'contain',
              box: pictureBox(file.h > 0 ? file.w / file.h : 1, aspect(), file.logo === true),
              ...(file.desc === undefined || file.desc === '' ? {} : { desc: file.desc }),
            }
          : { id, kind: 'video', asset: names[index]!, scene: '', at: 0, dur, fit: 'contain', from: file.from ?? 0, level: 1 };
      next = upsertLaidItem(next, placeLaidAt(item, laidParts(), plan.starts[index]!));
    }
    return next;
  });
  return written === null || ids.length === 0 ? { problem: words.COULDNT_STORE } : { ids };
}

/** One file of a recorded take, to lay on its own row. */
export interface TakeFile {
  video: Blob;
  w: number;
  h: number;
  name: string;
  /** Has the recording's voice: the only one of the take heard. */
  heard: boolean;
  /** The face's circle in the picture; `null` for the recording itself, shown whole. */
  circle: LaidBox | null;
}

/**
 * Lays a recorded take at the playhead, each file on a row of its own, as one undo step. `null` when the rows can't
 * take them all (the take then goes in as a scene); else the first item's id, or why it could not go in.
 */
export async function layTakeFiles(files: readonly TakeFile[], seconds: number): Promise<{ id: string } | { problem: string } | null> {
  const record = laidNow();
  if (laidBlock() !== null || laidParts().length === 0 || record.items.length + files.length > MAX_LAID_ITEMS) return null;
  const assets = maybeSession()?.assets ?? null;
  if (assets === null) return { problem: words.COULDNT_STORE };
  const names: string[] = [];
  for (const file of files) {
    const name = assetName('video');
    let url: string;
    try {
      url = (await assets.upload(file.video, { name })).url;
    } catch {
      return { problem: words.COULDNT_STORE };
    }
    if (!writeFilmDocument(assetDocumentPath(name), { ref: url, mime: file.video.type, w: file.w, h: file.h })) return { problem: words.COULDNT_STORE };
    names.push(name);
  }
  const at = usePlayback.getState().time;
  const ids: string[] = [];
  const written = changeLaid(words.ADD_LAID, (now) => {
    let next = now;
    ids.length = 0;
    for (const [index, file] of files.entries()) {
      const id = newLaidId(next.items.map((item) => item.id));
      ids.push(id);
      const item: LaidItem = {
        id,
        kind: 'video',
        asset: names[index]!,
        name: file.name,
        scene: '',
        at: 0,
        dur: Math.min(Math.max(seconds, 0.1), MAX_LAID_SECONDS),
        from: 0,
        ...(file.heard ? {} : { level: 0 }),
        ...(file.circle === null ? { fit: 'contain' as const } : { box: file.circle, circle: true as const }),
      };
      next = upsertLaidItem(next, placeLaidAt(item, laidParts(), at));
    }
    return next;
  });
  const first = ids[0];
  return written === null || first === undefined ? { problem: words.COULDNT_STORE } : { id: first };
}

/**
 * Puts a converted video in place of laid video `item`'s file: the same row, time and look, its new length, one undo
 * step. `null` when it went in; else why not.
 */
export async function swapLaidVideo(
  item: LaidItem,
  video: Blob,
  size: { w: number; h: number },
  dur: number,
  said?: string,
  local?: LocalPart,
  from = 0,
  captions?: LaidWord[],
): Promise<string | null> {
  const block = replaceBlock(item);
  if (block !== undefined) return block ?? words.REPLACE_FAILED;
  const assets = maybeSession()?.assets ?? null;
  if (assets === null) return words.REPLACE_FAILED;
  const name = assetName('video');
  let url: string;
  try {
    url = local?.ref ?? (await assets.upload(video, { name })).url;
  } catch {
    return words.REPLACE_FAILED;
  }
  if (!writeFilmDocument(assetDocumentPath(name), local ?? { ref: url, mime: video.type, w: size.w, h: size.h })) return words.REPLACE_FAILED;
  let found = false;
  const written = changeLaid(
    words.replacePrompt('video'),
    (record) => ({
      ...record,
      items: record.items.map((each) => {
        if (each.id !== item.id || each.asset !== item.asset) return each;
        found = true;
        const { from: _from, said: _said, lang: _lang, desc: _desc, ...rest } = each;
        return {
          ...rest,
          asset: name,
          ...(from ? { from } : {}),
          ...(captions?.length ? { said: captions } : {}),
          dur: Math.min(Math.max(dur, 0.1), MAX_LAID_SECONDS),
        };
      }),
    }),
    said,
  );
  return written !== null && found ? null : words.REPLACE_FAILED;
}

/**
 * Whether a laid photo or video can be replaced by a file: `null` when it is not one to replace (a piece of a scene's
 * own video stands on the same file), else why not now, or `undefined` when it can.
 */
export function replaceBlock(item: LaidItem, record: LaidRecord = laidNow()): string | null | undefined {
  if (item.kind !== 'photo' && item.kind !== 'video') return null;
  if (record.items.some((each) => each.of !== undefined && each.asset === item.asset)) return null;
  const block = laidBlock();
  if (block !== null) return block;
  if (item.kind === 'video' && item.locked === true) return LOCKED_WHY;
  return undefined;
}

/**
 * Puts the file in the place of a laid photo or video, as one undo step: it keeps its place on the picture and in
 * time (a video goes on as long as the new one plays), and what was said in the old one is let go.
 */
export async function replaceMediaFile(file: File, item: LaidItem): Promise<boolean> {
  const kind = item.kind === 'video' ? 'video' : 'photo';
  const block = replaceBlock(item);
  if (block !== undefined) {
    if (block !== null) toast.add({ title: block });
    return false;
  }
  const stored = await storeMediaFile(file, kind);
  if (stored === null) return false;
  const { name, facts } = stored;
  const length = Number.isFinite(facts.dur) && facts.dur > 0.1 ? Math.min(facts.dur, MAX_LAID_SECONDS) : null;
  let found = false;
  const written = changeLaid(
    words.replacePrompt(kind),
    (record) => ({
      ...record,
      items: record.items.map((each) => {
        if (each.id !== item.id || each.asset !== item.asset) return each;
        found = true;
        const { from: _from, said: _said, lang: _lang, desc: _desc, ...rest } = each;
        return { ...rest, asset: name, ...(kind === 'video' && length !== null ? { dur: length } : {}) };
      }),
    }),
    words.mediaReplaced(kind),
  );
  if (written === null) return false;
  if (!found) toast.add({ title: words.REPLACE_FAILED });
  return found;
}
