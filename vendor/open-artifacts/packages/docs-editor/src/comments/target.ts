/**
 * Whether what a new thread is on is still in its tab when the thread is posted. Words, a paragraph or cells deleted
 * while the comment was being written would leave the thread loose from the start, so it is not posted: the person is
 * told what went, and keeps the words they wrote.
 */
import type { DocState } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import { type DocAnchor, anchorRanges } from './anchor.ts';
import { rangeOfBlock, rangeOfIds } from './anchor-map.ts';

export const TEXT_GONE = 'The text you were commenting on was deleted.';
export const PARAGRAPH_GONE = 'The paragraph you were commenting on was deleted.';
export const CELL_GONE = 'The cell you were commenting on was deleted.';
export const CELLS_GONE = 'The cells you were commenting on were deleted.';

/** A thread whose target went before it was posted. */
export class TargetGone extends Error {
  readonly code = 'target_gone';
}

const isCell = (node: PMNode) => node.type.name === 'cell';

/**
 * What of `anchor` is gone from `doc` (the tab as `shadow` holds it), said for the person; `null` while it is there.
 * It is there as the comment marks find it: any place of its words, the block, any of its cells.
 */
export function goneTarget(anchor: DocAnchor, doc: PMNode, shadow: DocState): string | null {
  switch (anchor.kind) {
    case 'doc':
      return null;
    case 'words':
      return anchorRanges(anchor).some(({ range }) => rangeOfIds(doc, shadow, range)) ? null : TEXT_GONE;
    case 'block': {
      const at = rangeOfBlock(doc, anchor.block);
      return at && !isCell(at.node) ? null : PARAGRAPH_GONE;
    }
    case 'cell': {
      const at = rangeOfBlock(doc, anchor.cell);
      return at && isCell(at.node) ? null : CELL_GONE;
    }
    case 'cells':
      return anchor.cells.some(cell => {
        const at = rangeOfBlock(doc, cell);
        return at && isCell(at.node);
      })
        ? null
        : CELLS_GONE;
  }
}
