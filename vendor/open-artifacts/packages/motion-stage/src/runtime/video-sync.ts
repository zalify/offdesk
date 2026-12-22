import type { FilmSeconds } from '@openartifactsai/motion-core';
import { clipClock, clipSecondAt } from './clips.ts';

/** What `kit.seek(video, s)` asked a clip to show in this render, instead of film time less its start. */
export const videoSeeks = new Map<HTMLVideoElement, number>();
const watched = new WeakSet<HTMLVideoElement>();
const warned = new WeakMap<HTMLVideoElement, Set<string>>();
const slow = new WeakSet<HTMLVideoElement>();

/**
 * A clip that began a seek has shown none of it yet. Safari reports the seek over (`seeked`, a ready state of 4) up
 * to a second and a half before it shows the frame, so a picture taken then has the frame from before. Where the
 * browser tells when a frame is shown (`requestVideoFrameCallback`), each seek is marked until its frame shows; a
 * frame shown late for an earlier seek does not end the wait for a later one.
 */
interface SeekMark {
  n: number;
  shown: boolean;
  at: number;
}
const seekMarks = new WeakMap<HTMLVideoElement, SeekMark>();
/** How long after a seek its frame is waited for, at most. */
export const FRAME_SHOWN_WAIT_MS = 1500;
/** The event a clip gets once the frame of its last seek is shown. */
export const FRAME_SHOWN_EVENT = 'filmframeshown';

/**
 * Only WebKit says a seek is over before its frame shows; elsewhere the frame callback need not come for a seek that
 * lands on the frame shown already (Chrome), so the wait is left to WebKit. Told apart by a CSS property only it has.
 */
let webKit: boolean | null = null;
function inWebKit(): boolean {
  if (webKit === null) {
    try {
      webKit = typeof CSS !== 'undefined' && CSS.supports('-webkit-nbsp-mode', 'space');
    } catch {
      webKit = false;
    }
  }
  return webKit;
}

function markSeek(video: HTMLVideoElement): void {
  if (typeof video.requestVideoFrameCallback !== 'function' || !inWebKit()) return;
  const n = (seekMarks.get(video)?.n ?? 0) + 1;
  const mark: SeekMark = { n, shown: false, at: performance.now() };
  seekMarks.set(video, mark);
  video.requestVideoFrameCallback(() => {
    if (seekMarks.get(video)?.n !== n) return;
    mark.shown = true;
    video.dispatchEvent(new Event(FRAME_SHOWN_EVENT));
  });
}

/**
 * Whether the clip's last seek, made less than `ms` ago, has not shown its frame yet. A hidden page shows no frames,
 * so there it is never waited for.
 */
export function frameUnshown(video: HTMLVideoElement, ms: number): boolean {
  const mark = seekMarks.get(video);
  if (mark === undefined || mark.shown) return false;
  if (typeof document !== 'undefined' && document.hidden) return false;
  return performance.now() - mark.at < ms;
}

export function warnOnce(video: HTMLVideoElement, key: string, message: string): void {
  const said = warned.get(video) ?? new Set<string>();
  warned.set(video, said);
  if (said.has(key)) return;
  said.add(key);
  console.warn('video ' + (video.id ? '#' + video.id + ' ' : '') + message);
}

/**
 * The clip's own second at film time `t` (kit.video's `from`, `dur` and `speed` applied), looped or held at its end once
 * its duration is known. Half a millisecond on, so a frame boundary reached through float arithmetic lands on that frame.
 */
export function videoTime(video: HTMLVideoElement, t: FilmSeconds): { at: number; live: boolean; explicit: boolean } {
  const explicit = videoSeeks.has(video);
  const timed = clipSecondAt(video, t);
  const start = Number(video.dataset?.previewStart) || 0;
  let at = (explicit ? (videoSeeks.get(video) ?? 0) : timed.second) - start;
  const duration = video.duration;
  let live = at >= 0 && (explicit || timed.on);
  if (duration > 0 && isFinite(duration)) {
    if (video.loop) {
      if (at >= 0) at = at % duration;
    } else {
      live = live && at < duration;
      at = Math.min(at, duration - 0.001);
    }
  }
  return { at: Math.max(0, at) + 0.0005, live, explicit };
}

export function watchVideo(video: HTMLVideoElement): void {
  if (watched.has(video)) return;
  watched.add(video);
  video.playsInline = true;
  video.autoplay = false;
  const failed = (): void => {
    console.error(
      'video ' +
        (video.id ? '#' + video.id + ' ' : '') +
        'did not load (' +
        (video.error ? 'code ' + video.error.code : 'no source') +
        '): use an uploaded .mp4/.webm asset, a data: or a blob: URL',
    );
  };
  video.addEventListener('error', failed);
  video.addEventListener('seeking', () => markSeek(video));
  if (video.error) failed();
}

/** How long a small frame (a still for the timeline, a check of the picture) waits for each clip's frame. */
export const SMALL_CLIP_WAIT_MS = 2000;

/** Whether a clip on the page has not reached the frame it was last sought to (a frame drawn now may show it stale). */
export function clipsBehind(): boolean {
  for (const video of document.querySelectorAll('video')) {
    if ((!video.currentSrc && !video.src) || video.error || video.getClientRects().length === 0) continue;
    if (video.seeking || video.readyState < 2) return true;
  }
  return false;
}

/**
 * Resolves once the clip shows the frame it was sought to, or failed. A clip that misses the deadline is warned
 * about once and afterwards waited on only briefly. quick: a small frame's wait, SMALL_CLIP_WAIT_MS at most, which
 * leaves the slow mark alone.
 */
function settled(video: HTMLVideoElement, quick: boolean): Promise<void> | null {
  const ms = quick ? SMALL_CLIP_WAIT_MS : slow.has(video) ? 250 : 4000;
  const sought = (): boolean => !video.seeking && video.readyState >= 2;
  // The frame is waited for as long as Safari has been seen to take to show it, and no longer.
  const ready = (): boolean => sought() && !frameUnshown(video, Math.min(ms, FRAME_SHOWN_WAIT_MS));
  if ((!video.currentSrc && !video.src) || video.error || ready()) return null;
  const events = ['seeked', 'loadeddata', 'error', FRAME_SHOWN_EVENT];
  return new Promise<void>((resolve) => {
    const done = (ok: boolean): void => {
      clearTimeout(timer);
      clearTimeout(frameTimer);
      for (const name of events) video.removeEventListener(name, check);
      if (!quick) {
        if (ok) slow.delete(video);
        else {
          slow.add(video);
          warnOnce(video, 'slow', 'did not reach its frame within ' + ms + ' ms; exported frames may show a stale picture of it');
        }
      }
      resolve();
    };
    const check = (): void => {
      if (video.error || ready()) done(true);
    };
    // A seek that is over but whose frame never showed (one that landed on the frame shown already) is not slow.
    const timer = setTimeout(() => done(sought()), ms);
    // No event marks the end of the wait for a frame that never shows: look again once it is over.
    const frameTimer = setTimeout(check, Math.min(ms, FRAME_SHOWN_WAIT_MS) + 1);
    for (const name of events) video.addEventListener(name, check);
  });
}

/** A playing clip this far or more from its time is sought to it. */
export const RESEEK_SECONDS = 0.25;
/** Nearer than that but this far or more, it plays a little faster or slower until it catches up. */
export const NUDGE_FROM_SECONDS = 0.04;
/** By at most this share of its rate. */
export const MOST_NUDGE = 0.05;

/**
 * The rate a playing clip plays at: the film's, or, while it is `drift` seconds behind (positive) or ahead of its time
 * by NUDGE_FROM_SECONDS or more, faster or slower by half the drift as a share, MOST_NUDGE at most. So a clip whose
 * sound narration plays stays within a frame or two of it, unheard, without a seek's stutter.
 */
export function nudgedRate(drift: number, base: number): number {
  if (!(Math.abs(drift) >= NUDGE_FROM_SECONDS)) return base;
  return base * (1 + Math.max(-MOST_NUDGE, Math.min(MOST_NUDGE, drift / 2)));
}

export type VideoMode = 'play' | 'hold' | 'frame';

export interface VideoClock {
  fps: number;
  /** Film seconds per played second at this moment; clips play at it while the scenes are retimed. */
  rate: number;
  retimed: boolean;
  /** Played seconds per second while the page plays. */
  pace: number;
}

/**
 * play: clips play along, corrected when they drift; hold: paused on their frame; frame: an exported frame,
 * with a promise that settles once every clip shows its own.
 */
export function syncVideos(stage: HTMLElement | null, t: FilmSeconds, mode: VideoMode, clock: VideoClock, quick: boolean = false): Promise<unknown> | null {
  if (!stage) return null;
  const waits: Array<Promise<void>> = [];
  const eps = 0.5 / (clock.fps || 60);
  // Videos laid over the film by hand follow played time on their own (laid/layer.ts).
  for (const video of stage.querySelectorAll<HTMLVideoElement>('video:not([data-film-placed] video)')) {
    const wait = syncVideo(video, t, mode, eps, clipClock(video, clock), quick);
    if (wait) waits.push(wait);
  }
  return waits.length ? Promise.all(waits) : null;
}

function syncVideo(video: HTMLVideoElement, t: FilmSeconds, mode: VideoMode, eps: number, clock: VideoClock, quick: boolean): Promise<void> | null {
  watchVideo(video);
  video.muted = true;
  if (video.error) return null;
  const time = videoTime(video, t);
  if (mode === 'play' && time.live && !time.explicit) {
    const steady = !video.paused && !video.seeking && video.readyState >= 3;
    const drift = time.at - video.currentTime;
    const rate = nudgedRate(steady ? drift : 0, (clock.retimed ? clock.rate : 1) * clock.pace);
    if (Math.abs(video.playbackRate - rate) > 1e-4) video.playbackRate = rate;
    if ((video.paused || steady) && Math.abs(drift) > RESEEK_SECONDS) video.currentTime = time.at;
    if (video.paused) {
      video.play().catch((error: unknown) => {
        const name = error instanceof Error ? error.name : String(error);
        if (name !== 'AbortError') warnOnce(video, 'play', 'could not play: ' + name);
      });
    }
    return null;
  }
  if (!video.paused) video.pause();
  if (Math.abs(video.currentTime - time.at) > eps) {
    video.currentTime = time.at;
    // Marked now, not when 'seeking' arrives, so the wait below already knows of this seek.
    markSeek(video);
  }
  return mode === 'frame' ? settled(video, quick) : null;
}
