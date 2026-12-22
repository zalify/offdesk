/** Which scene card shows as picked, as the playhead moves. Pure. */

import type { ClockPart } from '@openartifactsai/motion-core';

/** A picked part's key, and whether the playhead has reached it since it was picked. */
export type PickedScene = { key: string; reached: boolean } | null;

/** What a pick names a part by: its scene id, else its place. */
export const partPickKey = (part: Pick<ClockPart, 'key'>, index: number): string => part.key ?? `#${index}`;

/** The index of the part the pick shows on, or -1. */
export function pickedPartIndex(picked: PickedScene, parts: readonly ClockPart[], at: number): number {
  if (picked === null) return -1;
  const index = parts.findIndex((part, i) => partPickKey(part, i) === picked.key);
  return index >= 0 && (picked.reached || index === at) ? index : -1;
}

/** The pick after the playhead moved to part `at` while settled: reached once there, gone once it leaves. */
export function pickAfterMove(picked: PickedScene, parts: readonly ClockPart[], at: number): PickedScene {
  if (picked === null) return null;
  const index = parts.findIndex((part, i) => partPickKey(part, i) === picked.key);
  if (index < 0 || (picked.reached && index !== at)) return null;
  if (!picked.reached && index === at) return { key: picked.key, reached: true };
  return picked;
}

