/** Find, scope and replacement controls in the shared editor search card. */
import { uiFormat, uiText } from '../i18n/locale.ts';
import { useEffect, type ReactNode } from 'react';
import { isComposingKey } from '@openartifactsai/ui';
import { ChromeButton, FindBar as KitFindBar } from '@openartifactsai/editor-kit/react';
import { refreshSearch, replaceFound, setSearchOptions, useFind, useSearchOptions } from '../services/find.ts';
import { useDeck } from '../state/deck.ts';
import { useView } from '../state/view.ts';
import { landAfterDismiss, landAfterDismissPress } from '../lib/focus-landing.ts';

function SearchCard(): ReactNode {
  const { query, matches, index, step, close, setQuery } = useFind();
  const { thisSlide, matchCase, notes, replacing, replacement } = useSearchOptions();
  const slides = useDeck((s) => s.slides);
  const order = useDeck((s) => s.index);
  const current = useView((s) => thisSlide ? s.current : null);
  const editable = useDeck((s) => !s.readOnly);
  useEffect(refreshSearch, [slides, order, current]);
  return (
    <div
      className="contents"
      onClickCapture={(event) => landAfterDismissPress(event.nativeEvent, event.currentTarget)}
      onKeyDownCapture={(event) => {
        if (event.key !== 'Escape' || isComposingKey(event.nativeEvent)) return;
        event.preventDefault();
        event.stopPropagation();
        if (event.target instanceof HTMLElement) landAfterDismiss(event.target, true);
        close();
      }}
    >
      <KitFindBar
        label={uiText('Find in presentation')}
        closeLabel={uiText('Close')}
        words={{
          close: uiText('Close'),
          previous: uiText('Previous match'),
          next: uiText('Next match'),
          empty: uiText('No results'),
          count: (current, total) => uiFormat`${current} of ${total}`,
        }}
        focusEvent="open-artifacts-slides:focus-find"
        liveStatus
        literalSpaces
        className="absolute right-3 top-[60px] z-20 w-[396px] max-w-[calc(100%-1.5rem)] flex-wrap px-2 py-1.5 [&>input]:w-12 [&>input]:flex-1"
        query={query}
        count={matches.length}
        index={index}
        onQuery={setQuery}
        onStep={step}
        onClose={close}
      >
          <div className="flex w-full flex-col gap-1 border-t border-chrome-border pt-1">
            <div className="flex flex-wrap items-center justify-between gap-0.5">
              <select
                aria-label={uiText('Search in')}
                value={thisSlide ? 'slide' : 'deck'}
                onChange={(event) => setSearchOptions({ thisSlide: event.target.value === 'slide' })}
                className="h-7 rounded-lg bg-chrome text-xs"
              >
                <option value="deck">{uiText('All slides')}</option>
                <option value="slide">{uiText('This slide')}</option>
              </select>
              <ChromeButton pressed={matchCase} onClick={() => setSearchOptions({ matchCase: !matchCase })} className="text-xs">{uiText('Match case')}</ChromeButton>
              <ChromeButton pressed={notes} onClick={() => setSearchOptions({ notes: !notes })} className="text-xs">{uiText('Notes')}</ChromeButton>
              {editable && (
                <ChromeButton aria-expanded={replacing} aria-label={uiText('Find and replace')} pressed={replacing} className="text-xs" onClick={() => setSearchOptions({ replacing: !replacing })}>
                  {uiText('Replace')}
                </ChromeButton>
              )}
            </div>
            {editable && replacing && (
              <div className="flex items-center gap-1">
                <input
                  aria-label={uiText('Replace with')}
                  placeholder={uiText('Replace with')}
                  className="min-w-0 flex-1 bg-transparent px-1 text-[13px] text-chrome-fg outline-none placeholder:text-chrome-muted"
                  value={replacement}
                  onChange={(event) => useSearchOptions.setState({ replacement: event.target.value })}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' || isComposingKey(event.nativeEvent)) return;
                    event.preventDefault();
                    replaceFound(event.ctrlKey || event.metaKey);
                  }}
                />
                <ChromeButton disabled={!matches.length} className="text-xs" onClick={() => replaceFound(false)}>{uiText('Replace')}</ChromeButton>
                <ChromeButton disabled={!matches.length} className="text-xs" onClick={() => replaceFound(true)}>{uiText('Replace all')}</ChromeButton>
              </div>
            )}
          </div>
      </KitFindBar>
    </div>
  );
}

export function FindBar(): ReactNode {
  const open = useView((s) => s.findOpen);
  return open ? <SearchCard /> : null;
}
