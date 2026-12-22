import { fontPointsToPixels, nextLineHeight } from '../grid/cell-metrics-values.ts';
import { entryFontStyle } from '../grid/cell-drawing.tsx';
import type { CellFont } from '../grid/cell-drawing.tsx';
import { toSheetPixels } from '../view/device-pixels.ts';
/** Where the entry box stands and how it is laid out, in pixels, before it is grown on iOS. */
export interface EntryBoxStyle {
  left: number;
  top: number;
  width?: number;
  height?: number;
  minWidth?: number;
  maxWidth?: number;
  paddingTop?: number;
  paddingBottom?: number;
  clipPath?: string;
  lineHeightInPixels?: number;
  '--sheet-clear-left-of-text'?: string;
  '--sheet-clear-right-of-text'?: string;
  '--sheet-entry-scale'?: string;
}
export function entryEditorStyle(
  { left: boxLeft, top: boxTop, lineHeightInPixels, ...box }: EntryBoxStyle,
  format: CellFont,
  isFormula: boolean,
) {
  let fontPixels = fontPointsToPixels(format.size);
  let lineHeight = lineHeightInPixels ?? nextLineHeight(format.size);
  let iosGrowth = IOS_UNZOOMED_FONT_SIZE / fontPixels;
  if (iosGrowth <= 1)
    return {
      left: boxLeft,
      top: boxTop,
      ...box,
      ...entryFontStyle(format, isFormula),
      lineHeight: `${lineHeight}px`,
    };
  return {
    left: boxLeft,
    top: boxTop,
    ...entryFontStyle(format, isFormula),
    height: grownEditorPixels(box.height),
    minWidth: grownEditorPixels(box.minWidth),
    maxWidth: grownEditorPixels(box.maxWidth),
    paddingTop: grownEditorPixels(box.paddingTop),
    paddingBottom: grownEditorPixels(box.paddingBottom),
    clipPath: box.clipPath?.replace(PIXEL_LENGTH_PATTERN, (match: string, pixels: string) => grownEditorPixels(Number(pixels)) ?? ''),
    fontSize: grownEditorPixels(fontPixels),
    lineHeight: grownEditorPixels(lineHeight),
    '--sheet-editor-grown-on-ios': String(iosGrowth),
    ...(box['--sheet-clear-left-of-text'] !== undefined && {
      '--sheet-clear-left-of-text': box['--sheet-clear-left-of-text'],
    }),
    ...(box['--sheet-clear-right-of-text'] !== undefined && {
      '--sheet-clear-right-of-text': box['--sheet-clear-right-of-text'],
    }),
    ...(box['--sheet-entry-scale'] !== undefined && {
      '--sheet-entry-scale': box['--sheet-entry-scale'],
    }),
  };
}
export function entryEditorLineStyle(lineHeight: number, format: CellFont) {
  let {
    left: droppedLeft,
    top: droppedTop,
    ...lineStyle
  } = entryEditorStyle(
    {
      left: 0,
      top: 0,
      height: toSheetPixels(lineHeight),
      lineHeightInPixels: lineHeight,
    },
    format,
    false,
  );
  return lineStyle;
}

export interface FocusBackFromF6 {
  page: Document;
  ownWindow: Window;
  tabStops: () => HTMLElement[];
  isLeftAlone: (tabStop: HTMLElement) => boolean;
}
export function growEditorOnIos({ page, ownWindow, tabStops, isLeftAlone }: FocusBackFromF6): () => void {
  let focusedAtF6: Element | null = null,
    focusedWhenLeft: Element | null = null,
    forgetTimer: ReturnType<typeof setTimeout> | undefined,
    aborter = new AbortController(),
    { signal } = aborter,
    options = {
      capture: !0,
      signal,
    },
    forget = () => {
      ((focusedAtF6 = null), (focusedWhenLeft = null));
    },
    onKeyDown = (event: KeyboardEvent) => {
      if ((forget(), 'key' in event && event.key === 'F6' && !('shiftKey' in event && event.shiftKey === !0))) focusedAtF6 = page.activeElement;
    },
    onWindowBlur = () => {
      (clearTimeout(forgetTimer), (focusedWhenLeft = focusedAtF6), (focusedAtF6 = null));
    },
    onFocusIn = (event: FocusEvent) => {
      if (((focusedAtF6 = null), focusedWhenLeft === null)) return;
      let stops = tabStops(),
        index = stops.findIndex((stop) => stop === page.activeElement),
        focused = stops[index];
      if (focused === void 0 || stops[index - 1] !== focusedWhenLeft || isLeftAlone(focused)) return;
      if (index === stops.length - 1) return;
      if (
        (forget(),
        stops[0]?.focus({
          preventScroll: !0,
        }),
        page.activeElement !== focused)
      )
        event.stopImmediatePropagation();
    };
  return (
    page.addEventListener('keydown', onKeyDown, options),
    page.addEventListener('pointerdown', forget, options),
    page.addEventListener('focusin', onFocusIn, options),
    ownWindow.addEventListener('blur', onWindowBlur, {
      signal,
    }),
    ownWindow.addEventListener('focus', () => void (forgetTimer = setTimeout(forget, 250)), {
      signal,
    }),
    () => {
      (aborter.abort(), clearTimeout(forgetTimer));
    }
  );
}
export const IOS_UNZOOMED_FONT_SIZE = 16;
export const grownEditorPixels = (pixels: number | undefined): string | undefined =>
  pixels === undefined ? undefined : `calc(${pixels}px * var(--sheet-editor-grown, 1))`;
export const PIXEL_LENGTH_PATTERN = /(-?[\d.]+)px/g;
