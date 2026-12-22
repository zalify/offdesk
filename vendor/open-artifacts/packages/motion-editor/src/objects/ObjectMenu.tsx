/**
 * The object menu of what is laid on the picture and of the titles (a right click, the context menu key, or Shift+F10
 * on one): Duplicate, Lock, Hide, Mute, Bring to front and Send to back (on the picture) or Move up and down a row (on
 * a timeline row), Properties, Edit on picture (on a laid item's row), Delete. Its keys work on the thing picked: ⌘D
 * duplicates, ⇧⌘L locks, ⌘] and ⌘[ step it a row forward and back, ⌥⌘] and ⌥⌘[ (Ctrl+Shift+] and [ elsewhere, or
 * ] and [ alone with single-key shortcuts on) take it to the front and back.
 */

import { useEffect, useRef, useState, type ReactElement } from 'react';
import { Menu, MenuItem, MenuSeparator, onApplePlatform, isComposingKey } from '@openartifactsai/ui';
import { useLetterKeys } from '../keyboard/letter-keys.ts';
import { laidNow, useLaidUi } from '../laid/state.ts';
import { isLaidTake, laidVoiceOn } from '@openartifactsai/motion-core';
import { takeCaptionsAction } from '../captions/TakeCaptions.tsx';
import { setVoiceOn } from '../recording/VoiceViews.tsx';
import { recordVoiceTake, voiceTakeOff, voiceTakesShown } from '../recording/voice-take.ts';
import * as voiceWords from '../recording/voice-words.ts';
import { useFilm } from '../stores/film.ts';
import { useWorking, editingShown } from '../stores/working.ts';
import { useTitles } from '../titles/store.ts';
import type { ArrangeCommand } from './arrange.ts';
import {
  arrangeObject,
  deleteObject,
  duplicateObject,
  edgeWhy,
  editOnPicture,
  objectAt,
  objectEntry,
  objectProperties,
  pickedObject,
  stateLabel,
  stateOn,
  statesOf,
  toggleState,
  waitReason,
  type PictureObject,
} from './actions.ts';
import * as words from './words.ts';

const inField = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && (target.isContentEditable || target.closest('input, textarea, select, [role="dialog"], [role="menu"]') !== null);

/**
 * The arrange key pressed, if any: ⌘] ⌘[ forward and back, ⌥⌘] ⌥⌘[ to the ends; elsewhere Ctrl+] Ctrl+[ and
 * Ctrl+Shift+] Ctrl+Shift+[. With single keys on, ] and [ alone go to the ends.
 */
export function arrangeKey(event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, apple: boolean, single: boolean): ArrangeCommand | null {
  const side = event.code === 'BracketRight' || event.key === ']' || event.key === '}' ? 'up' : event.code === 'BracketLeft' || event.key === '[' || event.key === '{' ? 'down' : null;
  if (side === null) return null;
  const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey && !event.altKey;
  if (mod) {
    const ends = apple ? event.altKey && !event.shiftKey : event.shiftKey;
    if (ends) return side === 'up' ? 'front' : 'back';
    if (event.altKey || event.shiftKey) return null;
    return side === 'up' ? 'forward' : 'backward';
  }
  if (single && !event.metaKey && !(event.ctrlKey && !event.altKey) && (event.key === ']' || event.key === '[')) return event.key === ']' ? 'front' : 'back';
  return null;
}

/** ⌘D (Ctrl+D elsewhere). */
export function isDuplicateKey(event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, apple: boolean): boolean {
  const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'd';
}

/** ⇧⌘L (Shift+Ctrl+L elsewhere). */
export function isLockKey(event: Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>, apple: boolean): boolean {
  const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return mod && event.shiftKey && !event.altKey && (event.code === 'KeyL' || event.key.toLowerCase() === 'l');
}

function useObjectKeys(): void {
  useEffect(() => {
    const apple = onApplePlatform();
    const onKey = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isComposingKey(event) || inField(event.target) || !editingShown(useWorking.getState())) return;
      const picked = pickedObject();
      if (picked === null) return;
      const command = arrangeKey(event, apple, useLetterKeys.getState().on);
      const duplicate = isDuplicateKey(event, apple);
      const lock = isLockKey(event, apple);
      if (command === null && !duplicate && !lock) return;
      event.preventDefault();
      if (event.repeat) return;
      if (command !== null) arrangeObject(picked, command);
      else if (duplicate) duplicateObject(picked);
      else toggleState(picked, 'lock');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

const ARRANGE_LABELS = { front: words.BRING_TO_FRONT, back: words.SEND_TO_BACK, up: words.MOVE_UP_ROW, down: words.MOVE_DOWN_ROW } as const;
const PICTURE_COMMANDS = ['front', 'back'] as const;
const ROW_COMMANDS = ['up', 'down'] as const;

interface Open {
  at: { x: number; y: number };
  on: PictureObject & { element: HTMLElement };
}

/** The menu, and the keys of the object picked. */
export function ObjectMenu(): ReactElement | null {
  const [open, setOpen] = useState<Open | null>(null);
  const shown = useWorking(editingShown);
  useFilm((s) => s.revision);
  useLaidUi((s) => s.draft);
  useTitles((s) => s.live);
  const busy = useWorking((s) => s.activity === 'working');
  const taken = useRef(false);
  useObjectKeys();

  useEffect(() => {
    const show = (on: PictureObject & { element: HTMLElement }, at: { x: number; y: number }): void => {
      taken.current = false;
      if (on.kind === 'laid') useLaidUi.setState({ selected: on.id });
      else useTitles.setState({ picked: on.id });
      setOpen({ on, at });
    };
    const onContext = (event: MouseEvent): void => {
      const on = editingShown(useWorking.getState()) ? objectAt(event.target) : null;
      if (on === null || (event as PointerEvent).pointerType === 'touch') return;
      event.preventDefault();
      show(on, { x: event.clientX, y: event.clientY });
    };
    const onKey = (event: KeyboardEvent): void => {
      const asks = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
      const on = asks && !event.metaKey && !event.ctrlKey && !event.altKey && !event.defaultPrevented ? objectAt(event.target) : null;
      if (on === null || !editingShown(useWorking.getState())) return;
      event.preventDefault();
      const box = on.element.getBoundingClientRect();
      show(on, { x: box.left + box.width / 2, y: box.bottom });
    };
    document.addEventListener('contextmenu', onContext);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('contextmenu', onContext);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  if (open === null || !shown) return null;
  const entry = objectEntry(open.on);
  if (entry === undefined) {
    queueMicrotask(() => setOpen(null));
    return null;
  }
  const object: PictureObject = { kind: open.on.kind, id: open.on.id };
  const wait = busy ? waitReason() ?? words.WAIT_FOR_AGENT : waitReason();
  const locked = entry.locked === true;
  const refused = wait ?? (locked ? words.LOCKED_WHY : null);
  const sound = 'kind' in entry && entry.kind === 'sound';
  const take = open.on.kind === 'laid' && 'kind' in entry && isLaidTake(entry) ? entry : null;
  const takeCaptions = take === null ? null : takeCaptionsAction(take);
  const states = statesOf(entry).filter((state) => state !== 'lock');
  const onRow = open.on.element.matches('[data-laid-id], [data-title-chip]');
  const run = (act: () => void, keepFocus = false): void => {
    taken.current = keepFocus;
    act();
  };
  const close = (): void => {
    const back = open.on.element;
    setOpen(null);
    if (!taken.current) requestAnimationFrame(() => (back.isConnected ? back.focus({ preventScroll: true }) : undefined));
  };
  return (
    <Menu
      open
      at={open.at}
      onOpenChange={(next) => (next ? undefined : close())}
      trigger={<span aria-hidden="true" data-object-menu-anchor="" className="pointer-events-none fixed size-0" style={{ left: open.at.x, top: open.at.y }} />}
    >
      <div role="none" aria-label={words.OBJECT_ACTIONS} data-object-menu={open.on.kind}>
        {sound ? null : (
          <MenuItem keys={{ mod: true, key: 'D' }} hintOnly disabled={wait !== null} title={wait ?? undefined} onSelect={() => run(() => void duplicateObject(object), true)}>
            {words.DUPLICATE}
          </MenuItem>
        )}
        <MenuItem keys={{ mod: true, shift: true, key: 'L' }} hintOnly disabled={wait !== null} title={wait ?? undefined} onSelect={() => run(() => toggleState(object, 'lock'))}>
          {locked ? words.UNLOCK : words.LOCK}
        </MenuItem>
        {states.length > 0 ? <MenuSeparator /> : null}
        {states.map((state) =>
          state === 'mute' && take !== null && !laidVoiceOn(laidNow(), 'own') ? (
            <MenuItem key={state} disabled={wait !== null} title={wait ?? undefined} onSelect={() => run(() => void setVoiceOn('own', true))}>
              {voiceWords.UNMUTE_RECORDED_VOICE}
            </MenuItem>
          ) : (
            <MenuItem key={state} disabled={wait !== null} title={wait ?? undefined} onSelect={() => run(() => toggleState(object, state))}>
              {stateLabel(state, stateOn(entry, state))}
            </MenuItem>
          ),
        )}
        <MenuSeparator />
        {sound
          ? null
          : (onRow ? ROW_COMMANDS : PICTURE_COMMANDS).map((command) => {
              const why = refused ?? edgeWhy(object, command);
              return (
                <MenuItem
                  key={command}
                  keys={onRow ? undefined : { key: command === 'front' ? ']' : '[' }}
                  hintOnly
                  disabled={why !== null}
                  title={why ?? undefined}
                  onSelect={() => run(() => arrangeObject(object, command), onRow)}
                >
                  {ARRANGE_LABELS[command]}
                </MenuItem>
              );
            })}
        <MenuItem onSelect={() => run(() => objectProperties(object), true)}>{words.PROPERTIES}</MenuItem>
        {take !== null && voiceTakesShown() ? (
          <MenuItem disabled={(refused ?? voiceTakeOff()) !== null} title={refused ?? voiceTakeOff() ?? undefined} onSelect={() => run(() => void recordVoiceTake({ item: take }), true)}>
            {voiceWords.RECORD_AGAIN}
          </MenuItem>
        ) : null}
        {takeCaptions !== null ? <MenuItem onSelect={() => run(takeCaptions.go, true)}>{takeCaptions.label}</MenuItem> : null}
        {onRow && open.on.kind === 'laid' && !sound ? <MenuItem onSelect={() => run(() => editOnPicture(object.id), true)}>{words.EDIT_ON_PICTURE}</MenuItem> : null}
        <MenuSeparator />
        <MenuItem keys={{ key: 'Backspace' }} hintOnly danger disabled={refused !== null} title={refused ?? undefined} onSelect={() => run(() => deleteObject(object), true)}>
          {words.DELETE}
        </MenuItem>
      </div>
    </Menu>
  );
}
