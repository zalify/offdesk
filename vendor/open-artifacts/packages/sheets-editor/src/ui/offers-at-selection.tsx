import { Button } from '../kit/button.tsx';
import type { GridView } from '../grid/grid-view.ts';
import type { PaneRect } from '../grid/geometry.ts';
import type { DrawnBox } from '../grid/view-boxes.ts';
import type { BodyOrigin } from '../grid/grid-drawing.tsx';
import type { SelectionOfferPlace } from '../state/offers-at-selection.ts';
import type { PagePoint } from '../comments/page-comments.ts';
import * as React from 'react';
import { preventMouseDownDefault } from './dom-events.ts';
import { HANDYMAN_GAP } from './cell-menu/handyman.tsx';
import { clipBoxToShown } from '../grid/view-boxes.ts';
import { EXPAND_BUTTON_SIZE } from '../editor/expanded-entry.ts';
import { outlineBoxInBody } from '../grid/grid-drawing.tsx';
import { cornerStyleOnTables } from '../agent/agent-at-work.tsx';
import { shortcutKeysFor } from '../keys/shortcut-list.ts';
import { stopEnterOrSpacePropagation } from '../tables/filter-buttons-layer.tsx';
import { contrastingShades } from '../format/cell-colors.ts';
import { paintDataAttributes, fillPaintStyle, textPaintStyle } from '../grid/cell-drawing.tsx';
import { BarSurface } from '../format/conditional/ask-agent-about-rule.tsx';
import { translateMessage } from '../i18n/messages.ts';
/** A tool offered on a bar beside the selection. */
export interface OfferAtSelection {
  id: string;
  icon: (size: number) => React.ReactNode;
  label: string;
  canAct: boolean;
  whyNot: string | null;
  onPress: (event: React.MouseEvent<HTMLButtonElement>) => void;
}
/** Where and how the grid offers tools beside the selection. */
export type OffersAtSelectionView = NonNullable<GridView['offersAtSelection']>;
export type OffersBarStyle = NonNullable<ReturnType<typeof offersAtSelectionStyle>>;
export function focusNeighbourOffer(offer: EventTarget | null, step: number) {
  if (!(offer instanceof HTMLElement)) return;
  const offers = [...(offer.closest('.sheet-grid')?.querySelectorAll<HTMLElement>(OFFERS_AT_SELECTION_BUTTONS_SELECTOR) ?? [])];
  offers[offers.indexOf(offer) + step]?.focus({
    preventScroll: true,
  });
}
export function offersAtSelectionStyle(anchor: SelectionOfferPlace | null, gridBody: BodyOrigin, zoom: number) {
  if (anchor === null) return null;
  const { left: anchorLeft, middle: anchorMiddle, top: anchorTop, bottom: anchorBottom } = anchor;
  return {
    scale: 1 / zoom,
    transformOrigin: '0 0',
    left: gridBody.left + anchorLeft,
    top: gridBody.top + anchorMiddle,
    translate: `0 clamp(${anchorTop - anchorMiddle}px, ${-50 / zoom}%, calc(${anchorBottom - anchorMiddle}px - ${100 / zoom}%))`,
  };
}
export interface OffersAtSelectionProps {
  grid: Pick<GridView, 'body' | 'offersAtSelection'>;
  zoom: number;
  offers: OfferAtSelection[];
  isHeldBack: boolean;
  onCaretLost: () => void;
}
export function OffersAtSelection({
  grid: { body: gridBody, offersAtSelection },
  zoom,
  offers,
  isHeldBack,
  onCaretLost,
}: OffersAtSelectionProps) {
  const isShown = offersAtSelection !== null && !isHeldBack && offers.length > 0;
  const barStyle = isShown ? offersAtSelectionStyle(offersAtSelection.beside, gridBody, zoom) : null;
  let nthSelectionShown = isShown && barStyle !== null ? offersAtSelection.nthSelection : null;
  let caretHolderRef = React.useRef<Document | null>(null);
  let loseCaret = React.useEffectEvent(onCaretLost);
  let nthSelectionRef = React.useRef(nthSelectionShown);
  React.useEffect(() => {
    if (nthSelectionRef.current === nthSelectionShown) return;
    nthSelectionRef.current = nthSelectionShown;
    let caretHolder = caretHolderRef.current;
    caretHolderRef.current = null;
    if (caretHolder !== null && caretHolder.activeElement === caretHolder.body) loseCaret();
  });
  if (!isShown || barStyle === null) return null;
  return <OffersAtSelectionCard key={nthSelectionShown} comes={offersAtSelection.comes} style={barStyle} offers={offers} onCaretChange={(caretHolder) => void (caretHolderRef.current = caretHolder)} onEscape={onCaretLost} />;
}
export interface OffersAtSelectionCardProps {
  /** Whether the card comes at once after the cells are pressed, or after the pointer rests. */
  comes: OffersAtSelectionView['comes'];
  style: OffersBarStyle;
  offers: OfferAtSelection[];
  /** Called with the document while the bar has the caret, and with null when it loses it. */
  onCaretChange: (caretHolder: Document | null) => void;
  onEscape: () => void;
}
export function expandButtonRoomOf(box: DrawnBox) {
  const shown = clipBoxToShown(box);
  return shown.width >= 2 * EXPAND_BUTTON_SIZE && shown.height >= EXPAND_BUTTON_SIZE ? shown : null;
}
export function useEntryWidth(entryBoxRef: React.RefObject<HTMLElement | null>, isMeasured: boolean, zoom: number) {
  const [width, setWidth] = React.useState<number | null>(null);
  React.useLayoutEffect(() => {
    const entryBox = entryBoxRef.current;
    const win = entryBox?.ownerDocument.defaultView ?? null;
    if (!isMeasured || entryBox === null || win === null) return;
    const measure = () => setWidth(entryBox.getBoundingClientRect().width / zoom);
    measure();
    const observer = new win.ResizeObserver(measure);
    observer.observe(entryBox);
    return () => {
      observer.disconnect();
      setWidth(null);
    };
  }, [entryBoxRef, isMeasured, zoom]);
  return width;
}
export interface ExpandedEntryFinishButtonProps {
  grid: Pick<GridView, 'body' | 'expandedEntryCard' | 'foundTableOutlines' | 'filteredTableOutlines'>;
  onFinished: () => void;
}
export function ExpandedEntryFinishButton({ grid, onFinished }: ExpandedEntryFinishButtonProps) {
  let { body, expandedEntryCard } = grid;
  if (expandedEntryCard === null) return null;
  return <div className="sheet-expanded-entry" style={{
      ...outlineBoxInBody(expandedEntryCard, body),
      ...cornerStyleOnTables(expandedEntryCard, grid),
    }} {...{
      [EXPANDED_ENTRY_ATTRIBUTE]: '',
    }}><Button variant="ghost" size="xs" tabIndex={-1} shortcut={shortcutKeysFor('finishExpandedCell')} onKeyDown={stopEnterOrSpacePropagation} onKeyUp={stopEnterOrSpacePropagation} onClick={onFinished}>{expandCellMessages.finish()}</Button></div>;
}
export interface ExpandButtonAtSelectionProps extends Omit<ExpandButtonProps, 'grid' | 'of'> {
  grid: ExpandButtonProps['grid'] & Pick<GridView, 'activeCellBox' | 'editorBox'>;
  /** The field typed in, measured when the button stands in the entry. */
  entryBoxRef: React.RefObject<HTMLElement | null>;
  zoom: number;
  isHeldBack: boolean;
}
export function ExpandButtonAtSelection({ grid, entryBoxRef, zoom, isHeldBack, ...rest }: ExpandButtonAtSelectionProps) {
  const {
    body,
    activeCellBox,
    editorBox,
    expandedEntryCard,
    expandButtonStandsIn,
  } = grid;
  const entryWidth = useEntryWidth(entryBoxRef, expandButtonStandsIn === 'entry', zoom);
  const box =
    expandedEntryCard ??
    (expandButtonStandsIn === 'cell' && activeCellBox !== null && !isHeldBack
      ? expandButtonRoomOf(activeCellBox)
      : expandButtonStandsIn === 'entry' && editorBox !== null && entryWidth !== null
        ? expandButtonRoomOf(entryBoxAsWide(editorBox, entryWidth, body))
        : null);
  return box === null
    ? null
    : <ExpandButton grid={grid} of={box} {...rest} />;
}
export interface ExpandButtonProps {
  grid: Pick<GridView, 'body' | 'editorPaints' | 'expandedEntryCard' | 'expandButtonStandsIn'>;
  /** The box the button is put at the corner of. */
  of: PaneRect;
  onPressed: () => void;
}
export function ExpandButton({
  grid: { body, editorPaints, expandedEntryCard, expandButtonStandsIn },
  of: box,
  onPressed,
}: ExpandButtonProps) {
  let isExpanded = expandedEntryCard !== null;
  let { fill } = editorPaints;
  let paints = {
    fill,
    text: fill === null ? null : contrastingShades(fill),
  };
  return <Button variant="ghost" size="xxs" iconOnly icon={isExpanded ? 'Collapse' : 'Expand'} tabIndex={-1} className="sheet-expand-button" aria-label={isExpanded ? expandCellMessages.collapse() : expandCellMessages.expand()} shortcut={shortcutKeysFor('expandCell')} data-stands-in={isExpanded ? 'card' : expandButtonStandsIn} {...paintDataAttributes(paints)} style={{
      ...expandButtonPlace(outlineBoxInBody(box, body), isExpanded ? EXPAND_BUTTON_CARD_INSET : 0),
      ...fillPaintStyle(paints.fill),
      ...textPaintStyle(paints.text),
    }} onKeyDown={stopEnterOrSpacePropagation} onKeyUp={stopEnterOrSpacePropagation} onClick={onPressed} {...{
      [EXPANDED_ENTRY_ATTRIBUTE]: '',
    }} />;
}

/** The card of tools beside the selection; it gives the caret back to the cells on Escape. */
export function OffersAtSelectionCard({ comes, style, offers, onCaretChange, onEscape }: OffersAtSelectionCardProps) {
  return <BarSurface elevation="popover" className="sheet-offers-at-selection flex-col gap-0.5 p-0.5" {...{
      [OFFERS_AT_SELECTION_ATTRIBUTE]: !0,
    }} data-comes={comes} style={style} onMouseDown={preventMouseDownDefault} onFocus={({ currentTarget }) => onCaretChange(currentTarget.ownerDocument)} onBlur={() => onCaretChange(null)} onKeyDownCapture={(event) => {
      if (event.key === 'Escape') onEscape();
    }}>{offers.map(({ id, icon, label, canAct, whyNot, onPress }) =>
      (<Button key={id} variant="ghost" size="xxs" iconOnly={!0} icon={icon(HANDYMAN_GAP)} aria-label={label} tooltip={canAct ? label : (whyNot ?? label)} tooltipSide="right" aria-disabled={!canAct} aria-description={canAct ? void 0 : (whyNot ?? void 0)} className={canAct ? void 0 : 'opacity-disabled'} tabIndex={-1} onClick={(event) => {
            if (canAct) onPress(event);
          }} />),
    )}</BarSurface>;
}
export const expandCellMessages = {
  expand: () =>
    translateMessage({
      defaultMessage: 'Expand cell',
      id: 'zkU0dCLYF6',
    }),
  collapse: () =>
    translateMessage({
      defaultMessage: 'Collapse cell',
      id: 'Mhm03XO/j3',
    }),
  finish: () =>
    translateMessage({
      defaultMessage: 'Done',
      id: 'jUjL/MeZiM',
    }),
};
export const OFFERS_AT_SELECTION_ATTRIBUTE = 'data-is-offers-at-selection';
export const OFFERS_AT_SELECTION_BUTTONS_SELECTOR = `[${OFFERS_AT_SELECTION_ATTRIBUTE}] button`;
export const isInOffersAtSelection = (element: EventTarget | null) =>
  element instanceof Element && element.closest(`[${OFFERS_AT_SELECTION_ATTRIBUTE}]`) !== null;
export const EXPANDED_ENTRY_ATTRIBUTE = 'data-is-of-expanded-entry';
export const isInExpandedEntry = (element: EventTarget | null) =>
  element instanceof Element && element.closest(`[${EXPANDED_ENTRY_ATTRIBUTE}]`) !== null;
export const EXPAND_BUTTON_INSET = 3;
export const EXPAND_BUTTON_CARD_INSET = 4;
export const expandButtonPlace = ({ left, top, width, height }: PaneRect, inset: number) => ({
  left: left + width - EXPAND_BUTTON_INSET - inset - EXPAND_BUTTON_SIZE / 2,
  top: top + Math.min(height / 2, EXPAND_BUTTON_INSET + 1 + inset + EXPAND_BUTTON_SIZE / 2),
});
export const entryBoxAsWide = (editorBox: DrawnBox, width: number, body: PaneRect): DrawnBox => ({
  ...editorBox,
  width: width - (outlineBoxInBody(editorBox, body).width - editorBox.width),
  showsIn: {
    ...editorBox.showsIn,
    width: Math.max(body.width - editorBox.showsIn.left, editorBox.showsIn.width),
    height: body.height - editorBox.showsIn.top,
  },
});
