import { Menu } from '../../kit/menu.tsx';
import { askAgentOrEditLabel } from '../../i18n/find-labels.ts';
import type { ListedSheet, ViewOnlyBecause } from '../../view/page-view.ts';
import type { SheetController } from '../../state/controller.ts';
import * as React from 'react';
import type { SheetId } from '@openartifactsai/sheets-core';
import { InFormatMenuContext, watchCompositionAfterFocus } from '../toolbar-tooltip.tsx';
import { disabledByViewOnly } from '../why-not.tsx';
import { sheetMessages } from '../../i18n/sheet-messages.ts';
import { copiedSheetNameAffixes } from '../../i18n/sheet-names.ts';
import { MenuItemWithWhyOff } from '../menu-item-why-off.tsx';
import { Layers } from '../repeated-key-guards.tsx';
import { keepFocusOrBlur } from '../../grid/zoom-gestures.ts';
import { whenBlurredToNothing } from '../../grid/focus-left.tsx';
import { isAddressComposing } from '../address-field.tsx';
import { rowsInViewOfAllText, alsoHidesCellsText } from '../../tables/filter-messages.ts';
import type { RecordCountsOfFilter } from '../../tables/own-filters.ts';
import { OverflowTooltip } from '../../kit/tooltip.tsx';
import { COLUMN_HEADER_HEIGHT } from '../../grid/cell-metrics.ts';
import { DEFAULT_ROW_HEIGHT } from '../../grid/cell-metrics-values.ts';
import { sheetNotDeletableReason } from '../../i18n/change-labels.ts';
import { protectionMessages } from '../../messages/protection.ts';
/** Where a tab stands among the tabs. */
export interface PlaceAmongTabs {
  index: number;
  count: number;
}
export interface SheetTabMenuItemsProps {
  sheet: ListedSheet;
  isOnlySheet: boolean;
  placeAmongTabs?: PlaceAmongTabs;
  viewOnlyBecause: ViewOnlyBecause | null;
  onRenameChosenInList?: () => void;
  /** Asks the agent to change a sheet whose controls it drew; null when the agent can't be asked. */
  onEditWithAgentChosen?: ((sheetId: SheetId) => void) | null;
  dispatch: SheetController['dispatch'];
}
export function SheetTabMenuItems({
  sheet: { sheetId, isInteractive, isHidden, areAllOthersHidden, isAnotherLeftToShow, isShown },
  isOnlySheet,
  placeAmongTabs,
  viewOnlyBecause,
  onRenameChosenInList,
  onEditWithAgentChosen = null,
  dispatch,
}: SheetTabMenuItemsProps) {
  let editAction = disabledByViewOnly(viewOnlyBecause);
  let unlessLastShown = (reason: string | null) =>
    editAction.disabled || isAnotherLeftToShow
      ? editAction
      : {
          disabled: true,
          disabledReason: reason,
        };
  let hideAction = isHidden ? editAction : unlessLastShown(areAllOthersHidden ? sheetMessages.onlyVisibleSheetIsNotHidden() : null);
  let deleteAction = unlessLastShown(sheetNotDeletableReason(isOnlySheet, areAllOthersHidden));
  let canEdit = viewOnlyBecause !== 'readOnly';
  let isPolishOn = React.useContext(InFormatMenuContext);
  let hideLabel = isPolishOn ? sheetMessages.hideThisSheet() : sheetMessages.hideSheet();
  let unhideLabel = isPolishOn ? sheetMessages.unhideThisSheet() : sheetMessages.unhideSheet();
  let askAgentItems =
    isInteractive &&
    onEditWithAgentChosen !== null &&
    (<><Menu.Item {...(!isPolishOn && {
            icon: 'Chats',
          })} {...editAction} onClick={() => onEditWithAgentChosen(sheetId)}>{askAgentOrEditLabel(isPolishOn)}</Menu.Item><Menu.Separator /></>);
  let renameItem = <Menu.Item {...(!isPolishOn && {
      icon: 'Edit',
    })} {...editAction} keepOpen={onRenameChosenInList !== undefined} onClick={() => {
      onRenameChosenInList?.();
      dispatch({
        kind: 'sheetRenameChosen',
        sheetId,
      });
    }}>{isPolishOn ? sheetMessages.renameThisSheet() : sheetMessages.renameSheet()}</Menu.Item>;
  let duplicateItem = <Menu.Item {...(!isPolishOn && {
      icon: 'Copy',
    })} {...editAction} onClick={() =>
      dispatch({
        kind: 'sheetDuplicateChosen',
        sheetId,
        wordsAroundName: copiedSheetNameAffixes(),
      })}>{isPolishOn ? sheetMessages.duplicateThisSheet() : sheetMessages.duplicateSheet()}</Menu.Item>;
  let protectItem = <Menu.Item {...(!isPolishOn && {
      icon: 'Lock',
    })} {...editAction} onClick={() =>
      dispatch({
        kind: 'protectionAsked',
        of: {
          sheetId,
        },
      })}>{isPolishOn ? sheetMessages.protectThisSheet() : protectionMessages.protect()}</Menu.Item>;
  let copyLinkItem = <Menu.Item {...(!isPolishOn && {
      icon: 'Link',
    })} {...(isShown
      ? {
          shortcut: 'alt+cmd+l',
        }
      : {})} onClick={() =>
      dispatch({
        kind: 'sheetLinkCopyChosen',
        sheetId,
      })}>{isPolishOn ? sheetMessages.copyLinkToThisSheet() : sheetMessages.copyLinkToSheet()}</Menu.Item>;
  let moveLeftItem =
    placeAmongTabs !== undefined &&
    (<Menu.Item {...(!isPolishOn && {
        icon: 'ArrowLeft',
      })} {...(placeAmongTabs.index === 0 ? DISABLED_WITHOUT_REASON : editAction)} onClick={() =>
        dispatch({
          kind: 'sheetMoveChosen',
          sheetId,
          toIndex: placeAmongTabs.index - 1,
        })}>{sheetMessages.moveSheetLeft()}</Menu.Item>);
  let moveRightItem =
    placeAmongTabs !== undefined &&
    (<Menu.Item {...(!isPolishOn && {
        icon: 'ArrowRight',
      })} {...(placeAmongTabs.index === placeAmongTabs.count - 1 ? DISABLED_WITHOUT_REASON : editAction)} onClick={() =>
        dispatch({
          kind: 'sheetMoveChosen',
          sheetId,
          toIndex: placeAmongTabs.index + 1,
        })}>{sheetMessages.moveSheetRight()}</Menu.Item>);
  let hideItem = <MenuItemWithWhyOff {...(!isPolishOn && {
      icon: isHidden ? 'Eye' : 'EyeSlash',
    })} disabled={hideAction.disabled} whyOff={hideAction.disabledReason} onClick={() =>
      dispatch({
        kind: isHidden ? 'sheetUnhideChosen' : 'sheetHideChosen',
        sheetId,
      })}>{isHidden ? unhideLabel : hideLabel}</MenuItemWithWhyOff>;
  let deleteItem = <MenuItemWithWhyOff variant="danger" {...(!isPolishOn && {
      icon: 'Trash',
    })} disabled={deleteAction.disabled} whyOff={deleteAction.disabledReason} onClick={() =>
      dispatch({
        kind: 'sheetDeleteChosen',
        sheetId,
      })}>{isPolishOn ? sheetMessages.deleteThisSheet() : sheetMessages.deleteSheet()}</MenuItemWithWhyOff>;
  if (!isPolishOn)
    return <>{canEdit && askAgentItems}{canEdit && renameItem}{canEdit && duplicateItem}{canEdit && protectItem}{copyLinkItem}{canEdit && moveLeftItem}{canEdit && moveRightItem}{canEdit && hideItem}{canEdit && deleteItem}</>;
  if (!canEdit) return copyLinkItem;
  return <>{askAgentItems}{renameItem}{duplicateItem}{copyLinkItem}<Menu.Separator />{protectItem}{hideItem}{placeAmongTabs !== undefined &&
        placeAmongTabs.count > 1 &&
        <><Menu.Separator /><Menu.Submenu><Menu.SubmenuTrigger>{sheetMessages.moveSheet()}</Menu.SubmenuTrigger><Layers.Submenu>{placeAmongTabs.index > 0 && moveLeftItem}{placeAmongTabs.index < placeAmongTabs.count - 1 && moveRightItem}</Layers.Submenu></Menu.Submenu></>}<Menu.Separator />{deleteItem}</>;
}
export interface SheetNameFieldProps {
  renaming: NonNullable<ListedSheet['renaming']>;
  whyNotId: string;
  dispatch: SheetController['dispatch'];
}
export function SheetNameField({ renaming: { typed, refused }, whyNotId, dispatch }: SheetNameFieldProps) {
  let fieldRef = React.useRef<HTMLInputElement | null>(null);
  let focusField = React.useEffectEvent(() => {
    let field = fieldRef.current;
    if (field === null) return;
    field.focus({
      preventScroll: true,
    });
    if (field.ownerDocument.activeElement !== field)
      dispatch({
        kind: 'sheetRenameDropped',
      });
    watchCompositionAfterFocus(field);
  });
  let isComposingRef = React.useRef(false);
  React.useEffect(() => focusField(), []);
  return <input ref={fieldRef} className="sheet-name-field" aria-label={sheetMessages.sheetName()} aria-invalid={refused !== null} aria-describedby={refused === null ? undefined : whyNotId} spellCheck={false} autoComplete="off" autoCorrect="off" value={typed} onChange={({ target }) =>
      dispatch({
        kind: 'sheetNameTyped',
        text: target.value,
      })} onFocus={({ currentTarget }) => {
      if (!isComposingRef.current) currentTarget.select();
      isComposingRef.current = true;
    }} onBlur={({ relatedTarget, currentTarget }) => {
      if (relatedTarget !== null)
        dispatch({
          kind: 'sheetNameLeft',
          mayComeBack: false,
        });
      else
        keepFocusOrBlur(currentTarget, () =>
          whenBlurredToNothing(currentTarget, () =>
            dispatch({
              kind: 'sheetNameLeft',
              mayComeBack: true,
            }),
          ),
        );
    }} onMouseDown={(event) => event.stopPropagation()} onKeyDown={(event) => {
      event.stopPropagation();
      if (isAddressComposing(event.nativeEvent)) return;
      if (event.repeat || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      dispatch({
        kind: event.key === 'Enter' ? 'sheetNameEntered' : 'sheetRenameDropped',
      });
    }} />;
}

/** How the page lays out around the tabs: low and narrow, whether the tools may dock over the tabs, and whether the tabs still fit. */
export interface NarrowLayout {
  isLow: boolean;
  mayToolsDock: boolean;
  isRoomForTabs: boolean;
}
export function useNarrowLayout(overGridRef: React.RefObject<HTMLElement | null>, zoom: number): NarrowLayout {
  let [layout, setLayout] = React.useState(WIDE_LAYOUT),
    barHeightRef = React.useRef(TAB_STRIP_HEIGHT);
  return (
    React.useLayoutEffect(() => {
      let overGrid = overGridRef.current,
        win = overGrid?.ownerDocument.defaultView;
      if (overGrid === null || win === null || win === void 0) return;
      let [narrowMedia, coarsePointerMedia] = [win.matchMedia(NARROW_MEDIA), win.matchMedia(COARSE_POINTER_MEDIA_QUERY)],
        measure = () => {
          let barHeight = heightOf(overGrid.parentElement?.querySelector(':scope > .sheet-bar'));
          if (barHeight > 0) barHeightRef.current = barHeight;
          let room = roomAboveTabs(heightOf(overGrid), barHeight, barHeightRef.current),
            toolsHeight = heightOf(overGrid.querySelector('.sheet-card-of-tools')),
            isRoomForTabs = hasRoomForTabs(room, toolsHeight > 0 ? toolsHeight : TAB_STRIP_HEIGHT, zoom);
          setLayout((layoutBefore) =>
            layoutBefore.mayToolsDock && layoutBefore.isRoomForTabs === isRoomForTabs
              ? layoutBefore
              : {
                  isLow: !0,
                  mayToolsDock: !0,
                  isRoomForTabs,
                },
          );
        },
        resizeObserver = new win.ResizeObserver(measure),
        onMediaChange = () => {
          if ((resizeObserver.disconnect(), !narrowMedia.matches || coarsePointerMedia.matches)) {
            setLayout(narrowMedia.matches ? LOW_LAYOUT : WIDE_LAYOUT);
            return;
          }
          (measure(), resizeObserver.observe(overGrid));
        };
      return (
        onMediaChange(),
        narrowMedia.addEventListener('change', onMediaChange),
        coarsePointerMedia.addEventListener('change', onMediaChange),
        () => {
          (resizeObserver.disconnect(),
            narrowMedia.removeEventListener('change', onMediaChange),
            coarsePointerMedia.removeEventListener('change', onMediaChange));
        }
      );
    }, [overGridRef, zoom]),
    layout
  );
}
export interface RowsInViewProps {
  records: RecordCountsOfFilter | null;
  cellsBesideOutOfView: string;
}
export function RowsInView({ records, cellsBesideOutOfView }: RowsInViewProps) {
  if (records === null && cellsBesideOutOfView === '') return null;
  return <p className="sheet-rows-in-view text-body">{records !== null &&
        <span className="flex-none tabular-nums">{rowsInViewOfAllText(records)}</span>}{cellsBesideOutOfView !== '' &&
        <OverflowTooltip className="min-w-0 truncate">{alsoHidesCellsText(cellsBesideOutOfView)}</OverflowTooltip>}</p>;
}
export const NARROW_MEDIA = ['(width<640px)', '(height<22rem)'].join(' and ');
export const COARSE_POINTER_MEDIA_QUERY = '(pointer:coarse)';
export const LEAST_GRID_HEIGHT = COLUMN_HEADER_HEIGHT + 1 + DEFAULT_ROW_HEIGHT;
export const TAB_STRIP_HEIGHT = 36;
export const roomAboveTabs = (height: number, barHeight: number, barHeightLastSeen: number) =>
  height - (barHeight > 0 ? 0 : barHeightLastSeen);
export const hasRoomForTabs = (room: number, tabsHeight: number, zoom: number) => room >= LEAST_GRID_HEIGHT * zoom + tabsHeight;
export const WIDE_LAYOUT: NarrowLayout = {
  isLow: !1,
  mayToolsDock: !1,
  isRoomForTabs: !0,
};
export const LOW_LAYOUT: NarrowLayout = {
  isLow: !0,
  mayToolsDock: !1,
  isRoomForTabs: !0,
};
export const heightOf = (element: Element | null | undefined) => element?.getBoundingClientRect().height ?? 0;
export const DISABLED_WITHOUT_REASON = {
  disabled: true,
  disabledReason: null,
};
export const TAB_GAP = 4;
export const TAB_SHRINK = 0.8;
