import { sharedCopy } from '../footage/files.ts';
import { uiText } from '../i18n/labels.ts';
import { mutedMedia, type Film } from '@openartifactsai/motion-core';
import { STANDALONE_MAX_BYTES, SourceExportError, pictureOnly } from '@openartifactsai/motion-export';
import { assetUrl } from '../host/assets.ts';

const over = (): never => {
  throw new SourceExportError(uiText('The media is too large for a portable copy. Trim long clips or export a movie instead.'), 'too_large');
};

/** Stop a streaming read at the limit, even if its response had no content length. */
async function boundedBytes(url: string, limit: number, signal?: AbortSignal): Promise<ArrayBuffer> {
  if (url.startsWith('data:') && url.length > (limit * 4) / 3 + 4096) over();
  const response = await fetch(url, { credentials: 'same-origin', signal: signal ?? null });
  if (!response.ok || !response.body) throw new Error(uiText('Missing file'));
  const reader = response.body.getReader();
  try {
    const size = Number(response.headers.get('Content-Length'));
    if (size > limit) over();
    const parts: Uint8Array<ArrayBuffer>[] = [];
    let length = 0;
    while (true) {
      signal?.throwIfAborted();
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length > limit) over();
      parts.push(part.value.slice());
    }
    if (!length) throw new Error(uiText('Empty file'));
    return await new Blob(parts).arrayBuffer();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Use one sanitized copy for both the standalone player and the separate source files. */
export async function portableAssets(film: Film, signal?: AbortSignal): Promise<Map<string, ArrayBuffer>> {
  const silent = mutedMedia(film);
  const bytes = new Map<string, ArrayBuffer>();
  let available = Math.floor((STANDALONE_MAX_BYTES * 3) / 4);
  const deadline = AbortSignal.timeout(120000);
  const control = signal ? AbortSignal.any([signal, deadline]) : deadline;
  for (const asset of film.assets) {
    const { name, mime, ref } = asset;
    const copy = sharedCopy(asset);
    if (ref.startsWith('local:') && !copy)
      throw new SourceExportError(
        uiText('\u201c{0}\u201d is on this device only. Make a video copy for sharing or export an MP4 instead.', name),
        'unreadable',
      );
    const url = assetUrl(copy?.ref ?? ref);
    const strip = mime.startsWith('video/') && silent.has(name);
    try {
      if (!url) throw new Error(uiText('Missing file'));
      const data = await boundedBytes(url, available, control);
      const ready = strip ? await pictureOnly(new Blob([data], { type: mime }), control) : data;
      available -= ready.byteLength;
      if (available < 0) over();
      bytes.set(copy?.ref ?? ref, ready);
    } catch (error) {
      signal?.throwIfAborted();
      if (error instanceof SourceExportError) throw error;
      if (deadline.aborted) throw new SourceExportError(uiText('Reading media took too long. Try again with shorter clips.'), 'unreadable');
      throw new SourceExportError(
        strip
          ? uiText('Could not remove the soundtrack from \u201c{0}\u201d. No copy was saved.', name)
          : uiText('Could not read \u201c{0}\u201d. Check that the file is available.', name),
        'unreadable',
      );
    }
  }
  return bytes;
}
