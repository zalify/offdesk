/** The line at the foot of the page after a decision ("Suggestion accepted"), with Undo while it can be taken back. */
import { ChromeButton } from '@openartifactsai/editor-kit/react';
import { announce } from '@openartifactsai/editor-kit';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { useEditor } from '../editor/format.ts';
import { formatChord } from '../selbar/chords.ts';
import { undoLastDecision } from './decide.ts';
import { editSerialOf } from './plugin.ts';
import { setSuggest, useSuggest } from './store.ts';

const SHOWN_MS = 8000;

const PAST = { accept: 'accepted', reject: 'rejected', withdraw: 'rejected' } as const;
export const undoGoneSaid = (verdict: keyof typeof PAST): string => `Undo button gone for the ${PAST[verdict]} suggestions.`;
export const undoOfferedSaid = (verdict: keyof typeof PAST): string => `Undo button available for the ${PAST[verdict]} suggestions.`;

export function DecisionNotice(): ReactNode {
  const notice = useSuggest(state => state.notice);
  const last = useSuggest(state => state.last);
  const busy = useSuggest(state => state.busy);
  const [held, setHeld] = useState(false);
  // Undo is offered while the decision is the last thing done in its tab, and that tab is the one shown.
  const latest = useEditor(state => !!last && !!state.state && state.tab === last.tab && editSerialOf(state.state) === last.editSerial);
  const canUndo = last !== null && !busy && latest;
  const offered = !!notice?.undo && canUndo;
  const was = useRef<{ serial: number; offered: boolean } | null>(null);
  useEffect(() => {
    const before = was.current;
    was.current = notice ? { serial: notice.serial, offered } : null;
    if (!notice?.undo || !last || busy || !before || before.serial !== notice.serial || before.offered === offered) return;
    announce(offered ? undoOfferedSaid(last.verdict) : undoGoneSaid(last.verdict));
  }, [notice, offered, last, busy]);

  useEffect(() => {
    if (!notice || busy || held) return undefined;
    const serial = notice.serial;
    const timer = window.setTimeout(() => setSuggest(state => (state.notice?.serial === serial ? { notice: null } : state)), SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [notice, busy, held]);

  if (!notice) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-[calc(1.5rem+var(--doc-foot,0px))] z-40 flex justify-center px-4" data-suggest-notice="">
      <div
        className="pointer-events-auto flex min-h-10 max-w-full items-center gap-3 rounded-[12px] bg-tip py-1.5 pl-4 pr-1.5 text-[13px] leading-5 text-tip-fg shadow-chrome"
        onMouseEnter={() => setHeld(true)}
        onMouseLeave={() => setHeld(false)}
        onFocus={() => setHeld(true)}
        onBlur={() => setHeld(false)}
      >
        <span className="min-w-0 truncate">{notice.text}</span>
        {notice.undo && canUndo ? (
          <ChromeButton className="text-tip-fg hover:bg-white/15" title={`Undo (${formatChord('Mod-z')})`} onClick={() => void undoLastDecision()}>
            Undo
          </ChromeButton>
        ) : (
          <span className="w-1.5" />
        )}
      </div>
    </div>
  );
}
