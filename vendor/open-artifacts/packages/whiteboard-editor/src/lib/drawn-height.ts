/**
 * How tall a new item draws before the page has drawn it: laid out on a
 * canvas the way an image export draws it, with the page's fonts.
 */

import { TABLE_CELL_PADDING, TEXT_LINE_HEIGHT, tableColumnIds, tableRowIds, textStyleForSize, type TableElement, type TextElement } from '@openartifactsai/whiteboard-core';
import { tableCellShape, tableHeadWeight, textAlignOf } from '../export/look.ts';
import { layoutRasterTextLines, rasterTableRowHeight, type MeasureContext } from '../export/raster-text.ts';

let context: CanvasRenderingContext2D | null | undefined;

/** How tall a table draws: each row as tall as its cell with the most lines. */
function tableHeight(ctx: MeasureContext, table: TableElement): number {
  let height = 0;
  for (const rowId of tableRowIds(table)) {
    let px = 16;
    const counts = tableColumnIds(table).map((columnId, at) => {
      const shape = tableCellShape(table, rowId, columnId);
      const style = textStyleForSize(shape.size ?? 'body');
      if (at === 0) px = style.px;
      const font = { px: style.px, weight: shape.hollow !== true ? tableHeadWeight(table) : style.weight, bold: style.bold };
      return layoutRasterTextLines(ctx, shape.text, font, shape.w - 2 * TABLE_CELL_PADDING.padX, textAlignOf(shape)).length;
    });
    height += rasterTableRowHeight(counts, px);
  }
  return height;
}

/** The height a text or table item draws at; `undefined` where there is no canvas to lay it out on. */
export function drawnHeight(element: TableElement | TextElement): number | undefined {
  context ??= typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (context === null) return undefined;
  if (element.type === 'table') return tableHeight(context, element);
  const style = textStyleForSize(element.size);
  return layoutRasterTextLines(context, element.text, style, element.wrap ?? Number.POSITIVE_INFINITY, 'left').length * style.px * TEXT_LINE_HEIGHT;
}
