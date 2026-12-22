import type { StagePhase } from '../stores/film.ts';
import { filmViewKey, sameFilmView, sizeRatioName, type FilmSize, type FilmView } from '@openartifactsai/motion-core';
import type { StripModel } from './model.ts';

/** A board's picture is this tall at 100%. */
export const GRID_FULL_HIGH = 540;
export const GRID_NAME_HEIGHT = 32;
export const GRID_RAIL_HEIGHT = 34;
export const GRID_GAP = 32;
export const GRID_CONTROLS = 56;
export const GRID_MIN_ZOOM = 0.3;
export const GRID_MAX_LIVE = 10;

/** One board: a view (or a version still being made), its name and where it sits. */
export interface GridBoard {
  key: string;
  view: FilmView | null;
  version: string | null;
  size: FilmSize | null;
  /** The version's name ('' with versions off). */
  name: string;
  row: number;
}

export function gridBoards(model: StripModel): GridBoard[] {
  if (model.groups === null)
    return model.tiles.map((tile) => ({
      key: filmViewKey(tile.view),
      view: tile.view,
      version: null,
      size: tile.size,
      name: '',
      row: 0,
    }));
  return model.groups.flatMap((group, row): GridBoard[] =>
    group.making
      ? [
          {
            key: `making-${group.version ?? ''}`,
            view: null,
            version: group.version,
            size: null,
            name: group.name,
            row,
          },
        ]
      : group.tiles.map((tile) => ({
          key: filmViewKey(tile.view),
          view: tile.view,
          version: group.version,
          size: tile.size,
          name: group.name,
          row,
        })),
  );
}

const boardWidth = (size: FilmSize | null, high: number): number => (size === null ? high * (16 / 9) : (high * size.width) / size.height);

/** The picture height at which every row fits `room` (at most {@link GRID_FULL_HIGH}). */
export function fitGridHigh(boards: readonly GridBoard[], room: { width: number; height: number }): number {
  if (boards.length === 0) return GRID_FULL_HIGH;
  const rows = Math.max(...boards.map((board) => board.row)) + 1;
  const byHeight = (room.height - GRID_GAP - GRID_CONTROLS - rows * (GRID_NAME_HEIGHT + GRID_RAIL_HEIGHT) - (rows - 1) * GRID_GAP) / rows;
  let byWidth = Number.POSITIVE_INFINITY;
  for (let row = 0; row < rows; row++) {
    const inRow = boards.filter((board) => board.row === row);
    const unit = inRow.reduce((sum, board) => sum + boardWidth(board.size, 1), 0);
    byWidth = Math.min(byWidth, (room.width - GRID_GAP * (inRow.length + 1)) / unit);
  }
  return Math.max(40, Math.min(GRID_FULL_HIGH, byHeight, byWidth));
}

export const gridBoardWidth = boardWidth;

/** The boards that play, each with its turn to load (the open one first, then the nearest), {@link GRID_MAX_LIVE} at most. */
export function liveBoards(boards: readonly GridBoard[], view: FilmView): Map<string, number> {
  const open = Math.max(
    0,
    boards.findIndex((board) => board.view !== null && sameFilmView(board.view, view)),
  );
  return new Map(
    boards
      .map((board, index) => ({ board, index }))
      .filter(({ board }) => board.view !== null)
      .sort((a, b) => Number(b.index === open) - Number(a.index === open) || Math.abs(a.index - open) - Math.abs(b.index - open))
      .slice(0, GRID_MAX_LIVE)
      .map(({ board }, rank): [string, number] => [board.key, rank]),
  );
}

export const clampZoom = (zoom: number, most: number): number => Math.min(most, Math.max(GRID_MIN_ZOOM, zoom));

/** `9:16` from a size. */
export const reducedRatio = (size: FilmSize): string => sizeRatioName(size);

/** How a wheel turn without Ctrl or Meta moves the grid: Shift turns it sideways. `null`: it doesn't move it. */
export function wheelPan(event: { deltaX: number; deltaY: number; shiftKey: boolean }): { x: number; y: number } | null {
  const x = event.shiftKey ? event.deltaX || event.deltaY : event.deltaX;
  const y = event.shiftKey ? 0 : event.deltaY;
  return x === 0 && y === 0 ? null : { x, y };
}

/** A view that shows the same film as the open one loads nothing new: after this long, the export opens anyway. */
export const SAME_FILM_MS = 1500;

/** The stage has the view's film on show: it came up again after `before`, or never had to reload. */
export function arrived(before: { meta: object | null; revision: number }, now: { stage: StagePhase; meta: object | null; revision: number }, settled: boolean): boolean {
  if (now.stage !== 'ready') return false;
  return now.meta !== before.meta || (settled && now.revision === before.revision);
}
