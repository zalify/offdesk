/**
 * The find bar (⌘F): searches the text of every artboard and note, page by
 * page. Enter or F3 goes to the next match, ⇧Enter or ⇧F3 to the previous
 * one, Escape closes. (⌘G is Group in this editor.)
 * The bar itself is `FindBar` of `@openartifactsai/editor-kit`.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useEffect } from 'react';
import { CaseSensitive, ChevronDown, ChevronRight } from 'lucide-react';
import { isComposingKey } from '@openartifactsai/ui';
import { ChromeButton, Tip, FindBar as KitFindBar } from '@openartifactsai/editor-kit/react';
import { undo } from '../services/commands.ts';
import { useDocument } from '../state/document.ts';
import { useView } from '../state/view.ts';
import { clearHighlights, highlightMatches, refreshMatches, replaceMatches, stepFind, useFind, useFindOptions, watchPendingBoards } from '../services/find.ts';

export function FindBar() {
  const open = useView((s) => s.findOpen);
  const query = useFind((s) => s.query);
  const matches = useFind((s) => s.matches);
  const index = useFind((s) => s.index);
  const tick = useView((s) => s.layoutTick);
  const page = useView((s) => s.page);
  const boards = useDocument((s) => s.boards);
  const canvas = useDocument(s => s.canvas);
  const readOnly = useDocument(s => s.readOnly);
  const undoStep = useDocument(s => s.undo.at(-1));
  const screen = useView(s => s.focused ?? s.screen?.file);
  const overrides = useView(s => s.overrides);
  const { matchCase, here, expanded, capped, feedback, replacement, lastEdit } = useFindOptions();
  const showReplace = expanded && !readOnly;

  const searching = open && !!query.trim();
  useEffect(() => {
    if (!searching) return;
    refreshMatches();
    return watchPendingBoards();
  }, [searching, page, boards, canvas, screen, overrides, expanded, tick]);

  // Redraw the highlights as the match, the page or the artboards change (frames render after a tick).
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => highlightMatches(query, matches[index]));
    return () => cancelAnimationFrame(frame);
  }, [open, query, matches, index, tick, page, boards, canvas, screen, overrides, matchCase, here, expanded]);

  useEffect(() => (open ? undefined : clearHighlights()), [open]);

  if (!open) return null;
  const find = useFind.getState();
  const update = (options: { here?: boolean; matchCase?: boolean }) => {
    useFindOptions.setState({ ...options, feedback: '', lastEdit: undefined });
    find.setQuery(query);
  };
  return (
    <KitFindBar
      label={uiText("Find in design")}
      maxLength={200}
      closeLabel={uiText("Close find")}
      // ⌘F while open focuses the field again (F3 elsewhere is keyboard.ts).
      focusEvent="open-artifacts-design:focus-find"
      f3
      stopEscape
      className="w-[560px] max-w-full flex-wrap! gap-1 px-2 py-1.5 [&>input]:min-w-24 [&>input]:flex-1"
      liveStatus
      words={{
        previous: uiText('Previous match'), next: uiText('Next match'), close: uiText('Close'), empty: uiText('No results'),
        count: (current, total) => uiFormat`${current} of ${capped ? `${total}+` : total}`,
      }}
      actions={(
        <>
          <Tip label={uiText("Match case")}>
            <ChromeButton square aria-label={uiText("Match case")} pressed={matchCase} onClick={() => update({ matchCase: !matchCase })}>
              <CaseSensitive className="size-4" />
            </ChromeButton>
          </Tip>
          {canvas.pages.length > 1 && (
            <select aria-label={uiText("Search in")} value={here ? 'here' : 'all'}
              className="rounded-md bg-chrome px-1 py-1 text-xs hover:bg-chrome-hover"
              onChange={event => update({ here: event.target.value === 'here' })}>
              <option value="here">{uiText("This page")}</option>
              <option value="all">{uiText("All pages")}</option>
            </select>
          )}
          {!readOnly && (
            <Tip label={uiText("Find and replace")}>
              <ChromeButton square aria-label={uiText("Find and replace")} aria-expanded={showReplace}
                onClick={() => useFindOptions.setState({ expanded: !expanded, feedback: '', lastEdit: undefined })}>
                {showReplace ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
              </ChromeButton>
            </Tip>
          )}
        </>
      )}
      query={query}
      count={matches.length}
      index={index}
      onQuery={value => {
        useFindOptions.setState({ feedback: '', lastEdit: undefined });
        find.setQuery(value);
      }}
      onStep={stepFind}
      onClose={find.close}
    >
      {showReplace && (
        <div className="flex basis-full flex-wrap items-center gap-1 border-t border-chrome-line pt-1.5">
          <input maxLength={1024} aria-label={uiText("Replace with")} placeholder={uiText("Replace with")} value={replacement}
            className="min-w-20 flex-1 rounded-md bg-chrome-hover px-2 py-1 text-[13px] outline-offset-1"
            onChange={event => useFindOptions.setState({ replacement: event.target.value, feedback: '', lastEdit: undefined })}
            onKeyDown={event => {
              if (isComposingKey(event.nativeEvent)) return;
              if (event.key !== 'Enter' && event.key !== 'Escape') return;
              event.preventDefault();
              event.stopPropagation();
              if (event.key === 'Escape') find.close();
              else if (event.shiftKey) stepFind(-1);
              else if (!event.repeat) replaceMatches(false);
            }} />
          <ChromeButton disabled={!matches.length} onClick={() => replaceMatches(false)}>{uiText("Replace")}</ChromeButton>
          <ChromeButton disabled={!matches.length} onClick={() => replaceMatches(true)}>{uiText("Replace all")}</ChromeButton>
          {feedback && (!lastEdit || lastEdit === undoStep) && (
            <div className="flex basis-full items-center gap-2 px-1 py-0.5 text-xs text-chrome-secondary">
              <span role="status">{feedback}</span>
              {lastEdit && <ChromeButton onClick={() => {
                if (useDocument.getState().undo.at(-1) === lastEdit) undo();
              }}>{uiText('Undo')}</ChromeButton>}
            </div>
          )}
        </div>
      )}
    </KitFindBar>
  );
}
