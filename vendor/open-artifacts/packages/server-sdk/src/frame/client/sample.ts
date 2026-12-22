/**
 * The page side of `sample`: what `openArtifacts.sample(input, options)` (and `.json`, `.limits`) does in the page
 * before and after the inner shell carries the call. The frame runtime (runtime.ts) loads this script on the page's
 * first `use("sample")` or call, from the page's own origin, and hands it a small host: posting envelopes, routing the
 * shell's answers back, the page's config and budget.
 *
 * Everything a call can get wrong is checked here, and refused (`invalid_request` and the rest) before anything leaves
 * the page. A call leaves on a microtask after `sample()` returns (or once its images are read), so aborting in the
 * same synchronous block sends nothing. While it runs, `onText` gets the whole answer so far and what was added,
 * page tools run here when the model calls them, and every failure is one plain `{code, message, text?}` object.
 *
 * A plain script: its values come only from the protocol's sample.ts, which a build bundles with it and the local
 * environment joins in front of it from source (local.ts); nothing else is imported but types.
 */

import { MODEL_TIERS, SAMPLE_ACKED_WAIT_MS, SAMPLE_IMAGE_MAX_BYTES, SAMPLE_IMAGE_MAX_SIDE, SAMPLE_IMAGES_MAX_TOTAL_BYTES, SAMPLE_ERROR_CODES, SAMPLE_IMAGE_MEDIA_TYPES, SAMPLE_MAX_IMAGE_INPUT_BYTES, SAMPLE_MAX_IMAGES, SAMPLE_MAX_PROMPT_BYTES, SAMPLE_MAX_TOOL_RESULT_BYTES, SAMPLE_TOOL_EXECUTE_MS, normalizeSampleCache, parseSampleJson, sampleInputBytes, sampleInputProblem, sampleToolsProblem } from '@openartifactsai/protocol/sample';
import type { SampleError, SampleErrorCode, SampleInput, SampleLimits, SampleModelTier, SampleResult, SampleTextUpdate, SampleToolCall, SampleToolResult, SampleToolSpec, SampleWireImage, SampleWireOptions } from '@openartifactsai/protocol/sample';
import { browserImageCodec, imageByteBudget, prepareImage } from './sample-images.ts';

/** What the frame runtime hands this script. */
export interface SampleHost {
  /** Whether the page runs inside its inner shell (else every call is refused). */
  framed: boolean;
  /** The `sample` config of `__frame_init` (`{images}`), read when a call starts. */
  config(): Record<string, unknown>;
  /** How long the shell may take to answer between two signs of life, ms (the `sample` budget). */
  budget(): number;
  /** A fresh call id, with the `sample` prefix. */
  id(): string;
  /** Posts one `__frame_cap` envelope of `sample` (brokerGen stamped); false when it could not be posted. */
  send(id: string, method: string, args: unknown[], activation: boolean): boolean;
  /** Hands the shell's messages about `id` (`__frame_cap_r`, `_ack`, `_p`) to `handler`; null stops them. */
  route(id: string, handler: ((message: Record<string, unknown>) => void) | null): void;
}

/** What this script gives the frame runtime back. */
export interface SampleModule {
  /** One call. `aborted`: the signal was already aborted when the page called (a reused controller). */
  call(input: unknown, options: unknown, json: boolean, aborted: boolean): Promise<unknown>;
  limits(): Promise<SampleLimits>;
  /** The artifact was updated under the page: the calls under way may not have run, and end. */
  rewired(message: string): void;
  /** The page is going away: the calls under way are cancelled. */
  pagehide(): void;
}

(() => {
  'use strict';
  const register = (window as unknown as { __openArtifactsSample?: (factory: (host: SampleHost) => SampleModule) => void }).__openArtifactsSample;
  if (typeof register !== 'function') return;

  const OPTIONS = new Set(['onText', 'signal', 'tools', 'images', 'modelTier', 'model', 'effort', 'fast', 'cache']);
  const TIERS = new Set<string>([...MODEL_TIERS, 'inherit']);
  const EFFORTS = new Set(['low', 'medium', 'high']);
  const CODES = new Set<string>(SAMPLE_ERROR_CODES);
  const MEDIA_TYPES = new Set<string>(SAMPLE_IMAGE_MEDIA_TYPES);
  const LIMITS_MS = 20_000;
  const utf8 = new TextEncoder();
  const noted = new Set<string>();

  const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
  const bytesOf = (text: string): number => utf8.encode(text).length;

  /** A console note, once per text. */
  function note(text: string): void {
    if (noted.has(text)) return;
    noted.add(text);
    console.warn(`openArtifacts.sample: ${text}`);
  }

  /** The one failure shape: a plain object. */
  function failure(code: SampleErrorCode, message: string, text?: string): SampleError {
    return text ? { code, message, text } : { code, message };
  }

  const isPlain = (v: unknown): v is Record<string, unknown> => {
    if (!isRecord(v) || Array.isArray(v)) return false;
    const proto: unknown = Object.getPrototypeOf(v);
    return proto === null || proto === Object.prototype;
  };
  const isSignal = (v: unknown): v is AbortSignal => typeof AbortSignal !== 'undefined' && v instanceof AbortSignal;
  const isBlob = (v: unknown): v is Blob => typeof Blob !== 'undefined' && v instanceof Blob;

  /** A tool as the page passed it, read once. */
  interface PageTool {
    spec: SampleToolSpec;
    execute: (input: Record<string, unknown>, context: { signal: AbortSignal }) => unknown;
  }

  /** A call checked and ready to leave, its images still to be read. */
  interface Prepared {
    input: SampleInput;
    modelTier: SampleModelTier;
    options: SampleWireOptions;
    images: Blob[];
    tools: Map<string, PageTool>;
    onText: ((update: SampleTextUpdate) => unknown) | null;
    signal: AbortSignal | null;
  }

  /** Every check a call goes through before it leaves: the call, ready, or why it is refused. */
  function prepare(input: unknown, given: unknown, json: boolean, aborted: boolean, images: boolean, refused: (count: number) => void): Prepared | SampleError {
    if (given !== undefined && given !== null && !isPlain(given)) {
      return failure('invalid_request', 'options: a plain object such as {onText, signal, modelTier}.');
    }
    const options: Record<string, unknown> = given ?? {};
    const unknown = Object.keys(options).filter((k) => !OPTIONS.has(k));
    if (unknown.length) note(`${unknown.map((k) => `options.${k}`).join(', ')} ${unknown.length > 1 ? 'are not options' : 'is not an option'}; ignored.`);

    let signal: AbortSignal | null = null;
    if (options.signal !== undefined) {
      if (!isSignal(options.signal)) {
        const controller = isRecord(options.signal) && isSignal(options.signal.signal);
        return failure('invalid_request', controller ? 'options.signal: pass controller.signal, not the AbortController.' : 'options.signal: an AbortSignal.');
      }
      signal = options.signal;
      if (signal.aborted) {
        if (aborted) note('the signal passed was already aborted, so the call was cancelled: create a new AbortController for each call.');
        return failure('cancelled', 'The signal was aborted before the call was sent.');
      }
    }
    if (options.onText !== undefined && typeof options.onText !== 'function') return failure('invalid_request', 'options.onText: a function.');
    const modelTier = options.modelTier === undefined ? 'default' : options.modelTier;
    if (typeof modelTier !== 'string' || !TIERS.has(modelTier)) return failure('invalid_request', 'options.modelTier: "default", "complex", "quick" or "inherit".');

    const inputProblem = sampleInputProblem(input);
    if (inputProblem) return failure('invalid_request', inputProblem);
    if (sampleInputBytes(input) > SAMPLE_MAX_PROMPT_BYTES) return failure('prompt_too_large', `input: at most ${SAMPLE_MAX_PROMPT_BYTES} bytes of text.`);

    const wire: SampleWireOptions = {};
    const tools = new Map<string, PageTool>();
    if (options.tools !== undefined) {
      const toolsProblem = sampleToolsProblem(options.tools);
      if (toolsProblem) return failure('invalid_request', toolsProblem);
      const list = options.tools as Record<string, unknown>[];
      for (let i = 0; i < list.length; i++) {
        const tool = list[i]!;
        if (typeof tool.execute !== 'function') return failure('invalid_request', `tools[${i}].execute: a function, run here when the model calls the tool.`);
        const spec: SampleToolSpec = { name: tool.name as string, description: tool.description as string };
        if (tool.inputSchema !== undefined) spec.inputSchema = JSON.parse(JSON.stringify(tool.inputSchema)) as SampleToolSpec['inputSchema'];
        tools.set(spec.name, { spec, execute: tool.execute as PageTool['execute'] });
      }
      if (tools.size) wire.tools = [...tools.values()].map((t) => t.spec);
    }
    const cache = normalizeSampleCache(options.cache, tools.size > 0);
    if ('problem' in cache) return failure('invalid_request', cache.problem);
    wire.cache = cache.cache;

    if (options.model !== undefined) {
      if (modelTier === 'inherit') note('options.model is ignored with modelTier "inherit".');
      else if (typeof options.model === 'string' && options.model.trim()) wire.model = options.model.trim();
      else note('options.model: a model id string; ignored.');
    }
    if (options.effort !== undefined) {
      if (typeof options.effort === 'string' && EFFORTS.has(options.effort)) wire.effort = options.effort as SampleWireOptions['effort'];
      else note('options.effort: "low", "medium" or "high"; ignored.');
    }
    if (options.fast !== undefined && options.fast !== null) {
      if (options.fast === 'auto' || options.fast === false) wire.fast = options.fast;
      else note('options.fast: "auto" or false; ignored.');
    }
    if (json) wire.format = 'json';

    let blobs: Blob[] = [];
    if (options.images !== undefined) {
      const given = options.images;
      if (isBlob(given)) blobs = [given];
      else if (Array.isArray(given)) blobs = given.slice();
      else if (isRecord(given) && typeof given.length === 'number') blobs = Array.from(given as unknown as ArrayLike<unknown>) as Blob[];
      else return failure('invalid_request', 'options.images: a Blob or File, or a list of them.');
      for (let i = 0; i < blobs.length; i++) if (!isBlob(blobs[i])) return failure('invalid_request', `options.images[${i}]: a Blob or File.`);
      if (blobs.length && !images) return failure('images_unavailable', 'This page cannot send images: its declaration needs capabilities: {sample: {images: true}}.');
      if (blobs.length > SAMPLE_MAX_IMAGES) {
        refused(blobs.length);
        return failure('image_rejected', `At most ${SAMPLE_MAX_IMAGES} images per call.`);
      }
      for (let i = 0; i < blobs.length; i++) {
        const blob = blobs[i]!;
        if (!MEDIA_TYPES.has(blob.type)) return failure('image_rejected', `options.images[${i}]: ${blob.type || 'an untyped file'} is not one of ${SAMPLE_IMAGE_MEDIA_TYPES.join(', ')}.`);
        if (blob.size > SAMPLE_MAX_IMAGE_INPUT_BYTES) return failure('image_rejected', `options.images[${i}]: over ${SAMPLE_MAX_IMAGE_INPUT_BYTES} bytes.`);
      }
    }
    return {
      input: input as SampleInput,
      modelTier: modelTier as SampleModelTier,
      options: wire,
      images: blobs,
      tools,
      onText: typeof options.onText === 'function' ? (options.onText as Prepared['onText']) : null,
      signal,
    };
  }

  /** A file's bytes, base64. */
  async function base64Of(blob: Blob): Promise<string> {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let out = '';
    for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000) as unknown as number[]);
    return btoa(out);
  }

  /**
   * The images as they travel: each downsized and encoded again here (client/sample-images.ts) to its share of the
   * call's byte budget, so a phone photo leaves the page at about a megapixel. One that cannot be made to fit, or not
   * decoded, refuses the call (`image_rejected`) before anything is sent.
   */
  async function wireImages(blobs: Blob[]): Promise<SampleWireImage[] | SampleError> {
    const budget = imageByteBudget(blobs.length);
    const codec = browserImageCodec();
    const prepared = await Promise.all(blobs.map((blob) => prepareImage(blob, budget, codec)));
    const out: SampleWireImage[] = [];
    for (let i = 0; i < prepared.length; i++) {
      const p = prepared[i]!;
      if ('problem' in p) return failure('image_rejected', `options.images[${i}]: ${p.problem}.`);
      out.push({ mediaType: p.blob.type as SampleWireImage['mediaType'], data: await base64Of(p.blob) });
    }
    return out;
  }

  /** A tool's return value as its result: a string, or JSON; never over the size limit. */
  function encodeResult(name: string, value: unknown): Omit<SampleToolResult, 'id'> {
    const tooLarge = (bytes: number): Omit<SampleToolResult, 'id'> => {
      note(`tool ${name} returned ${bytes} bytes; at most ${SAMPLE_MAX_TOOL_RESULT_BYTES} go back to the model.`);
      return { content: `Error: result too large (${bytes} bytes, at most ${SAMPLE_MAX_TOOL_RESULT_BYTES}); return less.`, isError: true };
    };
    if (typeof value === 'string') {
      const bytes = bytesOf(value);
      return bytes > SAMPLE_MAX_TOOL_RESULT_BYTES ? tooLarge(bytes) : { content: value };
    }
    if (value === undefined) return { content: '(no return value)' };
    let text: string | undefined;
    try {
      text = JSON.stringify(value);
    } catch (error) {
      note(`tool ${name} returned a value that is not JSON (${(error as Error)?.message ?? error}).`);
    }
    if (text === undefined) return { content: 'Error: the result cannot be sent as JSON; return a string or plain data.', isError: true };
    const bytes = bytesOf(text);
    return bytes > SAMPLE_MAX_TOOL_RESULT_BYTES ? tooLarge(bytes) : { content: text };
  }

  /** A throw as its result: `Error: <message>`, within the size limit. */
  function thrownResult(name: string, error: unknown): Omit<SampleToolResult, 'id'> {
    console.warn(`openArtifacts: page tool ${name} threw:`, error);
    const message = isRecord(error) && typeof error.message === 'string' ? error.message : String(error);
    let content = `Error: ${message}`;
    while (bytesOf(content) > SAMPLE_MAX_TOOL_RESULT_BYTES) content = content.slice(0, Math.floor(content.length * 0.9));
    return { content, isError: true };
  }

  /** One call under way, as the runtime can end it. */
  interface Running {
    /** Rejects the call with `code` (and what had streamed); `tell`: the shell is told to stop. */
    end(code: SampleErrorCode, message: string, tell: boolean): void;
  }

  register((host: SampleHost): SampleModule => {
    const running = new Set<Running>();

    function call(input: unknown, options: unknown, json: boolean, aborted: boolean): Promise<unknown> {
      return new Promise((resolve, reject) => {
        if (!host.framed) return reject(failure('capability_disabled', 'This page is not inside its frame shell.'));
        const imagesOn = host.config().images === true;
        const ready = prepare(input, options, json, aborted, imagesOn, (count) => host.send(host.id(), 'imagesRefused', [count], false));
        if ('code' in ready) return reject(ready);
        const { signal, onText, tools } = ready;

        let id: string | null = null;
        let settled = false;
        /** Everything streamed so far, and what `onText` last carried (the same once the text is not blank). */
        let text = '';
        let shown = '';
        /** Where the text of the last round starts (after the last tool round): what `json` reads. */
        let lastRound = 0;
        let timer: ReturnType<typeof setTimeout> | null = null;
        const toolControllers = new Set<AbortController>();

        const stopTimer = (): void => {
          if (timer) clearTimeout(timer);
          timer = null;
        };
        const settle = (): boolean => {
          if (settled) return false;
          settled = true;
          stopTimer();
          if (id) host.route(id, null);
          running.delete(entry);
          signal?.removeEventListener('abort', onAbort);
          for (const c of toolControllers) c.abort(new Error('The sample call ended.'));
          toolControllers.clear();
          return true;
        };
        const fail = (error: SampleError): void => {
          if (settle()) reject(error);
        };
        const withText = (code: SampleErrorCode, message: string): SampleError => failure(code, message, shown || undefined);
        /** Ends the call from here, with what had streamed; `tell`: the shell is told to stop (once it has the call). */
        const end = (code: SampleErrorCode, message: string, tell: boolean): void => {
          if (settled) return;
          if (tell && id) host.send(host.id(), 'cancelCall', [id], false);
          fail(withText(code, message));
        };
        const entry: Running = { end };
        function onAbort(): void {
          end('cancelled', 'The call was cancelled.', true);
        }
        signal?.addEventListener('abort', onAbort);
        running.add(entry);

        const arm = (ms: number): void => {
          stopTimer();
          timer = setTimeout(() => end('upstream_error', 'sample did not answer in time.', true), ms);
        };

        /** Calls `onText`, unless the call is over; its errors are the page's own. */
        const deliver = (update: SampleTextUpdate): void => {
          if (settled || !onText || signal?.aborted) return;
          try {
            const out: unknown = onText(update);
            if (isRecord(out) && typeof out.then === 'function') {
              (out as unknown as PromiseLike<unknown>).then(undefined, (error: unknown) => console.error('openArtifacts.sample: onText rejected:', error));
            }
          } catch (error) {
            console.error('openArtifacts.sample: onText threw:', error);
          }
        };
        /** Shows what streamed beyond `shown`, once the text is not blank. */
        const show = (): void => {
          if (!text.trim() || text.length <= shown.length) return;
          const delta = text.slice(shown.length);
          shown = text;
          deliver({ text, delta });
        };

        const runTools = (calls: unknown): void => {
          const list: SampleToolCall[] = Array.isArray(calls) ? calls.filter((c): c is SampleToolCall => isRecord(c) && typeof c.id === 'string' && typeof c.name === 'string') : [];
          // The time a page tool takes is not the shell's: no timer until the results are sent.
          stopTimer();
          lastRound = text.length;
          const runOne = (c: SampleToolCall): Promise<SampleToolResult> =>
            new Promise((done) => {
              const tool = tools.get(c.name);
              if (!tool) {
                note(`the model called ${c.name}, which is not in this call's tools.`);
                const offered = [...tools.keys()].join(', ') || 'none';
                done({ id: c.id, content: `Error: no tool named "${c.name.slice(0, 128)}"; this call offers: ${offered}.`, isError: true });
                return;
              }
              const controller = new AbortController();
              toolControllers.add(controller);
              let over = false;
              const finish = (result: Omit<SampleToolResult, 'id'>): void => {
                if (over) return;
                over = true;
                clearTimeout(limit);
                toolControllers.delete(controller);
                done({ id: c.id, ...result });
              };
              const limit = setTimeout(() => {
                controller.abort(new Error(`${c.name} took over ${SAMPLE_TOOL_EXECUTE_MS / 1000} s.`));
                finish({ content: `Error: ${c.name} did not finish within ${SAMPLE_TOOL_EXECUTE_MS / 1000} s.`, isError: true });
              }, SAMPLE_TOOL_EXECUTE_MS);
              // The call ended under the tool: nothing waits for its result any more.
              controller.signal.addEventListener('abort', () => clearTimeout(limit), { once: true });
              let out: unknown;
              try {
                out = tool.execute(isRecord(c.input) && !Array.isArray(c.input) ? c.input : {}, { signal: controller.signal });
              } catch (error) {
                finish(thrownResult(c.name, error));
                return;
              }
              Promise.resolve(out).then(
                (value) => finish(encodeResult(c.name, value)),
                (error: unknown) => finish(thrownResult(c.name, error)),
              );
            });
          void Promise.all(list.map(runOne)).then((results) => {
            if (settled || !id) return;
            if (!host.send(host.id(), 'toolResults', [id, results], false)) return end('upstream_error', 'The tool results could not be sent.', true);
            arm(host.budget());
          });
        };

        const done = (result: unknown): void => {
          if (!isRecord(result) || typeof result.text !== 'string') return fail(withText('upstream_error', 'The answer was not one.'));
          const final = result.text;
          if (!final.trim()) return fail(failure('empty_completion', 'The model wrote no text.'));
          if (!final.startsWith(shown)) return fail(withText('upstream_error', 'The answer does not continue what had streamed.'));
          if (final.length > shown.length) {
            text = final;
            show();
            // onText may have aborted the call.
            if (settled) return;
          }
          const truncated = result.truncated === true;
          if (json) {
            if (truncated) return fail(failure('invalid_json', 'The reply was cut short before its JSON was complete.', final));
            const parsed = parseSampleJson(lastRound > 0 && lastRound <= final.length ? final.slice(lastRound) : final);
            if (!parsed.ok) return fail(failure('invalid_json', 'The reply holds no JSON value.', final));
            if (settle()) resolve(parsed.value);
            return;
          }
          const tier = typeof result.modelTierApplied === 'string' && MODEL_TIERS.includes(result.modelTierApplied as never) ? result.modelTierApplied : 'default';
          const out: SampleResult = { text: final, truncated, modelTierApplied: tier as SampleResult['modelTierApplied'] };
          if (typeof result.modelApplied === 'string') out.modelApplied = result.modelApplied;
          if (settle()) resolve(out);
        };

        const failed = (error: unknown): void => {
          const e = isRecord(error) ? error : {};
          const code = (typeof e.code === 'string' && CODES.has(e.code) ? e.code : 'upstream_error') as SampleErrorCode;
          const message = typeof e.message === 'string' && e.message ? e.message : code;
          const partial = code === 'refused' ? undefined : typeof e.text === 'string' ? e.text : shown || undefined;
          fail(failure(code, message, partial));
        };

        const onMessage = (d: Record<string, unknown>): void => {
          if (settled) return;
          if (d.__frame_cap_ack === true) return arm(SAMPLE_ACKED_WAIT_MS);
          if (d.__frame_cap_p === true) {
            const p = isRecord(d.p) ? d.p : {};
            if (p.type === 'text' && typeof p.text === 'string') {
              arm(host.budget());
              if (!p.text) return;
              text += p.text;
              show();
            } else if (p.type === 'tool_use') runTools(p.calls);
            return;
          }
          if (d.__frame_cap_r === true) {
            if (d.error != null) failed(d.error);
            else done(d.result);
          }
        };

        const send = (options: SampleWireOptions): void => {
          if (settled) return;
          if (signal?.aborted) return fail(failure('cancelled', 'The call was cancelled before it was sent.'));
          id = host.id();
          host.route(id, onMessage);
          arm(host.budget());
          if (!host.send(id, 'sample', [ready.input, ready.modelTier, options], true)) fail(failure('upstream_error', 'The call could not be sent.'));
        };
        if (!ready.images.length) {
          queueMicrotask(() => send(ready.options));
          return;
        }
        wireImages(ready.images).then(
          (images) => (Array.isArray(images) ? send({ ...ready.options, images }) : fail(images)),
          (error: unknown) => fail(failure('image_rejected', `An image could not be read (${(error as Error)?.message ?? error}).`)),
        );
      });
    }

    function limits(): Promise<SampleLimits> {
      return new Promise((resolve, reject) => {
        if (!host.framed) return reject(failure('capability_disabled', 'This page is not inside its frame shell.'));
        const id = host.id();
        const timer = setTimeout(() => {
          host.route(id, null);
          reject(failure('upstream_error', 'sample.limits did not answer in time.'));
        }, LIMITS_MS);
        host.route(id, (d) => {
          if (d.__frame_cap_r !== true) return;
          clearTimeout(timer);
          host.route(id, null);
          if (d.error != null || !isRecord(d.result)) {
            const e = isRecord(d.error) ? d.error : {};
            return reject(failure((typeof e.code === 'string' && CODES.has(e.code) ? e.code : 'upstream_error') as SampleErrorCode, typeof e.message === 'string' ? e.message : 'The limits could not be read.'));
          }
          const out = { ...d.result } as unknown as SampleLimits;
          if (host.config().images !== true) delete out.images;
          // What the page side does to images before they leave: the caps it downsizes them to.
          else if (isRecord(out.images)) out.images = { ...out.images, maxSide: SAMPLE_IMAGE_MAX_SIDE, maxBytes: SAMPLE_IMAGE_MAX_BYTES, maxTotalBytes: SAMPLE_IMAGES_MAX_TOTAL_BYTES };
          resolve(out);
        });
        if (!host.send(id, 'limits', [], false)) {
          clearTimeout(timer);
          host.route(id, null);
          reject(failure('upstream_error', 'sample.limits could not be sent.'));
        }
      });
    }

    return {
      call,
      limits,
      rewired: (message) => {
        for (const r of [...running]) r.end('upstream_error', message, true);
      },
      pagehide: () => {
        for (const r of [...running]) r.end('cancelled', 'The page was closed.', true);
      },
    };
  });
})();
