/** Which frame Save this frame saves, and the file it goes to. */

import { frameTimecode } from '@openartifactsai/motion-core';
import { exportFilename } from '@openartifactsai/motion-export';
import { FRAME_FILE_FALLBACK } from './words.ts';

/** The frame the playhead is in, as whole frames at a whole rate, never past the last frame. */
export function frameToSave(time: number, fps: number, duration: number): { at: number; fps: number } {
  const rate = fps > 0 ? Math.round(fps) : 60;
  const last = Math.max(0, Math.round(duration * rate) - 1);
  return { at: Math.max(0, Math.min(Math.floor(time * rate + 1e-6), last)) / rate, fps: rate };
}

/** The saved frame's file name. */
export function frameFileName(title: string, at: number, fps: number): string {
  const name = title.trim() === '' ? FRAME_FILE_FALLBACK : title;
  return exportFilename(`${name} - ${frameTimecode(at, fps).replaceAll(':', '-')}`, 'png');
}
