/**
 * Which timeline the page shows as the player gets shorter: the filmstrip, a low filmstrip with thin pictures, or the
 * plain timeline with the one bottom bar. The strip is kept only while the stage keeps at least half (55% to switch to
 * it) of the height the plain timeline would leave it, as measured once each has been on screen. Nothing switches
 * while the pointer is on the timeline (as when dragging the playhead), the timeline has keyboard focus, or a dialog or menu is open; the
 * page looks again every {@link FIT_SETTLE_MS}. In full screen the form stays as it is.
 */

import { videoFlags } from '../host/flags.ts';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { create } from 'zustand';
import { TIMELINE_SETTINGS, TOOLBAR_SETTINGS } from '@openartifactsai/motion-core';

export type StripForm = 'full' | 'low' | 'plain';

/** The space above the stage and the bars under it, in pixels, while a form was on screen. */
export interface FormRoom {
  top: number;
  bar: number;
}

export const FULL_STRIP_FROM_REM = 40;
export const LOW_STRIP_FROM_PX = 290;
export const LOW_STRIP_FROM_REM = 15.5;
/** The plain timeline's bars, before they have been measured. */
export const PLAIN_BAR_REM = 7;
export const KEEP_SHARE = 0.5;
export const SWITCH_SHARE = 0.55;
export const FIT_SETTLE_MS = 400;

/** The strip's form for a player `player` pixels tall (0: not measured yet). */
export function stripFormFor(player: number, rem: number): StripForm {
  if (player <= 0 || player >= FULL_STRIP_FROM_REM * rem) return 'full';
  if (player >= LOW_STRIP_FROM_PX + LOW_STRIP_FROM_REM * rem) return 'low';
  return 'plain';
}

/**
 * True when the strip, with the room it took when last shown, leaves the stage enough height next to what the plain
 * timeline would: half of it to stay, 55% to switch to the strip. An unmeasured strip is given the benefit.
 */
export function stripLeavesRoom({ player, strip, plain, rem, was }: { player: number; strip: FormRoom | undefined; plain: FormRoom | undefined; rem: number; was: boolean }): boolean {
  if (strip === undefined || player <= 0) return true;
  const withPlain = player - (plain?.top ?? strip.top) - (plain?.bar ?? PLAIN_BAR_REM * rem);
  const withStrip = player - strip.top - strip.bar;
  return withPlain <= 0 || withStrip >= (was ? KEEP_SHARE : SWITCH_SHARE) * withPlain;
}

/** The form wanted now: the player's height decides between the strips, and a strip that crowds the stage gives way. */
export function wantedForm(input: { player: number; rem: number; known: Partial<Record<StripForm, FormRoom>>; shown: StripForm }): StripForm {
  const form = stripFormFor(input.player, input.rem);
  if (form === 'plain') return form;
  const fits = stripLeavesRoom({ player: input.player, strip: input.known[form], plain: input.known.plain, rem: input.rem, was: input.shown !== 'plain' });
  return fits ? form : 'plain';
}

/**
 * How tall the laid rows may grow under the strip before they scroll: what the stage can give up while it keeps half the
 * height the plain timeline would leave it, less the sound rows under them. `null`: not known, so no limit.
 */
export function rowsRoom({ player, strip, plain, rem, sound }: { player: number; strip: FormRoom | undefined; plain: FormRoom | undefined; rem: number; sound: number }): number | null {
  if (strip === undefined || player <= 0) return null;
  const stage = player - strip.top - strip.bar;
  const plainStage = Math.max(0, player - (plain?.top ?? strip.top) - (plain?.bar ?? PLAIN_BAR_REM * rem));
  return Math.floor(stage - KEEP_SHARE * plainStage - sound);
}

/** The form shown, and the room the laid rows have under it (see {@link rowsRoom}). */
export const useStripForm = create<{ form: StripForm; rowsRoom: number | null }>()(() => ({ form: 'full', rowsRoom: null }));

/** Small cards need no extra space for a filmstrip, even in a short window. */
export function useFloatingTools(): boolean {
  const form = useStripForm((s) => s.form);
  return TOOLBAR_SETTINGS.floating && (TIMELINE_SETTINGS.cards === 'beside' || form !== 'plain');
}

/** The filmstrip is shown: tall pictures on the cards, the ruler and the height handle. */
export function useFilmStrip(): boolean {
  return useFloatingTools() && TIMELINE_SETTINGS.cards === 'thumbs' && videoFlags().timelineRows;
}

const rootFontPx = (): number => Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

const safeMatches = (element: Element | null, selector: string): boolean => {
  try {
    return element !== null && element.matches(selector);
  } catch {
    return false;
  }
};

const TIMELINE = '[data-video-timeline]';

/** The person is using the timeline, or something open sits over the page. */
export function timelineInUse(doc: Document = document): boolean {
  if (doc.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]') !== null) return true;
  const focused = doc.activeElement;
  return [...doc.querySelectorAll(TIMELINE)].some((part) => safeMatches(part, ':hover') || (focused !== null && part.contains(focused) && safeMatches(focused, ':focus-visible')));
}

/** Rows that come and go with what is in the film, left out of a strip's measured bar so they do not count against it. */
const ROWS_LEFT_OUT = '[data-timeline-lane^="laid-"], [data-timeline-lane="voiceover"]';
/** The rows under the laid rows, which keep their height when those are capped. */
const ROWS_UNDER = '[data-timeline-lane^="laid-"]:not([data-timeline-lane="laid-rows"]), [data-timeline-lane="voiceover"]';

/**
 * Keeps {@link useStripForm} up to date for the page `root` (the whole player column) with the stage area `stage` in
 * it. `on`: the strip is wanted at all. `grown`: how much the person made the strip taller than its default.
 */
export function useStripFit(root: RefObject<HTMLElement | null>, stage: RefObject<HTMLElement | null>, on: boolean, fullscreen: boolean, grown: number): void {
  const shown = useStripForm((s) => s.form);
  const [player, setPlayer] = useState(0);
  const [rem, setRem] = useState(16);
  const [, remeasured] = useState(0);
  const known = useRef<{ rem: number; rooms: Partial<Record<StripForm, FormRoom>>; under: number }>({ rem: 16, rooms: {}, under: 0 });
  useEffect(() => {
    const element = root.current;
    if (element === null) return;
    const measure = (): void => {
      setPlayer(element.clientHeight);
      setRem(rootFontPx());
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, [root]);
  if (known.current.rem !== rem) known.current = { rem, rooms: {}, under: 0 };
  const wanted = !on || fullscreen ? shown : wantedForm({ player, rem, known: known.current.rooms, shown });
  const room = on && !fullscreen && shown !== 'plain' ? rowsRoom({ player, strip: known.current.rooms[shown], plain: known.current.rooms.plain, rem, sound: known.current.under }) : null;
  useEffect(() => {
    if (useStripForm.getState().rowsRoom !== room) useStripForm.setState({ rowsRoom: room });
  }, [room]);
  useEffect(() => {
    if (!on || wanted === shown) return;
    if (!timelineInUse()) {
      useStripForm.setState({ form: wanted });
      return;
    }
    const timer = setInterval(() => {
      if (timelineInUse()) return;
      clearInterval(timer);
      useStripForm.setState({ form: wanted });
    }, FIT_SETTLE_MS);
    return () => clearInterval(timer);
  }, [on, wanted, shown]);
  useEffect(() => {
    if (!on || fullscreen) return;
    const timer = setTimeout(() => {
      const page = root.current;
      const area = stage.current;
      if (page === null || area === null || page.clientHeight <= 0) return;
      const top = area.offsetTop;
      const left = page.clientHeight - top - area.offsetHeight;
      const height = (selector: string): number => (shown === 'plain' ? 0 : [...page.querySelectorAll<HTMLElement>(selector)].reduce((sum, row) => sum + row.offsetHeight, 0));
      const bar = Math.max(0, left - height(ROWS_LEFT_OUT) - (shown === 'plain' ? 0 : grown));
      const under = height(ROWS_UNDER);
      const was = known.current.rooms[shown];
      if (was !== undefined && Math.abs(was.top - top) < 1 && Math.abs(was.bar - bar) < 1 && Math.abs(known.current.under - under) < 1) return;
      known.current.rooms[shown] = { top, bar };
      if (shown !== 'plain') known.current.under = under;
      remeasured((count) => count + 1);
    }, FIT_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [on, fullscreen, shown, player, rem, grown, root, stage]);
}
