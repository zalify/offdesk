/**
 * The editor's `sample` routes (`_api/sample`, `_api/sample/tool`, `_api/sample/limits`, `_api/sample/state`): what a
 * built-in editor's `use("sample")` calls, relayed to the daemon's Type API as `runtime: 'editor'`.
 *
 * The checks and the relay are frame-host's own (`@openartifactsai/server-sdk/frame/sample-relay`), so a call is held to
 * the same limits whether a page or an editor makes it. Editors send no images. The routes are the owner's, on this
 * computer: the server refuses them to guests and when a cloud host embeds it.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { OpenArtifactsError, type SampleError, type SampleLimits, type TypeApiSampleRequest } from '@openartifactsai/protocol';
import type { TypeApi } from '@openartifactsai/server-sdk/daemon';
import { SAMPLE_STREAM_HEADERS, checkSampleRequest, checkToolRequest, relaySample, sampleError, sampleLine } from '@openartifactsai/server-sdk/frame/sample-relay';
import { API } from '@openartifactsai/runtime/http-api';
import { HttpError, readJson, sendJson } from './http.ts';

/** What of the Type API client the routes use. */
export type SampleApi = Pick<TypeApi, 'sampleStream' | 'sampleTool' | 'sampleLimits' | 'sampleState'>;

/** The editor's `sample` routes. */
export const SAMPLE_ROUTES: ReadonlySet<string> = new Set<string>([API.sample, API.sampleTool, API.sampleLimits, API.sampleState]);

/** An editor's body: no images, so the prompt and the tool definitions (see `SAMPLE_MAX_PROMPT_BYTES`) and room. */
const BODY_MAX = 2 * 1024 * 1024;
const CLIENT = /^[A-Za-z0-9_-]{1,64}$/;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The daemon's client when it serves `sample` (a daemon of this release), else null. */
export function sampleApiOf(daemon: unknown): SampleApi | null {
  const api = daemon as Partial<SampleApi> | null;
  return api && typeof api.sampleStream === 'function' && typeof api.sampleTool === 'function' && typeof api.sampleLimits === 'function' && typeof api.sampleState === 'function' ? (api as SampleApi) : null;
}

/** A thrown Type API failure as a sample failure: an older daemon has no such route. */
function failureOf(error: unknown): SampleError {
  const code = error instanceof OpenArtifactsError ? error.code : (error as { code?: unknown } | null)?.code;
  const message = (error as Error)?.message ?? String(error);
  if (code === 'not_found') return sampleError('capability_removed', `This computer's Open Artifacts does not serve sample to editors (${message}).`);
  return sampleError('upstream_error', message);
}

/** Answers one of {@link SAMPLE_ROUTES} for artifact `id` (the caller checked the viewer is the owner). */
export async function handleSample(api: SampleApi, id: string, route: string, req: IncomingMessage, res: ServerResponse, url: URL, log: (line: string) => void): Promise<void> {
  const method = req.method ?? 'GET';
  switch (route) {
    case API.sampleLimits: {
      const client = url.searchParams.get('client') ?? '';
      if (!CLIENT.test(client)) return sendJson(res, 200, { error: sampleError('invalid_request', 'Not a client id.') });
      try {
        const limits: unknown = await api.sampleLimits({ id, view: client });
        if (!isObject(limits)) return sendJson(res, 200, { error: sampleError('upstream_error', 'The limits could not be read.') });
        // Never an images member: an editor sends none.
        const { images: _images, ...rest } = limits;
        return sendJson(res, 200, rest as unknown as SampleLimits);
      } catch (error) {
        return sendJson(res, 200, { error: failureOf(error) });
      }
    }
    case API.sampleState: {
      try {
        const { state } = await api.sampleState(id);
        return sendJson(res, 200, { state: state === 'granted' || state === 'denied' ? state : 'none' });
      } catch {
        return sendJson(res, 200, { state: 'none' });
      }
    }
    case API.sampleTool: {
      if (method !== 'POST') throw new HttpError(405, 'invalid', 'POST only.');
      const body = await readJson<unknown>(req, BODY_MAX);
      const checked = checkToolRequest(isObject(body) ? body : {});
      if ('code' in checked) return sendJson(res, 200, { error: checked });
      try {
        const answer = await api.sampleTool({ id, ...checked });
        return sendJson(res, 200, isObject(answer) && isObject(answer.error) ? answer : { ok: true });
      } catch (error) {
        return sendJson(res, 200, { error: failureOf(error) });
      }
    }
    case API.sample: {
      if (method !== 'POST') throw new HttpError(405, 'invalid', 'POST only.');
      const parsed = await readJson<unknown>(req, BODY_MAX);
      const body = isObject(parsed) ? parsed : {};
      // From here every outcome is a line of the stream (HTTP 200), as frame-host and the daemon answer.
      res.writeHead(200, { ...SAMPLE_STREAM_HEADERS });
      const line = (error: SampleError): void => void res.end(sampleLine({ t: 'error', ...error }));
      const client = body.client;
      if (typeof client !== 'string' || !CLIENT.test(client)) return line(sampleError('invalid_request', 'client: the page’s client id.'));
      const checked = checkSampleRequest(body, false);
      if ('code' in checked) return line(checked);
      const request: TypeApiSampleRequest = { id, view: client, runtime: 'editor', images: false, ...checked };
      // The page closing the request (its signal, or the page going away) cancels the call, and the model's request.
      const cancel = new AbortController();
      res.on('close', () => {
        if (!res.writableFinished) cancel.abort();
      });
      let source: AsyncIterable<Uint8Array>;
      try {
        source = await api.sampleStream(request, cancel.signal);
      } catch (error) {
        if (cancel.signal.aborted) return void res.end();
        log(`sample: not started: ${(error as Error)?.message ?? error}`);
        return line(failureOf(error));
      }
      const service = { start: async () => source, tool: api.sampleTool.bind(api), limits: api.sampleLimits.bind(api) };
      for await (const chunk of relaySample(service, request, cancel.signal, log)) {
        if (cancel.signal.aborted) break;
        res.write(chunk);
      }
      return void res.end();
    }
    default:
      throw new HttpError(404, 'not_found', 'No such route.');
  }
}
