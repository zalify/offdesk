/**
 * The sticker picker's "make your own": when the agent can draw here, a
 * typed word that finds nothing (or the row under the matches) has the
 * agent draw it. The stage shows the drawing as it comes; then Use it or
 * Try again, or type a change and Redraw.
 *
 * The last drawing stays until it is used, across closing the picker; a
 * drawing still running when the picker closes keeps going and is there
 * the next time.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { X } from 'lucide-react';
import type { StickerDrawing } from '@openartifactsai/whiteboard-core';
import { Button, cn } from '@openartifactsai/ui';
import { AGENT_AWAY_TEXT, USAGE_DRAWDOWN_TEXT, stickerFailureText, type StickerDrawFailure, type StickerDrawKind } from '../lib/sticker-asks.ts';
import { announce } from '../services/announce.ts';
import { drawStickerWithAgent, stickerDrawAvailability, stickerDrawingOffered, type StickerDrawAvailability } from '../services/sticker-drawing.ts';
import { setMadeSticker, useStickerMaker, type MadeSticker } from '../state/sticker-maker.ts';
import { DrawnSticker } from './DrawnSticker.tsx';
import { Tip } from './chrome.tsx';
import { STICKER_DRAG_ATTRIBUTE, stickerDrawingAttributes } from './sticker-drag.ts';

/** Side of the stage's drawing, px. */
export const STICKER_STAGE_PX = 96;

/** The call running now, from any picker: a new one, or using a sticker, stops it. */
let running: AbortController | undefined;

const touchLayout = (): boolean => typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Placeholders: a frame of corner marks around a spark. */
const PLACEHOLDERS: Readonly<Record<StickerDrawKind, StickerDrawing>> = {
  lines: {
    kind: 'lines',
    title: 'sticker',
    strokes: ['M12 30 L12 12 L30 12', 'M70 12 L88 12 L88 30', 'M88 70 L88 88 L70 88', 'M30 88 L12 88 L12 70', 'M50 26 Q52 48 74 50 Q52 52 50 74 Q48 52 26 50 Q48 48 50 26 Z'],
    fills: '----f',
    hue: 'ochre',
  },
  pixels: {
    kind: 'pixels',
    title: 'sticker',
    grid: [
      '................',
      '.kkk........kkk.',
      '.k............k.',
      '.k............k.',
      '.......o........',
      '.......o........',
      '......4o4.......',
      '....ooooooo.....',
      '......4o4.......',
      '.......o........',
      '.......o........',
      '................',
      '.k............k.',
      '.k............k.',
      '.kkk........kkk.',
      '................',
    ].join(''),
  },
};

function Placeholder({ kind, size, pulse = false }: { kind: StickerDrawKind; size: number; pulse?: boolean }) {
  return <DrawnSticker drawing={PLACEHOLDERS[kind]} size={size} sketch className={cn('wb-sticker-placeholder', pulse && 'motion-safe:animate-pulse')} />;
}

type DrawingState = { how: 'idle' } | { how: 'drawing'; word: string } | { how: 'failed'; why: StickerDrawFailure; change: boolean };
const IDLE: DrawingState = { how: 'idle' };

/** What the picker tells the row. */
export interface StickerDrawingRowOptions {
  /** The word typed, as a sticker title. */
  word: string;
  /** The words typed, as a change to the drawing. */
  note: string;
  kind: StickerDrawKind;
  /** The word may be drawn (long enough). */
  offer: boolean;
  /** A dedicated description was requested from the pack. */
  making: boolean;
  /** Ask afresh: a drawn sticker with this title is already shown. */
  again: boolean;
  /** Draw in place of the list: nothing matches, or a drawing began here. */
  lead: boolean;
  panel: RefObject<HTMLDivElement | null>;
  list: RefObject<HTMLDivElement | null>;
  /** A drawing began. */
  begun(): void;
  /** A drawing came (the typed words are cleared). */
  made(): void;
  /** Use a drawing (as picking a sticker does). */
  use(drawing: StickerDrawing): void;
  /** Back to the stickers (the typed words are cleared). */
  back(): void;
}

/** What the row gives the picker. */
export interface StickerDrawingRow {
  availability: StickerDrawAvailability | 'wait';
  /** The "make your own" row, under the matches. */
  row: ReactNode;
  /** The stage, over the list. */
  stage: ReactNode;
  /** A failure to show when there is no stage. */
  failed: string | undefined;
  drawing: boolean;
  made: boolean;
  /** Enter: use the drawing, or redraw it with the typed change. */
  enter(): void;
  /** Stops a drawing. */
  stop(): void;
  /** Stops and forgets the drawing (back to the stickers). */
  leave(): void;
  /** A sticker was picked: the drawing is done with. */
  picked(): void;
}

/** The make-your-own row and stage of the sticker picker. */
export function useStickerDrawingRow(options: StickerDrawingRowOptions): StickerDrawingRow {
  const [availability, setAvailability] = useState<StickerDrawAvailability | 'wait'>(() => (stickerDrawingOffered() ? 'wait' : 'off'));
  useEffect(() => {
    let live = true;
    void stickerDrawAvailability().then((can) => live && setAvailability(can));
    return () => {
      live = false;
    };
  }, []);
  const [drawing, setDrawing] = useState<DrawingState>(IDLE);
  const [made, setMade] = useState<MadeSticker | undefined>();
  const kept = useStickerMaker((state) => state.made);
  if (kept !== undefined && kept !== made && drawing.how === 'idle' && options.word === '') setMade(kept);
  const [sketch, setSketch] = useState<StickerDrawing | undefined>();
  const [madeRound, setMadeRound] = useState(0);
  const abortRef = useRef<AbortController | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const paperRef = useRef<HTMLDivElement>(null);
  const failed = drawing.how === 'failed';
  useEffect(() => {
    if (failed && !reducedMotion()) paperRef.current?.animate?.([0, -5, 5, -3, 3, 0].map((offset) => ({ transform: `translateX(${offset}px)` })), { duration: 350 });
  }, [failed]);

  const forget = (): void => {
    if (made === undefined) return;
    running?.abort();
    setMadeSticker(undefined);
  };

  const drawingWord = drawing.how === 'drawing' ? drawing.word : undefined;

  async function drawSticker(change?: string): Promise<void> {
    const word = made?.word ?? options.word;
    const kind = made?.kind ?? options.kind;
    running?.abort();
    const controller = (abortRef.current = running = new AbortController());
    const touch = touchLayout();
    const input = options.panel.current?.querySelector('input');
    if (touch) input?.blur();
    else input?.focus();
    options.begun();
    const again = options.again || made !== undefined || drawing.how === 'failed';
    flushSync(() => {
      setSketch(undefined);
      setDrawing({ how: 'drawing', word });
    });
    announce(uiFormat`The agent is drawing ${word}.`);
    const result = await drawStickerWithAgent({
      word,
      kind,
      again,
      ...(made !== undefined && change !== undefined ? { change: { made, note: change } } : {}),
      signal: controller.signal,
      onSketch: (next) => {
        if (!controller.signal.aborted && mounted.current) setSketch(next);
      },
    });
    if (controller.signal.aborted) return;
    const next = result.how === 'drawn' ? result.made : undefined;
    if (next !== undefined) setMadeSticker(next);
    const stillMounted = mounted.current;
    if (result.how === 'drawn') announce(!stillMounted || touch ? uiFormat`The agent drew ${word}.` : uiFormat`The agent drew ${word}. Enter uses it, or type a change.`);
    else if (result.how === 'failed') announce(stickerFailureText(result.why, change !== undefined));
    if (!stillMounted) return;
    setDrawing(result.how === 'failed' && result.why !== 'away' ? { how: 'failed', why: result.why, change: change !== undefined } : IDLE);
    if (result.how === 'failed' && result.why === 'away') setAvailability('away');
    if (next === undefined) return;
    setMade(next);
    setMadeRound((round) => round + 1);
    options.made();
    // A consent dialog may have taken the focus meanwhile: a change is typed in the search box.
    const field = options.panel.current?.querySelector('input');
    if (!touch && field != null && (document.activeElement === null || document.activeElement === document.body)) field.focus();
  }

  const goBack = (): void => {
    options.back();
    if (!touchLayout()) options.panel.current?.querySelector('input')?.focus();
  };

  const failureText = drawing.how === 'failed' ? stickerFailureText(drawing.why, drawing.change) : undefined;
  const showStage = options.making || drawingWord !== undefined || made !== undefined || (availability === 'yes' && options.offer && options.lead);

  useEffect(() => {
    const list = options.list.current;
    const last = paperRef.current?.parentElement?.lastElementChild;
    if (list == null || last == null) return;
    list.scrollTop += Math.max(0, last.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom);
  }, [showStage, drawingWord, made, failureText, options.note, options.list]);

  const awayTip = (button: ReactNode): ReactNode =>
    availability === 'away' ? (
      <Tip label={AGENT_AWAY_TEXT} side="top">
        <span className="inline-flex">{button}</span>
      </Tip>
    ) : (
      button
    );

  const enterHint = (
    <kbd aria-hidden="true" className="ml-1 font-sans text-[11px] opacity-70">
      ↵
    </kbd>
  );

  const row =
    !showStage && options.offer && availability !== 'off' ? (
      <div data-sticker-row="">
        <button
          type="button"
          disabled={availability !== 'yes'}
          title={availability === 'away' ? AGENT_AWAY_TEXT : USAGE_DRAWDOWN_TEXT}
          onClick={() => void drawSticker()}
          className="flex w-full min-w-0 items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[13px] text-chrome-fg outline-none hover:bg-chrome-hover focus-visible:ring-2 focus-visible:ring-chrome-accent disabled:opacity-50 disabled:hover:bg-transparent"
        >
          <Placeholder kind={options.kind} size={20} />
          <span className="min-w-0 truncate">{uiFormat`Make your own \u201c${options.word}\u201d sticker`}</span>
        </button>
      </div>
    ) : null;

  const paper =
    drawingWord !== undefined && sketch !== undefined ? (
      <DrawnSticker drawing={sketch} size={STICKER_STAGE_PX} sketch />
    ) : made !== undefined && drawingWord !== undefined ? (
      <div className="opacity-40 motion-safe:animate-pulse">
        <DrawnSticker drawing={made.drawing} size={STICKER_STAGE_PX} />
      </div>
    ) : made !== undefined ? (
      <button
        type="button"
        {...{ [STICKER_DRAG_ATTRIBUTE]: '' }}
        {...stickerDrawingAttributes(made.drawing)}
        aria-label={uiFormat`Pick sticker: ${made.word}`}
        onClick={() => options.use(made.drawing)}
        className="cursor-grab touch-pan-y rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-chrome-accent"
      >
        <DrawnSticker drawing={made.drawing} size={STICKER_STAGE_PX} play={madeRound > 0 ? 'move' : undefined} playKey={madeRound} />
      </button>
    ) : (
      <Placeholder kind={options.kind} size={STICKER_STAGE_PX} pulse={drawingWord !== undefined} />
    );

  const buttons =
    drawingWord !== undefined ? (
      <Button variant="ghost" size="sm" disabled className="max-w-full">
        <span className="truncate">{made !== undefined ? uiFormat`Redrawing \u201c${drawingWord}\u201d\u2026` : uiFormat`Drawing \u201c${drawingWord}\u201d\u2026`}</span>
      </Button>
    ) : made !== undefined ? (
      <>
        <Button variant={options.note === '' ? 'primary' : 'secondary'} size="sm" onClick={() => options.use(made.drawing)}>
          {uiText("Use it")}{options.note === '' ? enterHint : null}
        </Button>
        {awayTip(
          <Button
            variant={options.note === '' ? 'secondary' : 'primary'}
            size="sm"
            disabled={availability === 'away'}
            {...(availability === 'away' ? {} : { title: USAGE_DRAWDOWN_TEXT })}
            onClick={() => void drawSticker(options.note === '' ? undefined : options.note)}
          >
            {options.note === '' ? uiText('Try again') : uiText('Redraw')}
            {options.note === '' ? null : enterHint}
          </Button>,
        )}
      </>
    ) : (
      <Button variant="primary" size="sm" disabled={!options.offer || availability !== 'yes'} title={availability === 'away' ? AGENT_AWAY_TEXT : USAGE_DRAWDOWN_TEXT} onClick={() => void drawSticker()}>
        {uiText("Make this sticker")}{enterHint}
      </Button>
    );

  const stage = showStage ? (
    <div className="relative flex flex-col items-center gap-3 px-2 pb-3 pt-5" data-sticker-stage="">
      {drawingWord === undefined && options.note === '' ? (
        <button
          type="button"
          aria-label={uiText("Back to the stickers")}
          onClick={goBack}
          className="absolute right-0 top-0 grid size-7 place-items-center rounded-[6px] text-chrome-muted outline-none hover:bg-chrome-hover hover:text-chrome-fg focus-visible:ring-2 focus-visible:ring-chrome-accent"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      ) : null}
      <div ref={paperRef} className="flex items-center justify-center" style={{ height: STICKER_STAGE_PX }} data-sticker-paper="">
        {paper}
      </div>
      <div data-sticker-row="" className="flex max-w-full items-center justify-center gap-2">
        {buttons}
      </div>
      {failureText !== undefined ? <p className="text-center text-[12px] text-chrome-muted">{failureText}</p> : null}
    </div>
  ) : null;

  return {
    availability,
    row,
    stage,
    failed: showStage ? undefined : failureText,
    drawing: drawingWord !== undefined,
    made: made !== undefined,
    enter() {
      if (drawingWord !== undefined) return;
      if (made === undefined) {
        if (showStage && options.offer && availability === 'yes') void drawSticker();
        return;
      }
      if (options.note === '') options.use(made.drawing);
      else if (availability === 'yes') void drawSticker(options.note);
    },
    stop() {
      abortRef.current?.abort();
      setDrawing(IDLE);
    },
    leave() {
      abortRef.current?.abort();
      setDrawing(IDLE);
      setMade(undefined);
      forget();
    },
    picked: forget,
  };
}
