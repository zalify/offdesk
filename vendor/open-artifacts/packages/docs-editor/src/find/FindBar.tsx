/**
 * The compact find bar: a single search row with inline match count, case toggle, previous/next, and an expandable
 * replace row for editors, plus "Also found in" across other tabs and open comments. ⌘F focuses the find field,
 * ⇧⌘H expands and focuses replacement; Escape closes and lands on the current match.
 */
import { Card, Tip, TipButton, TipGroup } from '@openartifactsai/editor-kit/react';
import type { CommentThread } from '@openartifactsai/runtime';
import { Button, isComposingKey } from '@openartifactsai/ui';
import { CaseSensitive, ChevronDown, ChevronUp, MessageSquare, Replace, X } from 'lucide-react';
import { type FocusEvent, type KeyboardEvent, type MouseEvent, type ReactElement, type ReactNode, useLayoutEffect, useMemo, useRef } from 'react';
import { setDocs, useDocs } from '../app/store.ts';
import { useThreads } from '../comments/store.ts';
import { useEditor } from '../editor/format.ts';
import { useSuggestMode } from '../suggest/mode.ts';
import { closeFind, openFind, replace, setCaseSensitive, setQuery, setReplacement, step, toggleReplace, undoFromBar } from './controller.ts';
import { findChord, undoChord } from './keys.ts';
import { OtherTabsRow, useOtherTabs } from './OtherTabs.tsx';
import { findState } from './plugin.ts';
import { CHIP_MATCH_WORDS, MAX_QUERY, ONLY_CHIPS_WORDS, foldCase, isFrozen, outcomeWords } from './search.ts';
import { getFindBar, setFindBar, useFindBar } from './store.ts';

const FIELD =
  'h-7 w-full min-w-0 rounded-[8px] bg-chrome-field px-2 text-[13px] text-chrome-fg outline-none ring-1 ring-chrome-line placeholder:text-chrome-muted focus:ring-2 focus:ring-chrome-ring';

/** A button whose tooltip says why it is off. */
function Why({ why, children }: { why: string | null; children: ReactElement<Record<string, unknown>> }): ReactNode {
  if (!why) return children;
  return (
    <Tip label={why}>
      <span className="inline-flex">{children}</span>
    </Tip>
  );
}

function Steps({ count }: { count: number }): ReactNode {
  return (
    <>
      <TipButton square tip="Previous match" shortcut="⇧↵" aria-label="Previous match" disabled={count === 0} onClick={() => step(-1)}>
        <ChevronUp className="size-4" strokeWidth={1.5} />
      </TipButton>
      <TipButton square tip="Next match" shortcut="↵" aria-label="Next match" disabled={count === 0} onClick={() => step(1)}>
        <ChevronDown className="size-4" strokeWidth={1.5} />
      </TipButton>
    </>
  );
}

/** Replaces from the bar, counting what ⌘Z there may undo. */
function replaceFromBar(all: boolean): void {
  if (replace(all)) setFindBar(state => ({ undoable: state.undoable + 1, redoable: 0 }));
}

function countCommentMatches(threads: readonly CommentThread[], query: string, caseSensitive: boolean): number {
  if (!query) return 0;
  const needle = caseSensitive ? query : foldCase(query);
  let hits = 0;
  for (const thread of threads) {
    if (thread.status === 'resolved') continue;
    for (const msg of thread.messages) {
      const text = caseSensitive ? msg.text : foldCase(msg.text);
      for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) hits++;
    }
  }
  return hits;
}

function FindCard(): ReactNode {
  const writable = useDocs(state => state.writable);
  const findMode = useDocs(state => state.find);
  const replaceOpen = writable && findMode === 'replace';
  const suggesting = useSuggestMode(state => (state.suggesting || state.finalText) && !state.viewing);
  const threads = useThreads(state => state.threads);
  const { query, replacement, caseSensitive, summons, summoned, outcome } = useFindBar();
  const editorState = useEditor(state => state.state);
  const findField = useRef<HTMLInputElement>(null);
  const replaceField = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLDivElement>(null);

  const found = findState(editorState);
  const inStep = found.query === query && found.caseSensitive === caseSensitive;
  const count = inStep ? found.matches.length : 0;
  const shown = inStep && count > 0 ? found.matches[found.current] : undefined;
  const frozen = !!(editorState && shown && !shown.chip && isFrozen(editorState.doc, shown));
  const onlyChips = inStep && count > 0 && found.matches.every(match => match.chip);
  const others = useOtherTabs(true, query, caseSensitive);
  const commentHits = useMemo(() => countCommentMatches(threads, query, caseSensitive), [threads, query, caseSensitive]);

  useLayoutEffect(() => {
    const field = summoned === 'replace' && replaceOpen && getFindBar().query ? replaceField.current : findField.current;
    field?.focus();
    field?.select();
  }, [summons, summoned, replaceOpen]);

  const status = !query ? '' : count === 0 ? 'No matches' : `${found.current + 1} of ${count}`;
  const offAll = !query ? 'Type to search' : count === 0 ? 'No matches' : onlyChips ? ONLY_CHIPS_WORDS : null;
  const offOne = offAll ?? (shown?.chip ? CHIP_MATCH_WORDS : frozen ? (suggesting ? 'This match can\u2019t be replaced as a suggestion.' : 'This match can\u2019t be replaced yet') : null);
  const words = outcomeWords(outcome) ?? (writable && onlyChips ? ONLY_CHIPS_WORDS : null);

  // Keys and clicks in the bar itself: a portaled menu's events also pass through here, and keep their own meaning.
  const inCard = (target: EventTarget) => target instanceof Node && !!card.current?.contains(target);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!inCard(event.target)) return;
    const chord = findChord(event);
    if (chord) {
      event.preventDefault();
      event.stopPropagation();
      openFind(chord);
      return;
    }
    const undoing = undoChord(event);
    if (undoing) {
      const bar = getFindBar();
      const left = undoing === 'undo' ? bar.undoable : bar.redoable;
      // Only replacements made here; otherwise the field undoes its own typing.
      if (left > 0) {
        event.preventDefault();
        if (undoFromBar(undoing === 'redo')) {
          setFindBar(undoing === 'undo' ? { undoable: bar.undoable - 1, redoable: bar.redoable + 1 } : { undoable: bar.undoable + 1, redoable: bar.redoable - 1 });
        }
      }
      return;
    }
    if (event.key === 'Escape' && !isComposingKey(event.nativeEvent)) {
      event.preventDefault();
      event.stopPropagation();
      closeFind(true);
    }
  };

  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    // A click on the bar's buttons keeps the keyboard in its field; menus and fields take their own clicks.
    const target = event.target;
    if (inCard(target) && target instanceof Element && !target.closest('input,textarea,[aria-haspopup],[role="switch"]')) event.preventDefault();
  };

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (event.relatedTarget instanceof Node && card.current?.contains(event.relatedTarget)) return;
    setFindBar({ undoable: 0, redoable: 0 });
  };

  const showElsewhere = others.shown || commentHits > 0;

  return (
    <TipGroup>
      <Card
        ref={card}
        role="search"
        data-testid="find-in-doc-seat"
        aria-label={writable ? 'Find and replace' : 'Find'}
        className="absolute right-4 top-3 z-30 flex max-h-[calc(100%-1.5rem)] w-[min(24rem,calc(100vw-2rem))] flex-col items-stretch gap-1.5 overflow-y-auto p-2"
        onKeyDown={onKeyDown}
        onMouseDown={onMouseDown}
        onBlur={onBlur}
      >
        <div className="flex items-center gap-1">
          <div className="relative min-w-0 flex-1">
            <input
              ref={findField}
              id="doc-find-query"
              type="text"
              spellCheck={false}
              autoComplete="off"
              maxLength={MAX_QUERY}
              value={query}
              placeholder="Find in document"
              aria-label="Find in document"
              className={`${FIELD} ${status ? 'pr-16' : ''}`}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key !== 'Enter' || isComposingKey(event.nativeEvent) || event.metaKey || event.ctrlKey || event.altKey) return;
                event.preventDefault();
                step(event.shiftKey ? -1 : 1);
              }}
            />
            <span role="status" aria-live="polite" className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[12px] tabular-nums text-chrome-muted">
              {status}
            </span>
          </div>
          <TipButton
            square
            pressed={caseSensitive}
            tip="Match case"
            aria-label="Match case"
            onClick={() => setCaseSensitive(!caseSensitive)}
          >
            <CaseSensitive className="size-4" strokeWidth={1.5} />
          </TipButton>
          <Steps count={count} />
          {writable ? (
            <TipButton
              square
              pressed={replaceOpen}
              tip={replaceOpen ? 'Hide replace' : 'Replace'}
              aria-label="Replace"
              aria-expanded={replaceOpen}
              onClick={toggleReplace}
            >
              <Replace className="size-4" strokeWidth={1.5} />
            </TipButton>
          ) : null}
          <TipButton square tip="Close" shortcut="Esc" aria-label="Close find bar" onClick={() => closeFind(true)}>
            <X className="size-4" strokeWidth={1.5} />
          </TipButton>
        </div>

        {replaceOpen ? (
          <div className="flex items-center gap-1.5">
            <input
              ref={replaceField}
              id="doc-find-replacement"
              type="text"
              spellCheck={false}
              autoComplete="off"
              value={replacement}
              placeholder="Replace with"
              aria-label="Replace with"
              className={`${FIELD} flex-1`}
              onChange={event => setReplacement(event.target.value)}
              onKeyDown={event => {
                if (event.key !== 'Enter' || isComposingKey(event.nativeEvent) || event.repeat || event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
                event.preventDefault();
                if (!offOne) replaceFromBar(false);
              }}
            />
            <Why why={offOne}>
              <Button size="sm" variant="primary" aria-label="Replace current match" disabled={!!offOne} onClick={() => replaceFromBar(false)}>
                Replace
              </Button>
            </Why>
            <Why why={offAll}>
              <Button size="sm" variant="secondary" aria-label="Replace all" disabled={!!offAll} onClick={() => replaceFromBar(true)}>
                Replace all
              </Button>
            </Why>
          </div>
        ) : null}

        {showElsewhere ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-chrome-line pt-1.5 text-[12px]">
            <span className="text-chrome-muted">Also found in</span>
            {others.shown ? <OtherTabsRow view={others} findField={findField} /> : null}
            {commentHits > 0 ? (
              <button
                type="button"
                data-testid="find-in-comments"
                className="inline-flex h-7 items-center gap-1 rounded-[8px] px-2 text-[12px] text-chrome-fg ring-1 ring-chrome-line hover:bg-chrome-hover"
                onClick={() => setDocs({ comments: 'all' })}
              >
                <MessageSquare className="size-3.5 text-chrome-muted" strokeWidth={1.5} />
                {`${commentHits} in comments`}
              </button>
            ) : null}
          </div>
        ) : null}

        <p aria-live="polite" className={words ? 'text-[12px] leading-4 text-chrome-muted' : 'sr-only'}>
          {words ?? ''}
        </p>
        <p aria-live="polite" className="sr-only">
          {others.rows.length ? `Found in ${others.rows.length} other ${others.rows.length === 1 ? 'tab' : 'tabs'}` : ''}
        </p>
      </Card>
    </TipGroup>
  );
}

/** The `float` slot's find bar, drawn while find is open. */
export function FindBar(): ReactNode {
  const open = useDocs(state => state.find !== 'closed');
  return open ? <FindCard /> : null;
}
