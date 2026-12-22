/**
 * How tall the pictures on the scene cards are in film mode, set by dragging the timeline's top edge or with the keys on
 * it. Kept for the next visit in the browser's storage; nothing stored means the default.
 */

import { useEffect, useState } from 'react';
import { TIMELINE_SETTINGS } from '@openartifactsai/motion-core';
import { create } from 'zustand';
import { useStripForm } from './strip-fit.ts';

const STORAGE_KEY = 'open-artifacts.motion.strip-height';
/** The pictures' height when the person has not chosen one. */
export const STRIP_DEFAULT_PX = 44;
/** The default when there is little room: a thin band of pictures. */
export const STRIP_LOW_DEFAULT_PX = 20;
export const STRIP_MIN_PX = 20;
export const STRIP_MAX_PX = 240;
/** The pictures never take more than this share of the window. */
export const STRIP_MAX_SHARE = 0.3;
export const HEIGHT_STEP = 8;
export const HEIGHT_PAGE_STEP = 32;
/** How far the pointer moves before a press on the handle counts as a drag. */
export const DRAG_SLOP = 3;
/** A card's name line, under its pictures. */
export const CARD_NAME_PX = 20;

export const stripDefault = (low: boolean): number => (low ? STRIP_LOW_DEFAULT_PX : STRIP_DEFAULT_PX);

/** The tallest the pictures can be in a window `windowHeight` tall. */
export const stripMost = (windowHeight: number): number =>
  Math.max(STRIP_MIN_PX, Math.min(STRIP_MAX_PX, Math.round(windowHeight * STRIP_MAX_SHARE)));

export const clampStripHeight = (px: number, most: number): number => Math.round(Math.min(most, Math.max(STRIP_MIN_PX, px)));

/** What each key on the handle does: a step up or down, or one of the ends. */
const KEY_MOVES: Readonly<Record<string, number | 'least' | 'most' | 'default'>> = {
  ArrowUp: HEIGHT_STEP,
  ArrowDown: -HEIGHT_STEP,
  PageUp: HEIGHT_PAGE_STEP,
  PageDown: -HEIGHT_PAGE_STEP,
  Home: 'least',
  End: 'most',
  Enter: 'default',
};

/** The height after a key on the handle; `'default'` for Enter, `null` for a key it does not take. */
export function heightAfterKey(height: number, key: string, most: number): number | 'default' | null {
  const move = Object.hasOwn(KEY_MOVES, key) ? KEY_MOVES[key] : undefined;
  if (move === undefined) return null;
  if (move === 'default') return move;
  if (move === 'least') return STRIP_MIN_PX;
  if (move === 'most') return most;
  return clampStripHeight(height + move, most);
}

function stored(): number | null {
  try {
    const text = globalThis.localStorage?.getItem(STORAGE_KEY) ?? null;
    const px = text === null ? Number.NaN : Number(text);
    return Number.isFinite(px) ? Math.round(px) : null;
  } catch {
    return null;
  }
}

/** The height the person chose, or `null` for the default. */
export const useStripHeight = create<{ chosen: number | null }>()(() => ({ chosen: stored() }));

/** The pictures' height to draw: the chosen one (or the default), kept inside what the window allows. */
export const shownStripHeight = (chosen: number | null, low: boolean, windowHeight: number): number =>
  clampStripHeight(chosen ?? stripDefault(low), stripMost(windowHeight));

/** Sets the height; `null` goes back to the default and forgets the choice. */
export function setStripHeight(px: number | null): void {
  const chosen = px === null ? null : Math.round(Math.max(STRIP_MIN_PX, Math.min(STRIP_MAX_PX, px)));
  useStripHeight.setState({ chosen });
  try {
    if (chosen === null) globalThis.localStorage?.removeItem(STORAGE_KEY);
    else globalThis.localStorage?.setItem(STORAGE_KEY, String(chosen));
  } catch {
    // A browser that keeps nothing: the height lasts this visit.
  }
}

/** The window's height, kept current as it is resized. */
export function useWindowHeight(): number {
  const [height, setHeight] = useState(() => (typeof window === 'undefined' ? 900 : window.innerHeight));
  useEffect(() => {
    const resized = (): void => setHeight(window.innerHeight);
    window.addEventListener('resize', resized);
    return () => window.removeEventListener('resize', resized);
  }, []);
  return height;
}

/** The low strip: small cards, or a player too short for the full strip. */
export function useLowStrip(): boolean {
  const form = useStripForm((s) => s.form);
  return TIMELINE_SETTINGS.cards === 'beside' || form === 'low';
}

/** The pictures' height on the cards in film mode, as the handle sets it and the window allows. */
export function useShownStripHeight(): number {
  const chosen = useStripHeight((s) => s.chosen);
  return shownStripHeight(chosen, useLowStrip(), useWindowHeight());
}

/** How much taller than its default the person made the strip. */
export function useStripGrowth(): number {
  const growth = useShownStripHeight() - stripDefault(useLowStrip());
  return TIMELINE_SETTINGS.cards === 'beside' ? 0 : Math.max(0, growth);
}

/**
 * The height a click on the handle gives the strip, from `height` with `base` the default and `most` the tallest: at the
 * tallest it drops to the least; below the default it goes to the default; within two page steps above the default it
 * goes two page steps up; higher, to the tallest.
 */
export function heightAfterClick(height: number, base: number, most: number): number {
  if (height >= most) return STRIP_MIN_PX;
  if (height < base) return base;
  const raised = base + 2 * HEIGHT_PAGE_STEP;
  return height < raised ? Math.min(most, raised) : most;
}
