/**
 * The speaker view this page turns into while the show plays in a window of
 * its own: a bar with the clock, the position, previous / next and Exit;
 * the current slide with its neighbours; and the speaker notes beside them.
 * With notes off the layout is bare: the slide and its neighbours centred.
 * A "Next:" line names the next build, or the next slide when there is no
 * room for the neighbours.
 * The show's keys work here too (the Presenter listens on both windows).
 */

import { uiFormat, uiText } from '../../i18n/locale.ts';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { SLIDE_HEIGHT, SLIDE_WIDTH, slideTitle, type Slide } from '@openartifactsai/slides-core';
import { IconButton, cn } from '@openartifactsai/ui';
import { useDeck } from '../../state/deck.ts';
import { useElementSize } from '../../render/SlideView.tsx';
import { EXIT_LABEL, resetClock, speakerRows, toggleClock } from '../../lib/present-controls.ts';
import { NotesEditor } from '../NotesPane.tsx';
import { NotesSizeControl, useNotesSize } from './NotesSize.tsx';
import { Preview, formatElapsed, type ShowClock } from './SpeakerWindow.tsx';
import type { ShowPosition } from './Presenter.tsx';

const RATIO = (): number => SLIDE_WIDTH / SLIDE_HEIGHT;
const PILL = 'min-h-8 shrink-0 rounded-lg border border-white/20 bg-white/5 px-3 text-[0.8125rem] text-white/85 outline-none hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-accent';
const NAV = 'text-white/85 hover:bg-white/10 hover:text-white disabled:opacity-25';

/** Props of {@link SpeakerPage}. */
export interface SpeakerPageProps {
  position: ShowPosition;
  /** 0-based place of the slide in the show. */
  index: number;
  count: number;
  /** Build steps of the slide on screen. */
  steps: number;
  previousId: string | null;
  nextId: string | null;
  /** Show the notes column (else the bare layout). */
  notes: boolean;
  clock: ShowClock;
  onClock: (clock: ShowClock) => void;
  onNext: () => void;
  onPrevious: () => void;
  onExit: () => void;
}

/** A neighbouring slide under the current one: its thumbnail when there is room, and a caption. */
function Neighbour({ slide, label, width, thumb }: { slide: Slide | undefined; label: string; width: number; thumb: boolean }): ReactNode {
  return (
    <div className="flex min-w-0 flex-col gap-1" style={{ width }}>
      {thumb && slide ? <Preview slide={slide} done={0} width={width} /> : null}
      <div className="truncate text-xs text-white/60">
        <span className="text-white/40">{label}: </span>
        {slide ? (slideTitle(slide) ?? uiText('Untitled slide')) : 'none'}
      </div>
    </div>
  );
}

/** The in-page speaker view of a show playing in another window. */
export function SpeakerPage({ position, index, count, steps, previousId, nextId, notes, clock, onClock, onNext, onPrevious, onExit }: SpeakerPageProps): ReactNode {
  const slide = useDeck((s) => s.slides[position.id]?.slide);
  const [notesSize, setNotesSize] = useNotesSize();
  const previousSlide = useDeck((s) => (previousId ? s.slides[previousId]?.slide : undefined));
  const nextSlide = useDeck((s) => (nextId ? s.slides[nextId]?.slide : undefined));
  const root = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  const currentBox = useRef<HTMLDivElement>(null);
  const columnSize = useElementSize(column);
  const currentSize = useElementSize(currentBox);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    root.current?.focus();
    const tick = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(tick);
  }, []);

  if (!slide) return null;
  const paused = clock.pausedAt !== null;
  const elapsed = (clock.pausedAt ?? now) - clock.startedAt;
  const rows = speakerRows(columnSize?.h ?? 0);
  const ratio = RATIO();
  const currentW = currentSize ? Math.max(0, Math.floor(Math.min(currentSize.w, currentSize.h * ratio))) : 0;
  const thumbW = Math.max(96, Math.floor(Math.min(240, (columnSize?.h ?? 0) * 0.24 * ratio)));
  const atStart = index === 0 && position.done === 0;
  const atEnd = !nextSlide && position.done >= steps;
  const nextLine =
    position.done < steps ? (
      <>
        <span className="text-white/40">{uiText('Next:')} </span>{uiFormat`build ${position.done + 1} of ${steps}`}
      </>
    ) : rows.nav ? null : nextSlide ? (
      <>
        <span className="text-white/40">{uiText('Next:')} </span>
        {slideTitle(nextSlide) ?? uiFormat`Slide ${index + 2}`}
      </>
    ) : (
      <span className="text-white/40">{uiText('End of presentation')}</span>
    );

  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={uiText('Slide presentation')}
      tabIndex={-1}
      data-speaker-page=""
      className="fixed inset-0 z-[2000] flex flex-col bg-neutral-950 text-white outline-none"
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-white/15 px-4 py-2 text-sm">
        <span className={cn('font-mono text-[1.75rem] tabular-nums', paused && 'text-white/40')} role="timer" aria-label={uiText('Elapsed time')}>
          {formatElapsed(elapsed)}
        </span>
        <button type="button" className={PILL} onClick={() => onClock(toggleClock(clock, Date.now()))}>
          {paused ? uiText('Resume') : uiText('Pause')}
        </button>
        <button type="button" className={PILL} onClick={() => onClock(resetClock(clock, Date.now()))}>
          {uiText('Reset')}
        </button>
        <span className="ml-auto select-none tabular-nums">
          {index + 1} / {count}
        </span>
        <IconButton noTooltip label={uiText('Previous slide')} icon={<ChevronLeft className="size-4" />} className={NAV} disabled={atStart} onClick={onPrevious} />
        <IconButton noTooltip label={uiText('Next slide')} icon={<ChevronRight className="size-4" />} className={NAV} disabled={atEnd} onClick={onNext} />
        <button type="button" className={PILL} onClick={onExit}>
          {EXIT_LABEL}
        </button>
      </div>

      <div className="flex min-h-0 flex-1">
        <div ref={column} className={cn('flex min-h-0 min-w-0 flex-col gap-3 px-4 pb-4 pt-3', notes ? 'shrink-0 basis-[58%] border-r border-white/15' : 'flex-1')}>
          <div ref={currentBox} className="flex min-h-0 flex-1 items-start justify-center">
            {currentW > 0 ? <Preview slide={slide} done={position.done} width={currentW} /> : null}
          </div>
          {nextLine ? <div className={cn('truncate text-sm text-white/70', !notes && 'text-center')}>{nextLine}</div> : null}
          {rows.nav ? (
            <div data-speaker-neighbours="" className={cn('flex gap-4', notes ? 'justify-between' : 'justify-center')}>
              <Neighbour slide={previousSlide} label={uiText('Previous')} width={thumbW} thumb={rows.thumbs} />
              <Neighbour slide={nextSlide} label={uiText('Next')} width={thumbW} thumb={rows.thumbs} />
            </div>
          ) : null}
        </div>
        {notes ? (
          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex items-center gap-2 px-4 pt-3 text-[11px] uppercase tracking-wide text-white/50">
              <span className="flex-1">{uiText('Speaker notes')}</span>
              <NotesSizeControl size={notesSize} onSize={setNotesSize} />
            </div>
            <div className="min-h-0 flex-1" style={{ fontSize: `calc(clamp(0.9375rem,1.6vw,1.375rem) * ${notesSize})` }}>
              <NotesEditor
                key={position.id}
                slideId={position.id}
                label={uiText('Speaker notes')}
                className="h-full w-full resize-none bg-transparent px-4 py-2 leading-relaxed text-white outline-none placeholder:text-white/40 [font-size:inherit]"
              />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
