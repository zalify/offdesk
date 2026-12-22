import { Tabs } from '../kit/tabs.tsx';
import { customColorTab } from './custom-color-target.ts';
import type { Color } from '@openartifactsai/sheets-core';
import * as React from 'react';
import { InFormatMenuContext } from '../ui/toolbar-tooltip.tsx';
import { scrollDeltaToReveal } from '../links/link-hover-card.tsx';
import { sampleNumberText } from '../i18n/format-labels.ts';
import type { ColorProperty } from '../i18n/format-labels.ts';
import type { ColorPickerChoices } from '../view/page-view.ts';
import { cellColorPair, shownCellColor, fillColorPair, optionChipColors } from './cell-colors.ts';
import { GRAYSCALE_COLORS, colorsEqual, NO_COLOR } from '../model/colors.ts';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { ColorSwatches } from './color-picker/swatches.tsx';
import { CustomColorEditor, CustomColorPicker } from './color-picker/custom-color.tsx';
import type { ColorSample } from './color-picker/custom-color.tsx';
import type { GroundOfHeader } from './color-picker/swatches.tsx';
import { createTabKeyFocusTracker } from '../ui/sheet-tabs/tab-strip.tsx';
/** What the picked color is for: cells (with the color of their other part, text or fill), or a dropdown option's pill. */
export type WhatIsColored = { kind: 'cells'; otherColor: Color | null } | { kind: 'option'; label: string };
/** The tabs of the color picker. */
export type ColorPickerTab = 'standard' | 'custom';
export interface SheetColorPickerProps {
  property: ColorProperty;
  /** The color now, or null when the cells differ. */
  color: Color | null;
  whatIsColored: WhatIsColored;
  whatItShows: () => ColorPickerChoices;
  /** Which color of the selection is picked, when it has several of one property: a border's, an option's. */
  which?: string;
  groundOfHeader?: GroundOfHeader | null;
  onChosen: (color: Color) => void;
  onDone: () => void;
}
export function scrollFocusedIntoPopup(element: Element, popup: Element | null) {
  let scroller: HTMLElement | null = popup === null ? null : element.parentElement;
  while (scroller !== null && scroller.scrollHeight <= scroller.clientHeight + 1) scroller = scroller === popup ? null : scroller.parentElement;
  if (scroller === null) return;
  let { top, bottom } = element.getBoundingClientRect();
  let scrollerBounds = scroller.getBoundingClientRect();
  let margin = Math.min(COLOR_FOCUS_SCROLL_MARGIN, (scrollerBounds.bottom - scrollerBounds.top - (bottom - top)) / 2);
  scroller.scrollTop += scrollDeltaToReveal(scrollerBounds, {
    top: top - margin,
    bottom: bottom + margin,
  });
}
export function SheetColorPicker(props: SheetColorPickerProps) {
  const { property, color, whatIsColored, whatItShows, onChosen, onDone } = props;
  let { hexColorsInSheet, textOfActiveCell, keyOfSelection } = whatItShows();
  let cellSample = (otherColor: Color): ColorSample => ({
    shape: 'cell',
    text: textOfActiveCell === '' ? sampleNumberText() : textOfActiveCell,
    paintsWith: (sampleColor) => {
      let [fillColor, fontColor] = property === 'fillColor' ? [sampleColor, otherColor] : [otherColor, sampleColor];
      return cellColorPair(fillColor, fontColor);
    },
  });
  const isStandard =
    color?.kind !== 'rgb' || GRAYSCALE_COLORS.some((grayscale) => colorsEqual(color, grayscale)) || hexColorsInSheet.includes(color.hex);
  let isInFormatMenu = React.useContext(InFormatMenuContext);
  let target = JSON.stringify([property, props.which, keyOfSelection]);
  let [tab, setShownTab] = React.useState<ColorPickerTab>(
    (isInFormatMenu ? customColorTab.lastCustomColorTarget !== target : isStandard) ? 'standard' : 'custom',
  );
  React.useEffect(() => {
    customColorTab.lastCustomColorTarget = tab === 'custom' ? target : null;
  }, [tab, target]);
  let colorsOffered: Color[] = [
    ...(isInFormatMenu && !isStandard ? [color] : []),
    ...hexColorsInSheet.map(
      (hex): Color => ({
        kind: 'rgb',
        hex,
      }),
    ),
  ];
  let [colorsAsTabOpened, setColorsAsTabOpened] = React.useState(colorsOffered);
  let setTab = (chosenTab: ColorPickerTab) => {
    setColorsAsTabOpened(colorsOffered);
    setShownTab(chosenTab);
  };
  let standardPanelProps = isInFormatMenu
    ? {
        keepMounted: true,
        hidden: false,
      }
    : {};
  let currentHex = shownCellColor(property, color ?? NO_COLOR)?.onLight ?? null;
  let seedHex = fillColorPair(DEFAULT_CUSTOM_COLOR)?.onLight ?? '#000000';
  let sample: ColorSample =
    whatIsColored.kind === 'cells'
      ? cellSample(whatIsColored.otherColor ?? NO_COLOR)
      : {
          shape: 'pill',
          text: whatIsColored.label,
          paintsWith: optionChipColors,
        };
  let isPointerFocusRef = React.useRef(false);
  let [tabKeyFocus] = React.useState(createTabKeyFocusTracker);
  let showTabOnKeyFocus = (tabFocused: ColorPickerTab) => () => {
    if (tabKeyFocus.hasKeyBroughtFocus()) setTab(tabFocused);
  };
  return <Tabs.Root className="sheet-color-picker" data-keeps-height={isInFormatMenu || undefined} value={tab} onValueChange={(chosenTab) => setTab(chosenTab)} onPointerDownCapture={() => {
      isPointerFocusRef.current = true;
    }} onKeyDownCapture={() => {
      isPointerFocusRef.current = false;
    }} onFocus={({ target }) => {
      if (isPointerFocusRef.current || !target.matches(':focus-visible')) return;
      let focused = target.closest('.sheet-color-square') ?? target;
      scrollFocusedIntoPopup(focused, target.closest('[role="dialog"]'));
    }}><Tabs.List aria-label={sheetMessages.kindsOfColor()} size="sm" activateOnFocus={false} onKeyDownCapture={tabKeyFocus.keyPressed}><Tabs.Tab value="standard" onFocus={showTabOnKeyFocus('standard')}>{isInFormatMenu ? sheetMessages.readyMadeColors() : sheetMessages.standardColors()}</Tabs.Tab><Tabs.Tab value="custom" onFocus={showTabOnKeyFocus('custom')}>{sheetMessages.customColor()}</Tabs.Tab></Tabs.List><Tabs.Panel value="standard" tabIndex={-1} {...standardPanelProps}><ColorSwatches key={tab} property={property} current={color} colorsInSheet={tab === 'custom' ? colorsAsTabOpened : colorsOffered} isNoColorPainted={isInFormatMenu && property === 'textColor'} isNoColorSlashed={isInFormatMenu && property === 'fillColor'} groundOfHeader={props.groundOfHeader ?? null} onChosen={(chosen) => {
            onChosen(chosen);
            onDone();
          }} /></Tabs.Panel><Tabs.Panel value="custom" tabIndex={-1}>{isInFormatMenu
          ? (<CustomColorEditor current={currentHex} seed={seedHex} sample={sample} under={<ColorSwatches property={property} current={color} colorsInSheet={colorsAsTabOpened} isOnlyColorsInSheet isNoColorSlashed={false} onChosen={(chosen) => {
                  onChosen(chosen);
                  onDone();
                }} />} onChosen={onChosen} />)
          : <CustomColorPicker startsAt={currentHex ?? seedHex} sample={sample} onChosen={onChosen} />}</Tabs.Panel></Tabs.Root>;
}
export const COLOR_POPUP_PADDING = 'md';
export const DEFAULT_CUSTOM_COLOR: Color = {
  kind: 'standard',
  hue: 'blue',
  shade: 400,
};
export const COLOR_FOCUS_SCROLL_MARGIN = 32;
