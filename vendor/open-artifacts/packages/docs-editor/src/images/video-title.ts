/** What YouTube says of a video before it goes into the doc: its title, or that it can't be shown on other sites. */
import { youtubeLinkOf } from '@openartifactsai/docs-core';

/** `missing`: there is no such video; `private`: its owner doesn't let it play here. */
export type VideoLookup = { title: string } | { refused: 'missing' | 'private' };

const WAIT_MS = 6_000;

/** The answer a status of YouTube's lookup stands for; null when the status says nothing of the video. */
export function lookupRefusal(status: number): 'missing' | 'private' | null {
  if (status === 401 || status === 403) return 'private';
  return status === 400 || status === 404 ? 'missing' : null;
}

/**
 * Looks a video up by its link. Null when YouTube gave no answer (no network, a slow one, an error of its own): whether
 * the video can play is then not known.
 */
export async function lookUpVideo(url: string, signal?: AbortSignal): Promise<VideoLookup | null> {
  const link = youtubeLinkOf(url);
  if (!link) return { refused: 'missing' };
  const page = `https://www.youtube.com/watch?v=${link.id}`;
  const deadline = AbortSignal.timeout(WAIT_MS);
  try {
    const response = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(page)}`, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    const refused = lookupRefusal(response.status);
    if (refused) return { refused };
    if (!response.ok) return null;
    const answer = (await response.json()) as { title?: unknown } | null;
    return { title: typeof answer?.title === 'string' ? answer.title : '' };
  } catch {
    return null;
  }
}
