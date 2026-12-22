import type { ReactElement } from 'react';
import { markCovers, meetsCovers, placeClear } from '../comments/mark-covers.ts';
import { useComments } from '../comments/comments.ts';
import { TimelineMarks, useShownMarks } from '../comments/TimelineMarks.tsx';
import { usePlayback } from '../stores/playback.ts';
import { formatPlaybackTime, formatTenthsTime } from '../transport/time-format.ts';
import { timeToX } from './timeline-math.ts';
import { rulerTicks } from './view.ts';

/** About half a time's width on the ruler, in px per character, and the playhead flag's half width. */
const HALF_CHAR_PX = 3;
const FLAG_HALF_PX = 16;

/**
 * Seconds along the top of the filmstrip, the playhead's flag, and the comment marks as pins: a time under a pin is
 * left out and the flag moves to the nearest free room. Drawn for the eye: the playhead slider speaks.
 */
export function Ruler({ total, width }: { total: number; width: number }): ReactElement {
  const time = usePlayback((s) => s.time);
  const active = useComments((s) => s.active);
  const covers = markCovers(useShownMarks(total), width, total, { active, time });
  const { ticks } = rulerTicks(total, width);
  const x = timeToX(time, total, width);
  const flag = placeClear(covers, x, FLAG_HALF_PX, 0, width);
  const shown = (t: number, text: string): boolean => !meetsCovers(covers, timeToX(t, total, width), text.length * HALF_CHAR_PX);
  const start = formatPlaybackTime(0);
  return (
    <div className="relative h-5 shrink-0">
      <div aria-hidden="true" className="absolute inset-0 select-none text-[10px] tabular-nums text-chrome-muted" data-timeline-ruler="">
        {meetsCovers(covers, start.length * HALF_CHAR_PX, start.length * HALF_CHAR_PX) ? null : <span className="absolute top-0.5 left-0">{start}</span>}
        {ticks.map((t) => {
          const text = Number.isInteger(t) ? formatPlaybackTime(t) : formatTenthsTime(t);
          return shown(t, text) ? (
            <span key={t} className="absolute top-0.5 -translate-x-1/2" style={{ left: timeToX(t, total, width) }}>
              {text}
            </span>
          ) : null;
        })}
        <span className="absolute top-0 z-10 -translate-x-1/2 rounded bg-chrome-accent px-1 py-px text-[10px] text-white" style={{ left: flag }} data-ruler-flag="">
          {formatTenthsTime(Math.min(time, total))}
        </span>
      </div>
      <TimelineMarks total={total} />
    </div>
  );
}
