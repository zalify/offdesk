/**
 * What the board says about an embed's changes and views, and when.
 *
 * Several changes in a row are said once they settle (a moment after the
 * last, at most two seconds after the first), never sooner than a moment and
 * a half after the board last said something of this kind. Changes no click
 * or key in the embed led to wait ten seconds, and after three of these the
 * board waits for a click or key before saying more. Words said only when
 * the screen reader is idle are tried once more if they were not said.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import type { BoardElement } from '@openartifactsai/whiteboard-core';

/** The timings of embed news, ms (see the module comment). */
export const EMBED_NEWS_MS = {
  /** Quiet after the last change. */
  settle: 400,
  /** Longest wait after the first change. */
  most: 2_000,
  /** Least time after the board last said something. */
  apart: 1_500,
  /** Wait for news no click or key led to. */
  unasked: 10_000,
  /** How long a view move may take before its news is stale. */
  glide: 1_000,
} as const;

/** News said in a row without a click or key in between, before unasked news waits for one. */
export const EMBED_NEWS_BEFORE_PRESS = 3;

/** `text` cut to `most` characters (by code point), ending in an ellipsis when cut. */
export function clipName(text: string, most: number): string {
  const points = Array.from(text);
  return points.length <= most ? text : `${points.slice(0, most - 1).join('')}…`;
}

/** How an embed is named in news: by its page title when it has one. */
export function embedNewsName(title: string | undefined): string {
  return title === undefined ? uiText('A web embed') : uiFormat`Web embed \u201c${clipName(title, 30)}\u201d`;
}

/** What an embed did to an item. */
export type EmbedDid = 'added' | 'moved' | 'changed' | 'deleted';

const count = (n: number): string => n.toLocaleString('en-US');
const items = (n: number): string => `${count(n)} ${n === 1 ? 'item' : 'items'}`;

/** News of one item: "Web embed “Sorter” moved Note, Idea". */
export function oneItemNews(embed: string, did: EmbedDid, item: string): string {
  return `${embed} ${did} ${item}`;
}

/** News of several items, all the same way. */
export function sameItemsNews(embed: string, did: EmbedDid, n: number): string {
  return `${embed} ${did} ${items(n)}`;
}

/** News of items added, changed (or moved) and deleted together; some of them are not zero. */
export function mixedItemsNews(embed: string, added: number, changed: number, deleted: number): string {
  if (added === 0) return uiFormat`${embed} changed ${items(changed)} and deleted ${count(deleted)}`;
  if (changed === 0) return uiFormat`${embed} added ${items(added)} and deleted ${count(deleted)}`;
  if (deleted === 0) return uiFormat`${embed} added ${items(added)} and changed ${count(changed)}`;
  return uiFormat`${embed} added ${items(added)}, changed ${count(changed)}, and deleted ${count(deleted)}`;
}

/** News of a view the embed moved. */
export function viewMovedNews(embed: string, item: string): string {
  return uiFormat`${embed} moved the view to ${item}`;
}

/** News of a view the embed asked for that already showed the item. */
export function alreadyInViewNews(item: string): string {
  return uiFormat`${item} is already in view`;
}

/** Field names whose values differ between two elements. */
function differingFields(a: BoardElement, b: BoardElement): string[] {
  const one = a as unknown as Record<string, unknown>;
  const other = b as unknown as Record<string, unknown>;
  return [...new Set([...Object.keys(one), ...Object.keys(other)])].filter((field) => JSON.stringify(one[field]) !== JSON.stringify(other[field]));
}

/**
 * What an embed's change did to an item, judged from the item before it,
 * right after it and now; `undefined` when it did nothing, or when someone
 * changed the same thing since (it is theirs to tell).
 */
export function whatEmbedDid(before: BoardElement | undefined, after: BoardElement | undefined, now: BoardElement | undefined): EmbedDid | undefined {
  if ((after === undefined) !== (now === undefined)) return undefined;
  if (before === undefined || after === undefined || now === undefined) {
    if (before === after) return undefined;
    return before === undefined ? 'added' : 'deleted';
  }
  const done = differingFields(before, after);
  const since = differingFields(after, now);
  if (done.length === 0 || done.some((field) => since.includes(field))) return undefined;
  return done.every((field) => field === 'x' || field === 'y' || field === 'on') ? 'moved' : 'changed';
}

/** What the scheduler needs from the page. */
export interface EmbedNewsHost {
  now(): number;
  later(run: () => void, ms: number): unknown;
  cancel(handle: unknown): void;
  /** Says `words` if the screen reader is idle; whether they were said. */
  sayIfIdle(words: string): boolean;
}

/** Embed news waiting to be said. */
export interface EmbedNews {
  /** Queues (or updates) news under `key`; `asked` when a click or key led to it. Its words are made when it is said (`null`: nothing to say). */
  post(key: string, asked: boolean, words: () => string | null): void;
  /** A click or key in an embed. */
  pressed(): void;
  /** Drops news under `key` (and its second try). */
  drop(key: string): void;
  dispose(): void;
}

interface Waiting {
  words: () => string | null;
  first: number;
  last: number;
  asked: boolean;
  /** A second try of news that may not have been said. */
  retry: boolean;
}

/** An {@link EmbedNews} (see the module comment). */
export function createEmbedNews(host: EmbedNewsHost): EmbedNews {
  const waiting = new Map<string, Waiting>();
  let saidAt = Number.NEGATIVE_INFINITY;
  let saidSincePress = 0;
  let timer: unknown;

  const dueAt = (news: Waiting): number => {
    const settled = Math.min(news.last + EMBED_NEWS_MS.settle, news.first + EMBED_NEWS_MS.most);
    const unasked = news.asked ? 0 : Math.min(saidAt, news.first) + EMBED_NEWS_MS.unasked;
    return Math.max(settled, saidAt + EMBED_NEWS_MS.apart, unasked);
  };

  const schedule = (): void => {
    if (timer !== undefined) host.cancel(timer);
    timer = undefined;
    let next: [string, Waiting] | undefined;
    for (const entry of waiting) {
      if (!entry[1].asked && saidSincePress >= EMBED_NEWS_BEFORE_PRESS) continue;
      if (next === undefined || dueAt(entry[1]) < dueAt(next[1])) next = entry;
    }
    if (next === undefined) return;
    const [key, news] = next;
    timer = host.later(() => {
      timer = undefined;
      waiting.delete(key);
      const words = news.words();
      if (words !== null) {
        saidAt = host.now();
        const said = host.sayIfIdle(words);
        if (!news.retry) {
          saidSincePress += 1;
          if (!said) waiting.set(`${key}\u0000again`, { ...news, asked: true, retry: true });
        }
      }
      schedule();
    }, Math.max(0, dueAt(news) - host.now()));
  };

  return {
    post(key, asked, words) {
      const now = host.now();
      const earlier = waiting.get(key);
      waiting.delete(`${key}\u0000again`);
      waiting.set(key, { words, first: earlier?.first ?? now, last: now, asked: asked || earlier?.asked === true, retry: false });
      schedule();
    },
    pressed() {
      if (saidSincePress >= EMBED_NEWS_BEFORE_PRESS) {
        const now = host.now();
        for (const news of waiting.values()) news.first = news.last = now;
      }
      saidSincePress = 0;
      schedule();
    },
    drop(key) {
      waiting.delete(key);
      waiting.delete(`${key}\u0000again`);
      schedule();
    },
    dispose() {
      waiting.clear();
      if (timer !== undefined) host.cancel(timer);
      timer = undefined;
    },
  };
}
