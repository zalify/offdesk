/** Floating popover for filling an active `[blank]` placeholder. */
import { Card } from '@openartifactsai/editor-kit/react';
import { isComposingKey } from '@openartifactsai/ui';
import { LoaderCircle, Sparkles, X } from 'lucide-react';
import { type ReactNode, useEffect } from 'react';
import { currentView } from '../editor/format.ts';
import { closeBlankCard, fillAllBlanks, fillBlankWith, findBlanks, keepBlankAsText, useBlanks } from './blanks.ts';

export function BlanksCard(): ReactNode {
  const active = useBlanks(state => state.active);
  const fillingAll = useBlanks(state => state.fillingAll);

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isComposingKey(event)) {
        event.preventDefault();
        const view = currentView();
        if (view) keepBlankAsText(view, active.blank);
        else closeBlankCard();
      }
    };
    const onDown = (event: MouseEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('[data-testid="blanks-card"]') || target?.closest('[data-blank-id]')) return;
      closeBlankCard();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [active]);

  const view = currentView();
  if (!active || !view) return null;
  const totalBlanks = findBlanks(view.state.doc).length;

  return (
    <Card
      role="dialog"
      aria-label="Values for this blank"
      data-testid="blanks-card"
      className="fixed z-40 flex min-w-56 max-w-72 flex-col gap-1.5 p-2.5 text-[13px] shadow-chrome-popup"
      style={{
        left: Math.max(12, Math.min(window.innerWidth - 300, active.rect.left)),
        top: Math.min(window.innerHeight - 220, active.rect.bottom + 6),
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-chrome-muted">
          <Sparkles className="size-3.5 text-chrome-accent" />
          Values for this blank
        </span>
        <button type="button" aria-label="Close" className="rounded p-0.5 text-chrome-muted hover:text-chrome-fg" onClick={closeBlankCard}>
          <X className="size-3.5" />
        </button>
      </div>

      {active.loading ? (
        <div className="flex items-center gap-2 py-2 text-xs text-chrome-muted" role="status">
          <LoaderCircle className="size-3.5 animate-spin" />
          Looking it up\u2026
        </div>
      ) : active.values.length ? (
        <div className="flex flex-col gap-1">
          {active.values.map(val => (
            <button
              key={val}
              type="button"
              data-testid="blank-value-option"
              className="rounded-md px-2 py-1.5 text-left text-chrome-fg hover:bg-chrome-hover"
              onClick={() => fillBlankWith(view, active.blank, val)}
            >
              {val}
            </button>
          ))}
        </div>
      ) : (
        <p className="py-1 text-xs text-chrome-muted">{active.error || 'Nothing in this Doc fills these.'}</p>
      )}

      <div className="my-0.5 h-px bg-chrome-line" />
      <div className="flex items-center justify-between gap-2 text-xs">
        <button
          type="button"
          className="rounded px-1.5 py-1 text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg"
          onClick={() => keepBlankAsText(view, active.blank)}
        >
          Keep as text
        </button>
        {totalBlanks > 1 ? (
          <button
            type="button"
            disabled={fillingAll}
            className="rounded px-1.5 py-1 text-chrome-accent hover:bg-chrome-hover disabled:opacity-50"
            onClick={() => void fillAllBlanks(view)}
          >
            Fill all blanks ({totalBlanks})
          </button>
        ) : null}
      </div>
    </Card>
  );
}
