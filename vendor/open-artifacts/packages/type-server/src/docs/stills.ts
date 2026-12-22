/**
 * The still pictures of a doc's YouTube videos, fetched when the doc is written to a file that shows them. The address
 * is built from the video's id on YouTube's picture host; a picture that can't be had is left out, and the file keeps
 * the video's link alone.
 */
import { type Block, hostedVideoOf, imageInfo, isAtom, videoStills, walk } from '@openartifactsai/docs-core';

/** How long an export waits for all of them, ms. */
const WAIT_MS = 8_000;
const MAX_BYTES = 4 * 1024 * 1024;

async function picture(url: string, signal: AbortSignal): Promise<Uint8Array | null> {
  try {
    const response = await fetch(url, { signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      return null;
    }
    const parts: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        return null;
      }
      parts.push(value);
    }
    const bytes = new Uint8Array(Buffer.concat(parts));
    return imageInfo(bytes) ? bytes : null;
  } catch {
    return null;
  }
}

/** The stills of the videos in `tabs`, by video id. */
export async function stillsOf(tabs: readonly { blocks: Block[] }[]): Promise<Map<string, Uint8Array>> {
  const ids = new Set<string>();
  for (const tab of tabs)
    for (const { block } of walk(tab.blocks))
      for (const item of block.inline ?? []) {
        const video = isAtom(item) && item.atom === 'media' ? hostedVideoOf(item.attrs) : null;
        if (video) ids.add(video.id);
      }
  const stills = new Map<string, Uint8Array>();
  if (!ids.size) return stills;
  const signal = AbortSignal.timeout(WAIT_MS);
  await Promise.all(
    [...ids].map(async id => {
      for (const url of videoStills(id)) {
        const bytes = await picture(url, signal);
        if (bytes) return void stills.set(id, bytes);
      }
    }),
  );
  return stills;
}
