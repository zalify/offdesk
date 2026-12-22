/**
 * Whether an embed is in use, so the board takes its changes and shows.
 *
 * A person's click or key inside an embed that holds the keyboard (with the
 * browser's sign that a person acted) opens a minute; the board takes
 * requests within that minute while the person stays in the embed (it heard
 * from the embed lately). When the minute runs out while they are still in
 * it, the next request says so once.
 */

/** How long one click or key lets an embed change the board, ms. */
import { uiText } from '../i18n/locale.ts';
export const EMBED_USE_MS = 60_000;

/** How lately the board must have heard from the embed while it held the keyboard, ms. */
export const EMBED_HEARD_MS = 1_500;

/** What a use tracker asks about the page. */
export interface EmbedUseSense {
  /** The embed may hold the keyboard and the page has focus. */
  owns(): boolean;
  /** The keyboard is in the embed's frame now. */
  holds(): boolean;
  /** The browser says a person acted just now. */
  acted(): boolean;
  now(): number;
}

/** An embed's use: see the module comment. */
export interface EmbedUse {
  /** The embed reported something (a click, a key, a request). */
  heard(): void;
  /** Whether a request now falls within the minute. */
  inUse(): boolean;
  /** Whether the minute ran out while the person is still in the embed (true once per minute). */
  ranOut(): boolean;
}

/** An {@link EmbedUse} over `sense`. */
export function createEmbedUse(sense: EmbedUseSense): EmbedUse {
  let actedAt = Number.NEGATIVE_INFINITY;
  let heardAt = Number.NEGATIVE_INFINITY;
  let toldFor = Number.NaN;
  return {
    heard() {
      if (!sense.owns()) return;
      heardAt = sense.now();
      if (sense.holds() && sense.acted()) actedAt = heardAt;
    },
    inUse() {
      const now = sense.now();
      return now - actedAt < EMBED_USE_MS && now - heardAt < EMBED_HEARD_MS;
    },
    ranOut() {
      if (actedAt === toldFor || !sense.owns() || !sense.holds()) return false;
      if (sense.now() - actedAt < EMBED_USE_MS) return false;
      toldFor = actedAt;
      return true;
    },
  };
}

/** Whether the browser says a person acted just now (always no where it cannot say). */
export function personJustActed(): boolean {
  if (typeof navigator === 'undefined' || !('userActivation' in navigator)) return false;
  return (navigator as Navigator & { userActivation: { isActive: boolean } }).userActivation.isActive;
}

/** Whether the browser can say a person acted (an embed may only change the board where it can). */
export function canTellActivation(): boolean {
  return typeof navigator !== 'undefined' && 'userActivation' in navigator;
}

/** Said when an embed asks after its minute ran out. */
export const EMBED_LAPSED_MESSAGE = uiText('The board stopped responding to this web embed. Press a control in it to continue.');
