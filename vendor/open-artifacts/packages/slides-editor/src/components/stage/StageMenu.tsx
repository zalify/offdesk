/**
 * The stage's right-click menu: element commands when something is
 * selected, otherwise paste, select all and the slide's own commands.
 */

import { uiFormat, uiText } from '../../i18n/locale.ts';
import { useEffect, useState, type ReactNode } from 'react';
import {
  BringToFront,
  ClipboardPaste,
  Copy,
  Crop,
  Group,
  ImageUp,
  Lock,
  LockOpen,
  MessageCircle,
  Paintbrush,
  Scissors,
  Sparkles,
  Scaling,
  SendToBack,
  Trash2,
  Type,
  Ungroup,
} from 'lucide-react';
import { hasHeaderRow, isMergedCell, isTextual, nodeAt, samePath, TABLE_MOVES, tableLineMove, type NodePath, type TableNode } from '@openartifactsai/slides-core';
import { MenuCheckboxItem, MenuItem, MenuSeparator, MenuSubmenu, toast } from '@openartifactsai/ui';
import { useView } from '../../state/view.ts';
import { cropRefusal } from './crop.ts';
import { beginCrop } from './crop-session.ts';
import { OthersCursorsRow } from '../Presence.tsx';
import { tableTarget, type TableTarget } from '../../lib/table-target.ts';
import type { TableChange } from '../../lib/cell-reentry.ts';
import type { MenuCloseReason } from '../ContextMenu.tsx';
import { activeEditor, cellMenuFromKeyboard, focusEditorAtEnd } from '../TextEditor.tsx';
import { lockMenuRow } from '../../lib/locks.ts';
import { hasMemory, pasteFromMemory } from '../../services/clipboard.ts';
import { canPasteToReplace, pasteToReplace } from '../../services/paste-replace.ts';
import { countOtherSlideMatches, updateOnOtherSlides } from '../../services/template-updates.ts';
import { chooseReplacement } from '../../services/assets.ts';
import { openRegenerate, useRegenerateOffer } from '../../services/regenerate.ts';
import { canComment, elementAnchor, requestAnchoredComment } from '../../services/comments.ts';
import {
  copyStyle,
  currentSlide,
  deleteSelection,
  duplicateSelection,
  editableEntry,
  enterSelection,
  groupSelection,
  pasteStyle,
  reorderSelection,
  reorderWouldMove,
  selectAll,
  selectAllBlocked,
  selectedPaths,
  selectionLockRefusal,
  toggleSelectionLock,
  ungroupSelection,
  editTable,
  moveTableLines,
  reenterCell,
  setTableHeader,
  tableAddRefusal,
  tableRemoveRefusal,
  unmergeTableCells,
} from '../../services/commands.ts';
import { lineWords } from '../../lib/table-lines.ts';
import { announce } from '@openartifactsai/editor-kit';
import { SlideMenuItems } from '../SlideMenu.tsx';
import { useStageGesture } from './store.ts';
import { startScale } from '../../services/scale.ts';
import { MOD } from '@openartifactsai/editor-kit';


/** Runs the browser's copy / cut so the document clipboard handlers write the payload. */
function clipboardCommand(command: 'copy' | 'cut'): void {
  // A menu click is a user gesture: the browser fires the copy / cut event.
  if (!document.execCommand(command)) toast.add({ title: uiFormat`Use ${MOD}${command === 'copy' ? 'C' : 'X'} to ${command}` });
}

/** The cell menu opened from the keyboard while typing in the cell, until the menu closes. */
let keyboardCellMenu: { target: TableTarget; rowChosen: boolean } | null = null;

/**
 * Where the focus goes as the stage menu closes. A cell menu opened from the
 * keyboard hands typing back to its cell: on Escape here, after a row or
 * column command once the table has changed. Otherwise it goes back where it was.
 */
export function stageMenuFocus(reason: MenuCloseReason): HTMLElement | null | undefined {
  const menu = keyboardCellMenu;
  keyboardCellMenu = null;
  if (!menu?.target.cell) return undefined;
  if (menu.rowChosen) return null;
  if (reason !== 'escape') return undefined;
  const { slide, path, cell } = menu.target;
  const edit = useView.getState().textEdit;
  const typing = edit?.slideId === slide && edit.cell && samePath(edit.path, path) && edit.cell[0] === cell[0] && edit.cell[1] === cell[1];
  if (typing && activeEditor()) setTimeout(focusEditorAtEnd, 0);
  else reenterCell(slide, path, cell);
  return null;
}

/** "Regenerate picture…", for a picture that was generated (one with a provenance record) and can be made again. */
function RegenerateItem({ path, src }: { path: NodePath; src: string | undefined }): ReactNode {
  const offer = useRegenerateOffer(src);
  if (offer === null) return null;
  return (
    <MenuItem icon={<Sparkles className="size-4" />} data={{ 'data-regenerate': offer.route }} onSelect={() => openRegenerate(path, offer)}>
      {uiText('Regenerate image\u2026')}
    </MenuItem>
  );
}

/** Items of the stage menu. */
export function StageMenuItems(): ReactNode {
  // Opened while typing, Cut, Copy and Duplicate leave their keys to the text.
  const [typingAtOpen] = useState(() => useView.getState().textEdit !== null);
  const [cellAtOpen] = useState(() => useView.getState().textEdit?.cell ?? null);
  const view = useView.getState();
  const slide = currentSlide();
  const editable = editableEntry(view.current) !== null;
  const paths = selectedPaths();
  if (!slide || !view.current) return null;

  if (paths.length === 0) {
    const allLocked = selectAllBlocked();
    return (
      <>
        {editable ? (
          <MenuItem icon={<ClipboardPaste className="size-4" />} keys={{ mod: true, key: 'V' }} disabled={!hasMemory()} onSelect={() => pasteFromMemory()}>
            {uiText('Paste')}
          </MenuItem>
        ) : null}
        <MenuItem keys={{ mod: true, key: 'A' }} disabled={allLocked !== null} title={allLocked ?? undefined} onSelect={selectAll}>
          {uiText('Select all')}
        </MenuItem>
        {canComment() ? (
          <MenuItem icon={<MessageCircle className="size-4" />} onSelect={() => requestAnchoredComment(elementAnchor(slide, null))}>
            {uiText('Comment on slide')}
          </MenuItem>
        ) : null}
        <MenuSeparator />
        <MenuItem keys={{ mod: true, key: '0' }} onSelect={() => useView.getState().setZoom('fit')}>
          {uiText('Fit the slide')}
        </MenuItem>
        <OthersCursorsRow />
        <MenuSeparator />
        <SlideMenuItems ids={[view.current]} />
      </>
    );
  }

  const single = paths.length === 1 ? paths[0]! : null;
  const node = single ? nodeAt(slide, single) : undefined;
  const isGroup = node?.kind === 'box' && node.group;
  const locked = selectionLockRefusal();
  const lockedCopy = selectionLockRefusal('duplicate');
  const lockedGroup = selectionLockRefusal('ungroup');
  const lockRow = lockMenuRow(slide, paths);
  const why = (reason: string | null) => ({ disabled: reason !== null, title: reason ?? undefined });
  const lockedTable = locked !== null;
  return (
    <>
      {editable ? (
        <MenuItem icon={<Scissors className="size-4" />} keys={{ mod: true, key: 'X' }} hintOnly={typingAtOpen} {...why(locked)} onSelect={() => clipboardCommand('cut')}>
          {uiText('Cut')}
        </MenuItem>
      ) : null}
      <MenuItem icon={<Copy className="size-4" />} keys={{ mod: true, key: 'C' }} hintOnly={typingAtOpen} onSelect={() => clipboardCommand('copy')}>
        {uiText('Copy')}
      </MenuItem>
      {editable ? (
        <>
          <MenuItem icon={<ClipboardPaste className="size-4" />} keys={{ mod: true, key: 'V' }} disabled={!hasMemory()} onSelect={() => pasteFromMemory()}>
            {uiText('Paste')}
          </MenuItem>
          <MenuItem
            icon={<ClipboardPaste className="size-4" />}
            keys={{ mod: true, shift: true, key: 'R' }}
            disabled={!canPasteToReplace()}
            onSelect={() => pasteToReplace()}
          >
            {uiText('Paste to replace')}
          </MenuItem>
          {single && node && countOtherSlideMatches(slide.id, node) > 0 ? (
            <MenuItem onSelect={() => updateOnOtherSlides(single)}>
              {uiText('Update on other slides')}
            </MenuItem>
          ) : null}
          <MenuItem keys={{ mod: true, key: 'D' }} hintOnly={typingAtOpen} {...why(lockedCopy)} onSelect={duplicateSelection}>
            {uiText('Duplicate')}
          </MenuItem>
          <MenuItem
            icon={lockRow.label === 'Lock' ? <Lock className="size-4" /> : <LockOpen className="size-4" />}
            keys={{ mod: true, shift: true, key: 'L' }}
            {...why(lockRow.refusal)}
            onSelect={toggleSelectionLock}
          >
            {lockRow.label === 'Lock' ? uiText('Lock') : uiText('Unlock')}
          </MenuItem>
          {cellAtOpen && node?.kind === 'table' && single && !lockedTable ? (
            <TableDeleteMenu table={node} path={single} cell={cellAtOpen} />
          ) : (
            <MenuItem icon={<Trash2 className="size-4" />} keys={{ key: 'Backspace' }} danger {...why(locked)} onSelect={deleteSelection}>
              {uiText('Delete')}
            </MenuItem>
          )}
          <MenuSeparator />
          {node && isTextual(node) ? (
            <MenuItem icon={<Type className="size-4" />} keys={{ key: 'Enter' }} onSelect={enterSelection}>
              {uiText('Edit text')}
            </MenuItem>
          ) : null}
          {node?.kind === 'image' && single ? (
            <MenuItem
              icon={<Crop className="size-4" />}
              {...why(locked ?? cropRefusal(slide, single))}
              onSelect={() => beginCrop(single)}
            >
              {uiText('Crop')}
            </MenuItem>
          ) : null}
          {node?.kind === 'image' && single && !node.video?.link ? (
            <MenuItem
              icon={<ImageUp className="size-4" />}
              onSelect={() => void chooseReplacement(single, node.video?.src ? 'video' : 'image')}
            >
              {node.video?.src ? uiText('Replace video') : uiText('Replace image')}
            </MenuItem>
          ) : null}
          {node?.kind === 'image' && single && !node.video ? <RegenerateItem path={single} src={node.src} /> : null}
          {node?.kind === 'table' && single ? <TableMenuItems table={node} path={single} /> : null}
          <MenuItem icon={<BringToFront className="size-4" />} keys={{ key: ']' }} {...why(locked ?? (reorderWouldMove('front') ? null : uiText('Already at the front')))} onSelect={() => reorderSelection('front')}>
            {uiText('Bring to front')}
          </MenuItem>
          <MenuItem keys={{ mod: true, key: ']' }} {...why(locked)} onSelect={() => reorderSelection('forward')}>
            {uiText('Bring forward')}
          </MenuItem>
          <MenuItem keys={{ mod: true, key: '[' }} {...why(locked)} onSelect={() => reorderSelection('backward')}>
            {uiText('Send backward')}
          </MenuItem>
          <MenuItem icon={<SendToBack className="size-4" />} keys={{ key: '[' }} {...why(locked ?? (reorderWouldMove('back') ? null : uiText('Already at the back')))} onSelect={() => reorderSelection('back')}>
            {uiText('Send to back')}
          </MenuItem>
          <MenuSeparator />
          {paths.length > 1 ? (
            <MenuItem icon={<Group className="size-4" />} keys={{ mod: true, key: 'G' }} {...why(locked)} onSelect={groupSelection}>
              {uiText('Group')}
            </MenuItem>
          ) : null}
          {isGroup ? (
            <MenuItem icon={<Ungroup className="size-4" />} keys={{ mod: true, shift: true, key: 'G' }} {...why(lockedGroup)} onSelect={ungroupSelection}>
              {uiText('Ungroup')}
            </MenuItem>
          ) : null}
          <MenuItem icon={<Scaling className="size-4" />} keys={{ key: 'K' }} {...why(locked)} onSelect={startScale}>
            {uiText('Scale\u2026')}
          </MenuItem>
          <MenuItem icon={<Paintbrush className="size-4" />} keys={{ mod: true, alt: true, key: 'C' }} onSelect={copyStyle}>
            {uiText('Copy style')}
          </MenuItem>
          <MenuItem keys={{ mod: true, alt: true, key: 'V' }} disabled={!view.styleClipboard} onSelect={pasteStyle}>
            {uiText('Paste style')}
          </MenuItem>
        </>
      ) : null}
      {canComment() && single ? (
        <>
          <MenuSeparator />
          <MenuItem icon={<MessageCircle className="size-4" />} onSelect={() => requestAnchoredComment(elementAnchor(slide, single))}>
            {uiText('Comment')}
          </MenuItem>
        </>
      ) : null}
    </>
  );
}

/**
 * Rows and columns of a selected table: around the cell being typed in, or
 * at the end (adding) and the last one (removing) otherwise. The table and
 * cell are taken as the menu opens; the commands check them when chosen.
 */
function TableMenuItems({ table, path }: { table: TableNode; path: NodePath }): ReactNode {
  const [opened] = useState(() => {
    const { textEdit: edit, current } = useView.getState();
    return tableTarget(current ?? '', path, table, edit?.cell && samePath(edit.path, path) ? edit.cell : undefined);
  });
  const [keyboard] = useState(() => opened.cell !== undefined && cellMenuFromKeyboard(opened.slide, opened.path, opened.cell));
  const cell = opened.cell ?? null;
  // The cell is outlined on the stage while the menu is open.
  useEffect(() => {
    if (!opened.cell) return;
    useStageGesture.getState().set({ menuCell: opened });
    if (keyboard) keyboardCellMenu = { target: opened, rowChosen: false };
    return () => {
      if (useStageGesture.getState().menuCell === opened) useStageGesture.getState().set({ menuCell: null });
    };
  }, [opened, keyboard]);
  const change = (kind: TableChange, at: number): void => {
    if (keyboardCellMenu?.target === opened) keyboardCellMenu.rowChosen = true;
    editTable(opened.path, kind, at, opened, keyboard);
  };
  const addRow = tableAddRefusal(table, 'row');
  const addColumn = tableAddRefusal(table, 'column');
  const header = hasHeaderRow(table);
  const moves = cell
    ? TABLE_MOVES.flatMap((move) => {
        const line = tableLineMove(table, cell, move);
        return line ? [{ move, line }] : [];
      })
    : [];
  const removeRow = tableRemoveRefusal(table, 'row');
  const removeColumn = tableRemoveRefusal(table, 'column');
  return (
    <>
      {cell ? (
        <>
          <MenuSubmenu label={uiText('Insert')}>
            {header && cell[0] === 0 ? null : (
              <MenuItem disabled={addRow !== null} title={addRow ?? undefined} onSelect={() => change('addRow', cell[0])}>
                {uiText('Row above')}
              </MenuItem>
            )}
            <MenuItem disabled={addRow !== null} title={addRow ?? undefined} onSelect={() => change('addRow', cell[0] + 1)}>
              {uiText('Row below')}
            </MenuItem>
            <MenuItem disabled={addColumn !== null} title={addColumn ?? undefined} onSelect={() => change('addColumn', cell[1])}>
              {uiText('Column left')}
            </MenuItem>
            <MenuItem disabled={addColumn !== null} title={addColumn ?? undefined} onSelect={() => change('addColumn', cell[1] + 1)}>
              {uiText('Column right')}
            </MenuItem>
          </MenuSubmenu>
          {moves.length ? (
            <MenuSubmenu label={lineWords.move}>
              {moves.map(({ move, line }) => (
                <MenuItem
                  key={move}
                  onSelect={() => {
                    if (keyboardCellMenu?.target === opened) keyboardCellMenu.rowChosen = true;
                    const row = line.axis === 'row';
                    moveTableLines(opened.path, line.axis, [line.from], line.to > line.from ? line.to + 1 : line.to, () => announce(lineWords.moved(row)));
                  }}
                >
                  {lineWords.moveTo[move]}
                </MenuItem>
              ))}
            </MenuSubmenu>
          ) : null}
          {cell[0] === 0 ? (
            <>
              <MenuSeparator />
              <MenuCheckboxItem
                checked={header}
                closeOnClick
                onCheckedChange={(on) => {
                  if (keyboardCellMenu?.target === opened) keyboardCellMenu.rowChosen = true;
                  setTableHeader(opened.path, on, () => announce(lineWords.headerNow(on)));
                }}
              >
                {lineWords.header}
              </MenuCheckboxItem>
            </>
          ) : null}
          {isMergedCell(table.rows[cell[0]]?.cells[cell[1]]) ? (
            <MenuItem
              onSelect={() => {
                if (keyboardCellMenu?.target === opened) keyboardCellMenu.rowChosen = true;
                unmergeTableCells(opened.path, cell[0], cell[1]);
              }}
            >
              {uiText('Unmerge cells')}
            </MenuItem>
          ) : null}
        </>
      ) : (
        <>
          <MenuItem disabled={addRow !== null} onSelect={() => editTable(opened.path, 'addRow', undefined, opened)}>
            {uiText('Add a row')}
          </MenuItem>
          <MenuItem disabled={addColumn !== null} onSelect={() => editTable(opened.path, 'addColumn', undefined, opened)}>
            {uiText('Add a column')}
          </MenuItem>
          <MenuItem disabled={removeRow !== null} onSelect={() => editTable(opened.path, 'removeRow', undefined, opened)}>
            {uiText('Remove the last row')}
          </MenuItem>
          <MenuItem disabled={removeColumn !== null} onSelect={() => editTable(opened.path, 'removeColumn', undefined, opened)}>
            {uiText('Remove the last column')}
          </MenuItem>
        </>
      )}
      <MenuSeparator />
    </>
  );
}

/** Delete in a cell's menu: the cell's row, its column, or the whole table; just the table when it has one row and one column. */
function TableDeleteMenu({ table, path, cell }: { table: TableNode; path: NodePath; cell: readonly [number, number] }): ReactNode {
  const [opened] = useState(() => tableTarget(useView.getState().current ?? '', path, table, cell));
  const removeRow = tableRemoveRefusal(table, 'row');
  const removeColumn = tableRemoveRefusal(table, 'column');
  const tableItem = (label: string) => (
    <MenuItem icon={<Trash2 className="size-4" />} keys={{ key: 'Backspace' }} danger onSelect={deleteSelection}>
      {label}
    </MenuItem>
  );
  if (removeRow !== null && removeColumn !== null) return tableItem(uiText('Delete table'));
  const remove = (axis: 'row' | 'column'): void => {
    if (keyboardCellMenu?.target === opened) keyboardCellMenu.rowChosen = true;
    editTable(opened.path, axis === 'row' ? 'removeRow' : 'removeColumn', axis === 'row' ? cell[0] : cell[1], opened);
  };
  return (
    <MenuSubmenu label={uiText('Delete')} icon={<Trash2 className="size-4" />}>
      {removeRow === null ? (
        <MenuItem danger onSelect={() => remove('row')}>
          {uiText('Row')}
        </MenuItem>
      ) : null}
      {removeColumn === null ? (
        <MenuItem danger onSelect={() => remove('column')}>
          {uiText('Column')}
        </MenuItem>
      ) : null}
      {tableItem(lineWords.table)}
    </MenuSubmenu>
  );
}
