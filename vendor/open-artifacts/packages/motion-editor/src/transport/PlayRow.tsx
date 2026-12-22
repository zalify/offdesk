import { useLayoutEffect, useRef, type ReactElement, type RefObject } from 'react';
import { Pause, Play, Repeat, RotateCcw, SkipBack, SkipForward } from 'lucide-react';
import { ChromeDivider, ToolButton } from '@openartifactsai/editor-kit/react';
import { announce } from '@openartifactsai/editor-kit';
import { restart, seekTo, togglePlay } from '../engine/actions.ts';
import { toggleLoop, useLoopButton } from '../review/loop-span.ts';
import { selectDuration, selectFps, selectParts, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { cutAfter, cutBefore, cutTimes } from '../timeline/cuts.ts';
import { sceneName } from '../timeline/words.ts';
import { spokenJump } from './time-format.ts';
import { ZoomControl } from '../timeline/ZoomControl.tsx';
import { measured, SLIDER_ROOM, usePopupSide } from './placement.ts';
import { TimeDisplay } from './TimeDisplay.tsx';
import { CaptionSwitch } from '../captions/CaptionSwitch.tsx';
import { VolumeControl } from './VolumeControl.tsx';
import * as words from './words.ts';

/**
 * Counts the row's controls as the playback bar's width, so the page goes back to the one bottom bar when the row and
 * the actions bar no longer fit side by side (the volume slider counts as open, as on the top bar).
 */
function useRowRoom(row: RefObject<HTMLDivElement | null>): void {
  useLayoutEffect(() => {
    const element = row.current;
    if (element === null) return;
    const measure = (): void => {
      let width = 0;
      for (const child of element.children) if (child instanceof HTMLElement && !child.hasAttribute('data-play-row-gap')) width += child.offsetWidth;
      const slider = element.querySelector<HTMLElement>('[data-volume-slider]');
      measured('playback', width + (slider === null ? 0 : SLIDER_ROOM - slider.offsetWidth));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [row]);
}

/** Over the timeline in film mode: previous cut, play, next cut and the time; sound, loop and zoom on the right. */
export function PlayRow(): ReactElement {
  const row = useRef<HTMLDivElement>(null);
  useRowRoom(row);
  return (
    <div ref={row} role="toolbar" aria-label={words.PLAYBACK} className="flex h-10 shrink-0 items-center gap-0.5 px-2" data-video-transport="" data-play-row="">
      <PlayRowControls />
    </div>
  );
}

/** Keep the cut buttons with playback. In the compact layout zoom stays by the timeline. */
export function PlayRowControls({ compact = false }: { compact?: boolean }): ReactElement {
  const tipSide = usePopupSide();
  const playing = usePlayback((s) => s.playing);
  const loop = useLoopButton();
  const time = usePlayback((s) => s.time);
  const ready = useFilm((s) => s.stage === 'ready');
  const total = useFilm(selectDuration);
  const parts = useFilm(selectParts);
  const fps = useFilm(selectFps);
  const cuts = cutTimes(parts.map((part) => part.playStart));
  const before = cutBefore(cuts, time, fps);
  const after = cutAfter(cuts, time, fps);
  // The cut is found from the playhead as it is when pressed, not as last drawn; playing goes on from there.
  const jump = (to: number | null): void => {
    if (to === null) return;
    const at = Math.min(to, total);
    seekTo(at);
    const index = parts.findIndex((part) => Math.abs(part.playStart - at) < 1e-6);
    const part = parts[index];
    announce(spokenJump(at, total, part === undefined ? null : sceneName(part.label, index)));
  };
  const back = (): void => {
    const now = usePlayback.getState();
    jump(cutBefore(cuts, now.time, fps, now.playing));
  };
  const on = (): void => jump(cutAfter(cuts, usePlayback.getState().time, fps));
  return (
    <>
      <ToolButton tipSide={tipSide} label={words.PREVIOUS_CUT} size="lg" disabled={!ready || before === null} icon={<SkipBack />} onClick={back} />
      <ToolButton
        label={playing ? words.PAUSE : ready ? words.PLAY : words.NO_ANIMATION_TO_PLAY}
        data-video-play=""
        shortcut="Space"
        tipSide={tipSide}
        size="lg"
        disabled={!ready}
        icon={playing ? <Pause /> : <Play />}
        onClick={togglePlay}
      />
      <ToolButton tipSide={tipSide} label={words.NEXT_CUT} size="lg" disabled={!ready || after === null} icon={<SkipForward />} onClick={on} />
      {compact && (
        <>
          <ToolButton label={words.BACK_TO_START} shortcut="Home" size="lg" tipSide={tipSide} disabled={!ready} icon={<RotateCcw />} onClick={restart} />
          <ChromeDivider />
        </>
      )}
      <TimeDisplay />
      {!compact && <span className="flex-1" data-play-row-gap="" />}
      <VolumeControl />
      <CaptionSwitch />
      <ToolButton tipSide={tipSide} label={words.LOOP} size="lg" pressed={loop.on} tip={loop.tip} icon={<Repeat />} onClick={toggleLoop} />
      {!compact && <ZoomControl />}
    </>
  );
}
