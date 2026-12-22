import type { CellId } from '../model/workbook.ts';
import type { Edit } from '@openartifactsai/sheets-core';

export interface TypedEntry {
  text: string;
  typedIn: CellId;
}

export function typedEntryOfAct(edit: Edit): TypedEntry | null {
  if (edit.kind === 'enterInCells') {
    let { cells, typedIn, text } = edit;
    return {
      text,
      typedIn: {
        sheetId: cells.sheetId,
        rowId: typedIn.r,
        columnId: typedIn.c,
      },
    };
  }
  if (edit.kind !== 'enter' || edit.entry.kind !== 'text') return null;
  let { sheetId, cell, entry } = edit;
  return {
    text: entry.text,
    typedIn: {
      sheetId,
      rowId: cell.r,
      columnId: cell.c,
    },
  };
}
