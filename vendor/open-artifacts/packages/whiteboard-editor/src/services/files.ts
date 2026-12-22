/**
 * Adding pictures and videos to the board, from the toolbar's file picker,
 * a drop or a paste.
 *
 * Pictures are uploaded to the artifact's asset store (`/_blob/<id>`),
 * shrunk first when over the stored limits. Without uploads, or when an
 * upload fails, a picture goes in as a small inline image instead. Videos
 * need uploads: the video is stored and its first frame becomes the
 * picture shown until it plays. A video over the limit is first written again
 * smaller in the shrink queue (its notice shows progress and Cancel); it is
 * added on its own once ready, with the first frame of the original.
 *
 * New items land at the given board point (a drop) or the middle of the
 * view, side by side, and end up selected. Each file is sized first, so
 * while it uploads a placeholder shows where it will land, here and on
 * other pages (`collab/uploads.ts`).
 *
 * Other files (text files) are attached to the Ask panel instead, which
 * opens for them (`collab/attached-files.ts`); a mixed drop does both.
 *
 * A picture or video can also be replaced by another of the same kind
 * ({@link replaceImageFile}); see `lib/image-replace.ts` for where it goes.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import {
  canShrinkVideos,
  EncoderMissing,
  queueShrink,
  ShrinkCancelled,
  shrinkCancelled,
  ShrinkFailed,
  shrinkFailureMessage,
  videoLimit,
  type ShrinkTicket,
  type ShrunkVideo,
} from '@openartifactsai/editor-kit/video-shrink';
import { toast } from '@openartifactsai/ui';
import { MAX_ELEMENT_SIZE, createElementId, isElementLocked, wouldExceedElementLimit, type ElementId, type ImageElement } from '@openartifactsai/whiteboard-core';
import type { Point } from '../lib/camera.ts';
import {
  fileMimeType,
  forgetInlineCopyNotes,
  inlineCopyMessage,
  inlineCopyReasonOf,
  inlineImageDataUrl,
  isBoardMediaFile,
  mediaReplaceRefusalMessage,
  noteInlineCopy,
  partlyOpenedFormat,
  REPLACE_MEDIA_MESSAGES,
  isImageFile,
  isVideoFile,
  measureImage,
  SvgReadTimeout,
  mediaRefusalMessage,
  MAX_IMAGE_UPLOAD_BYTES,
  prepareImageUpload,
  probeVideo,
  undecodedRefusal,
  unopenedFormatMessage,
  uploadMissOf,
  withMimeType,
  type InlineCopyOf,
  type InlineCopyReason,
  type MediaRefusal,
  type PixelSize,
  type UploadMiss,
  type VideoProbe,
} from '../lib/media.ts';
import { withoutLocation } from '../lib/media-location.ts';
import { storeAskingAgain, type StoreOutcome, type StoreTry } from '../lib/upload-retry.ts';
import { pastedPictureAlt } from '../lib/paste-tidy.ts';
import { offerFilesToAsk } from '../collab/AskPanel.tsx';
import { unsupportedDropMessage } from '../collab/attached-files.ts';
import { endUpload, showUpload } from '../collab/uploads.ts';
import { replacedImage, sectionBottomAround } from '../lib/image-replace.ts';
import { changeElements, useBoard } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { useCamera } from '../state/camera.ts';
import { useSelection } from '../state/selection.ts';
import { revealElements, viewCenter } from './navigation.ts';
import type { RoomPlacer } from './room.ts';
import { maybeSession } from './session.ts';
import { announce, BOARD_FULL_MESSAGE } from './announce.ts';
import { handLandedUndo } from './landed-undo.ts';

/** Longest edge of a new picture, in screen pixels at the current zoom. */
const NEW_MEDIA_SCREEN_EDGE = 400;
/** Smallest edge of a new picture, in board units. */
const MIN_MEDIA_EDGE = 16;
/** Space between pictures added together. */
const MEDIA_GAP = 24;

/** A picture or video sized and placed, about to upload. */
interface PlacedMedia {
  file: File;
  /** The video's probe (videos only). */
  probe?: VideoProbe;
  /** Where it lands. */
  element: Pick<ImageElement, 'id' | 'x' | 'y' | 'w' | 'h'>;
  /** The picture itself while it uploads (an object URL). */
  preview: string;
}

/** A picture or video uploaded: what its element shows. */
interface UploadedMedia {
  src: string;
  video?: string;
  /** Why the picture (a video's cover) went in as an inline copy, when it did. */
  inline?: InlineCopyReason;
}

/** A video whose upload missed. */
interface VideoMissed {
  missed: UploadMiss;
}

/** Uploads a blob: its URL, or how the upload missed. */
async function upload(blob: Blob, name: string): Promise<string | { missed: UploadMiss }> {
  const assets = maybeSession()?.assets;
  if (!assets) return { missed: 'no_uploads' };
  try {
    const record = await assets.upload(blob, { name });
    return record.url;
  } catch (error) {
    return { missed: uploadMissOf(error) };
  }
}

/** The reasons for inline copies said so far (see `noteInlineCopy`). */
const saidInlineCopies = new Set<InlineCopyReason>();

/** Says once why a picture, or a video's cover, went in as an inline copy. */
function sayInlineCopy(reason: InlineCopyReason | undefined, of: InlineCopyOf): void {
  if (reason !== undefined && noteInlineCopy(saidInlineCopies, reason)) toast.add({ title: inlineCopyMessage(reason, of) });
}

/** The pixel size of a picture, or with a video its probe (videos need uploads). */
async function sizeMedia(file: File): Promise<{ size: PixelSize; probe?: VideoProbe } | MediaRefusal> {
  if (isVideoFile(file) && !isImageFile(file)) {
    if (!maybeSession()?.assets) return 'unavailable';
    if (file.size > videoLimit() && !canShrinkVideos()) return 'too_large';
    const probe = await probeVideo(file);
    return typeof probe === 'string' ? probe : { size: probe.size, probe };
  }
  const size = await measureImage(file);
  if (size === 'svg_timeout') return size;
  if (size !== undefined) return { size };
  return undecodedRefusal(file);
}

/** Why a picture is not uploaded before it is tried: a GIF too large to keep moving, or no uploads here. */
function inlineFromTheStart(file: File): InlineCopyReason | undefined {
  if (fileMimeType(file) === 'image/gif' && file.size > MAX_IMAGE_UPLOAD_BYTES) return 'gif_too_large';
  return maybeSession()?.assets ? undefined : 'no_uploads';
}

/** Uploads one picture: to the asset store when possible, else inline. */
async function uploadPicture(file: File): Promise<UploadedMedia | MediaRefusal> {
  let inline = inlineFromTheStart(file);
  if (inline === undefined) {
    try {
      const prepared = await prepareImageUpload(file);
      const url = await upload(prepared, file.name);
      if (typeof url === 'string') return { src: url };
      inline = inlineCopyReasonOf(url.missed);
    } catch {
      inline = 'upload_failed';
    }
  }
  try {
    return { src: await inlineImageDataUrl(file), inline };
  } catch (error) {
    if (partlyOpenedFormat(file) !== undefined) return undecodedRefusal(file);
    return error instanceof SvgReadTimeout ? 'svg_timeout' : 'add_failed';
  }
}

/** The refusal said for a video whose upload missed. */
const videoMissRefusal = (missed: UploadMiss): MediaRefusal => (missed === 'no_uploads' ? 'unavailable' : 'upload_failed');

/** Uploads one video and its first frame (both need uploads). */
async function uploadVideo(file: File, probe: VideoProbe): Promise<UploadedMedia | VideoMissed> {
  const clean = await withoutLocation(withMimeType(file, probe.type)).catch(() => null);
  if (!clean) return { missed: 'file_refused' };
  const video = await upload(clean, file.name);
  if (typeof video !== 'string') return video;
  const poster = await upload(probe.poster, `${file.name}.poster`);
  if (typeof poster === 'string') return { src: poster, video };
  const inline = await inlineImageDataUrl(probe.poster).catch(() => undefined);
  if (inline === undefined) return { missed: 'failed' };
  return { src: inline, video, inline: inlineCopyReasonOf(poster.missed) };
}

/** {@link uploadVideo}'s outcome with a miss as the refusal it is said as. */
async function uploadVideoOrRefuse(file: File, probe: VideoProbe): Promise<UploadedMedia | MediaRefusal> {
  const uploaded = await uploadVideo(file, probe);
  return 'missed' in uploaded ? videoMissRefusal(uploaded.missed) : uploaded;
}

/** The size a new picture is drawn at: its own size, but at most a comfortable share of the view. */
function displaySize(size: PixelSize): PixelSize {
  const zoom = useCamera.getState().camera.zoom;
  const longest = Math.max(size.w, size.h);
  const scale = Math.min(1, NEW_MEDIA_SCREEN_EDGE / zoom / longest, MAX_ELEMENT_SIZE / longest);
  return { w: Math.max(MIN_MEDIA_EDGE, Math.round(size.w * scale)), h: Math.max(MIN_MEDIA_EDGE, Math.round(size.h * scale)) };
}

/** Lays pictures of `sizes` out side by side, centered on a point. */
function placeMedia(sizes: readonly PixelSize[], center: Point): Array<Pick<ImageElement, 'id' | 'x' | 'y' | 'w' | 'h'>> {
  const drawn = sizes.map(displaySize);
  const totalW = drawn.reduce((sum, size) => sum + size.w, 0) + MEDIA_GAP * (drawn.length - 1);
  let x = center.x - totalW / 2;
  return drawn.map((size) => {
    const box = { id: createElementId(), x: Math.round(x), y: Math.round(center.y - size.h / 2), w: size.w, h: size.h };
    x += size.w + MEDIA_GAP;
    return box;
  });
}

/** Places pictures of `sizes` one after another, each where `place` finds for it beside those placed before. */
function placeMediaInTurn(sizes: readonly PixelSize[], place: RoomPlacer): Array<Pick<ImageElement, 'id' | 'x' | 'y' | 'w' | 'h'>> {
  const boxes: Array<Pick<ImageElement, 'id' | 'x' | 'y' | 'w' | 'h'>> = [];
  for (const size of sizes.map(displaySize)) {
    const middle = place(size, boxes);
    boxes.push({ id: createElementId(), x: Math.round(middle.x - size.w / 2), y: Math.round(middle.y - size.h / 2), w: size.w, h: size.h });
  }
  return boxes;
}

/** Message for files the board does not take (when they cannot be attached to a request either). */
export function unsupportedFilesMessage(): string {
  return unsupportedDropMessage(false);
}

/** Why HEIC or TIFF files among `files` that the browser did not type as pictures can't be added, if there are any. */
function unopenedReason(files: readonly File[]): string | undefined {
  const format = files.map(partlyOpenedFormat).find((found) => found !== undefined);
  return format === undefined ? undefined : unopenedFormatMessage(format);
}

/**
 * Says what happens to the files of a drop that are not pictures or videos, in one notice: why HEIC or TIFF files
 * the browser did not type as pictures were not added, then what became of the others.
 */
function sayAboutOtherFiles(files: readonly File[]): void {
  const lead = unopenedReason(files);
  const others = files.filter((file) => partlyOpenedFormat(file) === undefined);
  if (others.length > 0) offerFilesToAsk(others, lead);
  else if (lead !== undefined) toast.add({ title: lead });
}

/**
 * Selects items just added, unless a text is being typed in: then the
 * typing goes on, and ⌘Z there takes the items back off the board until
 * something is typed.
 */
function selectAdded(ids: readonly ElementId[]): void {
  const selection = useSelection.getState();
  if (selection.editing === null) {
    selection.select(ids);
    return;
  }
  const field = document.activeElement;
  if (field instanceof HTMLElement && field.isContentEditable) handLandedUndo(field);
}

/**
 * Adds pictures and videos to the board: side by side around `at` (else
 * the middle of the view), or each where `place` finds for it. Other files
 * are offered to the Ask panel as attachments (or, when this viewer cannot
 * ask, refused with a notice).
 */
export async function insertFiles(files: readonly File[], at?: Point, place?: RoomPlacer): Promise<void> {
  if (!maybeSession()?.canEdit) return;
  forgetInlineCopyNotes(saidInlineCopies);
  const media = files.filter(isBoardMediaFile);
  if (media.length < files.length) sayAboutOtherFiles(files.filter((file) => !isBoardMediaFile(file)));
  if (media.length === 0) return;
  const room = !wouldExceedElementLimit(useBoard.getState().whole.content, media.length);
  if (!room) {
    toast.add({ title: BOARD_FULL_MESSAGE });
    return;
  }
  const center = at ?? viewCenter();
  const sized = await Promise.all(media.map(sizeMedia));
  const refused: Array<readonly [MediaRefusal, File]> = [];
  const sizedFiles: Array<{ file: File; size: PixelSize; probe?: VideoProbe }> = [];
  sized.forEach((result, index) => {
    if (typeof result === 'string') refused.push([result, media[index]!]);
    else sizedFiles.push({ file: media[index]!, ...result });
  });
  const sizes = sizedFiles.map((item) => item.size);
  const boxes = place !== undefined ? placeMediaInTurn(sizes, place) : placeMedia(sizes, center);
  const placed: PlacedMedia[] = sizedFiles.map((item, index) => {
    const element = boxes[index]!;
    const preview = URL.createObjectURL(item.probe?.poster ?? item.file);
    showUpload(element, preview, item.probe !== undefined);
    return { file: item.file, ...(item.probe ? { probe: item.probe } : {}), element, preview };
  });
  const selectedBefore = useSelection.getState().ids;
  const oversized = placed.filter(needsShrinking);
  const shrinking = oversized.map((item) => addShrunkVideo(item, selectedBefore));
  const ready = placed.filter((item) => !needsShrinking(item));
  const uploaded = await Promise.all(ready.map((item) => (item.probe ? uploadVideoOrRefuse(item.file, item.probe) : uploadPicture(item.file))));
  const elements: ImageElement[] = [];
  const inlineCopies: Array<readonly [InlineCopyReason | undefined, InlineCopyOf]> = [];
  uploaded.forEach((result, index) => {
    const item = ready[index]!;
    if (typeof result === 'string') refused.push([result, item.file]);
    else {
      const alt = pastedPictureAlt(item.file);
      elements.push({ ...item.element, type: 'image', src: result.src, ...(result.video !== undefined ? { video: result.video } : {}), ...(alt !== undefined ? { alt } : {}) });
      inlineCopies.push([result.inline, result.video !== undefined ? 'cover' : 'image']);
    }
  });
  if (refused.length > 0) {
    const [reason, file] = refused[0]!;
    toast.add({ title: mediaRefusalMessage(reason, isVideoFile(file)), ...(refused.length > 1 ? { description: uiFormat`${refused.length} files were not added.` } : {}) });
  }
  const added =
    elements.length > 0 &&
    changeElements((current) => [...current, ...elements], { label: elements.length === 1 ? (elements[0]!.video ? uiText('Add video') : uiText('Add picture')) : uiText('Add pictures') });
  const stored = new Set(added ? elements.map((element) => element.id) : []);
  for (const item of ready) {
    endUpload(item.element.id, stored.has(item.element.id) ? item.element.id : undefined);
    URL.revokeObjectURL(item.preview);
  }
  if (added) {
    selectAdded(elements.map((element) => element.id));
    // A placer moved the view itself as it went.
    if (place === undefined) revealElements(elements);
    for (const [reason, of] of inlineCopies) sayInlineCopy(reason, of);
  }
  await Promise.all(shrinking);
}

/** A video over the stored limit (sizing let it through only where the browser can shrink it). */
const needsShrinking = (item: PlacedMedia): item is PlacedMedia & { probe: VideoProbe } => item.probe !== undefined && item.file.size > videoLimit();

/** What to say when a queued video could not be added (nothing when it was cancelled). */
function shrinkMessage(error: unknown): string | undefined {
  if (error instanceof ShrinkCancelled) return undefined;
  if (error instanceof ShrinkFailed) return shrinkFailureMessage(error.failure);
  if (error instanceof EncoderMissing) return error.message;
  return mediaRefusalMessage('upload_failed', true);
}

/** Label of the button that stores a shrunk video again after its upload missed. */
export const STORE_AGAIN_LABEL = uiText('Try again');

/** Puts a missed upload to the person: `message` with Try again; `false` when the notice is closed instead. */
function askToStoreAgain(message: string): Promise<boolean> {
  return new Promise((resolve) => {
    toast.add({ title: message, type: 'warning', timeout: 0, actionProps: { children: STORE_AGAIN_LABEL, onClick: () => resolve(true) }, onClose: () => resolve(false) });
  });
}

/**
 * Uploads a shrunk video (with the original's first frame); after a miss
 * that may pass, offers to store the same copy again (`refusal` says the
 * miss), the video resting out of the queue meanwhile.
 */
function storeShrunkVideo(ticket: ShrinkTicket, shrunk: ShrunkVideo, probe: VideoProbe, refusal: (reason: MediaRefusal) => string): Promise<StoreOutcome<UploadedMedia>> {
  return storeAskingAgain({
    store: async (): Promise<StoreTry<UploadedMedia>> => {
      const uploaded = await uploadVideo(shrunk.file, { ...probe, type: shrunk.file.type });
      return 'missed' in uploaded ? uploaded : { stored: uploaded };
    },
    cancelled: () => shrinkCancelled(ticket.id),
    rest: () => ticket.rest(),
    resume: () => ticket.resume(),
    ask: (missed) => askToStoreAgain(refusal(videoMissRefusal(missed))),
  });
}

/**
 * Shrinks a video over the limit in the queue, then uploads it (with the
 * original's first frame) and adds it on its own. It is selected only when
 * nothing was selected when it was dropped and nothing has been since.
 * Anything said this late stays up until closed.
 */
async function addShrunkVideo(item: PlacedMedia & { probe: VideoProbe }, selectedBefore: readonly ElementId[]): Promise<void> {
  const ticket = queueShrink(item.file);
  let message: { title: string; description?: string } | undefined;
  let added = false;
  try {
    const shrunk = await ticket.result;
    const stored = await storeShrunkVideo(ticket, shrunk, item.probe, (reason) => mediaRefusalMessage(reason, true));
    if (stored.kind === 'dropped') return;
    if (stored.kind === 'refused') {
      message = { title: mediaRefusalMessage(videoMissRefusal(stored.miss), true) };
      return;
    }
    const uploaded = stored.value;
    if (wouldExceedElementLimit(useBoard.getState().board.content, 1)) {
      message = { title: BOARD_FULL_MESSAGE };
      return;
    }
    const element: ImageElement = { ...item.element, type: 'image', src: uploaded.src, ...(uploaded.video !== undefined ? { video: uploaded.video } : {}) };
    added = changeElements((current) => [...current, element], { label: uiText('Add video') });
    if (!added) return;
    const selection = useSelection.getState();
    if (selection.editing !== null) selectAdded([element.id]);
    else if (selectedBefore.length === 0 && selection.ids === selectedBefore) selection.select([element.id]);
    sayInlineCopy(uploaded.inline, 'cover');
    if (shrunk.sound === 'dropped') message = { title: shrinkFailureMessage('sound-dropped') };
  } catch (error) {
    const title = shrinkMessage(error);
    if (title !== undefined) message = { title };
  } finally {
    ticket.placed();
    endUpload(item.element.id, added ? item.element.id : undefined);
    URL.revokeObjectURL(item.preview);
    if (message !== undefined) toast.add({ ...message, timeout: 0 });
  }
}

/**
 * Replaces picture or video `id` with `file`, which must be of the same kind.
 * While it uploads a placeholder shows over the old one. If the old one was
 * changed, locked or deleted meanwhile, the file goes in as a new item where
 * it was instead.
 */
export async function replaceImageFile(id: ElementId, file: File): Promise<void> {
  if (!maybeSession()?.canEdit) return;
  if (!isBoardMediaFile(file)) {
    const reason = unopenedReason([file]);
    if (reason !== undefined) toast.add({ title: reason });
    return;
  }
  forgetInlineCopyNotes(saidInlineCopies);
  const original = useBoard.getState().byId.get(id);
  if (original?.type !== 'image' || isElementLocked(original)) return;
  const video = original.video !== undefined;
  if (isVideoFile(file) !== video) {
    toast.add({ title: REPLACE_MEDIA_MESSAGES.wrongKind(video) });
    return;
  }
  const sized = await sizeMedia(file);
  if (typeof sized === 'string') {
    toast.add({ title: mediaReplaceRefusalMessage(sized, video) });
    return;
  }
  const ghost = { id: createElementId(), x: original.x, y: original.y, w: original.w, h: original.h };
  const preview = URL.createObjectURL(sized.probe?.poster ?? file);
  showUpload(ghost, preview, sized.probe !== undefined);
  let stored: ElementId | undefined;
  let message: { title: string; description?: string; timeout?: number } | undefined;
  try {
    let uploaded: UploadedMedia | MediaRefusal;
    if (sized.probe !== undefined && file.size > videoLimit()) {
      const ticket = queueShrink(file);
      try {
        const shrunk = await ticket.result;
        const outcome = await storeShrunkVideo(ticket, shrunk, sized.probe, (reason) => mediaReplaceRefusalMessage(reason, true));
        if (outcome.kind === 'dropped') return;
        uploaded = outcome.kind === 'stored' ? outcome.value : videoMissRefusal(outcome.miss);
        if (shrunk.sound === 'dropped') message = { title: shrinkFailureMessage('sound-dropped'), timeout: 0 };
      } finally {
        ticket.placed();
      }
    } else uploaded = sized.probe !== undefined ? await uploadVideoOrRefuse(file, sized.probe) : await uploadPicture(file);
    if (typeof uploaded === 'string') {
      message = { title: mediaReplaceRefusalMessage(uploaded, video) };
      return;
    }
    const current = useBoard.getState().byId.get(id);
    if (current?.type === 'image' && current.src === original.src && current.video === original.video && !isElementLocked(current)) {
      const next = replacedImage(current, { ...uploaded, size: sized.size }, sectionBottomAround(useBoard.getState().board.content.elements, id, currentMeasures()));
      if (!changeElements((elements) => elements.map((element) => (element.id === id ? next : element)), { label: REPLACE_MEDIA_MESSAGES.button(video) })) return;
      stored = id;
      useSelection.getState().select([id]);
      announce(REPLACE_MEDIA_MESSAGES.done(video));
      sayInlineCopy(uploaded.inline, video ? 'cover' : 'image');
      return;
    }
    if (wouldExceedElementLimit(useBoard.getState().whole.content, 1)) {
      message = { title: BOARD_FULL_MESSAGE };
      return;
    }
    const [box] = placeMedia([sized.size], { x: original.x + original.w / 2, y: original.y + original.h / 2 });
    const element: ImageElement = { ...box!, type: 'image', src: uploaded.src, ...(uploaded.video !== undefined ? { video: uploaded.video } : {}) };
    if (!changeElements((elements) => [...elements, element], { label: video ? uiText('Add video') : uiText('Add picture') })) return;
    stored = element.id;
    useSelection.getState().select([element.id]);
    sayInlineCopy(uploaded.inline, video ? 'cover' : 'image');
  } catch (error) {
    const title = shrinkMessage(error);
    if (title !== undefined) message = { title, timeout: 0 };
  } finally {
    endUpload(ghost.id, stored);
    URL.revokeObjectURL(preview);
    if (message !== undefined) toast.add(message);
  }
}
