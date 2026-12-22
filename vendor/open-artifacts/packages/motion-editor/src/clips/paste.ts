/**
 * Pasting video or picture files (anywhere but a text field) adds them as dropping them on the add dialog does:
 * the dialog opens with them, or takes them while it waits for files.
 */

import { toast } from '@openartifactsai/ui';
import { maybeSession } from '../host/session.ts';
import { OPEN_POPUP } from '../layers/press-away.ts';
import { pickFiles } from './add-media.ts';
import { ADD_PHOTOS, addVideoAvailable, isVideoFileLike, openAddVideo, useAddVideo } from './add-video.ts';
import { isPhotoFileLike, onlyPastedFiles } from './media-kinds.ts';
import * as words from './words.ts';

/** While the dialog is open, the steps at which it takes more files. */
const TAKES_FILES = new Set(['pick', 'batch', 'added']);

function onPaste(event: ClipboardEvent): void {
  const target = event.target instanceof HTMLElement ? event.target : null;
  if (event.defaultPrevented || maybeSession()?.canEdit !== true || target?.isContentEditable === true || target?.closest('input, textarea, select') != null) return;
  const data = event.clipboardData;
  const files = [...(data?.files ?? [])];
  const media = files.filter((file) => isPhotoFileLike(file) || isVideoFileLike(file));
  if (media.length === 0 || !onlyPastedFiles(files, data?.getData('text/plain') ?? '', data?.getData('text/html') || undefined)) return;
  const { open, phase } = useAddVideo.getState();
  if (open ? !TAKES_FILES.has(phase) : document.querySelector(OPEN_POPUP) !== null) return;
  event.preventDefault();
  const usable = addVideoAvailable() ? media.filter((file) => ADD_PHOTOS || isVideoFileLike(file)) : [];
  const taken = usable.length === 0 && open ? media : usable;
  if (taken.length === 0) {
    toast.add({ title: words.NOTHING_PASTED });
    return;
  }
  if (!open) {
    openAddVideo(null);
    if (!useAddVideo.getState().open) return;
  }
  void pickFiles(taken);
}

export function watchPastedMedia(): () => void {
  document.addEventListener('paste', onPaste);
  return () => document.removeEventListener('paste', onPaste);
}
