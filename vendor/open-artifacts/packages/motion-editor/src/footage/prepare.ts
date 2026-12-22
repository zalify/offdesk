import { convertVideoPart, VideoPartError, type VideoFileFacts, type VideoPartOptions } from '@openartifactsai/motion-export';
import { hasHandle, keepAbove, linkFile, maximumLocalBytes } from './files.ts';

export type LocalPart = {
  ref: string;
  mime: 'video/mp4' | 'video/webm';
  local: { bytes: number };
  w: number;
  h: number;
};

interface StoredPart {
  file: Blob;
  width: number;
  height: number;
  sound: boolean;
  from: number;
  bytes: Uint8Array<ArrayBuffer> | null;
  local?: LocalPart;
}

const storage = new WeakMap<File, boolean>();
export const setLocal = (file: File, keep: boolean): void => {
  storage.set(file, keep);
};
export const preferLocal = (file: File, facts: VideoFileFacts): boolean =>
  storage.get(file) ?? (file.size > keepAbove || (hasHandle(file) && facts.avc === false));

export async function prepareVideo(file: File, options: VideoPartOptions): Promise<StoredPart> {
  const { facts, start } = options;
  if (preferLocal(file, facts)) {
    if (file.size > maximumLocalBytes) throw new VideoPartError('too-large');
    const ref = await linkFile(file);
    if (!ref || options.signal?.aborted) throw new VideoPartError('failed');
    const mime = file.type === 'video/webm' || /\.webm$/i.test(file.name) ? 'video/webm' : 'video/mp4';
    return {
      file,
      width: facts.width,
      height: facts.height,
      sound: facts.hasSound,
      from: start,
      bytes: null,
      local: { ref, mime, local: { bytes: file.size }, w: facts.width, h: facts.height },
    };
  }
  const encoded = await convertVideoPart(file, options);
  return { ...encoded, file: new Blob([encoded.bytes], { type: 'video/mp4' }), from: 0 };
}
