/** Popover card for clicked spelling/grammar squiggles and batch-fix undo banner. */
import { announce } from '@openartifactsai/editor-kit';
import { Card, ChromeMenuItem } from '@openartifactsai/editor-kit/react';
import { Button, isComposingKey } from '@openartifactsai/ui';
import { BookPlus, CheckCheck, EyeOff, SpellCheck, Undo2, X } from 'lucide-react';
import { undo } from '../editor/edit-history.ts';
import { suggestingNow } from '../suggest/mode.ts';
import { type ReactNode, useEffect } from 'react';
import { currentView } from '../editor/format.ts';
import { useDocs } from '../app/store.ts';
import { applyAllQuickFixes, applySpellingFix, spellingIssuesOf } from './plugin.ts';
import { addToDictionary, closeFixCard, ignoreIssue, setBatchCount, setSpellingEnabled, useSpelling } from './store.ts';

export function SpellingMenuItem(): ReactNode {
  const writable = useDocs(state => state.writable);
  const enabled = useSpelling(state => state.enabled);
  if (!writable) return null;
  return (
    <ChromeMenuItem
      checked={enabled}
      closeOnClick={false}
      icon={<SpellCheck className="size-4" strokeWidth={1.5} />}
      onSelect={() => {
        const next = !enabled;
        setSpellingEnabled(next);
        announce(next ? 'Spelling and grammar check on' : 'Spelling and grammar check off');
      }}
    >
      Check spelling and grammar
    </ChromeMenuItem>
  );
}

export function SpellingFixCard(): ReactNode {
  const active = useSpelling(state => state.active);
  const batchCount = useSpelling(state => state.batchCount);

  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isComposingKey(event)) {
        event.preventDefault();
        closeFixCard();
        currentView()?.focus();
      }
    };
    const onDown = (event: MouseEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target?.closest('[data-testid="spelling-fix-card"]') || target?.closest('[data-spelling-issue]')) return;
      closeFixCard();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [active]);

  const view = currentView();
  const totalIssues = view ? spellingIssuesOf(view).length : 0;

  return (
    <>
      {active && view ? (
        <Card
          role="dialog"
          aria-label="Spelling fixes"
          data-testid="spelling-fix-card"
          className="fixed z-40 flex min-w-48 max-w-64 flex-col gap-1.5 p-2 text-[13px] shadow-chrome-popup"
          style={{
            left: Math.max(12, Math.min(window.innerWidth - 268, active.rect.left)),
            top: Math.min(window.innerHeight - 180, active.rect.bottom + 6),
          }}
        >
          <div className="flex items-center justify-between gap-2 px-1">
            <span className="text-[11px] font-medium text-chrome-muted">{active.issue.label}</span>
            <button
              type="button"
              aria-label="Close"
              className="rounded p-0.5 text-chrome-muted hover:text-chrome-fg"
              onClick={closeFixCard}
            >
              <X className="size-3.5" />
            </button>
          </div>
          <div className="flex flex-col gap-0.5">
            {active.issue.suggestions.map(suggestion => (
              <button
                key={suggestion}
                type="button"
                data-testid="spelling-suggestion"
                className="flex items-center justify-between rounded-md px-2 py-1.5 text-left font-medium text-chrome-fg hover:bg-chrome-hover"
                onClick={() => applySpellingFix(view, active.issue, suggestion)}
              >
                <span>{suggestion === ' ' ? 'Single space' : suggestion}</span>
              </button>
            ))}
          </div>
          <div className="my-0.5 h-px bg-chrome-line" />
          <div className="flex flex-col gap-0.5 text-xs">
            {active.issue.canAddToDictionary ? (
              <button
                type="button"
                className="flex items-center gap-1.5 rounded-md px-2 py-1 text-left text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg"
                onClick={() => {
                  addToDictionary(active.issue.word);
                  announce('Added to dictionary');
                  view.focus();
                }}
              >
                <BookPlus className="size-3.5" />
                Add to dictionary
              </button>
            ) : null}
            <button
              type="button"
              className="flex items-center gap-1.5 rounded-md px-2 py-1 text-left text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg"
              onClick={() => {
                ignoreIssue(active.issue);
                announce('Ignored in this Doc');
                view.focus();
              }}
            >
              <EyeOff className="size-3.5" />
              Ignore
            </button>
            {totalIssues > 1 ? (
              <button
                type="button"
                data-testid="spelling-fix-all"
                className="flex items-center gap-1.5 rounded-md px-2 py-1 text-left text-chrome-accent hover:bg-chrome-hover"
                onClick={() => applyAllQuickFixes(view)}
              >
                <CheckCheck className="size-3.5" />
                Fix all ({totalIssues})
              </button>
            ) : null}
          </div>
        </Card>
      ) : null}
      {batchCount && view ? (
        <div
          role="status"
          data-testid="spelling-batch-notice"
          className="fixed bottom-16 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-lg border border-chrome-line bg-chrome px-3 py-1.5 text-xs text-chrome-fg shadow-chrome-popup"
        >
          <span>{batchCount === 1 ? '1 quick fix made' : `${batchCount} quick fixes made`}</span>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              if (view.isDestroyed || !view.editable || suggestingNow() || !useSpelling.getState().batchCount) return;
              if (undo(view.state, view.dispatch)) announce('Quick fixes undone');
              setBatchCount(null);
              view.focus();
            }}
          >
            <Undo2 className="mr-1 size-3" />
            Undo all
          </Button>
          <button
            type="button"
            aria-label="Dismiss"
            className="rounded p-0.5 text-chrome-muted hover:text-chrome-fg"
            onClick={() => setBatchCount(null)}
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}
    </>
  );
}
