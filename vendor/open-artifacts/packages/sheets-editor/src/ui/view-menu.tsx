import { SegmentedControl } from '../kit/segmented-control.tsx';
import { Menu, menuItemVariants } from '../kit/menu.tsx';
import { cn } from '../kit/cn.ts';
import { Tooltip, TooltipGroup } from '../kit/tooltip.tsx';
import { InFormatMenuContext } from './toolbar-tooltip.tsx';
import type { IconName } from '../kit/icon.tsx';
import type { CellDensity } from '../grid/cell-metrics-values.ts';
import type { ZoomStore } from '../grid/zoom.ts';
import type { MenuPopupProps } from '../kit/menu.tsx';
import type { UndoAndRedoAvailability, WhyStepUnavailable } from '../history/steps-together.ts';
import type { UndoOrRedoChosen } from '../state/event-reducer.ts';
import type { MenuOpenChange } from './sheet-tabs/add-sheet.tsx';
import * as React from 'react';
import { sheetMessages } from '../i18n/sheet-messages.ts';
import { asThemeMode, THEME_CHOSEN_ATTRIBUTE, chooseSheetsTheme } from '../shell/root-theme.ts';
import { useDocumentElementAttribute } from '../dom/use-document-element-attribute.ts';
import { zoomPercent, ZOOM_STEPS, MAX_ZOOM, nextZoomStep, MIN_ZOOM, useZoom } from '../grid/zoom.ts';
import { parseSingleShortcut } from '../kit/shortcut.tsx';
import { IS_APPLE_PLATFORM } from './dom-events.ts';
import { Icon } from '../kit/icon.tsx';
import { KEY_TO_LIST_OF_KEYS_ID, FORMULAS_SHOWN_ID } from '../app/sheet-page.tsx';
import { useCoarsePointerMedia } from '../app/media-queries.ts';
import { runFramesUntilDone } from '../grid/zoom-gestures.ts';
import { ToolbarMenu } from './format-toolbar.tsx';
import { Button } from '../kit/button.tsx';
import { MenuTriggerButton, ZoomPercent } from './menu-trigger.tsx';
import { shortcutKeysFor } from '../keys/shortcut-list.ts';
import { DensitySubmenu } from './density-menu.tsx';
import { MenuItemWithWhyOff } from './menu-item-why-off.tsx';
import { findBarMessages } from '../i18n/find-labels.ts';
import { REPLACE_SHORTCUT } from './find-bar.tsx';
import { shortcutListMessages } from '../messages/shortcut-labels.ts';
import { LiveAnnouncer } from './live-announcer.tsx';
import { useLayerFocusContext } from './repeated-key-guards.tsx';
export type UndoOrRedoDirection = UndoOrRedoChosen['direction'];
/** A choice in a segmented row of a menu: an icon with its name in a tooltip, or its name alone. */
export interface MenuRowSegment<Value extends string> {
  value: Value;
  icon?: IconName;
  name: string;
}
export interface SegmentedMenuRowProps<Value extends string> {
  label: string;
  segments: MenuRowSegment<Value>[];
  value: Value;
  onChange: (value: Value) => void;
}
/** A step of the zoom by one of the row's buttons. */
export interface ZoomRowStep {
  name: string;
  /** The keys that do the same, or `null` to show none. */
  keys: string | null;
  isOutOfUse: boolean;
  onClick: () => void;
}
export interface ZoomRowProps {
  label: string;
  value: React.ReactNode;
  down: ZoomRowStep;
  up: ZoomRowStep;
  onEscape: (event: KeyboardEvent) => void;
}
/** Runs a row of the shell's name menu; given whether it was chosen by key. */
export type NameMenuRowHandler = (isByKey: boolean) => void;
/** The view menu's rows the shell's name menu shows. */
export interface NameMenuRows {
  undo?: NameMenuRowHandler | null;
  redo?: NameMenuRowHandler | null;
  open_view_menu?: NameMenuRowHandler | null;
}
/** The menu of the sheet's name in the shell around the page, which takes the view menu's rows in its place. */
export interface ShellNameMenu {
  offerRowsInNameMenu(rows: NameMenuRows): void;
  /** Says the view menu opened from the name menu closed by Escape. */
  tellViewEscaped(): void;
}
/** The setting that leaves zoom to the page around the sheet. */
export interface ZoomLeftToPage {
  isOn: boolean;
  onToggled: () => void;
}
export interface ViewMenuProps {
  gridZoom: ZoomStore;
  side: 'top' | 'bottom';
  /** The button is the dots of a narrow bar, which holds undo and redo too. */
  isDots: boolean;
  /** The shell's name menu that takes the view menu's rows, or `null` for the menu's own button. */
  nameMenu: ShellNameMenu | null;
  isOutOfUse: boolean;
  onAskedInNameMenu: (isByKey: boolean) => void;
  onOpenChange: MenuOpenChange;
  onFitToWidthAsked: (() => void) | null;
  hasZoomKeys: boolean;
  zoomLeftToPage: ZoomLeftToPage | null;
  onFitChartAsked: (() => void) | null;
  areFormulasShown: boolean;
  isEntryOpen: boolean;
  onFormulasShownToggled: () => void;
  density: CellDensity;
  onDensityChosen: (density: CellDensity) => void;
  undoAndRedo: UndoAndRedoAvailability;
  onUndoOrRedoChosen: (direction: UndoOrRedoDirection) => void;
  onFindAsked: () => void;
  onFindAndReplaceAsked: (() => void) | null;
  onListOfKeysAsked: () => void;
}
/** Which of the zoom rows the menu shows; kept from when it opened while it is in the format menu. */
interface ZoomRowsShown {
  now: boolean;
  chart: boolean;
}
export function moveFocusAcrossSegments(event: React.KeyboardEvent<HTMLElement>) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const { previousElementSibling: previousSegment, nextElementSibling: nextSegment } = event.currentTarget;
  const isLeftToRight = getComputedStyle(event.currentTarget).direction === 'ltr';
  const segmentToFocus = (event.key === 'ArrowRight') === isLeftToRight ? nextSegment : previousSegment;
  if (segmentToFocus instanceof HTMLElement) segmentToFocus.focus();
  event.preventDefault();
}
export function SegmentedMenuRow<Value extends string>({ label, segments, value, onChange }: SegmentedMenuRowProps<Value>) {
  let { wasPointerPressedLast } = useLayerFocusContext();
  const labelId = React.useId();
  const rowRef = React.useRef<HTMLDivElement>(null);
  const [isFocusShown, setFocusShown] = React.useState(false);
  return <div ref={rowRef} className={cn(menuItemVariants(), 'justify-between')}><span id={labelId}>{label}</span><Menu.Group aria-labelledby={labelId} className="relative"><div inert><SegmentedControl className="grid auto-cols-fr grid-flow-col" aria-label={label} segments={segments.map(
                (segment) =>
                  segment.icon === undefined
                    ? {
                        value: segment.value,
                        label: segment.name,
                      }
                    : {
                        value: segment.value,
                        icon: segment.icon,
                      },
              )} value={value} onChange={onChange} /></div><div className="absolute inset-px grid auto-cols-fr grid-flow-col">{segments.map(
              (segment) =>
                (<Tooltip key={segment.value} content={segment.icon === undefined ? undefined : segment.name} anchor={rowRef} side="left"><Menu.Item keepOpen role="menuitemradio" aria-checked={segment.value === value} aria-label={segment.name} label={segment.name} className={cn(
                        'sheet-segment-in-menu min-w-0 not-aria-checked:hover:bg-fill-ghost-hover data-[highlighted]:bg-transparent active:bg-transparent active:[--menu-row-held-layer-override:transparent]',
                        isFocusShown && 'focus:shadow-focus',
                      )} {...(isFocusShown && {
                        'data-is-focus-by-key': '',
                      })} onClick={() => onChange(segment.value)} onFocus={() => setFocusShown(!wasPointerPressedLast())} onPointerDown={() => setFocusShown(false)} onPointerUp={({ pointerType, currentTarget }) => {
                        if (pointerType !== 'mouse')
                          currentTarget.focus({
                            preventScroll: true,
                            focusVisible: false,
                          });
                      }} onKeyDown={moveFocusAcrossSegments} /></Tooltip>),
            )}</div></Menu.Group></div>;
}
export function ThemeMenuRow() {
  return <SegmentedMenuRow label={React.useContext(InFormatMenuContext) ? sheetMessages.sheetAppearance() : sheetMessages.sheetTheme()} segments={[
      {
        value: 'automatic',
        icon: 'Computer',
        name: sheetMessages.themeAutomatic(),
      },
      {
        value: 'light',
        icon: 'Sun',
        name: sheetMessages.themeLight(),
      },
      {
        value: 'dark',
        icon: 'Moon',
        name: sheetMessages.themeDark(),
      },
    ]} value={asThemeMode(useDocumentElementAttribute(THEME_CHOSEN_ATTRIBUTE)) ?? 'automatic'} onChange={(theme) => chooseSheetsTheme(document.documentElement, theme === 'automatic' ? null : theme)} />;
}
/** The zoom to say once it has stopped changing, until it has been shown for a while. */
export function useZoomSaid(gridZoom: ZoomStore) {
  const [zoomSaid, setZoomSaid] = React.useState<number | null>(null);
  React.useEffect(() => {
    let settleTimer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = gridZoom.subscribe(() => {
      clearTimeout(settleTimer);
      settleTimer = setTimeout(() => setZoomSaid(zoomPercent(gridZoom.now())), ZOOM_SAID_SETTLE_MS);
    });
    return () => {
      unsubscribe();
      clearTimeout(settleTimer);
    };
  }, [gridZoom]);
  React.useEffect(() => {
    if (zoomSaid === null) return;
    const hideTimer = setTimeout(() => setZoomSaid(null), ZOOM_SAID_SHOWN_MS);
    return () => clearTimeout(hideTimer);
  }, [zoomSaid]);
  return zoomSaid;
}

/** A menu row of zoom out and zoom in buttons, with the zoom between them. */
export function ZoomRow({ label, value, down, up, onEscape }: ZoomRowProps) {
  let [labelId, valueId] = [React.useId(), React.useId()],
    stepButton = ({ name, keys, isOutOfUse, onClick }: ZoomRowStep, isUp: boolean) =>
      <Tooltip content={name} {...(keys !== null && {
          shortcut: keys,
        })} side="top" hoverable={!1}><Menu.Item keepOpen={!0} aria-label={name} aria-describedby={valueId} {...(keys !== null && {
            'aria-keyshortcuts': parseSingleShortcut(keys, IS_APPLE_PLATFORM),
          })} label={name} disabled={isOutOfUse} className={cn(
            'w-auto min-w-0 shrink-0 justify-center px-1.5 pointer-coarse:px-3',
            isUp && 'order-last',
          )} onClick={onClick} onPointerUp={({ pointerType, currentTarget }) => {
            if (pointerType !== 'mouse')
              currentTarget.focus({
                preventScroll: !0,
                focusVisible: !1,
              });
          }} onKeyDownCapture={moveFocusAcrossSegments}><Icon name={isUp ? 'Add' : 'Minus'} size="sm" className="block" /></Menu.Item></Tooltip>;
  return <div className={cn(menuItemVariants(), 'justify-between gap-4 py-0 pe-0')}><span id={labelId}>{label}</span><Menu.Group aria-labelledby={labelId} className="flex items-center" onKeyDownCapture={(event) => {
          if (event.key !== 'Escape') return;
          (event.stopPropagation(), onEscape(event.nativeEvent));
        }}><TooltipGroup>{stepButton(down, !1)}{stepButton(up, !0)}</TooltipGroup><span id={valueId} aria-hidden={!0} className="px-1">{value}</span></Menu.Group></div>;
}
/** The ids that describe the cell editor: the key to the list of keys, and that formulas are shown. */
export function describedByOfCellEditor(isKeyToListSaid: boolean, areFormulasShown: boolean): string | undefined {
  let ids = [...(isKeyToListSaid ? [KEY_TO_LIST_OF_KEYS_ID] : []), ...(areFormulasShown ? [FORMULAS_SHOWN_ID] : [])];
  return ids.length === 0 ? void 0 : ids.join(' ');
}
export function ViewMenu({
  gridZoom,
  side,
  isDots,
  nameMenu,
  isOutOfUse,
  onAskedInNameMenu,
  onOpenChange,
  onFitToWidthAsked,
  hasZoomKeys,
  zoomLeftToPage,
  onFitChartAsked,
  areFormulasShown,
  isEntryOpen,
  onFormulasShownToggled,
  density,
  onDensityChosen,
  undoAndRedo,
  onUndoOrRedoChosen,
  onFindAsked,
  onFindAndReplaceAsked,
  onListOfKeysAsked,
}: ViewMenuProps) {
  let zoom = useZoom(gridZoom),
    [isOpen, setIsOpen] = React.useState(!1),
    buttonRef = React.useRef<HTMLElement>(null),
    findKind = findItemKind(useCoarsePointerMedia(), onFindAndReplaceAsked !== null),
    zoomSaid = useZoomSaid(gridZoom),
    isInFormatMenu = React.useContext(InFormatMenuContext),
    isStepZoom = ZOOM_STEPS.some((step) => zoomPercent(step) === zoomPercent(zoom)),
    [rowsShownAtOpen, setRowsShownAtOpen] = React.useState<ZoomRowsShown>({
      now: !isStepZoom,
      chart: onFitChartAsked !== null,
    }),
    rowsShown = isInFormatMenu
      ? rowsShownAtOpen
      : {
          now: !isStepZoom,
          chart: onFitChartAsked !== null,
        },
    setOpen = (isNowOpen: boolean, event: Event | null) => {
      if (isNowOpen)
        setRowsShownAtOpen({
          now: !isStepZoom,
          chart: onFitChartAsked !== null,
        });
      (setIsOpen(isNowOpen), onOpenChange(isNowOpen, event));
    },
    isInNameMenu = nameMenu !== null,
    nameMenuAnchorRef = React.useRef<HTMLSpanElement>(null),
    isAskedByKeyRef = React.useRef(!1),
    [timesAskedInNameMenu, setTimesAskedInNameMenu] = React.useState(0),
    onNameMenuRow = React.useEffectEvent((row: UndoOrRedoDirection | 'view', isByKey: boolean) => {
      if (((isAskedByKeyRef.current = isByKey), onAskedInNameMenu(isByKey), row !== 'view')) return onUndoOrRedoChosen(row);
      (setTimesAskedInNameMenu((times) => (isByKey ? times + 1 : 0)), setOpen(!0, null));
    }),
    tellViewEscaped = React.useEffectEvent(() => nameMenu?.tellViewEscaped()),
    closeMenu = React.useEffectEvent(() => setOpen(!1, null));
  React.useEffect(
    () =>
      timesAskedInNameMenu > 0
        ? runFramesUntilDone(
            () => tellViewEscaped(),
            () => closeMenu(),
          )
        : void 0,
    [timesAskedInNameMenu],
  );
  let [canUndo, canRedo] = [undoAndRedo?.undo === null && !isOutOfUse, undoAndRedo?.redo === null && !isOutOfUse],
    hasUndoAndRedo = undoAndRedo !== null;
  React.useEffect(
    () => (
      nameMenu?.offerRowsInNameMenu({
        ...(hasUndoAndRedo && {
          undo: canUndo ? (isByKey: boolean) => onNameMenuRow('undo', isByKey) : null,
          redo: canRedo ? (isByKey: boolean) => onNameMenuRow('redo', isByKey) : null,
        }),
        open_view_menu: isOutOfUse ? null : (isByKey: boolean) => onNameMenuRow('view', isByKey),
      }),
      () => nameMenu?.offerRowsInNameMenu({})
    ),
    [nameMenu, hasUndoAndRedo, canUndo, canRedo, isOutOfUse],
  );
  let undoAndRedoItems =
    undoAndRedo !== null &&
    !isInNameMenu &&
    (<><MenuItemWithWhyOff label="" disabled={undoAndRedo.undo !== null} whyOff={undoAndRedo.undo === null ? null : WHY_NO_UNDO_OR_REDO.undo[undoAndRedo.undo]()} shortcut="cmd+z" onClick={() => onUndoOrRedoChosen('undo')}>{sheetMessages.undoInZoomMenu()}</MenuItemWithWhyOff><MenuItemWithWhyOff label="" disabled={undoAndRedo.redo !== null} whyOff={undoAndRedo.redo === null ? null : WHY_NO_UNDO_OR_REDO.redo[undoAndRedo.redo]()} shortcut="shift+cmd+z" onClick={() => onUndoOrRedoChosen('redo')}>{sheetMessages.redoInZoomMenu()}</MenuItemWithWhyOff><Menu.Separator /></>);
  return <>{isInNameMenu &&
        <span ref={nameMenuAnchorRef} hidden={!0} />}<ToolbarMenu key={String(isInNameMenu)} isOpen={isOpen} {...(isInNameMenu && {
            placedBy: VIEW_MENU_ANCHOR,
            name: sheetMessages.zoom(),
            isAskedByKey: () => isAskedByKeyRef.current,
          })} button={isInNameMenu
            ? <></>
            : isDots
              ? <Menu.Trigger render={<Button ref={buttonRef} variant="ghost" iconOnly={!0} icon="DotsHorizontal" tooltip={!1} aria-label={sheetMessages.moreActions()} />} />
              : (<MenuTriggerButton ref={buttonRef} variant="ghost" aria-label={sheetMessages.zoomButton(zoomPercent(zoom))} chevron="toolbar" onDoubleClick={({ nativeEvent }) => {
                    (gridZoom.set(1), setOpen(!1, nativeEvent));
                  }}><ZoomPercent zoom={zoom} /></MenuTriggerButton>)} tooltip={isInNameMenu ? null : isDots ? sheetMessages.moreActions() : sheetMessages.zoom()} onOpenChange={setOpen} takesKeysAtPress={!0} toolbar={isInNameMenu ? nameMenuAnchorRef : buttonRef} side={isInNameMenu ? 'bottom' : side}>{isDots && undoAndRedoItems}{onFitToWidthAsked !== null
              ? (<><ZoomRow label={sheetMessages.zoom()} value={<ZoomPercent zoom={zoom} />} onEscape={(event) => setOpen(!1, event)} down={{
                        name: sheetMessages.zoomOut(),
                        keys: hasZoomKeys ? shortcutKeysFor('zoomOut') : null,
                        isOutOfUse: zoom <= MIN_ZOOM,
                        onClick: () => gridZoom.set(nextZoomStep(zoom, -1)),
                      }} up={{
                        name: sheetMessages.zoomIn(),
                        keys: hasZoomKeys ? shortcutKeysFor('zoomIn') : null,
                        isOutOfUse: zoom >= MAX_ZOOM,
                        onClick: () => gridZoom.set(nextZoomStep(zoom, 1)),
                      }} /><Menu.Separator /><Menu.Group aria-label={sheetMessages.zoom()}><Menu.Item onClick={onFitToWidthAsked}>{sheetMessages.zoomFitToWidth()}</Menu.Item><Menu.Item checkedRole="radio" checked={zoomPercent(zoom) === 100} {...(hasZoomKeys && {
                            shortcut: shortcutKeysFor('zoomToFullSize'),
                          })} onClick={() => gridZoom.set(1)}>{sheetMessages.zoomPercent(100)}</Menu.Item></Menu.Group></>)
              : (<><Menu.Item keepOpen={!0} disabled={zoom >= MAX_ZOOM} onClick={() => gridZoom.set(nextZoomStep(zoom, 1))}>{sheetMessages.zoomIn()}</Menu.Item><Menu.Item keepOpen={!0} disabled={zoom <= MIN_ZOOM} onClick={() => gridZoom.set(nextZoomStep(zoom, -1))}>{sheetMessages.zoomOut()}</Menu.Item><Menu.Item onClick={() => gridZoom.set(1)}>{sheetMessages.zoomReset()}</Menu.Item>{rowsShown.chart &&
                      <Menu.Item disabled={onFitChartAsked === null} onClick={() => onFitChartAsked?.()}>{sheetMessages.zoomToChart()}</Menu.Item>}{!isDots && <Menu.Separator />}{!isDots &&
                      (<Menu.Group aria-label={sheetMessages.zoom()}>{rowsShown.now &&
                            <Menu.GroupLabel><span className="tabular-nums">{sheetMessages.zoomNow(zoomPercent(zoom))}</span></Menu.GroupLabel>}{ZOOM_STEPS.map((step) =>
                            <Menu.Item key={step} checkedRole="radio" checked={zoomPercent(step) === zoomPercent(zoom)} onClick={() => gridZoom.set(step)}>{sheetMessages.zoomPercent(zoomPercent(step))}</Menu.Item>,
                          )}</Menu.Group>)}</>)}<Menu.Separator /><Menu.Item checkedRole="checkbox" checked={areFormulasShown} {...(!isEntryOpen && {
                shortcut: 'ctrl+`',
              })} onClick={onFormulasShownToggled}>{sheetMessages.showFormulas()}</Menu.Item><ThemeMenuRow /><DensitySubmenu density={density} onDensityChosen={onDensityChosen} />{zoomLeftToPage !== null &&
              <Menu.Item checkedRole="checkbox" checked={zoomLeftToPage.isOn} onClick={zoomLeftToPage.onToggled}>{sheetMessages.zoomLeftToPage()}</Menu.Item>}<Menu.Separator />{!isDots && undoAndRedoItems}{!isInNameMenu &&
              findKind === 'find' &&
              <Menu.Item onClick={onFindAsked}>{findBarMessages.find()}</Menu.Item>}{!isInNameMenu &&
              findKind === 'findAndReplace' &&
              onFindAndReplaceAsked !== null &&
              <Menu.Item shortcut={REPLACE_SHORTCUT} onClick={onFindAndReplaceAsked}>{findBarMessages.findAndReplace()}</Menu.Item>}<Menu.Item shortcut="cmd+/" onClick={onListOfKeysAsked}>{shortcutListMessages.title()}</Menu.Item></ToolbarMenu><LiveAnnouncer words={zoomSaid !== null && sheetMessages.zoomSaid(zoomSaid)} /></>;
}

/** Where the view menu opens from the shell's name menu: the top left of the page. */
export const VIEW_MENU_ANCHOR: Pick<MenuPopupProps, 'align' | 'anchor'> = {
  align: 'start',
  anchor: {
    getBoundingClientRect: () => new DOMRect(8, 0, 0, 0),
  },
};
export const ZOOM_SAID_SHOWN_MS = 5000;
export const ZOOM_SAID_SETTLE_MS = 250;
export const WHY_NO_UNDO_OR_REDO: Record<UndoOrRedoDirection, Record<WhyStepUnavailable, () => string>> = {
  undo: {
    nothingLeft: sheetMessages.nothingToUndoYet,
    somethingUnderWay: sheetMessages.finishTypingFirst,
  },
  redo: {
    nothingLeft: sheetMessages.nothingToRedo,
    somethingUnderWay: sheetMessages.cancelTypingFirst,
  },
};
export const findItemKind = (isPointerCoarse: boolean, canReplace: boolean) =>
  isPointerCoarse ? 'find' : canReplace ? 'findAndReplace' : null;

export const DRAG_AFTER_PRESS_MS = 150;

export const VIEW_SETTLE_MS = 1000;

/** A key press that moves around the page rather than typing: a shortcut, an arrow, Home, End, a page key or a function key. */
export const isNavigationKeyEvent = (event: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'key'>): boolean =>
  event.metaKey || event.ctrlKey || /^(?:Arrow(?:Up|Down|Left|Right)|Home|End|Page(?:Up|Down)|F\d{1,2})$/.test(event.key);
