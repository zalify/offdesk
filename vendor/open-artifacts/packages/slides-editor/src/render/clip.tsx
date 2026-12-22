/**
 * A video's play button and its controls.
 *
 * - {@link ClipSign}: the round play sign over a video's poster in the editor and in thumbnails, so a video reads
 *   as one at a glance (it takes no clicks).
 * - {@link ClipPlayButton}: the same button, pressable, while presenting a video that waits to be played.
 * - {@link ClipPlayer}: an uploaded clip while presenting: the play button over it while it is paused, and a bar at
 *   its bottom-left with restart, play / pause and sound, shown while the pointer moves over the clip or a control
 *   has the keyboard focus.
 *
 * The button and the bar are sized from the video's box (container query units), so they keep their proportion in
 * a thumbnail and on a full-screen slide alike. They live inside the slide, whose own CSS (css.ts) draws them.
 */

import { uiText } from '../i18n/locale.ts';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { Pause, Play, SkipBack, Volume2, VolumeX } from 'lucide-react';

/** How long the bar stays after the pointer stops moving over the clip, ms. */
export const CLIP_BAR_REST_MS = 2000;

/** The round play sign over a video in the editor and in thumbnails (`small`: drawn larger for its box, to read there). */
export function ClipSign({ small = false }: { small?: boolean }): ReactNode {
  return (
    <span className="open-artifacts-clip-play" data-open-artifacts-clip-sign={small ? 'small' : ''} aria-hidden>
      <span className="open-artifacts-clip-button">
        <Play fill="currentColor" strokeWidth={0} />
      </span>
    </span>
  );
}

/** The play button of a video that waits to be played. */
export function ClipPlayButton({ label = uiText('Play video'), onPlay, waiting }: { label?: string; onPlay(): void; waiting?: boolean }): ReactNode {
  return (
    <span className="open-artifacts-clip-play">
      <button
        type="button"
        data-clip-waits={waiting ? '' : undefined}
        className="open-artifacts-clip-button"
        aria-label={label}
        onClick={(event) => {
          event.stopPropagation();
          onPlay();
        }}
      >
        <Play fill="currentColor" strokeWidth={0} />
      </button>
    </span>
  );
}

/** Name the track as well as the action when multiple sounds are on stage. */
export function soundButtonLabel(paused: boolean, alt?: string): string {
  const action = paused ? uiText('Play sound') : uiText('Pause sound');
  return alt?.trim() ? `${action}: ${alt.trim()}` : action;
}

/** Props of {@link ClipPlayer}. */
export interface ClipPlayerProps {
  src: string;
  poster?: string;
  /** Plays with sound from the start (else muted, so it may start by itself). */
  sound: boolean;
  loop: boolean;
  /** Audio-only clip (`project/sound/*.mp3|wav`). */
  audio?: boolean;
  alt?: string;
  /** Hide audio badge during presentation (`data-video-hidden`). */
  hidden?: boolean;
  /** Playback start/end trim in seconds (`data-video-trim`). */
  trim?: { from: number; to?: number };
  style: CSSProperties;
}

/** An uploaded clip or audio track while presenting, with trim support and controls. */
export function ClipPlayer({ src, poster, sound, loop, audio, alt, hidden, trim, style }: ClipPlayerProps): ReactNode {
  const mediaRef = useRef<HTMLMediaElement>(null);
  const [paused, setPaused] = useState(true);
  const [muted, setMuted] = useState(!sound && !audio);
  const [awake, setAwake] = useState(false);
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(rest.current), []);
  useEffect(() => {
    if (mediaRef.current) mediaRef.current.muted = muted;
  }, [muted]);

  const applyTrimStart = (): void => {
    const el = mediaRef.current;
    if (el && trim?.from && el.currentTime < trim.from) {
      try { el.currentTime = trim.from; } catch {}
    }
  };
  const onTimeUpdate = (): void => {
    const el = mediaRef.current;
    if (!el || !trim || trim.to === undefined) return;
    const stopAt = trim.to < 0 && Number.isFinite(el.duration) ? Math.max(trim.from, el.duration + trim.to) : trim.to;
    if (stopAt > trim.from && el.currentTime >= stopAt) {
      if (loop) {
        el.currentTime = trim.from;
        void el.play().catch(() => {});
      } else {
        el.pause();
        setPaused(true);
      }
    }
  };

  const wake = (): void => {
    setAwake(true);
    clearTimeout(rest.current);
    rest.current = setTimeout(() => setAwake(false), CLIP_BAR_REST_MS);
  };
  const play = (): void => {
    const el = mediaRef.current;
    applyTrimStart();
    if (el) void el.play().catch(() => setPaused(true));
  };
  const toggle = (): void => {
    const el = mediaRef.current;
    if (!el) return;
    if (el.paused) play();
    else el.pause();
  };

  if (audio) {
    return (
      <>
        <audio
          ref={mediaRef as RefObject<HTMLAudioElement>}
          src={src}
          autoPlay
          muted={muted}
          loop={loop}
          onLoadedMetadata={applyTrimStart}
          onTimeUpdate={onTimeUpdate}
          onPlay={() => setPaused(false)}
          onPause={() => setPaused(true)}
          onEnded={() => setPaused(true)}
        />
        {!hidden && (
          <button
            type="button"
            className="open-artifacts-clip-button"
            aria-label={soundButtonLabel(paused, alt)}
            onClick={(event) => {
              event.stopPropagation();
              toggle();
            }}
            style={{ width: '100%', height: '100%', borderRadius: '50%' }}
          >
            {paused ? <Play fill="currentColor" strokeWidth={0} /> : <Volume2 />}
          </button>
        )}
      </>
    );
  }

  return (
    <>
      <video
        ref={mediaRef as RefObject<HTMLVideoElement>}
        src={src}
        poster={poster}
        autoPlay
        playsInline
        muted={muted}
        loop={loop}
        style={style}
        onLoadedMetadata={applyTrimStart}
        onTimeUpdate={onTimeUpdate}
        onPlay={() => setPaused(false)}
        onPause={() => setPaused(true)}
        onEnded={() => setPaused(true)}
      />
      {/* Over the clip: a click plays or pauses it (and does not turn the slide); moving shows the bar. */}
      <span
        className="open-artifacts-clip-controls"
        data-open-artifacts-clip-controls=""
        data-awake={awake || paused ? '' : undefined}
        onPointerMove={wake}
        onPointerDown={wake}
        onClick={(event) => {
          event.stopPropagation();
          toggle();
        }}
      >
        <span role="group" aria-label={uiText('Video')} className="open-artifacts-clip-bar" onFocus={wake}>
          <button
            type="button"
            aria-label={uiText('Restart')}
            onClick={(event) => {
              event.stopPropagation();
              const el = mediaRef.current;
              if (!el) return;
              el.currentTime = trim?.from ?? 0;
              play();
            }}
          >
            <SkipBack fill="currentColor" />
          </button>
          <button
            type="button"
            aria-label={paused ? uiText('Play') : uiText('Pause')}
            onClick={(event) => {
              event.stopPropagation();
              toggle();
            }}
          >
            {paused ? <Play fill="currentColor" strokeWidth={0} /> : <Pause fill="currentColor" strokeWidth={0} />}
          </button>
          <button
            type="button"
            aria-label={muted ? uiText('Unmute') : uiText('Mute')}
            onClick={(event) => {
              event.stopPropagation();
              setMuted(!muted);
            }}
          >
            {muted ? <VolumeX /> : <Volume2 />}
          </button>
        </span>
      </span>
      {paused ? <ClipPlayButton onPlay={play} /> : null}
    </>
  );
}
