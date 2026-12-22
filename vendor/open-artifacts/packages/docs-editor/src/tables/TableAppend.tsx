/** The two plus buttons add at the end of the table, with the caret level with the button. */
import { announce } from '@openartifactsai/editor-kit';
import { Tip } from '@openartifactsai/editor-kit/react';
import { Plus } from 'lucide-react';
import { TableMap } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { isTable } from '../editor/schema.ts';
import type { TableControlProps } from './place.ts';
import { insertAction, refOf, targetOf } from './table-menu.ts';

/** The row (or column) of the table at `pos` level with the pointer, by the cells of its last column (or row). */
function lineAt(view: EditorView, pos: number, kind: 'row' | 'col', at: number): number {
  const node = view.state.doc.nodeAt(pos);
  if (!node || !isTable(node)) return 0;
  const map = TableMap.get(node);
  const count = kind === 'row' ? map.height : map.width;
  for (let index = 0; index < count; index++) {
    const offset = kind === 'row' ? map.map[index * map.width + map.width - 1]! : map.map[(map.height - 1) * map.width + index]!;
    const dom = view.nodeDOM(pos + 1 + offset);
    if (!(dom instanceof HTMLElement)) continue;
    const box = dom.getBoundingClientRect();
    if (kind === 'row' ? at < box.bottom : at < box.right) return index;
  }
  return count - 1;
}

export function TableAppend({ view, target, frame }: TableControlProps): ReactNode {
  const append = (kind: 'row' | 'col', event: ReactMouseEvent) => {
    if (!view.editable) return;
    const { tablePos: pos, table } = target;
    const map = TableMap.get(table);
    const line = lineAt(view, pos, kind === 'col' ? 'row' : 'col', kind === 'col' ? event.clientY : event.clientX);
    const index = kind === 'col' ? line * map.width + map.width - 1 : (map.height - 1) * map.width + line;
    const cell = targetOf(view.state, pos + 1 + map.map[index]!);
    if (!cell) return;
    insertAction(kind === 'col' ? 'addColumnAfter' : 'addRowAfter', refOf(cell), announce).run(view);
    view.focus();
    if (kind === 'col') frame.wrapper.scrollLeft = frame.wrapper.scrollWidth;
  };

  const button = (kind: 'row' | 'col') => {
    const col = kind === 'col';
    const label = col ? 'Add column' : 'Add row';
    // Keep the + beside the visible part of a tall table. Narrow margins use a smaller gap first.
    const gap = Math.max(2, Math.min(8, frame.endRoom - 24));
    const width = gap + Math.max(16, Math.min(24, frame.endRoom - 2));
    const top = Math.max(frame.top + Math.max(0, (frame.firstHeight - 24) / 2), Math.min(frame.visibleTop > frame.top ? frame.visibleTop + 8 : frame.top, frame.bottom - 24));
    const style = col
      ? { left: frame.right + Math.min(0, frame.endRoom - width), top, width, height: 24, paddingLeft: gap, '--gap': `${gap}px` }
      : { left: frame.left, top: frame.bottom, width: 24, height: 30, paddingTop: 6 };
    return (
      <Tip label={label} side={col ? 'right' : 'bottom'}>
        <button
          type="button"
          tabIndex={-1}
          aria-label={label}
          data-table-append={kind}
          className="table-append absolute z-20"
          style={style as CSSProperties}
          onMouseDown={event => event.preventDefault()}
          onClick={event => append(kind, event)}
        >
          <Plus strokeWidth={1.5} />
        </button>
      </Tip>
    );
  };
  return (
    <>
      {frame.showEnd && button('col')}
      {button('row')}
    </>
  );
}
