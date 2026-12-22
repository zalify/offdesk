/**
 * The board's side of following the agent (the follower itself is
 * `createFollower` in `@openartifactsai/editor-kit`): which elements can be
 * followed and their boxes (the agent's changes to existing items too), the
 * camera in the follower's terms, and the words of the banner and of the
 * announcements.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { arrowBoundsBox, elementBounds, elementsWithinBox, type Box, isPageMintedElementId, type BoardElement, type ElementMeasures, type ElementsById } from '@openartifactsai/whiteboard-core';
import type { FollowCamera, FollowRect, Heading } from '@openartifactsai/editor-kit';
import type { Camera } from './camera.ts';

/** Arrow keys start with this, so arrows count as minor items. */
const ARROW_KEY_PREFIX = '~';

/** The follower's key for an element. */
export const followKey = (element: BoardElement): string => (element.type === 'arrow' ? ARROW_KEY_PREFIX : '') + element.id;

/** True for an arrow's key. */
export const isArrowKey = (key: string): boolean => key.startsWith(ARROW_KEY_PREFIX);

/**
 * The boxes of the elements that can be followed, in board order: everything
 * but what a person added on a page (a page-minted id without the agent as
 * author).
 */
export function followBoxes(elements: readonly BoardElement[], byId: ElementsById, measures?: ElementMeasures, now = Date.now()): Map<string, FollowRect> {
  const boxes = new Map<string, FollowRect>();
  for (const element of elements) {
    const byAgent = 'by' in element && element.by === 'agent';
    if (!byAgent && isPageMintedElementId(element.id, now)) continue;
    const box = element.type === 'arrow' ? arrowBoundsBox(element, byId, measures) : elementBounds(element, measures);
    if (box) boxes.set(followKey(element), box);
  }
  return boxes;
}

/** Chrome over the top and bottom of the viewport, px. */
export interface FollowInsets {
  top: number;
  bottom: number;
}

/**
 * The board camera in the follower's terms. The board camera names the board
 * point at the viewport's top-left; the follower's offsets the board into the
 * part of the viewport clear of the top and bottom chrome.
 */
export function toFollowCamera(camera: Camera, insets: FollowInsets): FollowCamera {
  return { x: -camera.x * camera.zoom, y: -camera.y * camera.zoom - insets.top, zoom: camera.zoom };
}

/** The board camera for a follower camera (the inverse of {@link toFollowCamera}). */
export function fromFollowCamera(camera: FollowCamera, insets: FollowInsets): Camera {
  return { x: -camera.x / camera.zoom, y: -(camera.y + insets.top) / camera.zoom, zoom: camera.zoom };
}

/** The part of a viewport clear of the top and bottom chrome. */
export function followScreen(width: number, height: number, insets: FollowInsets): { w: number; h: number } {
  return { w: width, h: Math.max(1, height - insets.top - insets.bottom) };
}

const WHERE: Record<Heading, string> = { n: uiText('above'), e: uiText('to the right'), s: uiText('below'), w: uiText('to the left') };

/** The banner's words. */
export const FOLLOW_AGENT_LABELS = {
  following: uiText('Following the agent'),
  stop: uiText('Stop'),
  stopTip: uiText('Stop following the agent. Touching the board stops it too.'),
  chip: uiText('New while the agent works'),
  count: (count: number): string => uiFormat`${count} new`,
  go: (count: number, heading: Heading): string =>
    count === 1
      ? uiFormat`Go to the new item ${WHERE[heading]}, and follow the agent for the rest of this ask.`
      : uiFormat`Go to the ${count} new items ${WHERE[heading]}, and follow the agent for the rest of this ask.`,
  hide: uiText('Hide'),
  hideTip: uiText('Hide this. The view stays where it is.'),
} as const;

/** What a screen reader hears. */
export const FOLLOW_AGENT_ANNOUNCEMENTS = {
  began: uiText('Following the agent.'),
  beganHere: uiText('Following the agent. Press Escape to stop.'),
  ended: uiText('No longer following the agent.'),
  /** Said, before what is still out of view, when the count of new work is hidden. */
  hidden: uiText('Hidden.'),
  /** "3 new items to the right, out of view.", after `first` when given. */
  outOfView(count: number, heading: Heading, first = ''): string {
    const line = (count === 1 ? uiFormat`${count} new item ${WHERE[heading]}, out of view.` : uiFormat`${count} new items ${WHERE[heading]}, out of view.`);
    return first === '' ? line : `${first} ${line}`;
  },
} as const;

/** The key of the `times`-th change the agent made to an existing item: each change is new work to follow. */
export const changedKey = (id: string, times: number): string => `${id}\r${times}`;

/** True for a changed item's key (not an item the agent added). */
export const isChangedKey = (key: string): boolean => key.includes('\r');

/**
 * Adds the items the agent changed this turn (`changes`: how often each) to
 * `boxes`, each change under its own key; a change already in view when
 * first seen (`shown`) is left out.
 */
export function withChangedBoxes(boxes: Map<string, FollowRect>, changes: ReadonlyMap<string, number>, byId: ElementsById, measures: ElementMeasures | undefined, shown: (key: string, box: FollowRect) => boolean): Map<string, FollowRect> {
  for (const [id, times] of changes) {
    const element = byId.get(id);
    const box = element === undefined ? undefined : element.type === 'arrow' ? arrowBoundsBox(element, byId, measures) : elementBounds(element, measures);
    const key = changedKey(id, times);
    if (box !== undefined && !shown(key, box)) boxes.set(key, box);
  }
  return boxes;
}

/** The least zoom the end of a turn frames its work at: closer on small or touch screens. */
export function followEndZoom(width: number, coarse: boolean): number {
  return width < 600 || coarse ? 0.4 : 0.25;
}

/** The banner's words while the agent changes existing items. */
export const FOLLOW_AGENT_CHANGED_LABELS = {
  chip: uiText('Changed while the agent works'),
  count: (count: number): string => uiFormat`${count} to see`,
  go: (): string => uiText('Go to what changed'),
} as const;

/** "2 changed items out of view.", after `first` when given. */
export function changedOutOfView(count: number, first = ''): string {
  const line = (count === 1 ? uiFormat`${count} changed item out of view.` : uiFormat`${count} changed items out of view.`);
  return first === '' ? line : `${first} ${line}`;
}

/** Summarize a view without counting arrows and the contents of the named section twice. */
export function agentViewDescription(elements: readonly BoardElement[], area: Box, name: (item: BoardElement) => string, measures?: ElementMeasures): string {
  const visible = elements.filter(element => {
    const rect = elementBounds(element, measures);
    return rect && rect.x + rect.w > area.x && rect.y + rect.h > area.y && rect.x < area.x + area.w && rect.y < area.y + area.h;
  });
  if (!visible.length) return uiText('The agent is showing an empty part of the board');
  if (visible.length > 1 && visible.length === elements.filter(el => el.type !== 'arrow').length) return uiText('The agent is showing the whole board');
  let featured = visible[0]!;
  let inside = new Set<string>();
  for (const el of visible) {
    if (el.type !== 'container') continue;
    const members = elementsWithinBox(el, visible, measures, el.id);
    if (featured.type !== 'container' || members.length > inside.size) {
      featured = el;
      inside = new Set(members);
    }
  }
  const others = visible.filter(el => el.id !== featured.id && el.type !== 'arrow' && !inside.has(el.id)).length;
  const first = uiFormat`The agent is showing ${name(featured)}`;
  return others === 0 ? first : (others === 1 ? uiFormat`${first}, and ${others} more item` : uiFormat`${first}, and ${others} more items`);
}
