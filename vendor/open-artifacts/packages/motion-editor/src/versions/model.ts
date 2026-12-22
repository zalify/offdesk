import {
  filmViewTiles,
  isBlankVersion,
  ratiosToAdd,
  sameFilmView,
  versionFilmDocuments,
  pageForVersion,
  versionPlace,
  type FilmShapeId,
  type FilmSize,
  type RatioShape,
  type FilmVersions,
  type FilmView,
  type FilmViewTile,
} from '@openartifactsai/motion-core';
import type { FilmDocuments } from '../host/live-film.ts';

export const TILE_HEIGHT = 32;
export const MAKING_WIDTH = 32;

/** A tile's width: as wide as the shape at the strip's height, within 14…76 pixels. */
export const tileWidth = ({ width, height }: FilmSize): number => Math.min(76, Math.max(14, Math.round((TILE_HEIGHT * width) / height)));

/** One version's tiles; `making` while the agent has not written its scenes yet. */
export interface ViewGroup {
  version: string | null;
  name: string;
  tiles: FilmViewTile[];
  making: boolean;
  /** How the page counts it to the agent: the first is 1, the others by their place in the records. */
  place: number;
  /** A copy still to be varied by the agent. */
  vary: boolean;
  /** Started empty: one tile at the film's size until it has scenes. */
  blank: boolean;
}

/** The strip: the film's own tiles when versions are off, else one group per version (the first first). */
export interface StripModel {
  tiles: FilmViewTile[];
  groups: ViewGroup[] | null;
  /** Shapes the film could still be laid out in. */
  missing: Array<RatioShape & { id: FilmShapeId }>;
}

export function stripModel(
  stored: FilmDocuments,
  versions: FilmVersions,
  view: FilmView,
  options: { versions: boolean; ratios: boolean },
  nameOf: (id: string | null, index: number) => string,
): StripModel {
  const own = versionFilmDocuments(stored, view.version, versions);
  const tilesOf = (documents: FilmDocuments, version: string | null): FilmViewTile[] => {
    const tiles = filmViewTiles(documents, version);
    return options.ratios ? tiles : tiles.slice(0, 1);
  };
  const tiles = tilesOf(versionFilmDocuments(stored, null, versions), null);
  const missing = options.ratios ? ratiosToAdd(own) : [];
  if (!options.versions) return { tiles, groups: null, missing };
  const groups: ViewGroup[] = pageForVersion(versions, view.version).versions.map((id, index) => {
    if (id === null) return { version: null, name: nameOf(null, index), tiles, making: false, place: 1, vary: false, blank: false };
    const record = versions.records.find((one) => one.id === id)!;
    const blank = isBlankVersion(versions, id);
    const own = tilesOf(versionFilmDocuments(stored, id, versions), id);
    const size = tiles[0]?.size ?? { width: 1920, height: 1080 };
    const groupTiles = blank ? [{ view: { version: id, ratio: null }, size, shape: null }] : own;
    return {
      version: id,
      name: nameOf(id, index),
      tiles: groupTiles,
      making: groupTiles.length === 0,
      place: versionPlace(versions, id),
      vary: record.vary !== undefined,
      blank,
    };
  });
  return { tiles, groups, missing };
}

/** The film is laid out in another aspect ratio (and ratios are on): the export makes it in its own shape only. */
export const laidOut = (stored: FilmDocuments, ratios: boolean): boolean => ratios && filmViewTiles(stored, null).length > 1;

/** Every tile in strip order. */
export const allTiles = (model: StripModel): FilmViewTile[] => (model.groups === null ? model.tiles : model.groups.flatMap((group) => group.tiles));

/** Side by side is offered once there is more than one view. */
export const gridOffered = (model: StripModel): boolean => allTiles(model).length > 1;

/** The strip shows when there is a choice to make or something to ask for. */
export function stripShows(model: StripModel, waiting: readonly RatioShape[], canAdd: boolean): boolean {
  return allTiles(model).length > 1 || waiting.length > 0 || canAdd || (model.groups?.length ?? 0) > 1;
}

/** The index of the tile on show in `tiles` (0 when none is). */
export const currentIndex = (tiles: readonly FilmViewTile[], view: FilmView): number =>
  Math.max(
    0,
    tiles.findIndex((tile) => sameFilmView(tile.view, view)),
  );

/** Where a key moves the choice among `count` tiles from `at`; `null` for other keys. */
export function rovingIndex(key: string, at: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (at + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (at - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
