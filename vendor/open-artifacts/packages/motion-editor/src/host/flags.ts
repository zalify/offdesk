import { readVideoFlags, type VideoFlags } from '@openartifactsai/motion-core';

/** Where a developer enables optional tools in this browser, e.g. `{"movExport": true}`. */
export const VIDEO_FLAGS_STORAGE_KEY = 'open-artifacts.video.flags';

function storedFlags(): string | null {
  try {
    return localStorage.getItem(VIDEO_FLAGS_STORAGE_KEY);
  } catch {
    return null;
  }
}

let flags: VideoFlags | null = null;

/** The features this page runs with, read once. */
export function videoFlags(): VideoFlags {
  flags ??= readVideoFlags(storedFlags());
  return flags;
}
