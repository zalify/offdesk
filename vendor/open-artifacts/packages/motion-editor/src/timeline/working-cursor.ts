/** Where the agent's pointer sits on the scene strip. */

export const CURSOR_SIZE = 16;
const PAD = 12;
/** Room the name tag needs beside the pointer; a narrower card shows the pointer alone. */
const TAG_ROOM = PAD + 62 + 6 + 30;

/** Where the pointer sits on a card `width` wide starting at `left`, and whether its name fits. */
export function cursorOnCard(left: number, width: number): { left: number; bare: boolean } {
  return { left: Math.round(left + Math.min(PAD, Math.max(0, (width - CURSOR_SIZE) / 2))), bare: width < TAG_ROOM };
}

/** `at` kept inside the part of the strip in view. */
export const keptInView = (at: number, from: number, to: number): number => Math.max(from, Math.min(at, to - CURSOR_SIZE));
