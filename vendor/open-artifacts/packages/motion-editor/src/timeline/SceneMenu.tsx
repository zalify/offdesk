import { videoFlags } from '../host/flags.ts';
import { Fragment, useState, type ReactElement, type ReactNode } from 'react';
import { hideScene } from '../recut/actions.ts';
import { pause } from '../engine/actions.ts';
import { HIDE_SCENE } from '../recut/words.ts';
import { EyeOff, Ellipsis, MessageSquarePlus, Trash2 } from 'lucide-react';
import { ConfirmDialog, Menu, MenuItem, MenuSeparator } from '@openartifactsai/ui';
import { askDeleteScene } from '../agent/requests.ts';
import { commentOnStretch, filmComments } from '../comments/comments.ts';
import { useFilm } from '../stores/film.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { useSceneMenu, type SceneMenuContext } from './scene-menu.ts';
import type { PartSpan } from './timeline-math.ts';
import * as words from './words.ts';

type SceneDialog = (close: () => void) => ReactNode;

/** A scene card's menu: ask for a change (a comment over the scene), the items other parts add, and the request to delete it. */
/**
 * `open` and `onOpenChange` let the scene's card open the menu from the keyboard; the card is the tab stop, so the
 * menu's own button is left out of the Tab order.
 */
export function SceneMenu({ span, count, open, onOpenChange }: { span: PartSpan; count: number; open?: boolean; onOpenChange?: (open: boolean) => void }): ReactElement | null {
  const canAsk = useWorking((s) => s.canAsk);
  const agent = useWorking((s) => s.name);
  const writable = useWorking(editingShown);
  const added = useSceneMenu((s) => s.items);
  const [confirming, setConfirming] = useState(false);
  const [dialog, setDialog] = useState<SceneDialog | null>(null);
  const canComment = filmComments.canComment();
  const items = writable ? added : added.filter((item) => item.writes !== true);
  // A part cut from a scene by hand is joined back, not deleted.
  const piece = useFilm((s) => s.clock?.parts[span.index]?.piece !== undefined);
  const canHide = videoFlags().hideScenes && writable && count > 1 && span.key !== null;
  const working = useWorking((s) => s.activity === 'working');
  const canDelete = canAsk && count > 1 && !piece;
  if (!canDelete && !canComment && items.length === 0) return null;
  const number = span.index + 1;
  const context: SceneMenuContext = { span, showDialog: (next) => setDialog(() => next) };
  return (
    <>
      <Menu
        side="top"
        align="start"
        open={open}
        onOpenChange={onOpenChange}
        trigger={
          <button
            type="button"
            aria-label={words.sceneOptions(span.label, number)}
            data-scene-menu={span.index}
            tabIndex={onOpenChange === undefined ? undefined : -1}
            className="flex size-[18px] items-center justify-center rounded text-chrome-muted hover:bg-chrome-hover hover:text-chrome-fg"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <Ellipsis className="size-3.5" aria-hidden="true" />
          </button>
        }
      >
        {canComment ? (
          <MenuItem icon={<MessageSquarePlus className="size-4" />} onSelect={() => commentOnStretch(span.start, span.start + span.dur)}>
            {words.ASK_FOR_CHANGE}
          </MenuItem>
        ) : null}
        {items.length > 0 && canComment ? <MenuSeparator /> : null}
        {items.map((item) => (
          <Fragment key={item.id}>{item.render(context)}</Fragment>
        ))}
        {canHide || canDelete ? <MenuSeparator /> : null}
        {canHide ? (
          <MenuItem
            icon={<EyeOff className="size-4" />}
            disabled={working}
            onSelect={() => {
              pause();
              hideScene(span.index);
            }}
          >
            {HIDE_SCENE}
          </MenuItem>
        ) : null}
        {canDelete ? (
          <MenuItem danger icon={<Trash2 className="size-4" />} onSelect={() => setConfirming(true)}>
            {words.DELETE_SCENE}
          </MenuItem>
        ) : null}
      </Menu>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={words.deleteSceneTitle(span.label)}
        description={words.deleteSceneDescription(agent)}
        confirmLabel={words.DELETE}
        danger
        onConfirm={() => void askDeleteScene(number, count)}
      />
      {dialog?.(() => setDialog(null))}
    </>
  );
}
