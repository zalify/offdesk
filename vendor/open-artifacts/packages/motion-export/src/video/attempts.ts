import { canEncodeVideo } from 'mediabunny';
import { isAborted } from '../errors.ts';
import type { ExportDimensions } from '../types.ts';
import type { VideoFormat, VideoPlan } from './format.ts';

/** One set-up of the video encoder. Some hardware encoders break on one and work with another. */
export interface EncoderAttempt {
  latencyMode: 'quality' | 'realtime';
  /** H.264 Baseline profile, which more hardware encodes. */
  baseline?: true;
}

export interface EncoderAttemptOptions {
  latencyMode: 'quality' | 'realtime';
  fullCodecString?: string;
  bitrateMode: 'variable';
  hardwareAcceleration?: 'prefer-software';
}

export const FIRST_ATTEMPT: EncoderAttempt = { latencyMode: 'quality' };
export const BASELINE_ATTEMPT: EncoderAttempt = { latencyMode: 'quality', baseline: true };
export const REALTIME_ATTEMPT: EncoderAttempt = { latencyMode: 'realtime' };
export const ENCODER_ATTEMPTS: readonly EncoderAttempt[] = [FIRST_ATTEMPT, BASELINE_ATTEMPT, REALTIME_ATTEMPT];
/** The set-ups for a browser whose H.264 encoder takes Baseline only. */
export const BASELINE_REALTIME_ATTEMPT: EncoderAttempt = { latencyMode: 'realtime', baseline: true };
export const BASELINE_ONLY_ATTEMPTS: readonly EncoderAttempt[] = [BASELINE_ATTEMPT, BASELINE_REALTIME_ATTEMPT];

export const ENCODER_SUPPORT_TIMEOUT_MS = 2000;

/** The macroblocks a Baseline level allows a frame, and the level's code. */
const AVC_BASELINE_LEVELS: ReadonlyArray<readonly [number, string]> = [
  [1620, '1e'],
  [3600, '1f'],
  [5120, '20'],
  [8192, '28'],
  [8704, '2a'],
  [22080, '32'],
];

/** The H.264 level code a size needs. A level caps the frame's macroblocks and, through them, its longer side (the side
 * in macroblocks, squared, may be at most eight times the cap). `raised` when the longer side alone asks for a higher
 * level than the frame's area. */
export function avcLevelFor(size: ExportDimensions): { level: string; raised: boolean } {
  const across = Math.ceil(size.width / 16);
  const down = Math.ceil(size.height / 16);
  const codeFor = (macroblocks: number): string => AVC_BASELINE_LEVELS.find(([most]) => macroblocks <= most)?.[1] ?? '33';
  const byArea = codeFor(across * down);
  const level = codeFor(Math.max(across * down, Math.max(across, down) ** 2 / 8));
  return { level, raised: level !== byArea };
}

export function avcBaselineCodecString(size: ExportDimensions): string {
  return 'avc1.4200' + avcLevelFor(size).level;
}

/** The High profile codec string an H.264 video needs when its longer side raises the level; undefined otherwise, which
 * leaves the level to the encoder. */
export function avcHighCodecString(size: AttemptSize): string | undefined {
  if (size.format?.videoCodec !== 'avc') return undefined;
  const { level, raised } = avcLevelFor(size);
  return raised ? 'avc1.6400' + level : undefined;
}

/** A size, and the codec when it is known. */
export type AttemptSize = ExportDimensions & { format?: Pick<VideoFormat, 'videoCodec'> };

export function encoderAttemptOptions(attempt: EncoderAttempt, size: AttemptSize, preferSoftware: boolean): EncoderAttemptOptions {
  const fullCodecString = attempt.baseline === true ? avcBaselineCodecString(size) : avcHighCodecString(size);
  return {
    latencyMode: attempt.latencyMode,
    ...(fullCodecString !== undefined ? { fullCodecString } : {}),
    bitrateMode: 'variable',
    ...(preferSoftware ? { hardwareAcceleration: 'prefer-software' as const } : {}),
  };
}

/** The set-ups worth trying for a codec: Baseline is H.264's alone, and all there is when the encoder takes nothing else. */
export const attemptsFor = (plan: VideoPlan): EncoderAttempt[] =>
  plan.format.baselineOnly === true
    ? [...BASELINE_ONLY_ATTEMPTS]
    : ENCODER_ATTEMPTS.filter((attempt) => plan.format.videoCodec === 'avc' || attempt.baseline !== true);

/** What the encoder is asked about: a size, a bitrate and a codec. */
export type EncoderCheck = Pick<VideoPlan, 'width' | 'height' | 'videoBitrate'> & { format: Pick<VideoFormat, 'videoCodec'> };

/** Whether the browser says it encodes with that set-up; false when it does not say in time. */
export function supportsEncoderAttempt(plan: EncoderCheck, options: Partial<EncoderAttemptOptions>, signal: AbortSignal | undefined): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    if (isAborted(signal)) {
      resolve(false);
      return;
    }
    const settle = (supported: boolean): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', refuse);
      resolve(supported);
    };
    const refuse = (): void => settle(false);
    const timer = setTimeout(refuse, ENCODER_SUPPORT_TIMEOUT_MS);
    signal?.addEventListener('abort', refuse, { once: true });
    canEncodeVideo(plan.format.videoCodec, { width: plan.width, height: plan.height, bitrate: plan.videoBitrate, ...options }).then(settle, refuse);
  });
}

/**
 * What the encoder learned across exports in this page: the set-up that last put frames out is tried first, and after
 * a hardware encoder broke, later set-ups are tried in software.
 */
export interface EncoderMemory {
  preferred: EncoderAttempt;
  softwareOnRetry: boolean;
  /** The last video was made again because it came out short; the next one is not. */
  redidShort?: boolean;
  /** The last try, in software, made the last video: the next one starts with it. */
  keptSoftware?: boolean;
  /** An encoder once stopped part way in view: a quality Baseline set-up is tried strictly from then on. */
  pastStuck?: boolean;
}

/** The set-up a stopped encoder is followed by once more, and which then makes its frames strictly. */
export const isQualityBaseline = (attempt: EncoderAttempt): boolean => attempt.baseline === true && attempt.latencyMode === 'quality';

export const newEncoderMemory = (): EncoderMemory => ({ preferred: FIRST_ATTEMPT, softwareOnRetry: false });
