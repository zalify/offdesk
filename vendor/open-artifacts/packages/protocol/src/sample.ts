/**
 * The `sample` capability: a page asks a model for text, and the person (never the page) picks which model source
 * answers. Every shape the page, the inner shell, frame-host, a type server, the daemon, the Shell and a Harness adapter
 * exchange for it is here, with the numbers they share.
 *
 * The path of one call, on this computer:
 *
 * ```text
 * page ── __frame_cap {cap:'sample'} ──► inner shell ── POST /api/frame/sample (NDJSON) ──► frame-host
 *   ◄── __frame_cap_ack / __frame_cap_p / __frame_cap_r ──┘                                   │
 *                                                       Type API `type.sample` (NDJSON) ◄─────┘
 *                                                                   │
 *                                          daemon: consent (grants.json) → source (models.json) → gateway round loop
 * ```
 *
 * On a hosted site the gateway runs in the outer Shell instead and the inner shell hands it the call; the page side
 * does not change.
 *
 * Sections: numbers · page-facing API · page ⇄ inner shell · inner shell ⇄ frame-host HTTP · Type API bodies ·
 * normalized turns and the Harness API's `sample.create` · `models.json` · `grants.json` · Library routes' bodies and
 * events · usage records · pure helpers (input checks, the tolerant JSON reader, grant lookup).
 *
 * Platform neutral: no Node or DOM APIs.
 */

import type { McpAskEvent, McpRemember, McpUsageCount } from './page-mcp.ts';
import type { MediaArtifactGrants, MediaConfig, MediaErrorCode, MediaGrantAsk, MediaKind, MediaUnits, MediaUsageTotals } from './media.ts';

// ---- numbers ------------------------------------------------------------------------------------------------------

/** Largest `input`, in UTF-8 bytes of text: the prompt string, or every turn's `content` together. */
export const SAMPLE_MAX_PROMPT_BYTES = 262_144;
/** Most turns one `input` array may hold. */
export const SAMPLE_MAX_TURNS = 1000;

/** Most images one call may carry. */
export const SAMPLE_MAX_IMAGES = 4;
/** Largest image file the page accepts before it downsizes it, in bytes (20 MB). */
export const SAMPLE_MAX_IMAGE_INPUT_BYTES = 20 * 1024 * 1024;
/** Largest image side the page accepts before it downsizes it, in pixels. */
export const SAMPLE_MAX_IMAGE_INPUT_SIDE = 10_000;
/** Largest image the page accepts before it downsizes it, in pixels (64 megapixels). */
export const SAMPLE_MAX_IMAGE_INPUT_PIXELS = 64_000_000;
/** About how many pixels the page downsizes each image to before it is sent (1.2 megapixels). */
export const SAMPLE_IMAGE_TARGET_PIXELS = 1_200_000;
/** Longest side of an image as sent, in pixels. */
export const SAMPLE_IMAGE_MAX_SIDE = 1568;
/** Largest image as sent, in bytes (2 MB). */
export const SAMPLE_IMAGE_MAX_BYTES = 2 * 1024 * 1024;
/** Largest total of one call's images as sent, in bytes (5 MB). */
export const SAMPLE_IMAGES_MAX_TOTAL_BYTES = 5 * 1024 * 1024;
/** The image types a call may carry, as sent and as {@link SampleImageLimits.mediaTypes} lists them. */
export const SAMPLE_IMAGE_MEDIA_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const);

/** Most tools one call may offer. */
export const SAMPLE_MAX_TOOLS = 16;
/** What a tool's `name` must match. */
export const SAMPLE_TOOL_NAME_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
/** Largest tool `description`, in UTF-8 bytes. */
export const SAMPLE_MAX_TOOL_DESCRIPTION_BYTES = 1024;
/** Largest tool `inputSchema`, in UTF-8 bytes of its JSON. */
export const SAMPLE_MAX_TOOL_SCHEMA_BYTES = 4096;
/** Deepest nesting of a tool `inputSchema` (objects and arrays). */
export const SAMPLE_MAX_TOOL_SCHEMA_DEPTH = 8;
/** Largest total of one call's tool definitions (names, descriptions, schemas), in UTF-8 bytes. */
export const SAMPLE_MAX_TOOL_DEFINITIONS_BYTES = 32_768;
/** Largest tool result handed back to the model, in UTF-8 bytes. */
export const SAMPLE_MAX_TOOL_RESULT_BYTES = 32_768;
/** Most model rounds of one call; the last one may not call tools and must answer. */
export const SAMPLE_MAX_TOOL_ROUNDS = 7;
/** How long one tool's `execute` may run in the page, ms; its `context.signal` aborts then. */
export const SAMPLE_TOOL_EXECUTE_MS = 150_000;
/** How long the gateway waits for the page to hand back one round's tool results, ms. */
export const SAMPLE_TOOL_RESULTS_WAIT_MS = 270_000;

/**
 * How long the page waits for word on a call, ms (`DEFAULT_CAP_BUDGETS.sample.sample`): every message about the call
 * (`__frame_cap_p` progress, the result) arrives within it, and each progress message starts it again. Once acked
 * (`__frame_cap_ack`) the wait is {@link SAMPLE_ACKED_WAIT_MS}.
 */
export const SAMPLE_REPLY_BUDGET_MS = 330_000;
/** How long the page waits on a call the shell acked (a consent dialog is up, or the call waits its turn), ms. */
export const SAMPLE_ACKED_WAIT_MS = 900_000;
/** Longest one model round may take, ms. A round that had written text by then ends `truncated: true`. */
export const SAMPLE_ROUND_TIMEOUT_MS = 295_000;
/** How long a provider's stream may stay silent before the round counts as broken (`upstream_error`), ms. */
export const SAMPLE_STREAM_IDLE_MS = 75_000;

/** Calls of one artifact that run at once; the rest wait their turn. */
export const SAMPLE_MAX_RUNNING = 2;
/** Of the running calls of one artifact, how many may carry images. */
export const SAMPLE_MAX_RUNNING_WITH_IMAGES = 1;
/** Calls of one artifact that may wait their turn: one more rejects `rate_limited`. */
export const SAMPLE_MAX_WAITING = 4;
/**
 * Calls of a page that wait while the page side of `sample` loads: as many as the Shell would hold (running and
 * waiting), so none is accepted early that would be refused later. One more rejects `queue_overflow` at once.
 */
export const SAMPLE_MAX_QUEUED_BEFORE_START = SAMPLE_MAX_RUNNING + SAMPLE_MAX_WAITING;

/** How long an answer is replayed from the cache when no `gcTime` says otherwise, ms (5 minutes). */
export const SAMPLE_CACHE_DEFAULT_MS = 300_000;
/** The longest `gcTime` honoured, ms (24 hours); a larger one counts as this. */
export const SAMPLE_CACHE_MAX_MS = 86_400_000;

/** `models.json`'s `limits.perArtifactPerHour` when it says none: calls that reach a model, per artifact, per hour. */
export const SAMPLE_DEFAULT_PER_ARTIFACT_PER_HOUR = 60;
/** `models.json`'s `limits.maxOutputTokens` when it says none: the output cap of each round. */
export const SAMPLE_DEFAULT_MAX_OUTPUT_TOKENS = 16_000;

/** After the person closes a consent dialog without answering, how long no other one opens, ms. */
export const SAMPLE_CONSENT_COOLDOWN_MS = 30_000;
/** Closed consent dialogs after which a view asks no more (its later calls reject `not_granted`). */
export const SAMPLE_CONSENT_MAX_DISMISSALS = 2;

// ---- page-facing API ----------------------------------------------------------------------------------------------

/** A model family: `default` (balanced), `complex` (most capable, thinks longest), `quick` (fastest). */
export type ModelTier = 'default' | 'complex' | 'quick';
/** Every {@link ModelTier}, cheapest first: the order "counts as the higher tier" uses. */
export const MODEL_TIERS: readonly ModelTier[] = Object.freeze(['quick', 'default', 'complex']);
/** What `options.modelTier` takes: a tier, or `inherit` (the model the host says the person is using). */
export type SampleModelTier = ModelTier | 'inherit';
/** `options.effort`: how much the model thinks before it answers. */
export type SampleEffort = 'low' | 'medium' | 'high';
/** Every {@link SampleEffort}: any other `options.effort` is `invalid_request`. */
export const SAMPLE_EFFORTS: readonly SampleEffort[] = Object.freeze(['low', 'medium', 'high']);
/**
 * How hard a source thinks, as the person sets it per source in Settings → Models (a page's `options.effort` is one of
 * {@link SAMPLE_EFFORTS}). A command line takes the levels its profile lists; a key source takes {@link SAMPLE_EFFORTS}.
 */
export type ModelEffort = SampleEffort | 'xhigh' | 'max';
/** Every {@link ModelEffort}, least first. */
export const MODEL_EFFORTS: readonly ModelEffort[] = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
/** `options.fast`: accepted and without effect here (`null` reads as `auto`). */
export type SampleFast = 'auto' | false;

/** One turn of a conversation the page keeps. */
export interface SampleMessage {
  /** `user` for the page's side, `assistant` for an earlier reply the page shows again as context. */
  role: 'user' | 'assistant';
  /** The turn's text; never empty. */
  content: string;
}

/**
 * What the model reads: a prompt string, or turns that start and end with a `user` turn (consecutive turns of one role
 * are read as one). At most {@link SAMPLE_MAX_PROMPT_BYTES} of text and {@link SAMPLE_MAX_TURNS} turns.
 */
export type SampleInput = string | SampleMessage[];

/** The object form of `options.cache`; `{}` takes the defaults. */
export interface SampleCacheOptions {
  /** How long a stored answer may be replayed, ms: finite and above 0; above {@link SAMPLE_CACHE_MAX_MS} counts as it. */
  gcTime?: number;
  /** Skip the stored answer once: ask now and store the new answer in its place. */
  refresh?: boolean;
}

/** JSON Schema for a tool's one object argument. */
export interface SampleToolInputSchema {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
  [keyword: string]: unknown;
}

/** A page tool as it leaves the page: everything but `execute`, which stays there. */
export interface SampleToolSpec {
  /** Matches {@link SAMPLE_TOOL_NAME_PATTERN}; unique in the list. */
  name: string;
  /** What it does and returns, at most {@link SAMPLE_MAX_TOOL_DESCRIPTION_BYTES}. */
  description: string;
  /** The argument's schema, sent to the model as written; absent for a tool without arguments. */
  inputSchema?: SampleToolInputSchema;
}

/** The second argument of a tool's `execute`. */
export interface SampleToolContext {
  /** Aborts when the call is cancelled, when it ends while the tool runs, or after {@link SAMPLE_TOOL_EXECUTE_MS}. */
  signal: AbortSignal;
}

/** A page tool, as `options.tools` lists it. */
export interface SampleTool extends SampleToolSpec {
  /**
   * Runs in the page with the input the model chose (unchecked). Its return value (a string, or data that is
   * JSON-encoded) goes back to the model, at most {@link SAMPLE_MAX_TOOL_RESULT_BYTES}; a throw goes back as
   * `Error: <message>` and the call carries on. Several calls of one round run at once.
   */
  execute(input: Record<string, unknown>, context: SampleToolContext): unknown;
}

/** What `options.onText` receives. */
export interface SampleTextUpdate {
  /** The whole answer so far: always the previous `text` plus `delta`. */
  text: string;
  /** What was added since the previous call; never empty. */
  delta: string;
}

/** The second argument of `sample()` and `sample.json()`: a plain object, every member optional. */
export interface SampleOptions {
  /**
   * Called as the answer is written. Never synchronously inside `sample()`, never after the promise settles or the
   * signal aborts; the first call already has non-blank text; before a successful resolve it is called at least once,
   * the last time with exactly the result's `text` (a cached answer, or a source that cannot stream, is one call).
   */
  onText?: (update: SampleTextUpdate) => void;
  /** Cancels the call (`cancelled`, with any partial answer on `text`). Must be an `AbortSignal`. */
  signal?: AbortSignal;
  /** Page functions the model may call; never with `cache` other than `false`. */
  tools?: SampleTool[];
  /** Images shown with the final user turn; the declaration must say `capabilities: {sample: {images: true}}`. */
  images?: Blob | Blob[] | ArrayLike<Blob>;
  /** Which model family answers; default `default`. */
  modelTier?: SampleModelTier;
  /** A model by name: it answers only when the person's source allows it, else the tier does, without an error. */
  model?: string;
  effort?: SampleEffort;
  fast?: SampleFast | null;
  /** Answer caching, on by default: `true`, `false`, or {@link SampleCacheOptions}. */
  cache?: boolean | SampleCacheOptions;
}

/** What `sample()` resolves with. */
export interface SampleResult {
  /** The whole answer (never blank); with tools, every round's text with a blank line between rounds. */
  text: string;
  /** The answer hit the output length or the round's time limit and stops mid-thought. */
  truncated: boolean;
  /**
   * The tier that answered: the one asked for, or `default` when the source has no model for it. When a named model
   * answered, the tier the call counted as (that model's, or the one asked for if higher); on `inherit`, `default`.
   */
  modelTierApplied: ModelTier;
  /** The model the page named, exactly as named, when that model answered. */
  modelApplied?: string;
}

/** The image part of {@link SampleLimits}. */
export interface SampleImageLimits {
  /** Most images one call may carry ({@link SAMPLE_MAX_IMAGES}). */
  maxCount: number;
  /** Largest file accepted before downsizing ({@link SAMPLE_MAX_IMAGE_INPUT_BYTES}). */
  maxInputBytes: number;
  /** Accepted types ({@link SAMPLE_IMAGE_MEDIA_TYPES}). */
  mediaTypes: string[];
  /** The longest side an image is downsized to before it leaves the page ({@link SAMPLE_IMAGE_MAX_SIDE}). */
  maxSide?: number;
  /** Most bytes of one image as sent, after downsizing ({@link SAMPLE_IMAGE_MAX_BYTES}). */
  maxBytes?: number;
  /** Most bytes of one call's images together as sent ({@link SAMPLE_IMAGES_MAX_TOTAL_BYTES}). */
  maxTotalBytes?: number;
}

/** The tool part of {@link SampleLimits}. */
export interface SampleToolLimits {
  /** Most tools one call may offer ({@link SAMPLE_MAX_TOOLS}). */
  maxCount: number;
}

/**
 * What `sample.limits()` resolves with: free, local, asks nobody. Before the person chose a source it answers for the
 * one the consent dialog would preselect.
 */
export interface SampleLimits {
  maxPromptBytes: number;
  /** Only when the page declares images and the source takes them. */
  images?: SampleImageLimits;
  /** Only when the source can run page tools. */
  tools?: SampleToolLimits;
  /** The tiers the source has a model for (`default` always), plus `inherit` when the source can name the host's model. */
  modelTiers?: SampleModelTier[];
}

/**
 * Every code a `sample()` call rejects with. A page treats one it does not know as `upstream_error`; only that one is
 * transient, and none is retried from code.
 */
export const SAMPLE_ERROR_CODES = Object.freeze([
  /** The page's signal aborted. */
  'cancelled',
  /** A malformed call: nothing was sent. */
  'invalid_request',
  /** Over {@link SAMPLE_MAX_PROMPT_BYTES}, or the rounds outgrew what the model reads at once. */
  'prompt_too_large',
  /** The arguments could not be prepared (read like `invalid_request`). */
  'transform_error',
  /** Over {@link SAMPLE_MAX_QUEUED_BEFORE_START} calls waiting while the page side of `sample` loads. */
  'queue_overflow',
  /** The person has not allowed this artifact to use a model, or declined. */
  'not_granted',
  /** No model can be used for this person at all. */
  'sampling_disabled',
  /** The artifact no longer declares `sample`. */
  'not_declared',
  /** Granted, but this view cannot use it (a snapshot, a read-only view, no outer Shell on a site). */
  'capability_disabled',
  /** The method is not in the runtime serving this view. */
  'capability_removed',
  /** The view cannot send images, or the page does not declare them. */
  'images_unavailable',
  /** The source cannot run page tools. */
  'tools_unavailable',
  /** Too many calls at once or this hour, or the source's own rate limit. */
  'rate_limited',
  /** The source refused the key: the person must fix it in the model settings. */
  'session_expired',
  /** An image was of the wrong type, undecodable, or too large. */
  'image_rejected',
  /** The model declined; any partial answer is withdrawn (no `text`). */
  'refused',
  /** The model wrote no text. */
  'empty_completion',
  /** `json` only: the reply held no JSON value, or was cut short; `text` is the raw reply. */
  'invalid_json',
  /** Anything else: a service or connection failure, before or during the answer. */
  'upstream_error',
] as const);

/** A code of {@link SAMPLE_ERROR_CODES}. */
export type SampleErrorCode = (typeof SAMPLE_ERROR_CODES)[number];

/**
 * The one shape a call rejects with, a plain object. `text` is what the page may keep on screen: what had streamed
 * before the failure (what `onText` last carried), the whole raw reply on `invalid_json`, absent when nothing had
 * streamed and on `refused`.
 */
export interface SampleError {
  code: SampleErrorCode;
  /** Developer-facing English, not copy for the person. */
  message: string;
  text?: string;
}

/** What `use("sample")` resolves with: a function with `json` and `limits` on it. */
export interface SampleFunction {
  (input: SampleInput, options?: SampleOptions): Promise<SampleResult>;
  /** The same call, resolving with the reply read as one JSON value (see {@link parseSampleJson}). */
  json<T = unknown>(input: SampleInput, options?: SampleOptions): Promise<T>;
  limits(): Promise<SampleLimits>;
}

// ---- page ⇄ inner shell (postMessage) -----------------------------------------------------------------------------

/** The capability name in `__frame_cap.cap`. */
export const SAMPLE_CAP = 'sample';
/** The first letter of a `sample` call's `__frame_cap.id` (the runtime's per-cap id prefix). */
export const SAMPLE_CALL_ID_PREFIX = 'a';

/**
 * `__frame_cap.method` values of the `sample` capability:
 * - `sample`: start a call, args {@link SampleCallArgs}. The shell may first answer `__frame_cap_ack` (a consent dialog
 *   is up, or the call waits its turn), then sends `__frame_cap_p` progress ({@link SampleProgress}), then one
 *   `__frame_cap_r` with {@link SampleCallResult} or a {@link SampleError}.
 * - `toolResults`: hand back one round's tool results, args {@link SampleToolResultsArgs}; answered `null`.
 * - `cancelCall`: stop a call (its signal aborted, or `pagehide`), args {@link SampleCancelArgs}; answered `null`. The
 *   cancelled call itself is answered `cancelled`.
 * - `imagesRefused`: the page refused images while preparing them, args `[count]`; telemetry, a shell may ignore it.
 * - `state`, `request`, `manage`: `permissions.state("sample")`, `permissions.request("sample")` and
 *   `permissions.manage()` of a page that declares `sample`, args `[{}]`. `state` and `request` answer
 *   `'granted' | 'prompt' | 'denied'` (`request` asks the person first, without a model call); `manage` opens the
 *   Shell's AI models panel for the artifact and answers `null`.
 */
export const SAMPLE_METHODS = Object.freeze({
  sample: 'sample',
  toolResults: 'toolResults',
  cancelCall: 'cancelCall',
  imagesRefused: 'imagesRefused',
  state: 'state',
  request: 'request',
  manage: 'manage',
} as const);

/** One image as it travels after the page prepared it: base64 bytes and their type. */
export interface SampleWireImage {
  mediaType: (typeof SAMPLE_IMAGE_MEDIA_TYPES)[number];
  /** The bytes, base64 (no `data:` prefix). */
  data: string;
}

/**
 * `cache` as it travels: `false`, or the window resolved (`true` and `{}` become `{gcTime: SAMPLE_CACHE_DEFAULT_MS}`,
 * a `gcTime` above {@link SAMPLE_CACHE_MAX_MS} becomes it). A call with tools always travels with `false`.
 */
export type SampleWireCache = false | { gcTime: number; refresh?: boolean };

/** The options of a call as they leave the page: checked, normalized, without `onText`, `signal` or `execute`. */
export interface SampleWireOptions {
  images?: SampleWireImage[];
  cache?: SampleWireCache;
  /** `json` for `sample.json()`: the framing says the reply is machine-read, and an unreadable reply is not cached. */
  format?: 'json';
  tools?: SampleToolSpec[];
  model?: string;
  effort?: SampleEffort;
  fast?: SampleFast;
}

/** `args` of the `sample` method: `[input, modelTier, options]`. */
export type SampleCallArgs = [input: SampleInput, modelTier: SampleModelTier, options: SampleWireOptions];

/** One tool call the model made. */
export interface SampleToolCall {
  /** Unique in the call; the result names it. */
  id: string;
  name: string;
  /** What the model sent, unchecked. */
  input: Record<string, unknown>;
}

/** One tool's result, as the page hands it back. */
export interface SampleToolResult {
  /** The {@link SampleToolCall.id} it answers. */
  id: string;
  /** The returned string, or the JSON of returned data, or `Error: <message>`; at most {@link SAMPLE_MAX_TOOL_RESULT_BYTES}. */
  content: string;
  /** `execute` threw (or timed out): `content` is `Error: <message>`. */
  isError?: boolean;
}

/** `args` of the `toolResults` method: the `sample` call's `__frame_cap.id`, and the round's results. */
export type SampleToolResultsArgs = [callId: string, results: SampleToolResult[]];
/** `args` of the `cancelCall` method: the `sample` call's `__frame_cap.id`. */
export type SampleCancelArgs = [callId: string];

/**
 * The `p` of a `__frame_cap_p` progress message about a `sample` call:
 * - `text`: more of the answer; `text` here is the DELTA (the runtime keeps the whole and calls `onText`). Deltas
 *   joined are the result's text exactly, the first one is not blank, and a new round's first delta starts with the
 *   blank line that separates it from the text before.
 * - `tool_use`: the model called page tools; the runtime runs each `execute` (at once) and answers `toolResults`.
 */
export type SampleProgress = { type: 'text'; text: string } | { type: 'tool_use'; calls: SampleToolCall[] };

/** The progress envelope, beside `__frame_cap_ack` and `__frame_cap_r` (server-sdk's `frame/wire.ts`). */
export interface FrameCapProgress<P = SampleProgress> {
  __frame_cap_p: true;
  /** The `__frame_cap.id` of the call. */
  id: string;
  p: P;
}

/** `__frame_cap_r.result` of a `sample` call (for `json` too: the page reads the value from `text`). */
export type SampleCallResult = SampleResult;

// ---- inner shell ⇄ frame-host (HTTP, the inner shell's origin) ----------------------------------------------------

/** The inner shell's routes for `sample`. */
export const FRAME_SAMPLE_ROUTES = Object.freeze({
  /** `POST` {@link FrameSampleRequest}: start a call; the answer is an NDJSON stream of {@link SampleStreamEvent}s. */
  call: '/api/frame/sample',
  /** `POST` {@link FrameSampleToolRequest}: hand back one round's tool results; answers `{ok: true}`. */
  tool: '/api/frame/sample/tool',
  /** `GET`: this view's {@link SampleLimits}. */
  limits: '/api/frame/sample/limits',
  /** `GET ?client=`: {@link FrameSampleState}, whether a call would be asked about; read only, never a dialog. */
  state: '/api/frame/sample/state',
} as const);

/**
 * `GET /api/frame/sample/state`: what `permissions.state("sample")` answers. `granted`: a recorded permission covers
 * the page's calls; `denied`: "Not this page" was recorded; `prompt`: a call would be asked about first. `url`: the
 * Shell page where the person can allow it or change it (for a view no Shell shows).
 */
export interface FrameSampleState {
  state: 'granted' | 'prompt' | 'denied';
  url?: string;
}

/** The content type of every `sample` stream (frame-host's and the Type API's). One JSON object per line. */
export const SAMPLE_STREAM_CONTENT_TYPE = 'application/x-ndjson';

/** `POST /api/frame/sample` body. */
export interface FrameSampleRequest {
  input: SampleInput;
  modelTier: SampleModelTier;
  options: SampleWireOptions;
  /** The inner shell's client id (one per view): a decline holds for the rest of the view. */
  client: string;
  brokerGen?: number;
}

/**
 * One line of a `sample` stream, the same in frame-host's answer and the Type API's. The stream ends after `done` or
 * `error`; a stream that ends without either failed (`upstream_error`). Cancelling is aborting the request.
 * - `start`: first, once: the call's id, which {@link FrameSampleToolRequest.sample} names.
 * - `wait`: the call waits: for the person to answer a consent dialog the Shell shows (`consent`), or its turn
 *   (`turn`). The inner shell answers the page `__frame_cap_ack`.
 * - `ask`: like `wait` for consent, but no Shell shows the artifact: `url` is the Shell page where the person can
 *   allow it (the inner shell shows a link to it). The call keeps waiting.
 * - `delta`: more of the answer (as {@link SampleProgress} `text`).
 * - `tool`: the model called page tools in round `round` (1-based); hand back every result in one tool post.
 * - `done`: the answer.
 * - `error`: the failure; `text` as {@link SampleError.text}.
 */
export type SampleStreamEvent =
  | { t: 'start'; sample: string }
  | { t: 'wait'; for: 'consent' | 'turn' }
  | { t: 'ask'; url: string }
  | { t: 'delta'; text: string }
  | { t: 'tool'; sample: string; round: number; calls: SampleToolCall[] }
  | ({ t: 'done' } & SampleCallResult)
  | ({ t: 'error' } & SampleError);

/** `POST /api/frame/sample/tool` body: one round's results, every call of the round answered. */
export interface FrameSampleToolRequest {
  /** The call's id ({@link SampleStreamEvent} `start`). */
  sample: string;
  /** The round the results answer (its `tool` event's `round`); results for any other round are refused. */
  round: number;
  results: SampleToolResult[];
}

// ---- Type API (frame-host or a type server → daemon) --------------------------------------------------------------

/**
 * `POST /api/open-artifacts.type.sample` ({@link TYPE_API_ROUTES}`.sample`). The one streamed Type API route: once the
 * request is understood the answer is HTTP 200, `Content-Type: application/x-ndjson`, one {@link SampleStreamEvent}
 * per line, kept open until `done` or `error`; a failure is an `error` line, not an HTTP status (only the token check
 * answers 401 as every Type API route does). Aborting the request cancels the call, and the provider's request with it.
 */
export interface TypeApiSampleRequest {
  /** The artifact. */
  id: string;
  /** One id per view (the inner shell's client id, or the editor runtime's), which a decline holds for. */
  view: string;
  /** Which runtime calls: a page (`page` type or a page-kind type) or a built-in editor. */
  runtime: 'page' | 'editor';
  /** The page declares `{sample: {images: true}}` (frame-host checked it): images may be passed. */
  images: boolean;
  input: SampleInput;
  modelTier: SampleModelTier;
  options: SampleWireOptions;
}

/** `POST /api/open-artifacts.type.sample.tool`: as {@link FrameSampleToolRequest}, with the artifact. Answers `{ok: true}`. */
export interface TypeApiSampleToolRequest extends FrameSampleToolRequest {
  id: string;
}

/**
 * `GET /api/open-artifacts.type.sample.limits?id=&view=&images=1`: the view's {@link SampleLimits} (`images=1` when the
 * page declares images).
 */
export interface TypeApiSampleLimitsQuery {
  id: string;
  view: string;
  images?: '1';
}

// ---- normalized turns, and the Harness API's `sample.create` --------------------------------------------------------

/**
 * One turn as a model source reads it, after the gateway normalized the input (consecutive turns of one role joined,
 * the images on the final user turn) and added the tool rounds.
 */
export type SampleTurn =
  | { role: 'user'; content: string; images?: SampleWireImage[] }
  | { role: 'assistant'; content: string; toolCalls?: SampleToolCall[] }
  | { role: 'tool'; results: SampleToolResult[] };

/** How a round ended: an answer (`end`), the output cap (`length`), page tool calls (`tools`), or a refusal. */
export type SampleRoundStop = 'end' | 'length' | 'tools' | 'refusal';

/** Token counts of one round or one call. */
export interface SampleTokenUsage {
  input: number;
  output: number;
}

/** `AdapterCaps.sample`: the adapter answers `sample.create` (one round on the app's own model). */
export interface AdapterSampleCaps {
  /** Tiers it has a model for; default all three. */
  tiers?: ModelTier[];
  images?: boolean;
  /** It takes `tools` and answers `toolCalls`; without it the gateway emulates tools in text. */
  tools?: boolean;
  /** It sends `sample.delta` while it writes. */
  stream?: boolean;
  /** It can answer `tier: 'inherit'` with the model the session uses. */
  inherit?: boolean;
}

/** Harness API `sample.create` (daemon → adapter) params: one round. Answered within {@link SAMPLE_ROUND_TIMEOUT_MS}. */
export interface HarnessSampleCreateParams {
  /** This round's id; `sample.delta` and `sample.cancel` name it. */
  id: string;
  /** The session that owns the artifact, for reference only: the round is not part of its conversation. */
  session?: string;
  workspace?: string;
  artifactId: string;
  /** The artifact's title. */
  artifact: string;
  system: string;
  turns: SampleTurn[];
  tier: SampleModelTier;
  model?: string;
  effort?: SampleEffort;
  maxOutputTokens: number;
  tools?: SampleToolSpec[];
  /** The last round: answer, call no tool. */
  lastRound?: boolean;
}

/**
 * `sample.create`'s answer. An adapter refuses with a JSON-RPC error whose `data.code` is `rate_limited`,
 * `unavailable`, `not_granted`, `session_expired` (the app's own sign-in or key was rejected) or `prompt_too_large`
 * (the round does not fit the model's context). Tool calls in the answer to a `lastRound` are not run: the round is
 * taken as its text and the call ends.
 */
export interface HarnessSampleCreateResult {
  text: string;
  stop: SampleRoundStop;
  toolCalls?: SampleToolCall[];
  /** The app's own name for the model that answered, shown as it is in usage. */
  model?: string;
  usage?: SampleTokenUsage;
}

/** `sample.delta` (adapter → daemon notification): more text of round `id`. */
export interface HarnessSampleDelta {
  id: string;
  text: string;
}

/** `sample.cancel` (daemon → adapter notification): stop round `id`. */
export interface HarnessSampleCancel {
  id: string;
}

// ---- models.json ------------------------------------------------------------------------------------------------

/** The wire protocol of a key source: Chat Completions, the Messages API, or `generateContent`. */
export type ModelProviderKind = 'openai' | 'anthropic' | 'gemini';
/** Every {@link ModelProviderKind}. */
export const MODEL_PROVIDER_KINDS: readonly ModelProviderKind[] = Object.freeze(['openai', 'anthropic', 'gemini']);

/** Each kind's `baseUrl` when a source leaves it out (and what the form prefills). */
export const DEFAULT_MODEL_BASE_URLS: Readonly<Record<ModelProviderKind, string>> = Object.freeze({
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com',
});

/** The tier models an `anthropic` source starts with. Other kinds have none: the form lists the endpoint's models. */
export const DEFAULT_ANTHROPIC_MODELS: Readonly<TierModels> = Object.freeze({ quick: 'claude-haiku-5-5', default: 'claude-sonnet-5-5', complex: 'claude-opus-5-5' });

/** The model of each tier; only `default` is required, a missing tier answers with `default` (and says so). */
export interface TierModels {
  default: string;
  quick?: string;
  complex?: string;
}

/** One key source in `models.json`. */
export interface ModelProviderConfig {
  kind: ModelProviderKind;
  /** Shown in lists; default the kind's name. */
  label?: string;
  /** Default {@link DEFAULT_MODEL_BASE_URLS}. */
  baseUrl?: string;
  /** The key, or `${ENV_VAR}`; absent for a local model that needs none. */
  apiKey?: string;
  models: TierModels;
  /** Models a page may name in `options.model`; empty or absent: none (named models answer with the tier). */
  allowModels?: string[];
  /** How hard it thinks when the page does not say (`options.effort` wins); absent: the endpoint's own default. */
  effort?: SampleEffort;
}

/**
 * The person's choice for an agent app whose command line answers (`models.json`'s `harness`, by harness name): the
 * model of each tier and how hard it thinks, passed to the command line. A tier left out answers with the profile's
 * model for it, else with this `default`, else with the app's own default model. `effort` applies when the page does
 * not say (`options.effort` wins). An app reached through its adapter or an MCP client answers with the model its own
 * session picks: the choice is not sent there.
 */
export interface HarnessModelChoice {
  models?: { default?: string; quick?: string; complex?: string };
  /** One of the levels its profile lists ({@link HarnessGenerate.efforts}). */
  effort?: ModelEffort;
}

/** `models.json`'s `limits`. */
export interface ModelLimitsConfig {
  /** Default {@link SAMPLE_DEFAULT_PER_ARTIFACT_PER_HOUR}. */
  perArtifactPerHour?: number;
  /** Default {@link SAMPLE_DEFAULT_MAX_OUTPUT_TOKENS}. */
  maxOutputTokens?: number;
}

/**
 * `models.json`, beside `settings.json` (`$OPEN_ARTIFACTS_MODELS`, else `$OPEN_ARTIFACTS_HOME/models.json`, else
 * `~/.agents/open-artifacts/models.json`), mode `0600`: it holds keys, so nothing that reads settings reads it, and no
 * route answers a key. On a site the same shape lives in the app origin's `localStorage` (no `${ENV}` form there).
 */
export interface ModelsFile {
  /** The source a new artifact's consent dialog preselects when no Harness can answer. */
  default?: ProviderRef;
  /** Key sources by name (the name is what a {@link ProviderRef} says). */
  providers: Record<string, ModelProviderConfig>;
  limits?: ModelLimitsConfig;
  /** The model and effort chosen for agent apps' command lines, by harness name. */
  harness?: Record<string, HarnessModelChoice>;
  /** The sources of speech, transcripts, pictures, music, sound effects and video ({@link MediaConfig}, media.ts). */
  media?: MediaConfig;
}

/** The prefix of a {@link ProviderRef} naming a Harness. */
export const HARNESS_PROVIDER_PREFIX = 'harness:';

/**
 * Which source answers: a key in {@link ModelsFile.providers}, or `harness:<harness name>` (the way that app is reached
 * is picked at each call, never recorded).
 */
export type ProviderRef = string;

/** A {@link ProviderRef} read: a key source's name, or a Harness's. */
export type ParsedProviderRef = { kind: 'provider'; name: string } | { kind: 'harness'; harness: string };

/** Reads a {@link ProviderRef}; `null` for an empty one. */
export function parseProviderRef(ref: string): ParsedProviderRef | null {
  if (ref.startsWith(HARNESS_PROVIDER_PREFIX)) {
    const harness = ref.slice(HARNESS_PROVIDER_PREFIX.length);
    return harness ? { kind: 'harness', harness } : null;
  }
  return ref ? { kind: 'provider', name: ref } : null;
}

/** The {@link ProviderRef} of a Harness. */
export function harnessProviderRef(harness: string): ProviderRef {
  return `${HARNESS_PROVIDER_PREFIX}${harness}`;
}

// ---- grants.json ------------------------------------------------------------------------------------------------

/** A recorded permission to use a model: allowed, with this source. */
export interface SampleGrant {
  provider: ProviderRef;
  /**
   * For an agent app reached by MCP sampling: the app as it said who it is when the person allowed it
   * (`<profile>|<clientInfo.name>`). A client that says otherwise later is asked about again. Absent for other sources.
   */
  identity?: string;
  /** The source's name as the dialog showed it then. */
  title?: string;
  /**
   * The artifact tier only: whether it was allowed with images (the page declared them then). A page that declares
   * images later is asked again. The `types` and `all` tiers cover text and images alike and leave it out.
   */
  images?: boolean;
  /** ISO time. */
  at: string;
}

/** A per-artifact refusal ("not this page"): it holds over the `types` and `all` tiers. */
export interface SampleDenial {
  denied: true;
  at: string;
}

/** How the person allowed one of a page's connector tools. */
export type McpToolGrant = 'always' | 'ask';

/** A page's permissions for one connector. */
export interface McpServerGrant {
  tools: Record<string, McpToolGrant>;
  at: string;
  /**
   * For a lent connector (`host:<name>`): the agent app that lent it when the person allowed it (its harness name),
   * and its name as the question showed it. Lent by another app later, the page is asked again.
   */
  lender?: string;
  lenderTitle?: string;
}

/** One artifact's entry in `grants.json`. */
export interface ArtifactGrants {
  sample?: SampleGrant | SampleDenial;
  /** Per connector; connectors are never granted by the `types` or `all` tiers. */
  mcp?: Record<string, McpServerGrant>;
  /** Media (media.ts): what the page may make, and the sources the person chose for this artifact. Artifact tier only. */
  media?: MediaArtifactGrants;
}

/**
 * `<home>/grants.json`: what the person allowed, in three tiers, looked up artifact → type → all
 * ({@link lookupSampleGrant}). Never in the artifact's folder, so an export or a copy does not carry it; a deleted
 * artifact's entry is removed. On a site the same shape lives in the app origin's `localStorage`.
 */
export interface GrantsFile {
  /** Every artifact on this computer, those made later included. */
  all?: { sample?: SampleGrant };
  /** By type id: every artifact of the type. */
  types?: Record<string, { sample?: SampleGrant }>;
  /** By artifact id. */
  artifacts?: Record<string, ArtifactGrants>;
}

/** The tier of {@link GrantsFile} a permission is recorded in, as the consent dialog offers them. */
export type GrantScope = 'artifact' | 'type' | 'all';

/** What {@link lookupSampleGrant} finds. */
export type SampleGrantLookup =
  | { state: 'granted'; scope: GrantScope; grant: SampleGrant }
  | { state: 'denied'; at: string }
  /** Nothing recorded, or only an artifact grant without images while the page now declares them. */
  | { state: 'none'; reask?: 'images' };

/**
 * The permission that governs an artifact's `sample` calls: its own entry first (a denial wins over everything), then
 * its type's, then `all`. An artifact grant recorded without images does not cover a page that declares them now.
 */
export function lookupSampleGrant(file: GrantsFile | null | undefined, artifactId: string, typeId: string, imagesDeclared = false): SampleGrantLookup {
  const own = file?.artifacts?.[artifactId]?.sample;
  let reask: 'images' | undefined;
  if (own && 'denied' in own && own.denied === true) return { state: 'denied', at: own.at };
  if (own && 'provider' in own && typeof own.provider === 'string') {
    if (!imagesDeclared || own.images === true) return { state: 'granted', scope: 'artifact', grant: own };
    reask = 'images';
  }
  const type = file?.types?.[typeId]?.sample;
  if (type && typeof type.provider === 'string') return { state: 'granted', scope: 'type', grant: type };
  const all = file?.all?.sample;
  if (all && typeof all.provider === 'string') return { state: 'granted', scope: 'all', grant: all };
  return reask ? { state: 'none', reask } : { state: 'none' };
}

// ---- Library routes (the person's), their bodies, and events --------------------------------------------------------

/** A key source as `models.list` shows it: never the key. */
export interface ModelProviderView {
  /** Its name in `models.json` (its {@link ProviderRef}). */
  name: string;
  kind: ModelProviderKind;
  label: string;
  baseUrl: string;
  /** `baseUrl`'s host name, as the consent dialog shows it. */
  host: string;
  /** A key is set (literally or as `${ENV}`). */
  hasKey: boolean;
  /** A literal key's last four characters. */
  keyHint?: string;
  /** The variable a `${ENV}` key names, and whether it is set now. */
  keyEnv?: { name: string; set: boolean };
  models: TierModels;
  allowModels: string[];
  effort?: SampleEffort;
}

/** A Harness as a model source: an agent app that can answer on the page's behalf. */
export interface HarnessSourceView {
  /** `harness:<name>`. */
  provider: ProviderRef;
  /** The app's name (its profile's title, or its adapter's `agentName`). */
  title: string;
  available: boolean;
  /** Why it is not available, in plain words (`<app> is not connected`). */
  reason?: string;
  /** A line the dialog adds about it (whose quota pays; a source that can only be kept read-only), in English. */
  note?: string;
  /** What {@link note} says, for a Shell to word in its own language ({@link HarnessNoteCode}). */
  noteCode?: HarnessNoteCode;
  /** It may be allowed for one artifact only ({@link GrantChoice.artifactOnly}). */
  artifactOnly?: boolean;
  /** How the daemon reaches it now ({@link HarnessWay}). */
  way?: HarnessWay;
  /** What it can do: it streams, takes native tools (else they are emulated in text), takes images; its tiers. */
  stream?: boolean;
  tools?: boolean;
  images?: boolean;
  tiers?: ModelTier[];
  /**
   * Its command line can be given a model and effort (Settings → Models): absent for an app without one. Present even
   * while another way answers (then {@link HarnessCliChoiceView.applies} is false).
   */
  cli?: HarnessCliChoiceView;
}

/** What Settings → Models shows and lets the person change of an agent app's command line. */
export interface HarnessCliChoiceView {
  /** It takes a model (`${model}`). */
  model: boolean;
  /** The levels it takes (`${effort}`); empty: none. */
  efforts: ModelEffort[];
  /** It can list its models (`models.catalog`). */
  lists: boolean;
  /** Names it suggests when there is no list. */
  known: string[];
  /** The profile's own model of each tier (what answers when the person chose none). */
  defaults: { default?: string; quick?: string; complex?: string };
  /** What the person chose. */
  choice: HarnessModelChoice;
  /** Its command line is how the app answers now, so the choice applies; false while its adapter or MCP client answers. */
  applies: boolean;
}

/** One model a list offers: its id (what is passed), and the app's own name for it. */
export interface ModelCatalogEntry {
  id: string;
  label?: string;
}

/** `GET /api/open-artifacts.models.catalog?provider=harness:<name>[&refresh=1]`: the models an app's command line takes. */
export interface ModelsCatalogResponse {
  provider: ProviderRef;
  models: ModelCatalogEntry[];
  /** When the list was read (ISO); it is kept a day unless `refresh`. */
  at?: string;
  /** Why there is no list (the person types a name instead). */
  error?: string;
}

/**
 * How the daemon asks an agent app to write for a page: its adapter answers `sample.create` (`adapter`), its MCP client
 * answers `sampling/createMessage` (`mcp`), or the app's own command line runs (`cli`, a profile's `generate`). An app
 * that has several is asked the first way of these three it has.
 */
export type HarnessWay = 'adapter' | 'mcp' | 'cli';

/**
 * What a Harness source's note says: `plan`, the app's own plan pays; `cli-read-only`, the app's command line answers
 * and, while it writes, can read files on this computer, text in the page can steer it, and what it reads can come
 * back to the page (a warning).
 */
export type HarnessNoteCode = 'plan' | 'cli-read-only';

/** `GET /api/open-artifacts.models.list`. */
export interface ModelsListResponse {
  default: ProviderRef | null;
  providers: ModelProviderView[];
  harnesses: HarnessSourceView[];
  /** `limits` with the defaults filled in. */
  limits: Required<ModelLimitsConfig>;
}

/**
 * `POST /api/open-artifacts.models.set`: add or change a key source (and optionally make it the default), or change
 * `limits`. A `provider` whose `apiKey` is absent keeps the key it had.
 */
export interface ModelsSetRequest {
  name?: string;
  provider?: ModelProviderConfig;
  makeDefault?: boolean;
  limits?: ModelLimitsConfig;
  /** An agent app's command-line choice, replacing what it had (`choice: {}` forgets it); `name` is the harness. */
  harness?: { name: string; choice: HarnessModelChoice };
}

/** `POST /api/open-artifacts.models.remove`: forget a key source. */
export interface ModelsRemoveRequest {
  name: string;
}

/** `POST /api/open-artifacts.models.test`: send the shortest request to a saved source (`name`) or an unsaved one (`provider`). */
export type ModelsTestRequest = { name: string; provider?: undefined } | { provider: ModelProviderConfig; name?: string };

/** {@link ModelsTestRequest}'s answer. */
export interface ModelsTestResult {
  ok: boolean;
  /** Success, or the provider's own words (from a browser, a refused CORS check and an unreachable host look alike: both are said). */
  message: string;
  /** The HTTP status, when one came back. */
  status?: number;
  /** The model that answered. */
  model?: string;
  /** The endpoint's model list, when it has one: what the form offers for each tier. */
  models?: string[];
}

/** `GET /api/open-artifacts.grants.list[?id=]`: the recorded permissions, and with `id`, the one that governs it. */
export interface GrantsListResponse {
  grants: GrantsFile;
  effective?: { artifactId: string } & SampleGrantLookup;
  /**
   * With `id`: the page declares `sample: {images: true}`, as its record says (what a consent dialog the Shell opens
   * itself, for `permissions.request("sample")`, tells the person, as a call's {@link GrantAskEvent.images} does).
   */
  imagesDeclared?: boolean;
  /** The questions open now (with `id`, that artifact's): a Shell that loaded after one went out opens its dialog. */
  pending?: GrantAskEvent[];
  /** The connector questions open now (page-mcp.ts), as {@link pending} lists the model ones. */
  mcpPending?: McpAskEvent[];
}

/** `POST /api/open-artifacts.grants.answer`: the person answered a {@link GrantAskEvent}. */
export interface GrantsAnswerRequest {
  /** The ask's id. */
  ask: string;
  allow: boolean;
  /** With `allow`: the source chosen. */
  provider?: ProviderRef;
  /** With `allow`: which tier to record it in; default `artifact`. */
  scope?: GrantScope;
  /**
   * Without `allow`: the person closed the dialog without answering (rather than choosing "Don't allow"). The call
   * fails `not_granted` as on a decline, but the view may be asked again after {@link SAMPLE_CONSENT_COOLDOWN_MS}, until
   * it was closed {@link SAMPLE_CONSENT_MAX_DISMISSALS} times.
   */
  dismissed?: boolean;
  /** With `allow`, for a connector call's confirmation (`McpAskEvent.confirm`): what to remember. Default `once`. */
  remember?: McpRemember;
}

/**
 * `POST /api/open-artifacts.grants.revoke`: take a permission back. `scope: 'artifact'` needs `artifactId`, `type` needs
 * `typeId`. `deny: true` (artifact only) records "not this page" instead of removing the entry. `provider` (never with
 * `deny`) changes the source instead: the tier's permission is recorded again with that source, replacing what it had
 * (an artifact's own permission keeps its `images`, or gets them with `images: true`; one that had none, or a denial,
 * becomes one without images). With `provider`, an `artifactId` at the `type` or `all` tier names the page whose
 * `permissions.request("sample")` the person answered: being an explicit answer, it never brings the notice that the
 * page started using a model without asking.
 */
export interface GrantsRevokeRequest {
  scope: GrantScope;
  artifactId?: string;
  typeId?: string;
  deny?: boolean;
  /** Record the tier with this source instead of taking it back (a configured key source, or a Harness's ref). */
  provider?: ProviderRef;
  /**
   * With `provider` and `scope: 'artifact'`: the person was told the page can send images (the dialog of a page's
   * `permissions.request("sample")` that declares them), so the permission is recorded with `images`.
   */
  images?: boolean;
  /**
   * With `scope: 'artifact'`: take back the artifact's permission for this connector (page-mcp.ts) instead of its model
   * permission; with `tool`, only that tool's remembered confirmation.
   */
  server?: string;
  tool?: string;
}

/** Call counts and token totals over a period. */
export interface SampleUsageTotals {
  calls: number;
  input: number;
  output: number;
  /** Calls whose numbers were estimated. */
  estimated: number;
  /** Calls whose source reported no numbers. */
  unreported: number;
  /**
   * The sources of the calls counted in {@link unreported}, each once: a note names the source only when there is one
   * (an artifact may have changed sources within the period).
   */
  unreportedBy?: ProviderRef[];
}

/** One artifact's usage, as the "AI models" panel shows it. */
export interface ArtifactUsageSummary {
  artifactId: string;
  today: SampleUsageTotals;
  month: SampleUsageTotals;
  total: SampleUsageTotals;
  /** Calls that reached a model in the last hour, and `limits.perArtifactPerHour`. */
  hour: { calls: number; limit: number };
  /** The newest calls first, at most 20 (`sample` calls only: media calls are in {@link media}). */
  recent: SampleUsageRecord[];
  /** Media calls by kind, today, this month and in all (absent when the artifact made none). */
  media?: { today: Partial<Record<MediaKind, MediaUsageTotals>>; month: Partial<Record<MediaKind, MediaUsageTotals>>; total: Partial<Record<MediaKind, MediaUsageTotals>> };
}

/** `GET /api/open-artifacts.usage.summary[?id=]`: every artifact that used a model, or that one. */
export interface UsageSummaryResponse {
  artifacts: ArtifactUsageSummary[];
  /** Connector calls of the same artifacts (with `id`, that one's), per connector and tool (page-mcp.ts). */
  connectors?: McpUsageCount[];
}

/**
 * The person's routes for models, permissions and usage (after `/api/open-artifacts.`), also listed in
 * `LIBRARY_ROUTES`. Each write is refused from another origin and from inside an agent's session (a request with
 * `X-Open-Artifacts-Agent`), and writes an `audit:` line; no read answers a key.
 */
export const SAMPLE_LIBRARY_ROUTES = Object.freeze({
  /** `GET` → {@link ModelsListResponse}. */
  modelsList: 'models.list',
  /** `POST` {@link ModelsSetRequest}. */
  modelsSet: 'models.set',
  /** `GET` → {@link ModelsCatalogResponse}. */
  modelsCatalog: 'models.catalog',
  /** `POST` {@link ModelsRemoveRequest}. */
  modelsRemove: 'models.remove',
  /** `POST` {@link ModelsTestRequest} → {@link ModelsTestResult}. */
  modelsTest: 'models.test',
  /** `GET` → {@link GrantsListResponse}. */
  grantsList: 'grants.list',
  /** `POST` {@link GrantsAnswerRequest}. */
  grantsAnswer: 'grants.answer',
  /** `POST` {@link GrantsRevokeRequest}. */
  grantsRevoke: 'grants.revoke',
  /** `GET` → {@link UsageSummaryResponse}. */
  usageSummary: 'usage.summary',
} as const);

/** One source the consent dialog offers: names and hosts only, never a key. */
export interface GrantChoice {
  provider: ProviderRef;
  /** `harness`, or the key source's kind. */
  kind: 'harness' | ModelProviderKind;
  label: string;
  /** A key source's host name. */
  host?: string;
  available: boolean;
  reason?: string;
  note?: string;
  /** What `note` says, for the Shell to word ({@link HarnessNoteCode}); `note` stays for older Shells. */
  noteCode?: HarnessNoteCode;
  /**
   * This source may be allowed for this artifact only: the dialog offers no wider tier for it, an answer at one is
   * refused, and a wider tier recorded with it does not let a call through (the page is asked). An app's command line
   * that can read files (`isolation: 'read-only'`) is one. It is never preselected while another source can answer.
   */
  artifactOnly?: boolean;
  /** A Harness's way ({@link HarnessWay}). */
  way?: HarnessWay;
}

/**
 * `grant/ask`: a call waits for the person's permission. Every Shell showing the artifact opens the dialog; the first
 * answer counts ({@link GrantsAnswerRequest}) and `grant/answered` closes the others.
 */
export interface GrantAskEvent {
  type: 'grant/ask';
  ask: string;
  artifactId: string;
  /**
   * What the page asks to use: a model (`sample`), or a media source (`media`, with {@link media}; its `choices` are
   * empty: the source is the one the person set up, and the dialog only allows or refuses it). A Shell that knows only
   * `sample` leaves every other ask alone (a page's media call then waits until it is answered elsewhere).
   */
  cap: 'sample' | 'media';
  /** With `cap: 'media'`: the kind, and the source that would answer. */
  media?: MediaGrantAsk;
  /** The page declares images: the dialog says the page can send them. */
  images: boolean;
  /** The artifact's title. */
  title: string;
  /** For a page of a third-party type: the line saying it is not one of Open Artifacts' own. */
  typeNotice?: string;
  choices: GrantChoice[];
  /** The choice to preselect. */
  preselect?: ProviderRef;
  /**
   * The tiers the dialog may offer for this artifact (absent: all three). On a site, an artifact the signed-in viewer
   * does not own is `['artifact']`: a wider tier is neither offered nor honoured for it.
   */
  scopes?: GrantScope[];
}

/** `grant/answered`: an ask was answered (or dropped): Shells close its dialog. */
export interface GrantAnsweredEvent {
  type: 'grant/answered';
  ask: string;
  artifactId: string;
  allowed: boolean;
}

/**
 * `sample/used`: what keeps the Shell's usage mark current; never a prompt or an answer. Sent when a call starts
 * (`phase: 'start'`) and when it ends (`'end'`, with the totals counting it).
 */
export interface SampleUsedEvent {
  type: 'sample/used';
  artifactId: string;
  phase: 'start' | 'end';
  provider: ProviderRef;
  /** The source's label, as the mark shows it (`Claude Code`, `OpenAI`). */
  source: string;
  /** Calls of this artifact running now. */
  running: number;
  /** Today's calls and tokens of this artifact. */
  today: SampleUsageTotals;
  /**
   * The artifact's first call, allowed by the `type` or `all` tier without a dialog: the Shell says, without blocking,
   * that the page started using a model (with "Manage" and "Not this page").
   */
  firstUnasked?: Exclude<GrantScope, 'artifact'>;
}

/** The Library events of `sample` ({@link LibraryEvent} includes them). */
export type SampleLibraryEvent = GrantAskEvent | GrantAnsweredEvent | SampleUsedEvent;

// ---- usage records ----------------------------------------------------------------------------------------------

/** How a usage record's token numbers were obtained. */
export type SampleTokenAccuracy = 'exact' | 'estimated' | 'unreported';

/**
 * One call, as `<home>/usage/models.jsonl` keeps it (one per line; on a site, hourly counts in `localStorage`).
 * Never the prompt, the answer, or a tool's input or result. A call the person's answer refused (`code:
 * 'not_granted'`) is kept too, so the AI models panel shows that a page kept trying: it reached no source
 * (`provider` is empty), spent nothing (`input` and `output` 0), and counts toward no total or hourly limit.
 */
export interface SampleUsageRecord {
  /** ISO time the call started. */
  at: string;
  artifactId: string;
  provider: ProviderRef;
  /** The model that answered; absent when the call failed before one did. */
  model?: string;
  /** Totals of every round. Absent with `tokens: 'unreported'`. */
  input?: number;
  output?: number;
  tokens: SampleTokenAccuracy;
  /** Duration, ms. */
  ms: number;
  /** `ok`, or the error code (a media call's may be one of its own, media.ts). */
  code: 'ok' | SampleErrorCode | MediaErrorCode;
  rounds: number;
  /** Replayed from the cache or shared with an identical running call (no tokens spent). */
  cached?: boolean;
  /** The source has no native tools: they were emulated in text. */
  emulatedTools?: boolean;
  /** A Harness source: how the app was reached for this call ({@link HarnessWay}). */
  way?: HarnessWay;
  /** The source's name as the person knows it (`Claude Code`), when the record was made. */
  source?: string;
  /**
   * A refusal (`not_granted`, `rate_limited` before a source ran) stands for this many calls: refusals are kept as at
   * most one record per artifact, code and minute. Absent: 1.
   */
  count?: number;
  /** What the source said when it failed (a command line's standard error), for the AI models panel only: never sent to the page. */
  detail?: string;
  /** A media call's kind (media.ts); absent: a page's `sample` call (text). */
  kind?: MediaKind;
  /** A media call's measure: characters said, seconds of audio or video, pictures made, a video's pixels. */
  units?: MediaUnits;
  /**
   * The sum of older calls the usage log folded into one record when it was trimmed (older than
   * {@link SAMPLE_USAGE_KEPT_DAYS} days, or past its size): `count` calls of one artifact (and one day, past the size)
   * with their tokens summed. It counts in the totals as those calls did, and is listed among no recent calls.
   */
  aggregate?: boolean;
}

/** How many days of usage records the log keeps one by one; older ones are folded into {@link SampleUsageRecord.aggregate} sums. */
export const SAMPLE_USAGE_KEPT_DAYS = 400;
/** The most usage records the log keeps one by one; past it the oldest are folded into daily sums. */
export const SAMPLE_USAGE_MAX_RECORDS = 50_000;

// ---- pure helpers -----------------------------------------------------------------------------------------------

const utf8 = new TextEncoder();
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The UTF-8 bytes of an input's text, as {@link SAMPLE_MAX_PROMPT_BYTES} counts them (a malformed input counts 0). */
export function sampleInputBytes(input: unknown): number {
  if (typeof input === 'string') return utf8.encode(input).length;
  if (!Array.isArray(input)) return 0;
  let n = 0;
  for (const turn of input) if (isRecord(turn) && typeof turn.content === 'string') n += utf8.encode(turn.content).length;
  return n;
}

/**
 * What is wrong with an `input` (the `invalid_request` message), or null. Size is not checked here: over
 * {@link SAMPLE_MAX_PROMPT_BYTES} is `prompt_too_large` ({@link sampleInputBytes}).
 */
export function sampleInputProblem(input: unknown): string | null {
  if (typeof input === 'string') return input.trim() ? null : 'input is empty: pass the prompt as the first argument.';
  if (!Array.isArray(input)) {
    if (isRecord(input) && 'prompt' in input) return 'input: pass the prompt string itself as the first argument, not {prompt}.';
    return 'input: a prompt string, or an array of {role, content} turns.';
  }
  if (!input.length) return 'input: the turn list is empty.';
  if (input.length > SAMPLE_MAX_TURNS) return `input: at most ${SAMPLE_MAX_TURNS} turns.`;
  for (let i = 0; i < input.length; i++) {
    const turn: unknown = input[i];
    if (!isRecord(turn)) return `input[${i}]: a {role, content} object.`;
    if (turn.role !== 'user' && turn.role !== 'assistant') return `input[${i}].role: "user" or "assistant".`;
    if (typeof turn.content !== 'string' || !turn.content.trim()) return `input[${i}].content: a non-empty string.`;
  }
  if ((input[0] as SampleMessage).role !== 'user') return 'input: the first turn must be a user turn (standing instructions go in a leading user turn).';
  if ((input[input.length - 1] as SampleMessage).role !== 'user') return 'input: the last turn must be a user turn.';
  return null;
}

function depthOf(value: unknown, depth = 0): number {
  if (typeof value !== 'object' || value === null) return depth;
  let max = depth + 1;
  for (const v of Object.values(value)) max = Math.max(max, depthOf(v, depth + 1));
  return max;
}

/** What is wrong with a call's tool list (the `invalid_request` message), or null. `execute` is not looked at. */
export function sampleToolsProblem(tools: unknown): string | null {
  if (!Array.isArray(tools)) return 'tools: an array of {name, description, inputSchema?, execute} objects.';
  if (tools.length > SAMPLE_MAX_TOOLS) return `tools: at most ${SAMPLE_MAX_TOOLS}.`;
  const names = new Set<string>();
  let total = 0;
  for (let i = 0; i < tools.length; i++) {
    const tool: unknown = tools[i];
    if (!isRecord(tool)) return `tools[${i}]: a plain object.`;
    if (typeof tool.name !== 'string' || !SAMPLE_TOOL_NAME_PATTERN.test(tool.name)) return `tools[${i}].name: 1-128 of A-Z a-z 0-9 _ -.`;
    if (names.has(tool.name)) return `tools[${i}].name: "${tool.name}" is already in the list.`;
    names.add(tool.name);
    if (typeof tool.description !== 'string' || !tool.description.trim()) return `tools[${i}].description: required, what the tool does and returns.`;
    const descriptionBytes = utf8.encode(tool.description).length;
    if (descriptionBytes > SAMPLE_MAX_TOOL_DESCRIPTION_BYTES) return `tools[${i}].description: at most ${SAMPLE_MAX_TOOL_DESCRIPTION_BYTES} bytes.`;
    let schemaBytes = 0;
    if (tool.inputSchema !== undefined) {
      if (!isRecord(tool.inputSchema) || tool.inputSchema.type !== 'object') return `tools[${i}].inputSchema: a JSON Schema {type: "object", ...}.`;
      let json: string;
      try {
        json = JSON.stringify(tool.inputSchema);
      } catch {
        return `tools[${i}].inputSchema: must be plain JSON.`;
      }
      schemaBytes = utf8.encode(json).length;
      if (schemaBytes > SAMPLE_MAX_TOOL_SCHEMA_BYTES) return `tools[${i}].inputSchema: at most ${SAMPLE_MAX_TOOL_SCHEMA_BYTES} bytes.`;
      if (depthOf(tool.inputSchema) > SAMPLE_MAX_TOOL_SCHEMA_DEPTH) return `tools[${i}].inputSchema: nested at most ${SAMPLE_MAX_TOOL_SCHEMA_DEPTH} deep.`;
    }
    total += utf8.encode(tool.name).length + descriptionBytes + schemaBytes;
  }
  if (total > SAMPLE_MAX_TOOL_DEFINITIONS_BYTES) return `tools: at most ${SAMPLE_MAX_TOOL_DEFINITIONS_BYTES} bytes of definitions together.`;
  return null;
}

/**
 * `options.cache` normalized to its {@link SampleWireCache} form, or a problem (the `invalid_request` message). With
 * tools, anything but `false` or absent is a problem, and the result is `false`.
 */
export function normalizeSampleCache(cache: unknown, hasTools: boolean): { cache: SampleWireCache } | { problem: string } {
  if (hasTools) return cache === undefined || cache === false ? { cache: false } : { problem: 'cache: a call with tools is never cached; leave cache out.' };
  if (cache === undefined || cache === true) return { cache: { gcTime: SAMPLE_CACHE_DEFAULT_MS } };
  if (cache === false) return { cache: false };
  if (!isRecord(cache)) return { problem: 'cache: true, false, or {gcTime?, refresh?}.' };
  for (const key of Object.keys(cache)) if (key !== 'gcTime' && key !== 'refresh') return { problem: `cache.${key}: not an option (gcTime, refresh).` };
  let gcTime = SAMPLE_CACHE_DEFAULT_MS;
  if (cache.gcTime !== undefined) {
    if (typeof cache.gcTime !== 'number' || !Number.isFinite(cache.gcTime) || cache.gcTime <= 0) return { problem: 'cache.gcTime: a finite number of ms above 0 (cache: false turns caching off).' };
    gcTime = Math.min(cache.gcTime, SAMPLE_CACHE_MAX_MS);
  }
  if (cache.refresh !== undefined && typeof cache.refresh !== 'boolean') return { problem: 'cache.refresh: true or false.' };
  return { cache: cache.refresh ? { gcTime, refresh: true } : { gcTime } };
}

/**
 * Reads a `json` reply tolerantly: the whole reply as JSON; else the body of its one Markdown code fence; else the text
 * from the first `{` or `[` to the last `}` or `]` (a sentence before or after is ignored). Two fences, or two values,
 * do not read.
 */
export function parseSampleJson(text: string): { ok: true; value: unknown } | { ok: false } {
  const attempt = (s: string): { ok: true; value: unknown } | null => {
    try {
      return { ok: true, value: JSON.parse(s) as unknown };
    } catch {
      return null;
    }
  };
  const whole = text.trim();
  if (!whole) return { ok: false };
  const direct = attempt(whole);
  if (direct) return direct;
  const fences = [...whole.matchAll(/```[^\n`]*\n([\s\S]*?)```/g)];
  if (fences.length === 1) {
    const fenced = attempt(fences[0]![1]!.trim());
    if (fenced) return fenced;
  }
  if (fences.length > 1) return { ok: false };
  const starts = [whole.indexOf('{'), whole.indexOf('[')].filter((i) => i >= 0);
  const end = Math.max(whole.lastIndexOf('}'), whole.lastIndexOf(']'));
  if (!starts.length || end < 0) return { ok: false };
  const start = Math.min(...starts);
  if (end <= start) return { ok: false };
  return attempt(whole.slice(start, end + 1)) ?? { ok: false };
}
