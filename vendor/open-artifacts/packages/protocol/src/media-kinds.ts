/**
 * The media kinds that make sound and moving pictures: music (`music`), a sound effect (`sfx`) and a video clip
 * (`video`). Each has a request, a result and what a source says it can do, in the shape of the first three kinds
 * (`media.ts`); this file holds what is theirs alone, so the shared contract only names them.
 *
 * Video is slow and dear: the `media` action always answers it as a background task, one run may take longer
 * ({@link MEDIA_VIDEO_RUN_TIMEOUT_MS}), and an artifact makes fewer an hour ({@link MEDIA_KIND_DEFAULT_LIMITS}).
 *
 * Imports only types from `media.ts` (it imports the values here). Platform neutral: no Node or DOM APIs.
 */

import type { MediaKind, MediaOptions, MediaSourceDescription } from './media.ts';

// ---- limits ---------------------------------------------------------------------------------------------------------

/** Clips one music or sound-effect call makes at most. */
export const MEDIA_MAX_CLIPS = 4;
/** Seconds one piece of music asks for at most. */
export const MEDIA_MAX_MUSIC_SECONDS = 600;
/** Seconds one sound effect asks for at most. */
export const MEDIA_MAX_SFX_SECONDS = 30;
/** Seconds one video clip asks for at most. */
export const MEDIA_MAX_VIDEO_SECONDS = 60;
/** Pictures a video call takes to follow at most (besides its first frame). */
export const MEDIA_MAX_VIDEO_REFERENCES = 4;
/** Characters of a music, sound-effect or video prompt at most. */
export const MEDIA_MAX_CLIP_PROMPT_CHARS = 4000;
/** How long one video run may take, ms: a clip is often minutes in a vendor's queue. */
export const MEDIA_VIDEO_RUN_TIMEOUT_MS = 1_800_000;

/**
 * Calls of one artifact per hour, by kind, when `models.json` says nothing (`0` there: no hourly cap). Video is the
 * dearest and the slowest, music the next.
 */
export const MEDIA_KIND_DEFAULT_LIMITS: Readonly<Record<MediaKind, number>> = Object.freeze({
  speech: 30,
  transcript: 30,
  image: 30,
  music: 10,
  sfx: 30,
  video: 4,
});

/** The kinds the `media` action answers as a background task at once (`{task, pending: true}`): video. */
export const MEDIA_BACKGROUND_KINDS: readonly MediaKind[] = Object.freeze(['video'] as MediaKind[]);

/** How long one run of `kind` may take at most, ms: `runMs` (the other kinds' limit) except for video. */
export const mediaRunLimitOf = (kind: MediaKind, runMs: number): number => (kind === 'video' ? Math.max(MEDIA_VIDEO_RUN_TIMEOUT_MS, runMs) : runMs);

// ---- requests and results -------------------------------------------------------------------------------------------

/** Music from a prompt: a bed under the words, a sting, a loopable cue. */
export interface MusicRequest {
  kind: 'music';
  /** The mood, the genre, the instruments, the tempo, how it moves (`calm piano, slow build, no drums`). */
  prompt: string;
  /** About how long, seconds; absent, the source's own length. A source makes the nearest length it can. */
  seconds?: number;
  /** `true`: no singing, refused (`unsupported`) by a source that cannot promise it; `false`: it may sing. */
  instrumental?: boolean;
  /** 1 to {@link MEDIA_MAX_CLIPS}; default 1: takes to choose from. */
  count?: number;
  options?: MediaOptions;
}

/** A sound effect from a prompt: a whoosh, a click, rain, a door. */
export interface SfxRequest {
  kind: 'sfx';
  /** What it sounds like (`a soft paper whoosh, left to right`). */
  prompt: string;
  /** About how long, seconds; absent, the source chooses. */
  seconds?: number;
  /** `true`: it loops without a seam (rain, a room tone); refused (`unsupported`) by a source that cannot. */
  loop?: boolean;
  /** 1 to {@link MEDIA_MAX_CLIPS}; default 1. */
  count?: number;
  options?: MediaOptions;
}

/** A video clip from a prompt, and from a picture it starts on or follows. */
export interface VideoRequest {
  kind: 'video';
  /** What happens, the shot and the camera (`slow push in on a paper boat, morning light`). */
  prompt: string;
  /** About how long, seconds; a source makes the nearest length it can. */
  seconds?: number;
  /** `16:9`, `9:16`, …; or {@link size}. A source makes the nearest it has. */
  aspect?: string;
  /** The pixels wanted; a source makes the nearest it has (its `resolutions`), at the nearest aspect. */
  size?: { w: number; h: number };
  /**
   * The picture the clip starts on (an upload of the artifact or an absolute path in the caller's workspace): refused
   * (`unsupported`) by a source that cannot start from one.
   */
  firstFrame?: string;
  /** Pictures to follow (a character, a product, a style), not to start on: refused by a source that takes none. */
  references?: string[];
  /**
   * `true`: with a sound track, refused by a source that makes none; `false`: silent where the source can leave the sound
   * out (else it comes with sound: the result's `audio` says, and the artifact can mute it).
   */
  audio?: boolean;
  /** Picks among the models the person set for the source (`draft` the cheapest); default `standard`. */
  quality?: 'draft' | 'standard' | 'high';
  options?: MediaOptions;
}

/** One clip of music or a sound effect: an upload of the artifact. */
export interface MediaClip {
  /** The clip's number, from 1. */
  n: number;
  /** `/_blob/<id>`. */
  ref: string;
  mime: string;
  /** Seconds, measured by the daemon (rounded up to a hundredth). */
  dur: number;
  bytes: number;
}

/** {@link MusicRequest}'s answer. A clip that failed is in `failed`; the others are kept all the same. */
export interface MusicResult {
  clips: MediaClip[];
  failed?: { n: number; code: string; message: string }[];
  model: string;
}

/** {@link SfxRequest}'s answer. */
export interface SfxResult {
  clips: MediaClip[];
  failed?: { n: number; code: string; message: string }[];
  model: string;
}

/** One video clip made: an upload of the artifact. */
export interface MediaVideo {
  /** `/_blob/<id>`. */
  ref: string;
  mime: string;
  /** Pixels and seconds, measured by the daemon (MP4 and QuickTime; else what the source said). */
  w: number;
  h: number;
  dur: number;
  bytes: number;
  /** It has a sound track (measured; absent when that could not be told). */
  audio?: boolean;
}

/** {@link VideoRequest}'s answer. */
export interface VideoResult {
  videos: MediaVideo[];
  model: string;
  /** The prompt as the source rewrote it, when it says. */
  revisedPrompt?: string;
}

// ---- what a source can do -------------------------------------------------------------------------------------------

/** The seconds a source makes, at least and at most. */
export interface MediaSecondsRange {
  min: number;
  max: number;
}

/** What a music source can do. */
export interface MediaMusicCaps {
  /** It can be asked for no singing (`instrumental: true`). */
  instrumental?: boolean;
  seconds?: MediaSecondsRange;
  /** Clips one call makes at most (default 1). */
  maxCount?: number;
  models?: string[];
}

/** What a sound-effect source can do. */
export interface MediaSfxCaps {
  /** It makes seamless loops (`loop: true`). */
  loop?: boolean;
  seconds?: MediaSecondsRange;
  /** Clips one call makes at most (default 1). */
  maxCount?: number;
  models?: string[];
}

/** What a video source can do. */
export interface MediaVideoCaps {
  aspects?: string[];
  /** The heights it makes (`480p`, `720p`, `1080p`). */
  resolutions?: string[];
  seconds?: MediaSecondsRange;
  /** It starts a clip on a given picture (`firstFrame`). */
  firstFrame?: boolean;
  /** It takes pictures to follow (`references`), at most {@link maxReferences}. */
  references?: boolean;
  maxReferences?: number;
  /** It makes a sound track. */
  audio?: boolean;
  /** It can leave the sound out (`audio: false`). */
  silent?: boolean;
  models?: string[];
}

// ---- checks ---------------------------------------------------------------------------------------------------------

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= max;
const BLOB_REF = /^\/_blob\/[0-9a-f]{32}$/;
const isFileRef = (value: unknown): value is string =>
  typeof value === 'string' && (BLOB_REF.test(value) || value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\'));
const seconds = (value: unknown, max: number): boolean => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= max;
const countOk = (value: unknown, max: number): boolean => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;

/** Why a music, sound-effect or video request is unusable, or null (the other kinds are `media.ts`'s). */
export function mediaClipRequestProblem(value: Record<string, unknown>): string | null {
  const kind = value.kind;
  const what = kind === 'music' ? 'the music' : kind === 'sfx' ? 'the sound' : 'the clip';
  if (!isText(value.prompt, MEDIA_MAX_CLIP_PROMPT_CHARS)) return `prompt: ${what}, at most ${MEDIA_MAX_CLIP_PROMPT_CHARS} characters.`;
  const most = kind === 'music' ? MEDIA_MAX_MUSIC_SECONDS : kind === 'sfx' ? MEDIA_MAX_SFX_SECONDS : MEDIA_MAX_VIDEO_SECONDS;
  if (value.seconds !== undefined && !seconds(value.seconds, most)) return `seconds: more than 0, at most ${most}.`;
  if (kind === 'music' || kind === 'sfx') {
    if (value.count !== undefined && !countOk(value.count, MEDIA_MAX_CLIPS)) return `count: 1 to ${MEDIA_MAX_CLIPS}.`;
    if (kind === 'music' && value.instrumental !== undefined && typeof value.instrumental !== 'boolean') return 'instrumental: true or false.';
    if (kind === 'sfx' && value.loop !== undefined && typeof value.loop !== 'boolean') return 'loop: true or false.';
    return null;
  }
  if (value.aspect !== undefined && !(typeof value.aspect === 'string' && /^\d{1,2}:\d{1,2}$/.test(value.aspect))) return 'aspect: width:height, such as 16:9.';
  if (value.size !== undefined) {
    const size = value.size;
    const side = (n: unknown): boolean => typeof n === 'number' && Number.isInteger(n) && n >= 16 && n <= 8192;
    if (!isRecord(size) || !side(size.w) || !side(size.h)) return 'size: {w, h}, whole pixels from 16 to 8192.';
  }
  if (value.firstFrame !== undefined && !isFileRef(value.firstFrame)) return 'firstFrame: the picture it starts on, an upload of the artifact (/_blob/<id>) or an absolute path.';
  if (value.references !== undefined) {
    if (!Array.isArray(value.references) || value.references.length > MEDIA_MAX_VIDEO_REFERENCES || value.references.some((r) => !isFileRef(r))) {
      return `references: at most ${MEDIA_MAX_VIDEO_REFERENCES} pictures, each an upload of the artifact (/_blob/<id>) or an absolute path.`;
    }
  }
  if (value.audio !== undefined && typeof value.audio !== 'boolean') return 'audio: true or false.';
  if (value.quality !== undefined && !['draft', 'standard', 'high'].includes(value.quality as string)) return 'quality: draft, standard or high.';
  return null;
}

/** The request a page or an editor may make: a video's pictures are the artifact's uploads, never a path. */
export function pageClipRequestProblem(request: MusicRequest | SfxRequest | VideoRequest): string | null {
  if (request.kind !== 'video') return null;
  if (request.firstFrame !== undefined && !BLOB_REF.test(request.firstFrame)) return 'firstFrame: an upload of the artifact (/_blob/<id>).';
  if (request.references?.some((r) => !BLOB_REF.test(r))) return 'references: uploads of the artifact (/_blob/<id>).';
  return null;
}

/**
 * What a music, sound-effect or video request requires that the source says it cannot do, or null: no singing, a loop,
 * more clips than it makes, a first frame, pictures to follow, a sound track. A length, an aspect, a size and a silent
 * clip are only wishes: the source makes the nearest it can.
 */
export function mediaClipUnsupported(request: MusicRequest | SfxRequest | VideoRequest, description: MediaSourceDescription): string | null {
  const label = description.label;
  if (request.kind === 'music') {
    if (request.instrumental === true && description.music?.instrumental !== true) return `${label} cannot promise music without singing.`;
    const most = description.music?.maxCount ?? 1;
    if ((request.count ?? 1) > most) return `${label} makes at most ${most} clip${most === 1 ? '' : 's'} a call.`;
    return null;
  }
  if (request.kind === 'sfx') {
    if (request.loop === true && description.sfx?.loop !== true) return `${label} does not make seamless loops.`;
    const most = description.sfx?.maxCount ?? 1;
    if ((request.count ?? 1) > most) return `${label} makes at most ${most} sound${most === 1 ? '' : 's'} a call.`;
    return null;
  }
  const caps = description.video;
  if (request.firstFrame !== undefined && caps?.firstFrame !== true) return `${label} cannot start a clip on a given picture: describe it in the prompt, or pass it as a reference if it takes them.`;
  if (request.references?.length) {
    if (caps?.references !== true) return `${label} does not take pictures to follow.`;
    const most = caps.maxReferences ?? 1;
    if (request.references.length > most) return `${label} takes at most ${most} picture${most === 1 ? '' : 's'} to follow.`;
  }
  if (request.audio === true && caps?.audio !== true) return `${label} makes clips without sound.`;
  return null;
}

/**
 * The record of a music, sound-effect or video file for its provenance: the prompt and how it was asked for (no
 * pictures' bytes, only their references).
 */
export function clipProvenanceRequest(request: MusicRequest | SfxRequest | VideoRequest): Record<string, unknown> {
  const asked: Record<string, unknown> = { prompt: request.prompt };
  if (request.seconds !== undefined) asked.seconds = request.seconds;
  if (request.kind === 'music' && request.instrumental !== undefined) asked.instrumental = request.instrumental;
  if (request.kind === 'sfx' && request.loop !== undefined) asked.loop = request.loop;
  if (request.kind === 'video') {
    for (const key of ['aspect', 'size', 'firstFrame', 'references', 'audio', 'quality'] as const) if (request[key] !== undefined) asked[key] = request[key];
  }
  return asked;
}
