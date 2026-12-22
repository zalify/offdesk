/**
 * Where the selection bar anchors while a table cell is selected. The table's
 * row and column handles sit just outside it, so the bar stands clear of the
 * whole table (and the handle band above it) rather than over the cell. A table
 * taller than {@link TABLE_BAR_TALL} on screen keeps the bar on the cell, near
 * what was picked.
 */

export interface ScreenBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Tables up to this many screen pixels tall move the bar off themselves. */
export const TABLE_BAR_TALL = 360;

/**
 * The box the bar is placed against: the cell's left and width, the table's
 * top and height grown by the room its handles take above and below.
 */
export function tableBarBox(cell: ScreenBox, table: ScreenBox, room: { above: number; below: number }): ScreenBox {
  if (table.height > TABLE_BAR_TALL) return cell;
  return {
    left: cell.left,
    width: cell.width,
    top: table.top - room.above,
    height: table.height + room.above + room.below,
  };
}
