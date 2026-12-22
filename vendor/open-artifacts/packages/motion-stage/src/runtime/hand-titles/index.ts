/**
 * The stage's hand titles: the record as last given (read from the film's modules as it loads, then as the page
 * sends it), drawn after each frame, and their sizes told to the page so it can put handles on them.
 */

import type { FilmSeconds } from '@openartifactsai/motion-core';
import type { TitleBox } from '../../protocol.ts';
import { film } from '../film.ts';
import { fontFamilies } from '../fonts.ts';
import { say } from '../port.ts';
import { stageParts } from '../stage.ts';
import { titleLayer, type TitleLayer } from './layer.ts';
import { sceneAt } from './place.ts';

let layer: TitleLayer | null = null;
/** The film's own second drawn last. */
let drawnAt: number | null = null;
/** What the page was told last, so it hears only of a change. */
let told = '';

/** A fault in drawing titles costs the titles, not the film. */
function untitled(error: unknown): void {
  console.warn('The titles a person wrote (modules/hand-titles.json) could not be drawn: the film is shown without them.', error);
  try {
    layer?.remove();
  } catch {
    // Nothing is drawn.
  }
  layer = null;
}

const showsCard = (key: string): boolean => film.meta?.scenes?.some((scene) => scene.id === key && (scene.state === 'todo' || scene.state === 'failed')) === true;

function heldUp(stage: HTMLElement): boolean {
  return stage.querySelector(':scope > [data-film-held]') !== null;
}

/** Tells the page the size of each title on show (`null` while a scene comes on over a held picture), on a change. */
function tell(stage: HTMLElement): void {
  const boxes: TitleBox[] | null = layer === null ? [] : heldUp(stage) ? null : layer.boxes();
  const said = JSON.stringify(boxes);
  if (said === told) return;
  told = said;
  say({ type: 'titles', boxes });
}

/** The element of the hand title `id` on show, for typing into. */
export const titleElement = (id: string): HTMLElement | null => layer?.el(id) ?? null;

/** Draws the titles up at the film's own second `T`. */
export function drawTitles(T: FilmSeconds): void {
  drawnAt = T;
  const parts = stageParts();
  const cut = film.cut;
  if (layer === null || parts === null || cut === null) return;
  try {
    const on = sceneAt(film.meta?.parts ?? [], T, showsCard);
    layer.draw(on?.scene ?? null, on?.local ?? 0, parts.stage, cut.width, cut.height, fontFamilies.display || fontFamilies.sans, on?.length);
    tell(parts.stage);
  } catch (error) {
    untitled(error);
  }
}

/** Takes the record's text (`null`: no titles) and draws it on the moment on show. */
export function setTitles(text: string | null): void {
  told = '';
  try {
    layer?.remove();
    layer = text === null ? null : titleLayer(text);
  } catch (error) {
    untitled(error);
  }
  if (drawnAt !== null) drawTitles(drawnAt as FilmSeconds);
  else {
    const stage = stageParts()?.stage;
    if (stage) tell(stage);
  }
}
