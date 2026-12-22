import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { announce } from '@openartifactsai/editor-kit';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { Tabs, cn } from '@openartifactsai/ui';
import { useComments } from '../comments/comments.ts';
import { MODAL_DIALOG } from '../layers/press-away.ts';
import { useFilm } from '../stores/film.ts';
import { panelYields, pressedJustNow, timePresses } from './comments-yield.ts';
import { useUi } from '../stores/ui.ts';
import { givesWayTo, panelToggleAnnouncement, panelView } from './panel-view.ts';
import { panelContent, usePanels, type PanelEntry } from './registry.ts';
import { UndoMenu } from './UndoMenu.tsx';
import { useKeyFocus } from './key-focus.ts';
import { SHEET_OPENS_AT, clearedSheetHeight, sheetHeight, useKeyboardCover, useNarrowWindow } from './sheet.ts';
import { TWEAKS_PANEL } from '../tweaks/panel-id.ts';
import { CLOSE_PANEL, RESIZE_SHEET } from './words.ts';

/** Width of the compact inspector side panel, in pixels. */
export const SIDE_PANEL_WIDTH = 336;

const NO_PANELS: readonly PanelEntry[] = [];

/** The registered panels shown for this film, as a key that changes only when the list does. */
function useShownPanels(): readonly PanelEntry[] {
  const panels = usePanels((s) => s.panels);
  const shownIds = useFilm((film) =>
    panels
      .filter((entry) => entry.when === undefined || entry.when(film))
      .map((entry) => entry.id)
      .join('\u0000'),
  );
  if (shownIds === '') return NO_PANELS;
  const ids = shownIds.split('\u0000');
  return panels.filter((entry) => ids.includes(entry.id));
}

function CloseButton(): ReactElement {
  return <ToolButton label={CLOSE_PANEL} shortcut="Mod+\" tipSide="left" size="md" icon={<X />} onClick={() => useUi.getState().openPanel(null)} />;
}

/** The handle at the top of the sheet: dragged, or moved with the arrow keys, it makes the sheet taller or shorter. */
function SheetGrab({ height, onHeight }: { height: number; onHeight: (height: number) => void }): ReactElement {
  const start = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const from = event.clientY;
    const was = height;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const move = (moved: PointerEvent): void => onHeight(was + from - moved.clientY);
    const end = (): void => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', end);
      target.removeEventListener('pointercancel', end);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', end);
    target.addEventListener('pointercancel', end);
  };
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={RESIZE_SHEET}
      aria-valuenow={height}
      tabIndex={0}
      className="flex h-5 shrink-0 cursor-row-resize touch-none items-center justify-center outline-none focus-visible:ring-2 focus-visible:ring-chrome-focus"
      onPointerDown={start}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        onHeight(height + (event.key === 'ArrowUp' ? 40 : -40));
      }}
      data-video-sheet-grab=""
    >
      <span className="h-1 w-9 rounded-full bg-chrome-line" />
    </div>
  );
}

/**
 * Whether the focus is in `box` while an on-screen keyboard is up (a dialog over it leaves the answer as it was). On a
 * narrow window the focused control is kept in sight as the sheet gets shorter.
 */
function useClearsKeyboard(box: { current: HTMLElement | null }, keyboard: boolean, narrow: boolean): boolean {
  const [focusIn, setFocusIn] = useState(false);
  useEffect(() => {
    if (!keyboard) {
      setFocusIn(false);
      return;
    }
    const hear = (): void => {
      const active = document.activeElement;
      if (box.current === null || active === null || active === document.body || active.closest(MODAL_DIALOG) !== null) return;
      const inside = box.current.contains(active);
      setFocusIn(inside);
      if (inside && narrow) requestAnimationFrame(() => active.scrollIntoView({ block: 'nearest' }));
    };
    hear();
    document.addEventListener('focusin', hear);
    return () => document.removeEventListener('focusin', hear);
  }, [box, keyboard, narrow]);
  return keyboard && focusIn;
}

/** With Theme (or another tab) in front of Properties, a keyboard opening hands the focus to that tab. */
function FrontTabFocus({ box }: { box: { current: HTMLElement | null } }): null {
  useKeyFocus(() => box.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]') ?? null, false);
  return null;
}

function Frame({ id, title, children }: { id: string; title: string; children: ReactNode }): ReactElement {
  const listOpen = useComments((s) => s.listOpen);
  const narrow = useNarrowWindow();
  const cover = useKeyboardCover();
  const room = (typeof window === 'undefined' ? 800 : window.innerHeight) - cover;
  const [wanted, setWanted] = useState<number | null>(null);
  const box = useRef<HTMLElement>(null);
  const clears = useClearsKeyboard(box, cover > 0, narrow);
  const full = narrow ? sheetHeight(wanted ?? room * SHEET_OPENS_AT, room) : 0;
  const height = narrow && clears ? clearedSheetHeight(full, room) : full;
  const yields = panelYields(true, listOpen, narrow);
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (yields && active instanceof HTMLElement && box.current?.contains(active) === true) active.blur();
  }, [yields]);
  // One element either way, the handle in a slot of its own: the panel's contents are kept (and the focus in them)
  // when the window crosses the narrow width.
  return (
    <aside
      ref={box}
      hidden={yields}
      aria-label={title}
      className={cn(
        narrow
          ? 'fixed inset-x-0 z-40 flex flex-col rounded-t-xl border-t border-chrome-line bg-chrome shadow-lg'
          : 'flex shrink-0 flex-col border-l border-chrome-line bg-chrome',
        clears && '[&_:is(input,textarea)]:scroll-my-3',
      )}
      style={{ ...(narrow ? { bottom: cover, height } : { width: SIDE_PANEL_WIDTH }), ...(yields ? { display: 'none' } : {}) }}
      data-video-panel={id}
      data-video-panel-sheet={narrow ? '' : undefined}
      data-clears-keyboard={clears ? '' : undefined}
    >
      {narrow ? <SheetGrab height={height} onHeight={(next) => setWanted(sheetHeight(next, room))} /> : null}
      {id === TWEAKS_PANEL ? null : <FrontTabFocus box={box} />}
      {children}
    </aside>
  );
}

/**
 * The open registered panel beside the player. Properties and Theme are tabs of one panel, named in its head; Theme
 * is listed only while it has something to show, and gives way to Properties when it finds it has nothing.
 */
export function SidePanel(): ReactElement | null {
  const open = useUi((s) => s.panel);
  const content = usePanels((s) => s.content);
  const has = (id: string) => panelContent(content, id);
  const view = panelView(open, useShownPanels(), has);
  const yieldTo = givesWayTo(open, view, has);
  const title = view === null ? null : view.kind === 'single' ? view.panel.label : view.title;
  const shownTitle = useRef<string | null>(null);
  const opened = view !== null;
  const wasOpened = useRef(false);
  useEffect(() => timePresses(), []);
  // Opened by a press while the comments list shows: the list goes.
  useLayoutEffect(() => {
    const comments = useComments.getState();
    if (opened && !wasOpened.current && comments.listOpen && pressedJustNow()) comments.setListOpen(false);
    wasOpened.current = opened;
  }, [opened]);
  useEffect(() => {
    const message = panelToggleAnnouncement(shownTitle.current, title);
    shownTitle.current = title;
    if (message !== null) announce(message);
  }, [title]);
  useEffect(() => {
    if (yieldTo !== null) useUi.getState().openPanel(yieldTo);
  }, [yieldTo]);
  if (view === null) return null;
  if (view.kind === 'single') {
    return (
      <Frame id={view.panel.id} title={view.panel.label}>
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-chrome-line pr-2 pl-4" data-video-panel-head="">
          <h2 className="min-w-0 flex-1 truncate text-[13px] font-medium">{view.panel.label}</h2>
          <UndoMenu />
          <CloseButton />
        </header>
        <div className="min-h-0 flex-1 overflow-auto">{view.panel.render()}</div>
      </Frame>
    );
  }
  return (
    <Frame id={view.active.id} title={view.title}>
      <Tabs
        className="min-h-0 flex-1"
        label={view.title}
        value={view.active.id}
        onChange={(id) => useUi.getState().openPanel(id)}
        trailing={
          <>
            <UndoMenu />
            <CloseButton />
          </>
        }
        items={view.tabs.map((tab) => ({
          value: tab.id,
          label: tab.label,
          keepMounted: tab.keepMounted,
          content: tab.id === view.active.id || tab.keepMounted === true ? tab.render() : null,
        }))}
      />
      {view.out
        .filter((entry) => entry.keepMounted === true)
        .map((entry) => (
          <div key={entry.id} hidden>
            {entry.render()}
          </div>
        ))}
    </Frame>
  );
}
