/**
 * The Theme tab over the artboards in reach: what they read as together, and
 * one change written to an artboard (a look picked, the original colors back,
 * one row of colors given another).
 */

import { boardSource } from './source.ts';
import { applyToBoard, readBoard, type Reading } from './board.ts';
import { ORIGINAL_LOOK, type Look } from './look.ts';
import { holdStatus, planChanges, planEditFor, planLookFor, planOriginalFor, readingThemeId, type Plan } from './plan.ts';
import { buildRows, listedColors, rowKey, type ColorRow } from './rows.ts';

export type ThemeChange =
  /** An installed system's look (`look` is its key) with one of its themes, or the one that fits; or {@link ORIGINAL_LOOK}. */
  | { kind: 'look'; look: string; theme?: string }
  /** Every use of one row's color (its key, `role value`) given another. */
  | { kind: 'color'; row: string; hex: string };

/** Artboards in reach read as different looks, or as different themes of one. */
export const MIXED = 'mixed';
/** Artboards that remember a look no installed system gives. */
export const UNHELD = 'unheld';

/**
 * An artboard as the Theme tab reads it: `'colors'` when it has too many
 * colors, `'large'` when its markup is too large to read, undefined when it
 * is not an artboard.
 */
export type ArtboardReading = Reading | 'colors' | 'large' | undefined;

export function readArtboard(source: string, looks: readonly Look[]): ArtboardReading {
  const board = boardSource(source);
  return board ? (readBoard(board, looks) ?? 'large') : undefined;
}

export const isRead = (reading: ArtboardReading): reading is Reading => typeof reading === 'object';

/** The plan for a change on one artboard, if the change can be made there at all. */
export function planFor(reading: Reading, change: ThemeChange, looks: readonly Look[]): Plan | undefined {
  if (change.kind === 'color') {
    const color = listedColors(reading.style.colors).find((each) => rowKey(each) === change.row);
    return color ? planEditFor(reading, color.id, change.hex) : undefined;
  }
  if (change.look === ORIGINAL_LOOK) return planOriginalFor(reading);
  const look = looks.find((each) => each.key === change.look);
  return look ? planLookFor(reading, look, change.theme) : undefined;
}

/** The plan for a change on one artboard; undefined when it changes nothing there. */
export function planChange(reading: Reading, change: ThemeChange, looks: readonly Look[]): Plan | undefined {
  const plan = planFor(reading, change, looks);
  return plan && planChanges(plan) ? plan : undefined;
}

export interface ChangeWritten {
  source: string;
  changed: boolean;
  /** Elements whose text, colored in Tweaks, would become hard to read. */
  unreadable: number;
}

/** A plan written to its artboard; `holdStatuses` keeps the status colors (another artboard's change keeps its own). */
export function writePlanned(reading: Reading, plan: Plan, looks: readonly Look[], holdStatuses: boolean): ChangeWritten {
  const { source, changed, unreadable } = applyToBoard(reading, holdStatuses ? holdStatus(plan) : plan, looks);
  return { source, changed, unreadable };
}

/** A change written to an artboard's source; null when it changes nothing there or would leave text hard to read. */
export function writeChange(source: string, change: ThemeChange, looks: readonly Look[], holdStatuses: boolean): string | null {
  const reading = readArtboard(source, looks);
  if (!isRead(reading)) return null;
  const plan = planChange(reading, change, looks);
  if (!plan) return null;
  const written = writePlanned(reading, plan, looks, holdStatuses);
  return written.changed && written.unreadable === 0 ? written.source : null;
}

/** What the artboards in reach read as together. */
export interface ThemeState {
  /** An installed look's key, {@link ORIGINAL_LOOK}, {@link UNHELD} or {@link MIXED}. */
  look: string;
  /** The theme of that look they read as; `''` for none; {@link MIXED}. */
  theme: string;
  /** Some artboard can go back to its original colors. */
  hasOriginal: boolean;
  /** Artboards read (the others aren't artboards, or aren't loaded). */
  boards: number;
  rows: ColorRow[];
  /** Colors with no row. */
  more: number;
  /** Artboards with too many colors to read. */
  colorful: number;
  /** Artboards too large to read. */
  unread: number;
}

const same = (values: readonly string[], none: string): string => (values.length === 0 ? none : values.every((value) => value === values[0]) ? values[0]! : MIXED);

/** The tab's state for these readings; `aliases` keeps a row's id after an edit changed its color. */
export function themeState(boards: readonly { file: string; reading: ArtboardReading }[], looks: readonly Look[], aliases?: ReadonlyMap<string, string>): ThemeState {
  const readings = boards.flatMap(({ file, reading }) => (isRead(reading) ? [{ file, reading }] : []));
  const shown = readings.filter(({ reading }) => reading.style.memory !== undefined || listedColors(reading.style.colors).length > 1);
  const lookOf = (reading: Reading): string => {
    if (reading.from) return reading.from.key;
    const remembered = reading.style.memory?.[0]?.look;
    return remembered !== undefined && remembered !== ORIGINAL_LOOK ? UNHELD : ORIGINAL_LOOK;
  };
  const look = same(
    shown.map(({ reading }) => lookOf(reading)),
    ORIGINAL_LOOK,
  );
  const installed = looks.some((each) => each.key === look);
  const theme = installed ? same(shown.map(({ reading }) => readingThemeId(reading) ?? ''), '') : '';
  const { rows, more } = buildRows(
    readings.map(({ file, reading }) => ({ file, style: reading.style })),
    aliases,
  );
  return {
    look,
    theme,
    hasOriginal: readings.some(({ reading }) => reading.style.memory?.[1]?.look === ORIGINAL_LOOK),
    boards: boards.filter(({ reading }) => reading !== undefined).length,
    rows,
    more,
    colorful: boards.filter(({ reading }) => reading === 'colors').length,
    unread: boards.filter(({ reading }) => reading === 'large').length,
  };
}
