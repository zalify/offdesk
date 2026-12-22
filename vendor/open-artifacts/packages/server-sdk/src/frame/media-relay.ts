/**
 * A page's and an editor's media calls on their way to the daemon (`open-artifacts.type.media`): the checks frame-host
 * (`POST /api/frame/media`) and a type server (`POST _api/media`) make before the daemon sees a call, and the relay of
 * the daemon's NDJSON answer, line by line, ending with exactly one `done` or `error` line whatever happens on the way.
 *
 * The request's files are the artifact's uploads (`/_blob/<id>`), never a path; the daemon asks the person on the
 * first call of a kind, runs the call to its end (no task) and stores what it made.
 */

import { pageMediaRequestProblem, SAMPLE_STREAM_CONTENT_TYPE, type MediaRequest, type MediaStreamEvent } from '@openartifactsai/protocol';
import type { FrameReply } from './env.ts';

/** The largest body of a media call: a request names files, it carries none. */
export const MEDIA_BODY_MAX = 256 * 1024;

/** The headers of a media stream (the same NDJSON as `sample`'s). */
export const MEDIA_STREAM_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Type': `${SAMPLE_STREAM_CONTENT_TYPE}; charset=utf-8`,
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
});

const utf8 = new TextEncoder();
const CLIENT = /^[A-Za-z0-9_-]{8,64}$/;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One NDJSON line. */
export function mediaLine(event: MediaStreamEvent): Uint8Array {
  return utf8.encode(`${JSON.stringify(event)}\n`);
}

/** A failure line. */
export function mediaErrorLine(code: string, message: string): Uint8Array {
  return mediaLine({ t: 'error', code, message });
}

/** A whole media stream that is one `error` line: how a refusal is answered (HTTP 200, as the stream would be). */
export function mediaErrorReply(error: { code: string; message: string }): FrameReply {
  const body = mediaErrorLine(error.code, error.message);
  return { status: 200, headers: { ...MEDIA_STREAM_HEADERS, 'Content-Length': body.length }, body };
}

/** A body's view id and request, or the failure that refuses it before the daemon sees it. */
export function checkMediaBody(body: unknown): { client: string; request: MediaRequest } | { code: string; message: string } {
  const b = isRecord(body) ? body : {};
  if (typeof b.client !== 'string' || !CLIENT.test(b.client)) return { code: 'invalid_request', message: 'client: the page’s client id.' };
  const problem = pageMediaRequestProblem(b.request);
  if (problem) return { code: 'invalid_request', message: problem };
  return { client: b.client, request: b.request as MediaRequest };
}

/**
 * The daemon's stream as lines, each passed on as it is, and one `error` line at the end when the stream stopped
 * without its last line (the daemon went away). Lines that are not events are dropped.
 */
export async function* relayMedia(source: AsyncIterable<Uint8Array>, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  const decoder = new TextDecoder();
  let buffered = '';
  let ended = false;
  const take = (text: string): Uint8Array | null => {
    let event: unknown;
    try {
      event = JSON.parse(text);
    } catch {
      return null;
    }
    if (!isRecord(event) || typeof event.t !== 'string') return null;
    if (event.t === 'done' || event.t === 'error') ended = true;
    return utf8.encode(`${JSON.stringify(event)}\n`);
  };
  try {
    for await (const chunk of source) {
      if (signal.aborted) return;
      buffered += decoder.decode(chunk, { stream: true });
      let at: number;
      while ((at = buffered.indexOf('\n')) >= 0) {
        const text = buffered.slice(0, at).trim();
        buffered = buffered.slice(at + 1);
        const out = text ? take(text) : null;
        if (out) yield out;
        if (ended) return;
      }
    }
    buffered += decoder.decode();
    const out = buffered.trim() ? take(buffered.trim()) : null;
    if (out) yield out;
  } catch (error) {
    if (signal.aborted) return;
    yield mediaErrorLine('upstream_error', `The media call broke off (${(error as Error)?.message ?? error}).`);
    return;
  }
  if (!ended && !signal.aborted) yield mediaErrorLine('upstream_error', 'The media call ended without an answer.');
}
