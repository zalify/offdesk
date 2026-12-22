/**
 * Changes made from the format bar to an item while its text is being
 * typed (its size, color, alignment…): what each one changed, so ⌘Z and
 * ⇧⌘Z in the text can take it back or bring it again while the words are
 * as they were right after it.
 */

import type { BoardElement } from '@openartifactsai/whiteboard-core';

/** One change to an item's fields (not its words) while it was typed in. */
export interface FieldStep {
  /** The item's words right after the change. */
  words: string;
  /** The fields the change set. */
  fields: readonly string[];
  /** Their values before the change. */
  was: Readonly<Record<string, unknown>>;
  /** Their values after it. */
  now: Readonly<Record<string, unknown>>;
}

const fieldsOf = (element: BoardElement): Readonly<Record<string, unknown>> => ({ ...element });

const sameValue = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * The step a change made to an item, or `undefined` when the change
 * touched its words or nothing at all (typing is the browser's to undo).
 */
export function fieldStepOf(before: BoardElement, after: BoardElement): FieldStep | undefined {
  const was = fieldsOf(before);
  const now = fieldsOf(after);
  if (!sameValue(was.text, now.text)) return undefined;
  const fields = [...new Set([...Object.keys(was), ...Object.keys(now)])].filter((field) => !sameValue(was[field], now[field]));
  if (fields.length === 0) return undefined;
  const pick = (from: Readonly<Record<string, unknown>>) => Object.fromEntries(fields.map((field) => [field, from[field]]));
  return { words: typeof now.text === 'string' ? now.text : '', fields, was: pick(was), now: pick(now) };
}

/**
 * Whether undoing (or redoing) a step still fits the item: its words are
 * those the step left, and its fields hold what the step left them at
 * (what it found them at, for a redo).
 */
export function fieldStepFits(step: FieldStep, element: BoardElement, direction: 'undo' | 'redo'): boolean {
  const current = fieldsOf(element);
  if (current.text !== step.words) return false;
  const expected = direction === 'undo' ? step.now : step.was;
  return step.fields.every((field) => sameValue(current[field], expected[field]));
}

/** `element` with `values` set on it (a field set to `undefined` is taken off). */
export function withFields<T extends BoardElement>(element: T, values: Readonly<Record<string, unknown>>): T {
  const next: Record<string, unknown> = { ...element };
  for (const [field, value] of Object.entries(values)) {
    if (value === undefined) delete next[field];
    else next[field] = value;
  }
  return next as T;
}
