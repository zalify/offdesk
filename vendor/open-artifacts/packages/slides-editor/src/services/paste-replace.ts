/**
 * Paste to replace (`Shift+Cmd/Ctrl+R` or stage context menu): replaces the
 * selected element(s) with the elements currently in memory clipboard while
 * keeping the replaced element's position and slot in paint order.
 */

import {
  insertNodes,
  nodeAt,
  pinnedRectOf,
  removeNodes,
  setNodeRect,
  type NodePath,
  type SlideNode,
} from '@openartifactsai/slides-core';
import { announce } from '@openartifactsai/editor-kit';
import { toast } from '@openartifactsai/ui';
import { uiText } from '../i18n/locale.ts';
import { readMemoryElements } from './clipboard.ts';
import { changeCurrent, currentSlide, editableEntry, selectedPaths, selectionLockRefusal } from './commands.ts';
import { useView } from '../state/view.ts';

export function canPasteToReplace(): boolean {
  const view = useView.getState();
  if (!view.current || !editableEntry(view.current)) return false;
  if (selectedPaths().length === 0 || selectionLockRefusal() !== null) return false;
  return readMemoryElements() !== null;
}

export function pasteToReplace(): boolean {
  const slide = currentSlide();
  const paths = selectedPaths();
  if (!slide || paths.length === 0) return false;
  if (selectionLockRefusal() !== null) return false;
  const incoming = readMemoryElements();
  if (!incoming || incoming.length === 0) return false;

  const anchorPath = paths[0]!;
  const anchorNode = nodeAt(slide, anchorPath);
  const anchorRect = anchorNode ? pinnedRectOf(anchorNode) : null;

  let insertedPaths: NodePath[] = [];
  const changed = changeCurrent(uiText('Paste to replace'), (current) => {
    const without = removeNodes(current, paths);
    let nextNodes: SlideNode[] = incoming;
    if (anchorRect && incoming.length === 1) {
      const only = incoming[0]!;
      const onlyRect = pinnedRectOf(only);
      if (onlyRect) {
        nextNodes = [
          {
            ...only,
            style: {
              ...only.style,
              position: 'absolute',
              left: `${anchorRect.x}px`,
              top: `${anchorRect.y}px`,
              width: `${anchorRect.w}px`,
              height: `${anchorRect.h}px`,
            },
          },
        ];
      }
    }
    const insertAt = Math.min(anchorPath[0] ?? without.children.length, without.children.length);
    const insertedSlide = insertNodes(without, [], insertAt, nextNodes);
    insertedPaths = nextNodes.map((_, i) => [insertAt + i]);
    if (anchorRect && incoming.length === 1 && insertedPaths[0]) {
      return setNodeRect(insertedSlide, insertedPaths[0], anchorRect);
    }
    return insertedSlide;
  });

  if (changed) {
    if (insertedPaths.length > 0) useView.getState().select(insertedPaths);
    toast.add({ title: uiText('Selection replaced') });
    announce(uiText('Selection replaced'));
  }
  return changed;
}
