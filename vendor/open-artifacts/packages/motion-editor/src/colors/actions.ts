/**
 * Changing one of the film's colors under Theme, Colors: dragging shows the color without writing it, a step of a
 * slider is written after a pause, and letting go writes it now. Each change is one step to undo, named after its row.
 * The change is kept in `recolored.json`, as a palette pick is.
 */

import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { MAX_MODULES, RECOLORED_MODULE, parseRecoloredRecord, recordVersion, serializeRecoloredRecord, withBaseColor, type RecoloredColor } from '@openartifactsai/motion-core';
import { create } from 'zustand';
import { useCameUp } from '../engine/came-up.ts';
import { pushUndo } from '../engine/undo.ts';
import { useFilm } from '../stores/film.ts';
import { agentName } from '../stores/working.ts';
import { awaitRecolor } from '../style/palette-actions.ts';
import { canWrite, recordText, writeRecord } from '../style/record-io.ts';
import { CANNOT_REDO, CANNOT_SAVE, CANNOT_UNDO, LATER_RECORD, TOO_MANY_FILES } from '../style/words.ts';
import { PROPERTIES } from '../tweaks/words.ts';
import * as words from './words.ts';

/** How long a slider's step waits for the next one before it is written. */
export const COLOR_SETTLE_MS = 400;
const HEX = /^#[0-9a-f]{6}$/;

/** The color on show while it is dragged, not yet written. */
export const useColorEdit = create<{ live: RecoloredColor | null }>()(() => ({ live: null }));

/** What the Colors section lists now: the colors the film writes, the rows' colors, and whether it is a rough cut. */
interface ColorContext {
  written: ReadonlySet<string>;
  rows: readonly string[];
  rough: boolean;
}

let context: ColorContext = { written: new Set(), rows: [], rough: true };

export function setColorContext(next: ColorContext): void {
  context = next;
}

const recoloredAs = (was: string): string | null => parseRecoloredRecord(recordText(RECOLORED_MODULE)).colors.find((pair) => pair.was === was)?.v ?? null;

/** The record's colors with `was` shown as `to` (`null`: as the film writes it), or why that cannot be written. */
function recoloredWith(was: string, to: string | null): RecoloredColor[] | string {
  const text = recordText(RECOLORED_MODULE);
  if (!canWrite()) return CANNOT_SAVE;
  if (recordVersion(text, 'colors') === 'later') return LATER_RECORD;
  if (text === null && to !== null && (useFilm.getState().film?.storedModules.length ?? 0) >= MAX_MODULES) return TOO_MANY_FILES(agentName());
  const { original, fell } = useCameUp.getState();
  if (to !== null && original) return words.changedWordsBlockColor(PROPERTIES);
  if (to !== null && fell) return words.CHANGED_COLORS_CANNOT_PLAY;
  return withBaseColor(parseRecoloredRecord(text).colors, was, to, context.written) ?? words.TOO_MANY_COLOR_CHANGES;
}

/** Writes one color change; why it could not (empty when that was said already), or `null`. */
function writeColor(was: string, to: string | null): string | null {
  const colors = recoloredWith(was, to);
  if (typeof colors === 'string') return colors;
  const from = recordText(RECOLORED_MODULE);
  const text = serializeRecoloredRecord({ colors });
  if (!writeRecord(RECOLORED_MODULE, text)) return '';
  awaitRecolor(from, text, words.COLOR_UNDONE);
  return null;
}

interface ColorEdit {
  was: string;
  to: string | null;
  label: string;
  timer: ReturnType<typeof setTimeout> | undefined;
}

let edit: ColorEdit | null = null;

/** Writes the color being changed now (after the pause, on release, or before anything else happens). */
export function settleColor(): void {
  const change = edit;
  edit = null;
  useColorEdit.setState({ live: null });
  if (change === null) return;
  clearTimeout(change.timer);
  const from = recoloredAs(change.was);
  if (change.to === from || context.rough || !context.rows.includes(change.was)) return;
  const refused = writeColor(change.was, change.to);
  if (refused !== null) {
    if (refused !== '') toast.add({ title: refused });
    return;
  }
  const { was, to, label } = change;
  const step = (back: boolean) => (): { said: string; keep: false } | undefined => {
    const [now, next] = back ? [to, from] : [from, to];
    if (recoloredAs(was) !== now || writeColor(was, next) !== null) return { said: back ? CANNOT_UNDO : CANNOT_REDO, keep: false };
    announce(back ? words.colorUndone(label) : words.colorRedone(label));
    return undefined;
  };
  pushUndo({ label, undo: step(true), redo: step(false) });
}

export type PaintWhen = 'live' | 'soon' | 'now';

/**
 * A color picked for the row of `was` (named `label`): `live` shows it, `soon` writes it after a pause, `now` writes it
 * at once. `null` takes the color back to the film's own.
 */
export function paintColor(was: string, picked: string | null, label: string, when: PaintWhen): void {
  const color = picked?.toLowerCase() ?? null;
  if (!canWrite() || (color !== null && !HEX.test(color))) return settleColor();
  if (edit !== null && edit.was !== was) settleColor();
  clearTimeout(edit?.timer);
  if (when === 'live') {
    useColorEdit.setState({ live: { was, v: color ?? was } });
    return;
  }
  const to = color === was ? null : color;
  if (edit === null) {
    const { fell, original } = useCameUp.getState();
    const from = recoloredAs(was);
    if ((color === was && (fell || original)) || to === from) {
      useColorEdit.setState({ live: null });
      return;
    }
    const refused = recoloredWith(was, to);
    if (typeof refused === 'string') {
      useColorEdit.setState({ live: null });
      toast.add({ title: refused });
      return;
    }
    edit = { was, to, label, timer: undefined };
  }
  const current = edit;
  current.to = to;
  if (when === 'now') {
    const from = recoloredAs(was);
    settleColor();
    if (to !== from && recoloredAs(was) === to) announce(to === null ? words.colorReset(label) : words.colorChanged(label));
    return;
  }
  useColorEdit.setState({ live: { was, v: to ?? was } });
  current.timer = setTimeout(settleColor, COLOR_SETTLE_MS);
}
