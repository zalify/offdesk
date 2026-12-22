import { create } from 'zustand';
import { MAIN_FILM_VIEW, VERSION_SETTINGS, mostVersions, readFilmVersions, versionPlace, type FilmVersions, type FilmView, type RatioShape } from '@openartifactsai/motion-core';

export interface VersionsState {
  /** The version and aspect ratio on show. */
  view: FilmView;
  /** The versions and ratios are shown side by side instead of the player. */
  grid: boolean;
  versions: FilmVersions;
  /** How many versions the film may have, the first counted. */
  most: number;
  /** Aspect ratios asked of the agent and not yet listed by the film. */
  waiting: readonly RatioShape[];
}

export const EMPTY_VERSIONS: FilmVersions = readFilmVersions(new Map());

export const useVersions = create<VersionsState>()(() => ({
  view: MAIN_FILM_VIEW,
  grid: false,
  versions: EMPTY_VERSIONS,
  most: mostVersions(VERSION_SETTINGS.most),
  waiting: [],
}));

/** The name a version goes by: its own, else `Version <n>` by its place (the first is `Original` unless renamed). */
export function versionLabel(versions: FilmVersions, id: string | null, original: string, numbered: (n: number) => string): string {
  if (id === null) return versions.first?.name || original;
  const record = versions.records.find((known) => known.id === id);
  if (record === undefined) return numbered(1);
  return record.name !== '' ? record.name : numbered(versionPlace(versions, id));
}
