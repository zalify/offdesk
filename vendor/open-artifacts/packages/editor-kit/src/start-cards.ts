/** Moving among a row of start cards (an empty page's first choices) with the keyboard. */

/** What {@link moveAmongCards} reads of a key press on the cards' group. */
export interface CardKeyEvent {
  key: string;
  repeat: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  currentTarget: Element;
  preventDefault(): void;
}

/**
 * Arrow keys move between the group's cards (up and down by a row as they
 * wrap), Home and End to the first and last; a held Enter or Space presses
 * nothing more.
 */
export function moveAmongCards(event: CardKeyEvent): void {
  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    return;
  }
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const cards = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(':scope > button')];
  const at = cards.indexOf(event.currentTarget.ownerDocument.activeElement as HTMLButtonElement);
  if (at < 0) return;
  const perRow = Math.max(1, cards.filter((card) => card.offsetTop === cards[0]!.offsetTop).length);
  const steps: Record<string, number> = { ArrowLeft: at - 1, ArrowRight: at + 1, ArrowUp: at - perRow, ArrowDown: at + perRow, Home: 0, End: cards.length - 1 };
  const to = steps[event.key];
  if (to === undefined) return;
  event.preventDefault();
  cards[to]?.focus();
}
