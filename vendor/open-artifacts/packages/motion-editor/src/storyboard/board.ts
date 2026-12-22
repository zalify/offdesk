/**
 * The storyboard: every scene as a still with its number, name and length, over the stage. It is offered for films
 * made of scenes; it can't open in full screen, in comment mode, or before the film plays, and the versions grid
 * takes its place.
 */

import { create } from 'zustand';
import type { ClockPart } from '@openartifactsai/motion-core';
import { useComments } from '../comments/comments.ts';
import { pause, seekTo } from '../engine/actions.ts';
import { selectParts, useFilm, type FilmState } from '../stores/film.ts';
import { useUi } from '../stores/ui.ts';
import { useVersions } from '../versions/store.ts';
import { STILL_AT } from './layout.ts';

interface BoardState {
  /** Asked for; it shows while it can. */
  open: boolean;
  /** Opened from the menu: focus goes to the scene at the playhead once it is drawn. */
  arriving: boolean;
}

export const useStoryboard = create<BoardState>()(() => ({ open: false, arriving: false }));

/** Every part is a scene of its own: no chapters. */
export function boardOffered(film: FilmState): boolean {
  const parts = selectParts(film);
  return parts.length > 0 && parts.every((part) => part.key !== null);
}

interface BoardInputs {
  /** The film is made of scenes. */
  offered: boolean;
  /** No film, or it stopped with an error. */
  broken: boolean;
  fullscreen: boolean;
  commenting: boolean;
}

const filmBroken = (film: FilmState): boolean => film.stage === 'error' || film.film === null;

function inputs(): BoardInputs {
  const film = useFilm.getState();
  return { offered: boardOffered(film), broken: filmBroken(film), fullscreen: useUi.getState().fullscreen, commenting: useComments.getState().on };
}

/** The storyboard can't be opened now. */
export function boardBlocked({ offered, broken, fullscreen, commenting }: BoardInputs = inputs()): boolean {
  return !offered || broken || fullscreen || commenting;
}

/** The storyboard is over the stage. */
export function boardShown(
  state: BoardInputs & { open: boolean; grid: boolean } = { ...inputs(), open: useStoryboard.getState().open, grid: useVersions.getState().grid },
): boolean {
  return state.open && !state.grid && !boardBlocked(state);
}

function useInputs(): BoardInputs {
  const offered = useFilm(boardOffered);
  const broken = useFilm(filmBroken);
  const fullscreen = useUi((s) => s.fullscreen);
  const commenting = useComments((s) => s.on);
  return { offered, broken, fullscreen, commenting };
}

/** Whether the storyboard is up, kept current. */
export function useBoardShown(): boolean {
  const state = useInputs();
  const open = useStoryboard((s) => s.open);
  const grid = useVersions((s) => s.grid);
  return boardShown({ ...state, open, grid });
}

/** Whether the storyboard can't be opened now, kept current. */
export function useBoardBlocked(): boolean {
  return boardBlocked(useInputs());
}

/** Where focus goes when the storyboard closes: its button, else the More menu's. */
export function focusBoardButton(): void {
  for (const selector of ['[data-storyboard-button]', '[data-video-more]']) {
    const target = document.querySelector<HTMLElement>(selector);
    if (target === null) continue;
    target.focus();
    if (document.activeElement === target) return;
  }
}

export function closeBoard(): void {
  useStoryboard.setState({ open: false, arriving: false });
  focusBoardButton();
}

/** Opens the storyboard (pausing, and closing the versions grid), or closes it when it is up. */
export function toggleBoard(fromMenu: boolean): void {
  if (boardShown()) return closeBoard();
  if (boardBlocked()) return;
  pause();
  const show = (): void => {
    useVersions.setState({ grid: false });
    useStoryboard.setState({ open: true, arriving: fromMenu });
  };
  // From the menu, after it has closed and handed focus back.
  if (fromMenu) setTimeout(show, 0);
  else show();
}

/** The moment a scene's still is taken, which is where choosing the scene goes. */
export const stillMoment = (part: ClockPart): number => part.playStart + STILL_AT * part.playDur;

/** Goes to scene `index` and pauses there. */
export function goToScene(index: number): void {
  const part = selectParts(useFilm.getState())[index];
  if (part === undefined) return;
  pause();
  seekTo(stillMoment(part));
}

/** Goes to scene `index` and closes the storyboard, back to the film there. */
export function openScene(index: number): void {
  goToScene(index);
  closeBoard();
}

/** The versions grid takes the storyboard's place: opening it closes the board. */
export function closeBoardWithGrid(): () => void {
  return useVersions.subscribe((state, before) => {
    if (state.grid && !before.grid) useStoryboard.setState({ open: false, arriving: false });
  });
}
