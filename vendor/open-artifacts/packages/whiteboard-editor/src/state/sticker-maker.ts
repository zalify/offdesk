/**
 * Stickers the agent drew on this page: the last one, kept until it is used
 * (closing and opening the picker shows it again), and the drawn stickers
 * picked here, newest first, which the picker offers again.
 */

import { create } from 'zustand';
import { stickerDrawingKey, type StickerDrawing } from '@openartifactsai/whiteboard-core';
import type { StickerDrawKind } from '../lib/sticker-asks.ts';

/** A drawing the agent made, with what it was asked and what it answered (a change goes on from them). */
export interface MadeSticker {
  word: string;
  kind: StickerDrawKind;
  drawing: StickerDrawing;
  prompt: string;
  reply: string;
}

interface StickerMakerState {
  made: MadeSticker | undefined;
  picked: readonly StickerDrawing[];
}

/** Drawn stickers picked here that the picker keeps offering. */
const PICKED_LIMIT = 24;

export const useStickerMaker = create<StickerMakerState>()(() => ({ made: undefined, picked: [] }));

/** Keeps the last drawing (or forgets it). */
export function setMadeSticker(made: MadeSticker | undefined): void {
  useStickerMaker.setState({ made });
}

/** A drawn sticker was picked: it moves to the front of the ones offered again. */
export function rememberPickedDrawing(drawing: StickerDrawing): void {
  const key = stickerDrawingKey(drawing);
  const picked = [drawing, ...useStickerMaker.getState().picked.filter((item) => stickerDrawingKey(item) !== key)].slice(0, PICKED_LIMIT);
  useStickerMaker.setState({ picked });
}
