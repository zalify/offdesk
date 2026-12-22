/**
 * This viewer's cursor chat line: a field beside the pointer in this
 * viewer's color, opened with `/` (services/cursor-chat.ts).
 */

import { uiText } from '../i18n/locale.ts';
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { isComposingKey } from '@openartifactsai/ui';
import { peerColor } from '@openartifactsai/editor-kit';
import { chatPlace } from '../lib/cursor-chat.ts';
import { chatCanOpen, escapeCursorChat, installCursorChat, sendCursorChat, setChatField, setCursorChatText, useCursorChat } from '../services/cursor-chat.ts';
import { usePresence } from '../services/presence.ts';
import { useView } from '../state/view.ts';
import { cn } from '@openartifactsai/ui';

export function CursorChat(): ReactNode {
  const open = useCursorChat((s) => s.open);
  const leaving = useCursorChat((s) => s.leaving);
  const fading = useCursorChat((s) => s.fading);
  const text = useCursorChat((s) => s.text);
  const at = useCursorChat((s) => s.at);
  const self = usePresence((s) => s.self);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(
    () =>
      installCursorChat({
        canOpen: () => chatCanOpen(useView.getState()),
        live: () => usePresence.getState().available,
      }),
    [],
  );

  useLayoutEffect(() => {
    setChatField(open ? input.current : null);
    if (open && !leaving) input.current?.focus();
  }, [open, leaving]);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const point = at ?? { x: window.innerWidth / 2, y: window.innerHeight / 2 };
    const { left, top } = chatPlace(point, { width: element.offsetWidth, height: element.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
    element.style.transform = `translate(${left}px, ${top}px)`;
  });

  if (!open) return null;
  const color = self ? peerColor(self) : '#257de0';
  return createPortal(
    <div
      ref={box}
      data-cursor-chat=""
      className={cn('pointer-events-auto fixed left-0 top-0 z-[60] transition-opacity duration-500', (fading || leaving) && 'opacity-0')}
    >
      <label className="grid min-w-[96px] max-w-[260px] rounded-[14px] px-3 py-1.5 text-[13px] font-medium leading-[18px] text-white shadow-chrome-popup" style={{ background: color }}>
        {/* The field grows with its words: the sizer and the field share one grid cell. */}
        <span aria-hidden="true" className="invisible col-start-1 row-start-1 whitespace-pre">
          {text || ' '}
        </span>
        <input
          ref={input}
          aria-label={uiText("Cursor chat")}
          aria-description={uiText("Others here see what you type, beside your pointer. This field closes by itself after a few quiet seconds.")}
          className="col-start-1 row-start-1 w-full min-w-0 bg-transparent text-white outline-none placeholder:text-white/70"
          autoComplete="off"
          spellCheck={false}
          size={1}
          readOnly={leaving}
          value={text}
          onChange={(event) => setCursorChatText(event.target.value)}
          onKeyDown={(event) => {
            if (leaving || isComposingKey(event.nativeEvent)) return;
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              escapeCursorChat();
            } else if (event.key === 'Enter') {
              event.preventDefault();
              sendCursorChat();
            } else if (event.key === '/' && text === '' && event.repeat) event.preventDefault();
          }}
        />
      </label>
    </div>,
    document.body,
  );
}
