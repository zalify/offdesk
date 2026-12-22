/**
 * Writing `hand-titles.json`: adding, changing and deleting titles, each a step to undo. A change made by dragging,
 * scrubbing or typing shows on the stage at once and is written after a pause (or when it ends), as one step.
 */

import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import {
  HAND_TITLES_MODULE,
  MAX_HAND_TITLES,
  changedTitle,
  defaultTitleInk,
  filmInks,
  filmSources,
  freshTitleId,
  liveHandTitles,
  newHandTitle,
  parseHandTitles,
  sameTitle,
  serializeHandTitles,
  type HandTitle,
  type TitleChange,
  type TitleInk,
} from '@openartifactsai/motion-core';
import { filmEngine } from '../engine/engine-context.ts';
import { pushUndo, type UndoDeclined } from '../engine/undo.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { roomForRecord } from '../style/record-io.ts';
import { CANNOT_REDO, CANNOT_SAVE, CANNOT_UNDO } from '../style/words.ts';
import { recordText, writeRecord } from '../tweaks/record-documents.ts';
import { titleSceneAt, titlesOffered, useTitles } from './store.ts';
import * as words from './words.ts';

/** How long a change on its way waits for the next one before it is written. */
export const TITLE_SETTLE_MS = 600;

const readText = (): string | null => recordText(HAND_TITLES_MODULE);
const readTitles = (): HandTitle[] => parseHandTitles(readText());

/** Shows `text` on the stage (the frame on show, and any that comes up later). */
const showOnStage = (text: string | null): void => filmEngine()?.stage.titles(text);

/** The inks the film offers now, with the page's color changes. */
export function currentInks(): TitleInk[] {
  const { film, records } = useFilm.getState();
  return film === null ? filmInks([], []) : filmInks(filmSources(film), records.recolored?.colors ?? []);
}

/** The titles on scenes the film still has. */
function stillShown(titles: readonly HandTitle[]): HandTitle[] {
  const { scenes, meta } = useFilm.getState();
  return liveHandTitles(
    titles,
    scenes?.scenes.map((scene) => scene.id) ?? [],
    meta === null ? null : meta.parts,
  );
}

/**
 * Puts `next` where the record has `was` for title `id` (`undefined` for none: added at `at`, or deleted); only while
 * the record still holds `was`. Says `refused` when it cannot.
 */
function changeTitles(id: string, was: HandTitle | undefined, next: HandTitle | undefined, at: number, refused?: string): boolean {
  const text = readText();
  let titles = parseHandTitles(text);
  const fail = (said?: string): false => {
    if (said !== undefined) toast.add({ title: said });
    return false;
  };
  if (!titlesOffered(text) || !sameTitle(titles.find((title) => title.id === id), was)) return fail(refused);
  if (was === undefined) {
    if (next === undefined) return false;
    // Titles whose scene is gone make room for a new one.
    if (titles.length >= MAX_HAND_TITLES) titles = stillShown(titles);
    if (titles.length >= MAX_HAND_TITLES) return fail(words.NO_ROOM_FOR_TITLE);
    if (text === null && !roomForRecord(HAND_TITLES_MODULE)) return false;
    titles = [...titles.slice(0, at), next, ...titles.slice(at)];
  } else titles = titles.flatMap((title) => (title.id !== id ? [title] : next === undefined ? [] : [next]));
  const written = serializeHandTitles(titles);
  if (!writeRecord(HAND_TITLES_MODULE, written)) return false;
  showOnStage(written);
  return true;
}

const changeSaid = (was: HandTitle | undefined, next: HandTitle | undefined): string =>
  was === undefined ? words.TITLE_ADDED : next === undefined ? words.TITLE_DELETED : words.TITLE_CHANGED;

/** The step that takes title `id` from `was` to `next` and back. */
function pushTitleStep(id: string, was: HandTitle | undefined, next: HandTitle | undefined, at: number): void {
  const step = (from: HandTitle | undefined, to: HandTitle | undefined, refused: string) => (): UndoDeclined | undefined => {
    if (!changeTitles(id, from, to, at)) return { said: refused, keep: false };
    announce(changeSaid(from, to));
    return undefined;
  };
  pushUndo({ label: words.TITLE_UNDO, undo: step(next, was, CANNOT_UNDO), redo: step(was, next, CANNOT_REDO) });
}

// ---- a change on its way ------------------------------------------------------------------------------------------

interface Pending {
  id: string;
  from: HandTitle;
  to: HandTitle;
  /** What to say once it is written. */
  news: string | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
}

let pending: Pending | null = null;

/** Shows the record as written again, with nothing on its way. */
function dropLive(): void {
  useTitles.setState({ live: null });
  showOnStage(readText());
}

/** Shows title `id` as `title` on the stage, unwritten. */
function showLive(id: string, title: HandTitle): void {
  useTitles.setState({ live: { id, title } });
  showOnStage(serializeHandTitles(readTitles().map((each) => (each.id === id ? title : each))));
}

/** Writes the change on its way now, if there is one. */
export function settleTitle(): void {
  const change = pending;
  if (change === null) return;
  clearTimeout(change.timer);
  pending = null;
  const index = readTitles().findIndex((title) => title.id === change.id);
  if (!sameTitle(change.from, change.to) && changeTitles(change.id, change.from, change.to, 0, CANNOT_SAVE)) {
    useTitles.setState({ live: null });
    pushTitleStep(change.id, change.from, change.to, Math.max(0, index));
    if (change.news !== undefined) announce(change.news);
  } else dropLive();
}

/**
 * Changes title `id`. With `soon`, the change shows at once and is written after a pause (more changes join it);
 * otherwise it is written now. `news` is said once it is written.
 */
export function setTitle(id: string, change: TitleChange, news?: string, soon = false): void {
  if (pending !== null && pending.id !== id) settleTitle();
  const from = pending?.from ?? readTitles().find((title) => title.id === id);
  if (!titlesOffered() || from === undefined) return dropLive();
  const to = changedTitle(pending?.to ?? from, change);
  if (pending === null && sameTitle(from, to)) {
    dropLive();
    if (news !== undefined) announce(news);
    return;
  }
  const next: Pending = pending ?? { id, from, to, news, timer: undefined };
  clearTimeout(next.timer);
  Object.assign(next, { to, news, timer: setTimeout(settleTitle, TITLE_SETTLE_MS) });
  pending = next;
  if (soon) showLive(id, to);
  else settleTitle();
}

/** Shows a change to title `id` while it is being made (a drag), unwritten; `null` takes it away. */
export function previewTitle(id: string, change: TitleChange | null): void {
  settleTitle();
  if (change === null) return dropLive();
  const title = readTitles().find((each) => each.id === id);
  if (title !== undefined) showLive(id, changedTitle(title, change));
}

/**
 * Shows several titles changed at once (a group being dragged), unwritten; with `copy` the changes show as copies and
 * the titles stay. `null` takes it away.
 */
export function previewTitles(changes: ReadonlyMap<string, TitleChange> | null, copy = false): void {
  settleTitle();
  if (changes === null) return dropLive();
  const titles = readTitles();
  const shown = titles.flatMap((title, index): HandTitle[] => {
    const change = changes.get(title.id);
    if (change === undefined) return [title];
    const moved = changedTitle(title, change);
    return copy ? [title, { ...moved, id: `${title.id.slice(0, 8)}c${index % 100}` }] : [moved];
  });
  useTitles.setState({ live: null });
  showOnStage(serializeHandTitles(shown));
}

// ---- adding, deleting, picking ------------------------------------------------------------------------------------

/** A title just added waits to be seen: when the stage says it is covered (a scene coming on), the playhead moves past. */
let coverPending = false;

export function takeCoverPending(): boolean {
  const was = coverPending;
  coverPending = false;
  return was;
}

/** Picks title `id` (`null`: none); `ask` puts the focus in its words. */
/** Each ask to put a title's words in focus, numbered: a number is never asked twice. */
let asks = 0;

export function pickTitle(id: string | null, ask = false): void {
  useTitles.setState((state) => (state.picked === id && !ask ? state : { picked: id, asked: ask ? ++asks : null }));
}

/**
 * Adds a title to the scene at the playhead, timed by `times` when given and saying `text` when given; it is picked,
 * its words in focus unless `typing` is false.
 */
export function addTitle(times?: { from: number; to: number }, text?: string, typing = true): boolean {
  settleTitle();
  const scene = titleSceneAt(usePlayback.getState().time);
  if (!titlesOffered() || scene === null) return false;
  const titles = readTitles();
  const id = freshTitleId(titles);
  const title = newHandTitle(id, scene, titles.filter((each) => each.scene === scene).length, defaultTitleInk(currentInks()), times);
  if (text !== undefined && text.trim() !== '') title.text = text;
  if (!changeTitles(id, undefined, title, titles.length)) return false;
  coverPending = true;
  pushTitleStep(id, undefined, title, titles.length);
  pickTitle(id, typing);
  return true;
}

/** A copy of title `id` a little down and to the right of it, picked; its id, or `null` when there is no room. */
export function copyTitle(id: string, nudge: { x: number; y: number }): string | null {
  settleTitle();
  const titles = readTitles();
  const index = titles.findIndex((title) => title.id === id);
  const title = titles[index];
  if (!titlesOffered() || title === undefined) return null;
  const copy: HandTitle = { ...title, id: freshTitleId(titles), x: Math.min(1, title.x + nudge.x), y: Math.min(1, title.y + nudge.y) };
  if (!changeTitles(copy.id, undefined, copy, index + 1)) return null;
  pushTitleStep(copy.id, undefined, copy, index + 1);
  pickTitle(copy.id);
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-title-handle="${copy.id}"]`)?.focus({ preventScroll: true }));
  return copy.id;
}

/** Copies of several titles, each changed by its `change`; the copies' ids, or null when one could not be made. */
export function copyTitles(list: readonly { id: string; change: TitleChange }[]): string[] | null {
  settleTitle();
  if (!titlesOffered()) return null;
  const ids: string[] = [];
  for (const { id, change } of list) {
    const titles = readTitles();
    const index = titles.findIndex((title) => title.id === id);
    const title = titles[index];
    if (title === undefined) return null;
    const copy: HandTitle = { ...changedTitle(title, change), id: freshTitleId(titles) };
    if (!changeTitles(copy.id, undefined, copy, index + 1)) return null;
    pushTitleStep(copy.id, undefined, copy, index + 1);
    ids.push(copy.id);
  }
  return ids;
}

export function removeTitle(id: string): void {
  settleTitle();
  const titles = readTitles();
  const index = titles.findIndex((title) => title.id === id);
  if (!titlesOffered() || index < 0 || !changeTitles(id, titles[index], undefined, index)) return;
  useTitles.setState({ live: null });
  pushTitleStep(id, titles[index], undefined, index);
  announce(words.TITLE_DELETED);
}

/** The ids of titles whose scene the film no longer has. */
export function goneTitleIds(): Set<string> {
  const titles = readTitles();
  if (titles.length === 0) return new Set();
  const shown = new Set(stillShown(titles).map((title) => title.id));
  return new Set(titles.filter((title) => !shown.has(title.id)).map((title) => title.id));
}

/** Forgets a change on its way without writing it (the page let go of the film). */
export function forgetTitleChange(): void {
  if (pending !== null) clearTimeout(pending.timer);
  pending = null;
}
