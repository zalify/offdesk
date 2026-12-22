/**
 * The find bar (⌘F, Ctrl+F elsewhere): a small card under the board pill
 * that searches the words on the board as you type, counts the matches,
 * steps through them (Enter / ⇧Enter in the field, ⌘G / ⇧⌘G or F3 / ⇧F3
 * anywhere, the arrow buttons) and tints them in place (`board-find.ts`).
 *
 * ⌘F takes over the browser's own find, which cannot see past the view;
 * Find in the zoom menu opens it too. Text selected when it opens (short,
 * on one line) fills the field. ⌘G stays "group" while items are selected
 * on an editable board and the keyboard is on the board; F3 always steps.
 * Escape closes the bar and puts the keyboard back where it was: into the
 * text being edited, with its caret, unless something else was pressed
 * meanwhile; on the button of the menu find was picked in; on the board
 * when the view moved. A modal dialog or full screen keeps the bar shut.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { boardPages, isElementLocked } from '@openartifactsai/whiteboard-core';
import { ArrowDown, ArrowUp, ChevronRight, ChevronDown, CaseSensitive, X } from 'lucide-react';
import { focusBoardHome } from '../elements/embed-control.ts';
import { elementDomId } from '../elements/item.tsx';
import { sameCamera } from '../lib/camera.ts';
import { isApplePlatform } from '../lib/tools.ts';
import { canEditBoard } from '../services/actions.ts';
import { undo } from '../services/commands.ts';
import { isTypingTarget } from '../services/keyboard.ts';
import { useBoard } from '../state/board.ts';
import { useCamera } from '../state/camera.ts';
import { useSelection } from '../state/selection.ts';
import { Card, ChromeButton, TipGroup, ToolButton } from '../ui/chrome.tsx';
import { createBoardFindAdapter, FIND_BAR_ATTR } from './board-find.ts';
import { createFindController, type FindController } from './find-controller.ts';
import { focusHome, restoreTextSelection, saveTextSelection, selectedTextForFind } from './find-focus.ts';
import {
  CLOSE_FIND_BAR_LABEL,
  FIND_IN_PAGE_LABEL,
  findCountMessage,
  findCountText,
  findStepDirection,
  findStepDisabledTip,
  isFindShortcut,
  isReplaceShortcut,
  MAX_FIND_QUERY_CHARS,
  NEXT_MATCH_LABEL,
  ownsFindStepChord,
  PREVIOUS_MATCH_LABEL,
  steadyFindStatus,
} from './find-text.ts';

/** Whether a modal dialog or full screen is up (find stays shut). */
function findBlocked(): boolean {
  if (typeof document === 'undefined') return true;
  return document.fullscreenElement != null || document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"]') !== null;
}

/** Hears when the words on the board may have changed (content, editing). */
function subscribeBoardWords(listener: () => void): () => void {
  const stops = [
    useBoard.subscribe((state, previous) => {
      if (state.board.content !== previous.board.content || state.whole.content !== previous.whole.content || state.page !== previous.page) listener();
    }),
    useSelection.subscribe((state, previous) => {
      if (state.editing !== previous.editing) listener();
    }),
  ];
  return () => stops.forEach((stop) => stop());
}

/** Text the field starts with; a new object each time, so the same text fills it again. */
interface FindSeed {
  text: string;
}

/** Opens the bar from elsewhere on the page (the zoom menu's Find); set while the bar is mounted. */
let requestFindBar: ((replace?: boolean) => void) | null = null;

/** Opens the find bar, as ⌘F does. */
export function openFindBar(): void {
  requestFindBar?.();
}

export function openReplaceBar(): void {
  requestFindBar?.(true);
}

/**
 * The way back into the text being edited in `box` when find opens over
 * it: edits that item again with the caret where it was (the text
 * unchanged), when the item is still there, picked and editable, and
 * nothing else is being edited. Says whether the keyboard got back there.
 */
function returnToText(box: Element | null): (() => boolean) | null {
  const editing = useSelection.getState().editing;
  if (editing?.kind !== 'element' || !(box instanceof HTMLElement) || !box.matches('.wb-edit')) return null;
  const id = editing.id;
  if (!document.getElementById(elementDomId(id))?.contains(box)) return null;
  const caret = saveTextSelection(box);
  return () => {
    const element = useBoard.getState().byId.get(id);
    const picked = useSelection.getState();
    if (element === undefined || !picked.ids.includes(id) || picked.editing !== null || !canEditBoard() || isElementLocked(element)) return false;
    flushSync(() => useSelection.getState().edit({ kind: 'element', id }));
    const editor = document.getElementById(elementDomId(id))?.querySelector<HTMLElement>('.wb-edit');
    if (!editor) return false;
    editor.focus({ preventScroll: true });
    if (caret !== null) restoreTextSelection(editor, caret);
    return document.activeElement === editor;
  };
}

/** Pressing anywhere but the bar while it is open: the way back into the text is off. */
const NO_WAY_BACK = (): boolean => false;

/** The find bar and its keys; mount once the board is ready. */
export function FindBar() {
  const controller = useMemo(() => createFindController(createBoardFindAdapter(subscribeBoardWords)), []);
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(false);
  const [seed, setSeed] = useState<FindSeed | null>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const openedFrom = useRef<HTMLElement | null>(null);
  const backToText = useRef<(() => boolean) | null>(null);
  const cameraAtOpen = useRef(useCamera.getState().camera);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => () => controller.dispose(), [controller]);

  const openBar = (replace = false): void => {
    if (findBlocked()) return;
    const active = document.activeElement;
    const fromBar = active?.closest(`[${FIND_BAR_ATTR}]`) != null;
    if (!fromBar) {
      const home = active instanceof HTMLElement && active !== document.body ? focusHome(active) : null;
      openedFrom.current = home instanceof HTMLElement ? home : null;
      backToText.current = returnToText(active);
      cameraAtOpen.current = useCamera.getState().camera;
    }
    const text = fromBar ? '' : selectedTextForFind(document);
    if (!openRef.current || replace) setExpanded(replace);
    if (!openRef.current || text !== '') {
      flushSync(() => {
        setSeed(text === '' ? null : { text });
        setOpen(true);
      });
    }
    const focusField = (): void => {
      fieldRef.current?.focus();
      fieldRef.current?.select();
    };
    focusField();
    requestAnimationFrame(() => {
      if (document.activeElement !== fieldRef.current) focusField();
    });
  };
  const openBarRef = useRef(openBar);
  openBarRef.current = openBar;

  useEffect(() => {
    requestFindBar = (replace) => openBarRef.current(replace);
    return () => {
      requestFindBar = null;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPress = (event: PointerEvent): void => {
      if (backToText.current === null) return;
      if (event.target instanceof Element && event.target.closest(`[${FIND_BAR_ATTR}]`) !== null) return;
      backToText.current = NO_WAY_BACK;
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, [open]);

  const close = (): void => {
    controller.clear();
    const from = openedFrom.current;
    const back = backToText.current;
    openedFrom.current = null;
    backToText.current = null;
    const moved = !sameCamera(useCamera.getState().camera, cameraAtOpen.current);
    let landed = false;
    if (!moved && back !== null) landed = back();
    else if (!moved && from?.isConnected) {
      from.focus({ preventScroll: true });
      landed = document.activeElement === from;
    }
    setOpen(false);
    if (!landed) focusBoardHome();
  };
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    const apple = isApplePlatform();
    const onKey = (event: KeyboardEvent): void => {
      if (isComposingKey(event) || event.defaultPrevented) return;
      const replace = isReplaceShortcut(event, apple);
      if (replace || isFindShortcut(event, apple)) {
        if (findBlocked()) return;
        event.preventDefault();
        event.stopPropagation();
        openBarRef.current(replace);
        return;
      }
      const direction = findStepDirection(event, apple);
      if (direction === undefined || !openRef.current || findBlocked()) return;
      const typing = isTypingTarget(event.target);
      if (!ownsFindStepChord(event, { selected: useSelection.getState().ids.length, editable: canEditBoard(), typing })) return;
      event.preventDefault();
      event.stopPropagation();
      controller.step(direction);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [controller]);

  if (!open) return null;
  return <FindBarCard expanded={expanded} toggle={() => setExpanded(!expanded)} controller={controller} fieldRef={fieldRef} seed={seed} onClose={() => closeRef.current()} />;
}

/** The card itself: field, counter, step and close buttons. */
function FindBarCard({ expanded, toggle, controller, fieldRef, seed, onClose }: { expanded: boolean; toggle: () => void; controller: FindController; fieldRef: RefObject<HTMLInputElement | null>; seed: FindSeed | null; onClose: () => void }) {
  const readStatus = useMemo(() => steadyFindStatus(controller.status), [controller]);
  const status = useSyncExternalStore(controller.subscribe, readStatus, readStatus);
  const [query, setQuery] = useState(seed?.text ?? '');
  useLayoutEffect(() => {
    if (seed === null) return;
    setQuery(seed.text);
    controller.setQuery(seed.text);
  }, [seed, controller]);
  const [matchCase, setMatchCase] = useState(false);
  const [currentPage, setCurrentPage] = useState(false);
  const [replacement, setReplacement] = useState('');
  const [report, setReport] = useState<{ message: string; saved: ReturnType<typeof useBoard.getState>['whole'] | null }>();
  const whole = useBoard((state) => state.whole);
  const multiple = boardPages(whole.content).length > 1;
  const replacementField = useRef<HTMLInputElement>(null);
  const disabled = status.searching || !status.total || !canEditBoard() || query !== status.query;
  const change = (all: boolean): void => {
    if (disabled) return;
    const result = controller.replace(replacement, all);
    if (!result) return;
    const { changed, skipped } = result;
    const done = changed ? (changed === 1 ? uiFormat`Replaced ${changed} match.` : uiFormat`Replaced ${changed} matches.`) : '';
    const left = skipped ? (skipped === 1 ? uiFormat`${skipped} match could not be changed.` : uiFormat`${skipped} matches could not be changed.`) : '';
    setReport({ message: [done, left].filter(Boolean).join(' '), saved: changed ? useBoard.getState().whole : null });
  };
  useLayoutEffect(() => {
    controller.configure({ matchCase, currentPage: currentPage && multiple });
    setReport(undefined);
  }, [controller, query, matchCase, currentPage, multiple]);
  const count = findCountText(status);
  const nothingFound = status.total === 0;
  const disabledTip = findStepDisabledTip(status);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    // The bar's keys are its own: none reach the board's shortcuts.
    event.stopPropagation();
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (event.key === 'Enter' && event.target === replacementField.current) {
      event.preventDefault();
      change(false);
    } else if (event.key === 'Enter' && event.target === fieldRef.current) {
      event.preventDefault();
      controller.step(event.shiftKey ? -1 : 1);
    }
  };

  return (
    <Card
      role="search"
      aria-label={FIND_IN_PAGE_LABEL}
      {...{ [FIND_BAR_ATTR]: '' }}
      className="wb-find-bar flex-col items-stretch p-[5px]"
      onKeyDown={onKeyDown}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <TipGroup>
        <div className="flex w-full items-center gap-0.5">
        <ToolButton size="md" tipSide="bottom" label={uiText("Find and replace")} aria-expanded={expanded} icon={expanded ? <ChevronDown /> : <ChevronRight />} onClick={toggle} />
        <input
          ref={fieldRef}
          type="text"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            if (!(event.nativeEvent as InputEvent).isComposing) controller.setQuery(event.target.value);
          }}
          onCompositionEnd={(event) => controller.setQuery(event.currentTarget.value)}
          placeholder={FIND_IN_PAGE_LABEL}
          aria-label={FIND_IN_PAGE_LABEL}
          autoComplete="off"
          spellCheck={false}
          maxLength={MAX_FIND_QUERY_CHARS}
          className="h-7 min-w-0 flex-1 rounded-[8px] bg-chrome-field px-2 text-[14px] text-chrome-fg outline-none ring-1 ring-inset ring-chrome-line placeholder:text-chrome-muted focus-visible:ring-2 focus-visible:ring-chrome-accent pointer-coarse:h-10"
        />
        <span role="status" aria-atomic="true" className="min-w-[3.5em] whitespace-nowrap text-end text-[12px] tabular-nums text-chrome-muted">
          <span aria-hidden="true">{count}</span>
          <span className="sr-only">{count === '' ? '' : findCountMessage(status.current, status.total, status.capped, status.place)}</span>
        </span>
        <ToolButton size="md" tipSide="bottom" label={PREVIOUS_MATCH_LABEL} tip={nothingFound ? (disabledTip ?? PREVIOUS_MATCH_LABEL) : PREVIOUS_MATCH_LABEL} icon={<ArrowUp />} aria-disabled={nothingFound} className="aria-disabled:opacity-40" onClick={() => !nothingFound && controller.step(-1)} />
        <ToolButton size="md" tipSide="bottom" label={NEXT_MATCH_LABEL} tip={nothingFound ? (disabledTip ?? NEXT_MATCH_LABEL) : NEXT_MATCH_LABEL} icon={<ArrowDown />} aria-disabled={nothingFound} className="aria-disabled:opacity-40" onClick={() => !nothingFound && controller.step(1)} />
        <ToolButton size="md" tipSide="bottom" label={CLOSE_FIND_BAR_LABEL} icon={<X />} onClick={onClose} />
        </div>
        {expanded && (
          <>
            <div className="flex w-full flex-wrap items-center gap-1">
              <input type="text" ref={replacementField} aria-label={uiText("Replace with")} placeholder={uiText("Replace with")} value={replacement}
                onChange={(event) => setReplacement(event.target.value)} autoComplete="off" spellCheck={false} maxLength={MAX_FIND_QUERY_CHARS}
                className="h-7 min-w-16 flex-1 rounded-[8px] bg-chrome-field px-2 text-[14px] text-chrome-fg outline-none ring-1 ring-inset ring-chrome-line placeholder:text-chrome-muted focus-visible:ring-2 focus-visible:ring-chrome-accent pointer-coarse:h-10" />
              <ChromeButton disabled={disabled} onClick={() => change(false)}>{uiText("Replace")}</ChromeButton>
              <ChromeButton disabled={disabled || status.capped} onClick={() => change(true)}>{uiText("Replace all")}</ChromeButton>
            </div>
            <div className="flex w-full flex-wrap items-center gap-1 text-[12px] text-chrome-muted">
              <ChromeButton className="aria-pressed:bg-chrome-field aria-pressed:text-chrome-accent aria-pressed:ring-1 aria-pressed:ring-chrome-accent" aria-pressed={matchCase} onClick={() => setMatchCase(!matchCase)}>
                <CaseSensitive aria-hidden="true" /> {uiText("Match case")}
              </ChromeButton>
              {multiple && <label className="ms-auto flex items-center gap-1">
                {uiText("Search in")}
                <select className="h-7 rounded-lg bg-chrome-field px-1 text-chrome-fg pointer-coarse:h-10" value={currentPage ? 'here' : 'all'} onChange={(event) => setCurrentPage(event.target.value === 'here')}>
                  <option value="here">{uiText("This page")}</option>
                  <option value="all">{uiText("All pages")}</option>
                </select>
              </label>}
            </div>
            <div className="flex w-full items-center gap-1 px-1 text-[12px] text-chrome-muted empty:hidden" role="status" aria-atomic="true">
              {report && <span className="flex-1">{report.message}</span>}
              {report?.saved === whole && <ChromeButton onClick={() => { undo(); setReport(undefined); fieldRef.current?.focus(); }}>{uiText("Undo")}</ChromeButton>}
            </div>
          </>
        )}
      </TipGroup>
    </Card>
  );
}
