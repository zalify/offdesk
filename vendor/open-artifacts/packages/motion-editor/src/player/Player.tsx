import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent, type ReactElement } from 'react';
import { toWorldPoint } from '@openartifactsai/editor-kit';
import { BlankVeil } from '../blank/BlankVeil.tsx';
import { filmMomentOf, pointAnchorAt, stageCamera } from '../comments/anchor-place.ts';
import { CommentLayer } from '../comments/CommentLayer.tsx';
import { draftComment, useComments } from '../comments/comments.ts';
import { pause, play, seekTo } from '../engine/actions.ts';
import { StagePresence, usePresenceWatch } from '../presence/Presence.tsx';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useUi } from '../stores/ui.ts';
import { ComingScene } from './ComingScene.tsx';
import { EndedOffers } from './EndedOffers.tsx';
import { FilmStates } from './FilmStates.tsx';
import { createPictureClicks, type PictureSpot } from './stage-clicks.ts';
import { StageView } from './StageView.tsx';
import { WorkingBar } from './WorkingBar.tsx';

/** The picture and everything over it; out of comment mode a click on the picture plays or pauses. */
export function Player(): ReactElement {
  const ready = useFilm((s) => s.stage === 'ready');
  const commenting = useComments((s) => s.on);
  usePresenceWatch();
  return (
    <div className="relative min-h-0 flex-1" data-video-player="">
      <StageView under={ready && !commenting ? <PictureClickArea /> : null}>
        <StagePresence />
        <ComingScene />
        <FilmStates />
        <BlankVeil />
        <WorkingBar />
        <EndedOffers />
        <CommentLayer />
      </StageView>
    </div>
  );
}

/** Starts a comment at a spot on the picture, on the frame at `time`. */
function commentAtSpot(spot: PictureSpot, time: number): void {
  const box = useUi.getState().stageBox;
  const { meta, scenes, clock } = useFilm.getState();
  const width = meta?.width ?? scenes?.width;
  const height = meta?.height ?? scenes?.height;
  if (box === null || width === undefined || height === undefined) return;
  const film = { width, height };
  draftComment(pointAnchorAt(toWorldPoint(stageCamera(box, film), spot), film, filmMomentOf(clock, time)));
}

/** Under what lies over the picture: clicks that play, pause, and a double click that comments on the frame. */
function PictureClickArea(): ReactElement {
  const area = useRef<HTMLDivElement>(null);
  const [clicks] = useState(() =>
    createPictureClicks({
      playing: () => usePlayback.getState().playing,
      now: () => usePlayback.getState().time,
      pause,
      play,
      seek: seekTo,
      comment: commentAtSpot,
    }),
  );
  useEffect(() => {
    // A pending click lasts while the picture is all that is pressed; a held Cmd or Ctrl repeating does not end it.
    const listening = new AbortController();
    const early = { capture: true, signal: listening.signal };
    const heldModifier = (event: KeyboardEvent): boolean => event.repeat && ['Meta', 'Control'].includes(event.key);
    const onPicture = (event: PointerEvent): boolean => event.button === 0 && event.target === area.current;
    window.addEventListener('keydown', (event) => heldModifier(event) || clicks.cancel(), early);
    window.addEventListener('pointerdown', (event) => onPicture(event) || clicks.cancel(), early);
    return () => {
      listening.abort();
      clicks.cancel();
    };
  }, [clicks]);
  const spotOf = (event: ReactPointerEvent | ReactMouseEvent): PictureSpot => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  return (
    <div
      ref={area}
      aria-hidden="true"
      className="absolute inset-0"
      onPointerDown={(event) => {
        if (event.button === 0) clicks.down(spotOf(event), event.pointerType === 'touch');
      }}
      onClick={(event) => clicks.click(event.detail, spotOf(event))}
    />
  );
}
