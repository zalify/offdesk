/** When a scene card on the strip names its scene, and what it says. Pure. */

import { uiText } from '../i18n/labels.ts';
import type { SceneState } from '@openartifactsai/motion-stage';
import { spokenSeconds } from '../transport/time-format.ts';
import { formatSceneSeconds, spanAt, type PartSpan } from './timeline-math.ts';
import { sceneName } from './words.ts';

/** A name gets this much room on its card at least, or it is not shown there. */
export const NAME_MIN_PX = 28;
/** With less room than this for both on one line, a small card leaves its length out. */
export const NAME_AND_LENGTH_PX = 72;
/** The card's padding around its name line. */
export const NAME_PAD_PX = 14;
/** The scene menu's button at the end of the name line, with its gap. */
export const NAME_MENU_PX = 24;

/** The room a card `width` wide leaves its name, with or without the menu button beside it. */
export const nameRoom = (width: number, menu: boolean): number => width - NAME_PAD_PX - (menu ? NAME_MENU_PX : 0);

/**
 * A card names its scene when it is the one at the playhead, the one the agent is making, or it has no still to show,
 * and only when there is room for a name.
 */
export function showsSceneName({ picked, making, still, room }: { picked: boolean; making: boolean; still: boolean; room: number }): boolean {
  return (picked || making || !still) && room >= NAME_MIN_PX;
}

/** The scene the agent is making: the first one still to make, while it works; -1 otherwise. */
export function makingSceneIndex(states: readonly (SceneState | null)[], working: boolean): number {
  return working ? states.indexOf('todo') : -1;
}

/** The length after a card's name: ` · 4s`, after a no-break space so it stays with the name. */
export const lengthSuffix = (seconds: number): string => ` · ${formatSceneSeconds(seconds)}`;

/** The hover preview asks for its still at the hovered moment to the nearest quarter second, so a moving pointer asks for few. */
export const HOVER_STILL_STEP = 0.25;
export const hoverStillTime = (t: number): number => Math.round(t / HOVER_STILL_STEP) * HOVER_STILL_STEP;

/**
 * What the hover preview names before its time: the scene under the moment when the strip has scenes, else the
 * chapter it is in; `null` for neither.
 */
export function hoverPlace(spans: readonly PartSpan[], chapters: readonly { t: number; label: string }[], t: number): string | null {
  const span = spans.length > 0 ? spanAt(spans, t) : null;
  if (span !== null) return sceneName(span.label, span.index);
  let label: string | null = null;
  for (const mark of chapters) if (mark.t <= t + 1e-6) label = mark.label;
  return label === null || label.trim() === '' ? null : label;
}

/** What a screen reader says of a card. */
export function sceneCardLabel({ label, index, count, seconds, byHand, changed = false }: { label: string; index: number; count: number; seconds: number; byHand: boolean; changed?: boolean }): string {
  const said = spokenSeconds(seconds);
  const length = `${said} ${said === 1 ? 'second' : 'seconds'}${byHand ? ', length set by hand' : ''}`;
  const place = `scene ${index + 1} of ${count}`;
  const name = label.trim();
  const mark = changed ? ', changed' : '';
  return name === '' ? uiText('Scene {0} of {1}{2}, {3}. Scene options', index + 1, count, mark, length) : `${name}${mark}, ${place}, ${length}. Scene options`;
}

/** What a card says of a scene that has no picture yet. */
export function sceneStatusText(state: SceneState | null, making: boolean, agent: string): string | null {
  if (making) return `${agent} is making this scene`;
  return state === 'todo' ? uiText('Not made yet') : null;
}

/** Where a plate `width` wide goes over a card, centred on it but kept within the part of the strip in view. */
export function plateLeft(card: { left: number; width: number }, width: number, seen: { from: number; to: number }): number {
  const centred = card.left + card.width / 2 - width / 2;
  const most = Math.max(seen.from, seen.to - width);
  return Math.min(most, Math.max(seen.from, centred));
}
