import { useRef, type ReactElement } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { SliderInput } from '@openartifactsai/ui';
import { selectDuration, useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { anchorShare, keepView, mostZoom, sliderShare, WHOLE_VIEW, zoomAtShare, zoomedIn, zoomedOut, zoomViewBy, useTimelineView, type TimelineView } from './view.ts';
import { useTimelinePinches } from './gestures.ts';
import * as words from './words.ts';

/** "Whole animation in view", or how many seconds the window shows. */
export function zoomSays(view: TimelineView, total: number): string {
  return view.zoom <= 1 ? words.WHOLE_IN_VIEW : words.inView(total / view.zoom);
}

/** Zoom out, a slider, zoom in: the window every row of the timeline shares. */
export function ZoomControl({ tipSide = 'top' }: { tipSide?: 'top' | 'bottom' }): ReactElement {
  const total = useFilm(selectDuration);
  const control = useRef<HTMLDivElement>(null);
  useTimelinePinches(control, total);
  const zoom = useTimelineView((s) => s.zoom);
  const offset = useTimelineView((s) => s.offset);
  const view = keepView({ zoom, offset }, total);
  const most = mostZoom(total);
  const out = view.zoom <= 1;
  const full = view.zoom >= most - 1e-9;
  const playhead = (): number => usePlayback.getState().time;
  const go = (next: TimelineView, say: boolean): void => {
    useTimelineView.getState().set(next);
    if (say) announce(zoomSays(next, total));
  };
  return (
    <div ref={control} className="flex shrink-0 items-center" data-timeline-zoom="">
      <ToolButton
        label={words.ZOOM_OUT}
        size="lg"
        tipSide={tipSide}
        aria-disabled={out || undefined}
        className="aria-disabled:opacity-40"
        icon={<ZoomOut />}
        onClick={() => {
          if (!out) go(zoomedOut(view, total, playhead()), true);
        }}
      />
      <div className="w-20 px-1">
        <SliderInput
          aria-label={words.ZOOM}
          value={Math.round(sliderShare(view, total) * 100)}
          min={0}
          max={100}
          step={1}
          disabled={most <= 1}
          onChange={(share) =>
            go(share <= 0 ? WHOLE_VIEW : zoomViewBy(view, total, zoomAtShare(share / 100, total) / view.zoom, anchorShare(view, total, playhead())), false)
          }
        />
      </div>
      <ToolButton
        label={words.ZOOM_IN}
        size="lg"
        tipSide={tipSide}
        aria-disabled={full || undefined}
        className="aria-disabled:opacity-40"
        icon={<ZoomIn />}
        onClick={() => {
          if (!full) go(zoomedIn(view, total, playhead()), true);
        }}
      />
    </div>
  );
}
