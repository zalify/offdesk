import { FILM_SCHEMA_VERSION } from '../limits.ts';
import { isSceneId } from '../names.ts';
import { FILM_PROMPT } from '../scenes-file.ts';
import { SCENES_CUT, VIDEO_FILM_BACKGROUND, VIDEO_FILM_FPS, type AddVideoFilm, videoFilmSize } from './add.ts';

/**
 * A film started by hand: the first title, shape or recording added to an empty page first makes a 16:9 film with
 * one empty scene to hold it.
 */

export const BLANK_SCENE_PREFIX = 'blank-';
export const BLANK_SCENE_NAME = 'Scene';
export const BLANK_SCENE_SECONDS = 5;
export const BLANK_BASE_CSS_MODULE = 'base.css';
export const BLANK_BASE_CSS = `#stage { --ground:${VIDEO_FILM_BACKGROUND}; --main:#a3a3a3; --second:#ffffff; --accent:#d9d9d9 }\n`;

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

export function newBlankSceneId(random: () => number = Math.random): string {
  let tail = '';
  while (tail.length < 6) tail += ID_CHARS[Math.floor(random() * ID_CHARS.length) % ID_CHARS.length];
  return BLANK_SCENE_PREFIX + tail;
}

/** The scene's module: a scene that draws nothing. */
export const blankSceneModule = (sceneId: string): string => `kit.scene(${JSON.stringify(sceneId)}, {\n  init() {},\n  render() {},\n});\n`;

export interface BlankFilmTexts {
  script: string;
  scenes: string;
  module: string;
  css: string;
}

/** What makes the empty film a film of one empty scene; `null` when the film is not empty. */
export function blankFilm(film: AddVideoFilm, sceneId: string): BlankFilmTexts | null {
  if (film.script.trim() !== '' || film.scenes !== null || film.moduleCount > 0 || !isSceneId(sceneId)) return null;
  const size = videoFilmSize(16, 9);
  const record = {
    v: FILM_SCHEMA_VERSION,
    stage: 'final',
    prompt: FILM_PROMPT,
    ...size,
    fps: VIDEO_FILM_FPS,
    background: VIDEO_FILM_BACKGROUND,
    scenes: [{ id: sceneId, name: BLANK_SCENE_NAME, dur: BLANK_SCENE_SECONDS }],
  };
  return { script: SCENES_CUT, scenes: `${JSON.stringify(record, null, 2)}\n`, module: blankSceneModule(sceneId), css: BLANK_BASE_CSS };
}
