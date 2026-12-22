import { useMemo, useRef, useState, type ReactElement } from 'react';
import { announce } from '@openartifactsai/editor-kit';
import { cn } from '@openartifactsai/ui';
import { seekTo } from '../engine/actions.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import type { LaneContext } from '../timeline/lanes.ts';
import { timeToX } from '../timeline/timeline-math.ts';
import { formatPlaybackTime } from '../transport/time-format.ts';
import { useFilmDocuments } from '../clips/scene-clip.ts';
import { filmCaptions } from './scene-captions.ts';
import { captionKeyStep, nearestCaption } from './timing.ts';
import * as words from './words.ts';

export const CAPTION_LANE_HEIGHT = 22;
/** Narrower than this, a caption shows as a dot without its words. */
const NARROW_PX = 20;

/** The film's captions on a row of the timeline: each where it shows; arrows, Home and End move between them, a press goes there. */
export function CaptionLane({ context }: { context: LaneContext }): ReactElement | null {
  const documents = useFilmDocuments();
  const parts = useFilm((s) => s.clock?.parts ?? null);
  const time = usePlayback((s) => s.time);
  const lines = useMemo(() => (parts === null ? [] : filmCaptions(parts, documents)), [parts, documents]);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const [focused, setFocused] = useState<number | null>(null);
  if (lines.length === 0 || !(context.total > 0)) return null;
  const active = focused !== null && focused < lines.length ? focused : nearestCaption(lines, time);
  return (
    <div role="group" aria-label={words.CAPTIONS} data-caption-lane="" className="pointer-events-none relative h-full min-w-0">
      {lines.map((line, index) => {
        const left = timeToX(line.at, context.total, context.width);
        const right = timeToX(Math.min(line.at + line.dur, context.total), context.total, context.width);
        const narrow = right - left < NARROW_PX;
        const clock = formatPlaybackTime(line.at);
        const playing = time >= line.at && time < line.at + line.dur;
        return (
          <button
            key={`${line.at}:${index}`}
            ref={(element) => {
              buttons.current[index] = element;
            }}
            type="button"
            tabIndex={index === active ? 0 : -1}
            lang={line.lang}
            aria-label={words.laneCaption(line.text, clock)}
            data-narrow={narrow ? '' : undefined}
            data-now={playing ? '' : undefined}
            className={cn(
              'pointer-events-auto absolute inset-y-0.5 overflow-hidden rounded-[4px] border bg-chrome px-1 text-left text-[11px] leading-none outline-none',
              'focus-visible:ring-2 focus-visible:ring-chrome-ring',
              playing ? 'border-[var(--vid-played)]' : 'border-chrome-line',
            )}
            style={narrow ? { left: (left + right) / 2 - NARROW_PX / 2, width: NARROW_PX } : { left, width: right - left }}
            onFocus={() => setFocused(index)}
            onBlur={(event) => {
              if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) setFocused(null);
            }}
            onKeyDown={(event) => {
              if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
              const next = captionKeyStep(event.key, index, lines.length);
              if (next === null) return;
              event.preventDefault();
              event.stopPropagation();
              setFocused(next);
              buttons.current[next]?.focus();
            }}
            onClick={() => {
              seekTo(line.at);
              announce(words.playheadAt(clock));
            }}
          >
            {narrow ? null : (
              <span aria-hidden="true" className="block truncate">
                {line.text}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
