/**
 * A YouTube video in a doc: a `media` atom whose `src` is the video's own page and whose `alt` is its title. Nothing of
 * the video is stored; the page plays it in YouTube's player, and a file shows its picture with a link.
 *
 * Every reader takes the video's id out of `src` again here, so whatever was written there only ever becomes an address
 * on YouTube.
 */
import { parseVideoUrl, videoWatchUrl, type VideoLink } from '@openartifactsai/protocol/video-links';
import { isVideoMime } from './blobs.ts';

export interface HostedVideo {
  id: string;
  /** Whole seconds to start at. */
  start?: number;
  /** Its page on YouTube. */
  url: string;
  title: string;
}

/** What a video with no title is called. */
export const UNTITLED_VIDEO = 'YouTube video';
/** Longest title kept. */
export const VIDEO_TITLE_MAX = 300;

type MediaAttrs = Readonly<Record<string, unknown>>;

/** The YouTube video a link is to; null for any other address, a channel or a playlist included. */
export function youtubeLinkOf(url: unknown): (VideoLink & { url: string }) | null {
  const link = typeof url === 'string' ? parseVideoUrl(url) : null;
  const page = link?.provider === 'youtube' ? videoWatchUrl(link) : null;
  return link && page ? { ...link, url: page } : null;
}

/** The YouTube video a `media` atom shows; null for a picture, and for a video stored in the doc. */
export function hostedVideoOf(attrs: MediaAttrs | null | undefined): HostedVideo | null {
  if (!attrs || attrs.blob) return null;
  const link = youtubeLinkOf(attrs.src);
  if (!link) return null;
  const title = typeof attrs.alt === 'string' ? attrs.alt.trim() : '';
  return { id: link.id, ...(link.start ? { start: link.start } : {}), url: link.url, title };
}

/** The attrs of the `media` atom that shows `url`; null when it is not a YouTube video's link. */
export function hostedVideoAttrs(url: string, title = ''): { src: string; alt?: string } | null {
  const link = youtubeLinkOf(url);
  if (!link) return null;
  const alt = title.replace(/\s+/g, ' ').trim().slice(0, VIDEO_TITLE_MAX).trim();
  return { src: link.url, ...(alt ? { alt } : {}) };
}

/** Whether a `media` atom is a video: a stored file or one on YouTube. */
export const isVideoMedia = (attrs: MediaAttrs | null | undefined): boolean => isVideoMime(attrs?.mime) || !!hostedVideoOf(attrs);

/** The addresses of a video's still picture, best first. Every video has the last one. */
export const videoStills = (id: string): [large: string, small: string] => [`https://i.ytimg.com/vi/${id}/hq720.jpg`, `https://i.ytimg.com/vi/${id}/hqdefault.jpg`];

/** The line that stands for a video in a file: its title and where to watch it. */
export const hostedVideoLine = (video: HostedVideo): string => `▶ ${video.title || UNTITLED_VIDEO} (${video.url.replace(/^https:\/\/www\./, '')})`;
