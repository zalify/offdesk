/**
 * Has the agent draw a sticker through the page's `sample` capability: the
 * sketch shows as the answer comes, a call can be stopped, and the reason a
 * drawing did not come is told apart (see `lib/sticker-asks.ts`).
 *
 * A first drawing of a word may come from the answer cache; asking again, a
 * change, a word whose last answer was broken, or a word a drawn sticker
 * already has asks the model afresh.
 */

import type { SampleCapability } from '@openartifactsai/runtime';
import type { StickerDrawing } from '@openartifactsai/whiteboard-core';
import {
  STICKER_REPLY_CHAR_LIMIT,
  drawingFromReply,
  replyLooksLikeDrawing,
  replySaysNone,
  sampleFailureReason,
  sketchFromReply,
  stickerChangeTurns,
  stickerPrompt,
  type StickerDrawFailure,
  type StickerDrawKind,
} from '../lib/sticker-asks.ts';
import type { MadeSticker } from '../state/sticker-maker.ts';
import { maybeSession } from './session.ts';

/** Whether this page can have the agent draw: not at all, yes, or not now (the person turned it down). */
export type StickerDrawAvailability = 'off' | 'yes' | 'away';

/** How a drawing call ended. */
export type StickerDrawOutcome = { how: 'drawn'; made: MadeSticker } | { how: 'failed'; why: StickerDrawFailure } | { how: 'stopped' };

/** What a call asks for. */
export interface StickerDrawRequest {
  word: string;
  kind: StickerDrawKind;
  /** Asking again (never from the cache). */
  again: boolean;
  /** A change to this drawing. */
  change?: { made: MadeSticker; note: string };
  signal: AbortSignal;
  /** The drawing so far, as the answer comes. */
  onSketch(sketch: StickerDrawing | undefined): void;
}

/** What drawing needs of the page's `sample` capability: the call, and whether the person allowed it. */
export type StickerSampler = Pick<SampleCapability, 'state'> & ((input: Parameters<SampleCapability>[0], options?: Parameters<SampleCapability>[1]) => ReturnType<SampleCapability>);

const sessionSampler = (): StickerSampler | null => maybeSession()?.sample ?? null;

/** First asks whose answer was broken or a drawing: asked afresh next time. */
const askedAfresh = new Set<string>();
let away = false;

/** Whether drawing is on here, without asking anything. */
export function stickerDrawingOffered(): boolean {
  return sessionSampler() !== null;
}

/** Whether the agent can draw now. */
export async function stickerDrawAvailability(sample: StickerSampler | null = sessionSampler()): Promise<StickerDrawAvailability> {
  if (sample === null) return 'off';
  if (away) return 'away';
  const state = await sample.state().catch(() => 'none' as const);
  return state === 'denied' ? 'away' : 'yes';
}

function failureCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined;
}

/** Asks the agent for a drawing. Never rejects. */
export async function drawStickerWithAgent(request: StickerDrawRequest, sample: StickerSampler | null = sessionSampler()): Promise<StickerDrawOutcome> {
  if (sample === null) return { how: 'failed', why: 'away' };
  const { word, kind, change, signal } = request;
  const prompt = change?.made.prompt ?? stickerPrompt(word, kind);
  const input = change !== undefined ? stickerChangeTurns(prompt, change.made.reply, change.note) : prompt;
  const call = new AbortController();
  const stop = (): void => call.abort();
  signal.addEventListener('abort', stop, { once: true });
  let text = '';
  let shown = '';
  const onText = ({ text: soFar }: { text: string }): void => {
    text = soFar;
    const sketch = sketchFromReply(word, soFar, kind);
    const key = JSON.stringify(sketch ?? null);
    if (key !== shown) {
      shown = key;
      request.onSketch(sketch);
    }
    if (soFar.length > STICKER_REPLY_CHAR_LIMIT) call.abort();
  };
  try {
    const fresh = request.again || change !== undefined || askedAfresh.has(prompt);
    const result = await sample(input, { onText, signal: call.signal, effort: 'low', ...(fresh ? { cache: false } : {}) }).catch((error: unknown) => {
      // Stopped for answering too long: what came so far counts.
      if (call.signal.aborted && !signal.aborted) return { text, truncated: true };
      throw error;
    });
    if (signal.aborted) return { how: 'stopped' };
    const complete = result.truncated !== true;
    const drawing = drawingFromReply(word, result.text, kind, complete);
    const garbled = drawing === undefined && !replySaysNone(result.text, complete) && (!complete || replyLooksLikeDrawing(result.text, kind));
    if ((garbled || drawing !== undefined) && change === undefined) askedAfresh.add(prompt);
    if (drawing === undefined) return { how: 'failed', why: garbled ? 'garbled' : 'cannot' };
    return { how: 'drawn', made: { word, kind, drawing, prompt, reply: result.text } };
  } catch (error) {
    const why = signal.aborted ? 'stopped' : sampleFailureReason(failureCode(error));
    if (why === 'stopped') return { how: 'stopped' };
    if (why === 'away') away = true;
    return { how: 'failed', why };
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
