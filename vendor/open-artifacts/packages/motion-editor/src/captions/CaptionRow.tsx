/**
 * The Captions row of the timeline: the film's captions, and behind them the row itself, a button whose card asks the
 * agent to caption every bit of speech in the film or goes to the caption fields. While the agent captions, the row
 * says so and marks where people seem to talk.
 */

import { memo, useEffect, useId, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactElement } from 'react';
import { create } from 'zustand';
import { Captions, Loader2, X } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { Button, IconButton, Popover, cn } from '@openartifactsai/ui';
import { CAPTION_THE_EDIT_SAY, captionTheEditRequest, type ClipSoundUse } from '@openartifactsai/motion-core';
import { sendAgentRequest } from '../agent/send.ts';
import { useFilmDocuments } from '../clips/scene-clip.ts';
import { filmSource } from '../host/live-film.ts';
import { CaptionPreference } from './CaptionSwitch.tsx';
import { useClipSound } from '../laid/sound.ts';
import { useWave } from '../laid/waves.ts';
import { useFilm } from '../stores/film.ts';
import { useWorking } from '../stores/working.ts';
import type { LaneContext } from '../timeline/lanes.ts';
import { CaptionLane } from './CaptionLane.tsx';
import { captionsToType } from './LaidCaptions.tsx';
import { filmCaptions } from './scene-captions.ts';
import { speechOnClock, stepPeaks } from './speech.ts';
import * as words from './words.ts';

/** The row's name hides once a caption starts this close to the window's left edge. */
const NAME_ROOM_PX = 88;

interface CaptionAsk {
  /** The captions as they were when the agent was asked; whether its work on them has begun. */
  asked: { before: string; begun: boolean } | null;
}

export const useCaptionAsk = create<CaptionAsk>()(() => ({ asked: null }));

const captionsNow = (): string => {
  const parts = useFilm.getState().clock?.parts ?? [];
  return JSON.stringify(filmCaptions(parts, filmSource.documents()).map((line) => [line.at, line.text]));
};

/** Follows the agent's turn after it was asked for captions: says when they came. */
export function watchCaptionAsk(): () => void {
  return useWorking.subscribe((state, before) => {
    const { asked } = useCaptionAsk.getState();
    if (asked === null) return;
    const working = state.activity === 'working';
    if (working && !asked.begun) useCaptionAsk.setState({ asked: { ...asked, begun: true } });
    else if (!working && before.activity === 'working' && asked.begun) {
      useCaptionAsk.setState({ asked: null });
      if (captionsNow() !== asked.before) announce(words.CAPTIONS_ADDED);
    }
  });
}

/** Whether a clip in the film plays its own sound, so there may be speech to caption. */
export const hasSpokenSound = (own: readonly ClipSoundUse[]): boolean => own.some((use) => use.level > 0);

/** Whether the row shows: there are captions, speech to caption, or the agent is captioning. */
export function captionRowWanted(captioned: boolean): boolean {
  return captioned || hasSpokenSound(useClipSound.getState().own) || useCaptionAsk.getState().asked !== null;
}

function useCaptioning(): boolean {
  const asked = useCaptionAsk((s) => s.asked);
  const working = useWorking((s) => s.activity === 'working');
  return asked !== null && (working || !asked.begun);
}

const SpeechOf = memo(function SpeechOf({ use, context, first }: { use: ClipSoundUse; context: LaneContext; first: number }): ReactElement | null {
  const wave = useWave(use.name);
  const spans = useMemo(() => (wave === null ? [] : speechOnClock(stepPeaks(wave), use)), [wave, use]);
  return (
    <>
      {spans
        .filter(([start]) => start < context.total)
        .map(([start, end], index) => (
          <i
            key={`${start}`}
            className="absolute inset-y-1.5 animate-pulse rounded-full bg-chrome-line"
            style={{
              left: start * context.pxPerSecond,
              width: Math.max(2, (Math.min(end, context.total) - start) * context.pxPerSecond),
              animationDelay: `${(first + index) * 90}ms`,
            }}
          />
        ))}
    </>
  );
});

interface CardAt {
  x: number;
  byKey: boolean;
}

export function CaptionRow({ context }: { context: LaneContext }): ReactElement | null {
  const documents = useFilmDocuments();
  const parts = useFilm((s) => s.clock?.parts ?? null);
  const lines = useMemo(() => (parts === null ? [] : filmCaptions(parts, documents)), [parts, documents]);
  const own = useClipSound((s) => s.own);
  const captioning = useCaptioning();
  const captioned = lines.length > 0;
  const spoken = hasSpokenSound(own);
  const [card, setCard] = useState<CardAt | null>(null);
  const track = useRef<HTMLButtonElement | null>(null);
  const workingId = useId();
  const shown = captioned || spoken || captioning;
  useEffect(() => {
    if (!shown) setCard(null);
  }, [shown]);
  if (!(context.total > 0)) return null;
  if (!shown) return <CaptionLane context={context} />;

  const close = (): void => {
    const inCard = document.activeElement?.closest('[data-caption-card]') != null;
    const byKey = card?.byKey === true;
    setCard(null);
    if (byKey || inCard) track.current?.focus({ preventScroll: true });
  };
  const press = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    if (card !== null) return setCard(null);
    const box = event.currentTarget.getBoundingClientRect();
    const windowLeft = event.currentTarget.closest('[data-timeline-window]')?.getBoundingClientRect().left ?? box.left;
    const byKey = event.detail === 0;
    setCard({ x: (byKey ? Math.max(windowLeft, box.left) + 12 : event.clientX) - box.left, byKey });
  };
  const ask = (): void => {
    if (captioning) return;
    useCaptionAsk.setState({ asked: { before: captionsNow(), begun: false } });
    void sendAgentRequest(captionTheEditRequest(), { say: CAPTION_THE_EDIT_SAY }).then((outcome) => {
      if (outcome !== 'sent') useCaptionAsk.setState({ asked: null });
    });
  };
  const typeAt = captionsToType();
  const left = context.offset * context.pxPerSecond;
  const crowded = lines.some((line) => line.at + line.dur > context.offset && (line.at - context.offset) * context.pxPerSecond < NAME_ROOM_PX);
  const pills = captioning && !captioned;
  let counted = 0;
  return (
    <div className="relative h-full min-w-0" data-caption-layer="" data-working={captioning ? '' : undefined} data-pills={pills ? '' : undefined}>
      <button
        ref={track}
        type="button"
        data-caption-track=""
        data-selected={card !== null ? '' : undefined}
        aria-label={words.CAPTIONS}
        aria-haspopup="dialog"
        aria-expanded={card !== null}
        aria-busy={captioning || undefined}
        aria-describedby={captioning ? workingId : undefined}
        className={cn(
          'absolute inset-0 rounded-[4px] border border-dashed border-transparent outline-none hover:border-chrome-line focus-visible:ring-2 focus-visible:ring-chrome-ring',
          card !== null && 'border-chrome-line bg-chrome-hover',
        )}
        onClick={press}
      />
      <span id={workingId} hidden>
        {words.AGENT_CAPTIONING}
      </span>
      <span aria-hidden="true" data-caption-name="" className="pointer-events-none absolute inset-y-0 flex items-center gap-1 px-1 text-[11px] text-chrome-muted" style={{ left }}>
        {captioning ? <Loader2 className="size-3 animate-spin" /> : <Captions className="size-3" />}
        {captioning ? <span className="animate-pulse">{words.CAPTIONS}</span> : crowded ? null : <span>{words.CAPTIONS}</span>}
      </span>
      {pills ? (
        <span aria-hidden="true" data-caption-pills="" className="pointer-events-none absolute inset-0">
          {own.map((use) => {
            const first = counted;
            counted += 8;
            return <SpeechOf key={`${use.name}:${use.at}`} use={use} context={context} first={first} />;
          })}
        </span>
      ) : null}
      <CaptionLane context={context} />
      {card !== null ? (
        <Popover
          open
          onOpenChange={(next) => (next ? undefined : close())}
          side="bottom"
          align={card.byKey ? 'start' : 'center'}
          initialFocus={card.byKey}
          finalFocus={false}
          className="w-max max-w-[min(22rem,calc(100vw-24px))] p-0"
          trigger={<span aria-hidden="true" className="pointer-events-none invisible absolute bottom-0 h-px w-px" style={{ left: card.x }} />}
        >
          <div role="group" aria-label={words.CAPTIONS} data-caption-card="" className="flex min-w-0 flex-col">
            <div className="flex min-w-0 items-center gap-2 px-4 pt-3">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{words.CAPTIONS}</span>
              <IconButton size="sm" label={words.CLOSE} icon={<X />} noTooltip onClick={close} />
            </div>
            <div className="flex flex-wrap gap-2 px-4 pt-2 pb-3">
              <Button size="sm" data-caption-ask="" aria-busy={captioning || undefined} icon={captioning ? <Loader2 className="animate-spin" /> : undefined} onClick={ask}>
                {captioned ? words.REDO_WITH_AGENT : words.CAPTION_WITH_AGENT}
              </Button>
              <CaptionPreference after={close} />
              {typeAt !== null ? (
                <Button
                  size="sm"
                  data-caption-type=""
                  onClick={() => {
                    setCard(null);
                    // After the card has gone, or focus would go back to the row as it closes.
                    requestAnimationFrame(() => setTimeout(typeAt));
                  }}
                >
                  {captioned ? words.EDIT_CAPTIONS : words.TYPE_CAPTIONS}
                </Button>
              ) : null}
            </div>
          </div>
        </Popover>
      ) : null}
    </div>
  );
}
