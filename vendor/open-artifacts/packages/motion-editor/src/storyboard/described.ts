/** A scene's description as the viewer reads the film: the texts they retyped in place of the ones written. Pure. */

import type { RetypedRecord } from '@openartifactsai/motion-core';

const WORD_CHAR = /\p{Letter}|\p{Mark}|\p{Number}/u;

/** Whether `text` has a letter or digit at `index` (false outside it). */
const wordCharAt = (text: string, index: number): boolean => index >= 0 && index < text.length && WORD_CHAR.test(text[index]!);

/**
 * `description` with each retyped text replaced where it stands as whole words, the longest texts first so a short one
 * never cuts into a longer one.
 */
export function describeWithRetyped(description: string, retyped: RetypedRecord | null): string {
  if (description === '' || retyped === null) return description;
  const changes = new Map<string, string>();
  for (const line of retyped.lines) {
    const was = line.was.trim();
    const now = line.v.trim();
    if (was !== '' && was !== now && !changes.has(was)) changes.set(was, now);
  }
  if (changes.size === 0) return description;
  const texts = [...changes.keys()].sort((a, b) => b.length - a.length);
  let out = '';
  let at = 0;
  while (at < description.length) {
    const found = wordCharAt(description, at - 1) ? undefined : texts.find((text) => description.startsWith(text, at) && !wordCharAt(description, at + text.length));
    if (found === undefined) {
      out += description[at];
      at += 1;
      continue;
    }
    out += changes.get(found)!;
    at += found.length;
  }
  return out;
}
