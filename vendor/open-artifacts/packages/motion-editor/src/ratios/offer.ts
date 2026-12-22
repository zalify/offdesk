import { FILM_SHAPES, ratiosToAdd, sameShape, shapeOfRatio, versionFilmDocuments, type FilmShape, type FilmShapeId } from '@openartifactsai/motion-core';
import { videoFlags } from '../host/flags.ts';
import { storedFilmDocuments } from '../host/live-film.ts';
import { askShape } from '../agent/requests.ts';
import { askRatios } from '../versions/actions.ts';
import { useVersions } from '../versions/store.ts';

/** With aspect ratios on, a shape asked for is added to the film as another ratio instead of the film being made again. */
export function askShapeOrRatio(shape: FilmShape): void {
  const ratio = videoFlags().ratios ? shapeOfRatio(shape.ratio) : null;
  void (ratio !== null ? askRatios([ratio]) : askShape(shape));
}

/** The shapes still worth offering: with aspect ratios on, those the film lists or waits for are left out. */
export function shapesToOffer(ids: readonly FilmShapeId[]): FilmShapeId[] {
  if (!videoFlags().ratios) return [...ids];
  const { view, waiting } = useVersions.getState();
  const addable = new Set(ratiosToAdd(versionFilmDocuments(storedFilmDocuments(), view.version)).map((shape) => shape.id));
  return ids.filter((id) => addable.has(id) && !waiting.some((shape) => sameShape(shape, FILM_SHAPES[id])));
}
