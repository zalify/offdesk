/**
 * Media on a site (`OA_MEDIA`). A page's or an editor's `media` is made in the viewer's browser: by the site's Shell
 * with the viewer's own key (the vendor is called from the app origin, the key never leaving that window), or by the
 * site's own source, a host plugin's `media` hook, which the site pays for and limits. Either way the files come back
 * to the browser as bytes ({@link MediaMade}) and are stored as the artifact's uploads through the server that holds
 * it, by someone who may edit it: a page's through its frame (`FRAME_SITE_MEDIA_ROUTES`), an editor's through its type
 * server (`_api/assets`, then `_api/media/keep`). {@link siteMediaResult} turns what was made into the call's answer,
 * the same on both, and says what provenance to keep.
 *
 * A site's server never calls a vendor with a viewer's key, and a plugin never sees one.
 *
 * Video is not made on a site ({@link SITE_MEDIA_VIDEO_REASON}): a clip takes minutes, a browser tab that closes in
 * the meantime loses a result that was paid for, and a site's server keeps no task running that long.
 */

import { audioSeconds, mediaContentType, mediaExtension, mediaMetadata } from './media-measure.ts';
import type { MediaClip, MusicRequest, MusicResult, SfxRequest, SfxResult } from './media-kinds.ts';
import {
  MEDIA_KINDS,
  MEDIA_MAX_REFERENCE_BYTES,
  MEDIA_MAX_TRANSCRIPT_BYTES,
  mediaProvenanceFor,
  speechChars,
  type ImageRequest,
  type ImageResult,
  type MediaCommandFile,
  type MediaCommandResult,
  type MediaImage,
  type MediaKind,
  type MediaKindState,
  type MediaProvenance,
  type MediaRequest,
  type MediaResult,
  type MediaSourceDescription,
  type MediaStreamEvent,
  type MediaUnits,
  type MediaWord,
  type SpeechClip,
  type SpeechRequest,
  type SpeechResult,
  type TranscriptRequest,
  type TranscriptResult,
} from './media.ts';

// ---- what a site says ----------------------------------------------------------------------------------------------

/** `OA_MEDIA`: `viewer-key` (the default), viewers make media with their own keys; `off`, they do not. */
export type SiteMediaMode = 'viewer-key' | 'off';

/**
 * `ShellCloud.media`: how pages and editors make media on this site. Absent: not at all (`OA_MEDIA=off` with no plugin
 * that makes media, or a host that predates it).
 */
export interface SiteMediaConfig {
  /** Viewers make media with their own keys, kept in their browser (`OA_MEDIA=viewer-key`). */
  viewerKey: boolean;
  /** The origins a viewer may give a source as its address (`OA_MEDIA_ENDPOINTS`); absent: any https origin. */
  endpoints?: string[];
  /**
   * The site's own source (a host plugin's `media` hook): it makes these kinds, at the site's cost, before any key of
   * a viewer's. Its description is what a source's `describe` says (`remote` is always true).
   */
  site?: MediaSourceDescription;
}

/** What a viewer may not do on a site, word for word (`not_granted`): make media into an artifact they cannot edit. */
export const SITE_MEDIA_EDITORS_ONLY = 'Only people who can edit this artifact can make media for it here.';

/**
 * Why video is not made on a site, word for word (`unsupported`, and the kind's reason in `limits()` and Settings):
 * a viewer's browser would wait minutes for it, and a site's request cannot wait that long.
 */
export const SITE_MEDIA_VIDEO_REASON =
  'Video is not made on a site: a clip takes minutes, a browser tab closed meanwhile would lose a clip already paid for, and the site keeps no task running that long.';

/** What to do instead ({@link SITE_MEDIA_VIDEO_REASON}'s fix). */
export const SITE_MEDIA_VIDEO_FIX =
  "Have the artifact's agent make the clip on a computer: an artifact published with Link brings it here when it syncs.";

/**
 * A kind's state in a site's Settings (`media.list`): also whether no site makes it at all (video), whatever source is
 * set; then `reason` is {@link SITE_MEDIA_VIDEO_REASON} and nothing is set up for it there.
 */
export interface SiteMediaKindState extends MediaKindState {
  notOnSite?: true;
}

/** What a kind no source on this site makes says (`no_source`'s fix). */
export const SITE_MEDIA_SETUP = 'Add a source for it in Settings → Models on this site (your own key, kept in this browser).';

// ---- what was made ---------------------------------------------------------------------------------------------------

/** A file a source made, as its bytes: in a browser there is no folder for it. */
export interface MediaMadeFile extends Omit<MediaCommandFile, 'path'> {
  mime: string;
  bytes: Uint8Array;
}

/** What a source made for one call, before anything is stored: a command's `result`, its files as bytes. */
export interface MediaMade extends Omit<MediaCommandResult, 'files'> {
  files: MediaMadeFile[];
}

/** Who made it, as provenance records it: the source as lists name it, its name in the viewer's sources. */
export interface SiteMediaMaker {
  /** As lists show it (`OpenAI`, the site's plugin label). */
  label: string;
  /** Its name in the viewer's sources (`openai`), or `site` for the site's own. */
  name: string;
}

/** The name {@link SiteMediaMaker.name} gives the site's own source. */
export const SITE_MEDIA_SOURCE_NAME = 'site';

/** A file handed to a source with a call (a transcript's recording, a picture's references). */
export interface SiteMediaInput {
  /** The name the request gives it (`audio`, `reference-1`). */
  name: string;
  mime: string;
  bytes: Uint8Array;
}

/**
 * The uploads a request names, by the name a source is handed them under: a transcript's `audio`, a picture's
 * `references` (`reference-1`, …). Read from the request's fields, whatever its kind.
 */
export function mediaInputRefs(request: MediaRequest): Array<{ name: string; ref: string }> {
  const fields = request as unknown as { audio?: unknown; references?: unknown };
  const out: Array<{ name: string; ref: string }> = [];
  if (typeof fields.audio === 'string') out.push({ name: 'audio', ref: fields.audio });
  if (Array.isArray(fields.references)) fields.references.forEach((ref, i) => typeof ref === 'string' && out.push({ name: `reference-${i + 1}`, ref }));
  return out;
}

/** Why the files read for a request cannot be handed to a source (a recording that is not one, a file too large), or null. */
export function siteMediaInputProblem(request: MediaRequest, inputs: readonly SiteMediaInput[]): string | null {
  for (const input of inputs) {
    if (input.name === 'audio') {
      if (!input.mime.startsWith('audio/') && !input.mime.startsWith('video/')) return `audio: the upload is ${input.mime || 'of no type'}, not a recording.`;
      if (input.bytes.length > MEDIA_MAX_TRANSCRIPT_BYTES) return `audio: the recording is ${input.bytes.length} bytes, more than ${MEDIA_MAX_TRANSCRIPT_BYTES >> 20} MiB (${MEDIA_MAX_TRANSCRIPT_BYTES} bytes).`;
    } else if (input.name.startsWith('reference-')) {
      if (!input.mime.startsWith('image/')) return `references: ${input.name} is ${input.mime || 'of no type'}, not a picture.`;
      if (input.bytes.length > MEDIA_MAX_REFERENCE_BYTES) return `references: ${input.name} is more than ${MEDIA_MAX_REFERENCE_BYTES / 1e6} MB.`;
    }
  }
  const named = mediaInputRefs(request);
  return named.every((n) => inputs.some((input) => input.name === n.name)) ? null : 'An upload the request names could not be read.';
}

/**
 * The request as a source that can only prefer some of it is handed it (as on a computer): word times it does not give
 * become none, a format or an aspect it does not offer is left to it, word-level transcripts become segments.
 */
export function siteMediaDegrade(request: MediaRequest, description: MediaSourceDescription): MediaRequest {
  if (request.kind === 'speech') {
    const out: SpeechRequest = { ...request };
    if (out.timestamps === 'prefer' && description.speech?.timestamps !== true) out.timestamps = 'none';
    if (out.format && description.speech?.formats?.length && !description.speech.formats.includes(out.format)) delete out.format;
    if (out.instructions && description.speech?.instructions === false) delete out.instructions;
    return out;
  }
  if (request.kind === 'transcript') {
    const out: TranscriptRequest = { ...request };
    if (out.granularity === 'word' && description.transcript?.words !== true) out.granularity = 'segment';
    return out;
  }
  if (request.kind === 'image') {
    const out: ImageRequest = { ...request };
    if (out.aspect && description.image?.aspects?.length && !description.image.aspects.includes(out.aspect)) delete out.aspect;
    return out;
  }
  return request;
}

/** The request as a source is handed it: each upload it names replaced by the input's name ({@link mediaInputRefs}). */
export function namedMediaRequest(request: MediaRequest): MediaRequest {
  const fields = request as unknown as { audio?: unknown; references?: unknown };
  const named: Record<string, unknown> = { ...request };
  if (typeof fields.audio === 'string') named.audio = 'audio';
  if (Array.isArray(fields.references)) named.references = fields.references.map((_, i) => `reference-${i + 1}`);
  return named as unknown as MediaRequest;
}

// ---- the answer ------------------------------------------------------------------------------------------------------

/** What {@link siteMediaResult} is given. */
export interface SiteMediaShape {
  request: MediaRequest;
  made: MediaMade;
  by: SiteMediaMaker;
  /** Who asked. */
  caller: 'page' | 'editor';
  /** ISO time the records carry. */
  at: string;
  /** The recording a transcript was made from (its seconds). */
  audio?: SiteMediaInput;
  /** Stores one file as an upload of the artifact: its reference (`/_blob/<id>`). */
  store(file: { bytes: Uint8Array; mime: string; name: string }): Promise<string>;
}

/** The answer of a call, and the provenance to keep for each file it stored. */
export interface SiteMediaAnswer {
  result: MediaResult;
  provenance: Array<{ ref: string; record: MediaProvenance }>;
}

/** A failure of what was made, with the code the call ends with. */
export class SiteMediaFailure extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** A file made, checked to be of the family asked for, and measured (what the source says is used only when it cannot be). */
function measured(file: MediaMadeFile, want: 'audio' | 'image', label: string): { mime: string; bytes: Uint8Array; dur?: number; w?: number; h?: number } {
  if (!isRecord(file) || !(file.bytes instanceof Uint8Array) || !file.bytes.length) throw new SiteMediaFailure('upstream_error', `${label} answered an empty file.`);
  const mime = mediaContentType(file.bytes, typeof file.mime === 'string' ? file.mime : '');
  if (!mime.startsWith(`${want}/`)) throw new SiteMediaFailure('upstream_error', `${label} made ${mime || 'a file of no type'} where ${want === 'audio' ? 'audio' : 'a picture'} was asked for.`);
  const size = mediaMetadata(file.bytes, mime);
  return {
    mime,
    bytes: file.bytes,
    ...(size.dur !== undefined ? { dur: size.dur } : typeof file.dur === 'number' && file.dur >= 0 ? { dur: file.dur } : {}),
    ...(size.w !== undefined ? { w: size.w } : typeof file.w === 'number' ? { w: file.w } : {}),
    ...(size.h !== undefined ? { h: size.h } : typeof file.h === 'number' ? { h: file.h } : {}),
  };
}

type Shaper = (input: SiteMediaShape, model: string, keep: (ref: string, made: { voice?: string; line?: number }) => void) => Promise<MediaResult>;

async function speech({ request, made, by, store }: SiteMediaShape, model: string, keep: (ref: string, made: { voice?: string; line?: number }) => void): Promise<SpeechResult> {
  const asked = request as SpeechRequest;
  const clips: SpeechClip[] = [];
  for (const file of made.files) {
    const out = measured(file, 'audio', by.label);
    const n = typeof file.n === 'number' && Number.isInteger(file.n) && file.n >= 1 && file.n <= asked.lines.length ? file.n : clips.length + 1;
    const ref = await store({ bytes: out.bytes, mime: out.mime, name: `line-${String(n).padStart(3, '0')}.${mediaExtension(out.mime)}` });
    const words = Array.isArray(file.words) && asked.timestamps !== 'none' ? file.words.filter((w: MediaWord) => isRecord(w) && typeof w.text === 'string' && typeof w.start === 'number' && typeof w.end === 'number') : undefined;
    clips.push({ n, ref, mime: out.mime, dur: out.dur ?? 0, bytes: out.bytes.length, ...(words?.length ? { words } : {}) });
    keep(ref, { line: n, ...(typeof made.voice === 'string' && made.voice ? { voice: made.voice } : {}) });
  }
  clips.sort((a, b) => a.n - b.n);
  const failed = Array.isArray(made.failed)
    ? made.failed.filter((f) => isRecord(f) && typeof f.n === 'number').map((f) => ({ n: f.n, code: String(f.code ?? 'upstream_error').slice(0, 40), message: String(f.message ?? '').slice(0, 500) }))
    : [];
  if (!clips.length) throw new SiteMediaFailure('upstream_error', failed[0]?.message ? `${by.label}: ${failed[0].message}` : `${by.label} made no audio.`);
  const out: SpeechResult = { clips, model, voice: typeof made.voice === 'string' ? made.voice : (asked.voice ?? '') };
  if (failed.length) out.failed = failed;
  return out;
}

async function transcript({ request, made, audio }: SiteMediaShape, model: string): Promise<TranscriptResult> {
  const asked = request as TranscriptRequest;
  const text = typeof made.text === 'string' ? made.text : '';
  const dur = audio ? (audioSeconds(audio.bytes, audio.mime) ?? undefined) : undefined;
  let segments = Array.isArray(made.segments) ? made.segments.filter((s) => isRecord(s) && typeof s.text === 'string' && typeof s.start === 'number' && typeof s.end === 'number') : [];
  if (!segments.length && text.trim()) segments = [{ start: 0, end: dur ?? 0, text: text.trim() }];
  if (asked.granularity !== 'word') segments = segments.map(({ words: _words, ...rest }) => rest);
  return { text, segments, model, ...(typeof made.language === 'string' ? { language: made.language } : {}), ...(dur !== undefined ? { dur } : {}) };
}

async function image({ made, by, store }: SiteMediaShape, model: string, keep: (ref: string, made: { voice?: string; line?: number }) => void): Promise<ImageResult> {
  const images: MediaImage[] = [];
  for (const [i, file] of made.files.entries()) {
    const out = measured(file, 'image', by.label);
    const ref = await store({ bytes: out.bytes, mime: out.mime, name: `image-${i + 1}.${mediaExtension(out.mime)}` });
    images.push({ ref, mime: out.mime, w: out.w ?? 0, h: out.h ?? 0, bytes: out.bytes.length });
    keep(ref, {});
  }
  if (!images.length) throw new SiteMediaFailure('upstream_error', `${by.label} made no picture.`);
  return { images, model, ...(typeof made.revisedPrompt === 'string' && made.revisedPrompt ? { revisedPrompt: made.revisedPrompt.slice(0, 4000) } : {}) };
}

/**
 * Music and sound effects: each clip checked to be audio, measured from its own bytes (as on a computer), stored as
 * `music-<n>` or `sound-<n>`; a clip that failed is in `failed`, the others kept.
 */
async function clips({ request, made, by, store }: SiteMediaShape, model: string, keep: (ref: string, made: { voice?: string; line?: number }) => void): Promise<MusicResult | SfxResult> {
  const asked = request as MusicRequest | SfxRequest;
  const count = asked.count ?? 1;
  const stem = asked.kind === 'music' ? 'music' : 'sound';
  const out: MediaClip[] = [];
  const taken = (n: number): boolean => out.some((c) => c.n === n);
  // A file's own number when it is one asked for and not yet used; else the lowest number still free.
  const free = (): number => {
    let n = 1;
    while (taken(n)) n++;
    return n;
  };
  for (const file of made.files) {
    const measuredFile = measured(file, 'audio', by.label);
    const n = typeof file.n === 'number' && Number.isInteger(file.n) && file.n >= 1 && file.n <= count && !taken(file.n) ? file.n : free();
    const ref = await store({ bytes: measuredFile.bytes, mime: measuredFile.mime, name: `${stem}-${n}.${mediaExtension(measuredFile.mime)}` });
    out.push({ n, ref, mime: measuredFile.mime, dur: measuredFile.dur ?? 0, bytes: measuredFile.bytes.length });
    keep(ref, {});
  }
  out.sort((a, b) => a.n - b.n);
  const failed = Array.isArray(made.failed)
    ? made.failed.filter((f) => isRecord(f) && typeof f.n === 'number').map((f) => ({ n: f.n, code: String(f.code ?? 'upstream_error').slice(0, 40), message: String(f.message ?? '').slice(0, 500) }))
    : [];
  if (!out.length) throw new SiteMediaFailure('upstream_error', failed[0]?.message ? `${by.label}: ${failed[0].message}` : `${by.label} made no ${stem}.`);
  return { clips: out, model, ...(failed.length ? { failed } : {}) };
}

/** How each kind's answer is made from what a source made. A kind without one is not made on a site (video). */
const SHAPES: Partial<Record<MediaKind, Shaper>> = { speech, transcript, image, music: clips, sfx: clips };

/** The kinds a site can answer ({@link SHAPES}), in the order lists show them. */
export const SITE_MEDIA_KINDS: readonly MediaKind[] = Object.freeze(MEDIA_KINDS.filter((kind) => !!SHAPES[kind]));

/** Why a kind is not made on a site, or null. */
export function siteMediaKindProblem(kind: MediaKind): string | null {
  if (SHAPES[kind]) return null;
  if (kind === 'video') return SITE_MEDIA_VIDEO_REASON;
  return `${kind} is not made on a site yet: make it on a computer, where the artifact's agent or your own sources can.`;
}

/** What to do about a kind a site does not make ({@link siteMediaKindProblem}), or undefined. */
export function siteMediaKindFix(kind: MediaKind): string | undefined {
  if (SHAPES[kind]) return undefined;
  return kind === 'video' ? SITE_MEDIA_VIDEO_FIX : "Make it on a computer, where the artifact's agent or your own sources can.";
}

/**
 * The call's answer from what a source made: each file checked, measured and stored (`store`), in the shape the
 * kind's answer has on a computer; and the provenance record of each file stored, for the caller to keep. Rejects with
 * a {@link SiteMediaFailure} when nothing usable was made.
 */
export async function siteMediaResult(input: SiteMediaShape): Promise<SiteMediaAnswer> {
  const shape = SHAPES[input.request.kind];
  if (!shape) throw new SiteMediaFailure('unsupported', siteMediaKindProblem(input.request.kind)!);
  if (!isRecord(input.made) || !Array.isArray(input.made.files)) throw new SiteMediaFailure('upstream_error', `${input.by.label} answered something that is not a result.`);
  const model = typeof input.made.model === 'string' && input.made.model ? input.made.model.slice(0, 120) : input.by.label;
  const provenance: SiteMediaAnswer['provenance'] = [];
  const keep = (ref: string, made: { voice?: string; line?: number }): void => {
    if (input.request.kind === 'transcript') return;
    provenance.push({ ref, record: mediaProvenanceFor(input.request as Exclude<MediaRequest, TranscriptRequest>, { source: input.by.label, name: input.by.name, model, ...made }, input.caller, input.at) });
  };
  const result = await shape(input, model, keep);
  return { result, provenance };
}

/**
 * What a call is counted in (as on a computer): characters said and seconds made, seconds heard, pictures made,
 * seconds of music or sound made.
 */
export function siteMediaUnits(request: MediaRequest, result: MediaResult): MediaUnits {
  if (request.kind === 'speech') {
    const clips = (result as SpeechResult).clips ?? [];
    const said = new Set(clips.map((c) => c.n));
    return { chars: speechChars({ ...request, lines: request.lines.filter((_, i) => said.has(i + 1)) }), seconds: Math.round(clips.reduce((sum, c) => sum + c.dur, 0) * 100) / 100 };
  }
  if (request.kind === 'transcript') {
    const dur = (result as TranscriptResult).dur;
    return dur !== undefined ? { seconds: dur } : {};
  }
  if (request.kind === 'music' || request.kind === 'sfx') {
    const made = (result as Partial<MusicResult>).clips;
    return Array.isArray(made) ? { seconds: Math.round(made.reduce((sum, c) => sum + c.dur, 0) * 100) / 100 } : {};
  }
  const images = (result as Partial<ImageResult>).images;
  return Array.isArray(images) ? { images: images.length } : {};
}

// ---- the routes ------------------------------------------------------------------------------------------------------

/**
 * A page's frame on a site, for what its outer Shell made: `store` (`POST ?type=<mime>&name=`, the file's bytes) keeps
 * one file as an upload and answers `{result: {url, id, contentType, sizeBytes}}`; `keep` (`POST`
 * {@link SiteMediaKeepRequest}) keeps the provenance of the files a call stored. Both only for a viewer who edits the
 * artifact, where the site makes media.
 */
export const FRAME_SITE_MEDIA_ROUTES = Object.freeze({
  store: '/api/frame/media/store',
  keep: '/api/frame/media/keep',
} as const);

/** `POST …/media/keep`: the records of the files one call stored (each checked, its `by` and `maker` set by the server). */
export interface SiteMediaKeepRequest {
  records: Array<{ ref: string; record: MediaProvenance }>;
}

/**
 * The site's own source (a host plugin's `media` hook), on the app origin, for a signed-in person who edits the
 * artifact: `POST` {@link SiteMediaMakeRequest} answers {@link SiteMediaMakeResponse} (or `{error}`); `GET
 * ?artifact=<id>` answers {@link SiteMediaHourResponse}.
 */
export const SITE_MEDIA_ROUTE = '/api/open-artifacts.media.site';

const BASE64_CHUNK = 0x8000;

/** Bytes as base64 (in Node and in a web page alike), for {@link SiteMediaWireFile.data}. */
export function siteMediaBase64(bytes: Uint8Array): string {
  const node = (globalThis as { Buffer?: { from(data: Uint8Array): { toString(encoding: 'base64'): string } } }).Buffer;
  if (node) return node.from(bytes).toString('base64');
  let binary = '';
  for (let i = 0; i < bytes.length; i += BASE64_CHUNK) binary += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK));
  return btoa(binary);
}

/** The bytes of {@link SiteMediaWireFile.data} (characters outside the alphabet are left out). */
export function siteMediaBytes(text: string): Uint8Array {
  const node = (globalThis as { Buffer?: { from(data: string, encoding: 'base64'): Uint8Array } }).Buffer;
  if (node) return new Uint8Array(node.from(text, 'base64'));
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
  const binary = atob(clean + '='.repeat((4 - (clean.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** A file as JSON carries it. */
export interface SiteMediaWireFile {
  name?: string;
  mime: string;
  /** base64 */
  data: string;
  n?: number;
  words?: MediaWord[];
  dur?: number;
  w?: number;
  h?: number;
}

/** `POST` {@link SITE_MEDIA_ROUTE}. */
export interface SiteMediaMakeRequest {
  artifact: string;
  request: MediaRequest;
  /** The uploads the request names ({@link mediaInputRefs}), read by the browser. */
  inputs?: SiteMediaWireFile[];
}

/** Its answer. */
export interface SiteMediaMakeResponse {
  made: Omit<MediaMade, 'files'> & { files: SiteMediaWireFile[] };
}

/** `GET` {@link SITE_MEDIA_ROUTE}: this hour's calls of the artifact by kind, and the limit (0: none). */
export interface SiteMediaHourResponse {
  hour: Partial<Record<MediaKind, { calls: number; limit: number }>>;
}

// ---- between the inner shell and the Shell --------------------------------------------------------------------------

/**
 * One event of a page's `media_call` the Shell runs (`media_ev`). A `call` gets `wait` while the person is asked,
 * `progress`, then `made` (the inner shell stores the files through its frame and answers the page) or `error`;
 * `limits` and `cancel` get one `result` (or `error`).
 */
export type SiteMediaEvent =
  | Extract<MediaStreamEvent, { t: 'wait' } | { t: 'progress' } | { t: 'error' }>
  | { t: 'made'; made: MediaMade; by: SiteMediaMaker }
  | { t: 'result'; value: unknown };
