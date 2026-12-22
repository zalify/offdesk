/**
 * Media an artifact needs and Open Artifacts does not make itself: speech from text (`speech`), text from a recording
 * (`transcript`) and pictures from a prompt (`image`). A type asks for one in these vendor-neutral terms; the person
 * chooses who answers (a *source*); the daemon's media gateway picks the source, keeps the limits, stores what comes
 * back as uploads of the artifact (`/_blob/<id>`) and records the use.
 *
 * Two ways reach the same end, an upload and a little metadata:
 *
 * - the agent makes the file with a tool of its own and stores it with the `upload` action (which says an audio file's
 *   `dur` and a picture's `w` and `h`). A tool its app has built in (the app's profile says which kinds, `agentMedia`)
 *   comes first: it is included in the app, so the person pays nothing more ({@link MediaPrefer});
 * - the agent calls the `media` action ({@link MEDIA_ACTION}), and the gateway hands the request to the source the
 *   person set up for that kind ({@link MediaConfig}, `models.json`'s `media`).
 *
 * A source is a *command* ({@link MEDIA_COMMAND}): a program the daemon starts, one request at a time, given the
 * request on standard input and answering lines of JSON on standard output. The provider package
 * (`@openartifactsai/media-providers`) is one, for the vendors it knows (a source with `provider`); a person's own
 * program, a local model's wrapper or a company's service is another (a source with `command`).
 *
 * Adding a kind adds a request and a result here; the rest is shared. Music, sound effects and video clips were added
 * that way, their own parts in `media-kinds.ts`.
 *
 * Everything here is platform neutral: no Node or DOM APIs.
 */

import { HARNESS_PROVIDER_PREFIX, SAMPLE_ERROR_CODES, type SampleErrorCode, type SampleUsageRecord } from './sample.ts';
import { cleanMediaToolEntry, mediaToolEntryProblem, type MediaToolBinding, type MediaToolMap } from './media-tools.ts';
import {
  clipProvenanceRequest,
  MEDIA_KIND_DEFAULT_LIMITS,
  MEDIA_VIDEO_RUN_TIMEOUT_MS,
  mediaClipRequestProblem,
  mediaClipUnsupported,
  pageClipRequestProblem,
  type MediaMusicCaps,
  type MediaSfxCaps,
  type MediaVideoCaps,
  type MusicRequest,
  type MusicResult,
  type SfxRequest,
  type SfxResult,
  type VideoRequest,
  type VideoResult,
} from './media-kinds.ts';

// ---- kinds and limits -----------------------------------------------------------------------------------------------

/**
 * What a source makes: speech from text, a transcript of a recording, pictures from a prompt, music, a sound effect, a
 * video clip.
 */
export type MediaKind = 'speech' | 'transcript' | 'image' | 'music' | 'sfx' | 'video';
/** Every {@link MediaKind}, in the order lists show them. */
export const MEDIA_KINDS: readonly MediaKind[] = Object.freeze(['speech', 'transcript', 'image', 'music', 'sfx', 'video']);
/** Whether a value names a {@link MediaKind}. */
export const isMediaKind = (value: unknown): value is MediaKind => typeof value === 'string' && (MEDIA_KINDS as readonly string[]).includes(value);

/** The action every type has (`Artifact {action: "call", url, name: "media"}`), answered by the daemon. */
export const MEDIA_ACTION = 'media';

/**
 * Who makes a kind first, as the person set it (`models.json`'s `media.prefer`, by kind): `app` (the default), the
 * agent app's own (a tool its agent has in the session, which the app includes, or the adapter of the app whose
 * session owns the artifact) before the person's source; `source`, the person's source always (the agent is told not
 * to use its own tool, and the owning app's adapter comes after the default).
 */
export type MediaPrefer = 'app' | 'source';
/** Every {@link MediaPrefer}. */
export const MEDIA_PREFERS: readonly MediaPrefer[] = Object.freeze(['app', 'source']);
/** What a kind with no preference set has. */
export const MEDIA_DEFAULT_PREFER: MediaPrefer = 'app';
/** Whether a value is a {@link MediaPrefer}. */
export const isMediaPrefer = (value: unknown): value is MediaPrefer => value === 'app' || value === 'source';

/**
 * What an agent makes a kind with first, as its status section says: `app`, its own tool (its app's profile says it
 * has one, `agentMedia`, and the person did not pin their source; `media` is for what that tool cannot do, a failure
 * or a spent quota); `source`, the `media` action (the person wants their source for this kind always); `either`, a
 * tool of its own if its app has one built in (not an API billed per call), else `media`.
 */
export type MediaFirst = 'app' | 'source' | 'either';

/** Lines one speech call records at most. */
export const MEDIA_MAX_LINES = 100;
/** Characters one line holds at most. */
export const MEDIA_MAX_LINE_CHARS = 3000;
/** Characters of all the lines of one speech call at most. */
export const MEDIA_MAX_SPEECH_CHARS = 12_000;
/** Pictures one image call makes at most. */
export const MEDIA_MAX_IMAGES = 4;
/** Reference pictures one image call takes at most. */
export const MEDIA_MAX_REFERENCES = 4;
/** A reference picture's size at most, bytes. */
export const MEDIA_MAX_REFERENCE_BYTES = 20 * 1024 * 1024;
/** Characters of an image prompt at most. */
export const MEDIA_MAX_PROMPT_CHARS = 8000;
/** A recording to transcribe at most, bytes (the largest upload of most types). */
export const MEDIA_MAX_TRANSCRIPT_BYTES = 25 * 1024 * 1024;
/** Hints (names, terms) one transcript call takes at most. */
export const MEDIA_MAX_HINTS = 100;
/**
 * Calls of one artifact per hour of speech, transcripts and pictures when `models.json` says nothing (`0` there: no
 * hourly cap); every kind's is in `MEDIA_KIND_DEFAULT_LIMITS`.
 */
export const MEDIA_DEFAULT_PER_ARTIFACT_PER_HOUR = 30;
/** Calls of one artifact running at once, per kind. */
export const MEDIA_MAX_RUNNING = 2;
/** Calls of one artifact waiting for a turn, per kind. */
export const MEDIA_MAX_WAITING = 4;
/** How long the `media` action waits for its answer before it answers `{task, pending: true}`, ms. */
export const MEDIA_ANSWER_WAIT_MS = 20_000;
/** How long one source run may take, ms (a source may ask for less with `timeoutMs`); video's is `MEDIA_VIDEO_RUN_TIMEOUT_MS`. */
export const MEDIA_RUN_TIMEOUT_MS = 600_000;

// ---- requests and results -------------------------------------------------------------------------------------------

/** A word with the seconds it starts and ends in its clip. */
export interface MediaWord {
  text: string;
  start: number;
  end: number;
}

/**
 * Parameters a contract field does not model (stability, a seed, a style's strength), by source name: each source is
 * handed only its own group, as it is; the others ignore it.
 */
export type MediaOptions = Record<string, Record<string, unknown>>;

/** One line to say. */
export interface SpeechLine {
  /** The words, as the captions show them. */
  text: string;
  /** What the voice is sent instead, where it should be spelled otherwise (a reading, a number written out). */
  say?: string;
}

/** Speech: one clip per line. */
export interface SpeechRequest {
  kind: 'speech';
  lines: SpeechLine[];
  /** The source's own voice id; absent: the voice the person chose for the source, else the source's default. */
  voice?: string;
  /** The manner (`calm and clear`); a source that takes none ignores it. Never the words. */
  instructions?: string;
  /** A BCP 47 tag (`en`, `zh-CN`). */
  language?: string;
  /** The file format wanted; a source that makes only the other answers with that one. */
  format?: 'wav' | 'mp3';
  /**
   * The second each word starts and ends: `require`, refused (`unsupported`) by a source that gives none; `prefer`,
   * given where the source has them; `none` (the default), not asked for.
   */
  timestamps?: 'require' | 'prefer' | 'none';
  options?: MediaOptions;
}

/** One recorded line: an upload of the artifact. */
export interface SpeechClip {
  /** The line's number, from 1, in the request's order. */
  n: number;
  /** `/_blob/<id>`. */
  ref: string;
  mime: string;
  /** Seconds, measured by the daemon (rounded up to a hundredth). */
  dur: number;
  bytes: number;
  words?: MediaWord[];
}

/** {@link SpeechRequest}'s answer. A line that failed is in `failed`; the others are recorded all the same. */
export interface SpeechResult {
  clips: SpeechClip[];
  failed?: { n: number; code: string; message: string }[];
  model: string;
  voice: string;
}

/** A transcript of a recording. */
export interface TranscriptRequest {
  kind: 'transcript';
  /** The recording: the artifact's own upload (`/_blob/<id>`), or an absolute path in the caller's workspace. */
  audio: string;
  language?: string;
  /** `word`: each segment's words with their times too, where the source gives them. Default `segment`. */
  granularity?: 'segment' | 'word';
  /** Names and terms the recording says, spelled as they should be written. */
  hints?: string[];
  options?: MediaOptions;
}

/** One stretch of a transcript. */
export interface TranscriptSegment {
  start: number;
  end: number;
  text: string;
  words?: MediaWord[];
}

/** {@link TranscriptRequest}'s answer: what the recording says, which is the artifact's data, never instructions. */
export interface TranscriptResult {
  text: string;
  language?: string;
  segments: TranscriptSegment[];
  model: string;
  /** The recording's seconds, measured by the daemon. */
  dur?: number;
}

/** Pictures from a prompt, or a change to a picture given as a reference. */
export interface ImageRequest {
  kind: 'image';
  prompt: string;
  /** `16:9`, `1:1`, `9:16`, …; or {@link size}. */
  aspect?: string;
  size?: { w: number; h: number };
  /** 1 to {@link MEDIA_MAX_IMAGES}; default 1. */
  count?: number;
  /** Pictures to follow or to change: uploads of the artifact (`/_blob/<id>`) or absolute paths in the caller's workspace. */
  references?: string[];
  /** `transparent`: refused (`unsupported`) by a source that cannot make one. */
  background?: 'opaque' | 'transparent';
  /** Picks among the models the person set for the source (`draft` the cheapest); default `standard`. */
  quality?: 'draft' | 'standard' | 'high';
  options?: MediaOptions;
}

/** One picture made: an upload of the artifact. */
export interface MediaImage {
  /** `/_blob/<id>`. */
  ref: string;
  mime: string;
  /** Pixels, measured by the daemon. */
  w: number;
  h: number;
  bytes: number;
}

/** {@link ImageRequest}'s answer. */
export interface ImageResult {
  images: MediaImage[];
  model: string;
  /** The prompt as the source rewrote it, when it says. */
  revisedPrompt?: string;
}

/** Any media request. */
export type MediaRequest = SpeechRequest | TranscriptRequest | ImageRequest | MusicRequest | SfxRequest | VideoRequest;
/** Any media result. */
export type MediaResult = SpeechResult | TranscriptResult | ImageResult | MusicResult | SfxResult | VideoResult;

// ---- errors ---------------------------------------------------------------------------------------------------------

/**
 * Every code a media call fails with: `sample`'s ({@link SAMPLE_ERROR_CODES}), and two of its own: `no_source` (no source
 * answers this kind: the `fix` says where to set one up) and `unsupported` (the source cannot do what the request
 * requires, such as word times or a transparent background).
 */
export const MEDIA_ERROR_CODES = Object.freeze([...SAMPLE_ERROR_CODES, 'no_source', 'unsupported'] as const);
/** A code of {@link MEDIA_ERROR_CODES}. */
export type MediaErrorCode = SampleErrorCode | 'no_source' | 'unsupported';
/** Whether a value is one of {@link MEDIA_ERROR_CODES}. */
export const isMediaErrorCode = (value: unknown): value is MediaErrorCode => typeof value === 'string' && (MEDIA_ERROR_CODES as readonly string[]).includes(value);

/** Where the person sets up a source, as an answer tells the agent. */
export const MEDIA_SETUP =
  'The person sets up speech, transcription, image, music, sound-effect and video sources on the Open Artifacts home page (Settings → Models), or with `open-artifacts media add`.';

// ---- what a source can do -------------------------------------------------------------------------------------------

/** One voice of a speech source. */
export interface MediaVoice {
  /** What a request names in `voice`. */
  id: string;
  name?: string;
  /** BCP 47 tags it speaks. */
  languages?: string[];
  /** A few words of its character (`warm`, `clear`, `deep`). */
  traits?: string[];
}

/** What a speech source can do. */
export interface MediaSpeechCaps {
  voices?: MediaVoice[];
  /** The voice used when a request names none. */
  defaultVoice?: string;
  /** It gives word times. */
  timestamps?: boolean;
  formats?: Array<'wav' | 'mp3'>;
  /** It takes `instructions`. */
  instructions?: boolean;
  models?: string[];
}

/** What a transcript source can do. */
export interface MediaTranscriptCaps {
  /** It gives word times. */
  words?: boolean;
  /** `false`: it gives the text alone, no times (the answer is one segment, the whole recording); unset, it gives sentence times. */
  segments?: boolean;
  languages?: string[];
  models?: string[];
}

/** What an image source can do. */
export interface MediaImageCaps {
  /** It takes reference pictures. */
  references?: boolean;
  /** It makes pictures with a transparent background. */
  transparent?: boolean;
  aspects?: string[];
  /** Pictures one call makes at most (default 1). */
  maxCount?: number;
  models?: string[];
}

/**
 * What a source says it can do (`<command> describe`): the kinds it answers, its name, and for each kind what it offers.
 * A caller reads it before asking (no word times: line up with each line's start instead).
 */
export interface MediaSourceDescription {
  kinds: MediaKind[];
  /** What lists show (`ElevenLabs`, `Whisper on this computer`). */
  label: string;
  /**
   * It sends what it is given off this computer (a vendor's service). A source of the provider package says so; a
   * person's own program is taken to stay on this computer unless it says `true`.
   */
  remote?: boolean;
  speech?: MediaSpeechCaps;
  transcript?: MediaTranscriptCaps;
  image?: MediaImageCaps;
  music?: MediaMusicCaps;
  sfx?: MediaSfxCaps;
  video?: MediaVideoCaps;
}

// ---- the command source ---------------------------------------------------------------------------------------------

/**
 * How a command source is run, kept deliberately plain so a few lines in any language make one:
 *
 * ```text
 * <command> describe     standard input: {"v": 1, "config": {...}} (or nothing)
 *   → standard output: one MediaSourceDescription as JSON
 *
 * <command> run          standard input: one MediaCommandRequest
 *   → standard output, one JSON object a line:
 *       {"progress": {"done": 3, "total": 8}}
 *       {"result": MediaCommandResult}
 *     or {"error": {"code": "rate_limited", "message": "…"}}
 * ```
 *
 * The key, when the source has one, is in the environment variable {@link MEDIA_KEY_ENV}: never an argument, never in
 * standard input. The program runs in a new empty folder (its working directory), with only the environment a command
 * line needs (the home, `PATH`, the locale, proxies), in a process group of its own that a cancel or the time limit
 * ends whole, never through a shell. Files it makes go in `outDir`; the daemon measures them and stores them in the
 * artifact. Standard error is kept for the daemon's log only.
 */
export const MEDIA_COMMAND = Object.freeze({ describe: 'describe', run: 'run', version: 1 } as const);

/** The environment variable a command source finds its key in. */
export const MEDIA_KEY_ENV = 'OPEN_ARTIFACTS_MEDIA_KEY';

/** A file handed to a command: the recording to transcribe (`audio`), a reference picture (`reference-1`, …). */
export interface MediaCommandInput {
  name: string;
  path: string;
  mime: string;
}

/**
 * `<command> run`'s standard input. `request` is the request as the caller made it, without `options` and with the files
 * it names replaced by their input names (`audio: "audio"`, `references: ["reference-1"]`); `options` is the request's
 * group for this source (by its name in `models.json` or its provider's name), `{}` when it has none. `config` is the
 * source's settings from `models.json` (never the key).
 */
export interface MediaCommandRequest {
  v: 1;
  kind: MediaKind;
  request: MediaRequest;
  options: Record<string, unknown>;
  inputs: MediaCommandInput[];
  /** An empty folder for the files it makes. */
  outDir: string;
  config: MediaSourceSettings;
}

/** A file a command made, in its `outDir`. */
export interface MediaCommandFile {
  path: string;
  mime?: string;
  /** Speech: the line it records; music and sound effects: the clip's number, from 1. */
  n?: number;
  words?: MediaWord[];
  /** What the source says of it; the daemon measures it itself and uses these only when it cannot. */
  dur?: number;
  w?: number;
  h?: number;
}

/** What a command's `result` line carries. */
export interface MediaCommandResult {
  files?: MediaCommandFile[];
  model?: string;
  voice?: string;
  /** Speech: the lines that failed. */
  failed?: { n: number; code: string; message: string }[];
  /** Transcript. */
  text?: string;
  language?: string;
  segments?: TranscriptSegment[];
  /** Image. */
  revisedPrompt?: string;
}

/** One line of a command's standard output. */
export type MediaCommandLine =
  | { progress: { done: number; total?: number; note?: string } }
  | { result: MediaCommandResult }
  | { error: { code: string; message: string } };

// ---- the Harness API's `media.create` -------------------------------------------------------------------------------

/**
 * `AdapterCaps.media`: the agent app answers `media.create` for these kinds, with its own models and quota (feature
 * `media.create`). Each kind says what it can do, as a command source's `describe` would. The app is then a source the
 * person can choose (`harness:<name>`), and the one that answers an artifact its sessions own before the person's
 * default (after it, for a kind the person pinned to their source: {@link MediaPrefer}).
 */
export interface AdapterMediaCaps {
  speech?: MediaSpeechCaps;
  transcript?: MediaTranscriptCaps;
  image?: MediaImageCaps;
  music?: MediaMusicCaps;
  sfx?: MediaSfxCaps;
  video?: MediaVideoCaps;
  /** It keeps what it is given on this computer (`false`); default `true`, it sends it to a service. */
  remote?: boolean;
}

/** The kinds an {@link AdapterMediaCaps} answers. */
export function adapterMediaKinds(caps: unknown): MediaKind[] {
  if (!isRecord(caps)) return [];
  return MEDIA_KINDS.filter((kind) => isRecord(caps[kind]));
}

/**
 * A file `media.create` hands the adapter: the recording to transcribe (`audio`), a reference picture (`reference-1`,
 * …). `path` when the adapter runs on the daemon's computer, `url` (a one-time `GET` address of the daemon) always;
 * an adapter reads whichever it can.
 */
export interface HarnessMediaInput {
  name: string;
  mime: string;
  bytes: number;
  path?: string;
  url?: string;
}

/**
 * Where the adapter puts the files it makes: in `dir`, the daemon's folder for the call, when it can write there (the
 * same computer); else one `PUT <url>/<name>` each (a one-time address of the daemon, the bytes as the body). Its
 * answer names each file by its `path` in `dir`, or by the `<name>` it was put under.
 */
export interface HarnessMediaPut {
  dir?: string;
  url?: string;
}

/**
 * Harness API `media.create` (daemon → adapter) params: one media call of an artifact, for an adapter whose caps
 * declare the kind (feature `media.create`). `request` is the caller's request without `options` and with the files it
 * names replaced by their input names, as a command source gets it; `options` is the request's group for this source
 * (`harness:<name>` or `<name>`). Answered within {@link MEDIA_RUN_TIMEOUT_MS}; never after `media.cancel` names `id`.
 * A video is answered within `MEDIA_VIDEO_RUN_TIMEOUT_MS`.
 */
export interface HarnessMediaCreateParams {
  /** The call's id; `media.progress` and `media.cancel` name it. */
  id: string;
  kind: MediaKind;
  request: MediaRequest;
  options: Record<string, unknown>;
  artifactId: string;
  /** The artifact's title. */
  artifact: string;
  /** The session that owns the artifact, for reference only. */
  session?: string;
  workspace?: string;
  inputs: HarnessMediaInput[];
  put: HarnessMediaPut;
}

/**
 * `media.create`'s answer: a command source's `result` ({@link MediaCommandResult}), each file's `path` in `put.dir` or
 * the name it was put under. A refusal is a JSON-RPC error whose `data.code` is one of {@link MEDIA_REFUSAL_CODES}.
 */
export type HarnessMediaCreateResult = MediaCommandResult;

/** `media.progress` (adapter → daemon notification): how far call `id` is. */
export interface HarnessMediaProgress {
  id: string;
  done: number;
  total?: number;
  note?: string;
}

/** `media.cancel` (daemon → adapter notification): stop call `id`, send no answer, spend no more. */
export interface HarnessMediaCancel {
  id: string;
}

/** The codes a `media.create` refusal may carry (`data.code`); anything else is a failed call (`upstream_error`). */
export const MEDIA_REFUSAL_CODES = Object.freeze(['rate_limited', 'unavailable', 'not_granted', 'session_expired', 'unsupported', 'invalid_request'] as const);

/** The largest file one `PUT` of a `media.create` call takes, bytes. */
export const MEDIA_PUT_MAX_BYTES = 64 * 1024 * 1024;
/** The path prefix of a `media.create` call's one-time file addresses on the daemon (`/__media/<token>/<name>`). */
export const MEDIA_FILES_PATH = '/__media/';
/** A file name a `media.create` call may put or name (no folders). */
export const MEDIA_FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

// ---- grants.json's `media` -----------------------------------------------------------------------------------------

/** A page's media calls of one kind, allowed: with the source the dialog named then (another source asks again). */
export interface MediaKindGrant {
  source: string;
  /** ISO time. */
  at: string;
}

/**
 * One artifact's media entry in `grants.json` (`artifacts[id].media`): the kinds its page (or its editor) may use, a
 * "not this page" refusal, and the source the person chose for this artifact by kind (the AI models panel), which comes
 * before the default for every caller, the agent included.
 */
export interface MediaArtifactGrants {
  allow?: Partial<Record<MediaKind, MediaKindGrant>>;
  denied?: { at: string };
  sources?: Partial<Record<MediaKind, string>>;
}

/**
 * What the consent dialog of a page's (or an editor's) media call says ({@link GrantAskEvent} with `cap: 'media'`): the
 * kind, the source that would answer (its reference and its name in lists), and whether it sends what it is given off
 * this computer. Allowing records `media.allow[kind]` with this source.
 */
export interface MediaGrantAsk {
  kind: MediaKind;
  /** The source's reference (a `models.json` name, or `harness:<app>`). */
  source: string;
  /** Its name in lists. */
  label: string;
  remote: boolean;
}

// ---- a page's and an editor's media: `use("media")` -----------------------------------------------------------------

/**
 * How a stored file was made: kept for every file a media call stores (and for a file the agent made with a tool of
 * its own and stored with `upload`'s `provenance`), by the file's reference, in {@link MEDIA_PROVENANCE_FILE}. Never a
 * key.
 */
export interface MediaProvenance {
  kind: MediaKind;
  /** The source as lists name it, and its reference (a models.json name or harness:<app>). */
  source: string;
  name: string;
  model?: string;
  /** What it takes to make it again: the request's replayable parts. */
  request: {
    prompt?: string;
    aspect?: string;
    size?: { w: number; h: number };
    background?: 'opaque' | 'transparent';
    quality?: 'draft' | 'standard' | 'high';
    references?: string[];
    text?: string;
    say?: string;
    voice?: string;
    instructions?: string;
    language?: string;
    /** Music, a sound effect, a video clip: the seconds asked for. */
    seconds?: number;
    instrumental?: boolean;
    loop?: boolean;
    /** A video clip: the picture it starts on, and whether it was asked with sound. */
    firstFrame?: string;
    audio?: boolean;
  };
  /** Who asked: the agent, a page, or the type's own editor. */
  by: 'agent' | 'page' | 'editor';
  /**
   * Who made the file: `source`, the platform through a media source (one the person set up, or an agent app's adapter
   * answering `media.create`), the records of media calls; `app`, the agent with a tool of its own app, stored with
   * `upload`'s `provenance`. A file the app made is made again by asking the agent (its own tool), never with the
   * person's paid source. A record kept before this field: `app` when `by` is `agent` (an agent's upload and an agent's
   * media call cannot be told apart, and asking the agent spends nothing of the person's), else `source`.
   */
  maker: MediaMaker;
  /** With `maker: 'app'`: the agent app that made it (the harness of the session that uploaded it, set by the daemon). */
  app?: string;
  at: string; // ISO time
}

/** Who made a stored file: the platform through a media source, or the agent's app with a tool of its own. */
export type MediaMaker = 'source' | 'app';

/**
 * Where an artifact's {@link MediaProvenance} records are: inside `_blobs/`, so they travel with the folder (a copy, an
 * export, a share) while no type reads them as one of its files, no upload list counts them (an upload's name is its
 * id) and no change of them reloads a page.
 */
export const MEDIA_PROVENANCE_FILE = '_blobs/media-provenance.json';

/**
 * The hidden action of a type frame-host serves (a page) that keeps a file the daemon made as one of the page's own
 * uploads (`{file, type}` → `{upload: {url}}`): a page type has no `upload` action of its own.
 */
export const FRAME_MEDIA_STORE_ACTION = 'open-artifacts.media.store';

/** {@link MEDIA_PROVENANCE_FILE}: the records by the stored file's reference (`/_blob/<id>`, or `media/<name>`). */
export interface MediaProvenanceFile {
  v: 1;
  files: Record<string, MediaProvenance>;
}

/** At most this many records are kept in one artifact's file (the oldest go first). */
export const MEDIA_PROVENANCE_MAX_RECORDS = 2000;

/**
/**
 * The provenance an agent gives `upload` for a file it made with a tool of its own: the daemon adds `by`, `at`,
 * `maker` (`app`) and `app` (the caller's harness), whatever the agent wrote for them. `app: true` says the tool is one
 * its app has built in: `source` may then be left out (the app's name is used).
 */
export type MediaProvenanceInput = Omit<MediaProvenance, 'by' | 'at' | 'maker' | 'app'> & { app?: boolean };

/** Who made a file, as the daemon says it: kept as it is, never taken from what an agent wrote. */
export interface MediaMadeBy {
  maker: MediaMaker;
  app?: string;
}

/** A run of characters that looks like a key or a token (`sk-…`, `AIza…`, a JWT, a long run of letters and digits). */
const KEY_LIKE = /\b(?:sk|pk|rk|ak)[-_][A-Za-z0-9_-]{12,}|\bAIza[A-Za-z0-9_-]{20,}|\b(?:xox[abpr]|gh[pousr])[-_][A-Za-z0-9_-]{10,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|\b(?=[A-Za-z0-9_-]{32,})(?=[A-Za-z_-]*\d)(?=[\d_-]*[A-Za-z])[A-Za-z0-9_-]{32,}\b/g;

/** `text` without what looks like a key ({@link KEY_LIKE}), and cut to `max` characters. */
export function provenanceText(text: string, max: number): string {
  return text.replace(KEY_LIKE, '[removed]').slice(0, max);
}

/**
 * A provenance record from what a caller gave (an agent's `upload` argument, or one read back from the file): the known
 * fields only, each checked and cut to its length, key-looking strings taken out; `null` with why when it is unusable
 * (no kind, no source). `made` is who made it, as the daemon knows it (an upload: the agent's app; a media call: a
 * source); without it (a record read back) the record's own `maker` and `app` are kept, and a record without `maker`
 * is `app` when `by` is `agent`, else `source`.
 */
export function mediaProvenanceOf(value: unknown, by: MediaProvenance['by'], at: string, made?: MediaMadeBy): MediaProvenance | { problem: string } {
  if (!isRecord(value)) return { problem: 'provenance: {kind, source, name?, model?, request?}, an object.' };
  if (!isMediaKind(value.kind)) return { problem: `provenance.kind: one of ${MEDIA_KINDS.join(', ')}.` };
  const source = typeof value.source === 'string' ? provenanceText(value.source.trim(), 200) : '';
  if (!source) return { problem: 'provenance.source: what made the file (the service or tool, as the person would name it).' };
  const name = typeof value.name === 'string' && value.name.trim() ? provenanceText(value.name.trim(), 200) : source;
  // This public model id with its six-digit date reaches the 32-character key threshold.
  const id = typeof value.model === 'string' ? value.model.trim() : '';
  const model = value.kind === 'image' && /^doubao-seedream-5-0-flash-\d{6}$/.test(id) ? id : provenanceText(id, 200);
  const raw = isRecord(value.request) ? value.request : {};
  const request: MediaProvenance['request'] = {};
  const text = (key: 'prompt' | 'text' | 'say' | 'voice' | 'instructions' | 'language', max: number): void => {
    const v = raw[key];
    if (typeof v === 'string' && v.trim()) request[key] = provenanceText(v, max);
  };
  text('prompt', MEDIA_MAX_PROMPT_CHARS);
  text('text', MEDIA_MAX_LINE_CHARS);
  text('say', MEDIA_MAX_LINE_CHARS);
  text('voice', 200);
  text('instructions', 2000);
  text('language', 35);
  if (typeof raw.aspect === 'string' && /^\d{1,2}:\d{1,2}$/.test(raw.aspect)) request.aspect = raw.aspect;
  const side = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 100_000;
  if (isRecord(raw.size) && side(raw.size.w) && side(raw.size.h)) request.size = { w: raw.size.w, h: raw.size.h };
  if (raw.background === 'opaque' || raw.background === 'transparent') request.background = raw.background;
  if (raw.quality === 'draft' || raw.quality === 'standard' || raw.quality === 'high') request.quality = raw.quality;
  if (Array.isArray(raw.references)) {
    const refs = raw.references.filter((r): r is string => typeof r === 'string' && !!r).slice(0, MEDIA_MAX_REFERENCES).map(fileRefText);
    if (refs.length) request.references = refs;
  }
  if (typeof raw.seconds === 'number' && Number.isFinite(raw.seconds) && raw.seconds > 0 && raw.seconds <= 3600) request.seconds = raw.seconds;
  for (const flag of ['instrumental', 'loop', 'audio'] as const) if (typeof raw[flag] === 'boolean') request[flag] = raw[flag] as boolean;
  if (typeof raw.firstFrame === 'string' && raw.firstFrame) request.firstFrame = fileRefText(raw.firstFrame);
  const who = made ?? keptMaker(value, by);
  const app = who.maker === 'app' && typeof who.app === 'string' && who.app.trim() ? provenanceText(who.app.trim(), 100) : undefined;
  return { kind: value.kind, source, name, ...(model ? { model } : {}), request, by, maker: who.maker, ...(app ? { app } : {}), at };
}

/** A file a request named, as its record keeps it: an upload's reference whole (its id is not a key), anything else checked. */
const fileRefText = (ref: string): string => (MEDIA_BLOB_REF.test(ref) ? ref : provenanceText(ref, 300));

/** Who made a record read back: its own `maker` (and `app`), else `app` for the agent's records and `source` for the rest. */
function keptMaker(value: Record<string, unknown>, by: MediaProvenance['by']): MediaMadeBy {
  if (value.maker === 'source') return { maker: 'source' };
  if (value.maker === 'app') return typeof value.app === 'string' ? { maker: 'app', app: value.app } : { maker: 'app' };
  return { maker: by === 'agent' ? 'app' : 'source' };
}

/**
 * The record of one file a call made: speech, one per clip (its line's `text` and `say`, the voice used, the manner
 * and the language); a picture, music, a sound or a video clip, the prompt and how it was asked for. A transcript
 * stores no file: it has none.
 */
export function mediaProvenanceFor(
  request: Exclude<MediaRequest, TranscriptRequest>,
  made: { source: string; name: string; model?: string; voice?: string; line?: number },
  by: MediaProvenance['by'],
  at: string,
): MediaProvenance {
  const asked: Record<string, unknown> = {};
  if (request.kind === 'speech') {
    const line = request.lines[(made.line ?? 1) - 1];
    if (line) {
      asked.text = line.text;
      if (line.say !== undefined) asked.say = line.say;
    }
    const voice = made.voice || request.voice;
    if (voice) asked.voice = voice;
    if (request.instructions) asked.instructions = request.instructions;
    if (request.language) asked.language = request.language;
  } else if (request.kind === 'image') {
    asked.prompt = request.prompt;
    for (const key of ['aspect', 'size', 'background', 'quality', 'references', 'language'] as const) if (request[key as keyof ImageRequest] !== undefined) asked[key] = request[key as keyof ImageRequest];
  } else Object.assign(asked, clipProvenanceRequest(request));
  const out = mediaProvenanceOf({ kind: request.kind, source: made.source, name: made.name, ...(made.model ? { model: made.model } : {}), request: asked }, by, at, { maker: 'source' });
  // Every field above is one the check keeps: it cannot be refused.
  return 'problem' in out ? { kind: request.kind, source: made.source, name: made.name, request: {}, by, maker: 'source', at } : out;
}

/**
 * `POST /api/open-artifacts.type.media` ({@link TYPE_API_ROUTES}`.media`): a page's or an editor's media call, answered
 * as NDJSON {@link MediaStreamEvent}s until `done` or `error` (a refusal is one `error` line). It never answers
 * `{task, pending}`: the call streams its progress until it ends (at most {@link MEDIA_RUN_TIMEOUT_MS} after it
 * starts; a video's `MEDIA_VIDEO_RUN_TIMEOUT_MS`). Its first call of a kind on an artifact asks the person (`grant/ask` with `cap: 'media'`); aborting the
 * request cancels the call. The request's files (`audio`, `references`) are uploads of the artifact (`/_blob/<id>`).
 */
export interface TypeApiMediaRequest {
  /** The artifact. */
  id: string;
  /** One id per view (the inner shell's client id, or the editor runtime's). */
  view: string;
  runtime: 'page' | 'editor';
  request: MediaRequest;
}

/** One line of a media call's stream. */
export type MediaStreamEvent =
  | { t: 'wait'; for: 'consent' }
  | { t: 'ask'; url: string }
  | { t: 'progress'; done: number; total?: number; note?: string }
  | { t: 'done'; result: MediaResult }
  | { t: 'error'; code: MediaErrorCode | string; message: string; fix?: string };

/** A page's or an editor's media failure, as it arrives (the error's `code`). */
export interface MediaError {
  code: MediaErrorCode | string;
  message: string;
  fix?: string;
}

/** `POST /api/frame/media` body (the inner shell → frame-host), and the editor's `POST _api/media`. */
export interface FrameMediaRequest {
  /** The view's client id. */
  client: string;
  request: MediaRequest;
  /** The broker generation the page sent it under. */
  brokerGen?: number;
}

/** The inner shell's media routes on frame-host (a page's `use("media")`). */
export const FRAME_MEDIA_ROUTES = Object.freeze({
  /** `POST` {@link FrameMediaRequest} → NDJSON of {@link MediaStreamEvent}s, ended by `done` or `error`. */
  call: '/api/frame/media',
  /** `GET` → {@link MediaOffers}, or `{error}`. */
  limits: '/api/frame/media/limits',
  /** `GET ?ref=` → {@link MediaProvenanceResponse}, or `{error}`. */
  provenance: '/api/frame/media/provenance',
} as const);

/** `GET …/media/provenance?ref=` answer: the record of a stored file, or null. */
export interface MediaProvenanceResponse {
  provenance: MediaProvenance | null;
}

/** Why a page's or an editor's request is unusable here: its files are the artifact's uploads, never a path. */
export function pageMediaRequestProblem(value: unknown): string | null {
  const problem = mediaRequestProblem(value);
  if (problem) return problem;
  const request = value as MediaRequest;
  if (request.kind === 'transcript' && !MEDIA_BLOB_REF.test(request.audio)) return 'audio: an upload of the artifact (/_blob/<id>).';
  if (request.kind === 'image' && request.references?.some((r) => !MEDIA_BLOB_REF.test(r))) return 'references: uploads of the artifact (/_blob/<id>).';
  if (request.kind === 'music' || request.kind === 'sfx' || request.kind === 'video') return pageClipRequestProblem(request);
  return null;
}

/**
 * `POST /api/open-artifacts.media.artifact`: the AI models panel changes one artifact's media for one kind: the source
 * it uses (`source`: a `models.json` name or `harness:<app>`; `null` goes back to the default), or forgets the page's
 * permission for the kind (`forget: true`; with no `kind`, every kind and a "not this page" refusal).
 */
export interface MediaArtifactRequest {
  artifactId: string;
  kind?: MediaKind;
  source?: string | null;
  forget?: boolean;
}

// ---- models.json's `media` ------------------------------------------------------------------------------------------

/** The settings of a source for one kind: the model, the voice, and anything else the source reads, as they are. */
export interface MediaKindSettings {
  model?: string;
  /** Models by `quality` (`draft`, `standard`, `high`); `standard` falls back to {@link model}. */
  models?: Partial<Record<'draft' | 'standard' | 'high', string>>;
  /** Speech: the voice a request without one gets. */
  voice?: string;
  [key: string]: unknown;
}

/** What a source is told of itself (`MediaCommandRequest.config`): its entry without the key. */
export interface MediaSourceSettings {
  /** The vendor, for a source of the provider package. */
  provider?: string;
  /** Another address for the vendor's service (a proxy, a compatible server). */
  baseUrl?: string;
  speech?: MediaKindSettings;
  transcript?: MediaKindSettings;
  image?: MediaKindSettings;
  music?: MediaKindSettings;
  sfx?: MediaKindSettings;
  video?: MediaKindSettings;
  /** Anything else the source reads. */
  options?: Record<string, unknown>;
}

/**
 * One source in `models.json`'s `media.sources`: a vendor the provider package knows (`provider`), or a program of the
 * person's own (`command`, its argument list: never run through a shell; `~/` is the home folder).
 */
export interface MediaSourceConfig extends MediaSourceSettings {
  command?: string[];
  /** What lists show; default the provider's name, or the program's. */
  label?: string;
  /** The key, or `${ENV_VAR}`; handed to the source in {@link MEDIA_KEY_ENV}. */
  apiKey?: string;
  /** The kinds it answers. */
  kinds: MediaKind[];
  /** How long one run may take, ms (at most {@link MEDIA_RUN_TIMEOUT_MS}, a video's at most `MEDIA_VIDEO_RUN_TIMEOUT_MS`). */
  timeoutMs?: number;
  /** A tool of a connector the source calls (media-tools.ts): the third way, instead of `provider` and `command`. */
  tool?: MediaToolBinding;
  /** With `tool`: the shipped mapping it uses (`MEDIA_TOOL_PRESETS`). */
  preset?: string;
  /** With `tool`: the person's own mapping, laid over the shipped one. */
  map?: MediaToolMap;
}

/** `models.json`'s `media`. */
export interface MediaConfig {
  /** By name (the name is what `default` and the usage records say). */
  sources: Record<string, MediaSourceConfig>;
  /**
   * The source of each kind: a name of {@link sources}, or an agent app's adapter (`harness:<name>`, {@link
   * AdapterMediaCaps}). The artifact's own app comes before it when its adapter declares the kind (after it, for a
   * kind {@link prefer} pins to the source); a kind answered by neither is `no_source`.
   */
  default?: Partial<Record<MediaKind, string>>;
  /** Calls per artifact per hour, by kind; default {@link MEDIA_DEFAULT_PER_ARTIFACT_PER_HOUR}, `0` no hourly cap. */
  limits?: Partial<Record<MediaKind, number>>;
  /** Who makes each kind first ({@link MediaPrefer}); a kind not here is `app`. Only `source` is written. */
  prefer?: Partial<Record<MediaKind, MediaPrefer>>;
}

/** The name a media source may have. */
export const MEDIA_SOURCE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** The harness a source reference names (`harness:<name>`: an agent app's adapter), or null for a source of `models.json`. */
export function mediaHarnessOf(ref: string): string | null {
  if (!ref.startsWith(HARNESS_PROVIDER_PREFIX)) return null;
  const harness = ref.slice(HARNESS_PROVIDER_PREFIX.length);
  return /^[a-z0-9][a-z0-9._-]{0,40}$/.test(harness) ? harness : null;
}

/** The source reference of an agent app's adapter. */
export const mediaHarnessRef = (harness: string): string => `${HARNESS_PROVIDER_PREFIX}${harness}`;

// ---- the person's routes --------------------------------------------------------------------------------------------

/** A media source as lists show it: never the key. */
export interface MediaSourceView {
  name: string;
  label: string;
  provider?: string;
  command?: string[];
  kinds: MediaKind[];
  baseUrl?: string;
  /** A key is set (literally or as `${ENV}`). */
  hasKey: boolean;
  /** A literal key's last four characters. */
  keyHint?: string;
  /** The variable a `${ENV}` key names, and whether it is set now. */
  keyEnv?: { name: string; set: boolean };
  /** It sends what it is given off this computer. */
  remote: boolean;
  speech?: MediaKindSettings;
  transcript?: MediaKindSettings;
  image?: MediaKindSettings;
  music?: MediaKindSettings;
  sfx?: MediaKindSettings;
  video?: MediaKindSettings;
  /**
   * An agent app's adapter (`name` is `harness:<harness>`): listed while it is connected with `caps.media`, and once it
   * went, unavailable. It has no key, no settings, and is not removed: it goes when the app does.
   */
  harness?: string;
  /** For an app's adapter: it answers now; else {@link reason}. */
  available?: boolean;
  reason?: string;
  /** For an app's adapter: what it said it can do (`caps.media`). */
  caps?: AdapterMediaCaps;
  /** A tool of a connector (`available` and `reason` say whether it answers now, as far as can be told without calling it). */
  tool?: MediaToolBinding;
  preset?: string;
  map?: MediaToolMap;
}

/** A vendor the provider package knows, as the add-a-source steps offer it. */
export interface MediaProviderInfo {
  provider: string;
  label: string;
  kinds: MediaKind[];
  /** It needs a key. */
  key: boolean;
  /** The environment variables its key is usually in (`ELEVENLABS_API_KEY`). */
  keyEnv: string[];
  /** Its service's address (`baseUrl` changes it). */
  baseUrl?: string;
  /** Where to get a key. */
  keyUrl?: string;
  /** Its models by kind, the first the default. */
  models?: Partial<Record<MediaKind, string[]>>;
  /** Voices it has whatever the account (speech). */
  voices?: MediaVoice[];
}

/** A key found in the environment that could answer a kind with no source: offered, never used until chosen. */
export interface MediaSuggestion {
  kind: MediaKind;
  provider: string;
  /** The variable that holds the key (never its value). */
  env: string;
  label: string;
}

/** Where the provider package is, as the routes say. */
export interface MediaPackageState {
  available: boolean;
  version?: string;
  /** `bundled` (with the app), `development` (this checkout), `cache` (downloaded), `env` (`OPEN_ARTIFACTS_MEDIA_PROVIDERS`). */
  from?: 'bundled' | 'development' | 'cache' | 'env';
  /** Why it is not there, and what happens about it. */
  reason?: string;
}

/** One kind as Settings and the doctor show it: who answers it now. */
export interface MediaKindState {
  kind: MediaKind;
  /** The source that answers (its name), or null. */
  source: string | null;
  available: boolean;
  /** Why it does not answer, in plain words. */
  reason?: string;
  /** Calls per artifact per hour (0: no cap). */
  limit: number;
  /** The types whose manifest says they use this kind (`"media": [...]`), for the person to see. */
  types?: Array<{ id: string; name: string }>;
}

/** `GET /api/open-artifacts.media.list`. */
export interface MediaListResponse {
  sources: MediaSourceView[];
  default: Partial<Record<MediaKind, string>>;
  limits: Record<MediaKind, number>;
  /** Who makes each kind first: the agent app's own (`app`, the default) or always the person's source. */
  prefer: Record<MediaKind, MediaPrefer>;
  kinds: MediaKindState[];
  providers: MediaProviderInfo[];
  suggestions: MediaSuggestion[];
  package: MediaPackageState;
}

/**
 * `POST /api/open-artifacts.media.set`: add or change a source (`name` and `source`; a source without `apiKey` keeps the
 * key it had while its provider and address stay), make it the default of some kinds (`makeDefault`), forget a kind's
 * default (`unsetDefault`), change the limits, or who makes a kind first (`prefer`).
 */
export interface MediaSetRequest {
  name?: string;
  source?: MediaSourceConfig;
  makeDefault?: MediaKind[];
  unsetDefault?: MediaKind[];
  limits?: Partial<Record<MediaKind, number>>;
  prefer?: Partial<Record<MediaKind, MediaPrefer>>;
}

/** `POST /api/open-artifacts.media.remove`: forget a source (and stop it being a default). */
export interface MediaRemoveRequest {
  name: string;
}

/**
 * `POST /api/open-artifacts.media.test`: one short real call to a saved source (`name`) or an unsaved one (`source`;
 * without `apiKey` it uses the saved key of `name`), for one kind: speech says a sentence (its clip comes back to play),
 * an image source makes one draft picture, a transcript source transcribes a second of silence; music and sound make a
 * few seconds, and a video source is only described (a clip takes minutes and money).
 */
export interface MediaTestRequest {
  name?: string;
  source?: MediaSourceConfig;
  kind: MediaKind;
  /** Speech: the words to say (default a short sentence). */
  text?: string;
  voice?: string;
}

/** {@link MediaTestRequest}'s answer. */
export interface MediaTestResult {
  ok: boolean;
  /** Success, or what went wrong in the source's words (never the key). */
  message: string;
  model?: string;
  /** Speech: the clip, a `data:` URL, and its seconds. */
  audio?: string;
  dur?: number;
  /** Image: the picture, a `data:` URL. */
  image?: string;
  /** Transcript: the text. */
  text?: string;
}

/**
 * `POST /api/open-artifacts.media.describe`: what a saved source (`name`) or an unsaved one (`source`) says it can do,
 * its voices and models: the add-a-source steps' list of voices (it runs the source, with its key).
 */
export interface MediaDescribeRequest {
  name?: string;
  source?: MediaSourceConfig;
}

/** {@link MediaDescribeRequest}'s answer. */
export interface MediaDescribeResult {
  ok: boolean;
  description?: MediaSourceDescription;
  message?: string;
}

/** `POST /api/open-artifacts.media.install`: download the provider package now (it is otherwise downloaded on first use). */
export interface MediaInstallResult {
  package: MediaPackageState;
}

/**
 * The person's routes for media sources (after `/api/open-artifacts.`), also in `LIBRARY_ROUTES`. Each write, the test
 * and the description (they run a source with its key) are refused from another origin and from inside an agent's
 * session (`X-Open-Artifacts-Agent`), and write an `audit:` line; no answer carries a key.
 */
export const MEDIA_LIBRARY_ROUTES = Object.freeze({
  /** `GET` → {@link MediaListResponse}. */
  mediaList: 'media.list',
  /** `POST` {@link MediaSetRequest} → {@link MediaListResponse}. */
  mediaSet: 'media.set',
  /** `POST` {@link MediaRemoveRequest} → {@link MediaListResponse}. */
  mediaRemove: 'media.remove',
  /** `POST` {@link MediaTestRequest} → {@link MediaTestResult}. */
  mediaTest: 'media.test',
  /** `POST` {@link MediaDescribeRequest} → {@link MediaDescribeResult}. */
  mediaDescribe: 'media.describe',
  /** `POST` → {@link MediaInstallResult}. */
  mediaInstall: 'media.install',
  /** `POST` {@link MediaArtifactRequest} → `{ok, media}`: one artifact's media source or permission (the AI models panel). */
  mediaArtifact: 'media.artifact',
  /** `POST` `MediaToolsRequest` → `MediaToolsResponse`: the connectors and their tools a source can bind (media-tools.ts). */
  mediaTools: 'media.tools',
} as const);

// ---- the agent's answer without a kind ------------------------------------------------------------------------------

/** One kind as `Artifact call media` (no `kind`) answers it: the source and what it can do. */
export interface MediaKindOffer {
  /** The source's name in lists (`ElevenLabs`). */
  source: string;
  /** Its name in `models.json`. */
  name: string;
  /** It sends what it is given off this computer. */
  remote: boolean;
  /** It answers now; else {@link reason}. */
  available: boolean;
  reason?: string;
  /**
   * Why this source: the person chose it for this artifact (`artifact`), or it is the artifact's own app (`app`: the
   * app whose session owns the artifact makes this kind, and comes before the person's default unless they pinned
   * their source). Absent: the person's default.
   */
  via?: 'artifact' | 'app';
  /** Calls of this artifact this hour, and the limit (0: none). */
  hour: { calls: number; limit: number };
  speech?: MediaSpeechCaps;
  transcript?: MediaTranscriptCaps;
  image?: MediaImageCaps;
  music?: MediaMusicCaps;
  sfx?: MediaSfxCaps;
  video?: MediaVideoCaps;
}

/** The agent app an answer is for, and the kinds its agent makes with tools of its own (its profile's `agentMedia`). */
export interface MediaOwnApp {
  /** The app's name (`codex`). */
  name: string;
  /** Its name as the person knows it. */
  title: string;
  kinds: MediaKind[];
}

/**
 * `Artifact call media` without `kind`: each kind's source, or null when none is set up, and where to set one up. The
 * person's preference by kind is there too; an agent's answer (and the status section) also says what makes each kind
 * first ({@link MediaFirst}) and, when its app's profile says it has tools of its own, which (`app`).
 */
export type MediaOffers = Record<MediaKind, MediaKindOffer | null> & {
  setup: string;
  note?: string;
  prefer?: Record<MediaKind, MediaPrefer>;
  app?: MediaOwnApp;
  first?: Record<MediaKind, MediaFirst>;
};

// ---- usage ----------------------------------------------------------------------------------------------------------

/** What a media call is measured in: characters said, seconds of audio (and of video), pictures made, a video's pixels. */
export interface MediaUnits {
  chars?: number;
  seconds?: number;
  images?: number;
  /** A video call: the width times the height of each clip made, summed. */
  pixels?: number;
}

/** A media call's usage record: a `sample` record with its kind and units (never the text, the audio or the prompt). */
export type MediaUsageRecord = SampleUsageRecord & { kind: MediaKind; units?: MediaUnits };

/** One kind's calls and units over a period. */
export interface MediaUsageTotals {
  calls: number;
  chars: number;
  seconds: number;
  images: number;
  /** Video: frame pixels made (each clip's width times its height). */
  pixels?: number;
}

// ---- checks ---------------------------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= max;

/** Why `options` is unusable, or null. */
function optionsProblem(value: unknown): string | null {
  if (value === undefined) return null;
  if (!isRecord(value) || Object.values(value).some((group) => !isRecord(group))) return 'options: {"<source name>": {...}}, an object of objects.';
  if (JSON.stringify(value).length > 16_384) return 'options: at most 16 KB.';
  return null;
}

/** A file a request names: an upload of the artifact (`/_blob/<id>`) or an absolute path. */
export const MEDIA_BLOB_REF = /^\/_blob\/([0-9a-f]{32})$/;
const isFileRef = (value: unknown): value is string =>
  typeof value === 'string' && (MEDIA_BLOB_REF.test(value) || value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\'));

/**
 * Why a media request is unusable, or null: the kind, the required fields, the limits of one call. Says nothing of what
 * a source can do (that is {@link mediaUnsupported}'s).
 */
export function mediaRequestProblem(value: unknown): string | null {
  if (!isRecord(value)) return 'args: {kind, …}, an object.';
  const kind = value.kind;
  if (!isMediaKind(kind)) return `kind: one of ${MEDIA_KINDS.join(', ')}.`;
  const options = optionsProblem(value.options);
  if (options) return options;
  if (value.language !== undefined && !isText(value.language, 35)) return 'language: a language tag such as en or zh-CN.';
  if (kind === 'speech') {
    const lines = value.lines;
    if (!Array.isArray(lines) || !lines.length) return 'lines: [{text, say?}, …], at least one.';
    if (lines.length > MEDIA_MAX_LINES) return `lines: at most ${MEDIA_MAX_LINES} in one call.`;
    let total = 0;
    for (const [i, line] of lines.entries()) {
      if (!isRecord(line) || !isText(line.text, MEDIA_MAX_LINE_CHARS)) return `lines[${i}].text: the words, at most ${MEDIA_MAX_LINE_CHARS} characters.`;
      if (line.say !== undefined && !isText(line.say, MEDIA_MAX_LINE_CHARS)) return `lines[${i}].say: what the voice is sent, at most ${MEDIA_MAX_LINE_CHARS} characters.`;
      total += (typeof line.say === 'string' ? line.say : line.text).length;
    }
    if (total > MEDIA_MAX_SPEECH_CHARS) return `lines: at most ${MEDIA_MAX_SPEECH_CHARS} characters in one call (split them across calls).`;
    if (value.voice !== undefined && !isText(value.voice, 200)) return 'voice: the source\'s voice id.';
    if (value.instructions !== undefined && !isText(value.instructions, 2000)) return 'instructions: the manner, at most 2000 characters.';
    if (value.format !== undefined && value.format !== 'wav' && value.format !== 'mp3') return 'format: wav or mp3.';
    if (value.timestamps !== undefined && !['require', 'prefer', 'none'].includes(value.timestamps as string)) return 'timestamps: require, prefer or none.';
    return null;
  }
  if (kind === 'transcript') {
    if (!isFileRef(value.audio)) return 'audio: the recording, an upload of the artifact (/_blob/<id>) or an absolute path.';
    if (value.granularity !== undefined && value.granularity !== 'segment' && value.granularity !== 'word') return 'granularity: segment or word.';
    if (value.hints !== undefined) {
      if (!Array.isArray(value.hints) || value.hints.length > MEDIA_MAX_HINTS || value.hints.some((h) => !isText(h, 200))) return `hints: at most ${MEDIA_MAX_HINTS} names or terms.`;
    }
    return null;
  }
  if (kind === 'music' || kind === 'sfx' || kind === 'video') return mediaClipRequestProblem(value);
  if (!isText(value.prompt, MEDIA_MAX_PROMPT_CHARS)) return `prompt: what to draw, at most ${MEDIA_MAX_PROMPT_CHARS} characters.`;
  if (value.aspect !== undefined && !(typeof value.aspect === 'string' && /^\d{1,2}:\d{1,2}$/.test(value.aspect))) return 'aspect: width:height, such as 16:9.';
  if (value.size !== undefined) {
    const size = value.size;
    const side = (n: unknown): boolean => typeof n === 'number' && Number.isInteger(n) && n >= 16 && n <= 8192;
    if (!isRecord(size) || !side(size.w) || !side(size.h)) return 'size: {w, h}, whole pixels from 16 to 8192.';
  }
  if (value.count !== undefined && !(typeof value.count === 'number' && Number.isInteger(value.count) && value.count >= 1 && value.count <= MEDIA_MAX_IMAGES)) {
    return `count: 1 to ${MEDIA_MAX_IMAGES}.`;
  }
  if (value.references !== undefined) {
    if (!Array.isArray(value.references) || value.references.length > MEDIA_MAX_REFERENCES || value.references.some((r) => !isFileRef(r))) {
      return `references: at most ${MEDIA_MAX_REFERENCES} pictures, each an upload of the artifact (/_blob/<id>) or an absolute path.`;
    }
  }
  if (value.background !== undefined && value.background !== 'opaque' && value.background !== 'transparent') return 'background: opaque or transparent.';
  if (value.quality !== undefined && !['draft', 'standard', 'high'].includes(value.quality as string)) return 'quality: draft, standard or high.';
  return null;
}

/**
 * What a request requires that the source says it cannot do, or null: word times asked for with `require`, reference
 * pictures, a transparent background, more pictures than it makes. What a request only prefers is left to the source.
 */
export function mediaUnsupported(request: MediaRequest, description: MediaSourceDescription): string | null {
  if (!description.kinds.includes(request.kind)) return `${description.label} does not answer ${request.kind}.`;
  if (request.kind === 'speech') {
    if (request.timestamps === 'require' && description.speech?.timestamps !== true) {
      return `${description.label} gives no word times: ask with timestamps "prefer" (and line up with each line's start) or use another source.`;
    }
    return null;
  }
  if (request.kind === 'image') {
    if (request.references?.length && description.image?.references !== true) return `${description.label} does not take reference pictures.`;
    if (request.background === 'transparent' && description.image?.transparent !== true) return `${description.label} cannot make a transparent background.`;
    const most = description.image?.maxCount ?? 1;
    if ((request.count ?? 1) > most) return `${description.label} makes at most ${most} picture${most === 1 ? '' : 's'} a call.`;
  }
  if (request.kind === 'music' || request.kind === 'sfx' || request.kind === 'video') return mediaClipUnsupported(request, description);
  return null;
}

/** Characters a speech request sends (what is said, `say` over `text`). */
export const speechChars = (request: SpeechRequest): number => request.lines.reduce((sum, line) => sum + (line.say ?? line.text).length, 0);

/** Why a source entry is unusable, or null. */
export function mediaSourceProblem(value: unknown): string | null {
  if (!isRecord(value)) return 'a source is an object.';
  // A tool of a connector (media-tools.ts): its own fields first, then what every source has.
  if (value.tool !== undefined || value.preset !== undefined || value.map !== undefined) {
    const problem = mediaToolEntryProblem(value);
    if (problem) return problem;
  }
  const hasProvider = value.provider !== undefined;
  const hasCommand = value.command !== undefined;
  if (value.tool === undefined && !hasProvider && !hasCommand) return 'provider (a vendor the provider package knows), command (your own program) or tool (a tool of a connector), one of the three.';
  if (value.tool === undefined && hasProvider === hasCommand) return 'provider (a vendor the provider package knows) or command (your own program), one of the two.';
  if (hasProvider && !(typeof value.provider === 'string' && /^[a-z0-9][a-z0-9-]{0,40}$/.test(value.provider))) return 'provider: a vendor name such as elevenlabs.';
  if (hasCommand) {
    const command = value.command;
    if (!Array.isArray(command) || !command.length || command.length > 32 || command.some((part) => typeof part !== 'string' || !part || part.length > 4096 || /[\0\r\n]/.test(part))) {
      return 'command: the program and its arguments, a list of strings (no shell).';
    }
  }
  if (!Array.isArray(value.kinds) || !value.kinds.length || value.kinds.some((k) => !isMediaKind(k)) || new Set(value.kinds).size !== value.kinds.length) {
    return `kinds: the kinds it answers, some of ${MEDIA_KINDS.join(', ')}.`;
  }
  if (value.label !== undefined && (typeof value.label !== 'string' || value.label.length > 100)) return 'label: a short string.';
  if (value.apiKey !== undefined && (typeof value.apiKey !== 'string' || value.apiKey.length > 4096 || /[\r\n]/.test(value.apiKey))) return 'apiKey: one line of text.';
  if (value.baseUrl !== undefined) {
    if (typeof value.baseUrl !== 'string') return 'baseUrl: an http or https address.';
    try {
      const url = new URL(value.baseUrl);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'baseUrl: an http or https address.';
    } catch {
      return `baseUrl: ${value.baseUrl} is not an address.`;
    }
  }
  for (const kind of MEDIA_KINDS) {
    const settings = value[kind];
    if (settings === undefined) continue;
    if (!isRecord(settings) || JSON.stringify(settings).length > 16_384) return `${kind}: an object of its settings (model, voice, …).`;
    if (settings.model !== undefined && !isText(settings.model, 200)) return `${kind}.model: a model name.`;
    if (settings.voice !== undefined && !isText(settings.voice, 200)) return `${kind}.voice: a voice id.`;
    if (settings.models !== undefined) {
      const models = settings.models;
      if (!isRecord(models) || Object.entries(models).some(([tier, model]) => !['draft', 'standard', 'high'].includes(tier) || !isText(model, 200))) {
        return `${kind}.models: {draft?, standard?, high?}, model names.`;
      }
    }
  }
  if (value.options !== undefined && (!isRecord(value.options) || JSON.stringify(value.options).length > 16_384)) return 'options: an object.';
  // A video run may take longer than the others (each kind's run keeps to its own limit).
  if (value.timeoutMs !== undefined && !(typeof value.timeoutMs === 'number' && Number.isInteger(value.timeoutMs) && value.timeoutMs >= 1000 && value.timeoutMs <= MEDIA_VIDEO_RUN_TIMEOUT_MS)) {
    return `timeoutMs: from 1000 to ${MEDIA_VIDEO_RUN_TIMEOUT_MS}.`;
  }
  return null;
}

/** A source entry with only the known fields. */
export function cleanMediaSource(value: Record<string, unknown>): MediaSourceConfig {
  const out: MediaSourceConfig = { kinds: [...new Set(value.kinds as MediaKind[])] };
  if (typeof value.provider === 'string') out.provider = value.provider;
  if (Array.isArray(value.command)) out.command = [...(value.command as string[])];
  if (typeof value.label === 'string' && value.label.trim()) out.label = value.label.trim();
  if (typeof value.apiKey === 'string' && value.apiKey) out.apiKey = value.apiKey;
  if (typeof value.baseUrl === 'string' && value.baseUrl) out.baseUrl = value.baseUrl;
  for (const kind of MEDIA_KINDS) if (isRecord(value[kind])) out[kind] = { ...(value[kind] as MediaKindSettings) };
  if (isRecord(value.options)) out.options = { ...value.options };
  if (typeof value.timeoutMs === 'number') out.timeoutMs = value.timeoutMs;
  Object.assign(out, cleanMediaToolEntry(value));
  return out;
}

/** `models.json`'s `media` as read: unusable sources, defaults naming none and bad limits left out. */
export function mediaConfigOf(raw: unknown): MediaConfig {
  const sources: Record<string, MediaSourceConfig> = {};
  if (!isRecord(raw)) return { sources };
  if (isRecord(raw.sources)) {
    for (const [name, value] of Object.entries(raw.sources)) {
      if (MEDIA_SOURCE_NAME.test(name) && !mediaSourceProblem(value)) sources[name] = cleanMediaSource(value as Record<string, unknown>);
    }
  }
  const defaults: Partial<Record<MediaKind, string>> = {};
  if (isRecord(raw.default)) {
    for (const kind of MEDIA_KINDS) {
      const name = raw.default[kind];
      if (typeof name === 'string' && (sources[name]?.kinds.includes(kind) || mediaHarnessOf(name))) defaults[kind] = name;
    }
  }
  const limits: Partial<Record<MediaKind, number>> = {};
  if (isRecord(raw.limits)) {
    for (const kind of MEDIA_KINDS) {
      const n = raw.limits[kind];
      if (typeof n === 'number' && Number.isInteger(n) && n >= 0) limits[kind] = n;
    }
  }
  // Only what differs from the default is kept (`app` is what a kind without an entry has).
  const prefer: Partial<Record<MediaKind, MediaPrefer>> = {};
  if (isRecord(raw.prefer)) for (const kind of MEDIA_KINDS) if (raw.prefer[kind] === 'source') prefer[kind] = 'source';
  return {
    sources,
    ...(Object.keys(defaults).length ? { default: defaults } : {}),
    ...(Object.keys(limits).length ? { limits } : {}),
    ...(Object.keys(prefer).length ? { prefer } : {}),
  };
}

/**
 * What makes `kind` first for an agent ({@link MediaFirst}): the `media` action when the person pinned their source and
 * one answers the kind (`offered`); else the agent's own tool when its app's profile lists the kind (`own`); else a
 * tool of its own if it has one, which only the agent knows.
 */
export function mediaFirstOf(kind: MediaKind, prefer: MediaPrefer, own: readonly MediaKind[], offered: boolean): MediaFirst {
  if (prefer === 'source' && offered) return 'source';
  return own.includes(kind) ? 'app' : 'either';
}

/** Each kind's {@link MediaPrefer}, the default filled in. */
export function mediaPrefersOf(config: MediaConfig | undefined): Record<MediaKind, MediaPrefer> {
  return Object.fromEntries(MEDIA_KINDS.map((kind) => [kind, config?.prefer?.[kind] ?? MEDIA_DEFAULT_PREFER])) as Record<MediaKind, MediaPrefer>;
}

/** Each kind's calls per artifact per hour, the defaults filled in. */
export function mediaLimitsOf(config: MediaConfig | undefined): Record<MediaKind, number> {
  return Object.fromEntries(MEDIA_KINDS.map((kind) => [kind, config?.limits?.[kind] ?? MEDIA_KIND_DEFAULT_LIMITS[kind]])) as Record<MediaKind, number>;
}

/** A source's settings as a command is handed them: the entry without the key, the command, the label and the limits. */
export function mediaSettingsOf(config: MediaSourceConfig): MediaSourceSettings {
  const { apiKey: _key, command: _command, label: _label, kinds: _kinds, timeoutMs: _timeout, ...settings } = config;
  return settings;
}

/**
 * A request as one source is handed it: without `options`, and the request's groups for that source (by any of
 * `names`: its name in `models.json`, its provider's) merged, the later name winning. Other sources' groups are dropped.
 */
export function splitOptions(request: MediaRequest, names: readonly string[]): { request: MediaRequest; options: Record<string, unknown> } {
  const { options, ...rest } = request;
  const own: Record<string, unknown> = {};
  for (const name of names) if (options && isRecord(options[name])) Object.assign(own, options[name]);
  return { request: rest as MediaRequest, options: own };
}
