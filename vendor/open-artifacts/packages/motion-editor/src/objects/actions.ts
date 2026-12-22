/**
 * What the object menu and its keys do to a thing on the picture: a laid video, photo, shape or sound, or a title.
 */

import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { HAND_TITLES_MODULE, laidHasRoom, laidSpan, laidVideosLeftOut, newLaidId, parseHandTitles, removeLaidItem, withLaidCopy, type LaidBox, type LaidItem, type LaidRecord } from '@openartifactsai/motion-core';
import { useComments } from '../comments/comments.ts';
import { seekTo } from '../engine/actions.ts';
import { flushLaidKeys } from '../laid/LaidRows.tsx';
import { canRowMove, rowMoved, rowSaid, titleIdsNow } from '../laid/rows.ts';
import { changeItem, changeLaid, editInPanel, laidEndNow, laidItem, laidName, laidNow, laidParts, selectLaid, useLaidUi } from '../laid/state.ts';
import { usePlayback } from '../stores/playback.ts';
import * as laidWords from '../laid/words.ts';
import { useFilm } from '../stores/film.ts';
import { useUi } from '../stores/ui.ts';
import { useWorking } from '../stores/working.ts';
import { copyTitle, pickTitle, removeTitle, setTitle } from '../titles/actions.ts';
import { useTitles } from '../titles/store.ts';
import { recordText } from '../tweaks/record-documents.ts';
import { TWEAKS_PANEL } from '../tweaks/panel-id.ts';
import { arrangeEdge, arranged, stackKey, type ArrangeCommand, type RowMoves } from './arrange.ts';
import { refuseIfLocked } from './locked.ts';
import * as words from './words.ts';

export { holdLocked, nameWithStates, refuseIfLocked, showLockedToast } from './locked.ts';

export type ObjectKind = 'laid' | 'title';
export type ObjectState = 'hide' | 'lock' | 'mute';

export interface PictureObject {
  kind: ObjectKind;
  id: string;
}

/** How far a copy lands from what it copies: a share of the frame's shorter side, down and to the right. */
export const COPY_OFFSET = 0.03;

const OBJECT_MARKS: readonly [string, ObjectKind][] = [
  ['data-laid-box', 'laid'],
  ['data-laid-pick', 'laid'],
  ['data-laid-id', 'laid'],
  ['data-title-handle', 'title'],
  ['data-title-chip', 'title'],
];
export const OBJECT_SELECTOR = OBJECT_MARKS.map(([mark]) => `[${mark}]`).join(',');

/** The thing on the picture (or its row) an element belongs to. */
export function objectAt(target: EventTarget | null): (PictureObject & { element: HTMLElement }) | null {
  const element = target instanceof Element ? target.closest<HTMLElement>(OBJECT_SELECTOR) : null;
  if (element === null) return null;
  const mark = OBJECT_MARKS.find(([name]) => element.hasAttribute(name));
  const id = mark === undefined ? null : element.getAttribute(mark[0]);
  return mark === undefined || id === null || id === '' ? null : { kind: mark[1], id, element };
}

/** The thing picked now: the laid item selected, else the title picked. */
export function pickedObject(): PictureObject | null {
  const laid = useLaidUi.getState().selected;
  if (laid !== null) return { kind: 'laid', id: laid };
  const title = useTitles.getState().picked;
  return title === null ? null : { kind: 'title', id: title };
}

const titlesNow = () => parseHandTitles(recordText(HAND_TITLES_MODULE));

/** What the object is in the records now. */
export function objectEntry(object: PictureObject): LaidItem | ReturnType<typeof titlesNow>[number] | undefined {
  return object.kind === 'laid' ? laidItem(laidNow(), object.id) : titlesNow().find((title) => title.id === object.id);
}

/** Why nothing may change now: the agent working, or comment mode. */
export function waitReason(): string | null {
  return useWorking.getState().activity === 'working' || useComments.getState().on ? words.WAIT_FOR_AGENT : null;
}

/** The states the menu offers for a kind of thing (lock is a row of its own). */
export function statesOf(entry: object): ObjectState[] {
  const kind = 'kind' in entry && typeof entry.kind === 'string' ? entry.kind : 'title';
  return kind === 'sound' ? ['lock', 'mute'] : kind === 'video' ? ['hide', 'lock', 'mute'] : ['hide', 'lock'];
}

export function stateOn(entry: { hidden?: true; locked?: true; level?: number; kind?: string }, state: ObjectState): boolean {
  return state === 'hide' ? entry.hidden === true : state === 'lock' ? entry.locked === true : entry.level === 0;
}

export const stateLabel = (state: ObjectState, on: boolean): string =>
  state === 'hide' ? (on ? words.SHOW : words.HIDE) : state === 'lock' ? (on ? words.UNLOCK : words.LOCK) : on ? words.UNMUTE : words.MUTE;

const stateDone = (state: ObjectState, on: boolean): string =>
  state === 'hide' ? (on ? words.HIDDEN : words.SHOWN) : state === 'lock' ? (on ? words.LOCKED : words.UNLOCKED) : on ? words.MUTED : words.UNMUTED;

function tell(text: string): void {
  toast.add({ title: text });
}

/** Turns a state of the thing on or off. */
export function toggleState(object: PictureObject, state: ObjectState): void {
  const wait = waitReason();
  if (wait !== null) return tell(wait);
  const entry = objectEntry(object);
  if (entry === undefined) return;
  const on = !stateOn(entry, state);
  if (object.kind === 'title') {
    setTitle(object.id, state === 'hide' ? { hidden: on } : { locked: on }, stateDone(state, on));
    return;
  }
  changeItem(
    object.id,
    stateLabel(state, !on),
    (item) => {
      const next: LaidItem = { ...item };
      if (state === 'hide') on ? (next.hidden = true) : delete next.hidden;
      else if (state === 'lock') on ? (next.locked = true) : delete next.locked;
      else if (on) {
        next.loud = item.level ?? 1;
        next.level = 0;
      } else {
        next.level = item.loud ?? 1;
        delete next.loud;
      }
      return next;
    },
    stateDone(state, on),
  );
}

const rowMoves: RowMoves = { moved: rowMoved, canMove: canRowMove };

/** Where `command` would leave the thing already, said as why the menu row is off. */
export function edgeWhy(object: PictureObject, command: ArrangeCommand): string | null {
  const edge = arrangeEdge(laidNow(), object, command, rowMoves, titleIdsNow());
  return edge === null ? null : edge === 'front' ? words.AT_FRONT : words.AT_BACK;
}

/** Moves the thing in the stack (nothing happens where it is there already); says why when it cannot. */
export function arrangeObject(object: PictureObject, command: ArrangeCommand): void {
  const wait = waitReason();
  if (wait !== null) return tell(wait);
  const entry = objectEntry(object);
  if (entry === undefined || ('kind' in entry && entry.kind === 'sound') || refuseIfLocked(entry)) return;
  flushLaidKeys();
  const titleIds = titleIdsNow();
  const next = arranged(laidNow(), object, command, rowMoves, titleIds);
  if (next === laidNow()) return;
  const move = (record: LaidRecord): LaidRecord => arranged(record, object, command, rowMoves, titleIds);
  if (object.kind === 'laid' && (command === 'front' || command === 'back')) {
    changeLaid(command === 'front' ? laidWords.BRING_TO_FRONT : laidWords.SEND_TO_BACK, move, command === 'front' ? laidWords.IN_FRONT : laidWords.AT_THE_BACK);
    return;
  }
  changeLaid(laidWords.ORDER_LAID, move, rowSaid(next, stackKey(object)));
}

/** Focuses what `selector` finds once it shows, for up to two seconds, unless a pointer goes down first. */
function focusWhenShown(selector: string): void {
  const until = performance.now() + 2000;
  let pressed = false;
  const press = (): void => {
    pressed = true;
  };
  document.addEventListener('pointerdown', press, { capture: true, once: true });
  const look = (): void => {
    const found = pressed ? null : document.querySelector<HTMLElement>(selector);
    if (found !== null) found.focus({ preventScroll: true });
    if (found !== null || pressed || performance.now() > until) return document.removeEventListener('pointerdown', press, { capture: true });
    requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}

/** Moves the playhead into the item when it does not show there, and puts focus on its box on the picture. */
export function editOnPicture(id: string): void {
  const item = laidItem(laidNow(), id);
  if (item === undefined) return;
  const span = laidSpan(item, laidParts(), laidEndNow());
  const t = usePlayback.getState().time;
  if (span !== null && (t < span.start || t >= span.end)) seekTo(span.start + Math.min((span.end - span.start) / 2, 1 / 60));
  focusWhenShown(`[data-laid-box="${id}"][data-laid-move]`);
}

/** A copy of the thing nearby, picked; whether one was made. */
export function duplicateObject(object: PictureObject): boolean {
  const wait = waitReason();
  if (wait !== null) {
    tell(wait);
    return false;
  }
  const meta = useFilm.getState().meta;
  if (meta === null) return false;
  const nudge = COPY_OFFSET * Math.min(meta.width, meta.height);
  const shift = { x: nudge / meta.width, y: nudge / meta.height };
  if (object.kind === 'title') return copyTitle(object.id, shift) !== null;
  const item = laidItem(laidNow(), object.id);
  if (item === undefined || item.kind === 'sound') return false;
  return layCopy(item, item.box ? { ...item.box, x: item.box.x + shift.x, y: item.box.y + shift.y } : undefined);
}

/** A copy of a laid photo, video or shape where it was let go (dragged with Alt), picked; whether one was made. */
export function copyLaidTo(item: LaidItem, box: LaidBox): boolean {
  const wait = waitReason();
  if (wait !== null) {
    tell(wait);
    return false;
  }
  return layCopy(item, box);
}

/** Lays a copy of `item` just under it, at `box` when given; picked, and focused. */
function layCopy(item: LaidItem, box: LaidBox | undefined): boolean {
  const record = laidNow();
  if (!laidHasRoom(record)) {
    tell(laidWords.NO_ROOM);
    return false;
  }
  const id = newLaidId(record.items.map((each) => each.id));
  const copy: LaidItem = { ...item, id, ...(box !== undefined ? { box } : {}) };
  // A name like the editor's own ("Rectangle 1") is left off, so the copy is numbered as it shows; one a person gave stays.
  if (item.name !== undefined && copyBase(item.name) !== null) delete copy.name;
  // A copy that would leave a video out (too many in all, or at once) is not made.
  const parts = laidParts();
  if (laidVideosLeftOut(withLaidCopy(record, copy, item.id).items, parts).size > laidVideosLeftOut(record.items, parts).size) {
    tell(laidWords.NO_ROOM);
    return false;
  }
  const made = changeLaid(words.DUPLICATE, (now) => withLaidCopy(now, copy, item.id), laidWords.added(laidName(copy, withLaidCopy(record, copy, item.id))));
  if (made === null) return false;
  selectLaid(id);
  requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-laid-box="${id}"]`)?.focus({ preventScroll: true }));
  return true;
}

const AUTO_NAMES: ReadonlySet<string> = new Set([...Object.values(laidWords.SHAPE_NAMES), ...Object.values(laidWords.KIND_NAMES)]);

// The base of a name the editor gave ("Rectangle 3" → "Rectangle"), or null for one a person gave.
function copyBase(name: string): string | null {
  const match = /^(.+) \d+$/.exec(name);
  return match !== null && AUTO_NAMES.has(match[1]!) ? match[1]! : null;
}

/** Deletes the thing, unless it is locked. */
export function deleteObject(object: PictureObject): void {
  const wait = waitReason();
  if (wait !== null) return tell(wait);
  const entry = objectEntry(object);
  if (entry === undefined || refuseIfLocked(entry)) return;
  if (object.kind === 'title') return removeTitle(object.id);
  const item = entry as LaidItem;
  if (changeLaid(words.DELETE, (record) => removeLaidItem(record, object.id), laidWords.deleted(item), laidWords.restored(item)) !== null) selectLaid(null);
}

/** Shows the thing's fields in Properties. */
export function objectProperties(object: PictureObject): void {
  if (object.kind === 'laid') {
    selectLaid(object.id);
    editInPanel();
    return;
  }
  if (useUi.getState().panel !== TWEAKS_PANEL) useUi.getState().openPanel(TWEAKS_PANEL);
  pickTitle(object.id, true);
}

export const sayState = (text: string): void => announce(text);
