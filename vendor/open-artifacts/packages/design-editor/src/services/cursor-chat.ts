/**
 * Cursor chat: `/` opens a line at the pointer that the others on the
 * design see beside this viewer's cursor while it is typed (presence
 * `chat`). Enter clears the field and leaves the line up; Escape clears
 * it, or closes the chat when it is empty. Left alone, the line fades and
 * closes, saying so if the field still had the focus.
 */

import { create } from 'zustand';
import { isTextField } from '@openartifactsai/editor-kit';
import { isComposingKey } from '@openartifactsai/ui';
import { announce } from './announce.ts';
import { CHAT_CLOSED, CHAT_FADE_MS, CHAT_IDLE_MS, chatLine, clampLine, opensChat } from '../lib/cursor-chat.ts';

/** How long a closing line takes to go (ms). */
const LEAVE_MS = 150;

const BLOCKING = '[role="dialog"]:not([data-toast]), [role="alertdialog"]:not([data-toast]), [role="menu"]';

interface CursorChatState {
  open: boolean;
  /** Closing: shown a moment longer, no longer typed in. */
  leaving: boolean;
  /** Idle: fading out before it closes. */
  fading: boolean;
  /** The field's text. */
  text: string;
  /** The line the others see. */
  said: string;
  /** The pointer, in window pixels (the line follows it). */
  at: { x: number; y: number } | null;
}

export const useCursorChat = create<CursorChatState>()(() => ({ open: false, leaving: false, fading: false, text: '', said: '', at: null }));

let field: HTMLInputElement | null = null;
let returnFocus: Element | null = null;
let timers: ReturnType<typeof setTimeout>[] = [];
let leaveTimer: ReturnType<typeof setTimeout> | undefined;
let pointer: { x: number; y: number } | null = null;

/** The chat's field, while it shows. */
export function setChatField(input: HTMLInputElement | null): void {
  field = input;
}

const isOpen = (): boolean => {
  const { open, leaving } = useCursorChat.getState();
  return open && !leaving;
};

function clearTimers(): void {
  for (const timer of timers) clearTimeout(timer);
  timers = [];
}

/** Starts the idle wait again: the line fades, then closes. */
function restartIdle(): void {
  clearTimers();
  useCursorChat.setState({ fading: false });
  timers = [
    setTimeout(() => useCursorChat.setState({ fading: true }), CHAT_IDLE_MS),
    setTimeout(() => {
      if (field && document.activeElement === field) announce(CHAT_CLOSED);
      closeCursorChat();
    }, CHAT_IDLE_MS + CHAT_FADE_MS),
  ];
}

/** Opens the line at the pointer. */
export function openCursorChat(): void {
  if (!isOpen()) returnFocus = document.activeElement;
  clearTimeout(leaveTimer);
  useCursorChat.setState({ open: true, leaving: false, fading: false, text: '', said: '', at: pointer });
  restartIdle();
  field?.focus();
}

/** The field's text changed. */
export function setCursorChatText(value: string): void {
  const text = clampLine(value);
  useCursorChat.setState({ text, said: chatLine(text) });
  restartIdle();
}

/** Enter: the field clears for the next line; the others keep seeing this one until it goes. */
export function sendCursorChat(): void {
  restartIdle();
  useCursorChat.setState({ text: '' });
}

/** Escape in the field: clears it, or closes the chat when it is empty. */
export function escapeCursorChat(): void {
  if (useCursorChat.getState().text === '') {
    closeCursorChat();
    return;
  }
  useCursorChat.setState({ text: '', said: '' });
  restartIdle();
}

/** Closes the line; the focus goes back where it was when the field had it. */
export function closeCursorChat(): void {
  clearTimers();
  useCursorChat.setState({ said: '', leaving: true });
  clearTimeout(leaveTimer);
  leaveTimer = setTimeout(() => useCursorChat.setState({ open: false, leaving: false, text: '', fading: false }), LEAVE_MS);
  const active = document.activeElement;
  const previous = returnFocus;
  returnFocus = null;
  if ((active === field || active === null || active === document.body) && document.hasFocus() && previous?.isConnected && previous instanceof HTMLElement) previous.focus();
  if (field && document.activeElement === field) field.blur();
}

/**
 * Listens for `/` (and Escape while the line is open). `canOpen` says
 * whether a line may open now; `live` whether anyone could see it.
 */
export function installCursorChat({ canOpen, live }: { canOpen(event: KeyboardEvent): boolean; live(): boolean }): () => void {
  const onPointer = (event: PointerEvent): void => {
    pointer = { x: event.clientX, y: event.clientY };
    if (isOpen()) useCursorChat.setState({ at: pointer });
  };
  const onSlash = (event: KeyboardEvent): void => {
    if (!opensChat(event) || isComposingKey(event) || event.defaultPrevented || isTextField(event.target) || !canOpen(event)) return;
    if (isOpen()) {
      if (document.activeElement !== field) {
        event.preventDefault();
        field?.focus();
        restartIdle();
      }
      return;
    }
    if (!live()) return;
    event.preventDefault();
    openCursorChat();
  };
  const onEscape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.repeat || !isOpen() || event.defaultPrevented || isComposingKey(event)) return;
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || isTextField(event.target) || document.querySelector(BLOCKING)) return;
    event.preventDefault();
    event.stopPropagation();
    closeCursorChat();
  };
  window.addEventListener('pointermove', onPointer, true);
  window.addEventListener('keydown', onSlash);
  window.addEventListener('keydown', onEscape, true);
  return () => {
    window.removeEventListener('pointermove', onPointer, true);
    window.removeEventListener('keydown', onSlash);
    window.removeEventListener('keydown', onEscape, true);
    clearTimers();
    clearTimeout(leaveTimer);
    useCursorChat.setState({ open: false, leaving: false, fading: false, text: '', said: '' });
  };
}

/** Whether a line may open: the canvas is shown and nothing else has the keys. */
export function chatCanOpen(state: { mode: string; textEdit: unknown }): boolean {
  return state.mode === 'canvas' && !state.textEdit && !document.querySelector(BLOCKING);
}
