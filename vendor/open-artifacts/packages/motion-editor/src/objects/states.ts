/** How a thing's states (hidden, locked, muted) are told apart from the rest of it, and said. */

import * as words from './words.ts';

/** The fields that say what state a thing is in, which a lock does not keep from changing. */
const STATE_FIELDS: ReadonlySet<string> = new Set(['hidden', 'locked', 'level', 'loud']);

/** Whether `after` differs from `before` only in its states (hidden, locked, muted). */
export function onlyStatesChanged(before: object, after: object): boolean {
  const was = new Map(Object.entries(before));
  const now = new Map(Object.entries(after));
  const keys = new Set([...was.keys(), ...now.keys()]);
  return [...keys].every((key) => STATE_FIELDS.has(key) || JSON.stringify(was.get(key)) === JSON.stringify(now.get(key)));
}

/** A name with the states it is in, for what reads it aloud: "Shape, hidden, locked". */
export function nameWithStates(name: string, entry: { hidden?: true; locked?: true; kind?: string; level?: number }): string {
  const hidden = entry.hidden === true ? words.hiddenName(name) : name;
  const locked = entry.locked === true ? words.lockedName(hidden) : hidden;
  return entry.kind === 'video' && entry.level === 0 ? words.mutedName(locked) : locked;
}
