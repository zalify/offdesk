/**
 * The review tools' own choices: the timecode in the time readout (this browser keeps it) and the safe zones over the
 * stage (kept for this tab only).
 */

import { create } from 'zustand';
import { readSwitch, writeSwitch } from '../stores/switches.ts';

const TIMECODE_KEY = 'motion-timecode';
const SAFE_ZONES_KEY = 'motion-safe-zones';

function readTabSwitch(key: string): boolean {
  try {
    return globalThis.sessionStorage?.getItem(key) === 'on';
  } catch {
    return false;
  }
}

export const useReviewPrefs = create<{ timecode: boolean; safeZones: boolean }>()(() => ({
  timecode: readSwitch(TIMECODE_KEY, false),
  safeZones: readTabSwitch(SAFE_ZONES_KEY),
}));

export function setTimecode(on: boolean): void {
  useReviewPrefs.setState({ timecode: on });
  writeSwitch(TIMECODE_KEY, on);
}

export function setSafeZones(on: boolean): void {
  useReviewPrefs.setState({ safeZones: on });
  try {
    globalThis.sessionStorage?.setItem(SAFE_ZONES_KEY, on ? 'on' : 'off');
  } catch {
    // Storage off: the choice lasts until the page reloads.
  }
}
