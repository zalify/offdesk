import { Icon } from '../kit/icon.tsx';
import * as React from 'react';
import { useTextWidth, DEFAULT_CELL_FONT_STYLE, CellChip } from '../grid/cell-drawing.tsx';
import { DEFAULT_CELL_FORMAT } from '../model/cell-format.ts';
import { USE_MOBILE_KEYBOARD_HIDE } from '../agent/added-to-message-notices.tsx';
import { removeItemLabel } from '../i18n/menu-labels.ts';
import { firstLineHeight } from '../grid/cell-metrics-values.ts';
import { isTextInputOrEntryEditor, entryEditorOf } from '../dom/entry-editor.ts';
import { preventMouseDownDefault } from '../ui/dom-events.ts';
import type { ReactNode } from 'react';
import type { VerticalAlignment } from '@openartifactsai/sheets-core';
import type { StyleWithVariables } from '../grid/cell-drawing.tsx';
import type { GridPoint } from '../grid/geometry.ts';
import type { FontToMeasure } from '../state/controller.ts';
/** A chip shown in the field, by its key, with the name its remove button tells of. */
export interface ChipInField {
  key: string;
  name: string;
  isGoneTo: boolean;
  chip: Omit<React.ComponentProps<typeof CellChip>, 'after'>;
}
/** Where the field of chips sits over its cell, and how its text keeps clear of the cell's edges. */
export interface FieldOfChipsPlace {
  left: number;
  top: number;
  width: number;
  height: number;
  linesBefore: GridPoint;
  chipsAt: VerticalAlignment;
  clearOfText: StyleWithVariables;
  clipPath?: string;
}
/** The box the field of chips takes on the page, and the box of its lines of chips and text. */
export interface FieldOfChipsBox {
  left: number;
  top: number;
  width: number;
  height: number;
  lines: { top: number; height: number };
}
/** The text typed in the field, and the font it is typed in. */
export interface TypedInField {
  text: string;
  font: FontToMeasure;
}
export interface FieldOfChipsProps {
  place: FieldOfChipsPlace | null;
  /** The field's corners where it lies on a table's. */
  corners?: StyleWithVariables;
  mostWidth: number;
  keepsToColumn: boolean;
  within: { left: number; right: number };
  chips: readonly ChipInField[];
  onChipRemoved: (key: string) => void;
  onSized: (box: FieldOfChipsBox | null) => void;
  typed: TypedInField | null;
  hint: string;
  children?: ReactNode;
}
/** The box around the chips, the editor and the caret, without the field's border and padding. */
export function textLinesBoxOf(lineElements: HTMLElement[], edges: { over: number; under: number }): { top: number; height: number } {
  let top = Math.min(...lineElements.map(({ offsetTop }) => offsetTop)) - edges.over;
  let bottom = Math.max(...lineElements.map((element) => element.offsetTop + element.offsetHeight));
  return {
    top,
    height: bottom + edges.under - top,
  };
}
export function FieldOfChips({
  place,
  corners,
  mostWidth,
  keepsToColumn,
  within,
  chips,
  onChipRemoved,
  onSized,
  typed,
  hint,
  children,
}: FieldOfChipsProps) {
  let fieldRef = React.useRef<HTMLDivElement>(null);
  let widestSoFarRef = React.useRef(0);
  let textWidth = useTextWidth();
  let isPlaced = place !== null;
  let { left: withinLeft, right: withinRight } = within;
  let roomWidth = withinRight - withinLeft;
  let {
    left,
    top,
    width: cellWidth,
  } = place ?? {
    left: 0,
    top: 0,
    width: 0,
  };
  let leastWidth = Math.min(cellWidth, roomWidth);
  let mostWidthInRoom = Math.min(Math.max(cellWidth, mostWidth), roomWidth);
  let measure = React.useCallback(() => {
    let field = fieldRef.current;
    if (field === null || !isPlaced) return;
    let { offsetWidth, offsetHeight } = field;
    let computedStyle = field.ownerDocument.defaultView?.getComputedStyle(field);
    let pixelsOf = (value: string | undefined) => Number.parseFloat(value ?? '');
    let computedWidth = pixelsOf(computedStyle?.width);
    if (computedWidth > widestSoFarRef.current) {
      widestSoFarRef.current = computedWidth;
      field.style.setProperty(FIELD_WIDTH_SO_FAR_PROPERTY, `${String(computedWidth)}px`);
    }
    let linesBox = textLinesBoxOf([...field.querySelectorAll<HTMLElement>(LINE_ELEMENTS_OF_FIELD_SELECTOR)], {
      over: pixelsOf(computedStyle?.borderTopWidth) + pixelsOf(computedStyle?.paddingTop),
      under: pixelsOf(computedStyle?.borderBottomWidth) + pixelsOf(computedStyle?.paddingBottom),
    });
    onSized({
      left: Math.max(withinLeft, Math.min(left, withinRight - offsetWidth)),
      top,
      width: offsetWidth,
      height: offsetHeight,
      lines: {
        top: top + field.clientTop + linesBox.top,
        height: linesBox.height,
      },
    });
  }, [onSized, isPlaced, left, top, withinLeft, withinRight]);
  React.useLayoutEffect(measure);
  React.useLayoutEffect(() => {
    let field = fieldRef.current;
    let defaultView = field?.ownerDocument.defaultView ?? null;
    if (field === null || defaultView === null || !isPlaced) return;
    let resizeObserver = new defaultView.ResizeObserver(measure);
    resizeObserver.observe(field);
    return () => {
      resizeObserver.disconnect();
      widestSoFarRef.current = 0;
      field.style.removeProperty(FIELD_WIDTH_SO_FAR_PROPERTY);
      onSized(null);
    };
  }, [onSized, isPlaced, measure]);
  let fieldStyle: StyleWithVariables =
    place === null
      ? CHIP_FIELD_HIDDEN_STYLE
      : {
          ...DEFAULT_CELL_FONT_STYLE,
          ...place.clearOfText,
          left,
          top,
          translate: `clamp(${String(withinLeft - left)}px, ${String(withinRight - left)}px - 100%, 0px)`,
          minHeight: place.height,
          alignContent: CHIPS_AT_ALIGN_CONTENT[place.chipsAt],
          '--sheet-least-width-of-field': `${String(leastWidth)}px`,
          '--sheet-most-width-of-field': `${String(mostWidthInRoom)}px`,
          '--sheet-line-over-field': `${String(place.linesBefore.y)}px`,
          '--sheet-line-before-field': `${String(place.linesBefore.x)}px`,
          '--sheet-width-of-typed': `${String(Math.ceil(Math.max(textWidth(hint, DEFAULT_CELL_FORMAT.font), typed === null ? 0 : textWidth(typed.text, typed.font))) + TYPED_WIDTH_SLACK_PX)}px`,
          ...(place.clipPath !== undefined && {
            clipPath: place.clipPath,
          }),
        };
  return <div ref={fieldRef} role="presentation" className={isPlaced ? 'sheet-field-of-chips' : undefined} data-keeps-to-column={(isPlaced && keepsToColumn) || undefined} style={{
        ...fieldStyle,
        ...corners,
      }} {...(isPlaced && CHIP_FIELD_EVENT_FENCE)} data-stays-with-typing={USE_MOBILE_KEYBOARD_HIDE || undefined}>{(isPlaced ? chips : []).map(({ key, name, isGoneTo, chip }) =>
        <span key={key} className="sheet-field-of-chips-chip" data-is-gone-to={isGoneTo || undefined}><CellChip {...chip} after={<button type="button" tabIndex={-1} className="sheet-chip-remove" aria-label={removeItemLabel(name)} onClick={() => onChipRemoved(key)}><Icon name="X" size="xs" /></button>} /></span>,
      )}{children}{isPlaced &&
        typed === null &&
        <span aria-hidden className="sheet-field-of-chips-caret" data-is-away={chips.some(({ isGoneTo }) => isGoneTo) || undefined}>{hint}</span>}</div>;
}
export const CHIP_FIELD_LINE_HEIGHT = firstLineHeight(DEFAULT_CELL_FORMAT.font.size);
export const CHIPS_AT_ALIGN_CONTENT: Record<VerticalAlignment, string> = {
  top: 'flex-start',
  center: 'center',
  bottom: 'flex-end',
};
export const LINE_ELEMENTS_OF_FIELD_SELECTOR = ':scope > :is(.sheet-field-of-chips-chip, .sheet-cell-editor, .sheet-field-of-chips-caret)';
export const FIELD_WIDTH_SO_FAR_PROPERTY = '--sheet-width-of-field-so-far';
export const TYPED_WIDTH_SLACK_PX = 8;
export const stopChipFieldEvent = (event: React.SyntheticEvent): void => event.stopPropagation();
export const CHIP_FIELD_EVENT_FENCE = {
  onMouseDown(event: React.MouseEvent) {
    if (!isTextInputOrEntryEditor(entryEditorOf(event.target))) preventMouseDownDefault(event);
    stopChipFieldEvent(event);
  },
  onPointerDown: stopChipFieldEvent,
  onPointerUp: stopChipFieldEvent,
  onPointerMove: stopChipFieldEvent,
  onClick: stopChipFieldEvent,
  onDoubleClick: stopChipFieldEvent,
  onContextMenu: stopChipFieldEvent,
};
export const CHIP_FIELD_HIDDEN_STYLE: StyleWithVariables = {
  display: 'contents',
};
