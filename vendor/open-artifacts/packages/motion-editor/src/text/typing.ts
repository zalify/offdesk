/**
 * Typing words where they stand on the paused picture. The stage lays what is typed over the film's own text, so it
 * shows in the film's type, and tells where the caret and the selection fall; the page draws those and keeps a hidden
 * field for the keys. Ending the typing saves the words like their field in Properties does.
 */

import { create } from 'zustand';
import { MAX_HAND_TITLE_LENGTH, parseCopyLineWordId, type EditableWord, type HandTitle, type TextBox } from '@openartifactsai/motion-core';
import type { FilmRect, StageToHost, Typed, TypingAsk } from '@openartifactsai/motion-stage';
import { filmEngine } from '../engine/engine-context.ts';
import { useFilm } from '../stores/film.ts';
import { setTitle } from '../titles/actions.ts';
import { setWords } from './edit.ts';

/** How long typed words stay laid after the film loads with them, so the picture does not blink back to the old ones. */
const STANDING_MS = 600;

export interface TypingSession {
  key: number;
  /** The line being typed into (its `was`); empty for a title. */
  word: string;
  /** The hand title being typed into. */
  title?: string;
  /** The duplicate's line being typed into. */
  copy?: { id: string; key: string };
  /** Its words when the typing began. */
  text: string;
  /** What the line said before, oldest first: the stage finds the words by any of them. */
  was: string[];
  box: FilmRect;
  /** It shows in more than one place. */
  all: boolean;
  max: number;
  /** Where the caret starts: at the end, at a point (film pixels), or (none) with all of it selected. */
  from?: 'end' | { x: number; y: number };
}

export type TypingEnd = 'key' | 'away';

interface TypingState {
  session: TypingSession | null;
  /** How the stage shows the words of `session`. */
  typed: Typed | null;
  /** The words that can be changed on the picture now, for the keys that start typing. */
  listed: readonly EditableWord[];
}

export const useTyping = create<TypingState>()(() => ({ session: null, typed: null, listed: [] }));

let keys = 0;
/** By line: the words typed into it on this page, newest first, which the film may not say yet. */
const typedHere = new Map<string, { text: string; was: string[] }>();
/** Typed words the stage still lays after their typing ended. */
let standing = false;
let dropTimer: ReturnType<typeof setTimeout> | undefined;

const send = (ask: TypingAsk | null): void => filmEngine()?.stage.typing(ask);

/** The words of the latest typing as they were last shown, with the selection; `until` is when it ended. */
export interface TypedOnShow {
  text: string;
  start: number;
  end: number;
  box: FilmRect;
  until: number;
}

let onShow: TypedOnShow | null = null;

/** The words typed now, or within `ms` before now. */
export function typedJustNow(ms: number, now: number = performance.now()): TypedOnShow | null {
  return onShow !== null && now - onShow.until <= ms ? onShow : null;
}

/** Starts typing into a line on the picture, in the box it was pressed in. */
export function startTyping(word: EditableWord, box: TextBox, from?: TypingSession['from']): void {
  clearTimeout(dropTimer);
  const here = typedHere.get(word.id);
  const copy = parseCopyLineWordId(word.id);
  const session: TypingSession = {
    key: ++keys,
    word: word.id,
    ...(copy !== null ? { copy } : {}),
    text: here?.text ?? word.text,
    was: [...(here?.was ?? []), word.text],
    box: { x: box.x, y: box.y, w: box.w, h: box.h },
    all: word.boxes.length > 1,
    max: word.max,
    ...(from !== undefined ? { from } : {}),
  };
  useTyping.setState({ session, typed: null });
}

/** Starts typing into a hand title on show; `box` is where it stands, in film pixels. */
export function startTitleTyping(title: HandTitle, box: FilmRect, from?: TypingSession['from'], text?: string): void {
  clearTimeout(dropTimer);
  const session: TypingSession = { key: ++keys, word: '', title: title.id, text: text ?? title.text, was: [], box, all: false, max: MAX_HAND_TITLE_LENGTH, ...(from !== undefined ? { from } : {}) };
  useTyping.setState({ session, typed: null });
}

const askOf = (session: TypingSession, text: string, a: number, b: number): TypingAsk => ({
  key: session.key,
  was: session.was,
  box: session.box,
  ...(session.all ? { all: true } : {}),
  ...(session.title !== undefined ? { title: session.title } : {}),
  ...(session.copy !== undefined ? { copy: session.copy } : {}),
  text,
  a,
  b,
});

/** Tells the stage the words and the selection now; `at` asks where the caret nearest a point would be. */
export function showTyping(text: string, a: number, b: number, at?: { x: number; y: number }): void {
  const { session, typed } = useTyping.getState();
  if (session === null) return;
  onShow = { text, start: a, end: b, box: typed?.box ?? session.box, until: Number.POSITIVE_INFINITY };
  send({ ...askOf(session, text, a, b), ...(at !== undefined ? { at } : {}) });
}

function save(session: TypingSession, text: string): boolean {
  if (session.title !== undefined) {
    setTitle(session.title, { text });
    return false;
  }
  return setWords(session.word, text);
}

/** Saves words typed while the typing goes on (the window lost focus). */
export function saveTyping(text: string): void {
  const session = useTyping.getState().session;
  if (session === null || !save(session, text)) return;
  remember(session.word, text, session.was);
  useTyping.setState({ session: { ...session, text, was: [...session.was, text] } });
}

function remember(word: string, text: string, was: readonly string[]): void {
  const before = typedHere.get(word);
  typedHere.set(word, { text, was: [...(before?.was ?? was), text] });
}

/** Ends the typing; `text`: changed words to save, null when nothing changed. */
export function endTyping(text: string | null): void {
  const { session, typed } = useTyping.getState();
  if (session === null) return;
  if (onShow !== null) onShow = { ...onShow, box: typed?.box ?? onShow.box, until: performance.now() };
  useTyping.setState({ session: null, typed: null });
  if (text !== null && save(session, text)) remember(session.word, text, session.was);
  const here = session.title === undefined ? typedHere.get(session.word) : undefined;
  if (here === undefined) {
    if (!standing) send(null);
    return;
  }
  // The words stay laid until the film loads with them.
  standing = true;
  send({ ...askOf(session, here.text, 0, 0), was: [...session.was, ...here.was], done: true });
}

/** Hears the stage on the words being typed, and lets go of laid words once the film says them itself. */
export function watchTyping(): () => void {
  const hear = (message: StageToHost): void => {
    if (message.type !== 'typed') return;
    const session = useTyping.getState().session;
    if (session !== null && message.typed.key === session.key) useTyping.setState({ typed: message.typed });
  };
  let stopHearing = filmEngine()?.onStageMessage(hear) ?? null;
  const stopFilm = useFilm.subscribe((state, before) => {
    stopHearing ??= filmEngine()?.onStageMessage(hear) ?? null;
    // A load with the saved words: what was laid gives way a moment after.
    if (state.meta === before.meta || state.meta === null || !standing || useTyping.getState().session !== null) return;
    clearTimeout(dropTimer);
    dropTimer = setTimeout(() => {
      if (useTyping.getState().session !== null) return;
      standing = false;
      typedHere.clear();
      send(null);
    }, STANDING_MS);
  });
  return () => {
    clearTimeout(dropTimer);
    stopFilm();
    stopHearing?.();
    if (useTyping.getState().session !== null || standing) send(null);
    standing = false;
    typedHere.clear();
    onShow = null;
    useTyping.setState({ session: null, typed: null });
  };
}
