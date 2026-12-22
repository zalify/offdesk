/**
 * Scene lengths and names set by hand, written to `recut.json`. The stage reads the record as it loads, so a write
 * reloads the film at the new lengths. Every change can be undone; undo finds its scene again by id (or place and
 * name), since the parts may have been rebuilt in between.
 */

import { announce } from '@openartifactsai/editor-kit';
import type { VoiceoverLine } from '@openartifactsai/motion-audio';
import { toast } from '@openartifactsai/ui';
import {
  RECUT_MODULE,
  goneSceneIds,
  goneScenes,
  parseRecutRecord,
  partRecut,
  playSeconds,
  serializeRecutRecord,
  setRecutScene,
  setSceneGone,
  snapSceneDuration,
  splitScenes,
  type ClockPart,
  type FilmClock,
  type ListedPiece,
  type EnterChoice,
  type RecutChange,
  type SceneEntry,
  sceneLengthAtSpeed,
} from '@openartifactsai/motion-core';
import { ADD_VIDEO_OR_PHOTO, ADD_VIDEO } from '../clips/words.ts';
import { playButton } from '../transport/focus-play.ts';
import { agentName } from '../stores/working.ts';
import { showToolbarNote } from '../edit-tools/notes.ts';
import { pushUndo } from '../engine/undo.ts';
import { pause } from '../engine/actions.ts';
import { checkShorterScene } from '../flash/index.ts';
import { useFilm } from '../stores/film.ts';
import { useVoiceover } from '../voiceover/store.ts';
import { voiceFloor, voiceLinesPastScenes } from './voice-fit.ts';
import { usePlayback } from '../stores/playback.ts';
import { readRecord, refusesLaterRecord, writeRecord } from '../tweaks/record-documents.ts';
import { clampSceneLength, findScene, sceneLengthBounds, stableSceneKey } from './bounds.ts';
import { recutParts } from './lapsed.ts';
import * as words from './words.ts';

const NO_PARTS: readonly ClockPart[] = [];

export const clockParts = (): readonly ClockPart[] => useFilm.getState().clock?.parts ?? NO_PARTS;
export const listedScenes = (): readonly SceneEntry[] | null => useFilm.getState().scenes?.scenes ?? null;
/** The scenes as people see them: `scenes.json`'s, with the scenes split by hand as their pieces. */
export function listedPieces(): ListedPiece[] | null {
  const listed = listedScenes();
  return listed === null ? null : splitScenes(listed, readRecord(RECUT_MODULE, parseRecutRecord));
}
const partsForRecut = (parts: readonly ClockPart[] = clockParts()) => recutParts(parts, listedScenes());

/** What the record says of the scene now: its length, name and entrance set by hand, `null` where none. */
function setByHand(index: number): { dur: number | null; name: string | null; enter: EnterChoice | null } {
  const values = partRecut(readRecord(RECUT_MODULE, parseRecutRecord), partsForRecut(), index);
  return { dur: values.dur?.v ?? null, name: values.name?.v ?? null, enter: values.enter?.v ?? null };
}

/** How the scene at `index` comes on now (`cut` for none), and how the film itself brings it on; `null` for a scene with none before it. */
export function sceneEntrance(index: number): { now: EnterChoice; own: EnterChoice } | null {
  const own = partsForRecut()[index]?.enter;
  if (own === undefined) return null;
  return { now: setByHand(index).enter ?? own, own };
}

/** Writes one scene's change; `true` when the record now says it (written, or already so). */
function writeChange(key: string, change: RecutChange): boolean {
  const parts = clockParts();
  const index = findScene(parts, key);
  if (index < 0 || refusesLaterRecord(RECUT_MODULE, 'scenes')) return false;
  const record = readRecord(RECUT_MODULE, parseRecutRecord);
  const text = serializeRecutRecord(setRecutScene(record, partsForRecut(parts), index, change));
  if (text === serializeRecutRecord(record)) return true;
  return writeRecord(RECUT_MODULE, text);
}

/** Whether the flash check lets the scene play over `length`, and the length it allows (a longer one, or none). */
/** Scenes whose flash check a length is waiting on. */
const checking = new Set<number>();
/** How long a check may run before the page says it is checking. */
const CHECKING_SAID_MS = 400;

/** Each scene's check under way, and the latest length asked of it while one ran. */
const running = new Map<number, Promise<unknown>>();
const asked = new Map<number, number>();
let asks = 0;

async function flashAllows(index: number, label: string, playDur: number, length: number): Promise<number | null> {
  // A length asked while the scene's check still runs waits for that check, then is checked itself; only the last one asked goes on.
  const ask = ++asks;
  asked.set(index, ask);
  while (running.has(index)) {
    await running.get(index)?.catch(() => undefined);
    if (asked.get(index) !== ask) return null;
  }
  let verdict: Awaited<ReturnType<typeof checkShorterScene>>;
  checking.add(index);
  let said: string | null = null;
  const sayTimer = setTimeout(() => {
    said = toast.add({ title: words.CHECKING_FLASH, timeout: 0 });
  }, CHECKING_SAID_MS);
  try {
    const check = checkShorterScene({ sceneIndex: index, playDur: playSeconds(length) });
    running.set(index, check);
    verdict = await check;
  } catch (error) {
    console.warn('video: the flash check failed', error);
    return length;
  } finally {
    checking.delete(index);
    running.delete(index);
    clearTimeout(sayTimer);
    if (said !== null) toast.close(said);
  }
  if (verdict.kind !== 'too-fast' && verdict.kind !== 'unchecked') return length;
  const unchecked = verdict.kind === 'unchecked';
  const minimum = snapSceneDuration(verdict.minimum, Math.ceil);
  if (minimum >= playDur - 1e-6) {
    toast.add({ title: unchecked ? words.UNCHECKED_NOW : words.tooShortNow(label) });
    return null;
  }
  toast.add({ title: unchecked ? words.uncheckedAt(label, minimum) : words.tooShortAt(label, minimum) });
  return Math.max(length, minimum);
}

const VOICE_WAIT_MS = 10_000;
let stopVoiceFit: (() => void) | null = null;

/** The voiceover's lines, with how many run past their scene's end and the clock they were counted on; `null` without a voiceover. */
function voiceFitBefore(): { lines: readonly VoiceoverLine[]; past: number; clock: FilmClock } | null {
  const { lines } = useVoiceover.getState();
  const { clock } = useFilm.getState();
  if (lines === null || clock === null) return null;
  return { lines, past: voiceLinesPastScenes(lines, clock.parts), clock };
}

/**
 * Once the film's clock has the new length, says so when more lines run past their scene's end than before. A line
 * keeps its place in the film's own seconds and its length as said.
 */
function watchVoiceFit(before: ReturnType<typeof voiceFitBefore>): void {
  stopVoiceFit?.();
  if (before === null) return;
  const check = (): boolean => {
    const { clock } = useFilm.getState();
    if (clock === null || clock === before.clock) return false;
    const moved = before.lines.map((line) => ({ at: clock.toPlay(before.clock.toFilm(line.at)), dur: line.dur }));
    if (voiceLinesPastScenes(moved, clock.parts) > before.past) toast.add({ title: words.VOICE_NO_LONGER_FITS });
    return true;
  };
  const unsubscribe = useFilm.subscribe(() => {
    if (check()) stop();
  });
  const timer = setTimeout(() => stop(), VOICE_WAIT_MS);
  const stop = (): void => {
    unsubscribe();
    clearTimeout(timer);
    if (stopVoiceFit === stop) stopVoiceFit = null;
  };
  stopVoiceFit = stop;
}

/**
 * Plays the scene at `index` over `seconds` (snapped and kept within bounds), or over its own length for `null`.
 * Making a scene faster than its own pace waits for the flash check, and only while paused. Resolves to the length
 * written, or `null` when nothing was.
 */
export async function setSceneLength(index: number, seconds: number | null): Promise<number | null> {
  const parts = clockParts();
  const part = parts[index];
  const bounds = sceneLengthBounds(parts, index);
  if (part === undefined || bounds === null) return null;
  const key = stableSceneKey(part, index);
  let length = seconds === null ? part.filmDur : clampSceneLength(bounds, seconds);
  const before = setByHand(index).dur;
  let held = false;
  let voiceHeld = false;
  if (Math.abs(length - part.playDur) < 1e-6 && (before === null) === (length === part.filmDur)) return null;
  if (length < part.filmDur - 1e-6 && length < part.playDur - 1e-6) {
    // The flash check draws the scene paused: a length asked while it plays pauses it.
    if (usePlayback.getState().playing) pause();
    if (usePlayback.getState().playing) {
      toast.add({ title: words.PAUSE_TO_SHORTEN });
      return null;
    }
    const lines = useVoiceover.getState().lines;
    const floor = lines === null ? 0 : snapSceneDuration(voiceFloor(lines, part), Math.ceil);
    if (floor > length + 1e-6) {
      const name = part.label === '' ? `Scene ${index + 1}` : part.label;
      if (floor >= part.playDur - 1e-6) {
        toast.add({ title: words.voiceNeedsAt(name, floor) });
        return null;
      }
      toast.add({ title: words.voiceNeedsAt(name, floor) });
      length = floor;
      voiceHeld = true;
    }
    const allowed = await flashAllows(index, part.label, part.playDur, length);
    if (allowed === null) return null;
    held = allowed > length + 1e-6;
    length = allowed;
  }
  const dur = (value: number | null): RecutChange => ({ kind: 'dur', dur: value === null ? null : playSeconds(value) });
  const fits = voiceFitBefore();
  if (!writeChange(key, dur(length))) return null;
  watchVoiceFit(fits);
  pushUndo({ label: words.LENGTH_CHANGE, undo: () => void writeChange(key, dur(before)), redo: () => void writeChange(key, dur(length)) });
  announce(
    held ? words.sceneLastsWhy(index + 1, length, words.FLASH_SHORTER) : voiceHeld ? words.sceneLastsWhy(index + 1, length, words.VOICE_SHORTER) : words.sceneLasts(index + 1, length),
  );
  return length;
}

/** Calls the scene at `index` by `name`, or by its own name again for `null` (or a blank one). */
export function setSceneName(index: number, name: string | null): boolean {
  const part = clockParts()[index];
  if (part === undefined) return false;
  const key = stableSceneKey(part, index);
  const before = setByHand(index).name;
  const change = (value: string | null): RecutChange => ({ kind: 'name', name: value });
  if (!writeChange(key, change(name))) return false;
  const after = setByHand(index).name;
  if (after === before) return true;
  pushUndo({ label: words.NAME_CHANGE, undo: () => void writeChange(key, change(before)), redo: () => void writeChange(key, change(after)) });
  announce(words.sceneRenamed(index + 1));
  return true;
}

/** Brings the scene at `index` on with `enter` instead of the film's own (`null`: the film's own again), as one undo step. */
export function setSceneEnter(index: number, enter: EnterChoice | null): boolean {
  const part = clockParts()[index];
  const entrance = sceneEntrance(index);
  if (part === undefined || entrance === null) return false;
  const key = stableSceneKey(part, index);
  const before = setByHand(index).enter;
  const change = (value: EnterChoice | null): RecutChange => ({ kind: 'enter', enter: value });
  if (!writeChange(key, change(enter))) return false;
  const after = setByHand(index).enter;
  if (after === before) return true;
  pushUndo({
    label: words.TRANSITION_CHANGE,
    undo: () => {
      writeChange(key, change(before));
      announce(words.TRANSITION_UNDONE);
    },
    redo: () => {
      writeChange(key, change(after));
      announce(words.TRANSITION_REDONE);
    },
  });
  announce(`${words.TRANSITION}: ${words.ENTER_NAMES[after ?? entrance.own]}`);
  return true;
}

/** Plays the scene at `index` at `speed` times its own pace (1: its own length). */
export async function setSceneSpeed(index: number, speed: number): Promise<number | null> {
  const parts = clockParts();
  const part = parts[index];
  const bounds = sceneLengthBounds(parts, index);
  if (part === undefined || bounds === null) return null;
  const length = sceneLengthAtSpeed(part.filmDur, bounds, speed);
  const lines = useVoiceover.getState().lines;
  if (lines !== null && length < part.playDur - 1e-6 && snapSceneDuration(voiceFloor(lines, part), Math.ceil) > length + 1e-6) {
    toast.add({ title: words.VOICE_AT_SPEED });
    return null;
  }
  if (speed === 2 && length < part.playDur - 1e-6 && !usePlayback.getState().playing && !checking.has(index)) {
    const verdict = await checkShorterScene({ sceneIndex: index, playDur: playSeconds(length) }).catch(() => null);
    if (verdict !== null && (verdict.kind === 'too-fast' || verdict.kind === 'unchecked') && verdict.minimum > length + 1e-6) {
      toast.add({ title: verdict.kind === 'unchecked' ? words.UNCHECKED_AT_DOUBLE : words.FLASH_AT_DOUBLE });
      return null;
    }
  }
  return setSceneLength(index, Math.abs(length - part.filmDur) < 1e-3 ? null : length);
}

/** The hidden scenes of the film as it is now, with what people call each one. */
export function hiddenScenesNow(): ReturnType<typeof goneScenes> {
  const listed = listedPieces();
  return listed === null ? [] : goneScenes(readRecord(RECUT_MODULE, parseRecutRecord), listed);
}

function writeGone(id: string, hide: boolean): boolean {
  const listed = listedPieces();
  if (listed === null || refusesLaterRecord(RECUT_MODULE, 'scenes')) return false;
  const record = readRecord(RECUT_MODULE, parseRecutRecord);
  const next = setSceneGone(record, listed, id, hide);
  if (next === record) return goneSceneIds(record, listed).has(id) === hide;
  return writeRecord(RECUT_MODULE, serializeRecutRecord(next));
}

const SHOWN_WAIT_MS = 10_000;

/**
 * Where focus goes after a hidden scene comes back: its card once the strip shows it again. Until then (and if it
 * never does) the add-video tool holds it.
 */
function backToScene(id: string): HTMLElement | null {
  const fallback = [...document.querySelectorAll<HTMLElement>('[data-edit-tools] button')].find(
    (button) => button.offsetWidth && (button.ariaLabel === ADD_VIDEO_OR_PHOTO || button.ariaLabel === ADD_VIDEO),
  ) ?? playButton();
  const cardOf = (): HTMLElement | null => {
    const index = clockParts().findIndex((part) => part.key === id);
    return index < 0 ? null : document.querySelector<HTMLElement>(`[data-scene-menu="${index}"]`);
  };
  const stop = useFilm.subscribe((state) => {
    if (state.stage !== 'ready' || !(state.clock?.parts ?? []).some((part) => part.key === id)) return;
    stop();
    clearTimeout(timer);
    setTimeout(() => {
      const active = document.activeElement;
      if (active === null || active === document.body || active === fallback) cardOf()?.focus({ preventScroll: true });
    }, 0);
  });
  const timer = setTimeout(stop, SHOWN_WAIT_MS);
  return fallback;
}

/** Leaves the scene at `index` out of the film as played, as one undo step, with a note that can take it back. */
export function hideScene(index: number): boolean {
  const part = clockParts()[index];
  const listed = listedPieces();
  if (part === undefined || part.key === null || listed === null) return false;
  if (usePlayback.getState().playing) return false;
  const id = part.key;
  const shown = listed.filter((scene) => !goneSceneIds(readRecord(RECUT_MODULE, parseRecutRecord), listed).has(scene.id));
  if (shown.length !== clockParts().length) {
    toast.add({ title: words.STILL_UPDATING });
    return false;
  }
  const record = readRecord(RECUT_MODULE, parseRecutRecord);
  if (setSceneGone(record, listed, id, true) === record) {
    toast.add({ title: words.CANT_HIDE });
    return false;
  }
  if (!writeGone(id, true)) return false;
  const name = part.label;
  pushUndo({
    label: words.HIDE_SCENE,
    undo: () => {
      writeGone(id, false);
      announce(words.sceneShown(name));
    },
    redo: () => {
      writeGone(id, true);
      announce(words.sceneHidden(name));
    },
  });
  showToolbarNote({ key: `hidden:${id}`, text: words.sceneHidden(name), action: words.UNDO, back: () => backToScene(id) });
  announce(words.sceneHidden(name));
  return true;
}

/** Shows a hidden scene again, as one undo step. */
export function showScene(id: string): boolean {
  const scene = hiddenScenesNow().find((each) => each.id === id);
  if (scene === undefined || !writeGone(id, false)) return false;
  pushUndo({
    label: words.SHOW_SCENE,
    undo: () => {
      writeGone(id, true);
      announce(words.sceneHidden(scene.name));
    },
    redo: () => {
      writeGone(id, false);
      announce(words.sceneShown(scene.name));
    },
  });
  announce(words.sceneShown(scene.name));
  return true;
}

/** What the agent's last change did to scenes hidden by hand: names of those it showed again (their length changed). */
export const shownAgainNote = (name: string): string => words.showsAgain(agentName(), name);
