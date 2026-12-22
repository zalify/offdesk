import { scrollToShowSelection, selectedArea, areaOfPosition, moveActiveCellTo } from '../selection/model.ts';
import { cellEndCornerOnScreen, hitTestGrid } from '../grid/geometry.ts';
import { layoutOfView } from '../grid/layout.ts';
import { withNoEffects } from '../state/transitions.ts';
import { endEntryOnPointerPress } from '../editor/commit-entry.ts';
import { selectionAtPointer, pressOnGrid } from '../selection/pointer.ts';
import { isPointerTargetSelected, withoutOtherRanges, isCellOutsideLineRanges, isAreaWithin } from '../selection/several-ranges.ts';
import { sortColumnsPointedAtOf } from './sort-menu.ts';
import type { Menu, PageState } from '../state/initial-state.ts';
import type { ReadsWithTextMeasurer } from '../state/controller.ts';
import type { PageTransition } from '../state/transitions.ts';
import type { PagePoint } from '../comments/page-comments.ts';
import type { GridHit } from '../grid/geometry.ts';
import type { CellId } from '../model/workbook.ts';
/** How the context bar asks for its menu: the bar's height, and whether a key asked. */
export interface ContextBarMenuAsk {
  height: number;
  isByKey: boolean;
}
/** A menu to open: what it holds, and any other parts to set on it. */
export type MenuToOpen = Pick<Menu, 'holds'> & Partial<Menu>;
export function openContextBarMenu(state: PageState, workbook: ReadsWithTextMeasurer, point: PagePoint, { height, isByKey }: ContextBarMenuAsk): PageState {
  if (state.mode.kind === 'editing') return state;
  let activeCellPosition = workbook.positionOfCell(state.activeCell);
  let shownState = activeCellPosition === null ? state : scrollToShowSelection(state, workbook);
  let pointAbove = {
    x: point.x,
    y: point.y - MENU_POINTER_GAP,
  };
  let place =
    activeCellPosition === null
      ? menuPlaceNear(state, pointAbove, height + 2 * MENU_POINTER_GAP)
      : {
          at: cellEndCornerOnScreen(activeCellPosition, shownState, layoutOfView(shownState, workbook), shownState),
          side: null,
        };
  return {
    ...shownState,
    contextBarMenu: null,
    menu: {
      ...place,
      isAskedByKey: isByKey,
      holds: 'all',
      isOfContextBar: true,
    },
  };
}
export function openMenuAtActiveCell(state: PageState, workbook: ReadsWithTextMeasurer, menu: MenuToOpen): PageState {
  let activeCellPosition = workbook.positionOfCell(state.activeCell);
  if (activeCellPosition === null) return state;
  let shownState = scrollToShowSelection(state, workbook);
  let cornerOnScreen = cellEndCornerOnScreen(activeCellPosition, shownState, layoutOfView(shownState, workbook), shownState);
  return {
    ...shownState,
    contextBarMenu: null,
    menu: {
      at: cornerOnScreen,
      side: null,
      isAskedByKey: false,
      isOfContextBar: true,
      ...menu,
    },
  };
}
/** Opens the menu of the cells: at the active cell when asked by key, or where the pointer pressed, selecting what it pressed on first. */
export function openContextMenu(state: PageState, point: PagePoint | null, workbook: ReadsWithTextMeasurer): PageTransition {
  let isEditing = state.mode.kind === 'editing';
  let stateWithoutDragging = {
    ...state,
    dragging: null,
  };
  if (point === null) {
    let activeCellPosition = workbook.positionOfCell(state.activeCell);
    if (activeCellPosition === null || isEditing) return withNoEffects(state);
    let shownState = scrollToShowSelection(stateWithoutDragging, workbook);
    return withNoEffects({
      ...shownState,
      menu: {
        at: cellEndCornerOnScreen(activeCellPosition, shownState, layoutOfView(shownState, workbook), shownState),
        side: null,
        isAskedByKey: true,
        holds: 'all',
      },
    });
  }
  let pointedAt = hitTestGrid(point, state, layoutOfView(state, workbook));
  if (pointedAt === null) return withNoEffects(state);
  if (isEditing) return endEntryOnPointerPress(state, workbook, selectionAtPointer(state, workbook, point));
  let menu: Menu = {
    at: point,
    side: null,
    isAskedByKey: false,
    holds: 'all',
  };
  if (isPointerTargetSelected(state, pointedAt, workbook)) {
    let sortColumnsPointedAt = {
      sortColumnsPointedAt: sortColumnsPointedAtOf(state, workbook, pointedAt),
      isOnCellsApart: isCellOutsideLineRanges(state, pointedAt, workbook),
    };
    return withNoEffects({
      ...stateWithoutDragging,
      menu: {
        ...menu,
        ...sortColumnsPointedAt,
      },
    });
  }
  let { state: pressedState, effects } = pressOnGrid(
    withoutOtherRanges(state),
    {
      ...point,
      isShiftHeld: false,
    },
    workbook,
  );
  return {
    state: {
      ...pressedState,
      dragging: null,
      menu,
    },
    effects,
  };
}

/** Where a menu of the cells opens from outside the grid, and on which cell; null for the active cell, asked by key. */
export interface MenuOpenedAt {
  opensAt: PagePoint;
  on: CellId | null;
}
/** Opens the menu of the cells at a point outside the grid, moving to the cell it is on unless that cell is selected. */
export function openMenuAt(state: PageState, workbook: ReadsWithTextMeasurer, { opensAt, on }: MenuOpenedAt): PageTransition {
  let [position, area] = [workbook.positionOfCell(on ?? state.activeCell), selectedArea(state, workbook)];
  if (position === null || (on !== null && on.sheetId !== state.sheetId)) return withNoEffects(state);
  if (state.mode.kind === 'editing') return on === null ? withNoEffects(state) : endEntryOnPointerPress(state, workbook, on);
  let menu: Menu = {
    at: opensAt,
    side: null,
    isAskedByKey: on === null,
    holds: 'all',
  };
  if (on !== null && (area === null || !isAreaWithin(areaOfPosition(position), area)))
    return withNoEffects({
      ...moveActiveCellTo(state, workbook, on, 'pointer'),
      menu,
    });
  let sortColumnsPointedAt = sortColumnsPointedAtOf(state, workbook, {
    kind: 'cell',
    ...position,
  });
  return withNoEffects({
    ...state,
    menu: {
      ...menu,
      sortColumnsPointedAt,
    },
  });
}
export const menuPlaceNear = ({ gridHeight }: Pick<PageState, 'gridHeight'>, point: PagePoint, height: number): Pick<Menu, 'at' | 'side'> =>
  point.y > gridHeight / 2
    ? {
        at: point,
        side: 'top',
      }
    : {
        at: {
          x: point.x,
          y: point.y + height,
        },
        side: 'bottom',
      };
export const MENU_POINTER_GAP = 6;
export const openMenuWith = (state: PageState, workbook: ReadsWithTextMeasurer, menu: Menu | null, menuChange: MenuToOpen): PageState =>
  menu === null
    ? openMenuAtActiveCell(state, workbook, menuChange)
    : {
        ...state,
        menu: {
          ...menu,
          ...menuChange,
        },
      };
