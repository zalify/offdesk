import { isPlainObject } from './text.ts';

/** Coordinates shared with other readers. Panel numbers are zero-based, or -1 on an untabbed page. */
export interface DashboardPosition {
  panel: number;
  progress: number;
  hidden?: true;
  follows?: string;
  leading?: number;
}

export function readDashboardPosition(value: unknown, mayLead = true, now = Date.now()): DashboardPosition | null {
  if (!isPlainObject(value)) return null;
  const { panel, progress, follows, leading, hidden } = value;
  if (typeof panel !== 'number' || !Number.isSafeInteger(panel) || panel < -1) return null;
  if (typeof progress !== 'number' || !(progress >= 0 && progress <= 1)) return null;
  const result: DashboardPosition = { panel, progress };
  if (hidden === true) result.hidden = true;
  if (typeof follows === 'string' && /^[a-zA-Z0-9.:\-_]{1,128}$/.test(follows)) result.follows = follows;
  if (mayLead && typeof leading === 'number' && Number.isSafeInteger(leading) && leading > 0 && leading < now + 86_400_000) result.leading = leading;
  return result;
}
