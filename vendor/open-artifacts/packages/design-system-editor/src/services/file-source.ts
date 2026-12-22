import { useEffect, useMemo, useState } from 'react';
import { mediaTypeOf } from '@openartifactsai/runtime';
import { projectUrl } from '../lib/color.ts';
import { useFiles } from '../state/files.ts';
import { artifactPath, session } from './session.ts';

/** An upload id is immutable. A file path on its own always serves today's bytes. */
export type FileSource = string | { path: string; version: number };

export function fileSource(path: string, blob: string | undefined, version: number | null): FileSource;
export function fileSource(path: string | undefined, blob: string | undefined, version: number | null): FileSource | null;
export function fileSource(path: string | undefined, blob: string | undefined, version: number | null): FileSource | null {
  if (blob) return new URL(`/_blob/${encodeURIComponent(blob)}`, location.href).href;
  if (!path) return null;
  return version === null ? projectUrl(path) : { path, version };
}

export function useFileSource(path?: string, blob?: string): FileSource | null {
  const version = useFiles((s) => s.preview);
  return useMemo(() => fileSource(path, blob, version), [path, blob, version]);
}

export async function readSource(source: FileSource): Promise<Blob> {
  if (typeof source === 'string') {
    const response = await fetch(source, { cache: 'no-store' });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    return response.blob();
  }
  const history = session().history!;
  const data = await history.readBytes(source.version, artifactPath(source.path));
  return new Blob([data.slice()], { type: mediaTypeOf(source.path, data) });
}

/** Temporary URLs only live as long as the image or video that uses them. */
export function useMediaUrl(source: FileSource | null, revision?: string): string | null {
  const [loaded, setLoaded] = useState<{ source: FileSource; url: string } | null>(null);
  useEffect(() => {
    if (!source || typeof source === 'string') return;
    let live = true;
    let url: string | undefined;
    void readSource(source).then((blob) => {
      if (!live) return;
      url = URL.createObjectURL(blob);
      setLoaded({ source, url });
    }).catch(() => {});
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [source]);
  if (typeof source === 'string') return revision ? `${source}?v=${encodeURIComponent(revision)}` : source;
  return source && loaded?.source === source ? loaded.url : null;
}
