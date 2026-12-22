import { Tooltip, TooltipGroup } from '../../kit/tooltip.tsx';
import type { Color } from '@openartifactsai/sheets-core';
import * as React from 'react';
import { InFormatMenuContext } from '../../ui/toolbar-tooltip.tsx';
import { NO_COLOR, GRAYSCALE_COLORS, STANDARD_HUE_COLORS, colorsEqual } from '../../model/colors.ts';
import { cellColorName } from '../../i18n/format-labels.ts';
import type { ColorProperty } from '../../i18n/format-labels.ts';
import { fillPaintStyle } from '../../grid/cell-drawing.tsx';
import { shownCellColor, PAGE_TEXT_COLORS } from '../cell-colors.ts';
import { sheetMessages } from '../../i18n/sheet-messages.ts';
/** A step for an arrow key, across and down (in the reading direction). */
export type FocusStep = [stepX: number, stepY: number];
export interface ColorSwatchesProps {
  property: ColorProperty;
  /** The color the cells have, or null when they differ. */
  current: Color | null;
  colorsInSheet: Color[];
  onChosen: (color: Color) => void;
  /** The header's own fill, when the cells are a table's header: "no color" shows it. */
  groundOfHeader?: GroundOfHeader | null;
  isNoColorSlashed?: boolean;
  isOnlyColorsInSheet?: boolean;
  isNoColorPainted?: boolean;
}
/** The fill a table's header has of its own: that of a found table, or of one with its rows filtered. */
export type GroundOfHeader = 'found' | 'filtered';
export function elementStartCorner(element: Element): [x: number, y: number] {
  let bounds = element.getBoundingClientRect();
  return [getComputedStyle(element).direction === 'rtl' ? bounds.right : bounds.left, bounds.top];
}
export function nearestElementInDirection<Candidate extends Element>(from: Element, candidates: Candidate[], [stepX, stepY]: FocusStep): Candidate | null {
  let [fromX, fromY] = elementStartCorner(from);
  let nearest: { element: Candidate; distance: number } | null = null;
  for (let candidate of candidates) {
    let [x, y] = elementStartCorner(candidate);
    let along = (x - fromX) * stepX + (y - fromY) * stepY;
    let across = Math.abs((x - fromX) * stepY) + Math.abs((y - fromY) * stepX);
    if (along < 1 || (stepY === 0 && across >= 1)) continue;
    let distance = along * 1000 + across;
    if (nearest === null || distance < nearest.distance)
      nearest = {
        element: candidate,
        distance,
      };
  }
  return nearest?.element ?? null;
}
export function moveFocusAmongSwatches(event: React.KeyboardEvent<HTMLButtonElement>) {
  let step = ARROW_KEY_FOCUS_STEPS.get(event.key);
  if (step === undefined || (event.ctrlKey && event.altKey)) return;
  event.preventDefault();
  event.stopPropagation();
  let swatch = event.currentTarget;
  let otherSwatches = [...(swatch.closest(`.${SWATCHES_CLASS_NAME}`)?.querySelectorAll('button') ?? [])].filter(
    (other) => other !== swatch,
  );
  nearestElementInDirection(swatch, otherSwatches, step)?.focus({
    preventScroll: true,
  });
}
export function ColorSwatches(props: ColorSwatchesProps) {
  let { property, current, colorsInSheet, groundOfHeader = null, onChosen } = props;
  let isNoColorSlashed = props.isNoColorSlashed && groundOfHeader === null;
  let isInFormatMenu = React.useContext(InFormatMenuContext);
  let [focusedKey, setFocusedKey] = React.useState(swatchColorKey(current ?? NO_COLOR));
  let colors =
    props.isOnlyColorsInSheet === true
      ? colorsInSheet
      : [NO_COLOR, ...GRAYSCALE_COLORS, ...STANDARD_HUE_COLORS, ...colorsInSheet];
  let tabStopKey = swatchColorKey(
    colors.find((color) => swatchColorKey(color) === focusedKey) ??
      colors.find((color) => current !== null && colorsEqual(current, color)) ??
      colors[0] ??
      NO_COLOR,
  );
  let swatchProps = (color: Color): React.ButtonHTMLAttributes<HTMLButtonElement> => ({
    type: 'button',
    'aria-pressed': current !== null && colorsEqual(current, color),
    tabIndex: swatchColorKey(color) === tabStopKey ? 0 : -1,
    onFocus: () => setFocusedKey(swatchColorKey(color)),
    onKeyDown: moveFocusAmongSwatches,
    onClick: () => {
      onChosen(color);
    },
  });
  let renderSwatches = (swatchColors: Color[]) =>
    swatchColors.map((color) => {
      let name = cellColorName(property, color);
      return <Tooltip key={swatchColorKey(color)} content={name} side="top" hoverable={false}><button {...swatchProps(color)} aria-label={name} className="sheet-swatch" data-has-fill style={fillPaintStyle(shownCellColor(property, color))} /></Tooltip>;
    });
  return <TooltipGroup><div className={SWATCHES_CLASS_NAME}>{props.isOnlyColorsInSheet !== true &&
          <div className="sheet-swatches-offered"><button {...swatchProps(NO_COLOR)} className="sheet-no-color"><span aria-hidden className="sheet-swatch" data-is-slashed={isNoColorSlashed || undefined} data-ground-of-header={groundOfHeader ?? undefined} data-has-fill={props.isNoColorPainted === true || undefined} style={fillPaintStyle(props.isNoColorPainted === true ? PAGE_TEXT_COLORS : null)}>{isNoColorSlashed && <NoFillSlash />}</span>{cellColorName(groundOfHeader === null ? property : 'textColor', NO_COLOR, isInFormatMenu)}</button><fieldset aria-label={sheetMessages.neutrals()} className="sheet-swatch-grid">{renderSwatches(GRAYSCALE_COLORS)}</fieldset><fieldset aria-label={sheetMessages.colors()} className="sheet-swatch-grid">{renderSwatches(STANDARD_HUE_COLORS)}</fieldset></div>}{colorsInSheet.length > 0 &&
          <fieldset className="sheet-swatch-grid"><legend className="sheet-swatch-caption">{sheetMessages.colorsInThisSheet()}</legend>{renderSwatches(colorsInSheet)}</fieldset>}</div></TooltipGroup>;
}
export function NoFillSlash() {
  return <svg aria-hidden={!0} className="sheet-slash-of-no-fill" viewBox="0 0 18 18"><path d="M4.5 13.5l9-9" /></svg>;
}
export const swatchColorKey = (color: Color): string => JSON.stringify(color);
export const ARROW_KEY_FOCUS_STEPS = new Map<string, FocusStep>([
  ['ArrowLeft', [-1, 0]],
  ['ArrowRight', [1, 0]],
  ['ArrowUp', [0, -1]],
  ['ArrowDown', [0, 1]],
]);
export const SWATCHES_CLASS_NAME = 'sheet-swatches';
