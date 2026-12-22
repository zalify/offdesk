/**
 * Playing and pausing video notes: a click on a selected video note while
 * editing, the play button when viewing, the bar's Play button. A note waits
 * for a free play slot when four already play on the page.
 */

import { useEffect, useState } from 'react';
import { uiText } from '../i18n/locale.ts';
import { useView } from '../state/view.ts';
import { frameOf } from './frames.ts';
import { toast } from '@openartifactsai/ui';
import { useDocument } from '../state/document.ts';
import { useVideo } from '../state/video.ts';
import { announce } from './announce.ts';
import { playAnnouncement, slotLimitMessage } from '../lib/play-slots.ts';

/** True when the note plays, or waits for a slot to. */
export function videoOn(id: string): boolean {
  const { slots } = useVideo.getState();
  return slots.playing.includes(id) || slots.waiting.includes(id);
}

/** Plays or pauses a video note, and says so. */
export function toggleVideoNote(id: string): void {
  const note = useDocument.getState().canvas.notes[id];
  if (!note?.video) return;
  const video = useVideo.getState();
  if (videoOn(id)) {
    video.choose(id, false);
    video.release(id);
    announce(playAnnouncement('Paused', note.alt));
    return;
  }
  video.setFailed(id, false);
  video.choose(id, true);
  if (!video.visible[id]) return;
  video.claim(id);
  if (useVideo.getState().slots.waiting.includes(id)) toast.add({ title: slotLimitMessage() });
  else announce(playAnnouncement('Playing', note.alt));
}

/** A video that played to its end without looping. */
export function videoEnded(id: string): void {
  const note = useDocument.getState().canvas.notes[id];
  const video = useVideo.getState();
  video.choose(id, false);
  video.release(id);
  announce(playAnnouncement('Stopped', note?.alt));
}

/** A repeated layer can have several videos at once. Never fall back to a different clip. */
export function renderedVideo(board: string, tid: number, instance: number): HTMLVideoElement | null {
  try {
    const doc = frameOf(board)?.contentDocument;
    return doc?.querySelectorAll<HTMLVideoElement>(`video[data-dc-tpl="${tid}"]`)[instance] ?? null;
  } catch {
    return null;
  }
}

// Use a distinct slot for each mounted instance, even for two copies
// rendered from the same loop. A note id cannot contain a slash.
const clips = new WeakMap<HTMLVideoElement, string>();
let serial = 0;
function keyFor(video: HTMLVideoElement): string {
  let id = clips.get(video);
  if (!id) clips.set(video, id = `clip/${++serial}`);
  return id;
}

export function previewVideo(video: HTMLVideoElement | null, action: 'play' | 'pause' | 'restart' | 'stop'): void {
  if (!video) {
    toast.add({ title: uiText('The video is not on screen'), description: uiText('Scroll the artboard into view and try again.') });
    return;
  }
  const id = keyFor(video);
  const state = useVideo.getState();
  const label = video.getAttribute('aria-label') ?? '';
  if (action === 'stop' || action === 'pause') {
    state.choose(id, action === 'stop' ? null : false);
    state.release(id);
    video.pause();
    if (action === 'stop') {
      if (video.poster) video.load();
      else video.currentTime = 0;
    }
    announce(playAnnouncement(action === 'pause' ? 'Paused' : 'Stopped', label));
    return;
  }
  if (action === 'restart') video.currentTime = 0;
  if (!video.autoplay) {
    state.choose(id, true);
    state.claim(id);
    if (useVideo.getState().slots.waiting.includes(id)) {
      toast.add({ title: slotLimitMessage() });
      return;
    }
  }
  void video.play().then(() => announce(playAnnouncement('Playing', label)), () => {
    if (video.autoplay || useVideo.getState().chosen[id]) {
      state.choose(id, null);
      state.release(id);
      toast.add({ title: uiText('The browser would not play this video') });
    }
  });
}

/** A slot can become available after the user presses Play. Release it
 * when playback finishes, the video is replaced, or the frame goes away. */
export function usePreviewState(video: HTMLVideoElement | null) {
  const id = video ? keyFor(video) : '';
  const waiting = useVideo(s => !!video && s.slots.waiting.includes(id));
  const chosen = useVideo(s => s.chosen[id]);
  const [playing, setPlaying] = useState(false);
  useEffect(() => {
    const update = () => setPlaying(!!video && !video.paused && !video.ended);
    update();
    if (!video) return;
    const events = ['play', 'pause', 'ended', 'emptied'];
    for (const name of events) video.addEventListener(name, update);
    return () => { for (const name of events) video.removeEventListener(name, update); };
  }, [video]);
  return { playing: playing || waiting, waiting, started: chosen !== undefined };
}

export function watchPreview(video: HTMLVideoElement): () => void {
  const id = keyFor(video);
  const clear = () => {
    const state = useVideo.getState();
    state.choose(id, null);
    state.release(id);
  };
  const off = useVideo.subscribe(({ slots }, before) => {
    if (before.slots.waiting.includes(id) && slots.playing.includes(id)) previewVideo(video, 'play');
  });
  const events = ['ended', 'emptied', 'error'];
  for (const event of events) video.addEventListener(event, clear);
  return () => {
    off();
    for (const event of events) video.removeEventListener(event, clear);
    if (useVideo.getState().chosen[id] !== undefined) {
      video.pause();
      video.currentTime = 0;
    }
    clear();
  };
}

export function usePlayingVideo(board: string, tid: number, instance: number): boolean {
  useView(s => s.layoutTick);
  return usePreviewState(renderedVideo(board, tid, instance)).playing;
}
