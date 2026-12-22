import { createElement, useContext, type ReactElement } from 'react';
import { LayoutGrid } from 'lucide-react';
import { MenuCheckboxItem } from '@openartifactsai/ui';
import { ToolButton } from '@openartifactsai/editor-kit/react';
import { useFilm } from '../stores/film.ts';
import { MORE_GROUP, registerMoreItem } from '../transport/more.ts';
import { barButtonShown } from '../transport/MorePlaybackRows.tsx';
import { ToolbarPlaceContext, usePopupSide } from '../transport/placement.ts';
import { registerToolbarItem, TOOLBAR_ORDER } from '../transport/slots.ts';
import { NO_ANIMATION_TO_PLAY } from '../transport/words.ts';
import { boardOffered, closeBoardWithGrid, toggleBoard, useBoardBlocked, useBoardShown } from './board.ts';
import * as words from './words.ts';

/** Whether the board's control is pressable: not blocked, and (unless it is up) the film is ready to play. */
function useBoardControl(): { on: boolean; disabled: boolean; why: string } {
  const on = useBoardShown();
  const blocked = useBoardBlocked();
  const ready = useFilm((s) => s.stage === 'ready');
  return { on, disabled: blocked || (!ready && !on), why: blocked ? words.STORYBOARD_UNAVAILABLE : NO_ANIMATION_TO_PLAY };
}

/** The storyboard's button, first on the actions bar while it sits on top. */
function StoryboardButton(): ReactElement | null {
  const offered = useFilm(boardOffered);
  const place = useContext(ToolbarPlaceContext);
  const tipSide = usePopupSide();
  const { on, disabled, why } = useBoardControl();
  if (!offered || place !== 'top') return null;
  return (
    <ToolButton
      label={words.STORYBOARD}
      tip={disabled ? why : words.STORYBOARD}
      size="lg"
      tipSide={tipSide}
      icon={<LayoutGrid />}
      pressed={on}
      aria-pressed={on}
      disabled={disabled}
      data-storyboard-button=""
      onClick={() => toggleBoard(false)}
    />
  );
}

function StoryboardRow(): ReactElement {
  const { on, disabled } = useBoardControl();
  return (
    <MenuCheckboxItem checked={on} disabled={disabled} closeOnClick onCheckedChange={() => toggleBoard(true)}>
      {words.STORYBOARD}
    </MenuCheckboxItem>
  );
}

/** The storyboard's button, its More row for when the bar is at the bottom or has no room for it, and its upkeep. */
export function registerStoryboard(): () => void {
  const stops = [
    registerToolbarItem({ id: 'storyboard', side: 'start', order: TOOLBAR_ORDER.storyboard, render: () => createElement(StoryboardButton) }),
    registerMoreItem({
      id: 'storyboard',
      group: MORE_GROUP.board,
      order: 0,
      shown: () => boardOffered(useFilm.getState()) && !barButtonShown(words.STORYBOARD),
      render: () => createElement(StoryboardRow),
    }),
    closeBoardWithGrid(),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}
