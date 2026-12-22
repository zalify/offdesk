/**
 * The editor runtime's `sample` capability: a built-in editor asks the person's model for text, as a page does with
 * `openArtifacts.use("sample")`. The function a page gets and the one an editor gets behave alike (the shapes and the
 * checks are `@openartifactsai/protocol/sample`'s): `sample(input, options)`, `sample.json(...)`, `sample.limits()`, and
 * one plain `{code, message, text?}` object for every failure.
 *
 * Underneath, a call travels by a {@link SampleTransport}: straight to the type server (`_api/sample`, an NDJSON
 * stream), or, inside the Shell, through its broker, which runs the same HTTP transport on the page's behalf. The
 * transport resolves each call with its last event (`done` or `error`) instead of rejecting, so a code, and the text a
 * failure keeps, cross the broker unchanged; the events before it (`wait`, `delta`, `tool`) come through `onEvent`.
 *
 * Editors send no images: a call that passes some is refused `images_unavailable`.
 */

import {
  MODEL_TIERS,
  SAMPLE_ACKED_WAIT_MS,
  SAMPLE_ERROR_CODES,
  SAMPLE_MAX_PROMPT_BYTES,
  SAMPLE_MAX_TOOL_RESULT_BYTES,
  SAMPLE_REPLY_BUDGET_MS,
  SAMPLE_TOOL_EXECUTE_MS,
  normalizeSampleCache,
  parseSampleJson,
  sampleInputBytes,
  sampleInputProblem,
  sampleToolsProblem,
} from '@openartifactsai/protocol/sample';
import type {
  SampleError,
  SampleErrorCode,
  SampleFunction,
  SampleInput,
  SampleLimits,
  SampleModelTier,
  SampleResult,
  SampleStreamEvent,
  SampleTextUpdate,
  SampleToolCall,
  SampleToolResult,
  SampleToolSpec,
  SampleWireOptions,
} from '@openartifactsai/protocol/sample';
import { readLines } from '@openartifactsai/protocol/stream';

/** Whether the person's grants already cover this artifact's calls: `granted`, `denied`, or `none` (a call would ask). */
export type SampleGrantState = 'granted' | 'denied' | 'none';

/**
 * The `sample` capability of an editor: the page-facing function (see `SampleFunction` in
 * `@openartifactsai/protocol/sample`), plus `state()`, which tells without asking whether a call would open a consent
 * dialog (so an editor asks in the background only once the person allowed it), and `request()`, which asks.
 */
export interface SampleCapability extends SampleFunction {
  state(): Promise<SampleGrantState>;
  /**
   * Asks the person, without a model call, in the consent dialog a call would open, and resolves what they answered
   * (`none` when they closed it). Only for something the person just did: in a Shell that cannot ask (an older one,
   * or none), the same as {@link state}.
   */
  request(): Promise<SampleGrantState>;
}

/** The last event of a call. */
export type SampleEndEvent = Extract<SampleStreamEvent, { t: 'done' }> | Extract<SampleStreamEvent, { t: 'error' }>;
/** An event of a call before its last one. */
export type SampleProgressEvent = Exclude<SampleStreamEvent, SampleEndEvent>;

/**
 * How calls travel. Every method is one the Shell's broker carries (`BROKERED_METHODS.sample`), and `onEvent` the
 * listener it forwards; none of them rejects with a sample failure: `start` resolves with the call's last event.
 */
export interface SampleTransport {
  /** Starts call `call` (an id the caller made): resolves with its `done` or `error` event, never rejects. */
  start(call: string, input: SampleInput, modelTier: SampleModelTier, options: SampleWireOptions): Promise<SampleEndEvent>;
  /** Hands back one round's results of call `call`: whether they were taken. */
  toolResults(call: string, results: SampleToolResult[]): Promise<boolean>;
  /** Stops call `call` (its `start` then resolves `cancelled`). */
  cancel(call: string): Promise<void>;
  readLimits(): Promise<SampleLimits | { error: SampleError }>;
  readState(): Promise<SampleGrantState>;
  /** Every call's events before its last one, with the call they are about. */
  onEvent(listener: (message: { call: string; event: SampleProgressEvent }) => void): () => void;
}

/** The transport methods, by the names the broker carries. */
export const SAMPLE_TRANSPORT_METHODS = ['start', 'toolResults', 'cancel', 'readLimits', 'readState'] as const;

const OPTIONS = new Set(['onText', 'signal', 'tools', 'images', 'modelTier', 'model', 'effort', 'fast', 'cache']);
const TIERS = new Set<string>([...MODEL_TIERS, 'inherit']);
const EFFORTS = new Set(['low', 'medium', 'high']);
const CODES = new Set<string>(SAMPLE_ERROR_CODES);
const STATES = new Set<string>(['granted', 'denied', 'none']);
const utf8 = new TextEncoder();
const noted = new Set<string>();

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (!isRecord(v) || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === null || proto === Object.prototype;
};
const isSignal = (v: unknown): v is AbortSignal => typeof AbortSignal !== 'undefined' && v instanceof AbortSignal;
const bytesOf = (text: string): number => utf8.encode(text).length;

/** A console note, once per text. */
function note(text: string): void {
  if (noted.has(text)) return;
  noted.add(text);
  console.warn(`openartifacts sample: ${text}`);
}

/** The one failure shape: a plain object. */
export function sampleFailure(code: SampleErrorCode, message: string, text?: string): SampleError {
  return text ? { code, message, text } : { code, message };
}

/** A failure as it arrived (a stream's `error` event, a broker's error): a known code, else `upstream_error`. */
function failureOf(error: unknown, fallbackText?: string): SampleError {
  const e = isRecord(error) ? error : {};
  const code = (typeof e.code === 'string' && CODES.has(e.code) ? e.code : 'upstream_error') as SampleErrorCode;
  const message = typeof e.message === 'string' && e.message ? e.message : code;
  const text = code === 'refused' ? undefined : typeof e.text === 'string' ? e.text : fallbackText;
  return sampleFailure(code, message, text || undefined);
}

interface EditorTool {
  spec: SampleToolSpec;
  execute: (input: Record<string, unknown>, context: { signal: AbortSignal }) => unknown;
}

interface Prepared {
  input: SampleInput;
  modelTier: SampleModelTier;
  options: SampleWireOptions;
  tools: Map<string, EditorTool>;
  onText: ((update: SampleTextUpdate) => unknown) | null;
  signal: AbortSignal | null;
}

/** Every check a call goes through before it leaves: the call, ready, or why it is refused. */
function prepare(input: unknown, given: unknown, json: boolean): Prepared | SampleError {
  if (given !== undefined && given !== null && !isPlain(given)) return sampleFailure('invalid_request', 'options: a plain object such as {onText, signal, modelTier}.');
  const options: Record<string, unknown> = given ?? {};
  const unknown = Object.keys(options).filter((k) => !OPTIONS.has(k));
  if (unknown.length) note(`${unknown.map((k) => `options.${k}`).join(', ')} ${unknown.length > 1 ? 'are not options' : 'is not an option'}; ignored.`);

  let signal: AbortSignal | null = null;
  if (options.signal !== undefined) {
    if (!isSignal(options.signal)) {
      const controller = isRecord(options.signal) && isSignal(options.signal.signal);
      return sampleFailure('invalid_request', controller ? 'options.signal: pass controller.signal, not the AbortController.' : 'options.signal: an AbortSignal.');
    }
    signal = options.signal;
    if (signal.aborted) return sampleFailure('cancelled', 'The signal was aborted before the call was sent.');
  }
  if (options.onText !== undefined && typeof options.onText !== 'function') return sampleFailure('invalid_request', 'options.onText: a function.');
  const modelTier = options.modelTier === undefined ? 'default' : options.modelTier;
  if (typeof modelTier !== 'string' || !TIERS.has(modelTier)) return sampleFailure('invalid_request', 'options.modelTier: "default", "complex", "quick" or "inherit".');

  const inputProblem = sampleInputProblem(input);
  if (inputProblem) return sampleFailure('invalid_request', inputProblem);
  if (sampleInputBytes(input) > SAMPLE_MAX_PROMPT_BYTES) return sampleFailure('prompt_too_large', `input: at most ${SAMPLE_MAX_PROMPT_BYTES} bytes of text.`);

  const wire: SampleWireOptions = {};
  const tools = new Map<string, EditorTool>();
  if (options.tools !== undefined) {
    const problem = sampleToolsProblem(options.tools);
    if (problem) return sampleFailure('invalid_request', problem);
    const list = options.tools as Record<string, unknown>[];
    for (let i = 0; i < list.length; i++) {
      const tool = list[i]!;
      if (typeof tool.execute !== 'function') return sampleFailure('invalid_request', `tools[${i}].execute: a function, run here when the model calls the tool.`);
      const spec: SampleToolSpec = { name: tool.name as string, description: tool.description as string };
      if (tool.inputSchema !== undefined) spec.inputSchema = JSON.parse(JSON.stringify(tool.inputSchema)) as SampleToolSpec['inputSchema'];
      tools.set(spec.name, { spec, execute: tool.execute as EditorTool['execute'] });
    }
    if (tools.size) wire.tools = [...tools.values()].map((t) => t.spec);
  }
  const cache = normalizeSampleCache(options.cache, tools.size > 0);
  if ('problem' in cache) return sampleFailure('invalid_request', cache.problem);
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

  if (options.images !== undefined) {
    const given = options.images;
    const count = typeof Blob !== 'undefined' && given instanceof Blob ? 1 : Array.isArray(given) ? given.length : isRecord(given) && typeof given.length === 'number' ? given.length : -1;
    if (count < 0) return sampleFailure('invalid_request', 'options.images: a Blob or File, or a list of them.');
    if (count > 0) return sampleFailure('images_unavailable', 'An editor cannot send images with sample.');
  }
  return {
    input: input as SampleInput,
    modelTier: modelTier as SampleModelTier,
    options: wire,
    tools,
    onText: typeof options.onText === 'function' ? (options.onText as Prepared['onText']) : null,
    signal,
  };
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
  console.warn(`openartifacts sample: tool ${name} threw:`, error);
  const message = isRecord(error) && typeof error.message === 'string' ? error.message : String(error);
  let content = `Error: ${message}`;
  while (bytesOf(content) > SAMPLE_MAX_TOOL_RESULT_BYTES) content = content.slice(0, Math.floor(content.length * 0.9));
  return { content, isError: true };
}

/** A per-load prefix plus a counter. */
function idMaker(): () => string {
  const prefix = Math.random().toString(36).slice(2, 10);
  let seq = 0;
  return () => `e${prefix}${(++seq).toString(36)}`;
}

/** Options of {@link createSampleFunction} (for tests). */
export interface SampleFunctionOptions {
  /** How long the host may take between two signs of life, ms. Default `SAMPLE_REPLY_BUDGET_MS`. */
  budgetMs?: number;
  /** After a `wait` event (a consent dialog is up, or the call waits its turn), ms. Default `SAMPLE_ACKED_WAIT_MS`. */
  waitMs?: number;
  /** Asks the person without a model call (the Shell's dialog); `null`: it cannot ask. Absent: `request()` is `state()`. */
  ask?: () => Promise<SampleGrantState | null>;
}

/** The editor's `sample` capability over `transport`. */
export function createSampleFunction(transport: SampleTransport, settings: SampleFunctionOptions = {}): SampleCapability {
  const budget = settings.budgetMs ?? SAMPLE_REPLY_BUDGET_MS;
  const waitMs = settings.waitMs ?? SAMPLE_ACKED_WAIT_MS;
  const nextId = idMaker();

  function call(input: unknown, options: unknown, json: boolean): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const ready = prepare(input, options, json);
      if ('code' in ready) return reject(ready);
      const { signal, onText, tools } = ready;
      const id = nextId();
      let sent = false;
      let settled = false;
      /** Everything streamed so far, and what `onText` last carried (the same once the text is not blank). */
      let text = '';
      let shown = '';
      /** Where the text of the last round starts (after the last tool round): what `json` reads. */
      let lastRound = 0;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let off: (() => void) | null = null;
      const toolControllers = new Set<AbortController>();

      const stopTimer = (): void => {
        if (timer) clearTimeout(timer);
        timer = null;
      };
      const settle = (): boolean => {
        if (settled) return false;
        settled = true;
        stopTimer();
        off?.();
        off = null;
        signal?.removeEventListener('abort', onAbort);
        for (const c of toolControllers) c.abort(new Error('The sample call ended.'));
        toolControllers.clear();
        return true;
      };
      const fail = (error: SampleError): void => {
        if (settle()) reject(error);
      };
      const end = (code: SampleErrorCode, message: string): void => {
        if (settled) return;
        if (sent) void transport.cancel(id).catch(() => undefined);
        fail(sampleFailure(code, message, shown || undefined));
      };
      function onAbort(): void {
        end('cancelled', 'The call was cancelled.');
      }
      signal?.addEventListener('abort', onAbort);
      const arm = (ms: number): void => {
        stopTimer();
        timer = setTimeout(() => end('upstream_error', 'sample did not answer in time.'), ms);
      };

      /** Calls `onText`, unless the call is over; its errors are the editor's own. */
      const deliver = (update: SampleTextUpdate): void => {
        if (settled || !onText || signal?.aborted) return;
        try {
          const out: unknown = onText(update);
          if (isRecord(out) && typeof out.then === 'function') (out as unknown as PromiseLike<unknown>).then(undefined, (error: unknown) => console.error('openartifacts sample: onText rejected:', error));
        } catch (error) {
          console.error('openartifacts sample: onText threw:', error);
        }
      };
      const show = (): void => {
        if (!text.trim() || text.length <= shown.length) return;
        const delta = text.slice(shown.length);
        shown = text;
        deliver({ text, delta });
      };

      const runTools = (calls: unknown): void => {
        const list: SampleToolCall[] = Array.isArray(calls) ? calls.filter((c): c is SampleToolCall => isRecord(c) && typeof c.id === 'string' && typeof c.name === 'string') : [];
        // The time a tool takes is not the host's: no timer until the results are sent.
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
        void Promise.all(list.map(runOne)).then(async (results) => {
          if (settled) return;
          const taken = await transport.toolResults(id, results).catch(() => false);
          if (settled) return;
          if (!taken) return end('upstream_error', 'The tool results could not be sent.');
          arm(budget);
        });
      };

      const done = (result: Record<string, unknown>): void => {
        if (typeof result.text !== 'string') return fail(sampleFailure('upstream_error', 'The answer was not one.', shown || undefined));
        const final = result.text;
        if (!final.trim()) return fail(sampleFailure('empty_completion', 'The model wrote no text.'));
        if (!final.startsWith(shown)) return fail(sampleFailure('upstream_error', 'The answer does not continue what had streamed.', shown || undefined));
        if (final.length > shown.length) {
          text = final;
          show();
          if (settled) return;
        }
        const truncated = result.truncated === true;
        if (json) {
          if (truncated) return fail(sampleFailure('invalid_json', 'The reply was cut short before its JSON was complete.', final));
          const parsed = parseSampleJson(lastRound > 0 && lastRound <= final.length ? final.slice(lastRound) : final);
          if (!parsed.ok) return fail(sampleFailure('invalid_json', 'The reply holds no JSON value.', final));
          if (settle()) resolve(parsed.value);
          return;
        }
        const tier = typeof result.modelTierApplied === 'string' && MODEL_TIERS.includes(result.modelTierApplied as never) ? result.modelTierApplied : 'default';
        const out: SampleResult = { text: final, truncated, modelTierApplied: tier as SampleResult['modelTierApplied'] };
        if (typeof result.modelApplied === 'string') out.modelApplied = result.modelApplied;
        if (settle()) resolve(out);
      };

      const onEvent = (event: SampleProgressEvent): void => {
        if (settled) return;
        if (event.t === 'wait' || event.t === 'ask') return arm(waitMs);
        if (event.t === 'delta') {
          arm(budget);
          if (typeof event.text !== 'string' || !event.text) return;
          text += event.text;
          show();
        } else if (event.t === 'tool') runTools(event.calls);
      };

      queueMicrotask(() => {
        if (settled) return;
        if (signal?.aborted) return fail(sampleFailure('cancelled', 'The call was cancelled before it was sent.'));
        off = transport.onEvent((message) => {
          if (message.call === id) onEvent(message.event);
        });
        sent = true;
        arm(budget);
        transport.start(id, ready.input, ready.modelTier, ready.options).then(
          (last) => {
            if (settled) return;
            if (isRecord(last) && last.t === 'done') done(last);
            else fail(failureOf(last, shown));
          },
          (error: unknown) => fail(failureOf(error, shown)),
        );
      });
    });
  }

  const sample = ((input: SampleInput, options?: unknown) => call(input, options, false)) as SampleCapability;
  sample.json = ((input: SampleInput, options?: unknown) => call(input, options, true)) as SampleCapability['json'];
  sample.limits = async () => {
    let answer: SampleLimits | { error: SampleError };
    try {
      answer = await transport.readLimits();
    } catch (error) {
      throw failureOf(error);
    }
    if (!isRecord(answer) || 'error' in answer) throw failureOf(isRecord(answer) ? (answer as { error?: unknown }).error : null);
    // An editor sends no images.
    const out: SampleLimits = { ...(answer as SampleLimits) };
    delete out.images;
    return out;
  };
  sample.state = async () => {
    try {
      const state = await transport.readState();
      return STATES.has(state) ? state : 'none';
    } catch {
      return 'none';
    }
  };
  sample.request = async () => {
    const asked = await settings.ask?.().catch(() => null);
    return asked && STATES.has(asked) ? asked : sample.state();
  };
  return sample;
}

/** `sample` with its transport's methods on it (not enumerable), as the Shell's broker calls them. */
export function withTransport(sample: SampleCapability, transport: SampleTransport): SampleCapability {
  for (const name of [...SAMPLE_TRANSPORT_METHODS, 'onEvent'] as const) {
    Object.defineProperty(sample, name, { value: (transport[name] as (...args: unknown[]) => unknown).bind(transport), enumerable: false });
  }
  return sample;
}

/** Options of {@link createHttpSampleTransport}. */
export interface HttpSampleTransportOptions {
  /** The absolute address of a page route, with its query. */
  url(path: string, query?: Record<string, string>): string;
  /** The page's client id: one view, which a decline holds for. */
  client: string;
  /** The routes (`API.sample` and the others of `http-api.ts`). */
  routes: { sample: string; sampleTool: string; sampleLimits: string; sampleState: string };
  /** The local provider includes the owner's login cookie across HTTPS ports. Defaults to the browser's fetch. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
}

/** The transport straight to the type server: `POST _api/sample` streams the call's events. */
export function createHttpSampleTransport(options: HttpSampleTransportOptions): SampleTransport {
  const { url, client, routes } = options;
  const send = options.fetch ?? ((input: string, init?: RequestInit) => fetch(input, init));
  const listeners = new Set<(message: { call: string; event: SampleProgressEvent }) => void>();
  const calls = new Map<string, { abort: AbortController; sample?: string; round?: number }>();
  const emit = (call: string, event: SampleProgressEvent): void => {
    for (const listener of [...listeners]) {
      try {
        listener({ call, event });
      } catch (error) {
        queueMicrotask(() => {
          throw error;
        });
      }
    }
  };
  const errorEvent = (code: SampleErrorCode, message: string): SampleEndEvent => ({ t: 'error', code, message });
  /** The failure a refused request means. */
  const refusal = async (response: Response): Promise<SampleEndEvent> => {
    const body = (await response.json().catch(() => null)) as { code?: unknown; message?: unknown } | null;
    const message = typeof body?.message === 'string' ? body.message : `HTTP ${response.status}`;
    // An older type server has no such route; a guest may not use the owner's models.
    if (response.status === 404) return errorEvent('capability_removed', message);
    if (response.status === 401 || response.status === 403) return errorEvent('capability_disabled', message);
    return errorEvent('upstream_error', message);
  };

  return {
    async start(call, input, modelTier, wire) {
      const abort = new AbortController();
      const entry: { abort: AbortController; sample?: string; round?: number } = { abort };
      calls.set(call, entry);
      try {
        let response: Response;
        try {
          response = await send(url(routes.sample), {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ input, modelTier, options: wire, client }),
            signal: abort.signal,
          });
        } catch (error) {
          if (abort.signal.aborted) return errorEvent('cancelled', 'The call was cancelled.');
          return errorEvent('upstream_error', `The call could not be sent (${(error as Error)?.message ?? error}).`);
        }
        if (!response.ok) return await refusal(response);
        if (!response.body) return errorEvent('upstream_error', 'The answer had no body.');
        const take = (line: string): SampleEndEvent | null => {
          let event: unknown;
          try {
            event = JSON.parse(line);
          } catch {
            return null;
          }
          if (!isRecord(event) || typeof event.t !== 'string') return null;
          if (event.t === 'done' || event.t === 'error') return event as unknown as SampleEndEvent;
          if (event.t === 'start') {
            if (typeof event.sample === 'string') entry.sample = event.sample;
            return null;
          }
          if (event.t === 'tool') {
            if (typeof event.sample === 'string') entry.sample = event.sample;
            if (typeof event.round === 'number') entry.round = event.round;
          }
          if (event.t === 'wait' || event.t === 'ask' || event.t === 'delta' || event.t === 'tool') emit(call, event as unknown as SampleProgressEvent);
          return null;
        };
        try {
          for await (const each of readLines(response.body)) {
            const line = each.trim();
            const last = line ? take(line) : null;
            if (last) return last;
          }
          return errorEvent('upstream_error', 'The model call ended without an answer.');
        } catch (error) {
          if (abort.signal.aborted) return errorEvent('cancelled', 'The call was cancelled.');
          return errorEvent('upstream_error', `The answer broke off (${(error as Error)?.message ?? error}).`);
        }
      } finally {
        calls.delete(call);
      }
    },
    async toolResults(call, results) {
      const entry = calls.get(call);
      if (!entry?.sample || !entry.round) return false;
      try {
        const response = await send(url(routes.sampleTool), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sample: entry.sample, round: entry.round, results }),
        });
        if (!response.ok) return false;
        const body = (await response.json().catch(() => null)) as { ok?: unknown } | null;
        return body?.ok === true;
      } catch {
        return false;
      }
    },
    async cancel(call) {
      calls.get(call)?.abort.abort();
    },
    async readLimits() {
      try {
        const response = await send(url(routes.sampleLimits, { client }), { cache: 'no-store' });
        if (!response.ok) {
          const last = await refusal(response);
          return { error: sampleFailure((last as { code: SampleErrorCode }).code, (last as { message: string }).message) };
        }
        return (await response.json()) as SampleLimits | { error: SampleError };
      } catch (error) {
        return { error: sampleFailure('upstream_error', `The limits could not be read (${(error as Error)?.message ?? error}).`) };
      }
    },
    async readState() {
      try {
        const response = await send(url(routes.sampleState), { cache: 'no-store' });
        if (!response.ok) return 'none';
        const body = (await response.json().catch(() => null)) as { state?: unknown } | null;
        return typeof body?.state === 'string' && STATES.has(body.state) ? (body.state as SampleGrantState) : 'none';
      } catch {
        return 'none';
      }
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
