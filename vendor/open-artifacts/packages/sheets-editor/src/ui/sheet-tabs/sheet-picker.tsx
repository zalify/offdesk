import { Menu, menuItemVariants, type MenuPopupProps } from '../../kit/menu.tsx';
import { Icon } from '../../kit/icon.tsx';
import { Layers, useLayerFocusContext } from '../repeated-key-guards.tsx';
import { Tooltip, TooltipGroup } from '../../kit/tooltip.tsx';
import { Button } from '../../kit/button.tsx';
import * as React from 'react';
import type { SheetId } from '@openartifactsai/sheets-core';
import type { ListedSheet, ViewOnlyBecause } from '../../view/page-view.ts';
import type { SheetController } from '../../state/controller.ts';
import { moreOptionsForSheetLabel, sheetMessages } from '../../i18n/sheet-messages.ts';
import { SheetTabMenuItems, SheetNameField } from './tab-menu.tsx';
import { sheetNameRefusedText } from '../../i18n/notice-labels.ts';
import { isTextInputOrEntryEditor } from '../../dom/entry-editor.ts';
import { defaultSheetName } from '../../i18n/sheet-names.ts';
import { useViewsCardStaying } from '../../import/import-picture.tsx';
import { createPressTracker } from '../../app/press-tracker.ts';
import { isSheetNameLeftForWindow, othersOnSheetDescription, TabFaces, OthersOnSheetText, sheetTabLabel, BetaBadge, isBetaSheet } from './tab-badges.tsx';
import { centerCheckedItemRef, MENU_MAX_VISIBLE_ITEMS } from '../menu-scroll.ts';
import { ListRowTooltip } from '../list-under-cell.tsx';
import {
  AgentSparkMark,
  useSeeChangedSheet,
  useChangedSheetsAnnounced,
  allSheetsSomeChangedLabel,
} from '../../editor/words-offered-view.tsx';
import { ExportReadyCount } from '../../export/export-ready-dialog.tsx';
import { InFormatMenuContext } from '../toolbar-tooltip.tsx';
import { usePopupRoomAtFoot, FUNCTION_LIST_POPUP_OFFSET } from '../../shell/bottom-insets.ts';
import { whenWindowBlurred } from '../../grid/focus-left.tsx';
import { preventMouseDownDefault, IS_APPLE_PLATFORM } from '../dom-events.ts';
import { AddSheetButton, AddSheetMenuItems, type AddSheetMenuItemsProps, type MenuOpenChange } from './add-sheet.tsx';
import { MenuTriggerButton } from '../menu-trigger.tsx';
import { hasNoFileSources } from '../../import/file-sources.tsx';
import { menuTakesCaretOnSmallTouch, menuTakesInitialCaret } from '../menu-initial-focus.ts';
import { SheetTabStrip } from './tab-strip.tsx';
import { MODIFIER_ONLY_KEY_PATTERN } from '../typing-hold.ts';
import { isBrowserReservedKey, isCommandHeld, isTypingKey } from '../../keys/key-press.ts';
/** Where a row stands in the list of sheets, as assistive tech is told it. */
export interface SheetListPosition {
  'aria-posinset': number;
  'aria-setsize': number;
}
/** What the list of sheets is drawn from. */
export interface SheetListProps {
  listedSheets: ListedSheet[];
  viewOnlyBecause: ViewOnlyBecause | null;
  dispatch: SheetController['dispatch'];
}
export interface SheetListMenuProps extends SheetListProps {
  tabListRef: React.RefObject<HTMLDivElement | null>;
  onRenameChosen: (sheetId: SheetId) => void;
  isChosenForFormula: (sheetId: SheetId) => boolean;
  onShut: () => void;
}
export interface SheetPickerProps
  extends SheetListProps,
    Pick<AddSheetMenuItemsProps, 'onImportChosen' | 'filesForAgent' | 'onFileForAgentChosen' | 'onConnectChosen'> {
  ref: React.Ref<HTMLDivElement>;
  addSheetButton: React.RefObject<HTMLElement | null>;
  isUnfinishedFormulaOpen: boolean;
  /** Asks the agent to change a sheet whose controls it drew; null when the agent can't be asked. */
  onEditWithAgentChosen: ((sheetId: SheetId) => void) | null;
  onListOpenChange: MenuOpenChange;
  onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => void;
  isChosenForFormula: (sheetId: SheetId) => boolean;
  lookOnceEventsAreFinished: SheetController['lookOnceEventsAreFinished'];
}
export interface SheetRowMenuProps {
  sheet: ListedSheet;
  placeAmongSheets: SheetListPosition;
  isOnlySheet: boolean;
  viewOnlyBecause: ViewOnlyBecause | null;
  onRenameChosen: (sheetId: SheetId) => void;
  dispatch: SheetController['dispatch'];
}
export function SheetRowMenu({
  sheet,
  placeAmongSheets,
  isOnlySheet,
  viewOnlyBecause,
  onRenameChosen,
  dispatch,
}: SheetRowMenuProps) {
  let { name: sheetName, renaming } = sheet;
  let [isSubmenuOpen, setSubmenuOpen] = React.useState(false);
  let triggerRef = React.useRef<HTMLElement | null>(null);
  return <Menu.Submenu open={isSubmenuOpen} onOpenChange={setSubmenuOpen}><Menu.SubmenuTrigger ref={triggerRef} {...placeAmongSheets} aria-label={moreOptionsForSheetLabel(sheetName)} label="" openOnHover={false} disabled={renaming !== null} className={`sheet-dots-in-list w-auto flex-none self-stretch ${renaming === null ? '' : 'invisible'}`} render={(triggerProps) =>
          <div {...triggerProps}><Icon name="DotsHorizontal" size="sm" /></div>}>{sheetName}</Menu.SubmenuTrigger><Layers.Submenu align="end" collisionAvoidance={SHEET_MENU_COLLISION_AVOIDANCE} finalFocus={() => findSheetRowNameField(triggerRef.current) ?? true}><SheetTabMenuItems sheet={sheet} isOnlySheet={isOnlySheet} viewOnlyBecause={viewOnlyBecause} onRenameChosenInList={() => {
            setSubmenuOpen(false);
            onRenameChosen(sheet.sheetId);
          }} dispatch={dispatch} /></Layers.Submenu></Menu.Submenu>;
}
export interface SheetRowRenameFieldProps {
  renaming: NonNullable<ListedSheet['renaming']>;
  dispatch: SheetController['dispatch'];
}
export function SheetRowRenameField({ renaming, dispatch }: SheetRowRenameFieldProps) {
  let whyNotId = React.useId();
  let { refused } = renaming;
  return <div role="presentation" className={menuItemVariants({
      className: 'col-start-1 row-start-1 min-w-0',
    })}><div role="presentation" className="flex min-w-0 flex-1 flex-col"><SheetNameField renaming={renaming} whyNotId={whyNotId} dispatch={dispatch} />{refused !== null &&
          <p id={whyNotId} role="alert" className="text-footnote text-danger">{sheetNameRefusedText(refused)}</p>}</div></div>;
}

/** What lets keys pressed on the side pane go to the sheet picker once the press there is done. */
export interface SheetPickerKeys {
  store: Pick<SheetController, 'isEventUnfinished'>;
  paneRef: React.RefObject<HTMLElement | null>;
  always: React.RefObject<HTMLElement | null>;
  isFieldToCome: () => boolean;
  inTurn: (run: () => void) => void;
  press: (event: KeyboardEvent) => void;
  write: (text: string) => void;
}
export function useSheetPickerKeys({ store, paneRef, always, isFieldToCome, ...asked }: SheetPickerKeys) {
  let isFieldToComeNow = React.useEffectEvent(isFieldToCome),
    inTurn = React.useEffectEvent(asked.inTurn),
    press = React.useEffectEvent(asked.press),
    write = React.useEffectEvent(asked.write);
  React.useEffect(() => {
    let ownerDocument = always.current?.ownerDocument,
      win = ownerDocument?.defaultView;
    if (ownerDocument === void 0 || win === null || win === void 0) return;
    let timesPointerDown = 0,
      countPointerDown = () => void (timesPointerDown += 1),
      isInPane = ({ target }: Event) => target instanceof win.Node && paneRef.current?.contains(target) === !0,
      lastPress: Event | null = null,
      isHeldForField = () =>
        lastPress !== null && (lastPress.type === 'click' || lastPress.defaultPrevented) && isFieldToComeNow() && store.isEventUnfinished(),
      holdForField = (event: Event, act: () => void) => {
        if (!event.isTrusted || !isInPane(event) || !isHeldForField()) return !1;
        (event.preventDefault(), event.stopImmediatePropagation());
        const focusedBefore = ownerDocument.activeElement,
          timesPointerDownBefore = timesPointerDown;
        return (
          inTurn(() => {
            const focusedNow = ownerDocument.activeElement,
              isRefocused =
                timesPointerDown !== timesPointerDownBefore &&
                focusedBefore instanceof win.HTMLElement &&
                focusedBefore !== focusedNow &&
                focusedBefore.isConnected;
            if (isRefocused)
              focusedBefore.focus({
                preventScroll: !0,
              });
            if ((act(), isRefocused && ownerDocument.activeElement === focusedBefore && focusedNow instanceof win.HTMLElement))
              (focusedNow as HTMLElement).focus({
                preventScroll: !0,
              });
          }),
          !0
        );
      },
      onClick = (event: MouseEvent) => {
        lastPress = isInPane(event) && !isTextInputOrEntryEditor(event.target) ? event : null;
      },
      onKeyDown = (event: KeyboardEvent) => {
        if (!isInPane(event) || !doesKeyOpenSheetPicker(event)) return;
        if (!holdForField(event, () => press(event))) lastPress = event;
      },
      onPaste = (event: ClipboardEvent) => {
        let text = event.clipboardData?.getData('text/plain') ?? '';
        holdForField(event, () => {
          let clipboardData = new DataTransfer();
          clipboardData.setData('text/plain', text);
          let paste = new ClipboardEvent('paste', {
            clipboardData,
            bubbles: !0,
            cancelable: !0,
          });
          if (ownerDocument.activeElement?.dispatchEvent(paste) === !0) write(text);
        });
      },
      onBeforeInput = (event: InputEvent) => {
        let { data, inputType } = event;
        if (!event.cancelable) return;
        if (data !== null) holdForField(event, () => write(data));
        else if (inputType === 'deleteContentBackward') holdForField(event, () => void ownerDocument.execCommand('delete'));
        else if (inputType === 'deleteContentForward') holdForField(event, () => void ownerDocument.execCommand('forwardDelete'));
      };
    return (
      ownerDocument.addEventListener('pointerdown', countPointerDown, !0),
      ownerDocument.addEventListener('click', onClick, !0),
      ownerDocument.addEventListener('keydown', onKeyDown, !0),
      ownerDocument.addEventListener('paste', onPaste, !0),
      ownerDocument.addEventListener('beforeinput', onBeforeInput, !0),
      () => {
        (ownerDocument.removeEventListener('pointerdown', countPointerDown, !0),
          ownerDocument.removeEventListener('click', onClick, !0),
          ownerDocument.removeEventListener('keydown', onKeyDown, !0),
          ownerDocument.removeEventListener('paste', onPaste, !0),
          ownerDocument.removeEventListener('beforeinput', onBeforeInput, !0));
      }
    );
  }, [store, paneRef, always]);
}

export const blankSheetChooser =
  (dispatch: SheetController['dispatch']) =>
  () =>
    dispatch({
      kind: 'sheetAddChosen',
      nameStem: defaultSheetName(),
    });
export const isSameListedSheet = (sheet: ListedSheet, other: ListedSheet | undefined) =>
  sheet.sheetId === other?.sheetId &&
  sheet.name === other.name &&
  sheet.isShown === other.isShown &&
  sheet.isInteractive === other.isInteractive &&
  sheet.isConnectedTable === other.isConnectedTable &&
  sheet.isProtected === other.isProtected &&
  sheet.holdsOpenEntry === other.holdsOpenEntry &&
  sheet.isHidden === other.isHidden &&
  sheet.hasTab === other.hasTab &&
  sheet.areAllOthersHidden === other.areAllOthersHidden &&
  sheet.isAnotherLeftToShow === other.isAnotherLeftToShow &&
  sheet.isWhereAgentWorks === other.isWhereAgentWorks &&
  sheet.isChangedSinceSeen === other.isChangedSinceSeen &&
  sheet.openCommentCount === other.openCommentCount &&
  sheet.renaming?.typed === other.renaming?.typed &&
  sheet.renaming?.refused === other.renaming?.refused &&
  sheet.facesOfOthers === other.facesOfOthers;
export const areSheetListMenuPropsSame = (before: SheetListMenuProps, after: SheetListMenuProps) =>
  isSheetPickerPropsEqual(before, after) &&
  after.onRenameChosen === before.onRenameChosen &&
  after.isChosenForFormula === before.isChosenForFormula &&
  after.onShut === before.onShut;
export const areSheetPickerPropsSame = (before: SheetPickerProps, after: SheetPickerProps) =>
  isSheetPickerPropsEqual(before, after) &&
  after.ref === before.ref &&
  after.isUnfinishedFormulaOpen === before.isUnfinishedFormulaOpen &&
  after.onListOpenChange === before.onListOpenChange &&
  after.onKeyDown === before.onKeyDown &&
  after.isChosenForFormula === before.isChosenForFormula &&
  after.onEditWithAgentChosen === before.onEditWithAgentChosen &&
  after.onImportChosen === before.onImportChosen &&
  after.filesForAgent === before.filesForAgent &&
  after.onFileForAgentChosen === before.onFileForAgentChosen &&
  after.onConnectChosen === before.onConnectChosen &&
  after.lookOnceEventsAreFinished === before.lookOnceEventsAreFinished;
export const sheetListPositionProps = (listedSheets: readonly ListedSheet[], index: number): SheetListPosition => ({
  'aria-posinset': index + 1,
  'aria-setsize': listedSheets.length,
});
export const SHEET_MENU_COLLISION_AVOIDANCE: MenuPopupProps['collisionAvoidance'] = {
  fallbackAxisSide: 'start',
};
export const findSheetPickerNameField = (trigger: Element | null) =>
  trigger?.closest('.sheet-picker')?.querySelector<HTMLElement>('.sheet-name-field') ?? null;
export const withoutSheetRenaming = (listedSheets: ListedSheet[]): ListedSheet[] =>
  listedSheets.map(
    (sheet) =>
      sheet.renaming === null
        ? sheet
        : {
            ...sheet,
            renaming: null,
          },
  );
export const findSheetRowNameField = (trigger: Element | null) =>
  trigger?.closest('[data-sheet-row]')?.querySelector<HTMLElement>('.sheet-name-field') ?? null;

export const isSheetPickerPropsEqual = (before: SheetListProps, after: SheetListProps) =>
  after.listedSheets.length === before.listedSheets.length &&
  after.listedSheets.every((sheet, index) => isSameListedSheet(sheet, before.listedSheets[index])) &&
  after.viewOnlyBecause === before.viewOnlyBecause &&
  after.dispatch === before.dispatch;
export const SheetListMenu = React.memo(function ({
  tabListRef,
  listedSheets,
  viewOnlyBecause,
  onRenameChosen,
  isChosenForFormula,
  onShut,
  dispatch,
}: SheetListMenuProps) {
  let { giveAfterClose } = useLayerFocusContext();
  let { isStaying, onPointerDown, stayIfByMouse } = useViewsCardStaying(onShut);
  let groupRef = React.useRef<HTMLDivElement | null>(null);
  let renamingSheetId = listedSheets.find(({ renaming }) => renaming !== null)?.sheetId;
  let lastRenamingSheetIdRef = React.useRef(renamingSheetId);
  let isBlurringByPressRef = React.useRef(false);
  let pressTrackerRef = React.useRef<ReturnType<typeof createPressTracker> | null>(null);
  React.useEffect(() => {
    let defaultView = groupRef.current?.ownerDocument.defaultView ?? null;
    if (defaultView === null) return;
    let pressTracker = createPressTracker(defaultView);
    pressTrackerRef.current = pressTracker;
    return () => pressTracker.stop();
  }, []);
  React.useLayoutEffect(() => {
    let lastRenamingSheetId = lastRenamingSheetIdRef.current;
    lastRenamingSheetIdRef.current = renamingSheetId;
    let ownerDocument = groupRef.current?.ownerDocument;
    if (lastRenamingSheetId === undefined || renamingSheetId !== undefined) return;
    let wasBlurByPress = isBlurringByPressRef.current;
    isBlurringByPressRef.current = false;
    if (wasBlurByPress) return;
    if (ownerDocument === undefined || ownerDocument.activeElement !== ownerDocument.body || !ownerDocument.hasFocus())
      return;
    (
      [...(groupRef.current?.querySelectorAll('[data-sheet-row]') ?? [])]
        .find((row) => row.getAttribute('data-sheet-row') === lastRenamingSheetId)
        ?.querySelector<HTMLElement>('[role="menuitemradio"]') ?? tabListRef.current
    )?.focus({
      preventScroll: true,
    });
    if (ownerDocument.activeElement === ownerDocument.body) giveAfterClose();
  });
  let rowsOf = (sheetsInGroup: ListedSheet[]) =>
    sheetsInGroup.map((sheet, index) =>
      <div key={sheet.sheetId} role="presentation" data-sheet-row={sheet.sheetId} className="flex items-center gap-xs"><div role="presentation" className="grid min-w-0 flex-1"><Menu.Item {...sheetListPositionProps(sheetsInGroup, index)} {...othersOnSheetDescription(sheet.sheetId, sheet.facesOfOthers)} aria-label={sheetTabLabel(sheet)} ref={sheet.isShown && !isStaying ? centerCheckedItemRef : undefined} className={`col-start-1 row-start-1 min-w-0 self-start ${sheet.renaming === null ? '' : 'invisible'}`} checked={sheet.isShown} checkedRole="radio" checkPosition="trailing" label={sheet.name} onPointerDown={onPointerDown} onClick={(event: React.MouseEvent) => {
                    if (viewOnlyBecause === null && !isChosenForFormula(sheet.sheetId)) stayIfByMouse(event);
                    dispatch({
                      kind: 'sheetChosen',
                      sheetId: sheet.sheetId,
                    });
                  }} onDoubleClick={() => {
                    if (isStaying && viewOnlyBecause === null)
                      dispatch({
                        kind: 'sheetRenameChosen',
                        sheetId: sheet.sheetId,
                      });
                  }}><span className="flex items-center gap-sm"><ListRowTooltip className="block max-w-64">{sheet.name}</ListRowTooltip>{sheet.isChangedSinceSeen &&
                        !sheet.isShown &&
                        <AgentSparkMark className="-ms-1.5 flex-none" />}<ExportReadyCount count={sheet.openCommentCount} />{sheet.facesOfOthers.length > 0 &&
                        <TabFaces faces={sheet.facesOfOthers} />}{isBetaSheet(sheet) &&
                        <span className="ms-auto flex"><BetaBadge /></span>}</span></Menu.Item>{sheet.renaming !== null &&
                  <SheetRowRenameField renaming={sheet.renaming} dispatch={dispatch} />}</div><SheetRowMenu sheet={sheet} placeAmongSheets={sheetListPositionProps(sheetsInGroup, index)} isOnlySheet={listedSheets.length === 1} viewOnlyBecause={viewOnlyBecause} onRenameChosen={onRenameChosen} dispatch={dispatch} /></div>,
    );
  let hiddenSheets = listedSheets.filter(({ isHidden }) => isHidden);
  return <div ref={groupRef} role="presentation" onFocusCapture={() => {
      isBlurringByPressRef.current = false;
    }} onBlurCapture={(event) => {
      isBlurringByPressRef.current = isSheetNameLeftForWindow(event, pressTrackerRef.current?.isUnderWay() === true);
    }}><Menu.Group aria-label={sheetMessages.sheets()}>{rowsOf(listedSheets.filter(({ isHidden }) => !isHidden))}</Menu.Group>{hiddenSheets.length > 0 &&
        <><Menu.Separator /><Menu.Group><Menu.GroupLabel>{sheetMessages.hiddenSheets()}</Menu.GroupLabel>{rowsOf(hiddenSheets)}</Menu.Group></>}</div>;
}, areSheetListMenuPropsSame);
export const SheetPicker = React.memo(function ({
  ref,
  addSheetButton,
  isUnfinishedFormulaOpen,
  onListOpenChange,
  onKeyDown,
  isChosenForFormula,
  onEditWithAgentChosen,
  onImportChosen,
  filesForAgent,
  onFileForAgentChosen,
  onConnectChosen,
  lookOnceEventsAreFinished,
  ...listProps
}: SheetPickerProps) {
  let {
    listedSheets,
    viewOnlyBecause,
    dispatch,
  } = listProps;
  let { afterClose, wasPointerPressedLast } = useLayerFocusContext();
  useSeeChangedSheet(listedSheets, dispatch);
  let sheetsWithTabs = React.useMemo(() => listedSheets.filter(({ hasTab }) => hasTab), [listedSheets]);
  let leaveSheetRenaming = () => {
    if (listedSheets.some(({ renaming }) => renaming !== null))
      dispatch({
        kind: 'sheetNameLeft',
      });
  };
  let addChoices = {
    onBlankChosen: blankSheetChooser(dispatch),
    onImportChosen,
    filesForAgent,
    onFileForAgentChosen,
    onConnectChosen,
  };
  let isAddingOff = isUnfinishedFormulaOpen || listedSheets.some(({ renaming }) => renaming !== null);
  let [isAddMenuOpen, setAddMenuOpen] = React.useState(false);
  let [isListOpen, setListOpen] = React.useState(false);
  let listButtonRef = React.useRef<HTMLElement | null>(null);
  let tabListRef = React.useRef<HTMLDivElement | null>(null);
  let isSomeChangedSheetUnseen = useChangedSheetsAnnounced(listedSheets, tabListRef);
  let [hasListTakenCaret, setListTakenCaret] = React.useState(false);
  let renameOnPickRef = React.useRef(false);
  let renamingSheetId = isListOpen ? listedSheets.find(({ renaming }) => renaming !== null)?.sheetId : undefined;
  let [lastRenamingSheetId, setLastRenamingSheetId] = React.useState(renamingSheetId);
  let [isRenamedSheetGone, setRenamedSheetGone] = React.useState(false);
  let setListOpenAndTell = (isOpen: boolean, event: Event | null) => {
    setListOpen(isOpen);
    if (isOpen) setAddMenuOpen(false);
    setRenamedSheetGone(false);
    onListOpenChange(isOpen, event);
    if (isOpen) leaveSheetRenaming();
    dispatch({
      kind: isOpen ? 'sheetListOpened' : 'sheetListShut',
    });
  };
  let setAddMenuOpenAndTell: MenuOpenChange = (isOpen, event) => {
    if (isOpen && isUnfinishedFormulaOpen) return;
    if (isOpen && isListOpen) setListOpenAndTell(false, event);
    setAddMenuOpen(isOpen);
    onListOpenChange(isOpen, event);
    if (!isOpen) return;
    leaveSheetRenaming();
    dispatch({
      kind: 'sheetListOpened',
    });
  };
  let chooseSheetAfterRename = React.useCallback(
    (sheetId: SheetId) => {
      if (!renameOnPickRef.current) return;
      setListOpen(false);
      onListOpenChange(false, new Event('renamechosen'));
      dispatch({
        kind: 'sheetListShut',
      });
      dispatch({
        kind: 'sheetChosen',
        sheetId,
      });
    },
    [onListOpenChange, dispatch],
  );
  let closeList = React.useCallback(
    (event: Event | null = null) => {
      setListOpen(false);
      onListOpenChange(false, event);
      dispatch({
        kind: 'sheetListShut',
      });
    },
    [onListOpenChange, dispatch],
  );
  let isPolishOn = React.useContext(InFormatMenuContext);
  let popupRoom = usePopupRoomAtFoot(isListOpen, () => listButtonRef.current);
  if (renamingSheetId !== lastRenamingSheetId) {
    setLastRenamingSheetId(renamingSheetId);
    if (lastRenamingSheetId !== undefined && !listedSheets.some(({ sheetId }) => sheetId === lastRenamingSheetId)) {
      setListOpen(false);
      setRenamedSheetGone(true);
    }
  }
  React.useLayoutEffect(() => {
    if (!isRenamedSheetGone) return;
    onListOpenChange(false, new Event('sheetgone'));
    dispatch({
      kind: 'sheetListShut',
    });
  }, [isRenamedSheetGone, onListOpenChange, dispatch]);
  let isRenaming = renamingSheetId !== undefined;
  React.useEffect(() => {
    let defaultView = listButtonRef.current?.ownerDocument.defaultView ?? null;
    if (!isListOpen || defaultView === null) return;
    let onWindowBlur = (event: FocusEvent) =>
      isRenaming ? whenWindowBlurred(defaultView.document, () => closeList(event)) : closeList(event);
    defaultView.addEventListener('blur', onWindowBlur);
    return () => defaultView.removeEventListener('blur', onWindowBlur);
  }, [isListOpen, isRenaming, closeList]);
  return <div ref={ref} role="presentation" className="sheet-picker flex min-w-0 flex-1 items-center gap-md" onMouseDown={preventMouseDownDefault} onKeyDown={onKeyDown}><TooltipGroup>{viewOnlyBecause === 'earlierVersionShown' &&
            <Button variant="ghost" iconOnly icon="Add" aria-label={sheetMessages.addSheet()} disabled />}{viewOnlyBecause === null &&
            <AddSheetButton button={addSheetButton} isOpen={isAddMenuOpen} onOpenChange={setAddMenuOpenAndTell} {...addChoices} />}<Menu.Root modal={false} open={isListOpen} highlightItemOnHover={listedSheets.every(({ renaming }) => renaming === null)} onOpenChange={(isOpen, { event }) => setListOpenAndTell(isOpen, event)}><Tooltip content={sheetMessages.allSheets()} side="top" {...(isListOpen || isAddMenuOpen
                  ? {
                      open: false,
                    }
                  : {})}><MenuTriggerButton ref={listButtonRef} className="sheet-list-trigger" variant="ghost" icon="ListBullet" aria-label={isSomeChangedSheetUnseen ? allSheetsSomeChangedLabel() : sheetMessages.allSheets()} chevron="toolbar">{isSomeChangedSheetUnseen
                    ? <AgentSparkMark className="absolute start-5 top-1" />
                    : null}</MenuTriggerButton></Tooltip><Layers.Menu side="top" align="start" {...(popupRoom ?? (isPolishOn && FUNCTION_LIST_POPUP_OFFSET))} maxVisibleItems={MENU_MAX_VISIBLE_ITEMS} header={<>{viewOnlyBecause === null &&
                      (hasNoFileSources(addChoices)
                        ? <Menu.Item disabled={isAddingOff} onClick={addChoices.onBlankChosen}>{sheetMessages.addSheet()}</Menu.Item>
                        : <Menu.Submenu><Menu.SubmenuTrigger disabled={isAddingOff}>{sheetMessages.addSheet()}</Menu.SubmenuTrigger><Layers.Submenu onMouseDown={preventMouseDownDefault}><AddSheetMenuItems {...addChoices} /></Layers.Submenu></Menu.Submenu>)}{viewOnlyBecause === null && <Menu.Separator />}</>} initialFocus={(openedBy) => {
                  renameOnPickRef.current = openedBy !== 'keyboard' && menuTakesCaretOnSmallTouch(listButtonRef.current);
                  let takesCaret =
                    openedBy === 'keyboard' ||
                    renameOnPickRef.current ||
                    (!wasPointerPressedLast() && menuTakesInitialCaret(listButtonRef.current, afterClose()));
                  setListTakenCaret(takesCaret);
                  return takesCaret;
                }} finalFocus={hasListTakenCaret &&
                  !isRenamedSheetGone &&
                  ((caretAfter) => findSheetPickerNameField(listButtonRef.current) ?? caretAfter())} onMouseDown={preventMouseDownDefault} onKeyDownCapture={(event) => {
                  if (event.target instanceof HTMLInputElement && event.key !== 'Tab') return;
                  let isRepeatedPress = (event.key === 'Enter' || event.key === ' ') && event.repeat;
                  if (event.key !== 'Tab' && !isRepeatedPress) return;
                  event.preventDefault();
                  event.stopPropagation();
                  if (event.key === 'Tab') setListOpenAndTell(false, event.nativeEvent);
                }}><SheetListMenu {...listProps} listedSheets={isListOpen ? listedSheets : withoutSheetRenaming(listedSheets)} tabListRef={tabListRef} onRenameChosen={chooseSheetAfterRename} isChosenForFormula={isChosenForFormula} onShut={closeList} /></Layers.Menu></Menu.Root><SheetTabStrip listedSheets={sheetsWithTabs} isOnlySheet={listedSheets.length === 1} viewOnlyBecause={viewOnlyBecause} tabListRef={tabListRef} isListOpen={isListOpen} isAddMenuOpen={isAddMenuOpen} isUnfinishedFormulaOpen={isUnfinishedFormulaOpen} onMenuOpenChange={(isOpen, event) => {
              if (isOpen) setAddMenuOpen(false);
              onListOpenChange(isOpen, event);
            }} onEditWithAgentChosen={onEditWithAgentChosen} lookOnceEventsAreFinished={lookOnceEventsAreFinished} isChosenForFormula={isChosenForFormula} dispatch={dispatch} /></TooltipGroup>{listedSheets.map(
        ({ sheetId, facesOfOthers }) =>
          facesOfOthers.length > 0 &&
          <OthersOnSheetText key={sheetId} sheetId={sheetId} faces={facesOfOthers} />,
      )}</div>;
}, areSheetPickerPropsSame);

export const PICKER_JUMP_KEYS = /^[afhyz]$/i;

export const doesKeyOpenSheetPicker = (event: KeyboardEvent): boolean => {
  if (event.isComposing || event.keyCode === 229) return !1;
  if (MODIFIER_ONLY_KEY_PATTERN.test(event.key) || isBrowserReservedKey(event)) return !1;
  if (event.key.length > 1) return !0;
  return isCommandHeld(event) ? PICKER_JUMP_KEYS.test(event.key) : isTypingKey(event, IS_APPLE_PLATFORM);
};
