import { Avatar, AvatarStack } from '../../kit/avatar.tsx';
import { Icon } from '../../kit/icon.tsx';
import { Badge } from '../../kit/badge.tsx';
import type { FocusEvent } from 'react';
import type { SheetId } from '@openartifactsai/sheets-core';
import type { ListedSheet } from '../../view/page-view.ts';
import { peopleOnSheetText } from '../../i18n/menu-labels.ts';
import * as React from 'react';
import { translateMessage } from '../../i18n/messages.ts';
import { sheetChangedLabel } from '../../editor/words-offered-view.tsx';
import { protectedSheetTabLabel } from '../../messages/protection.ts';
import { labelWithOpenComments } from '../../chips/dropdown-presets.ts';
import { elementScroll, useIsomorphicLayoutEffect, useVirtualizer } from '../../kit/virtual-rows.ts';
import type { VirtualItem, Virtualizer, VirtualizerOptions } from '../../kit/virtual-rows.ts';
/** The faces of the others on a sheet. */
export type FacesOnSheet = ListedSheet['facesOfOthers'];
/** What a sheet's tab is named by: the sheet's name, its open comments, what it shows, and whether it is hidden or protected. */
export type SheetOfTabLabel = Pick<
  ListedSheet,
  'name' | 'openCommentCount' | 'isInteractive' | 'isConnectedTable' | 'isHidden' | 'isProtected' | 'isChangedSinceSeen'
> & {
  /** The sheet is the one shown, whose changes are seen as they come. */
  isShown: boolean;
};
/** Whether a sheet is still in beta: an interactive sheet or a connected table. */
export const isBetaSheet = (sheet: Pick<ListedSheet, 'isInteractive' | 'isConnectedTable'>): boolean => sheet.isInteractive || sheet.isConnectedTable;
export interface TabFacesProps {
  faces: FacesOnSheet;
}
export function BetaBadge() {
  return <Badge variant="neutral" size="xxs" className="flex-none">{translateMessage({
      defaultMessage: 'Beta',
      id: 'mEZQcCanHD',
    })}</Badge>;
}
export function sheetTabLabel(sheet: SheetOfTabLabel): string | undefined {
  if (sheet.isChangedSinceSeen && !sheet.isShown)
    return sheetChangedLabel(
      sheetTabLabel({
        ...sheet,
        isChangedSinceSeen: false,
      }) ?? sheet.name,
    );
  if (sheet.isHidden) {
    let name = translateMessage(
      {
        defaultMessage: '{name}, hidden',
        id: 'EL1t7RW+G3',
      },
      {
        name: sheet.name,
      },
    );
    return (
      sheetTabLabel({
        ...sheet,
        name,
        isHidden: false,
      }) ?? name
    );
  }
  if (sheet.isProtected) {
    let protectedSheet = {
      ...sheet,
      name: protectedSheetTabLabel(sheet.name),
      isProtected: false,
    };
    return sheetTabLabel(protectedSheet) ?? protectedSheet.name;
  }
  if (!isBetaSheet(sheet)) return labelWithOpenComments(sheet.name, sheet.openCommentCount);
  let label = sheet.isInteractive
    ? translateMessage(
        {
          defaultMessage: '{name}, Interactive sheet, Beta',
          id: 'FPYkrFXdQm',
        },
        {
          name: sheet.name,
        },
      )
    : translateMessage(
        {
          defaultMessage: '{name}, Connected table, Beta',
          id: 'N/AMWJAWGX',
        },
        {
          name: sheet.name,
        },
      );
  return labelWithOpenComments(label, sheet.openCommentCount) ?? label;
}
export function TabFaces({ faces }: TabFacesProps) {
  return <span aria-hidden className="flex"><AvatarStack aria-label="" max={MAX_FACES_ON_TAB} size="xs" surplusTooltip={false}>{faces.map(
        ({ userId, name, avatarUrl, color, inkColor }) =>
          (<Avatar key={userId} name={name} src={avatarUrl} style={{
                backgroundColor: color,
                color: inkColor,
              }} />),
      )}</AvatarStack></span>;
}
export interface OthersOnSheetTextProps {
  sheetId: SheetId;
  faces: FacesOnSheet;
}
export function OthersOnSheetText({ sheetId, faces }: OthersOnSheetTextProps) {
  return <span id={othersOnSheetId(sheetId)} aria-hidden data-find-omitted className="sr-only select-none">{peopleOnSheetText(faces.map(({ name }) => name))}</span>;
}

export function useVirtualRows({ estimateKey, followsRowResize, ...options }: VirtualRowsOptions): VirtualRows {
  let rows = useVirtualizer(options);
  ((rows.shouldAdjustScrollPositionOnItemSizeChange = followsRowResize),
    useIsomorphicLayoutEffect(() => {
      if (estimateKey !== void 0) rows.measure();
    }, [rows, estimateKey]));
  let distanceToIndex = React.useCallback(
      (index: number) => {
        let scrolledTo = rows.scrollOffset ?? 0,
          offset = rows.getOffsetForIndex(index)?.[0] ?? scrolledTo;
        return Math.abs(offset - scrolledTo);
      },
      [rows],
    ),
    items = rows.getVirtualItems(),
    totalSize = rows.getTotalSize(),
    firstInView = rows.range?.startIndex;
  return React.useMemo(
    () => ({
      items,
      totalSize,
      firstInView,
      measureElement: rows.measureElement,
      scrollToIndex: rows.scrollToIndex,
      scrollToOffset: rows.scrollToOffset,
      distanceToIndex,
    }),
    [items, totalSize, firstInView, rows, distanceToIndex],
  );
}
/** What a long list of rows draws by, and the rows to draw. */
export interface VirtualRowsOptions extends VirtualizerOptions {
  /** Changes when the estimated heights do, so the rows are measured again. */
  estimateKey?: unknown;
  followsRowResize?: Virtualizer['shouldAdjustScrollPositionOnItemSizeChange'];
}
export interface VirtualRows {
  items: VirtualItem[];
  totalSize: number;
  firstInView: number | undefined;
  measureElement: Virtualizer['measureElement'];
  scrollToIndex: Virtualizer['scrollToIndex'];
  scrollToOffset: Virtualizer['scrollToOffset'];
  /** How far the list would scroll to bring a row to its top. */
  distanceToIndex: (index: number) => number;
}
export interface TabCommentCountProps {
  count: number;
}
export const MAX_FACES_ON_TAB = 3;

export const VIRTUAL_ELEMENT_SCROLL = elementScroll;
export const othersOnSheetId = (sheetId: SheetId) => `others-on-${sheetId}`;
export const othersOnSheetDescription = (sheetId: SheetId, faces: FacesOnSheet) =>
  faces.length === 0
    ? {}
    : {
        'aria-describedby': othersOnSheetId(sheetId),
      };
export const isSheetNameLeftForWindow = ({ target, relatedTarget }: FocusEvent<Element>, isLeaving: boolean) =>
  relatedTarget === null && target.isConnected && target.classList.contains('sheet-name-field') && !isLeaving;
