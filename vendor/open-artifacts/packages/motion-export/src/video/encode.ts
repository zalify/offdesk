import { EncoderFailure, EncoderSilentError, exportAbortError, isAborted } from '../errors.ts';
import { trackEncodeTry } from '../visibility.ts';
import { BASELINE_ATTEMPT, FIRST_ATTEMPT, attemptsFor, encoderAttemptOptions, isQualityBaseline, supportsEncoderAttempt } from './attempts.ts';
import { encodeVideoAttempt } from './encode-attempt.ts';
import type { VideoAttemptResult, VideoEncodeOptions } from './encode-attempt.ts';

export interface EncodedVideo extends VideoAttemptResult {
  ms: number;
}

/**
 * One more try in software after every set-up broke: only when allowed, when a broken set-up is followed by the
 * next, for H.264, and when the encoder put out nothing at all.
 */
const softwareLastTryApplies = (options: VideoEncodeOptions, error: Error): boolean =>
  options.lastInSoftware === true &&
  options.nextOnBreak === true &&
  options.plan.format.videoCodec === 'avc' &&
  error instanceof EncoderSilentError &&
  error.cause === undefined;

const describeCause = (cause: unknown): string => (cause instanceof Error ? cause.name : typeof cause);

/** What a browser's encoder says when it stops part way through. */
const STOPPED_PART_WAY = 'Encoding task did not complete';

/** Makes the video, trying the encoder set-ups in turn while one breaks without putting frames out. */
export async function encodeVideo(options: VideoEncodeOptions): Promise<EncodedVideo> {
  const { plan, signal, memory } = options;
  const startedAt = performance.now();
  const attempts = attemptsFor(plan);
  const start = Math.max(0, attempts.indexOf(memory.preferred));
  // The set-ups in the order they are tried; one may be tried once more.
  const order = attempts.map((_attempt, index) => attempts[(start + index) % attempts.length] ?? FIRST_ATTEMPT);
  let firstError: Error | undefined;
  let triedSoftware = false;
  // A last try in software that worked is where the next video starts; once it fails, the set-ups go round again.
  let keptSoftware = options.keepSoftware === true && memory.keptSoftware === true;
  for (let index = 0; ; index++) {
    const lastTry = keptSoftware || index === order.length;
    const attempt = lastTry ? BASELINE_ATTEMPT : order[index] ?? FIRST_ATTEMPT;
    const softwareRetry = !lastTry && memory.softwareOnRetry && attempt !== FIRST_ATTEMPT && (attempt.baseline === true || plan.format.videoCodec !== 'avc');
    const preferSoftware = lastTry || (softwareRetry && (await supportsEncoderAttempt(plan, encoderAttemptOptions(attempt, plan, true), signal)));
    if (isAborted(signal)) throw exportAbortError();
    triedSoftware ||= softwareRetry;
    if (softwareRetry) options.onProgress?.({ done: 0, total: plan.frames, phase: 'frames' });
    let triedHidden = false;
    try {
      let seenHidden = (): boolean => false;
      const result = await trackEncodeTry(
        options.onTry,
        signal,
        (hidden, reordered) => {
          seenHidden = () => hidden.seen();
          return encodeVideoAttempt(options, { attempt, preferSoftware, retried: index > 0, hidden, reordered });
        },
        options.page,
      ).catch((error: unknown) => {
        triedHidden = seenHidden();
        if (lastTry && options.keepSoftware === true && (isAborted(signal) || seenHidden())) memory.keptSoftware = true;
        throw error;
      });
      if (lastTry) memory.keptSoftware = options.keepSoftware === true;
      return { ...result, ms: performance.now() - startedAt };
    } catch (error) {
      const broke = error instanceof EncoderFailure;
      if (!broke && !(error instanceof EncoderSilentError)) throw error;
      if (keptSoftware) {
        keptSoftware = false;
        memory.keptSoftware = false;
        triedSoftware = true;
        index = -1;
        options.onProgress?.({ done: 0, total: plan.frames, phase: 'frames' });
        continue;
      }
      firstError ??= broke ? error.failure : error;
      // The first time an encoder stops part way in view, a quality Baseline set-up gets one more, strict, try.
      if (broke && memory.pastStuck !== true && error.failure.message === STOPPED_PART_WAY && !triedHidden) {
        memory.pastStuck = true;
        if (!lastTry && isQualityBaseline(attempt)) order.splice(index + 1, 0, attempt);
      }
      const another =
        index + 1 < order.length ||
        (index + 1 === order.length &&
          !triedSoftware &&
          softwareLastTryApplies(options, firstError) &&
          (await supportsEncoderAttempt(plan, encoderAttemptOptions(BASELINE_ATTEMPT, plan, true), signal)));
      memory.softwareOnRetry ||= broke && !lastTry;
      if (!another || isAborted(signal)) memory.preferred = FIRST_ATTEMPT;
      if (isAborted(signal)) throw exportAbortError();
      const cause = broke ? error.failure : error.cause;
      console.info(
        'video export: the encoder ' +
          (cause === undefined ? 'put out nothing' : `broke (${describeCause(cause)})${broke ? '' : ' before it put anything out'}`) +
          ` with ${JSON.stringify(attempt)}${preferSoftware ? ', in software' : ''}` +
          (another ? '; trying the next set-up' : `; giving up with the first try’s ${firstError.name}`),
      );
      if (!another) throw firstError;
      options.onProgress?.({ done: 0, total: plan.frames, phase: 'frames' });
    } finally {
      if (lastTry) memory.preferred = FIRST_ATTEMPT;
    }
  }
}
