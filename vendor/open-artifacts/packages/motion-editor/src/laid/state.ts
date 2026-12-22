/**
 * What a person laid over the film (`modules/laid.json`): the record as the page holds it, the item picked, and the
 * changes, each one undo step. A change while it is being dragged is only shown (sent to the stage); letting go
 * writes it, which reloads the film with its sound.
 */

import { useMemo } from 'react';
import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import {
  owedTakeSpans,
  withOwed,
  withOwedSpans,
  EMPTY_LAID_RECORD,
  LAID_MODULE,
  filmInks,
  filmModule,
  filmSources,
  laidAssetKind,
  laidFilmEnd,
  laidItemsOffTimeline,
  laidPartsEnd,
  laidSaidLines,
  laidSceneKey,
  mergeLaid,
  parseLaidRecord,
  serializeLaidRecord,
  type ClockPart,
  type LaidItem,
  type LaidPart,
  type LaidRecord,
  type PlayedLaidLine,
  type TitleInk,
} from '@openartifactsai/motion-core';
import { useComments } from '../comments/comments.ts';
import { filmEngine } from '../engine/engine-context.ts';
import { pushUndo } from '../engine/undo.ts';
import { useFilm, type FilmState } from '../stores/film.ts';
import { useUi } from '../stores/ui.ts';
import { TWEAKS_PANEL } from '../tweaks/panel-id.ts';
import { agentName, useWorking } from '../stores/working.ts';
import { readRecord, refusesLaterRecord, writeRecord } from '../tweaks/record-documents.ts';
import { sayOnceShown } from './late-say.ts';
import { laidDisplayName, latestEachFrame } from './model.ts';
import { laidPanelRoomNow, useLaidPanelRoom } from './room.ts';
import * as words from './words.ts';
import { onlyStatesChanged, showLockedToast } from '../objects/locked.ts';

export interface LaidUi {
  /** The item picked on the picture, the timeline or the panel. */
  selected: string | null;
  /** A change on its way (a drag), shown on the stage and the rows until it is written or dropped. */
  draft: LaidRecord | null;
  /** The card over the picked item's timeline row is open. */
  card: boolean;
  /** Seconds of room a short thing keeps around it on its timeline row, at the timeline's zoom. */
  least: number;
}

export const useLaidUi = create<LaidUi>()(() => ({ selected: null, draft: null, card: false, least: 0 }));

/** The record the page holds now. */
export const laidNow = (): LaidRecord => readRecord(LAID_MODULE, parseLaidRecord);

/** The scenes as laid items see them, from the timeline's parts. */
export function laidPartsOf(parts: readonly ClockPart[]): LaidPart[] {
  return parts.map((part, index) => ({ key: laidSceneKey(part.key, index), start: part.playStart, dur: part.playDur, label: part.label }));
}

export const laidParts = (): LaidPart[] => laidPartsOf(useFilm.getState().clock?.parts ?? []);

/** Whether a file of the film is a video. */
export const isVideoAsset = (name: string): boolean => laidAssetKind(useFilm.getState().film?.assets.find((asset) => asset.name === name)?.mime) === 'video';

/** Where the film ends with the laid videos of `record` (the record on show by default). */
export const laidEndNow = (record: LaidRecord = shownLaid(), parts: readonly LaidPart[] = laidParts()): number => laidFilmEnd(parts, record.items, isVideoAsset);

/** Where the film ends with the laid videos on show, kept current. */
export function useLaidEnd(): number {
  const record = useLaidRecord();
  const parts = useLaidParts();
  const assets = useFilm((s) => s.film?.assets ?? null);
  return useMemo(() => laidEndNow(record, parts), [record, parts, assets]);
}

/** Keeps the film's played length running on to the end of a laid video past its scenes. */
export function watchLaidEnd(): () => void {
  const look = (): void => {
    const parts = laidParts();
    const end = parts.length === 0 ? 0 : laidEndNow(shownLaid(), parts);
    const laidEnd = end > laidPartsEnd(parts) + 1e-6 ? end : 0;
    if (useFilm.getState().laidEnd !== laidEnd) useFilm.setState({ laidEnd });
  };
  const stopFilm = useFilm.subscribe((state, before) => {
    if (state.film !== before.film || state.clock !== before.clock) look();
  });
  const stopDraft = useLaidUi.subscribe((state, before) => {
    if (state.draft !== before.draft) look();
  });
  look();
  return () => {
    stopFilm();
    stopDraft();
  };
}

/** Why the page may not change what is laid now, or `null`. */
export function laidBlock(): string | null {
  const working = useWorking.getState();
  if (working.readOnlyReason !== null) return working.readOnlyReason;
  if (working.activity === 'working') return words.whileWorking(working.name);
  if (useComments.getState().on) return words.WHILE_COMMENTING;
  return null;
}

/** Shows `record` on the stage without writing it; `null` takes the preview away. */
const sendLaid = latestEachFrame<LaidRecord | null>(
  (record) => filmEngine()?.stage.send({ type: 'laid', record }),
  (run) => (typeof requestAnimationFrame === 'undefined' ? run() : requestAnimationFrame(run)),
);

/** Tries `record` on the stage without writing it (`null`: back to what is written). The stage hears at most one a
 *  frame while a drag goes on; going back is said at once. */
export function previewLaid(record: LaidRecord | null): void {
  useLaidUi.setState({ draft: record });
  sendLaid(record, record === null);
}

export function selectLaid(id: string | null): void {
  if (useLaidUi.getState().selected !== id) useLaidUi.setState({ selected: id, card: false });
}

/** Opens (or closes) the card over the picked item's timeline row. */
export const showLaidCard = (on: boolean): void => useLaidUi.setState({ card: on });

/**
 * What pressing an item's timeline row does: picks it and opens the Properties panel (where there is room) and the card
 * over the row (a sound has none while the panel shows it). Pressing the row of the item already open lets it go.
 */
export function pressLaidRow(item: LaidItem, wasOpen: boolean): void {
  if (wasOpen) return selectLaid(null);
  selectLaid(item.id);
  const room = laidPanelRoomNow();
  if (room && useUi.getState().panel !== TWEAKS_PANEL) useUi.getState().openPanel(TWEAKS_PANEL);
  useLaidUi.setState({ card: item.kind !== 'sound' || !room });
}

/** Shows the picked item's fields in the Properties panel: opens it, closes the row's card, and puts focus on Timing. */
export function editInPanel(): void {
  useLaidUi.setState({ card: false });
  if (useUi.getState().panel !== TWEAKS_PANEL) useUi.getState().openPanel(TWEAKS_PANEL);
  focusWhenThere('[data-laid-panel] [data-laid-fields] input, [data-laid-panel] [data-laid-fields] button');
}

/** Puts focus on the first element matching `selector` once it is on the page (a few frames at most). */
function focusWhenThere(selector: string, tries = 20): void {
  const element = document.querySelector<HTMLElement>(selector);
  if (element !== null) return element.focus({ preventScroll: false });
  if (tries > 0) requestAnimationFrame(() => focusWhenThere(selector, tries - 1));
}

/**
 * Whether the picked item takes the Properties panel: whenever one is picked, the panel is open on Properties, and the
 * window has room for it.
 */
export function useLaidInPanel(): boolean {
  const picked = useLaidUi((s) => s.selected !== null);
  const open = useUi((s) => s.panel === TWEAKS_PANEL);
  const room = useLaidPanelRoom();
  return picked && open && room;
}

function write(record: LaidRecord): boolean {
  return writeRecord(LAID_MODULE, serializeLaidRecord(record));
}

/**
 * Writes `make(record)` as one undo step called `label`; `said` is announced once the picture shows it, `undone` once
 * an undo of it does. Refused, with a toast, while the agent works, in comment mode, or when a newer page wrote the
 * record. Returns the record written, or `null`.
 */
export function changeLaid(label: string, make: (record: LaidRecord) => LaidRecord, said?: string, undone?: string): LaidRecord | null {
  const block = laidBlock();
  if (block !== null) {
    toast.add({ title: block });
    previewLaid(null);
    return null;
  }
  if (refusesLaterRecord(LAID_MODULE, 'items')) {
    previewLaid(null);
    return null;
  }
  const before = laidNow();
  // Stretches of a take's file no longer heard are owed: they are made silent in the file once the change is in.
  const made = make(before);
  const after = withOwed(made, owedTakeSpans(withOwedSpans(new Map(), before), before, made));
  const same = serializeLaidRecord(after) === serializeLaidRecord(before);
  if (same || !write(after)) {
    previewLaid(null);
    return same ? after : null;
  }
  // The draft stays on show until the film is decoded again with it (see `watchLaidDraft`), so nothing jumps back.
  useLaidUi.setState({ draft: after });
  pushUndo({
    label,
    undo: () => {
      const declined = step(after, before, words.undoWhileWorking(agentName()));
      if (declined === undefined && undone !== undefined) sayOnceShown(undone);
      return declined;
    },
    redo: () => step(before, after, words.redoWhileWorking(agentName())),
  });
  if (said !== undefined) sayOnceShown(said);
  if (after.owed !== undefined) afterLaidChange?.();
  return after;
}

let afterLaidChange: (() => void) | null = null;

/** Says that a change written another way left stretches of a take owed. */
export const tellOwedTakes = (): void => afterLaidChange?.();

/** Runs `then` after each change that leaves stretches of a take owed; returns the way to stop. */
export function onOwedTakes(then: () => void): () => void {
  afterLaidChange = then;
  return () => {
    if (afterLaidChange === then) afterLaidChange = null;
  };
}

// Our change from `from` to `to`, made on the record as it is now: other changes made since stay.
function step(from: LaidRecord, to: LaidRecord, busy: string): unknown {
  if (useWorking.getState().activity === 'working') return { said: busy, keep: true };
  const merged = mergeLaid(from, to, laidNow());
  write(merged);
  const selected = useLaidUi.getState().selected;
  if (selected !== null && !merged.items.some((item) => item.id === selected)) selectLaid(null);
  return undefined;
}

/** The item with `id` in the record on show (the draft, else the page's). */
export function laidItem(record: LaidRecord, id: string | null): LaidItem | undefined {
  return id === null ? undefined : record.items.find((item) => item.id === id);
}

/** Changes one item as one step. */
export function changeItem(id: string, label: string, make: (item: LaidItem) => LaidItem, said?: string): LaidRecord | null {
  const item = laidItem(laidNow(), id);
  // A locked item keeps where it is and how it looks; only its states (hidden, locked, muted) change.
  if (item?.locked === true && !onlyStatesChanged(item, make(item))) {
    showLockedToast();
    previewLaid(null);
    return null;
  }
  return changeLaid(label, (record) => ({ ...record, items: record.items.map((item) => (item.id === id ? make(item) : item)) }), said);
}

/** Shows one item changed, without writing. */
export function previewItem(id: string, make: (item: LaidItem) => LaidItem): void {
  const base = laidNow();
  previewLaid({ ...base, items: base.items.map((item) => (item.id === id ? make(item) : item)) });
}

function parseText(text: string | null): LaidRecord {
  if (text === null) return EMPTY_LAID_RECORD;
  try {
    return parseLaidRecord(JSON.parse(text) as unknown);
  } catch {
    return EMPTY_LAID_RECORD;
  }
}

const filmText = (film: FilmState['film']): string | null => (film === null ? null : (filmModule(film, LAID_MODULE)?.text ?? null));

/** The record on show now, outside React: the draft, else the decoded film's. */
export const shownLaid = (): LaidRecord => useLaidUi.getState().draft ?? parseText(filmText(useFilm.getState().film));

/** The record on show: the draft while one is on its way, else the film's as decoded. */
export function useLaidRecord(): LaidRecord {
  const text = useFilm((s) => filmText(s.film));
  const draft = useLaidUi((s) => s.draft);
  const parsed = useMemo(() => parseText(text), [text]);
  return draft ?? parsed;
}

/** The timeline's scenes as laid items see them. */
export function useLaidParts(): LaidPart[] {
  const parts = useFilm((s) => s.clock?.parts ?? null);
  return useMemo(() => laidPartsOf(parts ?? []), [parts]);
}

/** What the laid videos that show and the heard takes say, on played time, kept current. */
export function useLaidSaid(): PlayedLaidLine[] {
  const record = useLaidRecord();
  const parts = useLaidParts();
  const assets = useFilm((s) => s.film?.assets ?? null);
  return useMemo(() => {
    const mimes = new Map((assets ?? []).map((asset) => [asset.name, asset.mime]));
    return laidSaidLines(record, parts, (name) => laidAssetKind(mimes.get(name)));
  }, [record, parts, assets]);
}

/** Drops the draft once the decoded film's record changes (it then holds what was written). */
export function watchLaidDraft(): () => void {
  let text: string | null = null;
  return useFilm.subscribe((state) => {
    const next = filmText(state.film);
    if (next === text) return;
    text = next;
    if (useLaidUi.getState().draft !== null) useLaidUi.setState({ draft: null });
  });
}

/** The film's palette colors, with the page's color changes, for drawing a shape's ink off the picture. */
export function useLaidInks(): TitleInk[] {
  const film = useFilm((s) => s.film);
  const recolored = useFilm((s) => s.records.recolored);
  return useMemo(() => (film === null ? [] : filmInks(filmSources(film), recolored?.colors ?? [])), [film, recolored]);
}

/**
 * Keeps the page in step with the timeline's scenes. Where an item plays is always worked out from its scene's key, so
 * a scene retimed, moved, cut, hidden or brought back takes what was laid on it along, and undoing the scene change
 * undoes that too; an item whose scene is gone waits in its own row. The card of a picked item that lost its scene
 * closes.
 */
export function watchLaidScenes(): () => void {
  let parts: readonly ClockPart[] | null = null;
  return useFilm.subscribe((state) => {
    const next = state.clock?.parts ?? null;
    if (next === parts) return;
    parts = next;
    const selected = useLaidUi.getState().selected;
    if (selected === null || next === null) return;
    if (laidItemsOffTimeline(shownLaid(), laidPartsOf(next)).some((item) => item.id === selected)) selectLaid(null);
  });
}

/** What the item is called now: its own name, else its kind and number among the items laid. */
export const laidName = (item: LaidItem, record: LaidRecord = laidNow()): string => laidDisplayName(record.items, item);
