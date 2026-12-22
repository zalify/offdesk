/**
 * The `sample` capability on frame-host's side: what the inner shell's three routes (`FRAME_SAMPLE_ROUTES`) check
 * before anything reaches the daemon, and the relay of the daemon's NDJSON stream back to the inner shell.
 *
 * Platform-neutral, like core.ts (which is its only user): no Node-only module, so a hosted site can carry it.
 */

import {
  MODEL_TIERS,
  SAMPLE_IMAGE_MAX_BYTES,
  SAMPLE_IMAGE_MEDIA_TYPES,
  SAMPLE_IMAGES_MAX_TOTAL_BYTES,
  SAMPLE_MAX_IMAGES,
  SAMPLE_MAX_PROMPT_BYTES,
  SAMPLE_MAX_TOOL_RESULT_BYTES,
  SAMPLE_EFFORTS,
  SAMPLE_STREAM_CONTENT_TYPE,
  lineDecoder,
  sampleInputBytes,
  sampleInputProblem,
  sampleToolsProblem,
  type SampleError,
  type SampleModelTier,
  type SampleStreamEvent,
  type SampleToolResult,
  type SampleWireOptions,
  type TypeApiSampleRequest,
} from '@openartifactsai/protocol';
import type { FrameReply, FrameSampleService } from './env.ts';

/**
 * The largest `POST /api/frame/sample` body: a call's images at their largest total as sent (the page downsizes them
 * first), base64, and room for the prompt (escaped) and the tool definitions.
 */
export const SAMPLE_BODY_MAX = Math.ceil(SAMPLE_IMAGES_MAX_TOTAL_BYTES / 3) * 4 + 4 * 1024 * 1024;

/** The headers of every `sample` stream frame-host answers. */
export const SAMPLE_STREAM_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Type': `${SAMPLE_STREAM_CONTENT_TYPE}; charset=utf-8`,
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
});

const TIERS = new Set<string>([...MODEL_TIERS, 'inherit']);
const MEDIA_TYPES = new Set<string>(SAMPLE_IMAGE_MEDIA_TYPES);
const EVENTS = new Set(['start', 'wait', 'ask', 'delta', 'tool', 'done', 'error']);
/** The option names that travel; anything else a page sent is dropped here. */
const WIRE_OPTIONS = ['images', 'cache', 'format', 'tools', 'model', 'effort', 'fast'] as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const utf8 = new TextEncoder();

/** A sample error. */
export function sampleError(code: SampleError['code'], message: string): SampleError {
  return { code, message };
}

/** One NDJSON line. */
export function sampleLine(event: SampleStreamEvent): Uint8Array {
  return utf8.encode(`${JSON.stringify(event)}\n`);
}

/** A whole `sample` stream that is one `error` line: how a refusal is answered (HTTP 200, as the stream would be). */
export function sampleErrorReply(error: SampleError): FrameReply {
  const body = sampleLine({ t: 'error', ...error });
  return { status: 200, headers: { ...SAMPLE_STREAM_HEADERS, 'Content-Length': body.length }, body };
}

/** The base64 text's decoded size, or -1 when it is not base64. */
function base64Bytes(data: string): number {
  if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return -1;
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return (data.length / 4) * 3 - pad;
}

/**
 * What a `POST /api/frame/sample` body asks for, checked as far as frame-host can (the daemon checks again, and the
 * rest): the call's parts, or the error it is answered with. `images`: whether the declaration lets the page send any.
 */
export function checkSampleRequest(
  body: Record<string, unknown>,
  images: boolean,
): { input: TypeApiSampleRequest['input']; modelTier: SampleModelTier; options: SampleWireOptions } | SampleError {
  const problem = sampleInputProblem(body.input);
  if (problem) return sampleError('invalid_request', problem);
  if (sampleInputBytes(body.input) > SAMPLE_MAX_PROMPT_BYTES) return sampleError('prompt_too_large', `input: at most ${SAMPLE_MAX_PROMPT_BYTES} bytes of text.`);
  const modelTier = body.modelTier === undefined ? 'default' : body.modelTier;
  if (typeof modelTier !== 'string' || !TIERS.has(modelTier)) return sampleError('invalid_request', 'modelTier: "default", "complex", "quick" or "inherit".');
  if (body.options !== undefined && !isObject(body.options)) return sampleError('invalid_request', 'options: an object.');
  const given = body.options ?? {};
  const options: Record<string, unknown> = {};
  for (const key of WIRE_OPTIONS) if (given[key] !== undefined) options[key] = given[key];
  if (options.effort !== undefined && !(SAMPLE_EFFORTS as readonly unknown[]).includes(options.effort)) return sampleError('invalid_request', `options.effort: one of ${SAMPLE_EFFORTS.join(', ')}.`);
  if (options.tools !== undefined) {
    const tools = sampleToolsProblem(options.tools);
    if (tools) return sampleError('invalid_request', tools);
  }
  if (options.images !== undefined) {
    const list = options.images;
    if (!Array.isArray(list)) return sampleError('invalid_request', 'options.images: a list of {mediaType, data}.');
    if (list.length && !images) return sampleError('images_unavailable', 'This page does not declare images: capabilities: {sample: {images: true}}.');
    if (list.length > SAMPLE_MAX_IMAGES) return sampleError('image_rejected', `At most ${SAMPLE_MAX_IMAGES} images per call.`);
    let total = 0;
    for (let i = 0; i < list.length; i++) {
      const image: unknown = list[i];
      if (!isObject(image) || typeof image.data !== 'string' || typeof image.mediaType !== 'string') return sampleError('invalid_request', `options.images[${i}]: {mediaType, data}.`);
      if (!MEDIA_TYPES.has(image.mediaType)) return sampleError('image_rejected', `options.images[${i}]: ${image.mediaType} is not one of ${SAMPLE_IMAGE_MEDIA_TYPES.join(', ')}.`);
      const bytes = base64Bytes(image.data);
      if (bytes <= 0) return sampleError('image_rejected', `options.images[${i}]: the bytes are not base64.`);
      if (bytes > SAMPLE_IMAGE_MAX_BYTES) return sampleError('image_rejected', `options.images[${i}]: over ${SAMPLE_IMAGE_MAX_BYTES} bytes as sent (the page downsizes images first).`);
      total += bytes;
    }
    if (total > SAMPLE_IMAGES_MAX_TOTAL_BYTES) return sampleError('image_rejected', `options.images: over ${SAMPLE_IMAGES_MAX_TOTAL_BYTES} bytes together as sent.`);
    if (!list.length) delete options.images;
  }
  return { input: body.input as TypeApiSampleRequest['input'], modelTier: modelTier as SampleModelTier, options: options as SampleWireOptions };
}

/** A `POST /api/frame/sample/tool` body, checked: its parts, or the error it is answered with. */
export function checkToolRequest(body: Record<string, unknown>): { sample: string; round: number; results: SampleToolResult[] } | SampleError {
  if (typeof body.sample !== 'string' || !body.sample || body.sample.length > 128) return sampleError('invalid_request', 'sample: the call id of its start event.');
  if (typeof body.round !== 'number' || !Number.isInteger(body.round) || body.round < 1) return sampleError('invalid_request', 'round: the round of its tool event.');
  if (!Array.isArray(body.results)) return sampleError('invalid_request', 'results: a list of {id, content, isError?}.');
  const results: SampleToolResult[] = [];
  for (let i = 0; i < body.results.length; i++) {
    const r: unknown = body.results[i];
    if (!isObject(r) || typeof r.id !== 'string' || typeof r.content !== 'string') return sampleError('invalid_request', `results[${i}]: {id, content, isError?}.`);
    if (utf8.encode(r.content).length > SAMPLE_MAX_TOOL_RESULT_BYTES) return sampleError('invalid_request', `results[${i}].content: at most ${SAMPLE_MAX_TOOL_RESULT_BYTES} bytes.`);
    results.push({ id: r.id, content: r.content, ...(r.isError === true ? { isError: true } : {}) });
  }
  return { sample: body.sample, round: body.round, results };
}

/** One line of the daemon's stream as an event, or null for a line that is not one (skipped). */
function eventOf(line: string): SampleStreamEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isObject(value) || typeof value.t !== 'string' || !EVENTS.has(value.t)) return null;
  if (value.t === 'error' && (typeof value.code !== 'string' || typeof value.message !== 'string')) {
    return { t: 'error', code: 'upstream_error', message: typeof value.message === 'string' ? value.message : 'The model call failed.' };
  }
  return value as SampleStreamEvent;
}

/**
 * The daemon's stream for one call, as the inner shell is answered: each event on a line of its own, nothing after
 * `done` or `error`, and an `upstream_error` line when the call could not be started or the stream ended without
 * either. Aborting `signal` (the inner shell went away) cancels the daemon's request and ends this quietly.
 */
export async function* relaySample(service: FrameSampleService, request: TypeApiSampleRequest, signal: AbortSignal, log: (line: string) => void): AsyncGenerator<Uint8Array> {
  let source: AsyncIterable<Uint8Array>;
  try {
    source = await service.start(request, signal);
  } catch (error) {
    if (signal.aborted) return;
    const message = (error as Error)?.message ?? String(error);
    log(`sample: not started: ${message}`);
    yield sampleLine({ t: 'error', code: 'upstream_error', message: `The model call could not be started: ${message}` });
    return;
  }
  const decoder = lineDecoder();
  const events = function* (lines: string[]): Generator<SampleStreamEvent> {
    for (const line of lines) {
      const text = line.trim();
      const event = text ? eventOf(text) : null;
      if (event) yield event;
    }
  };
  try {
    for await (const chunk of source) {
      for (const event of events(decoder.push(chunk))) {
        yield sampleLine(event);
        if (event.t === 'done' || event.t === 'error') return;
      }
    }
    for (const event of events(decoder.end())) {
      yield sampleLine(event);
      if (event.t === 'done' || event.t === 'error') return;
    }
  } catch (error) {
    if (signal.aborted) return;
    log(`sample: the stream broke: ${(error as Error)?.message ?? error}`);
  }
  if (!signal.aborted) yield sampleLine({ t: 'error', code: 'upstream_error', message: 'The model call ended without an answer.' });
}
