/**
 * This viewer's cursor chat line, in screen units next to where it was
 * opened: a one-line field while typing, then the sent line for a few
 * seconds. Tab turns the line into a request to the agent (with no agent,
 * into a comment at the spot). The line stays when the keyboard leaves it;
 * a request then shows how to get back to it.
 */

import { uiText } from '../i18n/locale.ts';
import { useEffect, useId, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { boardToScreen } from '../lib/camera.ts';
import { useCamera } from '../state/camera.ts';
import { useAgent } from '../services/agent.ts';
import { boardComments } from './comments.ts';
import { closeCursorChat, cursorAskAbout, cursorChatTab, cursorChatTabHint, keepCursorChatOpen, sendCursorChat, setCursorChatText, useCursorChat, MAX_CHAT_ASK_CHARS, MAX_CHAT_CHARS } from './cursor-chat.ts';
import { useMyColor } from './hooks.ts';
import { ASK_HINT_SHOWINGS, cursorAskItems, cursorAskPlaceholder, cursorAskSendHint, cursorAsksSent } from '../lib/cursor-ask.ts';
import { useBoard } from '../state/board.ts';
import { currentMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';

/** Offset of the line from the pointer (px). */
const OFFSET = { x: 10, y: 16 } as const;

/** Width kept free for the line when clamping it into the view (px). */
const LINE_WIDTH = 260;

/** The cursor chat line and the sent line. */
export function CursorChatBox() {
  const open = useCursorChat((state) => state.open);
  const text = useCursorChat((state) => state.text);
  const asking = useCursorChat((state) => state.asking);
  const at = useCursorChat((state) => state.at);
  const sent = useCursorChat((state) => state.sent);
  const leaving = useCursorChat((state) => state.leaving);
  const editing = useSelection((state) => state.editing !== null);
  const camera = useCamera((state) => state.camera);
  const width = useCamera((state) => state.width);
  const height = useCamera((state) => state.height);
  const color = useMyColor();
  const field = useRef<HTMLInputElement>(null);
  const hintId = useId();
  const sendHintId = useId();
  const agent = useAgent((state) => state.available);
  const elements = useBoard((state) => state.board.content.elements);
  const selection = useSelection((state) => state.ids);
  const tabHint = asking ? undefined : cursorChatTabHint(agent, boardComments.canComment());

  useEffect(() => {
    if (open) field.current?.focus();
  }, [open]);

  const anchor = open ? at : sent?.at;
  if (!anchor) return null;
  const point = boardToScreen(camera, anchor);
  const left = Math.min(Math.max(8, point.x + OFFSET.x), Math.max(8, width - LINE_WIDTH));
  const top = Math.min(Math.max(8, point.y + OFFSET.y), Math.max(8, height - 48));
  const style = { transform: `translate(${left}px, ${top}px)`, ['--wb-peer' as string]: color };

  if (!open && sent) {
    return (
      <div className="wb-own-chat" data-fading={sent.fading ? '' : undefined} style={style} aria-hidden="true">
        <span className="wb-cursor-chat-text">{sent.text}</span>
      </div>
    );
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    keepCursorChatOpen();
    if (isComposingKey(event.nativeEvent)) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      sendCursorChat();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeCursorChat();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      cursorChatTab();
    }
  };

  const placeholder = asking && at ? cursorAskPlaceholder(cursorAskItems(elements, selection, at, currentMeasures()).length) : agent ? uiText('Say something or ask @Agent') : uiText('Say something');
  const describedBy = asking ? sendHintId : hintId;
  const about = asking ? cursorAskAbout() : undefined;

  return (
    <div className="wb-own-chat" data-asking={asking ? '' : undefined} data-fading={leaving ? '' : undefined} data-wb-chrome="" style={style}>
      {asking ? <span className="wb-cursor-chat-tag">@Agent</span> : null}
      {!asking && (
        <span id={hintId} hidden>
          {uiText("Others here see what you type, beside your pointer. This field closes by itself after a few quiet seconds.")}
          {tabHint ? ` ${tabHint}` : ''}
        </span>
      )}
      {asking ? (
        <span id={sendHintId} className="wb-own-chat-hint" hidden={cursorAsksSent() >= ASK_HINT_SHOWINGS}>
          {about !== undefined ? <span className="sr-only">{`${about} `}</span> : null}
          {cursorAskSendHint()}
        </span>
      ) : null}
      {asking ? (
        <span className="wb-own-chat-away" hidden={editing}>
          {uiText("Press / to type")}
        </span>
      ) : null}
      <input
        ref={field}
        className="wb-own-chat-field"
        value={text}
        maxLength={asking ? MAX_CHAT_ASK_CHARS : MAX_CHAT_CHARS}
        placeholder={placeholder}
        aria-label={asking ? uiText('Ask the agent') : uiText('Cursor chat')}
        aria-describedby={describedBy}
        onChange={(event) => setCursorChatText(event.target.value)}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
