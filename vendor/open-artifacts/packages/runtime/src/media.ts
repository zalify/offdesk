/**
 * The `media` capability of an editor ({@link MediaCapability}): speech, transcripts, pictures, music, sound effects and video from the person's
 * media sources, through the type server (`_api/media`, `http-api.ts`) and the daemon's media gateway.
 *
 * A call travels by a {@link MediaTransport}: straight to the type server ({@link createHttpMediaTransport}), or
 * through the Shell's broker, whose page side carries the same methods (`BROKERED_METHODS.media`) and forwards the
 * progress events (`onEvent`). The capability itself (the kind added, the options read, errors made `Error`s with a
 * `code`) runs where the editor runs.
 */

import { readLines } from '@openartifactsai/protocol/stream';
import type { ImageResult, MediaKind, MediaOffers, MediaProvenance, MediaRequest, MediaResult, MusicResult, SfxResult, SpeechResult, TranscriptResult, VideoResult } from '@openartifactsai/protocol';
import type { MediaCallOptions, MediaCapability } from './capabilities.ts';

export { MEDIA_BLOB_REF, MEDIA_MAX_PROMPT_CHARS } from '@openartifactsai/protocol';
export type { ImageResult, MediaMaker, MediaOffers, MediaProvenance, SpeechResult, TranscriptResult } from '@openartifactsai/protocol';

/** The last event of a call. */
export type MediaEndEvent = { t: 'done'; result: MediaResult } | { t: 'error'; code: string; message: string; fix?: string };
/** A call's progress, as the source reports it. */
export interface MediaProgress {
  done: number;
  total?: number;
  note?: string;
}

/**
 * How calls travel. Every method is one the Shell's broker carries (`BROKERED_METHODS.media`), and `onEvent` the
 * listener it forwards; `start` resolves with the call's last event, never rejects.
 */
export interface MediaTransport {
  /** Starts call `call` (an id the caller made): resolves with its `done` or `error` event. */
  start(call: string, request: MediaRequest): Promise<MediaEndEvent>;
  /** Stops call `call` (its `start` then resolves `cancelled`). */
  cancel(call: string): Promise<void>;
  /** `limits()`'s answer, or `{error}` (named apart from the capability's own methods, which sit on the same object). */
  readLimits(): Promise<MediaOffers | { error: { code: string; message: string } }>;
  /** `provenance(ref)`'s answer, or `{error}`. */
  readProvenance(ref: string): Promise<{ provenance: MediaProvenance | null } | { error: { code: string; message: string } }>;
  /** Every call's progress, with the call it is about. */
  onEvent(listener: (message: { call: string; progress: MediaProgress }) => void): () => void;
}

/** The transport methods, by the names the broker carries. */
export const MEDIA_TRANSPORT_METHODS = ['start', 'cancel', 'readLimits', 'readProvenance'] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A media failure as the editor gets it: an `Error` with the code (and the fix, when there is one). */
export function mediaError(code: string, message: string, fix?: string): Error & { code: string; fix?: string } {
  const error = new Error(message || code) as Error & { code: string; fix?: string };
  error.name = 'MediaError';
  error.code = code || 'upstream_error';
  if (fix) error.fix = fix;
  return error;
}

let seq = 0;
const callId = (): string => `m${Date.now().toString(36)}${(++seq).toString(36)}`;

/** The capability over a transport. */
export function createMediaCapability(transport: MediaTransport): MediaCapability {
  const progressOf = new Map<string, (progress: MediaProgress) => void>();
  transport.onEvent(({ call, progress }) => {
    const listener = progressOf.get(call);
    if (!listener) return;
    try {
      listener(progress);
    } catch (error) {
      queueMicrotask(() => {
        throw error;
      });
    }
  });
  async function run(kind: MediaKind, given: unknown, options: MediaCallOptions | undefined): Promise<MediaResult> {
    if (!isRecord(given)) throw mediaError('invalid_request', `${kind}: the request is an object.`);
    const signal = options?.signal;
    if (signal?.aborted) throw mediaError('cancelled', 'The call was cancelled before it was sent.');
    const id = callId();
    if (typeof options?.onProgress === 'function') progressOf.set(id, options.onProgress.bind(options));
    const onAbort = (): void => void transport.cancel(id);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const { kind: _kind, ...rest } = given;
      const end = await transport.start(id, { ...rest, kind } as MediaRequest);
      if (end.t === 'done') return end.result;
      if (signal?.aborted) throw mediaError('cancelled', 'The call was cancelled.');
      throw mediaError(end.code, end.message, end.fix);
    } finally {
      signal?.removeEventListener('abort', onAbort);
      progressOf.delete(id);
    }
  }
  return {
    async limits() {
      const out: unknown = await transport.readLimits();
      if (isRecord(out) && isRecord(out.error)) throw mediaError(String(out.error.code ?? 'upstream_error'), String(out.error.message ?? 'The media sources could not be read.'));
      return out as MediaOffers;
    },
    speech: (request, options) => run('speech', request, options) as Promise<SpeechResult>,
    transcript: (request, options) => run('transcript', request, options) as Promise<TranscriptResult>,
    image: (request, options) => run('image', request, options) as Promise<ImageResult>,
    music: (request, options) => run('music', request, options) as Promise<MusicResult>,
    sfx: (request, options) => run('sfx', request, options) as Promise<SfxResult>,
    video: (request, options) => run('video', request, options) as Promise<VideoResult>,
    async provenance(ref) {
      if (typeof ref !== 'string' || !ref) throw mediaError('invalid_request', 'provenance(ref): a file the artifact keeps (/_blob/<id>).');
      const out: unknown = await transport.readProvenance(ref);
      if (isRecord(out) && isRecord(out.error)) throw mediaError(String(out.error.code ?? 'upstream_error'), String(out.error.message ?? 'The provenance could not be read.'));
      return (out as { provenance?: MediaProvenance | null }).provenance ?? null;
    },
  };
}

/** `media` with its transport's methods on it (not enumerable), as the Shell's broker calls them. */
export function withMediaTransport(media: MediaCapability, transport: MediaTransport): MediaCapability {
  for (const name of [...MEDIA_TRANSPORT_METHODS, 'onEvent'] as const) {
    Object.defineProperty(media, name, { value: (transport[name] as (...args: unknown[]) => unknown).bind(transport), enumerable: false });
  }
  return media;
}

/** Options of {@link createHttpMediaTransport}. */
export interface HttpMediaTransportOptions {
  /** The absolute address of a page route, with its query. */
  url(path: string, query?: Record<string, string>): string;
  /** The page's client id. */
  client: string;
  /** The routes (`API.media` and the others of `http-api.ts`). */
  routes: { media: string; mediaLimits: string; mediaProvenance: string };
  /**
   * How a request is sent; the global `fetch` without it. The local provider's own, which sends the owner's login
   * cookie when the Shell on the owner's HTTPS address brokers a page's calls to its editor on another port.
   */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

/** The transport straight to the type server: `POST _api/media` streams the call's events. */
export function createHttpMediaTransport(options: HttpMediaTransportOptions): MediaTransport {
  const { url, client, routes } = options;
  const send = options.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const listeners = new Set<(message: { call: string; progress: MediaProgress }) => void>();
  const calls = new Map<string, AbortController>();
  const failed = (code: string, message: string): MediaEndEvent => ({ t: 'error', code, message });
  const refusal = async (response: Response): Promise<{ code: string; message: string }> => {
    const body = (await response.json().catch(() => null)) as { code?: unknown; message?: unknown; error?: { code?: unknown; message?: unknown } } | null;
    const message = typeof body?.message === 'string' ? body.message : typeof body?.error?.message === 'string' ? body.error.message : `HTTP ${response.status}`;
    // An older type server has no such route; a guest may not use the owner's sources.
    if (response.status === 404) return { code: 'capability_removed', message };
    if (response.status === 401 || response.status === 403) return { code: 'not_granted', message };
    return { code: 'upstream_error', message };
  };
  return {
    async start(call, request) {
      const abort = new AbortController();
      calls.set(call, abort);
      try {
        let response: Response;
        try {
          response = await send(url(routes.media), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client, request }), signal: abort.signal });
        } catch (error) {
          if (abort.signal.aborted) return failed('cancelled', 'The call was cancelled.');
          return failed('upstream_error', `The call could not be sent (${(error as Error)?.message ?? error}).`);
        }
        if (!response.ok) {
          const no = await refusal(response);
          return failed(no.code, no.message);
        }
        if (!response.body) return failed('upstream_error', 'The answer had no body.');
        try {
          for await (const each of readLines(response.body)) {
            const line = each.trim();
            if (!line) continue;
            let event: unknown;
            try {
              event = JSON.parse(line);
            } catch {
              continue;
            }
            if (!isRecord(event)) continue;
            if (event.t === 'done' || event.t === 'error') return event as unknown as MediaEndEvent;
            if (event.t === 'progress' && typeof event.done === 'number') {
              const progress: MediaProgress = { done: event.done, ...(typeof event.total === 'number' ? { total: event.total } : {}), ...(typeof event.note === 'string' ? { note: event.note } : {}) };
              for (const listener of [...listeners]) {
                try {
                  listener({ call, progress });
                } catch (error) {
                  queueMicrotask(() => {
                    throw error;
                  });
                }
              }
            }
          }
          return failed('upstream_error', 'The media call ended without an answer.');
        } catch (error) {
          if (abort.signal.aborted) return failed('cancelled', 'The call was cancelled.');
          return failed('upstream_error', `The answer broke off (${(error as Error)?.message ?? error}).`);
        }
      } finally {
        calls.delete(call);
      }
    },
    async cancel(call) {
      calls.get(call)?.abort();
    },
    async readLimits() {
      try {
        const response = await send(url(routes.mediaLimits), { cache: 'no-store' });
        if (!response.ok) return { error: await refusal(response) };
        return (await response.json()) as MediaOffers | { error: { code: string; message: string } };
      } catch (error) {
        return { error: { code: 'upstream_error', message: `The media sources could not be read (${(error as Error)?.message ?? error}).` } };
      }
    },
    async readProvenance(ref) {
      try {
        const response = await send(url(routes.mediaProvenance, { ref }), { cache: 'no-store' });
        if (!response.ok) return { error: await refusal(response) };
        return (await response.json()) as { provenance: MediaProvenance | null } | { error: { code: string; message: string } };
      } catch (error) {
        return { error: { code: 'upstream_error', message: `The provenance could not be read (${(error as Error)?.message ?? error}).` } };
      }
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

// ---- making a file again ------------------------------------------------------------------------------------------

/**
 * How an editor makes a stored file again: `source`, a media call with the request its provenance kept (the person's
 * source, which made it); `agent`, a request to the agent, whose app made it with a tool of its own (or nobody knows
 * how it was made), so that the same tool makes it again and nothing of the person's is spent behind their back.
 */
export type MediaRemakeRoute = 'source' | 'agent';

/** A kind's source answers now. */
export function mediaKindAvailable(offers: MediaOffers | null | undefined, kind: MediaKind): boolean {
  return offers?.[kind]?.available === true;
}

/**
 * A transcript source answers now and gives the seconds of what is said: captions can be laid from it. A source whose
 * transcript is the text alone (`transcript.segments: false`) cannot place a caption.
 */
export function transcriptTimed(offers: MediaOffers | null | undefined): boolean {
  return mediaKindAvailable(offers, 'transcript') && offers?.transcript?.transcript?.segments !== false;
}

/**
 * The source a kind's calls go to now, as `limits()` names it, and whether it is the one that made the file
 * (`provenance.name`, the source's name in the person's settings): null when none answers now. The page never names a
 * source: a call goes where the daemon sends it, and this is how the page knows where that is.
 */
export function remakeSource(provenance: Pick<MediaProvenance, 'kind' | 'name'>, offers: MediaOffers | null | undefined): { label: string; same: boolean } | null {
  const offer = offers?.[provenance.kind];
  return offer?.available === true ? { label: offer.source, same: offer.name === provenance.name } : null;
}

/**
 * The way to make a file again, from its provenance: with the source when the platform made it through one
 * (`maker: 'source'`) and a source of its kind answers now; otherwise by asking the agent, where the editor can
 * (`canAsk`); `null` when neither can. A voice is the source's own: a clip is recorded again by the source only when
 * the one answering now is the one that recorded it ({@link remakeSource}), else by the agent (another source would
 * change the voice in the middle of the film, and the clip's voice is rarely one it has). A picture may be made again
 * by the source the person has now: the editor says which.
 */
export function remakeRoute(provenance: Pick<MediaProvenance, 'kind' | 'maker' | 'name'> | null | undefined, offers: MediaOffers | null | undefined, canAsk: boolean): MediaRemakeRoute | null {
  if (provenance?.maker === 'source') {
    const now = remakeSource(provenance, offers);
    if (now !== null && (provenance.kind !== 'speech' || now.same)) return 'source';
  }
  return canAsk ? 'agent' : null;
}

/** {@link createMediaLookup}'s reader. */
export interface MediaLookup {
  /** What the sources offer now (read again after a few seconds), or null when they cannot be read. */
  offers(): Promise<MediaOffers | null>;
  /** How a stored file was made, or null (unknown, or unreadable); a record once read is kept. */
  provenance(ref: string): Promise<MediaProvenance | null>;
  /** Forgets what was read (after a file was made, or a source changed). */
  forget(): void;
}

/** Reads limits and provenance for an editor's menus, sparing the daemon a request per menu opened. */
export function createMediaLookup(media: Pick<MediaCapability, 'limits' | 'provenance'> | null | undefined, freshMs = 5000): MediaLookup {
  let offers: { at: number; value: Promise<MediaOffers | null> } | null = null;
  const records = new Map<string, Promise<MediaProvenance | null>>();
  return {
    offers() {
      if (!media) return Promise.resolve(null);
      if (offers === null || Date.now() - offers.at > freshMs) offers = { at: Date.now(), value: media.limits().catch(() => null) };
      return offers.value;
    },
    provenance(ref) {
      if (!media || !ref) return Promise.resolve(null);
      const known = records.get(ref);
      if (known) return known;
      const reading = media.provenance(ref).catch(() => {
        records.delete(ref);
        return null;
      });
      records.set(ref, reading);
      return reading;
    },
    forget() {
      offers = null;
      records.clear();
    },
  };
}
