/**
 * The colours of a film still being made: scene cards with nothing drawn yet are washed in the film's palette, so the
 * strip already looks like the film it will be.
 */
import { PALETTE_COLOR_PATTERN, RECOLORED_MODULE, SCENES_MODULE, filmPalette, hexToOklch, parseRecoloredRecord, sceneModuleName, type Film } from '@openartifactsai/motion-core';

/** Below this OKLCH chroma a colour reads as a gray. */
const GRAY_CHROMA = 0.04;
/** Below this OKLCH lightness a ground reads as dark. */
const DARK_LIGHTNESS = 0.55;
/** Where each card's glow sits across it (percent), card by card. */
const GLOW_SPOTS = [25, 70, 40, 80, 15, 60, 35] as const;

export interface FilmWash {
  /** The three colours of a wash, base first; `null`: the film names no palette. */
  colors: readonly [string, string, string] | null;
  /** Scenes listed whose code is not written yet. */
  todo: readonly string[];
  /** Scenes that play a video: their cards are washed in gray. */
  videos: readonly string[];
}

const chroma = (hex: string): number => hexToOklch(hex).C;

/** The first palette `scenes.json` offers, when it is four `#rrggbb` colours. */
function offeredPalette(text: string | undefined): string[] | null {
  if (text === undefined) return null;
  try {
    const first: unknown = (JSON.parse(text) as { palettes?: unknown }).palettes;
    const option = Array.isArray(first) ? first[0] : null;
    return Array.isArray(option) && option.length >= 4 && option.every((color) => typeof color === 'string' && PALETTE_COLOR_PATTERN.test(color))
      ? option.slice(0, 4).map((color: string) => color.toLowerCase())
      : null;
  } catch {
    return null;
  }
}

/** The wash of `film`: its palette as recoloured, the scenes still to write and those that play a video. */
export function filmWash(film: Film): FilmWash {
  const text = (name: string): string | undefined => film.modules.find((module) => module.name === name)?.text;
  const listed = film.scenes?.ok === true ? film.scenes.file.scenes : [];
  const code = listed.map((scene) => text(sceneModuleName(scene.id)));
  const recolored = new Map(parseRecoloredRecord(safeJson(text(RECOLORED_MODULE))).colors.map((color) => [color.was, color.v]));
  const palette = (filmPalette(film) ?? offeredPalette(text(SCENES_MODULE)))?.map((color) => recolored.get(color) ?? color) ?? null;
  return {
    colors: palette === null ? null : washColors(palette),
    todo: listed.filter((_, index) => code[index] === undefined).map((scene) => scene.id),
    videos: listed.filter((_, index) => code[index]?.includes('kit.video(') === true).map((scene) => scene.id),
  };
}

/** The three colours of a wash from a palette `[ground, main, second, accent]`. */
export function washColors([ground, main, second, accent]: readonly string[]): readonly [string, string, string] {
  if (hexToOklch(ground!).L < DARK_LIGHTNESS || chroma(main!) < GRAY_CHROMA) {
    const lively = [main!, accent!, second!].find((color) => chroma(color) >= GRAY_CHROMA) ?? main!;
    return [ground!, lively, accent!];
  }
  return [main!, second!, accent!];
}

function safeJson(text: string | undefined): unknown {
  if (text === undefined) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The CSS of the wash on card `index`: two soft glows over the base. `colors` null: a gray wash. */
export function washStyle(colors: FilmWash['colors'], index: number): Record<string, string> {
  const x = GLOW_SPOTS[index % GLOW_SPOTS.length]!;
  const [one, two, three] =
    colors === null
      ? ['color-mix(in srgb, var(--vid-fg) 22%, var(--vid-card))', 'color-mix(in srgb, var(--vid-fg) 12%, var(--vid-card))', 'color-mix(in srgb, var(--vid-fg) 32%, var(--vid-card))']
      : [colors[0], `color-mix(in srgb, ${colors[1]} 75%, ${colors[0]})`, `color-mix(in srgb, ${colors[2]} 42%, ${colors[0]})`];
  return {
    background: `radial-gradient(60% 55% at ${x}% 80%, ${three}, transparent), radial-gradient(65% 70% at ${100 - x}% 20%, ${two}, transparent), ${one}`,
  };
}
