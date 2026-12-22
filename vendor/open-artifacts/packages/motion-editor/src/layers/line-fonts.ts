/** What the film offers every line's Font: the typefaces it is drawn with, the shelf, and how many lines may be picked in. */

import { videoFlags } from '../host/flags.ts';
import { useMemo } from 'react';
import {
  TEXT_SETTINGS,
  lineFontGround,
  normalizeOfferedFontFamilies,
  type LineFontGround,
  type LineFontRefusal,
  type RetouchLayer,
} from '@openartifactsai/motion-core';
import { useFilm } from '../stores/film.ts';

export interface LineFonts {
  /** null: the film offers lines no typeface, for `why`. */
  ground: LineFontGround | null;
  why: LineFontRefusal | null;
  /** The most typefaces lines may be picked in. */
  most: number;
  /** The Google families a line may take; none where the page cannot fetch them. */
  families: readonly string[];
  /** Every line's saved changes. */
  layers: readonly RetouchLayer[];
}

const NO_LAYERS: readonly RetouchLayer[] = [];

/** The film's ground for line typefaces; null where lines are offered no Font at all. */
export function useLineFonts(): LineFonts | null {
  const film = useFilm((state) => state.film);
  const faces = useFilm((state) => state.faces);
  const layers = useFilm((state) => state.records.retouched?.layers ?? NO_LAYERS);
  const families = useMemo(() => (typeof fetch === 'function' ? normalizeOfferedFontFamilies(null) : []), []);
  return useMemo(() => {
    const most: number = videoFlags().layers ? 8 : 0;
    if (film === null || most === 0) return null;
    try {
      const ground = lineFontGround({ script: film.script, modules: film.modules, assets: film.assets, faces }, layers);
      return typeof ground === 'string' ? { ground: null, why: ground, most, families, layers } : { ground, why: null, most, families, layers };
    } catch {
      return { ground: null, why: null, most, families, layers };
    }
  }, [film, faces, layers, families]);
}
