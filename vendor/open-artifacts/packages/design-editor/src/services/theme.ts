/**
 * The Theme tab's look and colors: what the artboards in reach read as
 * (lib/theme/), and the changes the tab makes to them.
 *
 * In reach: the selected artboards (or those the selection is in), the one
 * shown on its own, or else every artboard on the page.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useMemo } from 'react';
import { toast } from '@openartifactsai/ui';
import { boardsOnPage } from '@openartifactsai/design-core';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { boardsReached } from '../lib/selection.ts';
import { MIXED, isRead, planFor, readArtboard, themeState, writePlanned, type ArtboardReading, type ThemeChange, type ThemeState } from '../lib/theme/apply.ts';
import { keepsStatus, planChanges, type Plan } from '../lib/theme/plan.ts';
import { isContrastRow, rowLabel, type ColorRow } from '../lib/theme/rows.ts';
import { ORIGINAL_LOOK, type Look } from '../lib/theme/look.ts';
import type { Reading } from '../lib/theme/board.ts';
import type { InstalledSystem } from '../lib/design-systems.ts';
import { useDesignSystems } from './design-systems.ts';
import { announce } from './announce.ts';

export { MIXED };

/** What the Theme tab shows. */
export interface ThemeTab extends ThemeState {
  /** The artboards in reach. */
  paths: string[];
  /** In reach because they are selected. */
  selected: boolean;
  /** One artboard shown on its own. */
  alone: boolean;
  /** The installed systems' looks. */
  looks: Look[];
}

const looksBySystems = new WeakMap<readonly InstalledSystem[], Look[]>();

/** The installed systems' looks (the same list for the same systems). */
export function installedLooks(systems: readonly InstalledSystem[]): Look[] {
  let looks = looksBySystems.get(systems);
  if (!looks) {
    looks = systems.flatMap((system) => (system.look ? [system.look] : []));
    looksBySystems.set(systems, looks);
  }
  return looks;
}

const readings = new Map<string, { source: string; looks: readonly Look[]; reading: ArtboardReading }>();

function readingOf(path: string, source: string, looks: readonly Look[]): ArtboardReading {
  const cached = readings.get(path);
  if (cached && cached.source === source && cached.looks === looks) return cached.reading;
  let reading: ArtboardReading;
  try {
    reading = readArtboard(source, looks);
  } catch {
    reading = undefined;
  }
  readings.set(path, { source, looks, reading });
  return reading;
}

/** A row keeps its id while its color is edited (a picker stays on its row). */
const aliases = new Map<string, string>();

/** The artboards the tab works on now. */
export function themePaths(): { paths: string[]; selected: boolean; alone: boolean } {
  const view = useView.getState();
  const canvas = useDocument.getState().canvas;
  if (view.mode === 'focused' && view.focused) return { paths: [view.focused], selected: false, alone: true };
  const selected = boardsReached(view.selection).filter((path) => canvas.boards[path]);
  if (selected.length) return { paths: selected, selected: true, alone: false };
  return { paths: boardsOnPage(canvas, view.page), selected: false, alone: false };
}

function tabOf(looks: Look[]): ThemeTab {
  const { paths, selected, alone } = themePaths();
  const boards = useDocument.getState().boards;
  const read = paths.flatMap((path) => {
    const source = boards[path]?.source;
    return source ? [{ file: path, reading: readingOf(path, source, looks) }] : [];
  });
  return { paths, selected, alone, looks, ...themeState(read, looks, aliases) };
}

/** The Theme tab, kept current with the artboards, the selection and the installed systems. */
export function useThemeTab(): ThemeTab {
  const systems = useDesignSystems((s) => s.systems);
  const boards = useDocument((s) => s.boards);
  const canvas = useDocument((s) => s.canvas);
  const selection = useView((s) => s.selection);
  const page = useView((s) => s.page);
  const mode = useView((s) => s.mode);
  const focused = useView((s) => s.focused);
  const looks = installedLooks(systems);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => tabOf(looks), [looks, boards, canvas, selection, page, mode, focused]);
}

const artboards = (count: number): string => (count === 1 ? uiText('one artboard') : uiFormat`${count} artboards`);

/** What a change was, for saying what it did. */
type Done = { kind: 'theme' } | { kind: 'color'; name: string; contrast: boolean };

function doneText(done: Done, count: number): string {
  if (done.kind === 'theme') return uiFormat`Theme changed on ${artboards(count)}.`;
  return done.contrast
    ? uiFormat`${done.name} in contrast areas changed on ${artboards(count)}.`
    : uiFormat`${done.name} changed on ${artboards(count)}.`;
}

/** Why some artboards in reach weren't changed. */
function leftText(notLoaded: number, refused: number, unreadable: number): string[] {
  const out: string[] = [];
  if (notLoaded === 1) out.push(uiText('One artboard couldn\u2019t be changed. Try again once it has finished loading or saving.'));
  else if (notLoaded > 1) out.push(uiFormat`${notLoaded} artboards couldn\u2019t be changed. Try again once they have finished loading or saving.`);
  if (refused === 1) out.push(uiText('One artboard couldn\u2019t be changed.'));
  else if (refused > 1) out.push(uiFormat`${refused} artboards couldn\u2019t be changed.`);
  if (unreadable === 1) out.push(uiText('One artboard was left as it is: text colors set in the Tweaks tab would be hard to read. Change those first.'));
  else if (unreadable > 1) out.push(uiFormat`${unreadable} artboards were left as they are: text colors set in the Tweaks tab would be hard to read. Change those first.`);
  return out;
}

/**
 * Makes a change on every artboard in reach that it changes, as one undo
 * step. An artboard where text colored in Tweaks would become hard to read
 * is left as it is. On a read-only canvas it does nothing and says nothing.
 */
function applyChange(change: ThemeChange, done: Done): number {
  const looks = installedLooks(useDesignSystems.getState().systems);
  const document = useDocument.getState();
  if (document.readOnly) return 0;
  const { paths } = themePaths();
  if (!paths.length) return 0;
  let applied = 0;
  let considered = 0;
  const problems: string[] = [];
  try {
    let notLoaded = 0;
    const planned: { path: string; reading: Reading; plan: Plan }[] = [];
    for (const path of paths) {
      const source = document.boards[path]?.source;
      if (!source) {
        notLoaded += 1;
        continue;
      }
      const reading = readingOf(path, source, looks);
      if (!isRead(reading)) continue;
      const plan = planFor(reading, change, looks);
      if (!plan) continue;
      considered += 1;
      if (planChanges(plan)) planned.push({ path, reading, plan });
    }
    const holdStatus = keepsStatus(planned.map((each) => each.plan));
    let unreadable = 0;
    const changing: string[] = [];
    for (const each of planned) {
      const written = writePlanned(each.reading, each.plan, looks, holdStatus);
      if (written.unreadable > 0) unreadable += 1;
      else if (written.changed) changing.push(each.path);
    }
    applied = changing.length ? document.editBoards(changing, { kind: 'theme', change, looks, holdStatus }) : 0;
    problems.push(...leftText(notLoaded, changing.length - applied, unreadable));
  } catch {
    problems.push(uiText('The change couldn\u2019t be made. Try again.'));
  }
  if (problems.length) toast.add({ title: problems.join(' ') });
  if (applied) announce(doneText(done, applied));
  else if (considered && !problems.length) toast.add({ title: paths.length === 1 ? uiText('Nothing to change on this artboard.') : uiText('Nothing to change on these artboards.') });
  return applied;
}

/** Gives the artboards in reach a look: a theme of an installed system (the one that fits when none is named), or their original colors. */
export function pickThemeLook(look: string, theme?: string): number {
  return applyChange(look === ORIGINAL_LOOK || theme === undefined ? { kind: 'look', look } : { kind: 'look', look, theme }, { kind: 'theme' });
}

/** Gives every use of a row's color, on the artboards in reach, another color; a drag on the picker is one undo step. */
export function changeThemeColor(row: ColorRow, to: string): void {
  const hex = to.toLowerCase();
  if (hex === row.value || useDocument.getState().readOnly) return;
  useDocument.getState().transact(
    () => {
      const key = `${row.role} ${hex}`;
      const tab = tabOf(installedLooks(useDesignSystems.getState().systems));
      if (!tab.rows.some((each) => each.key === key)) aliases.set(key, row.id);
      applyChange({ kind: 'color', row: row.key, hex }, { kind: 'color', name: rowLabel(row), contrast: isContrastRow(row) });
    },
    { key: `theme-color:${row.id}` },
  );
}
