/** What a Design request names, as its `selectionSnapshot` (pure). */

import { uiFormat } from '../i18n/locale.ts';
import type { Canvas, DesignViewContext } from '@openartifactsai/design-core';
import type { SelectionSnapshot } from '@openartifactsai/runtime';
import { selectionSnapshotOf } from '@openartifactsai/editor-kit';

/**
 * The selection a "Send to agent" names, as its `selectionSnapshot`: the selected elements (labelled as the view
 * context labels them), the selected boards, or objects in canvas.json.
 */
export function designSelectionSnapshot(context: DesignViewContext, selectedCount: number, notes: Canvas['notes'] = {}): SelectionSnapshot | null {
  const where = context.pageName ? uiFormat`Page "${context.pageName}"` : undefined;
  if (context.selected.length) {
    const labelled = new Map((context.selection ?? []).map((item) => [item.id, item]));
    return selectionSnapshotOf({
      kind: 'elements',
      noun: 'element',
      count: Math.max(selectedCount, context.selected.length),
      items: context.selected.map((id) => {
        const known = labelled.get(id);
        return { id, ...(known?.kind ? { kind: known.kind } : {}), ...(known?.label ? { label: known.label } : {}) };
      }),
      ...(where ? { where } : {}),
    });
  }
  if (context.selectedArtboards.length) {
    return selectionSnapshotOf({ kind: 'artboards', noun: 'artboard', items: context.selectedArtboards.map((id) => ({ id })), ...(where ? { where } : {}) });
  }
  if (context.selectedNotes?.length) {
    return selectionSnapshotOf({
      kind: 'objects',
      noun: 'object',
      count: context.selectedNotesCount,
      items: context.selectedNotes.map(id => {
        const item = notes[id];
        const label = (item?.name || item?.alt || item?.text)?.trim().slice(0, 120);
        return { id, kind: item?.video ? 'video' : item?.kind ?? 'note', ...(label ? { label } : {}) };
      }),
      ...(where ? { where } : {}),
    });
  }
  return null;
}
