/**
 * How a small scene card is laid out: its picture beside its name and length, the picture over them, or only the name.
 * The whole strip takes one form, the roomiest every card has the width for. Pure.
 */

export type CardForm = 'beside' | 'under' | 'names';

/** The space after a card, out of its own scene's length: each card starts exactly where its scene does. */
export const CARD_GAP_PX = 6;
/** The picture's height, and how wide it may be for its height. */
export const CARD_STILL_PX = 32;
const NARROWEST = 9 / 16;
const WIDEST = 16 / 9;
/** The card's padding at each side, and the space between the picture and the name beside it. */
export const CARD_PAD_PX = 8;
export const CARD_STILL_GAP_PX = 8;
/** The least width an `under` card leaves its name and length. */
const UNDER_LABEL_PX = 28;

/** How tall the strip is in each form. */
export const CARD_HEIGHT: Readonly<Record<CardForm, number>> = { beside: 48, under: 64, names: 32 };

/** A card's width for a scene `span` pixels long; the last card has nothing to stand clear of. */
export const cardWidth = (span: number, last: boolean): number => Math.max(0, span - (last ? 0 : CARD_GAP_PX));

/** The picture's width for a film of this shape (width over height). */
export const cardStillWidth = (ratio: number): number => Math.round(CARD_STILL_PX * Math.min(WIDEST, Math.max(NARROWEST, ratio > 0 ? ratio : WIDEST)));

const fits = (width: number, still: number, form: 'beside' | 'under'): boolean => {
  const inside = width - 2 * CARD_PAD_PX;
  return form === 'beside' ? inside >= still + CARD_STILL_GAP_PX : inside >= Math.max(still, UNDER_LABEL_PX);
};

/** The form for cards of these `widths` with pictures `still` pixels wide. */
export function cardForm(widths: readonly number[], still: number): CardForm {
  return (['beside', 'under'] as const).find((form) => widths.every((width) => fits(width, still, form))) ?? 'names';
}

/** The room a card `width` wide leaves the name in it, inside its border. */
export function cardNameRoom(width: number, still: number, form: CardForm): number {
  return width - 2 - 2 * CARD_PAD_PX - (form === 'beside' ? still + CARD_STILL_GAP_PX : 0);
}
