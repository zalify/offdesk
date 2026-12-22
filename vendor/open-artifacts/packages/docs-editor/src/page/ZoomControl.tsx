/**
 * The zoom menu in the page's top right card: the zoom with − and + beside it, Fit to width and 100%, whether the zoom
 * keys are the page's or the browser's, Undo and Redo while the text can be edited, Find and replace, and the keyboard
 * shortcuts. While the menu is on the page and the keys are the page's, ⌘= ⌘- ⌘0 zoom the page.
 */
import { announce } from '@openartifactsai/editor-kit';
import { ChromeButton, ChromeMenu, ChromeMenuIconItem, ChromeMenuItem, ChromeMenuSeparator, MOD, SHIFT } from '@openartifactsai/editor-kit/react';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import { undoDepth, redoDepth } from 'prosemirror-history';
import { redo, undo } from '../editor/edit-history.ts';
import { type ReactNode, useEffect, useId } from 'react';
import { maybeSession } from '../app/session.ts';
import { useDisplay, useDocs } from '../app/store.ts';
import { useFootShown } from '../chrome/FootBar.tsx';
import { Slot } from '../chrome/Slot.tsx';
import { runOnEditor, useEditor } from '../editor/format.ts';
import { suggestionHistory } from '../suggest/in-doc.ts';
import { useProposedEdits } from '../suggest/mode.ts';
import { useSuggest } from '../suggest/store.ts';
import { openFind } from '../find/controller.ts';
import { writeDisplay } from './display.ts';
import { WideTip } from './WideTip.tsx';
import { toggleShortcuts } from '../topbar/ShortcutsDialog.tsx';
import { type Zoom, setZoom, setZoomKeysLeft, useZoom, zoomBy, zoomKeyOf, zoomLabel, zoomPercent, zoomStep } from './zoom.ts';

const coarse = (): boolean => globalThis.matchMedia?.('(pointer: coarse)').matches === true;

function pick(zoom: Zoom): void {
  setZoom(zoom);
  const { fit } = useZoom.getState();
  announce(zoomLabel(zoom, fit));
}

/** ⌘= ⌘- ⌘0 zoom the page while `on`; a press at an end says where the zoom is. */
function useZoomKeys(on: boolean): void {
  useEffect(() => {
    if (!on) return;
    const onKey = (event: KeyboardEvent) => {
      const inDialog = event.target instanceof Element && event.target.closest('[aria-modal="true"]') !== null;
      if (event.defaultPrevented || inDialog) return;
      const { zoom, fit } = useZoom.getState();
      const direction = zoomKeyOf(event, zoomPercent(zoom, fit));
      if (!direction) return;
      event.preventDefault();
      const next = zoomBy(direction);
      if (next !== undefined || !event.repeat) announce(`${next ?? zoomPercent(zoom, fit)}%`);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on]);
}

function ZoomRow(): ReactNode {
  const labelId = useId();
  const readoutId = useId();
  const zoom = useZoom(state => state.zoom);
  const fit = useZoom(state => state.fit);
  const keys = !useZoom(state => state.keysLeft) && !coarse();
  const percent = zoomPercent(zoom, fit);
  const step = (direction: 'in' | 'out') => {
    const next = zoomStep(percent, direction);
    return (
      <ChromeMenuIconItem
        label={direction === 'in' ? 'Zoom in' : 'Zoom out'}
        shortcut={keys ? `${MOD}${direction === 'in' ? '+' : '−'}` : undefined}
        keyShortcuts={keys ? (direction === 'in' ? 'Meta+= Control+=' : 'Meta+- Control+-') : undefined}
        describedBy={readoutId}
        disabled={next === undefined}
        testId={`doc-zoom-${direction}`}
        onSelect={() => {
          if (next === undefined) return;
          setZoom(next);
          announce(`${next}%`);
        }}
      >
        {direction === 'in' ? <Plus className="size-4" strokeWidth={1.75} /> : <Minus className="size-4" strokeWidth={1.75} />}
      </ChromeMenuIconItem>
    );
  };
  return (
    <div className="flex h-8 items-center justify-between gap-4 ps-2.5">
      <span id={labelId}>Zoom</span>
      <div role="group" aria-labelledby={labelId} className="flex items-center">
        {step('out')}
        <span id={readoutId} className="inline-flex min-w-[4ch] justify-center px-1 tabular-nums" data-testid="doc-zoom-now">
          {zoomLabel(zoom, fit)}
        </span>
        {step('in')}
      </div>
    </div>
  );
}

/** "Make page wide", for everyone: the page at its default width, or wide. */
function PageWidthRow(): ReactNode {
  const wide = useDisplay().pageWidth === 'wide';
  return (
    <>
      <ChromeMenuSeparator />
      <ChromeMenuItem
        checked={wide}
        checkAt="end"
        description="Changes it for everyone"
        onSelect={() => {
          announce(wide ? 'Page is at default width' : 'Page is wide');
          void writeDisplay('pageWidth', wide ? 'default' : 'wide');
        }}
      >
        Make page wide
      </ChromeMenuItem>
    </>
  );
}

/** Undo and Redo, said why when there is nothing to take back. */
function UndoRows(): ReactNode {
  const state = useEditor(hold => hold.state);
  const suggesting = useProposedEdits();
  const busy = useSuggest(value => value.busy);
  useSuggest(value => value.last);
  const canUndo = !!state && !busy && (suggestionHistory(state, false, true) || (!suggesting && undoDepth(state) > 0));
  const canRedo = !!state && !busy && (suggestionHistory(state, true, true) || (!suggesting && redoDepth(state) > 0));
  const replay = (again: boolean) => runOnEditor((current, dispatch) =>
    suggestionHistory(current, again) || (!suggesting && (again ? redo : undo)(current, dispatch)),
  );
  return (
    <>
      <ChromeMenuSeparator />
      <ChromeMenuItem
        disabled={!canUndo}
        reason={canUndo ? undefined : 'Nothing to undo yet'}
        shortcut={`${MOD}Z`}
        onSelect={() => replay(false)}
      >
        Undo
      </ChromeMenuItem>
      <ChromeMenuItem disabled={!canRedo} reason={canRedo ? undefined : 'Nothing to redo'} shortcut={`${SHIFT}${MOD}Z`} onSelect={() => replay(true)}>
        Redo
      </ChromeMenuItem>
    </>
  );
}

export function ZoomControl(): ReactNode {
  const ready = useDocs(state => state.phase.kind === 'ready');
  const zoom = useZoom(state => state.zoom);
  const fit = useZoom(state => state.fit);
  const keysLeft = useZoom(state => state.keysLeft);
  const canEdit = !!maybeSession()?.canEdit;
  const foot = useFootShown();
  const hasView = useEditor(hold => !!hold.view);
  const editing = useEditor(hold => !!hold.view?.editable) && canEdit;
  useZoomKeys(ready && !keysLeft && !coarse());
  if (!ready) return null;
  const label = zoomLabel(zoom, fit);
  const trigger = (
    <ChromeButton aria-label={`Zoom, ${label}`} className="gap-1 px-2 tabular-nums data-[popup-open]:bg-chrome-hover" data-testid="doc-zoom">
      <span>{label}</span>
      <ChevronDown className="size-3.5 opacity-60" strokeWidth={1.75} />
    </ChromeButton>
  );
  return (
    <>
      <WideTip editable={canEdit} />
      <ChromeMenu trigger={trigger} tip={{ label: 'Zoom' }} align="end">
        <ZoomRow />
        <ChromeMenuSeparator />
        <ChromeMenuItem onSelect={() => pick('fit')}>Fit to width</ChromeMenuItem>
        <ChromeMenuItem checked={zoom === 100} checkAt="end" shortcut={keysLeft || coarse() ? undefined : `${MOD}0`} onSelect={() => pick(100)}>
          100%
        </ChromeMenuItem>
        <ChromeMenuSeparator />
        <ChromeMenuItem checked={keysLeft} checkAt="end" onSelect={() => setZoomKeysLeft(!keysLeft)}>
          Zoom shortcuts enlarge everything
        </ChromeMenuItem>
        {canEdit ? <PageWidthRow /> : null}
        {editing ? <UndoRows /> : null}
        <ChromeMenuSeparator />
        <ChromeMenuItem shortcut={`${MOD}F`} onSelect={() => setTimeout(() => openFind('replace'), 0)}>
          Find and replace
        </ChromeMenuItem>
        {coarse() ? null : (
          <ChromeMenuItem shortcut={`${MOD}/`} onSelect={() => setTimeout(toggleShortcuts, 0)}>
            Keyboard shortcuts
          </ChromeMenuItem>
        )}
        {!foot || !hasView ? <Slot name="more" /> : null}
      </ChromeMenu>
    </>
  );
}
