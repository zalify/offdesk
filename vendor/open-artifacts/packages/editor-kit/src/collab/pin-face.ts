/**
 * Numbered comment pins: the colour a pin is filled with, from whoever started its thread, the badge with the thread's
 * number at its bottom-right corner, how wide that is, and how much room a pin with its badge takes. Pure;
 * `CommentPins` draws them, and lays them out (stacks, edge tabs, cards) by these widths.
 */

import type { CommentAuthor, CommentThread } from '@openartifactsai/runtime';
import { inkOnPeerColor, peerColorFromId } from './peer-colors.ts';

/** A pin's height and width, its white rim included. */
export const PIN_SIZE = 36;
/** A pin's gap from the point it marks, and the least room it keeps from the surface's right edge. */
const PIN_GAP = 4;
const PIN_EDGE = 8;
/** Numbered pins on one spot sit this far apart (avatar pins overlap by 6). */
export const PIN_STACK_GAP = 8;
/** The fill and the initial of a pin whose thread the agent started: the agent avatar's colours. */
export const AGENT_PIN_COLOR = 'var(--cds-fill-brand)';
export const AGENT_PIN_INK = 'var(--cds-on-brand)';
/** The number badge: its height, and where its left edge is (px from the bubble's left), whatever the number. */
export const PIN_BADGE_HEIGHT = 18;
export const PIN_BADGE_LEFT = 23;
/**
 * The number badge's colours: white digits on the strongest neutral ink, dark in both themes (an identifier, not a count:
 * blue stays for news, the open ring and the comment being written); a mid grey, clearly lighter, once resolved.
 */
export const PIN_BADGE_INK = '#1c1c1a';
export const PIN_BADGE_RESOLVED = '#8f8d88';
export function pinBadgeColors(resolved: boolean): { fill: string; ink: string } {
  return { fill: resolved ? PIN_BADGE_RESOLVED : PIN_BADGE_INK, ink: '#ffffff' };
}
/** The badge's white rim, which its width does not count. */
const PIN_BADGE_RIM = 2;

/** What the badge says: the thread's number after "#", as the card and the list write it. */
export const pinBadgeText = (n: number): string => `#${Math.max(0, Math.floor(n))}`;

/** The badge's width for a thread number: 8 px a character of its text ("#7": 26, "#42": 34, "#128": 42, "#1024": 50). */
export function pinBadgeWidth(n: number): number {
  return Math.max(PIN_BADGE_HEIGHT, 10 + 8 * pinBadgeText(n).length);
}

/**
 * The room a pin takes across: 36 for an avatar pin; with a number, out to the badge's rim, which hangs past the bubble
 * on the right (51 for one digit, 59 for two, 67 for three, 75 for four). Stacks, edge tabs and cards keep clear of it.
 */
export function pinWidth(n: number | undefined): number {
  if (n === undefined || !Number.isFinite(n)) return PIN_SIZE;
  return Math.max(PIN_SIZE, PIN_BADGE_LEFT + pinBadgeWidth(n) + PIN_BADGE_RIM);
}

/** The thread's number, when the host gave it one. */
export const threadNumber = (thread: Pick<CommentThread, 'n'>): number | undefined => (typeof thread.n === 'number' && thread.n > 0 ? thread.n : undefined);

export type CommentActivity = 'queued' | 'working';

export function commentActivity(thread: CommentThread): CommentActivity | undefined {
  if (thread.status !== 'open') return;
  switch (thread.agent?.status) {
    case 'pending': return 'queued';
    case 'delivered': return 'working';
  }
}

/** The drawing surface gets one author kind per message, without names or account identifiers. */
export interface CommentSummary {
  messageCount: number;
  authors: { id: null; kind: CommentAuthor['kind'] }[];
  unread: boolean;
  agent?: { state: CommentActivity };
}

export function commentSummary(thread: CommentThread): CommentSummary {
  const state = commentActivity(thread);
  return {
    messageCount: thread.messages.length,
    authors: thread.messages.map(({ author }) => ({ id: null, kind: author.kind })),
    unread: false,
    ...(state ? { agent: { state } } : {}),
  };
}

export interface PinLayout {
  people: CommentAuthor[];
  more: number;
  body: number;
  width: number;
}

/** Keep speakers in order of first appearance. The agent may change its display name between turns. */
export function pinLayout(thread: CommentThread): PinLayout {
  const names = new Set<string>();
  const people: CommentAuthor[] = [];
  for (const { author } of thread.messages) {
    const key = author.kind === 'agent' ? 'agent' : `person:${author.name.trim().normalize()}`;
    if (names.has(key)) continue;
    names.add(key);
    if (people.length < 3) people.push(author);
  }
  if (names.size > 3) people.pop();
  const extra = Math.max(0, Math.min(names.size, 3) - 1) * 22;
  return { people, more: names.size - people.length, body: PIN_SIZE + extra, width: pinWidth(threadNumber(thread)) + extra };
}

/** Who started a thread: its first message's author. */
export function threadAuthor(thread: CommentThread): { name: string; agent: boolean } {
  const first = thread.messages[0];
  return { name: first?.author.name ?? '', agent: first?.author.kind === 'agent' };
}

/** The colours of an author's avatar: its fill, and the ink of the letters (or the agent's glyph) on it. */
export interface AuthorColors {
  fill: string;
  ink: string;
}

/**
 * The colours every avatar of a comment's author takes (its pin, its card, its list row, a mention): the agent avatar's
 * for the agent; the colour the person has in this artifact (`present`), when there is one; else the one their name
 * always gets. No name: none, and the avatar takes the plain grey.
 */
export function authorColors(name: string, agent: boolean, present?: (name: string) => string | undefined): AuthorColors | null {
  if (agent) return { fill: AGENT_PIN_COLOR, ink: AGENT_PIN_INK };
  const who = name.trim();
  if (!who) return null;
  // Without a colour here, the colour from the name: the same for that name in every editor.
  const fill = present?.(who) ?? peerColorFromId(who);
  return { fill, ink: /^#[0-9a-f]{6}$/i.test(fill) ? inkOnPeerColor(fill) : '#ffffff' };
}

/** The fill of a thread's pin and the colour of the initial on it: its first author's {@link authorColors}. */
export function pinColors(thread: CommentThread, present?: (name: string) => string | undefined): AuthorColors | null {
  const author = threadAuthor(thread);
  return authorColors(author.name, author.agent, present);
}

/** The start of a thread's first message, on one line, for a tooltip. */
export function threadOpening(thread: CommentThread, most = 60): string {
  const text = (thread.messages[0]?.text ?? '').replace(/\s+/g, ' ').trim();
  const chars = [...text];
  return chars.length > most ? `${chars.slice(0, most - 1).join('')}…` : text;
}

/** A numbered pin's tooltip: `#12 · Ada · Make the title bigger`. */
export function pinTooltip(thread: CommentThread, author: string): string {
  const n = threadNumber(thread);
  return [n !== undefined ? `#${n}` : '', author, threadOpening(thread)].filter(Boolean).join(' · ');
}

/**
 * Where a pin goes for a point (surface px): above and to the right of it, its sharp bottom-left corner on the point; or
 * hanging below it, sharp top-left corner on the point, when there is no room above.
 */
export interface PinBox {
  left: number;
  top: number;
  /** Below the point (no room above it). */
  flip: boolean;
  /** Its card opens upward (level with the pin's bottom): the room below is short and there is more above. */
  up: boolean;
  /** The room the pin takes across: 36, or out to the rim of its number badge (`pinWidth`). */
  width?: number;
}

/** Where a pin `width` px wide (default 36) goes for a point. */
export function pinBox(point: { x: number; y: number }, viewport: { width: number; height: number }, width: number = PIN_SIZE): PinBox {
  const above = point.y - PIN_GAP;
  const flip = above < PIN_SIZE;
  const top = flip ? point.y + PIN_GAP : point.y - (PIN_SIZE + PIN_GAP);
  const room = viewport.height - top;
  const up = room < 320 && top > room && (top >= 240 || (room < 240 && top >= 48));
  const left = Math.min(Math.max(point.x, 0), Math.max(0, viewport.width - (width + PIN_EDGE)));
  return { left, top, flip, up, ...(width !== PIN_SIZE ? { width } : {}) };
}
