/**
 * Save this frame: the frame at the playhead, at the film's own size, as a PNG named after the film and the frame's
 * timecode (`Title - 00-03-12.png`), saved the way exports are.
 */

import { create } from 'zustand';
import { announce } from '@openartifactsai/editor-kit';
import { playSeconds } from '@openartifactsai/motion-core';
import { stageExportFrame } from '@openartifactsai/motion-export';
import { toast } from '@openartifactsai/ui';
import { pause } from '../engine/actions.ts';
import { filmEngine } from '../engine/engine-context.ts';
import { rasterHost } from '../engine/snapshot-pixels.ts';
import { deliverFile } from '../export/deliver.ts';
import { editorFrameSource, filmFacts } from '../export/frame-source.ts';
import { maybeSession } from '../host/session.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { frameFileName, frameToSave } from './frame-file.ts';
import * as words from './words.ts';
import { focusBackAfter } from '../app/focus-return.ts';

/** Said when a save takes longer than this. */
const SLOW_SAVE_MS = 1_000;

export const useFrameSave = create<{ saving: boolean }>()(() => ({ saving: false }));

/** The frame at `at` (seconds as played), drawn as an export draws it, at the film's own size. */
export async function filmFrame(at: number): Promise<ImageBitmap> {
  const engine = filmEngine();
  const facts = filmFacts();
  if (engine === null || facts === null) throw new Error('no film');
  return stageExportFrame(editorFrameSource(engine), await rasterHost())(playSeconds(at), facts.width, facts.height);
}

async function drawFrame(at: number): Promise<Blob> {
  const bitmap = await filmFrame(at);
  try {
    const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
    const context = canvas.getContext('2d');
    if (context === null) throw new Error('no canvas');
    context.drawImage(bitmap, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((made) => (made === null ? reject(new Error('no picture')) : resolve(made)), 'image/png'));
  } finally {
    bitmap.close();
  }
}

/** Saves the frame at the playhead; pauses first. */
export async function saveThisFrame(): Promise<void> {
  if (useFrameSave.getState().saving) return;
  pause();
  const film = useFilm.getState();
  if (film.stage !== 'ready' || film.meta === null) {
    toast.add({ title: words.FRAME_NOT_SAVED, type: 'error' });
    return;
  }
  const opener = document.querySelector<HTMLElement>('button[aria-haspopup="menu"][aria-expanded="true"]');
  const refocus = focusBackAfter(() => (opener?.isConnected === true ? opener : document.querySelector<HTMLElement>('[data-video-more]')), document.activeElement?.matches(':focus-visible') === true);
  useFrameSave.setState({ saving: true });
  const slow = setTimeout(() => announce(words.SAVING_FRAME), SLOW_SAVE_MS);
  try {
    const { at, fps } = frameToSave(usePlayback.getState().time, film.meta.fps, film.meta.duration);
    const filename = frameFileName(filmFacts()?.title ?? '', at, fps);
    const blob = await drawFrame(at);
    await deliverFile({ blob, filename, mime: 'image/png' }, maybeSession()?.downloads ?? null);
    toast.add({ title: words.FRAME_SAVED, type: 'success' });
  } catch {
    toast.add({ title: words.FRAME_NOT_SAVED, type: 'error' });
  } finally {
    clearTimeout(slow);
    useFrameSave.setState({ saving: false });
    refocus();
  }
}
