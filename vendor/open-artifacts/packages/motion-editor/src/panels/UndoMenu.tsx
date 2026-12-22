import { createElement, useSyncExternalStore, type ReactElement } from 'react';
import { Undo2 } from 'lucide-react';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { Menu, MenuItem } from '@openartifactsai/ui';
import { redo, undo, useUndo } from '../engine/undo.ts';
import { NOTHING_TO_REDO, NOTHING_TO_UNDO, REDO, UNDO } from '../engine/words.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { MORE_GROUP, registerMoreItem } from '../transport/more.ts';
import { UNDO_OR_REDO } from './words.ts';

const SMALL_TOUCH = '(pointer: coarse) and (max-width: 639.98px)';

/** Undo and Redo leave their menu open, so they can be pressed again, except on a phone. */
function useStepping(): boolean {
  const small = useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(SMALL_TOUCH);
      query.addEventListener('change', changed);
      return () => query.removeEventListener('change', changed);
    },
    () => window.matchMedia(SMALL_TOUCH).matches,
  );
  return !small;
}

/** On a touch screen, where there is no Cmd+Z, the panel's head offers Undo and Redo; elsewhere it is left out. */
export function UndoMenu(): ReactElement {
  const canUndo = useUndo((s) => s.canUndo);
  const canRedo = useUndo((s) => s.canRedo);
  const stays = useStepping();
  return (
    <span className="hidden pointer-coarse:contents" data-video-undo-menu="">
      <Menu align="end" trigger={<ToolButton label={UNDO_OR_REDO} size="md" icon={<Undo2 />} />}>
        <MenuItem disabled={!canUndo} stays={stays} onSelect={undo}>
          {canUndo ? UNDO : NOTHING_TO_UNDO}
        </MenuItem>
        <MenuItem disabled={!canRedo} stays={stays} onSelect={redo}>
          {canRedo ? REDO : NOTHING_TO_REDO}
        </MenuItem>
      </Menu>
    </span>
  );
}

function MoreUndoRows(): ReactElement {
  const canUndo = useUndo((s) => s.canUndo);
  const canRedo = useUndo((s) => s.canRedo);
  const stays = useStepping();
  return (
    <>
      <MenuItem disabled={!canUndo} keys={{ mod: true, key: 'Z' }} hintOnly stays={stays} onSelect={undo}>
        {canUndo ? UNDO : NOTHING_TO_UNDO}
      </MenuItem>
      <MenuItem disabled={!canRedo} keys={{ mod: true, shift: true, key: 'Z' }} hintOnly stays={stays} onSelect={redo}>
        {canRedo ? REDO : NOTHING_TO_REDO}
      </MenuItem>
    </>
  );
}

/** Near the end of the toolbar's More menu while the film can be changed: Undo and Redo. */
export function registerMoreUndo(): () => void {
  return registerMoreItem({
    id: 'undo',
    group: MORE_GROUP.undo,
    order: 0,
    rows: 2,
    shown: () => editingShown(useWorking.getState()),
    render: () => createElement(MoreUndoRows),
  });
}
