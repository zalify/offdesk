/**
 * Which pages changed while the person looked at another one, for the dots
 * in the pages list. Pages are marked while the agent works (and a little
 * after), or at any time when no one else is on the board (so the change is
 * the agent's); never while an empty board is filled for the first time, and
 * never the open page.
 *
 * Pure: time and the agent's status come from a {@link ChangedPagesHost}.
 */

import { uiFormat } from '../i18n/locale.ts';
import type { PageId } from '@openartifactsai/whiteboard-core';

/** A first fill counts as one for as long as the agent keeps working if it started within this long, ms. */
export const FIRST_FILL_WORKING_MS = 10_000;
/** A first fill lasts at most this long, ms. */
export const FIRST_FILL_MAX_MS = 600_000;
/** A first fill ends once changes stop for this long, ms. */
export const FIRST_FILL_GAP_MS = 30_000;
/** A first fill ends this long after it was last seen going on, ms. */
export const FIRST_FILL_QUIET_MS = 2000;
/** Pages are still marked this long after the agent stops working, ms. */
export const AFTER_WORK_MS = 30_000;

export interface ChangedPagesHost {
  now(): number;
  /** The agent works (not waiting on the person). */
  working(): boolean;
  /** The page is hidden. */
  hidden(): boolean;
}

export interface ChangedPages {
  /** The agent's status or the page's visibility changed. */
  look(): void;
  /** True while a first fill goes on (`look` it every second meanwhile). */
  filling(): boolean;
  /** Keeps a first fill's clock: call every second while {@link filling}. */
  tick(): void;
  /**
   * Someone else changed `pages`; `wasEmpty`: the board had no items before;
   * `alone`: no other person is on the board. Returns the pages to mark.
   */
  changed(pages: readonly PageId[], wasEmpty: boolean, open: PageId, alone: boolean): PageId[];
}

/** An empty board being filled: no page is marked until it is over. */
interface FirstFill {
  start: number;
  lastChange: number;
  /** When it was last seen going on. */
  goingAt: number;
  /** The agent worked early on: the fill lasts as long as its work. */
  byWork: boolean;
}

export function createChangedPages(host: ChangedPagesHost): ChangedPages {
  // While the agent works, and a while after (counted from when a hidden page shows again).
  let wasWorking = host.working();
  let until = -Infinity;
  let hiddenAtEnd = false;
  const agentWindow = (): boolean => host.working() || host.now() < until;

  let firstFill: FirstFill | undefined;
  const goesOn = (fill: FirstFill, now: number): boolean => {
    if (!fill.byWork && host.working() && now - fill.start < FIRST_FILL_WORKING_MS) fill.byWork = true;
    if (fill.byWork) return host.working();
    return now - fill.start < FIRST_FILL_MAX_MS && now - fill.lastChange < FIRST_FILL_GAP_MS;
  };
  const checkFill = (): void => {
    if (firstFill === undefined) return;
    const now = host.now();
    if (goesOn(firstFill, now)) firstFill.goingAt = now;
    else if (now - firstFill.goingAt >= FIRST_FILL_QUIET_MS) firstFill = undefined;
  };

  return {
    look() {
      const ended = wasWorking && !host.working();
      wasWorking = host.working();
      if (ended || (hiddenAtEnd && !host.hidden())) {
        until = host.now() + AFTER_WORK_MS;
        hiddenAtEnd = host.hidden();
      } else hiddenAtEnd ||= host.hidden() && host.now() < until;
    },
    filling: () => firstFill !== undefined,
    tick: checkFill,
    changed(pages, wasEmpty, open, alone) {
      checkFill();
      const now = host.now();
      if (firstFill !== undefined) firstFill.lastChange = now;
      else if (wasEmpty) firstFill = { start: now, lastChange: now, goingAt: now, byWork: false };
      if (firstFill !== undefined || !(agentWindow() || alone)) return [];
      return pages.filter((page) => page !== open);
    },
  };
}

/** The accessible name of a page that changed. */
export function changedName(name: string): string {
  return uiFormat`${name}, changed`;
}

/** The pages button's name while another page than the one shown has changed. */
export function changedElsewhereName(name: string): string {
  return uiFormat`${name}, changes elsewhere`;
}
