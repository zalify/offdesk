/**
 * The selection pill: over selected text (or a picked piece), "Ask the
 * agent", Edit (when the text is one editable run of words) and "See where
 * this comes from" (when the text shows source data). Escape dismisses it for
 * that selection; Tab walks its buttons from where focus was and back, and
 * the arrow keys, Home and End move between them.
 * Touch and pen keep native text selection. A tap on a chart can still show its actions.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Database, Link2, MessageSquarePlus, MessagesSquare, Pencil } from 'lucide-react';
import { Card, ChromeButton, ChromeDivider } from '@openartifactsai/editor-kit/react';
import { isComposingKey } from '@openartifactsai/ui/keys';
import { ASK_AGENT_LABEL } from '../drafts/words.ts';
import { intersectsVertically, type Box } from '../edit/geometry.ts';
import { EDIT_PILL_LABEL, EDIT_PILL_TITLE, SELECTION_ACTIONS, SOURCE_INSPECT_LABEL } from '../edit/labels.ts';
import { hasOpenOverlay } from '../edit/marks.tsx';
import { getToolbarKeyTarget } from '@openartifactsai/editor-kit';
import { findWordsRange, getScrollContainer, getViewportRoom } from '../edit/pieces.ts';
import {
  describeElementPoint,
  describeElementSelection,
  describeRangePoint,
  describeRangeSelection,
  getDashboardTextSelection,
  type ElementSelection,
  type SelectionPoint,
} from '../page/selection.ts';
import { commentHere, pageComments, useComments } from '../app/comments.ts';
import { chartHit, copyChartLink, type ChartHit } from './charts.ts';
import { selectionCells } from './prompt.ts';
import { useCanReachAgent } from './ask.ts';
import { ASK_PILL_GAP, ASK_PILL_MARGIN, ASK_PILL_SELECTOR, SELECTION_UPDATE_DELAY_MS, positionSelectionPill, settleWordsTop, type PillGeometry } from './place.ts';

/** Opens what the selected text shows from its sources, or null when it shows none. */
export type RangeDataReader = (range: Range) => (() => void) | null;

export interface AskPillProps {
  root: HTMLElement;
  /** Hide the pill (comments on, edit mode on, a dialog open…). */
  off: boolean;
  /** The picked piece's id (null when none): a new one shows the pill again after Escape. */
  picked?: number | null;
  /** Bumped when the same piece is picked again. */
  picks?: number;
  pickedAt?: () => Element | null;
  onAsk: (selection: ElementSelection) => void;
  /** Edit mode on the selected words; null (or left out) shows no Edit. */
  onEdit?: (() => void) | null;
  dataAt?: RangeDataReader;
  /** Where the selection is, for presence; null when nothing is selected. */
  onPoint?: (point: SelectionPoint | null) => void;
}

interface PillAnchor extends PillGeometry {
  pick(): ElementSelection | null;
  data: (() => void) | null;
  edit: boolean;
  element: Element;
  link?: string;
}

const noPicked = (): Element | null => null;
const noData: RangeDataReader = () => null;

function firstVisibleRect(target: Element | Range): DOMRect {
  return [...target.getClientRects()].find((rect) => rect.width > 0) ?? target.getBoundingClientRect();
}

function isUnoccluded(element: Element, x: number, y: number): boolean {
  const top = document.elementFromPoint(x, y);
  return top === null || top.closest(ASK_PILL_SELECTOR) !== null || element.contains(top) || top.contains(element);
}

function rangeAnchor(root: Element, room: Box, dataAt: RangeDataReader, canEdit: boolean): PillAnchor | null {
  const range = getDashboardTextSelection(root);
  if (range === null) return null;
  const first = firstVisibleRect(range);
  if (!intersectsVertically(first, room)) return null;
  return {
    element: range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement ?? root,
    anchor: first,
    under: range.getBoundingClientRect().bottom + ASK_PILL_GAP,
    room,
    words: { text: range.toString(), top: first.top },
    pick: () => describeRangeSelection(range, root),
    data: dataAt(range),
    edit: canEdit && findWordsRange(range, root) !== null,
  };
}

function markAnchor(root: Element, room: Box, element: Element | null): PillAnchor | null {
  if (element === null) return null;
  const bounds = element.getBoundingClientRect();
  if (!intersectsVertically(bounds, room)) return null;
  const left = Math.max(bounds.left, room.left);
  const right = Math.min(bounds.right, room.left + room.width);
  if (!isUnoccluded(element, (left + right) / 2, Math.max(bounds.top, room.top))) return null;
  return {
    element,
    anchor: bounds,
    under: bounds.bottom + ASK_PILL_GAP,
    room,
    words: null,
    pick: () => (element.isConnected ? describeElementSelection(element, root) : null),
    data: null,
    edit: false,
  };
}

export function AskPill({ root, off, picked = null, picks = 0, pickedAt = noPicked, onAsk, onEdit = null, dataAt = noData, onPoint }: AskPillProps): ReactNode {
  const [anchor, setAnchor] = useState<PillAnchor | null>(null);
  const [placed, setPlaced] = useState<'above' | 'below'>('above');
  const pillRef = useRef<HTMLDivElement | null>(null);
  const canAsk = useCanReachAgent();
  const commentsAvailable = useComments((state) => state.available && !state.draft);
  const canComment = commentsAvailable && pageComments.canComment();
  const chart = useRef<ChartHit | null>(null);
  const canEdit = anchor?.edit === true && onEdit !== null;
  const visible = anchor !== null && (canAsk || anchor.data !== null || canEdit || canComment || anchor.link) ? anchor : null;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const anchorRef = useRef(anchor);
  anchorRef.current = anchor;
  const optionsRef = useRef({ picked, pickedAt, off, dataAt, canEdit: onEdit !== null });
  optionsRef.current = { picked, pickedAt, off, dataAt, canEdit: onEdit !== null };
  const dismissedRef = useRef<{ words: string | null; picked: number | null }>({ words: null, picked: null });
  const pointerRef = useRef({ down: false, byTouch: false });
  // The same selection keeps the side its pill took, so the pill doesn't flip while it still fits there.
  const lastSideRef = useRef<{ on: string | number; side: 'above' | 'below' } | null>(null);

  const update = useCallback((): void => {
    const options = optionsRef.current;
    if (options.off) {
      chart.current = null;
      setAnchor(null);
      return;
    }
    const room = getViewportRoom(getScrollContainer(root));
    const range = pointerRef.current.byTouch ? null : rangeAnchor(root, room, options.dataAt, options.canEdit);
    if (range !== null && range.words !== null && range.words.text !== dismissedRef.current.words) {
      const words = settleWordsTop(anchorRef.current?.words ?? null, range.words);
      if (words !== null) {
        chart.current = null;
        setAnchor({ ...range, words });
        return;
      }
      dismissedRef.current.words = range.words.text;
    }
    const active = chart.current;
    if (active && options.picked === null && root.contains(active.frame) && active.frame.contains(active.hit) && active.frame.getClientRects().length > 0) {
      const base = markAnchor(root, room, active.frame);
      setAnchor(base && {
        ...base, pick: active.read, data: active.openSource, element: active.hit,
        ...(active.id ? { link: active.id } : {}),
      });
      return;
    }
    chart.current = null;
    setAnchor(options.picked === null || options.picked === dismissedRef.current.picked ? null : markAnchor(root, room, options.pickedAt()));
  }, [root]);

  const reportPoint = useCallback((): void => {
    if (onPoint === undefined) return;
    const { off: hidden, picked: pickedId, pickedAt: at } = optionsRef.current;
    if (!hidden && chart.current) return onPoint(chart.current.location);
    const range = hidden || pointerRef.current.byTouch ? null : getDashboardTextSelection(root);
    const element = hidden || pickedId === null ? null : at();
    onPoint((range === null ? null : describeRangePoint(range, root)) ?? (element?.isConnected === true ? describeElementPoint(element, root) : null));
  }, [root, onPoint]);

  useEffect(() => {
    dismissedRef.current.picked = null;
    update();
    reportPoint();
  }, [update, reportPoint, picked, picks, off]);

  const focusBackRef = useRef<Element | null>(null);
  const shown = visible !== null && !off;
  const returnSource = useCallback((): Element | null => {
    const current = visibleRef.current;
    if (current === null) return null;
    return current.words === null ? chart.current?.frame ?? optionsRef.current.pickedAt() : focusBackRef.current;
  }, []);
  const returnTarget = useCallback((): HTMLElement | SVGElement | null => {
    const target = returnSource();
    return (target instanceof HTMLElement || target instanceof SVGElement) &&
      target !== document.body &&
      target.isConnected &&
      pillRef.current?.contains(document.activeElement) === true
      ? target
      : null;
  }, [returnSource]);
  const selectedText = shown && visible.words !== null ? visible.words.text : null;

  useEffect(() => {
    if (selectedText !== null && pillRef.current?.contains(document.activeElement) !== true) focusBackRef.current = document.activeElement;
  }, [selectedText]);

  useEffect(() => {
    let settle: ReturnType<typeof setTimeout> | undefined;
    let point: ReturnType<typeof setTimeout> | undefined;
    let frame = 0;
    const both = (): void => {
      update();
      reportPoint();
    };
    let press: { x: number; y: number; previous: Element | null } | null = null;
    const onPointerDown = (event: PointerEvent): void => {
      press = null;
      if (event.target instanceof Node && pillRef.current?.contains(event.target)) return;
      if (event.isPrimary && event.button === 0 && event.target instanceof Element && root.contains(event.target))
        press = { x: event.clientX, y: event.clientY, previous: chart.current?.frame ?? null };
      if (chart.current) {
        chart.current = null;
        both();
      }
      pointerRef.current = { down: true, byTouch: event.pointerType === 'touch' || event.pointerType === 'pen' };
    };
    const onClick = (event: MouseEvent): void => {
      const start = press;
      press = null;
      const { off: hidden, picked: pickedId } = optionsRef.current;
      if (!start || hidden || pickedId !== null || event.defaultPrevented || event.button || !event.detail || !(event.target instanceof Element)) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) return;
      if (!document.getSelection()?.isCollapsed || hasOpenOverlay()) return;
      const hit = chartHit(event.target, root);
      if (!hit || start.previous === hit.frame) return;
      chart.current = hit;
      both();
    };
    const onMouseUp = (): void => {
      pointerRef.current.down = false;
      both();
    };
    const onSelectionChange = (): void => {
      dismissedRef.current.words = null;
      setAnchor((current) => (current === null || current.words === null ? current : null));
      clearTimeout(settle);
      if (!pointerRef.current.down) settle = setTimeout(both, SELECTION_UPDATE_DELAY_MS);
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || isComposingKey(event) || event.defaultPrevented || hasOpenOverlay()) return;
      const current = visibleRef.current;
      if (!current) return;
      returnTarget()?.focus();
      if (chart.current) {
        event.preventDefault();
        chart.current = null;
        both();
        return;
      }
      if (current.words === null) return;
      event.preventDefault();
      dismissedRef.current.words = current.words.text;
      setAnchor(null);
    };
    const resizes = new ResizeObserver(update);
    resizes.observe(root);
    const mutations = new MutationObserver(() => {
      if (frame !== 0) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
        clearTimeout(point);
        point = setTimeout(reportPoint, SELECTION_UPDATE_DELAY_MS);
      });
    });
    mutations.observe(root, { subtree: true, attributes: true, childList: true });
    const listeners = new AbortController();
    const { signal } = listeners;
    const capture = { capture: true, signal };
    window.addEventListener('pointerdown', onPointerDown, capture);
    window.addEventListener('pointercancel', () => {
      press = null;
      onMouseUp();
    }, capture);
    window.addEventListener('mouseup', onMouseUp, capture);
    window.addEventListener('click', onClick, { signal });
    window.addEventListener('scroll', update, capture);
    window.addEventListener('keydown', onKeyDown, capture);
    document.addEventListener('selectionchange', onSelectionChange, { signal });
    return () => {
      clearTimeout(settle);
      clearTimeout(point);
      cancelAnimationFrame(frame);
      resizes.disconnect();
      mutations.disconnect();
      listeners.abort();
    };
  }, [root, update, reportPoint, returnTarget]);

  useEffect(() => {
    if (!shown) return;
    let enteredByTab = false;
    const onFocusOut = (event: FocusEvent): void => {
      const pill = pillRef.current;
      if (pill !== null && event.target instanceof Node && pill.contains(event.target) && !(event.relatedTarget instanceof Node && pill.contains(event.relatedTarget)))
        enteredByTab = false;
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab' || isComposingKey(event) || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
      const buttons = [...(pillRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
      const active = document.activeElement;
      const index = buttons.findIndex((button) => button === active);
      if (index === -1) {
        const first = buttons[0];
        if (event.shiftKey || first === undefined || !(active === returnSource() || active === null || active === document.body)) return;
        event.preventDefault();
        enteredByTab = true;
        first.focus();
        return;
      }
      const next = buttons[index + (event.shiftKey ? -1 : 1)];
      if (next !== undefined) {
        event.preventDefault();
        next.focus();
        return;
      }
      const back = enteredByTab ? returnTarget() : null;
      if (back === null) return;
      back.focus();
      if (event.shiftKey && document.activeElement === back) event.preventDefault();
    };
    window.addEventListener('focusout', onFocusOut, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('focusout', onFocusOut, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [shown, returnSource, returnTarget]);

  useLayoutEffect(() => {
    const pill = pillRef.current;
    if (visible === null) lastSideRef.current = null;
    if (pill === null || visible === null) return;
    const on = visible.words?.text ?? picks;
    const kept = lastSideRef.current?.on === on ? lastSideRef.current.side : undefined;
    // Wrap translated actions before measuring so the whole row fits next to an open panel.
    pill.style.maxWidth = `${Math.max(0, visible.room.width - 2 * ASK_PILL_MARGIN)}px`;
    const place = positionSelectionPill(visible, pill.offsetWidth, pill.offsetHeight, kept);
    lastSideRef.current = { on, side: place.placed };
    pill.style.left = `${place.left}px`;
    pill.style.top = `${place.top}px`;
    setPlaced(place.placed);
  }, [visible, canAsk, canComment, picks]);

  // Arrow keys, Home and End move focus among the pill's buttons once one of them has it.
  useEffect(() => {
    const moveFocus = (event: KeyboardEvent): void => {
      if (isComposingKey(event) || event.defaultPrevented || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
      const pillButtons = [...(pillRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])];
      const to = getToolbarKeyTarget(event.key, pillButtons.indexOf(document.activeElement as HTMLElement), pillButtons.length);
      if (to === null) return;
      event.preventDefault();
      pillButtons[to]?.focus();
    };
    if (shown) window.addEventListener('keydown', moveFocus, true);
    return () => window.removeEventListener('keydown', moveFocus, true);
  }, [shown]);

  if (visible === null || off) return null;
  const data = visible.data;
  const link = visible.link;
  const comment = (): void => {
    const info = visible.pick();
    const detail = info?.within ? [uiFormat`Selected text \u201c${info.text.slice(0, 600)}\u201d`, selectionCells(info)].filter(Boolean).join(' \u00b7 ') : undefined;
    chart.current = null;
    commentHere(visible.element, detail);
    document.getSelection()?.removeAllRanges();
    dismissedRef.current.picked = optionsRef.current.picked;
    setAnchor(null);
    reportPoint();
  };
  const ask = (): void => {
    const selection = visible.pick();
    returnTarget()?.focus();
    chart.current = null;
    if (visible.words) document.getSelection()?.removeAllRanges();
    else dismissedRef.current.picked = optionsRef.current.picked;
    setAnchor(null);
    reportPoint();
    if (selection !== null) onAsk(selection);
  };
  const edit = (): void => {
    setAnchor(null);
    onEdit?.();
  };
  const openData = (): void => {
    if (data === null) return;
    returnTarget()?.focus();
    chart.current = null;
    document.getSelection()?.removeAllRanges();
    setAnchor(null);
    data();
  };

  return createPortal(
    <div ref={pillRef} onMouseDown={(event) => event.preventDefault()} className="dash-ask-pill" data-placed={placed} data-uncommentable="" data-mc-chrome="">
      <Card role="toolbar" aria-label={SELECTION_ACTIONS} className="p-1">
        {canAsk && (
          <ChromeButton onClick={ask} className="dash-ask-action">
            <MessagesSquare size={16} aria-hidden />
            <span>{ASK_AGENT_LABEL}</span>
          </ChromeButton>
        )}
        {canAsk && (data !== null || canEdit || canComment || link) && <ChromeDivider />}
        {canComment && (
          <ChromeButton square data-dash-comment-selection="" aria-label={uiText('Comment on this element')} title={uiText('Comment on this element')} onClick={comment}>
            <MessageSquarePlus size={16} aria-hidden />
          </ChromeButton>
        )}
        {link && (
          <ChromeButton square aria-label={uiText('Copy link to chart')} title={uiText('Copy link to chart')} onClick={() => void copyChartLink(link)}>
            <Link2 size={16} aria-hidden />
          </ChromeButton>
        )}
        {canEdit && (
          <ChromeButton className="dash-ask-action dash-ask-pill-edit" aria-label={EDIT_PILL_LABEL} title={EDIT_PILL_TITLE} onClick={edit}>
            <Pencil size={16} aria-hidden />
            <span className="dash-ask-pill-edit-word">{EDIT_PILL_LABEL}</span>
          </ChromeButton>
        )}
        {data !== null && (
          <ChromeButton square className="dash-ask-pill-data" aria-label={SOURCE_INSPECT_LABEL} title={SOURCE_INSPECT_LABEL} onClick={openData}>
            <Database size={16} aria-hidden />
          </ChromeButton>
        )}
      </Card>
    </div>,
    document.body,
  );
}
