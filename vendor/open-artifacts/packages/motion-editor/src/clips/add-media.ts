/**
 * Adding photos, and several files at once, through the add dialog: a photo becomes a scene that shows it (stored as
 * a WebP small enough to upload), several files become scenes in the order picked. Each add is one undo step.
 */

import { announce } from '@openartifactsai/editor-kit';
import type { DocumentValue } from '@openartifactsai/live-store';
import {
  FILM_SCRIPT_PATH,
  MAX_PAGE_VIDEO_BYTES,
  MIN_CLIP_SCENE_SECONDS,
  PHOTO_DEFAULT_SECONDS,
  SCENES_MODULE,
  addPhotoRoom,
  addPhotoScene,
  addVideoScene,
  addVideoRoom,
  addedMediaRequest,
  addedMediaWords,
  assetDocumentPath,
  cleanPhotoDesc,
  isModuleDocument,
  moduleDocumentPath,
  newPhotoSceneId,
  newVideoSceneId,
  photoAssetName,
  photoPlateFor,
  readPhotoPixels,
  roundToMs,
  sceneModuleName,
  sniffImageMime,
  videoSceneAsset,
  type AddVideoFilm,
  type AddedMediaKind,
} from '@openartifactsai/motion-core';
import { prepareVideo } from '../footage/prepare.ts';
import { VideoPartError, readVideoFile } from '@openartifactsai/motion-export';
import { sendAgentRequest, type RequestOutcome } from '../agent/send.ts';
import { filmSource, type FilmDocuments } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { agentName, useWorking } from '../stores/working.ts';
import {
  ADD_AT_ONCE,
  ADD_PHOTOS,
  addVideoAvailable,
  backToPick,
  endRun,
  filmFor,
  isRunning,
  isVideoFileLike,
  pickVideoFile,
  placeOf,
  roomWords,
  startRun,
  useAddVideo,
  type AddedMedia,
  type BatchFile,
  type BatchNote,
  type PickedPhoto,
} from './add-video.ts';
import { addedSummary, blockNote, fitRows, isReady, moveRowUp, rowRoom } from './batch-list.ts';
import { moduleDocuments, writeStep } from './edits.ts';
import { isPhotoFileLike } from './media-kinds.ts';
import * as words from './words.ts';
import { layFilesInTurn, layPhotoPart, planInTurn, type FileInTurn } from '../laid/add.ts';

/** The longest side a stored photo keeps. */
const PHOTO_LONG_SIDE = 3840;
/** The fewest pixels a side is shrunk to before giving up on fitting the upload. */
const PHOTO_SHORTEST_SIDE = 480;
const QUALITIES = [0.9, 0.8, 0.7, 0.55];
/** Larger pictures than this are refused before they are read. */
const MAX_PHOTO_FILE_BYTES = 64 * 1024 * 1024;


/** `source` painted on a fresh canvas whose long side is `longSide`; `null` when the browser gives no 2D canvas. */
function paintAt(source: CanvasImageSource, [width, height]: readonly [number, number], longSide: number): HTMLCanvasElement | null {
  const ratio = longSide / Math.max(width, height);
  const canvas = Object.assign(document.createElement('canvas'), {
    width: Math.max(1, Math.round(ratio * width)),
    height: Math.max(1, Math.round(ratio * height)),
  });
  const pen = canvas.getContext('2d');
  if (pen === null) return null;
  pen.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Whether the page may read the canvas back (a picture that pulls in outside files may taint it). */
function readable(canvas: HTMLCanvasElement): boolean {
  try {
    canvas.getContext('2d')?.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false;
  }
}

class PhotoProblem extends Error {
  constructor(readonly said: string) {
    super(said);
  }
}

async function pictureOf(file: Blob): Promise<ImageBitmap> {
  const head = new Uint8Array(await file.slice(0, 4096).arrayBuffer());
  const mime = sniffImageMime(head);
  if (mime === null) throw new PhotoProblem(words.NOT_A_PICTURE);
  if (mime === 'image/svg+xml') {
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode().catch(() => {
        throw new PhotoProblem(words.CANT_READ_PICTURE);
      });
      const drawn = paintAt(image, [image.naturalWidth || 1024, image.naturalHeight || 1024], 2048);
      if (drawn === null) throw new PhotoProblem(words.CANT_READ_PICTURE);
      if (!readable(drawn)) throw new PhotoProblem(words.SVG_REFUSED);
      return await createImageBitmap(drawn);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  try {
    return await createImageBitmap(file);
  } catch {
    throw new PhotoProblem(words.CANT_READ_PICTURE);
  }
}

/** How much of the picture is see-through, and how light it is, from a small copy. */
function lookOf(bitmap: ImageBitmap): { logo: boolean; light: number } {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) return { logo: false, light: 0.5 };
  context.drawImage(bitmap, 0, 0, 64, 64);
  return readPhotoPixels(context.getImageData(0, 0, 64, 64).data);
}

/** The picture as a file the store takes: WebP (else JPEG, PNG when see-through), smaller until it fits the upload. */
async function encodePhoto(bitmap: ImageBitmap, clear: boolean): Promise<{ blob: Blob; mime: string; width: number; height: number }> {
  const longest = Math.max(bitmap.width, bitmap.height);
  for (let side = Math.min(PHOTO_LONG_SIDE, longest); side >= Math.min(longest, PHOTO_SHORTEST_SIDE); side = Math.floor(side * 0.75)) {
    const canvas = paintAt(bitmap, [bitmap.width, bitmap.height], side);
    if (canvas === null) break;
    for (const quality of QUALITIES) {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
      const usable =
        blob !== null && blob.type === 'image/webp'
          ? blob
          : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, clear ? 'image/png' : 'image/jpeg', quality));
      if (usable !== null && usable.size <= MAX_PAGE_VIDEO_BYTES) return { blob: usable, mime: usable.type, width: canvas.width, height: canvas.height };
    }
  }
  throw new PhotoProblem(words.PICTURE_TOO_LARGE);
}

/** Reads a picked photo and shows it to set its length and words. */
export async function pickPhotoFile(file: File): Promise<void> {
  if (file.size > MAX_PHOTO_FILE_BYTES) {
    backToPick(words.PICTURE_TOO_LARGE);
    return;
  }
  useAddVideo.setState({ phase: 'reading', file, error: null, kind: 'photo' });
  let bitmap: ImageBitmap;
  try {
    bitmap = await pictureOf(file);
  } catch (error) {
    if (useAddVideo.getState().file === file) backToPick(error instanceof PhotoProblem ? error.said : words.CANT_READ_PICTURE);
    return;
  }
  const state = useAddVideo.getState();
  if (!state.open || state.file !== file) {
    bitmap.close();
    return;
  }
  const room = addPhotoRoom(filmFor(filmSource.documents()));
  const longest = room.ok ? room.longest : 0;
  const look = lookOf(bitmap);
  const photo: PickedPhoto = {
    file,
    url: URL.createObjectURL(file),
    width: bitmap.width,
    height: bitmap.height,
    ...look,
    length: Math.min(PHOTO_DEFAULT_SECONDS, Math.max(MIN_CLIP_SCENE_SECONDS, longest)),
    desc: '',
  };
  bitmap.close();
  useAddVideo.setState({ phase: 'photo', photo, longest, error: room.ok ? null : roomWords(room.reason === 'form' ? 'form' : room.reason) });
}

export function setPhotoLength(seconds: number): void {
  const { photo, longest } = useAddVideo.getState();
  if (photo === null || !Number.isFinite(seconds)) return;
  useAddVideo.setState({ photo: { ...photo, length: roundToMs(Math.min(Math.max(seconds, MIN_CLIP_SCENE_SECONDS), Math.max(MIN_CLIP_SCENE_SECONDS, longest))) } });
}

export function setPhotoDesc(text: string): void {
  const { photo } = useAddVideo.getState();
  if (photo !== null) useAddVideo.setState({ photo: { ...photo, desc: text } });
}

/** The film's ground as red, green and blue, black when it says none that reads. */
function groundOf(documents: FilmDocuments): number[] {
  const scenes = documents.get(moduleDocumentPath(SCENES_MODULE));
  let background = '';
  try {
    if (isModuleDocument(scenes)) background = String((JSON.parse(scenes.text) as { background?: unknown }).background ?? '');
  } catch {
    background = '';
  }
  const hex = /^#([0-9a-f]{6})$/i.exec(background)?.[1];
  return hex === undefined ? [0, 0, 0] : [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
}

const takenIn =
  (documents: FilmDocuments, assetOf: (id: string) => string) =>
  (candidate: string): boolean =>
    documents.has(moduleDocumentPath(sceneModuleName(candidate))) ||
    documents.has(assetDocumentPath(assetOf(candidate))) ||
    (filmFor(documents).scenes ?? '').includes(`"${candidate}"`);

interface Written {
  changes: Map<string, DocumentValue | null>;
  id: string;
  film: AddVideoFilm;
}

/** The documents that add the photo to the film as it is now, uploading its picture; why not, as words. */
async function photoChanges(photo: PickedPhoto, seconds: number, after: string | null): Promise<Written | string> {
  const assets = maybeSession()?.assets ?? null;
  if (assets === null) return words.COULDNT_ADD;
  const bitmap = await pictureOf(photo.file);
  let encoded: Awaited<ReturnType<typeof encodePhoto>>;
  try {
    encoded = await encodePhoto(bitmap, photo.logo);
  } finally {
    bitmap.close();
  }
  const documents = filmSource.documents();
  const id = newPhotoSceneId(takenIn(documents, (candidate) => photoAssetName(candidate, encoded.mime)));
  if (id === null) return words.COULDNT_ADD;
  const name = photoAssetName(id, encoded.mime);
  const url = (await assets.upload(encoded.blob, { name })).url;
  const now = filmFor(filmSource.documents());
  const plate = photo.logo ? photoPlateFor(photo.light, groundOf(filmSource.documents())) : null;
  const texts = addPhotoScene(now, {
    id,
    dur: seconds,
    look: { mime: encoded.mime, logo: photo.logo, plate },
    desc: photo.desc,
    width: encoded.width,
    height: encoded.height,
    after,
  });
  if (texts === null) {
    const room = addPhotoRoom(now);
    return room.ok ? words.COULDNT_ADD : roomWords(room.reason);
  }
  const changes = moduleDocuments(
    new Map([
      [SCENES_MODULE, texts.scenes],
      [sceneModuleName(id), texts.module],
    ]),
  );
  changes.set(assetDocumentPath(name), { ref: url, mime: encoded.mime as 'image/webp', w: encoded.width, h: encoded.height });
  if (texts.script !== null) changes.set(FILM_SCRIPT_PATH, { code: texts.script });
  return { changes, id, film: now };
}

/** Stores the photo and adds its scene. */
export async function addPhoto(): Promise<void> {
  const state = useAddVideo.getState();
  const photo = state.photo;
  if (photo === null || state.phase !== 'photo') return;
  if (useWorking.getState().activity === 'working') {
    useAddVideo.setState({ error: words.AGENT_WORKING_MEDIA(agentName()) });
    return;
  }
  const controller = startRun();
  useAddVideo.setState({ phase: 'saving', progress: 0, error: null });
  const fail = (said: string): void => {
    if (!isRunning(controller)) return;
    endRun(controller);
    useAddVideo.setState({ phase: 'photo', error: said });
  };
  if (state.toRow) {
    const laid = await layPhotoPart(photo.file, { w: photo.width, h: photo.height, logo: photo.logo }, photo.length, cleanPhotoDesc(photo.desc), words.PHOTO_ADDED_ON_ROW);
    if (!isRunning(controller)) return;
    if ('problem' in laid) return fail(laid.problem);
    endRun(controller);
    useAddVideo.setState({ phase: 'added', progress: 1, added: { scene: 0, blank: false, row: true, photo: true } });
    return;
  }
  let written: Written | string;
  try {
    written = await photoChanges({ ...photo, desc: cleanPhotoDesc(photo.desc) }, photo.length, state.after);
  } catch (error) {
    fail(error instanceof PhotoProblem ? error.said : words.COULDNT_ADD);
    return;
  }
  if (!isRunning(controller)) return;
  if (typeof written === 'string') return fail(written);
  if (!writeStep(written.changes, words.ADD_PHOTO, words.ADD_VIDEO_STALE)) return fail(words.COULDNT_ADD);
  endRun(controller);
  const scene = placeOf(filmSource.documents(), written.id);
  const blank = written.film.script.trim() === '' && written.film.scenes === null;
  announce(words.photoAddedAs(scene));
  useAddVideo.setState({ phase: 'added', progress: 1, added: { scene, blank, photo: true, sceneId: written.id } });
}

/** Reads what was picked or dropped: one video or photo as before, several as a list to add at once. */
export async function pickFiles(files: readonly File[]): Promise<void> {
  const { kind } = useAddVideo.getState();
  const wanted = kind === 'photo' ? files.filter(isPhotoFileLike) : files;
  if (wanted.length === 0) {
    backToPick(kind === 'photo' ? words.NOT_A_PICTURE : words.NOT_MEDIA);
    return;
  }
  if (wanted.length === 1) {
    const file = wanted[0]!;
    if (ADD_PHOTOS && isPhotoFileLike(file) && !isVideoFileLike(file)) await pickPhotoFile(file);
    else await pickVideoFile(file);
    return;
  }
  await readBatch(wanted);
}

/** Lays several files out to add at once: what each is and how much of it fits. */
async function readBatch(files: readonly File[]): Promise<void> {
  const taken = files.slice(0, ADD_AT_ONCE);
  const read: BatchFile[] = taken.map((file, key) => ({ key, file, kind: null, seconds: 0, start: 0, skip: null, facts: null, desc: '' }));
  useAddVideo.setState({ phase: 'reading', batch: read, batchAt: 0, error: null, file: null, notes: [] });
  for (const item of read) {
    if (isVideoFileLike(item.file)) {
      try {
        item.facts = await readVideoFile(item.file);
        item.kind = 'video';
      } catch (error) {
        item.skip = await rowProblem(error, item.file);
      }
    } else if (ADD_PHOTOS && isPhotoFileLike(item.file)) {
      if (item.file.size > MAX_PHOTO_FILE_BYTES) item.skip = words.TOO_LARGE;
      else item.kind = 'photo';
    } else item.skip = words.NOT_MEDIA_SHORT;
    if (!useAddVideo.getState().open) return;
  }
  const batch = fitRows(read, (item) => (item.kind === 'video' ? (item.facts?.duration ?? 0) : PHOTO_DEFAULT_SECONDS), filmFor(filmSource.documents()));
  const left = files.length - taken.length;
  useAddVideo.setState({ phase: 'batch', batch, error: left > 0 ? words.leftOut(left, ADD_AT_ONCE) : null });
}

/** Short words for why one file of several could not be added. */
async function rowProblem(error: unknown, file: Blob): Promise<string> {
  if (error instanceof PhotoProblem) return error.said === words.SVG_REFUSED || error.said === words.PICTURE_TOO_LARGE ? error.said : words.ROW_NOTES.unread;
  if (!(error instanceof VideoPartError)) return words.ROW_NOTES.failed;
  switch (error.problem) {
    case 'not-video':
      return words.ROW_NOTES['not-video'];
    case 'unreadable':
      return words.ROW_NOTES.unreadable;
    case 'no-encoder':
      return words.ROW_NOTES['cant-make'];
    case 'too-large':
      return words.ROW_NOTES['too-long'];
    case 'failed': {
      const readsAtAll = await file
        .slice(0, 16)
        .arrayBuffer()
        .then(() => true, () => false);
      return readsAtAll ? words.ROW_NOTES.failed : words.ROW_NOTES.unread;
    }
    default: {
      const never: never = error.problem;
      return never;
    }
  }
}

/**
 * Adds the batch's files in order, each as a scene after the one before; one undo step for all. A file that cannot be
 * prepared, stored or fitted is noted on its own row and the rest still go in.
 */
export async function addBatch(): Promise<void> {
  const state = useAddVideo.getState();
  const picked = state.batch ?? [];
  const batch = picked.filter(isReady);
  const assets = maybeSession()?.assets ?? null;
  if (state.phase !== 'batch' || batch.length === 0 || assets === null) return;
  if (useWorking.getState().activity === 'working') {
    useAddVideo.setState({ error: words.AGENT_WORKING_MEDIA(agentName()) });
    return;
  }
  if (state.toRow && planInTurn(batch.map((item) => ({ seconds: item.seconds, photo: item.kind === 'photo' }))) !== null) {
    await addBatchOnRows(picked, batch);
    return;
  }
  const controller = startRun();
  const before = filmFor(filmSource.documents());
  const all = new Map<string, DocumentValue | null>();
  const ids: string[] = [];
  const notes = new Map<number, BatchNote>();
  const note = (item: BatchFile, said: string, off = true): void => void notes.set(item.key, { key: item.key, name: item.file.name, said, off });
  let after = state.after;
  /** The film with what is added so far: each next file goes in after it. */
  const viewOf = (): FilmDocuments => {
    const view = new Map(filmSource.documents());
    for (const [path, value] of all) {
      if (value === null) view.delete(path);
      else view.set(path, value);
    }
    return view;
  };
  const take = (view: FilmDocuments, id: string, texts: { script: string | null; scenes: string; module: string }): void => {
    for (const [path, value] of moduleDocuments(new Map([[SCENES_MODULE, texts.scenes], [sceneModuleName(id), texts.module]]), view)) all.set(path, value);
    if (texts.script !== null) all.set(FILM_SCRIPT_PATH, { code: texts.script });
    ids.push(id);
    after = id;
  };
  for (const [index, item] of batch.entries()) {
    if (!isRunning(controller)) return;
    useAddVideo.setState({ phase: 'preparing', batchAt: index + 1, progress: 0 });
    try {
      if (item.kind === 'photo') {
        const bitmap = await pictureOf(item.file);
        const look = lookOf(bitmap);
        const encoded = await encodePhoto(bitmap, look.logo).finally(() => bitmap.close());
        const view = viewOf();
        const film = filmFor(view);
        const room = addPhotoRoom(film);
        if (!room.ok) {
          note(item, blockNote(room.reason));
          continue;
        }
        const id = newPhotoSceneId(takenIn(view, (candidate) => photoAssetName(candidate, encoded.mime)));
        if (id === null) {
          note(item, words.ROW_NOTES.failed);
          continue;
        }
        useAddVideo.setState({ phase: 'saving' });
        const name = photoAssetName(id, encoded.mime);
        const url = (await assets.upload(encoded.blob, { name })).url;
        const plate = look.logo ? photoPlateFor(look.light, groundOf(view)) : null;
        const texts = addPhotoScene(film, {
          id,
          dur: item.seconds,
          look: { mime: encoded.mime, logo: look.logo, plate },
          desc: cleanPhotoDesc(item.desc),
          width: encoded.width,
          height: encoded.height,
          after,
        });
        if (texts === null) {
          note(item, words.ROW_NOTES.length);
          continue;
        }
        all.set(assetDocumentPath(name), { ref: url, mime: encoded.mime as 'image/webp', w: encoded.width, h: encoded.height });
        take(view, id, texts);
      } else if (item.facts !== null) {
        const room = addVideoRoom(filmFor(viewOf()));
        if (!room.ok) {
          note(item, blockNote(room.reason));
          continue;
        }
        const part = await prepareVideo(item.file, {
          start: item.start,
          end: item.start + item.seconds,
          facts: item.facts,
          signal: controller.signal,
          onProgress: (progress) => {
            if (isRunning(controller)) useAddVideo.setState({ progress });
          },
        });
        if (!isRunning(controller)) return;
        useAddVideo.setState({ phase: 'saving' });
        const view = viewOf();
        const id = newVideoSceneId(takenIn(view, videoSceneAsset));
        if (id === null) {
          note(item, words.ROW_NOTES.failed);
          continue;
        }
        const url = part.local?.ref ?? (await assets.upload(part.file, { name: videoSceneAsset(id) })).url;
        const film = filmFor(view);
        const texts = addVideoScene(film, { id, from: part.from, dur: item.seconds, width: part.width, height: part.height, after });
        if (texts === null) {
          const now = addVideoRoom(film);
          note(item, now.ok ? words.ROW_NOTES.failed : blockNote(now.reason));
          continue;
        }
        all.set(assetDocumentPath(videoSceneAsset(id)), part.local ?? { ref: url, mime: 'video/mp4', w: part.width, h: part.height });
        take(view, id, texts);
        if (item.facts.hasSound && !part.sound) note(item, words.ADDED_WITHOUT_SOUND, false);
      }
    } catch (error) {
      if (controller.signal.aborted || !isRunning(controller)) return;
      note(item, await rowProblem(error, item.file));
    }
  }
  if (!isRunning(controller)) return;
  const blank = before.script.trim() === '' && before.scenes === null;
  const listed = [...notes.values()];
  const silent = listed.filter((each) => !each.off).length;
  const skipped = listed.length - silent + picked.filter((item) => !isReady(item) && item.skip !== words.LEFT_OUT).length;
  const order = picked.map((item) => item.key);
  const inOrder = listed.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  if (ids.length === 0) {
    endRun(controller);
    const videosOnly = batch.every((item) => item.kind === 'video');
    announce(addedSummary({ count: 0, first: 0, skipped, silent: 0, videosOnly }));
    useAddVideo.setState({ phase: 'added', progress: 1, notes: inOrder, added: { scene: 0, blank, count: 0, videos: videosOnly } });
    return;
  }
  if (!writeStep(all, words.ADD_FILES, words.ADD_VIDEO_STALE)) {
    endRun(controller);
    useAddVideo.setState({ phase: 'batch', progress: 0, batchAt: 0, error: words.COULDNT_ADD });
    return;
  }
  endRun(controller);
  const first = placeOf(filmSource.documents(), ids[0]!);
  const photos = ids.filter((id) => id.startsWith('photo-')).length;
  const videosOnly = photos === 0;
  announce(addedSummary({ count: ids.length, first, skipped, silent, videosOnly }));
  useAddVideo.setState({
    phase: 'added',
    progress: 1,
    notes: inOrder,
    added: { scene: first, blank, count: ids.length, photo: photos === ids.length, videos: videosOnly, sceneId: ids[0] },
  });
}

/**
 * Adds the batch's files on rows of their own, one after another from the playhead, as one undo step. A file that
 * cannot be prepared is noted on its own row and the rest still go in.
 */
async function addBatchOnRows(picked: readonly BatchFile[], batch: readonly BatchFile[]): Promise<void> {
  const controller = startRun();
  const notes = new Map<number, BatchNote>();
  const note = (item: BatchFile, said: string, off = true): void => void notes.set(item.key, { key: item.key, name: item.file.name, said, off });
  const ready: FileInTurn[] = [];
  for (const [index, item] of batch.entries()) {
    if (!isRunning(controller)) return;
    useAddVideo.setState({ phase: 'preparing', batchAt: index + 1, progress: 0 });
    try {
      if (item.kind === 'photo') {
        const bitmap = await pictureOf(item.file);
        const look = lookOf(bitmap);
        const encoded = await encodePhoto(bitmap, look.logo).finally(() => bitmap.close());
        ready.push({ file: encoded.blob, kind: 'photo', w: encoded.width, h: encoded.height, seconds: item.seconds, logo: look.logo, desc: cleanPhotoDesc(item.desc) });
      } else if (item.facts !== null) {
        const part = await prepareVideo(item.file, {
          start: item.start,
          end: item.start + item.seconds,
          facts: item.facts,
          signal: controller.signal,
          onProgress: (progress) => {
            if (isRunning(controller)) useAddVideo.setState({ progress });
          },
        });
        if (!isRunning(controller)) return;
        ready.push({
          file: part.file,
          ...(part.local ? { local: part.local, from: part.from } : {}),
          kind: 'video',
          w: part.width,
          h: part.height,
          seconds: item.seconds,
        });
        if (item.facts.hasSound && !part.sound) note(item, words.ADDED_WITHOUT_SOUND, false);
      }
    } catch (error) {
      if (controller.signal.aborted || !isRunning(controller)) return;
      note(item, await rowProblem(error, item.file));
    }
  }
  if (!isRunning(controller)) return;
  useAddVideo.setState({ phase: 'saving' });
  const listed = [...notes.values()];
  const silent = listed.filter((each) => !each.off).length;
  const skipped = listed.length - silent + picked.filter((item) => !isReady(item) && item.skip !== words.LEFT_OUT).length;
  const order = picked.map((item) => item.key);
  const inOrder = listed.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key));
  const videosOnly = ready.every((file) => file.kind === 'video');
  const photos = ready.every((file) => file.kind === 'photo');
  const laid = ready.length === 0 ? { ids: [] } : await layFilesInTurn(ready, words.ADD_FILES);
  if (!isRunning(controller)) return;
  endRun(controller);
  if (laid === null || 'problem' in laid) {
    useAddVideo.setState({ phase: 'batch', progress: 0, batchAt: 0, error: laid === null ? words.COULDNT_ADD : laid.problem });
    return;
  }
  const count = laid.ids.length;
  announce(count === 0 ? addedSummary({ count: 0, first: 0, skipped, silent: 0, videosOnly }) : photos && skipped === 0 && count === 1 ? words.PHOTO_ADDED_ON_ROW : words.rowsAdded(count, skipped, silent, videosOnly));
  useAddVideo.setState({ phase: 'added', progress: 1, notes: inOrder, added: { scene: 0, blank: false, count, row: count > 0, photo: count > 0 && photos, videos: videosOnly } });
}

/** Leaves one file of the batch out, or puts it back. */
export function toggleBatchFile(key: number): void {
  const { batch, phase } = useAddVideo.getState();
  const item = batch?.find((each) => each.key === key);
  if (batch == null || item === undefined || item.kind === null || phase !== 'batch') return;
  const leaving = item.skip === null;
  if (!leaving && item.skip !== words.LEFT_OUT) return;
  useAddVideo.setState({ batch: batch.map((each) => (each === item ? { ...each, skip: leaving ? words.LEFT_OUT : null } : each)) });
  if (leaving) announce(words.leftOutNamed(item.file.name));
}

/** Moves a file of the batch above the one before it that will be added. */
export function moveBatchFileUp(key: number): void {
  const { batch, phase } = useAddVideo.getState();
  if (batch == null || phase !== 'batch') return;
  const index = batch.findIndex((each) => each.key === key);
  const moved = moveRowUp(batch, index);
  if (moved === null) return;
  useAddVideo.setState({ batch: moved.rows });
  announce(words.movedTo(batch[index]!.file.name, moved.place, moved.total));
}

/** Opens one file of the batch to choose its part (a video) or its length and words (a photo). */
export async function editBatchFile(key: number): Promise<void> {
  const { batch, phase } = useAddVideo.getState();
  const index = batch?.findIndex((each) => each.key === key) ?? -1;
  const row = batch?.[index];
  if (batch == null || row === undefined || phase !== 'batch' || !isReady(row)) return;
  const longest = Math.max(row.seconds, rowRoom(batch, index, filmFor(filmSource.documents())));
  if (row.kind === 'video' && row.facts !== null) {
    useAddVideo.setState({ editing: key, phase: 'choose', file: row.file, facts: row.facts, url: URL.createObjectURL(row.file), start: row.start, end: roundToMs(row.start + row.seconds), longest, error: null });
    return;
  }
  if (row.kind !== 'photo') return;
  useAddVideo.setState({ editing: key, phase: 'reading', error: null });
  let bitmap: ImageBitmap;
  try {
    bitmap = await pictureOf(row.file);
  } catch (error) {
    if (useAddVideo.getState().editing === key) useAddVideo.setState({ editing: null, phase: 'batch', error: error instanceof PhotoProblem ? error.said : words.CANT_READ_PICTURE });
    return;
  }
  const look = lookOf(bitmap);
  const photo: PickedPhoto = { file: row.file, url: URL.createObjectURL(row.file), width: bitmap.width, height: bitmap.height, ...look, length: row.seconds, desc: row.desc };
  bitmap.close();
  if (useAddVideo.getState().editing !== key) {
    URL.revokeObjectURL(photo.url);
    return;
  }
  useAddVideo.setState({ phase: 'photo', photo, longest });
}

/** Back to the list from trimming or editing a file: `keep` writes what was chosen into its row. */
export function endBatchEdit(keep: boolean): void {
  const state = useAddVideo.getState();
  const key = state.editing;
  const row = state.batch?.find((each) => each.key === key);
  if (key === null || row === undefined || state.batch === null) return;
  let next: BatchFile = row;
  if (keep && row.kind === 'video' && state.facts !== null) next = { ...row, start: state.start, seconds: roundToMs(state.end - state.start) };
  if (keep && row.kind === 'photo' && state.photo !== null) next = { ...row, seconds: state.photo.length, desc: state.photo.desc };
  if (state.url !== null) URL.revokeObjectURL(state.url);
  if (state.photo !== null) URL.revokeObjectURL(state.photo.url);
  useAddVideo.setState({
    batch: state.batch.map((each) => (each === row ? next : each)),
    editing: null,
    backTo: key,
    phase: 'batch',
    file: null,
    url: null,
    facts: null,
    photo: null,
    start: 0,
    end: 0,
    error: null,
  });
  if (keep) announce(words.nowSeconds(row.file.name, Math.round(next.seconds * 10) / 10));
}

/** Asks the agent to fit in what was just added, or to build an animation around it when it is all there is. */
export function askFitAdded(added: AddedMedia): Promise<RequestOutcome> {
  const count = added.count ?? 1;
  const kind: AddedMediaKind =
    count > 1 ? (added.photo === true ? 'photos' : added.videos === true ? 'videos' : 'both') : added.photo === true ? 'photo' : 'video';
  return sendAgentRequest(addedMediaRequest(kind, added.scene, added.scene + count - 1, added.blank), { say: addedMediaWords(kind, added.blank) });
}

/** Whether a photo can be offered here at all. */
export const addPhotoAvailable = (): boolean => ADD_PHOTOS && addVideoAvailable();
