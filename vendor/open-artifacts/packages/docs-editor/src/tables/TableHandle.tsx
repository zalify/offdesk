/**
 * The handle left of the table under the pointer: dragged, it moves the whole table to where it is dropped (never into
 * a table); clicked, it opens the table's menu (comment on it, react to it, how it looks, delete it). Tables are the
 * only blocks with a handle, and only writers see it.
 */
import { announce } from '@openartifactsai/editor-kit';
import { ChromeMenuItem, ChromeMenuLabel, ChromeMenuSeparator, Tip } from '@openartifactsai/editor-kit/react';
import type { Node as PMNode } from 'prosemirror-model';
import { Plugin } from 'prosemirror-state';
import { CellSelection, TableMap } from 'prosemirror-tables';
import type { EditorView } from 'prosemirror-view';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type SelectionActionKey, useSelectionActions } from '../app/selection-actions.ts';
import { followBlockDrag, startBlockDrag } from '../editor/block-drag.ts';
import { useEditor } from '../editor/format.ts';
import { droppingTableInTable, isTable } from '../editor/schema.ts';
import { suggestingNow } from '../suggest/mode.ts';
import type { TableControlProps } from './place.ts';
import { AnchoredMenu } from './AnchoredMenu.tsx';
import { type FindTable, type LookContext, tableLookRows } from './table-look.ts';

/** The handle's side, as tables.css draws it. */
const HANDLE = 26;
interface TableRef {
  bid: string | null;
  pos: number;
}

const tableOf = (dom: Node | null): HTMLTableElement | null =>
  dom instanceof HTMLTableElement ? dom : dom instanceof HTMLElement ? dom.querySelector('table') : null;

/** The table now: by its id, else what is still at its place. */
function resolveTable(doc: PMNode, hover: TableRef): { node: PMNode; pos: number } | null {
  if (hover.bid) {
    let found: { node: PMNode; pos: number } | null = null;
    doc.descendants((node, pos) => {
      if (found || node.isTextblock) return false;
      if (!isTable(node) || node.attrs.bid !== hover.bid) return true;
      found = { node, pos };
      return false;
    });
    return found;
  }
  const node = hover.pos < doc.content.size ? doc.nodeAt(hover.pos) : null;
  return node && isTable(node) ? { node, pos: hover.pos } : null;
}

function selectTable(view: EditorView, table: { node: PMNode; pos: number }): void {
  const map = TableMap.get(table.node);
  const start = table.pos + 1;
  view.dispatch(view.state.tr.setSelection(CellSelection.create(view.state.doc, start + map.map[0]!, start + map.map[map.map.length - 1]!)));
  view.focus();
  announce('Whole table selected');
}

/** A table dropped into a table is refused (the schema keeps the drop cursor out of tables too). */
export function tableDropPlugin(): Plugin {
  return new Plugin({
    props: {
      handleDrop(view, event) {
        const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
        return !!at && droppingTableInTable(view, at.pos);
      },
    },
  });
}

/** Comment and React, as the selection toolbar offers them, for the whole table. */
const TABLE_ACTIONS: readonly SelectionActionKey[] = ['comment', 'react'];

/** How the table looks on the page now, for its menu's rows. */
function lookContext(view: EditorView, table: { node: PMNode; pos: number }): LookContext {
  const element = tableOf(view.nodeDOM(table.pos));
  const holder = element?.parentElement?.parentElement;
  const width = element?.getBoundingClientRect().width ?? 0;
  const text = holder?.getBoundingClientRect().width ?? 0;
  let hasExplicitWidths = false;
  table.node.descendants(node => {
    if (hasExplicitWidths) return false;
    if (node.type.spec.tableRole === 'cell' && Array.isArray(node.attrs.colwidth) && node.attrs.colwidth.some((w: unknown) => typeof w === 'number' && w > 0)) {
      hasExplicitWidths = true;
      return false;
    }
    return !node.isTextblock;
  });
  const cols = TableMap.get(table.node).width;
  return {
    suggesting: suggestingNow(),
    topLevel: view.state.doc.resolve(table.pos).depth === 0,
    fillsText: text > 0 && width >= text - 2,
    startsRight: !!element && getComputedStyle(element).direction === 'rtl',
    canFitToText: hasExplicitWidths || table.node.attrs.align === 'full' || (text > 0 && width > text + 2),
    tooWideToFit: text > 0 && cols * 52 > text,
  };
}

/** The table's menu, opened from its handle. */
function TableMenu({ view, find, at, onClose }: { view: EditorView; find: FindTable; at: { left: number; top: number }; onClose(): void }): ReactNode {
  const actions = useSelectionActions(each => each.actions);
  useEditor(hold => hold.state);
  const table = find(view);
  if (!table) return null;
  const offered = TABLE_ACTIONS.flatMap(key => {
    const action = actions[key];
    return action ? [{ key, action }] : [];
  });
  const rows = tableLookRows(table.node, find, lookContext(view, table), announce);
  return (
    <AnchoredMenu left={at.left} top={at.top} open side="bottom" align="start" onClose={onClose}>
      {offered.map(({ key, action }) => {
        const Icon = action.icon;
        return (
          <ChromeMenuItem
            key={key}
            icon={<Icon className="size-4" />}
            onSelect={() => {
              const now = find(view);
              if (!now) return;
              selectTable(view, now);
              if (action.available()) action.run(view.dom);
            }}
          >
            {action.label}
          </ChromeMenuItem>
        );
      })}
      {rows.map(row => (
        <TableLookItem key={row.key} view={view} row={row} />
      ))}
      <ChromeMenuSeparator />
      <ChromeMenuItem
        danger
        onSelect={() => {
          const now = find(view);
          if (!now) return;
          view.dispatch(view.state.tr.delete(now.pos, now.pos + now.node.nodeSize).scrollIntoView());
          view.focus();
          announce('Table deleted');
        }}
      >
        Delete table
      </ChromeMenuItem>
    </AnchoredMenu>
  );
}

function TableLookItem({ view, row }: { view: EditorView; row: ReturnType<typeof tableLookRows>[number] }): ReactNode {
  return (
    <>
      {row.separated ? <ChromeMenuSeparator /> : null}
      {row.group ? <ChromeMenuLabel>{row.group}</ChromeMenuLabel> : null}
      <ChromeMenuItem checked={row.checked} disabled={row.disabledReason !== undefined} reason={row.disabledReason} onSelect={() => row.run(view)}>
        {row.label}
      </ChromeMenuItem>
    </>
  );
}

export function TableHandle({ view, target, frame, visible, hold }: TableControlProps & { visible: boolean }): ReactNode {
  const stopPassing = useRef<(() => void) | null>(null);
  const [dragging, setDragging] = useState(false);
  const [menu, setMenu] = useState<TableRef | null>(null);
  useEffect(() => () => stopPassing.current?.(), []);
  const gap = matchMedia('(pointer:coarse)').matches ? 14 : 6;
  // When the margin is too narrow, tuck the dots above the table instead of covering a cell.
  const above = frame.startRoom < HANDLE + gap;
  const left = Math.max(frame.left - frame.startRoom, frame.left - (above ? 30 : HANDLE + gap));
  const top = frame.top + (above ? -21 : Math.max(0, (frame.firstHeight - HANDLE) / 2));
  const close = () => {
    setMenu(null);
    hold(null);
    requestAnimationFrame(() => {
      if (!view.isDestroyed && view.editable) view.focus();
    });
  };
  return (
    <div className="absolute z-20" style={{ left, top }} data-table-handle="">
      <Tip label="More actions" side="left" disabled={dragging || !!menu}>
        <button
          type="button"
          tabIndex={-1}
          draggable
          aria-label="More actions"
          aria-haspopup="menu"
          aria-expanded={!!menu}
          className="table-handle"
          data-testid="table-more"
          data-hidden={!visible && !above ? '' : undefined}
          data-dragging={dragging || menu ? '' : undefined}
          onMouseDown={event => event.stopPropagation()}
          onClick={() => {
            if (menu) return close();
            hold('handle');
            setMenu({ pos: target.tablePos, bid: target.table.attrs.bid });
          }}
          onDragStart={event => {
            hold('handle');
            setDragging(true);
            startBlockDrag(view, target.tablePos, frame.table, event);
            stopPassing.current = followBlockDrag(view, () => {
              stopPassing.current = null;
              setDragging(false);
              hold(null);
            });
          }}
          onDragEnd={() => {
            stopPassing.current?.();
            view.dragging = null;
          }}
        />
      </Tip>
      {menu && <TableMenu view={view} find={each => resolveTable(each.state.doc, menu)} at={{ left: 0, top: HANDLE + 4 }} onClose={close} />}
    </div>
  );
}
