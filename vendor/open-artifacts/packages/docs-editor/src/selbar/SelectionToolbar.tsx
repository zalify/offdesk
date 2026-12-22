/**
 * The bar over a text selection. Writers get formatting followed by Comment and React. Without formatting the
 * separate Copy link action takes the place of Link options. It hides for a picture or cells, while text is
 * composed or a selection is being drawn, and while the link box is open.
 */
import { Card, ChromeDivider, ChromePopover, ToolButton } from '@openartifactsai/editor-kit/react';
import { ChevronLeft, ChevronRight, Ellipsis } from 'lucide-react';
import type { EditorState } from 'prosemirror-state';
import { TextSelection } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { type MouseEvent, type ReactElement, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMedia } from '../app/media.ts';
import { type SelectionAction, type SelectionActionKey, useSelectionActions } from '../app/selection-actions.ts';
import { useDocs } from '../app/store.ts';
import { cellSelected, indent, outdent, selectedMedia } from '../editor/commands.ts';
import { readFormat, useEditor } from '../editor/format.ts';
import { PhoneWritingMenu } from '../writing/Tools.tsx';
import { schema } from '../editor/schema.ts';
import { formatChord } from './chords.ts';
import { formatControls, type MenuHold } from './FormatControls.tsx';
import { openRightPanel, useThemeUi } from '../theme/store.ts';
import { useLinkPop } from './links.ts';
import { ToolbarIcon } from './ToolbarIcon.tsx';
import { useLayerPlacement } from './use-placement.ts';
import { useSelbarSignals } from './watch.ts';

const ACTION_ORDER: readonly SelectionActionKey[] = ['comment', 'react', 'copyLink'];

function touchesListItem(state: EditorState): boolean {
  let found = false;
  state.doc.nodesBetween(state.selection.from, state.selection.to, node => {
    if (found) return false;
    if (node.type === schema.nodes.listItem) found = true;
    return !found;
  });
  return found;
}

/** Re-renders when the page's selection moves (a reader's selection is not dispatched until the view sees it). */
function useDomSelectionTick(): number {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let frame = 0;
    const changed = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          setTick(value => value + 1);
        });
    };
    document.addEventListener('selectionchange', changed);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', changed);
    };
  }, []);
  return tick;
}

/** A reader's selection counts only while the page still shows it in the text. */
function readerSelectionShown(view: EditorView): boolean {
  const selection = document.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return false;
  return view.dom.contains(selection.anchorNode) && view.dom.contains(selection.focusNode);
}

export function SelectionToolbar(): ReactNode {
  const view = useEditor(state => state.view);
  const state = useEditor(state => state.state);
  const focused = useEditor(state => state.focused);
  const writable = useDocs(state => state.writable);
  const composing = useSelbarSignals(state => state.composing);
  const dragging = useSelbarSignals(state => state.dragging);
  const linkOpen = useLinkPop(state => state.pop !== null);
  const actions = useSelectionActions(state => state.actions);
  const domTick = useDomSelectionTick();
  const [menus, setMenus] = useState<ReadonlySet<string>>(new Set());
  const [barFocused, setBarFocused] = useState(false);

  const onMenu = useCallback((name: string, open: boolean) => {
    setMenus(before => {
      if (before.has(name) === open) return before;
      const next = new Set(before);
      if (open) next.add(name);
      else next.delete(name);
      return next;
    });
  }, []);

  // Opening the link box from More unmounts both controls before the popup can report its close.
  useEffect(() => {
    if (linkOpen || state?.selection.empty) {
      setMenus(before => before.size ? new Set() : before);
      setBarFocused(false);
    }
  }, [linkOpen, state?.selection.empty]);

  if (!view || !state) return null;
  const selection = state.selection;
  const held = menus.size > 0 || barFocused;
  const textSelected = selection instanceof TextSelection && !selection.empty && !selectedMedia(state) && !cellSelected(state);
  const inSight = view.editable ? focused || held : held || readerSelectionShown(view);
  const visible = textSelected && inSight && !composing && !view.composing && !(dragging && !held) && !linkOpen;
  if (!visible) return null;
  const formatting = writable && view.editable && !selection.$from.parent.type.spec.code && !selection.$to.parent.type.spec.code;
  const offered = ACTION_ORDER.flatMap(key => {
    if (formatting && key === 'copyLink') return [];
    const action = actions[key];
    return action && action.available() ? [{ key, action }] : [];
  });
  if (!formatting && offered.length === 0) return null;
  return (
    <SelectionBar
      view={view}
      state={state}
      offered={offered}
      formatting={formatting}
      menuOpen={menus.size > 0}
      onMenu={onMenu}
      onFocusChange={setBarFocused}
      tick={domTick}
    />
  );
}

interface SelectionBarProps {
  view: EditorView;
  state: EditorState;
  offered: ReadonlyArray<{ key: SelectionActionKey; action: SelectionAction }>;
  formatting: boolean;
  menuOpen: boolean;
  onMenu(name: string, open: boolean): void;
  onFocusChange(focused: boolean): void;
  tick: number;
}

/** Keep a split button together and never start or end a row with a divider. */
function row(items: Array<ReactElement | null>): ReactNode {
  return items.map((item, i) => item ?? (i > 0 && i < items.length - 1 ? <ChromeDivider key={i} className="!h-3.5" /> : null));
}

function SelectionBar({ view, state, offered, formatting, menuOpen, onMenu, onFocusChange, tick }: SelectionBarProps): ReactNode {
  const bar = useRef<HTMLDivElement>(null);
  const touch = useMedia('(pointer: coarse)');
  const formatPanelOpen = useThemeUi(s => s.panel === 'format');
  const [overflow, setOverflow] = useState<{ key: string; limit: number } | null>(null);
  const [scrollState, setScrollState] = useState<{ left: boolean; right: boolean }>({ left: false, right: false });
  const { from, to } = state.selection;
  const range = useMemo(() => ({ from, to }), [from, to]);
  const placement = useLayerPlacement(view, range, bar, `${state.doc.content.size}:${tick}:${formatting}:${offered.length}:${overflow?.limit}`, 'toolbar');
  const side = placement?.below ? 'bottom' : 'top';
  const hold: MenuHold = { onMenu, side };
  const format = readFormat(state);
  const inList = formatting && touchesListItem(state);

  const syncScroll = useCallback(() => {
    const node = bar.current;
    if (!node) return;
    const left = node.scrollLeft > 2;
    const right = node.scrollLeft + node.clientWidth < node.scrollWidth - 2;
    setScrollState(prev => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  // Keep the selection: a press on the bar must not move the cursor out of the text.
  const keepSelection = (event: MouseEvent) => {
    if (!(event.target as Element).closest('input, textarea')) event.preventDefault();
  };

  const controls = formatting ? formatControls({ format, hold, inList, canIndent: indent(state), canOutdent: outdent(state) }) : [];
  if (formatting) {
    controls.push(
      <ToolButton
        key="format-panel"
        size="md"
        tipSide={side}
        label="Format"
        pressed={formatPanelOpen}
        data-testid="selbar-format"
        icon={<span className="text-[12px] font-semibold leading-none tracking-tight">Aa</span>}
        onClick={() => openRightPanel('format')}
      />,
    );
  }
  if (formatting && offered.length) controls.push(null);
  for (const { key, action } of offered) {
    const Icon = action.icon;
    controls.push(
      <ToolButton
        key={key}
        size="md"
        tipSide={side}
        label={action.label}
        shortcut={action.shortcut ? formatChord(action.shortcut) : undefined}
        icon={key === 'comment' ? <ToolbarIcon name="comment" /> : <Icon className="stroke-[1.5]" />}
        onClick={() => {
          if (bar.current) action.run(bar.current);
        }}
      />,
    );
  }

  // Measure the full row before paint. A touch user scrolls the strip instead. Keep an open menu's anchor mounted.
  const rowKey = `${placement?.maxWidth}:${format.block}:${from}:${to}:${controls.length}`;
  const limit = overflow && (menuOpen || (!touch && overflow.key === rowKey)) ? overflow.limit : Infinity;
  useLayoutEffect(() => {
    const node = bar.current;
    if (!node || menuOpen || limit !== Infinity) return;
    if (touch) {
      syncScroll();
      if (overflow) setOverflow(null);
      return;
    }
    if (node.scrollWidth <= node.clientWidth) {
      if (overflow) setOverflow(null);
      return;
    }
    // Reserve 28px for More, a 2px gap and the card's 4px end padding.
    const end = node.clientWidth - 34;
    const cut = [...node.children].findIndex(child => child instanceof HTMLElement && child.offsetLeft + child.offsetWidth > end);
    if (cut > 0) setOverflow({ key: rowKey, limit: cut });
  });

  const scrollBy = (delta: number) => {
    bar.current?.scrollBy({ left: delta, behavior: 'smooth' });
  };

  return (
    <Card
      ref={bar}
      role="toolbar"
      aria-label="Formatting"
      data-selbar=""
      className="absolute z-30 w-max !gap-0.5 overflow-x-auto p-1 [scrollbar-width:none]"
      style={{ left: placement?.left ?? 0, top: placement?.top ?? 0, maxWidth: placement?.maxWidth, visibility: placement ? 'visible' : 'hidden' }}
      onMouseDown={keepSelection}
      onScroll={touch ? syncScroll : undefined}
      onFocus={() => onFocusChange(true)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onFocusChange(false);
      }}
    >
      {touch && scrollState.left ? (
        <ToolButton size="md" tipSide={side} label="Scroll toolbar left" icon={<ChevronLeft className="size-4" />} onClick={() => scrollBy(-160)} />
      ) : null}
      {formatting && <PhoneWritingMenu hold={hold} />}
      {row(controls.slice(0, limit))}
      {touch && scrollState.right ? (
        <ToolButton size="md" tipSide={side} label="Scroll toolbar right" icon={<ChevronRight className="size-4" />} onClick={() => scrollBy(160)} />
      ) : null}
      {limit < controls.length && (
        <ChromePopover
          trigger={<ToolButton size="md" label="More formatting" icon={<Ellipsis />} tipSide={side} />}
          side={side}
          align="end"
          label="More formatting"
          mark="data-selbar-more"
          onOpenChange={open => onMenu('more', open)}
          popupBase="flex max-w-[calc(100vw-16px)] items-center gap-0.5 overflow-x-auto rounded-[12px] bg-chrome p-1 text-chrome-fg outline-none [scrollbar-width:none]"
        >
          {row(controls.slice(limit))}
        </ChromePopover>
      )}
    </Card>
  );
}
