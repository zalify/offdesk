import { type NodePath, type TableScope } from '@openartifactsai/slides-core';
import { usePickedLines } from './started.ts';
import { useView } from './view.ts';

export function useTableScope(path: NodePath): TableScope {
  const picked = usePickedLines(s => s.picked);
  const edit = useView(s => s.textEdit);
  const key = path.join('.');
  if (picked?.path === key) return picked;
  return edit?.cell && edit.path.join('.') === key ? { cell: edit.cell } : null;
}
