/**
 * Making a video that is over the upload limit small enough to store: what
 * the browser found out about it, the size and bitrate the first try aims
 * at, and how each later try aims smaller when the result is still too big.
 */

import { plainLabels, type MessageLabels } from '../messages.ts';

/** Largest video that can be stored where the host gives no limit of its own (20 MB); larger ones are shrunk first. */
export const MAX_VIDEO_BYTES = 20 * 1024 * 1024;

let limitBytes = MAX_VIDEO_BYTES;

/** Sets the largest video the host stores (its `assets.maxBytes`); left out, {@link MAX_VIDEO_BYTES}. */
export function setVideoLimit(bytes: number | undefined): void {
  limitBytes = bytes !== undefined && Number.isSafeInteger(bytes) && bytes > 0 ? bytes : MAX_VIDEO_BYTES;
}

/** The largest video the host stores, bytes: larger ones are shrunk first. */
export const videoLimit = (): number => limitBytes;

export type ShrinkCodec = 'avc' | 'vp9';

/** What reading a video in the worker found. */
export interface ShrinkProbe {
  width: number;
  height: number;
  /** Seconds. */
  duration: number;
  /** Frames a second; 0 when unknown. */
  fps: number;
  decodable: boolean;
  /** What this browser can write the picture as; null when nothing. */
  codec: ShrinkCodec | null;
  /** The largest short side the encoder took, when it refused the source's own. */
  largestShort?: number;
  /** The sound can be written along with the picture. */
  sound: boolean;
}

/** One size the picture is brought down to, with the bitrates it may have. */
export interface ShrinkStep {
  short: number;
  minBitrate: number;
  maxBitrate: number;
}

export interface ShrinkPlan {
  width: number;
  height: number;
  /** Picture bits a second. */
  bitrate: number;
  codec: ShrinkCodec;
  /** Set when the source is faster than {@link SHRINK_FPS}. */
  fps?: number;
  /** Index into {@link SHRINK_STEPS}. */
  step: number;
  withSound: boolean;
}

/** Why there is no plan at all. */
export type ShrinkRefusal = 'unreadable' | 'no-encoder' | 'too-long';

/**
 * How a shrink ended badly (or, for `sound-dropped`, ended without its sound).
 * `too-large`: the video could not be read or written here at all, so it is refused as over the limit.
 */
export type ShrinkFailure = 'too-large' | 'too-long' | 'too-big' | 'failed' | 'sound-dropped';

/** The size a shrunk video aims at under a limit of `limit` bytes, with room to spare. */
export const shrinkTarget = (limit: number): number => Math.floor(limit * 0.92);
/** The size the result aims at under {@link MAX_VIDEO_BYTES}. */
export const SHRINK_TARGET_BYTES = shrinkTarget(MAX_VIDEO_BYTES);
export const SHRINK_ATTEMPTS = 3;
export const SHRINK_SOUND_BITRATE = 132_000;
export const SHRINK_FPS = 30;

export const SHRINK_STEPS: readonly ShrinkStep[] = [
  { short: 1080, minBitrate: 4_000_000, maxBitrate: 6_000_000 },
  { short: 720, minBitrate: 2_000_000, maxBitrate: 4_000_000 },
  { short: 480, minBitrate: 1_000_000, maxBitrate: 2_000_000 },
];

const toEven = (value: number): number => Math.max(2, Math.round(value / 2) * 2);

/** The plan for `step` at `bitrate`: the picture scaled so its short side is the step's (never up). */
export function planAtStep(probe: ShrinkProbe, step: number, bitrate: number, withSound: boolean): ShrinkPlan {
  const short = Math.min(probe.width, probe.height);
  const scale = Math.min(1, (SHRINK_STEPS[step]?.short ?? short) / short);
  return {
    width: toEven(probe.width * scale),
    height: toEven(probe.height * scale),
    bitrate: Math.floor(bitrate),
    codec: probe.codec ?? 'avc',
    ...(probe.fps > SHRINK_FPS + 0.5 ? { fps: SHRINK_FPS } : {}),
    step,
    withSound,
  };
}

/**
 * The first try: the largest step no bigger than the source (and than the
 * encoder takes) whose lowest bitrate the byte budget pays for.
 */
export function firstShrinkPlan(probe: ShrinkProbe, target = SHRINK_TARGET_BYTES): ShrinkPlan | ShrinkRefusal {
  if (!probe.decodable || !(probe.width > 0 && probe.height > 0 && probe.duration > 0)) return 'unreadable';
  if (probe.codec === null) return 'no-encoder';
  const budget = (target * 8) / probe.duration;
  const short = Math.min(probe.width, probe.height);
  let from = 0;
  SHRINK_STEPS.forEach((step, index) => {
    if (step.short >= short) from = index;
  });
  if (probe.largestShort !== undefined) {
    const largest = probe.largestShort;
    from = Math.max(from, SHRINK_STEPS.findIndex((step) => step.short <= largest));
  }
  const step = SHRINK_STEPS.findIndex((candidate, index) => index >= from && budget >= candidate.minBitrate);
  if (step < 0) return 'too-long';
  const picture = probe.sound ? budget - SHRINK_SOUND_BITRATE : budget;
  return planAtStep(probe, step, Math.min(picture, SHRINK_STEPS[step]!.maxBitrate), probe.sound);
}

/**
 * The next try after `plan` came out at `bytes`: the bitrate scaled down by
 * how far over it was, else a smaller step, else the same without sound;
 * null when nothing smaller is left.
 */
export function smallerShrinkPlan(probe: ShrinkProbe, plan: ShrinkPlan, bytes: number, target = SHRINK_TARGET_BYTES): ShrinkPlan | null {
  const scaled = plan.bitrate * (target / bytes) * 0.95;
  const floor = (SHRINK_STEPS[plan.step]?.minBitrate ?? Infinity) - (plan.withSound ? SHRINK_SOUND_BITRATE : 0);
  if (scaled >= floor) return { ...plan, bitrate: Math.floor(scaled) };
  for (let step = plan.step + 1; step < SHRINK_STEPS.length; step++) {
    const { minBitrate, maxBitrate } = SHRINK_STEPS[step]!;
    const next = planAtStep(probe, step, Math.min(Math.max(scaled, minBitrate), maxBitrate), plan.withSound);
    if (next.height < plan.height) return next.fps === undefined && plan.fps !== undefined ? { ...next, fps: plan.fps } : next;
  }
  if (!plan.withSound) return null;
  return { ...plan, withSound: false, bitrate: Math.min(plan.bitrate, SHRINK_STEPS[plan.step]?.minBitrate ?? plan.bitrate) };
}

/** `avc1.64xxLL` / `avc1.4dxxLL` (High, Main) as `avc1.4200LL` (Baseline at the same level); others as they are. */
export function baselineCodec(codec: string): string {
  const match = /^avc1\.(64|4d)[0-9a-f]{2}([0-9a-f]{2})$/i.exec(codec);
  return match ? `avc1.4200${match[2]}` : codec;
}

/** Most bytes of sound copied into a shrunk video as it is (when it can't be written again). */
export const SOUND_COPY_MAX_BYTES = 2 * 32 * 1024 * 1024;

/** Whether a sound track of `bitrate` bits a second over `duration` seconds is small enough to copy as it is. */
export function soundCopyFits(bitrate: number, duration: number): boolean {
  if (!(bitrate > 0) || !(duration > 0)) return true;
  return (bitrate * duration) / 8 <= SOUND_COPY_MAX_BYTES;
}

/** Whether `userAgent` is a WebKit browser other than the Chromium ones (Safari, and every browser on iOS but those that say otherwise). */
export function isWebKitBrowser(userAgent: string): boolean {
  return /AppleWebKit/.test(userAgent) && !/Chrome\/|Chromium\/|Edg\//.test(userAgent);
}

/**
 * The encode queue to report for an encoder: what it says, or, while it has
 * not yet shown that it counts its queue, the frames it took and has not
 * given back.
 */
export function encoderQueueSize(reported: number, framesIn: number, chunksOut: number, counts: boolean): number {
  return counts ? reported : Math.max(reported, framesIn - chunksOut);
}

const limitMb = (): number => Math.round(limitBytes / (1024 * 1024));

/** The longest video that fits under `limit` at the smallest step's lowest bitrate, in words. */
export function longestFittingLength(limit: number, { uiText, uiFormat }: MessageLabels = plainLabels): string {
  const seconds = (shrinkTarget(limit) * 8) / SHRINK_STEPS[SHRINK_STEPS.length - 1]!.minBitrate;
  const halves = Math.floor(seconds / 30);
  if (halves < 2) return uiText('under a minute');
  if (halves < 3) return uiText('a minute');
  if (halves < 20) return halves === 5 ? uiText('two and a half minutes') : uiFormat`${halves / 2} minutes`;
  return uiFormat`${Math.floor(seconds / 60)} minutes`;
}

export function shrinkFailureMessage(failure: ShrinkFailure, words: MessageLabels = plainLabels): string {
  const { uiText, uiFormat } = words;
  const cap = limitMb();
  switch (failure) {
    case 'too-large':
      return uiFormat`Videos over ${cap} MB can\u2019t be added. Trim or compress this one first.`;
    case 'too-long':
      return uiFormat`This video is too long to fit in ${cap} MB. Trim it to about ${longestFittingLength(limitBytes, words)} or less.`;
    case 'too-big':
      return uiFormat`Couldn\u2019t get this video under ${cap} MB. Trim it first.`;
    case 'sound-dropped':
      return uiFormat`This video was shrunk to fit, but its sound couldn\u2019t be kept. To keep the sound, trim or compress the file to under ${cap} MB and use that file instead.`;
    case 'failed':
      return uiText('Couldn\u2019t shrink this video. Trim or compress it first.');
  }
}

/** What the shrink progress notice says. */
export const SHRINK_WORDS = {
  shrinking: 'Shrinking video…',
  retrying: 'Still too big, trying a smaller size…',
  placing: 'Adding the video…',
  waiting: 'Video ready. It’ll be added when you click out of the text box.',
  progressLabel: 'Shrinking video',
  limit: ({ uiFormat }: MessageLabels = plainLabels) => uiFormat`Videos can be up to ${limitMb()} MB.`,
  keepOpen: 'Keep this tab open until it’s done.',
  queued: (count: number, { uiText, uiFormat }: MessageLabels = plainLabels) =>
    count === 1 ? uiText('1 more video waiting.') : uiFormat`${count} more videos waiting.`,
  cancel: 'Cancel',
  encoderMissing: 'The video encoder could not be loaded.',
} as const;
