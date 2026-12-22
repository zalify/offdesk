/**
 * Tells a person of hides that may have stopped holding since the film changed: the record's hides for the stretch
 * read that find nothing, or whose thing the film's own style now shows anyway. A hide is told once in this page, and
 * once per film in this browser where the browser can keep a list; a hide whose thing another hide hides all the same
 * is not told. Pure but for {@link tellLapsedHides}, which reads and writes that list.
 */

import { INVISIBLE_RUN_PATTERN, type RetouchLayer, type RetouchProperty } from '@openartifactsai/motion-core';
import type { LayerLook, LayerRow, LayersReport } from '@openartifactsai/motion-stage/protocol';
import { appearanceChangesLapsed, changeLapsed, hiddenMayShow, textChangesLapsed } from './words.ts';

/** The told list keeps this many hides at most, the newest. */
export const TOLD_HIDDEN_MOST = 200;
/** The report's lists are read this far at most. */
const MOST_LISTED = 64;

/** A hide as the told list names it: the entry, and the value it sets. */
export const hideKey = (entry: RetouchLayer): string => `${entry.id} hidden ${entry.hidden?.v ?? ''}`;

export interface HidesToTell {
  /** Hides to tell of now. */
  now: number;
  /** Hides first met in a stretch this page had not read: told only if the list can be kept, so never twice. */
  ifKept: number;
  /** The told list to keep; null: the browser keeps none. */
  told: string[] | null;
}

function byEntry(rows: readonly LayerRow[] | null): Map<string, LayerRow> {
  const found = new Map<string, LayerRow>();
  const walk = (row: LayerRow): void => {
    if (row.look?.entry != null && !found.has(row.look.entry)) found.set(row.look.entry, row);
    row.kids.forEach(walk);
    if (row.sole !== null) walk(row.sole);
  };
  rows?.forEach(walk);
  return found;
}

/**
 * Which hides of the record to tell of after a reading. `said`: the hides this page told of, which it adds to.
 * `firstRead`: the page had not read this stretch before, so what lapsed may have lapsed before it opened.
 */
export function hidesToTell(
  layers: readonly RetouchLayer[],
  report: Pick<LayersReport, 'rows' | 'lost' | 'underHide'>,
  scene: string,
  firstRead: boolean,
  said: Set<string>,
  told: readonly string[] | null,
): HidesToTell {
  const inScene = (id: string): boolean => id.startsWith(scene + ':');
  const lost = new Set(report.lost.filter(inScene).slice(0, MOST_LISTED));
  const underHide = new Set(report.underHide.filter(inScene).slice(0, MOST_LISTED));
  const rows = byEntry(report.rows);
  const keep = told === null ? null : new Set(told.slice(-TOLD_HIDDEN_MOST));
  let now = 0;
  let ifKept = 0;
  for (const entry of layers) {
    if (entry.hidden === undefined) continue;
    const key = hideKey(entry);
    const look = rows.get(entry.id)?.look ?? null;
    const isLost = lost.has(entry.id);
    const lapsed = isLost || (look !== null && look.hidden === 0 && look.home && look.lapsed.includes('hidden'));
    if (!lapsed) {
      // It holds again here: should it lapse later, it is told again.
      if (!isLost && look !== null && look.home && !look.lapsed.includes('hidden')) keep?.delete(key);
      continue;
    }
    if (said.has(key) || keep?.has(key) || underHide.has(entry.id)) continue;
    said.add(key);
    if (firstRead && keep === null) continue;
    keep?.add(key);
    if (firstRead) ifKept += 1;
    else now += 1;
  }
  const hides = new Set(layers.filter((entry) => entry.hidden !== undefined).map(hideKey));
  return { now, ifKept, told: keep === null ? null : [...keep].filter((key) => hides.has(key)).slice(-TOLD_HIDDEN_MOST) };
}

const storageKey = (): string => `video-told-hidden:${typeof location === 'undefined' ? '/' : location.pathname}`;

function readTold(): string[] | null {
  let text: string | null;
  try {
    text = localStorage.getItem(storageKey());
  } catch {
    return null;
  }
  try {
    const list: unknown = JSON.parse(text ?? '[]');
    return Array.isArray(list) ? list.filter((each): each is string => typeof each === 'string').slice(-TOLD_HIDDEN_MOST) : [];
  } catch {
    return [];
  }
}

function writeTold(list: readonly string[]): boolean {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(list.slice(-TOLD_HIDDEN_MOST)));
    return true;
  } catch {
    return false;
  }
}

const said = new Set<string>();
const readStretches = new Set<string>();

/** What the Appearance controls set by hand, besides a hide. */
export const APPEARANCE_CHANGE_KEYS = ['fill', 'ink', 'size', 'move', 'turn', 'tall', 'radius', 'svgfill', 'svgstroke', 'points'] as const satisfies readonly RetouchProperty[];
type AppearanceKey = (typeof APPEARANCE_CHANGE_KEYS)[number];

/** A change by hand that may no longer show; `on`: the thing it is on, null when it is not found or more than one is told. */
export interface LapsedChange {
  key: AppearanceKey;
  on: LayerRow | null;
  /** The entry changes how the thing looks, not only the colour of its words. */
  layer: boolean;
}

const COUNTED_KEYS: ReadonlySet<AppearanceKey> = new Set(['move', 'turn', 'tall', 'points']);
const PAINTS: ReadonlySet<AppearanceKey> = new Set(['svgfill', 'svgstroke']);
const LABEL_MOST = 60;

/** Changes told as one: a drawing's paint changed the same way on several things, or one property of one thing. */
const tellGroup = (id: string, key: AppearanceKey, pair: { was?: unknown; v: unknown }): string =>
  PAINTS.has(key) ? `paint ${String(pair.was).slice(0, 7)} ${String(pair.v).slice(0, 7)}` : `${id} ${key}`;

/**
 * The changes of the record, besides hides, that a reading shows no longer hold: the thing is not found, or the
 * film's own style now says otherwise. Each is told once in this page (`said`), and none on a stretch's first reading.
 */
export function changesToTell(layers: readonly RetouchLayer[], report: Pick<LayersReport, 'rows' | 'lost'>, scene: string, firstRead: boolean, said: Set<string>): LapsedChange[] {
  const inScene = (id: string): boolean => id.startsWith(scene + ':');
  const lost = new Set(report.lost.filter(inScene).slice(0, MOST_LISTED));
  const rows = byEntry(report.rows);
  const told: LapsedChange[] = [];
  const alike = new Map<string, LapsedChange>();
  for (const entry of layers) {
    const row = rows.get(entry.id) ?? null;
    const isLost = lost.has(entry.id);
    for (const key of APPEARANCE_CHANGE_KEYS) {
      const pair = entry[key];
      if (pair === undefined) continue;
      const look = row?.look ?? null;
      if (!isLost && !(look !== null && look.home && look.lapsed.includes(key) && lookValue(look, key) !== pair.v)) continue;
      const sayKey = `${entry.id} ${key} ${String(pair.v)}`;
      if (said.has(sayKey)) continue;
      said.add(sayKey);
      if (firstRead) continue;
      const group = tellGroup(entry.id, key, pair);
      const earlier = alike.get(group);
      if (earlier !== undefined) {
        earlier.on = null;
        continue;
      }
      const looks = entry.copy !== undefined || APPEARANCE_CHANGE_KEYS.some((each) => each !== 'ink' && entry[each] !== undefined);
      const change: LapsedChange = { key, on: isLost ? null : row, layer: looks };
      alike.set(group, change);
      told.push(change);
    }
  }
  return told;
}

const lookValue = (look: LayerLook, key: AppearanceKey): unknown => look[key];

/** What a toast says of the changes {@link changesToTell} found; null: nothing to tell. */
export function lapsedChangesWords(changes: readonly LapsedChange[]): string | null {
  const [first] = changes;
  if (first === undefined) return null;
  const layer = changes.some((change) => change.layer);
  if (!layer && (changes.length > 1 || first.on === null)) return textChangesLapsed(changes.length);
  if (layer && (changes.length > 1 || first.on === null || COUNTED_KEYS.has(first.key))) return appearanceChangesLapsed(changes.length);
  if (first.on === null) return null;
  const stroke = layer && first.key === 'svgstroke' && first.on.look?.filled !== true ? 'ink' : first.key;
  const name = Array.from((first.on.name || first.on.texts[0]) ?? '')
    .join('')
    .replace(INVISIBLE_RUN_PATTERN, ' ')
    .trim();
  return changeLapsed(stroke, Array.from(name).slice(0, LABEL_MOST).join('').trim(), layer);
}

/** After a reading of `stretchKey`: tells of the hides and other changes of the record that may no longer show, by `show`. */
export function tellLapsedHides(layers: readonly RetouchLayer[], report: LayersReport, scene: string, stretchKey: string, show: (words: string) => void): void {
  const firstRead = !readStretches.has(stretchKey);
  readStretches.add(stretchKey);
  const told = readTold();
  const tell = hidesToTell(layers, report, scene, firstRead, said, told);
  let count = tell.now;
  if (tell.told !== null && told !== null && (tell.told.join('\n') === told.join('\n') || writeTold(tell.told))) count += tell.ifKept;
  if (count > 0) show(hiddenMayShow(count));
  const words = lapsedChangesWords(changesToTell(layers, report, scene, firstRead, said));
  if (words !== null) show(words);
}
