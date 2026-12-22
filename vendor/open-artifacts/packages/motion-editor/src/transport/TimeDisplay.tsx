import type { ReactElement } from 'react';
import { useReviewPrefs } from '../review/prefs.ts';
import { selectDuration, selectFps, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { frameTimecode, speedText } from '@openartifactsai/motion-core';
import { useCurrentSpeed } from './speed.ts';
import { formatPlaybackTime } from './time-format.ts';

/** `0:03 / 0:12`, or `00:03:12 / 00:12:00` with Show timecode on; a screen reader reads the playhead's slider instead. */
export function TimeDisplay(): ReactElement {
  const timecode = useReviewPrefs((s) => s.timecode);
  const fps = useFilm(selectFps);
  const shown = usePlayback((s) => (timecode ? frameTimecode(s.time, fps) : formatPlaybackTime(s.time)));
  const total = useFilm((s) => (timecode ? frameTimecode(selectDuration(s), fps) : formatPlaybackTime(selectDuration(s))));
  const speed = useCurrentSpeed();
  return (
    <span aria-hidden="true" data-time-display="" className="shrink-0 whitespace-pre px-1.5 text-[13px] tabular-nums text-chrome-muted">
      <span className="text-chrome-fg">{shown}</span>
      <span className="@max-[24rem]:hidden" data-time-total="">
        {' '}
        / {total}
      </span>
      {speed === 1 ? null : (
        <span className="text-chrome-fg" data-animation-speed="">
          {' · '}
          {speedText(speed)}
        </span>
      )}
    </span>
  );
}
