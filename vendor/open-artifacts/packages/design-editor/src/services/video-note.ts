/**
 * Changing an image or video note's media from the Properties panel and the
 * quick bar: the play toggles, the cover image, replacing the video or the
 * picture. Each change is one labelled undo step.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { imageFile } from './image-file.ts';
import { toast } from '@openartifactsai/ui';
import { cleanNoteCss, noteCssValue, type CanvasNote } from '@openartifactsai/design-core';
import { useDocument } from '../state/document.ts';
import { useVideo } from '../state/video.ts';
import { session } from './session.ts';
import { announce } from './announce.ts';
import { rememberPictureSize } from './picture-sizes.ts';
import { captureCover, CoverNotStored, preparationMessage, uploadVideo, VideoRefused, type UploadedVideo } from './videos.ts';
import { ShrinkCancelled, shrinkCancelled, shrinkFailureMessage } from '@openartifactsai/editor-kit/video-shrink';
import { looksLikeVideo, uploadRefusal, videoRefusalMessage } from '../lib/video-files.ts';
import { heightForVideo, MEDIA_MESSAGES, MEDIA_UNDO, videoSettingPatch, type VideoToggle } from '../lib/video-settings.ts';
import { fitPatch } from '../lib/note-look.ts';

/** The note, when it can be changed now. */
function editable(id: string): CanvasNote | null {
  const doc = useDocument.getState();
  const note = doc.canvas.notes[id];
  // A lock keeps a note's place and size; its media can still change, as its style can.
  return !note || doc.readOnly ? null : note;
}

/** Writes a patch to a note as one undo step; `undefined` removes a key. */
export function patchNote(id: string, patch: Partial<Record<keyof CanvasNote, unknown>>, label?: string): void {
  useDocument.getState().updateCanvas((canvas) => {
    const note = canvas.notes[id];
    if (!note) return canvas;
    const next = { ...note, ...patch } as CanvasNote;
    for (const [key, value] of Object.entries(patch)) if (value === undefined) delete (next as Record<string, unknown>)[key];
    return { ...canvas, notes: { ...canvas.notes, [id]: next } };
  }, label);
}

/** Sets how several notes' pictures fit, as one undo step; false when the fit is none a note takes. */
export function fitNotes(ids: readonly string[], fit: string): boolean {
  const doc = useDocument.getState();
  if (doc.readOnly) return false;
  const patches = new Map(ids.flatMap((id) => {
    const note = doc.canvas.notes[id];
    const patch = note && fitPatch(note, fit);
    return patch ? [[id, patch] as const] : [];
  }));
  if (!patches.size) return false;
  doc.updateCanvas((canvas) => {
    const notes = { ...canvas.notes };
    for (const [id, patch] of patches) {
      const note = notes[id];
      if (!note) continue;
      const next = { ...note, ...patch } as CanvasNote;
      for (const [key, value] of Object.entries(patch)) if (value === undefined) delete (next as Record<string, unknown>)[key];
      notes[id] = next;
    }
    return { ...canvas, notes };
  });
  return true;
}

/** Writes keys of a note's css (null removes one); a value the note doesn't take changes nothing and says false. */
export function setNoteCssKeys(id: string, patch: Record<string, string | null>): boolean {
  const note = editable(id);
  if (!note) return false;
  const next: Record<string, string> = { ...note.css };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value.trim() === '') delete next[key];
    else if (noteCssValue(key, value) === null) return false;
    else next[key] = value.trim();
  }
  patchNote(id, { css: cleanNoteCss(next) });
  return true;
}

/** Turns Autoplay, Loop or Sound on or off. */
export function setVideoSetting(id: string, toggle: VideoToggle, on: boolean): void {
  const note = editable(id);
  if (!note?.video) return;
  const patch = videoSettingPatch(note, toggle, on);
  if (patch) patchNote(id, patch, MEDIA_UNDO.settings);
}

/** Uploads an image file and remembers its size; null (and a message) when it can't. */
async function uploadPicture(file: File, failed: (why: string) => string): Promise<{ url: string; size: { w: number; h: number } | null } | null> {
  const { assets } = session();
  if (!assets) {
    toast.add({ title: failed(uiText('uploads aren\u2019t available in this view')) });
    return null;
  }
  try {
    const { file: prepared, size } = await imageFile(file);
    const { url } = await assets.upload(prepared, { name: prepared.name });
    rememberPictureSize(url, size.w, size.h);
    return { url, size };
  } catch (error) {
    toast.add({ title: failed(uploadRefusal(error) === 'storage' ? uiText('storage may be full') : uiText('the image couldn\u2019t be uploaded')) });
    return null;
  }
}

/** Sets a video note's cover to an image file. */
export async function setCoverImage(id: string, file: File): Promise<void> {
  if (!editable(id)) return;
  if (!file.type.startsWith('image/')) {
    toast.add({ title: MEDIA_MESSAGES.coverNotSet(uiText('pick an image file')) });
    return;
  }
  const picture = await uploadPicture(file, MEDIA_MESSAGES.coverNotSet);
  if (!picture || !useDocument.getState().canvas.notes[id]?.video) return;
  patchNote(id, { src: picture.url, videoCover: 'custom' }, MEDIA_UNDO.cover);
  announce(MEDIA_MESSAGES.coverSet);
}

/** Takes a new cover from the video's frame. */
export async function resetCoverImage(id: string): Promise<void> {
  const note = editable(id);
  if (!note?.video) return;
  try {
    const src = await captureCover(note.video, note.alt ?? 'video');
    if (useDocument.getState().canvas.notes[id]?.video !== note.video) return;
    patchNote(id, { src, videoCover: undefined }, MEDIA_UNDO.cover);
    announce(MEDIA_MESSAGES.coverReset);
  } catch {
    toast.add({ title: MEDIA_MESSAGES.coverNotReset });
  }
}

/**
 * Replaces a video note's video with a video file: it is read, its cover
 * taken and both uploaded; the width stays, the height follows the new
 * video, and the crop and a custom cover go. Any other file is refused:
 * the cover image has its own row.
 */
export async function replaceVideo(id: string, file: File): Promise<void> {
  const note = editable(id);
  if (!note?.video) return;
  if (!looksLikeVideo(file)) {
    toast.add({ title: MEDIA_MESSAGES.pickVideo });
    return;
  }
  let uploaded: UploadedVideo | undefined;
  try {
    uploaded = await uploadVideo(file);
    if (uploaded.shrink && shrinkCancelled(uploaded.shrink.id)) return;
    const current = editable(id);
    // The note may have gone, or had its video changed, while this one was being shrunk and uploaded.
    if (!current || current.video !== note.video) {
      toast.add({ title: MEDIA_MESSAGES.replaceFailed });
      return;
    }
    useVideo.getState().release(id);
    useVideo.getState().choose(id, null);
    useVideo.getState().setFailed(id, false);
    const h = heightForVideo(current.w ?? 320, uploaded, current.h ?? 180);
    patchNote(id, { src: uploaded.src, video: uploaded.video, alt: uploaded.alt, h, crop: undefined, videoCover: undefined }, MEDIA_UNDO.video);
    announce(MEDIA_MESSAGES.videoReplaced);
  } catch (error) {
    const prepared = preparationMessage(error);
    if (prepared !== null) toast.add({ title: prepared });
    else if (error instanceof ShrinkCancelled) return;
    else if (error instanceof VideoRefused) toast.add({ title: MEDIA_MESSAGES.notReplaced(videoRefusalMessage(error.reason, true)) });
    else if (error instanceof CoverNotStored) toast.add({ title: MEDIA_MESSAGES.replaceFailed });
    else toast.add({ title: MEDIA_MESSAGES.replaceFailed });
  } finally {
    uploaded?.shrink?.placed();
  }
  if (uploaded?.soundDropped) toast.add({ title: shrinkFailureMessage('sound-dropped') });
}

/** Replaces a picture note's picture with an image file; its crop goes. */
export async function replacePicture(id: string, file: File): Promise<void> {
  const note = editable(id);
  if (!note || note.kind !== 'image') return;
  if (note.video) {
    await setCoverImage(id, file);
    return;
  }
  if (!file.type.startsWith('image/')) {
    toast.add({ title: uiText('Pick an image file to replace the image.') });
    return;
  }
  const picture = await uploadPicture(file, (why) => uiFormat`The image was not replaced \u2014 ${why}.`);
  if (!picture) return;
  const current = editable(id);
  if (!current || current.kind !== 'image' || current.video || current.src !== note.src) {
    toast.add({ title: uiText('The image changed while the file uploaded. Try replacing it again.') });
    return;
  }
  // A new picture drops an outline the agent wrote for the old one.
  patchNote(id, { src: picture.url, alt: current.alt ?? file.name, crop: undefined, cutout: undefined }, MEDIA_UNDO.picture);
  announce(MEDIA_MESSAGES.pictureReplaced);
}

/** Opens the file picker for `accept`, and hands the chosen file on. */
export function pickFile(accept: string, then: (file: File) => void): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = accept;
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) then(file);
  });
  input.click();
}
