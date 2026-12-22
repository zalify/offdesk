/**
 * Saving a picture or an uploaded clip from the slide as a file: what can be
 * saved, which extension its type gets, and the name it is saved under.
 */

import { uiText } from '../i18n/locale.ts';
import { altIsFileName, type ImageNode } from '@openartifactsai/slides-core';

/** A picture or clip that can be saved. */
export interface MediaDownload {
  kind: 'image' | 'video';
  src: string;
  alt: string;
}

/** For each kind, the subtypes that can be saved and the extension each is saved with. */
const SAVED_AS: Record<MediaDownload['kind'], Record<string, string>> = {
  image: { png: 'png', jpeg: 'jpg', gif: 'gif', webp: 'webp', 'svg+xml': 'svg' },
  video: { mp4: 'mp4', webm: 'webm' },
};

/** An AVIF picture, by its data URL or its name: browsers save it as nothing else can open. */
function isAvif(src: string): boolean {
  const lower = src.toLowerCase();
  const prefix = 'data:image/avif';
  return lower.endsWith('.avif') || (lower.startsWith(prefix) && !/\w/.test(lower.charAt(prefix.length)));
}

/** What saving `node` would save; undefined for a hosted clip, an empty frame or an AVIF picture. */
export function mediaDownload(node: ImageNode): MediaDownload | undefined {
  if (node.video?.link) return undefined;
  if (node.video?.src) return { kind: 'video', src: node.video.src, alt: node.alt ?? '' };
  if (node.video || !node.src || isAvif(node.src)) return undefined;
  return { kind: 'image', src: node.src, alt: node.alt ?? '' };
}

/** The extension a file of `type` is saved with, or undefined when it is not a picture or clip. */
export function mediaExtension(type: string): string | undefined {
  const [kind = '', subtype = ''] = type.split(';')[0]!.trim().toLowerCase().split('/');
  if (kind !== 'image' && kind !== 'video') return undefined;
  const table = SAVED_AS[kind];
  return Object.hasOwn(table, subtype) ? table[subtype] : undefined;
}

/** The button's words. */
export function downloadWords(kind: MediaDownload['kind']): string {
  return kind === 'video' ? uiText('Download video') : uiText('Download image');
}

/** Said when saving fails. */
export function downloadFailedWords(kind: MediaDownload['kind']): string {
  return kind === 'video' ? uiText('Couldn\u2019t download the video.') : uiText('Couldn\u2019t download the image.');
}

/** The base name a download is saved under: the description (a file-name alt loses its extension), else image / video. */
export function downloadBase(item: MediaDownload): string {
  const alt = altIsFileName(item.alt) ? item.alt.trim().replace(/\.[^.]*$/, '') : item.alt;
  return alt.trim() || item.kind;
}

/** A `data:` URL's bytes. */
export function dataUrlBlob(url: string): Blob {
  const comma = url.indexOf(',');
  const [head, body] = url.startsWith('data:') && comma >= 0 ? [url.slice(5, comma), url.slice(comma + 1)] : ['', ''];
  const type = head.split(';')[0]!.trim().toLowerCase();
  const bytes = head.toLowerCase().endsWith(';base64') ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : new TextEncoder().encode(decodeURIComponent(body));
  return new Blob([bytes], { type });
}
