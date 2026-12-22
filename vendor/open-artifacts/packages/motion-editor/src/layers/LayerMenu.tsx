/**
 * The menu of a picked layer: on the picture (a right click in its frame, or the context menu key on it) and on its
 * row in the Layers list. Duplicate and Lock first; on the picture Properties, then Hide (Delete for a duplicate);
 * on a row Show or Hide.
 */

import type { ReactElement } from 'react';
import type { LayerRow } from '@openartifactsai/motion-stage/protocol';
import { Menu, MenuItem, MenuSeparator } from '@openartifactsai/ui';
import { DELETE, DUPLICATE, LOCK, LOCKED_WHY, OBJECT_ACTIONS, PROPERTIES, UNLOCK } from '../objects/words.ts';
import { isLocked } from './place-edit.ts';
import { duplicatePicked, duplicateRefusal, hideOffered, isTwin, lockable, lockLayer, removeLayer, setLayerHidden } from './layer-actions.ts';
import { appearanceRow } from './tints.ts';
import * as words from './words.ts';

export interface LayerMenuAt {
  x: number;
  y: number;
  row: LayerRow;
  /** Where the menu was asked for: the picture or the row. */
  on: 'picture' | 'row';
}

export function LayerMenu({ at, hidden, onProperties, onClose }: { at: LayerMenuAt; hidden: boolean; onProperties: () => void; onClose: () => void }): ReactElement {
  const { row, on } = at;
  const locked = isLocked(appearanceRow(row));
  const twin = isTwin(row);
  const noCopy = duplicateRefusal(row);
  const canLock = lockable(row);
  const offered = hideOffered(row);
  return (
    <Menu
      open
      at={{ x: at.x, y: at.y }}
      onOpenChange={(next) => (next ? undefined : onClose())}
      trigger={<span aria-hidden="true" className="pointer-events-none fixed size-0" style={{ left: at.x, top: at.y }} />}
    >
      <div role="none" aria-label={OBJECT_ACTIONS} data-layer-menu={on}>
        <MenuItem keys={{ mod: true, key: 'D' }} hintOnly disabled={noCopy !== undefined} title={noCopy} onSelect={() => void duplicatePicked(row)}>
          {DUPLICATE}
        </MenuItem>
        {canLock ? (
          <MenuItem keys={{ mod: true, shift: true, key: 'L' }} hintOnly onSelect={() => void lockLayer(row, !locked)}>
            {locked ? UNLOCK : LOCK}
          </MenuItem>
        ) : null}
        {on === 'picture' ? (
          <>
            <MenuSeparator />
            <MenuItem onSelect={onProperties}>{PROPERTIES}</MenuItem>
            <MenuSeparator />
            {twin ? (
              <MenuItem danger disabled={locked} title={locked ? LOCKED_WHY : undefined} onSelect={() => void removeLayer(row)}>
                {DELETE}
              </MenuItem>
            ) : (
              <MenuItem {...(locked ? {} : { keys: { key: 'Backspace' }, hintOnly: true })} onSelect={() => void removeLayer(row)}>
                {words.HIDE}
              </MenuItem>
            )}
          </>
        ) : offered ? (
          <>
            <MenuSeparator />
            <MenuItem onSelect={() => void setLayerHidden(row, !hidden)}>{hidden ? words.SHOW : words.HIDE}</MenuItem>
          </>
        ) : null}
      </div>
    </Menu>
  );
}
