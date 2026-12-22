import { uiText } from '../i18n/labels.ts';
import type { MovieDestination } from '@openartifactsai/motion-export';
import { maybeSession } from '../host/session.ts';

type SavePicker = (options: {
  suggestedName: string;
  types: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle>;

function picker(): SavePicker | undefined {
  if (typeof window === 'undefined' || window.top !== window || !maybeSession()?.canEdit) return undefined;
  return (window as Window & { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
}

export function canWriteVideo(): boolean {
  return typeof picker() === 'function';
}

export interface DiskMovie extends MovieDestination {
  name: string;
  commit(): Promise<void>;
  discard(): Promise<void>;
}

export async function chooseMovie(name: string): Promise<DiskMovie> {
  const ask = picker();
  if (!ask) throw new Error(uiText('This browser cannot save a movie directly. Turn off writing to disk and try again.'));
  const handle = await ask.call(window, {
    suggestedName: name,
    types: [{ description: uiText('MP4 video'), accept: { 'video/mp4': ['.mp4'] } }],
  });
  const file = await handle.createWritable();
  return diskMovie(handle.name, file);
}

/** Each attempt writes a fresh temporary file. Only close publishes it to the selected path. */
export function diskMovie(name: string, file: Pick<FileSystemWritableFileStream, 'write' | 'truncate' | 'close' | 'abort'>): DiskMovie {
  let published = false;
  let bytes = 0;
  return {
    name,
    async reset() {
      await file.truncate(0);
      bytes = 0;
    },
    async put(position, data) {
      await file.write({ type: 'write', position, data: data.slice() });
      bytes = Math.max(bytes, position + data.length);
    },
    async commit() {
      if (bytes === 0) throw new Error(uiText('No video frames were written.'));
      await file.close();
      published = true;
    },
    async discard() {
      if (!published) await file.abort().catch(() => undefined);
    },
  };
}
