import { MAX_LAID_SECONDS, MIN_LAID_SECONDS, type LaidItem, isLaidTake } from './laid.ts';
import { semitoneRate } from './sound-edits.ts';

const suffix = '.sound.mp4';
export const soundStem = (name: string): string | null => /^([a-z0-9](?:[a-z0-9-]{0,28}[a-z0-9])?)\.sound\.mp4$/.exec(name)?.[1] ?? null;

export function soundFilename(label: string, used: ReadonlySet<string>): string {
  const normalized = label
    .replace(/\.[^./]+$/, '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/\p{Mark}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const root = normalized || 'sound';
  for (let attempt = 1; ; attempt++) {
    const index = attempt === 1 ? '' : '-' + String(attempt);
    const name = root.slice(0, 30 - index.length).replace(/-+$/, '') + index + suffix;
    if (!used.has(name)) return name;
  }
}

/** Keep the source interval fixed when changing the pitch of a file at the playhead. */
export function pitchFile(item: LaidItem, step: number): LaidItem {
  if (item.kind !== 'sound' || item.of !== undefined || isLaidTake(item) || !Number.isFinite(step)) return item;
  const pitch = Math.min(12, Math.max(-12, Math.round(step)));
  const seconds = (item.dur * semitoneRate(item.pitch)) / semitoneRate(pitch);
  const copy = { ...item, dur: Math.min(MAX_LAID_SECONDS, Math.max(MIN_LAID_SECONDS, seconds)) };
  if (pitch === 0) delete copy.pitch;
  else copy.pitch = pitch;
  return copy;
}
