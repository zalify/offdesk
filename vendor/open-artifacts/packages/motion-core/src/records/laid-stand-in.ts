import type { LaidItem } from './laid.ts';

/** The file a laid video left out of an export names: there is none, so it shows nothing but keeps its row. */
export const LEFT_OUT_ASSET = 'left-out.mp4';

/** What an export keeps of a laid item it leaves out: a video moved to a row of its own keeps its place there. */
export function laidStandIn(item: LaidItem): LaidItem[] {
  if (item.was === undefined) return [];
  const standIn: LaidItem = { id: item.id, kind: item.kind, asset: LEFT_OUT_ASSET, scene: item.scene, at: item.at, dur: item.dur, was: item.was };
  if (item.next !== undefined) standIn.next = item.next;
  return [standIn];
}
