/**
 * Cursor chat: `/` opens a line at the pointer that everyone on the board
 * sees next to this viewer's cursor while it is typed (presence `chat`).
 * Enter shows the line a few seconds longer and clears it.
 *
 * Tab turns the line into a request to the agent about that spot (presence
 * `chatAsk`, so colleagues see it is a request): Enter then sends it with a
 * point target. Escape while asking keeps the words for the Ask panel.
 *
 * The line stays when the keyboard leaves it: `/` goes back to it, Escape
 * (outside a text field) closes it and Enter (on the board) sends it. Left
 * alone it fades and closes, sooner as a chat line than as a request.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { create } from 'zustand';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { describeElement } from '../elements/describe.ts';
import { lineIdle } from '../lib/line-idle.ts';
import { useAgent } from '../services/agent.ts';
import { announceIfIdle, notify } from '../services/announce.ts';
import { useAsk } from '../state/ask.ts';
import { isBoardAlone } from '../state/alone.ts';
import { maybeSession } from '../services/session.ts';
import { useSelection } from '../state/selection.ts';
import { useTool } from '../state/tool.ts';
import { announce } from './announce.ts';
import { askAgent } from './asks.ts';
import { hasRoom, pointerOnBoard, publishPresence } from './presence.ts';
import { boardComments, useComments } from './comments.ts';
import { pointCommentDraft } from './comment-places.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { currentMeasures } from '../state/measures.ts';
import { countCursorAsk, cursorAskAboutWords, cursorAskItems, cursorAskSendHint, mentionsName, NOT_SENT_TO_AGENT } from '../lib/cursor-ask.ts';
import type { Point } from '../lib/camera.ts';

/** Most characters of a chat line. */
export const MAX_CHAT_CHARS = 50;

/** Most characters of a request typed at the cursor. */
export const MAX_CHAT_ASK_CHARS = 500;

/** How long a sent line stays up (ms), then fades over {@link CHAT_FADE_MS}. */
export const CHAT_HOLD_MS = 5000;

/** Fade of a sent line (ms). */
export const CHAT_FADE_MS = 600;

/** How long a peer's request at the cursor stays up after it stops changing (ms). */
export const CHAT_ASK_HOLD_MS = 15_000;

/** Said when the line closes by itself while the keyboard is in it. */
export const CURSOR_CHAT_CLOSED = uiText('Cursor chat closed');

/** The name a chat line mentions the agent by. */
const AGENT_TAG_NAME = 'Agent';

/** Keys on these take Enter themselves (it does not send a line left open). */
const TAKES_ENTER = 'button, a[href], select, summary, [role="button"], [role="link"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="tab"], [role="checkbox"], [role="radio"], [role="switch"], [role="slider"]';

interface CursorChatState {
  /** The line is open for typing. */
  open: boolean;
  text: string;
  /** The line is a request to the agent. */
  asking: boolean;
  /** Where the line was opened (board units). */
  at: Point | null;
  /** A sent line still showing (board units), fading after its hold. */
  sent: { text: string; at: Point; fading: boolean } | null;
  /** The open line was left alone and is fading before it closes. */
  leaving: boolean;
}

/** The cursor chat line. */
export const useCursorChat = create<CursorChatState>()(() => ({ open: false, text: '', asking: false, at: null, sent: null, leaving: false }));

let sentTimers: Array<ReturnType<typeof setTimeout>> = [];

function clearSentTimers(): void {
  for (const timer of sentTimers) clearTimeout(timer);
  sentTimers = [];
}

/** The field of the open line, when the keyboard is in it. */
function lineHasFocus(): boolean {
  return typeof document !== 'undefined' && document.activeElement instanceof HTMLElement && document.activeElement.classList.contains('wb-own-chat-field');
}

/** The open line's wait for typing: it fades, then closes (saying so when the keyboard is in it). */
const idle = lineIdle(
  CHAT_FADE_MS,
  () => useCursorChat.setState({ leaving: true }),
  () => {
    if (!useCursorChat.getState().open) return;
    if (lineHasFocus()) announceIfIdle(CURSOR_CHAT_CLOSED);
    closeCursorChat();
  },
);

/** Starts the open line's wait for typing again. */
export function keepCursorChatOpen(): void {
  const { open, asking, leaving } = useCursorChat.getState();
  if (!open) {
    idle.stop();
    return;
  }
  if (leaving) useCursorChat.setState({ leaving: false });
  idle.keep(asking);
}

/** Opens the line at the pointer; false when it cannot open now. */
/**
 * Whether `/` opens the line: there is a room, and someone to read it
 * (another person may have the board, or the agent can be asked).
 */
export function cursorChatOpens(): boolean {
  return hasRoom() && (!isBoardAlone() || (useAgent.getState().available && (maybeSession()?.canAsk ?? false)));
}

export function openCursorChat(): boolean {
  const at = pointerOnBoard();
  if (!at || !cursorChatOpens()) return false;
  clearSentTimers();
  useCursorChat.setState({ open: true, text: '', asking: false, at, sent: null, leaving: false });
  publishPresence({ chat: null, chatAsk: null });
  keepCursorChatOpen();
  return true;
}

/** Updates the typed text (shared with everyone as it is typed). */
export function setCursorChatText(text: string): void {
  const { asking } = useCursorChat.getState();
  const clipped = [...text.replace(/[\r\n]+/g, ' ')].slice(0, asking ? MAX_CHAT_ASK_CHARS : MAX_CHAT_CHARS).join('');
  useCursorChat.setState({ text: clipped });
  publishPresence({ chat: clipped.trim() === '' ? null : clipped, chatAsk: asking && clipped.trim() !== '' ? true : null });
  keepCursorChatOpen();
}

/** "Your comment is about …" while asking about one item at the line (else undefined). */
export function cursorAskAbout(): string | undefined {
  const { at } = useCursorChat.getState();
  if (at === null) return undefined;
  const { board, byId } = useBoard.getState();
  const measures = currentMeasures();
  const items = cursorAskItems(board.content.elements, useSelection.getState().ids, at, measures);
  const element = items.length === 1 ? byId.get(items[0]!) : undefined;
  return element === undefined ? undefined : cursorAskAboutWords(describeElement(element, byId, measures));
}

/** Turns asking the agent on or off (Tab). */
export function toggleCursorChatAsking(): void {
  const { asking, text } = useCursorChat.getState();
  if (!asking && !useAgent.getState().available) {
    announce(uiText('No agent is connected to this board.'));
    return;
  }
  const next = !asking;
  const clipped = next ? text : [...text].slice(0, MAX_CHAT_CHARS).join('');
  useCursorChat.setState({ asking: next, text: clipped });
  publishPresence({ chat: clipped.trim() === '' ? null : clipped, chatAsk: next && clipped.trim() !== '' ? true : null });
  keepCursorChatOpen();
  const about = next ? cursorAskAbout() : undefined;
  announce(next ? uiFormat`Ready to ask the agent. Colleagues still read this. ${about !== undefined ? `${about} ` : ''}${cursorAskSendHint()} Tab stops asking. Escape keeps it for the chat box.` : uiText('Chat with colleagues.'));
}

/** What Tab on the line does, said to screen readers: asks the agent, opens a comment, or nothing. */
export function cursorChatTabHint(agent: boolean, comments: boolean): string | undefined {
  return agent ? uiText('Tab asks the agent') : comments ? uiText('Tab opens a comment') : undefined;
}

/** Tab on the line: asking the agent on or off when one is here, otherwise a comment at the spot (the line closes once it opens). */
export function cursorChatTab(): void {
  const { asking, at } = useCursorChat.getState();
  if (asking || useAgent.getState().available || !boardComments.canComment() || at === null) {
    toggleCursorChatAsking();
    return;
  }
  const before = useComments.getState().draft;
  useComments.getState().setDraft(pointCommentDraft(at, useBoard.getState().board.content.elements, currentMeasures(), useCamera.getState().camera.zoom));
  // Refused while another comment is being written: the line stays.
  if (useComments.getState().draft !== before) closeCursorChat();
}

/** Closes the line. While asking, the words move to the Ask panel's draft. */
export function closeCursorChat(): void {
  const { asking, text } = useCursorChat.getState();
  idle.stop();
  if (asking && text.trim() !== '') useAsk.getState().setDraft(text);
  useCursorChat.setState({ open: false, text: '', asking: false, at: null, leaving: false });
  publishPresence({ chat: null, chatAsk: null });
}

/** Sends the line: a request to the agent while asking, else a chat line that lingers. */
export function sendCursorChat(): void {
  const { asking, text, at } = useCursorChat.getState();
  const body = text.trim();
  if (body === '' || !at) {
    closeCursorChat();
    return;
  }
  idle.stop();
  useCursorChat.setState({ open: false, text: '', asking: false, at: null, leaving: false });
  if (asking) {
    publishPresence({ chat: null, chatAsk: null });
    countCursorAsk();
    const about = cursorAskItems(useBoard.getState().board.content.elements, useSelection.getState().ids, at, currentMeasures());
    const several = useSelection.getState().ids.length > 0 || about.length > 1;
    void askAgent({ text: body, target: several ? { kind: 'selection', ids: about } : { kind: 'point', point: at }, via: 'cursor-chat' });
    return;
  }
  clearSentTimers();
  useCursorChat.setState({ sent: { text: body, at, fading: false } });
  publishPresence({ chat: body, chatAsk: null });
  if (!useAgent.getState().available && mentionsName(body, AGENT_TAG_NAME)) notify(NOT_SENT_TO_AGENT);
  sentTimers.push(
    setTimeout(() => {
      useCursorChat.setState((state) => (state.sent ? { sent: { ...state.sent, fading: true } } : state));
    }, CHAT_HOLD_MS),
    setTimeout(() => {
      useCursorChat.setState({ sent: null });
      if (!useCursorChat.getState().open) publishPresence({ chat: null });
    }, CHAT_HOLD_MS + CHAT_FADE_MS),
  );
}

/** True when the key event's target takes typing. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role="textbox"]') !== null;
}

/** A dialog or menu is open over the board (it takes Escape and Enter). */
function overlayOpen(): boolean {
  return document.querySelector('[role="dialog"][data-open], [role="alertdialog"][data-open], [role="menu"][data-open], [role="listbox"][data-open]') !== null;
}

/** Escape or Enter on the board while the line is open but the keyboard is elsewhere: closes or sends it. */
function onLeftLineKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape' && event.key !== 'Enter') return;
  const { open, text } = useCursorChat.getState();
  if (!open || event.defaultPrevented || event.repeat || isComposingKey(event) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  if (isTypingTarget(event.target) || overlayOpen()) return;
  if (event.key === 'Enter') {
    if (text.trim() === '' || useSelection.getState().editing !== null || useTool.getState().commentMode) return;
    if (event.target instanceof Element && event.target.closest(TAKES_ENTER) !== null) return;
  }
  event.preventDefault();
  event.stopPropagation();
  if (event.key === 'Enter') sendCursorChat();
  else closeCursorChat();
}

/** Listens for `/` over the board; returns a function that stops. */
export function startCursorChat(): () => void {
  if (!hasRoom()) return () => {};
  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== '/' || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || isComposingKey(event)) return;
    if (isTypingTarget(event.target) || useSelection.getState().editing !== null || useTool.getState().commentMode) return;
    if (useCursorChat.getState().open) {
      if (event.repeat || lineHasFocus()) return;
      const field = document.querySelector<HTMLInputElement>('.wb-own-chat-field');
      if (field === null) return;
      event.preventDefault();
      field.focus();
      keepCursorChatOpen();
      return;
    }
    if (openCursorChat()) event.preventDefault();
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('keydown', onLeftLineKey, true);
  return () => {
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('keydown', onLeftLineKey, true);
    clearSentTimers();
    idle.stop();
    if (useCursorChat.getState().open) closeCursorChat();
    useCursorChat.setState({ sent: null });
  };
}
