/**
 * The editor's `media` routes (`_api/media`, `_api/media/limits`, `_api/media/provenance`): what a built-in editor's
 * `use("media")` calls (speech, a transcript, pictures), relayed to the daemon's Type API as `runtime: 'editor'`.
 *
 * The checks and the relay are frame-host's own (`@openartifactsai/server-sdk/frame/media-relay`), so a call is held
 * to the same rules whether a page or an editor makes it: the request names the artifact's uploads, never a path; the
 * daemon asks the person on the first call of a kind and stores what was made. The routes are the owner's, on this
 * computer: the server refuses them to guests and when a cloud host embeds it.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { OpenArtifactsError } from '@openartifactsai/protocol';
import type { TypeApi } from '@openartifactsai/server-sdk/daemon';
import { MEDIA_BODY_MAX, MEDIA_STREAM_HEADERS, checkMediaBody, mediaErrorLine, relayMedia } from '@openartifactsai/server-sdk/frame/media-relay';
import { API } from '@openartifactsai/runtime/http-api';
import { HttpError, readJson, sendJson } from './http.ts';

/** What of the Type API client the routes use. */
export type MediaApi = Pick<TypeApi, 'mediaStream' | 'mediaLimits' | 'mediaProvenance'>;

/** The editor's `media` routes. */
export const MEDIA_ROUTES: ReadonlySet<string> = new Set<string>([API.media, API.mediaLimits, API.mediaProvenance]);

/** The daemon's client when it serves `media` (a daemon of this release), else null. */
export function mediaApiOf(daemon: unknown): MediaApi | null {
  const api = daemon as Partial<MediaApi> & { available?: boolean } | null;
  return api && api.available !== false && typeof api.mediaStream === 'function' && typeof api.mediaLimits === 'function' && typeof api.mediaProvenance === 'function' ? (api as MediaApi) : null;
}

/** A thrown Type API failure as a media failure: an older daemon has no such route. */
function failureOf(error: unknown): { code: string; message: string } {
  const code = error instanceof OpenArtifactsError ? error.code : (error as { code?: unknown } | null)?.code;
  const message = (error as Error)?.message ?? String(error);
  if (code === 'not_found') return { code: 'capability_removed', message: `This computer's Open Artifacts does not make media for editors (${message}).` };
  return { code: 'upstream_error', message };
}

/** Answers one of {@link MEDIA_ROUTES} for artifact `id` (the caller checked the viewer is the owner). */
export async function handleMedia(api: MediaApi, id: string, route: string, req: IncomingMessage, res: ServerResponse, url: URL, log: (line: string) => void): Promise<void> {
  const method = req.method ?? 'GET';
  switch (route) {
    case API.mediaLimits: {
      try {
        return sendJson(res, 200, await api.mediaLimits(id));
      } catch (error) {
        return sendJson(res, 200, { error: failureOf(error) });
      }
    }
    case API.mediaProvenance: {
      const ref = url.searchParams.get('ref') ?? '';
      if (!ref || ref.length > 300) return sendJson(res, 200, { error: { code: 'invalid_request', message: 'ref: a file the artifact keeps (/_blob/<id>).' } });
      try {
        return sendJson(res, 200, await api.mediaProvenance(id, ref));
      } catch (error) {
        return sendJson(res, 200, { error: failureOf(error) });
      }
    }
    case API.media: {
      if (method !== 'POST') throw new HttpError(405, 'invalid', 'POST only.');
      const body = await readJson<unknown>(req, MEDIA_BODY_MAX);
      // From here every outcome is a line of the stream (HTTP 200), as frame-host and the daemon answer.
      res.writeHead(200, { ...MEDIA_STREAM_HEADERS });
      const checked = checkMediaBody(body);
      if ('code' in checked) return void res.end(mediaErrorLine(checked.code, checked.message));
      // The editor closing the request (its signal, or the page going away) cancels the call.
      const cancel = new AbortController();
      res.on('close', () => {
        if (!res.writableFinished) cancel.abort();
      });
      let source: AsyncIterable<Uint8Array>;
      try {
        source = await api.mediaStream({ id, view: checked.client, runtime: 'editor', request: checked.request }, cancel.signal);
      } catch (error) {
        if (cancel.signal.aborted) return void res.end();
        log(`media: not started: ${(error as Error)?.message ?? error}`);
        const failure = failureOf(error);
        return void res.end(mediaErrorLine(failure.code, failure.message));
      }
      for await (const chunk of relayMedia(source, cancel.signal)) {
        if (cancel.signal.aborted) break;
        res.write(chunk);
      }
      return void res.end();
    }
    default:
      throw new HttpError(404, 'not_found', 'No such route.');
  }
}
