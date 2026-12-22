import { playSeconds } from '@openartifactsai/motion-core';
import type { PlaySeconds, ScoreData } from '@openartifactsai/motion-core';
import type { Footage } from './clips/footage.ts';
import { GainCache, gainKey } from './gain-cache.ts';
import { loudnessGain, measureIntegratedLoudness } from './loudness.ts';
import type { LoudnessMeasurement } from './loudness.ts';
import { createMasterBus, setNormalization } from './mixer.ts';
import { placeSpeech } from './narration/speech.ts';
import type { DecodedNarration, Speech, SpeechClip, SpeechHush } from './narration/speech.ts';
import { playScore } from './played-score.ts';
import type { PlayedScore } from './played-score.ts';
import { createScoreSession } from './session.ts';
import type { VoiceBus } from './synth/nodes.ts';
import { scheduleSound } from './synth/schedule.ts';
import type { FilmTimeline } from './timeline.ts';
import { heardFrom } from './window.ts';
import type { HeardSpan } from './window.ts';

/** Everything a film sounds: its score and its narration, both in play time, and its video clips' own sound. */
export interface FilmSound {
  readonly score: PlayedScore;
  readonly speech: Speech | null;
  readonly footage?: Footage | null;
}

/** A film's sound as recorded: the score and decoded narration in film time, and how film time is played. */
export interface FilmSoundInput {
  readonly score: ScoreData | null;
  readonly narration: DecodedNarration | null;
  readonly timeline: FilmTimeline;
  /** The video clips' sound, already on the play clock. */
  readonly footage?: Footage | null;
  /** Where the agent's narration is turned off. */
  readonly hush?: SpeechHush | null;
}

/** Places the score and the narration in play time. */
export function filmSound(input: FilmSoundInput): FilmSound {
  return { score: playScore(input.score, input.timeline), speech: placeSpeech(input.narration, input.timeline, input.hush ?? null), footage: input.footage ?? null };
}

/** Whether a film's sound has anything spoken or recorded over the score. */
export const hasVoices = (sound: FilmSound): boolean => sound.speech !== null || (sound.footage ?? null) !== null;

export interface FilmAudioRender extends LoudnessMeasurement {
  readonly buffer: AudioBuffer;
  /** Sounds scheduled. */
  readonly voices: number;
  /** Milliseconds the render took. */
  readonly ms: number;
  /** The score's loudness before normalization. */
  readonly lufsRaw: number;
  /** The normalization gain applied to the score. */
  readonly gain: number;
}

export interface RenderOptions {
  readonly sampleRate?: number;
  /** Seconds rendered past the film's end. */
  readonly tail?: number;
  /**
   * Stops the render: the pass under way goes silent and runs out at once, and the render rejects with the signal's
   * reason. A measure of the score is not stopped (its gain is kept for the score), only no longer waited for.
   */
  readonly signal?: AbortSignal;
  /** How far the render has come, from 0 to 1: told at each stop of a stretch, and 1 at the end. */
  readonly onProgress?: (fraction: number) => void;
}

export const DEFAULT_SAMPLE_RATE = 48000;
/** Rendered ahead of play time 0 and dropped, so a sound heard before its onset (a reverse swell) is whole. */
export const OFFLINE_PREROLL_SECONDS = 0.3;
/** Narration's loudness is measured on its first minute of takes. */
export const SPEECH_MEASURE_SECONDS = 60;
/** A normalization this close to unity is not worth a second render. */
const UNITY_TOLERANCE_DB = 0.5;
/** A score renders a stretch at a time: the context stops this often, in context seconds, for the next sounds. */
export const OFFLINE_RENDER_CHUNK_SECONDS = 2;
/** A chunked render that reaches no stop for this long is given up and the score rendered whole. */
export const OFFLINE_CHUNK_STALL_MS = 30_000;

function offlineContext(channels: number, frames: number, sampleRate: number): OfflineAudioContext {
  if (typeof OfflineAudioContext === 'undefined') throw new Error('This browser cannot render audio offline.');
  return new OfflineAudioContext(channels, frames, sampleRate);
}

/** What a chunked render uses of its context. */
export type ChunkedContext = Pick<OfflineAudioContext, 'currentTime' | 'length' | 'sampleRate' | 'createGain' | 'suspend' | 'resume' | 'startRendering'>;

/** Builds sound `index` on `bus`; false when nothing was built. */
export type ScheduleHeard = (bus: VoiceBus, index: number) => boolean;

/** What a chunked render tells as it goes, and what stops it. */
export interface ChunkWatch {
  /** Which send pair this sound uses in the session. */
  readonly route?: (index: number) => VoiceBus;
  /** At each stop, and at the start: the context time the render has reached. */
  readonly onStop?: (contextTime: number) => void;
  /** Once aborted, the render gives up at its next stop (null), scheduling nothing more. */
  readonly signal?: AbortSignal;
}

/** A finished render and the sounds scheduled for it. */
export interface RenderedPass {
  readonly rendered: AudioBuffer;
  readonly voices: number;
}

/** A stretch's own pair of sends into the session's, let go once its sounds have ended. */
interface StretchGains {
  readonly dry: GainNode;
  readonly reverb: GainNode;
  /** Its sources that have not ended. */
  sounding: number;
  /** Silent at the stop before: let go at the next. */
  quiet: boolean;
}

/** Every sound heard from play time 0 scheduled up front, then the whole render. */
async function renderWhole(context: OfflineAudioContext, route: (index: number) => VoiceBus, sounds: readonly HeardSpan[], schedule: ScheduleHeard): Promise<RenderedPass> {
  let voices = 0;
  for (const index of heardFrom(sounds, playSeconds(0))) if (schedule(route(index), index)) voices++;
  return { rendered: await context.startRendering(), voices };
}

/**
 * Renders the sounds a stretch at a time, so a long score never holds the nodes of all its sounds at once. The context
 * stops every {@link OFFLINE_RENDER_CHUNK_SECONDS}; at each stop the sounds heard from before the stop after next are
 * built on a fresh pair of gains, which count their sources, and a pair silent at two stops in a row is let go; the
 * last stretch takes every sound left. `sounds` come ordered by start, `contextTime` gives a play time's context time.
 * Null when the render must be done whole instead: a stop came more than half a stretch late, none came for
 * {@link OFFLINE_CHUNK_STALL_MS}, or sounds were left unscheduled at the end; and when `watch.signal` aborted.
 */
export function renderInChunks(
  context: ChunkedContext,
  bus: VoiceBus,
  sounds: readonly HeardSpan[],
  contextTime: (play: number) => number,
  schedule: ScheduleHeard,
  watch: ChunkWatch = {},
): Promise<RenderedPass | null> {
  const heard = heardFrom(sounds, playSeconds(0));
  const length = context.length / context.sampleRate;
  let stretches: StretchGains[] = [];
  let next = 0;
  let voices = 0;
  let stall: ReturnType<typeof setTimeout> | undefined;
  let giveUp = (): void => {};
  const gaveUp = new Promise<null>((resolve) => {
    giveUp = () => resolve(null);
  });

  const scheduleStretch = (from: number): void => {
    if (watch.signal?.aborted === true) {
      giveUp();
      return;
    }
    watch.onStop?.(from);
    if (context.currentTime > from + OFFLINE_RENDER_CHUNK_SECONDS / 2) throw new Error('the render stopped too late for the next sounds');
    clearTimeout(stall);
    stall = setTimeout(giveUp, OFFLINE_CHUNK_STALL_MS);
    for (const stretch of stretches) {
      if (!stretch.quiet) continue;
      stretch.dry.disconnect();
      stretch.reverb.disconnect();
    }
    stretches = stretches.filter((stretch) => !stretch.quiet);
    for (const stretch of stretches) stretch.quiet = stretch.sounding === 0;
    const until = from + 2 * OFFLINE_RENDER_CHUNK_SECONDS;
    const last = until >= length;
    // Music and effects can have different levels within the same stretch.
    const routes = new Map<VoiceBus, VoiceBus>();
    const sendTo = (target: VoiceBus): VoiceBus => {
      const existing = routes.get(target);
      if (existing) return existing;
      const stretch: StretchGains = { dry: context.createGain(), reverb: context.createGain(), sounding: 0, quiet: false };
      for (const name of ['dry', 'reverb'] as const) {
        target[name].channelCount = 2;
        target[name].channelCountMode = 'explicit';
        stretch[name].connect(target[name]);
      }
      stretches.push(stretch);
      const routed: VoiceBus = {
        ...target,
        dry: stretch.dry,
        reverb: stretch.reverb,
        track(source) {
          target.track(source);
          stretch.sounding++;
          source.addEventListener('ended', () => stretch.sounding--);
        },
      };
      routes.set(target, routed);
      return routed;
    };
    if (!watch.route) sendTo(bus);
    for (; next < heard.length; next++) {
      const index = heard[next];
      if (!last && contextTime(sounds[index].start) >= until) break;
      if (schedule(sendTo(watch.route?.(index) ?? bus), index)) voices++;
    }
    if (last) return;
    const stop = from + OFFLINE_RENDER_CHUNK_SECONDS;
    context
      .suspend(stop)
      .then(() => scheduleStretch(stop))
      .catch(giveUp)
      .then(() => context.resume())
      .catch(giveUp);
  };

  scheduleStretch(0);
  return Promise.race([context.startRendering().then((rendered) => (next < heard.length ? null : { rendered, voices })), gaveUp]).finally(() =>
    clearTimeout(stall),
  );
}

/** What stops one render pass, and what it tells of how far it has come (0 to 1). */
interface PassControl {
  /** Position of the first output sample in the film and how early the mix must begin. */
  readonly excerpt?: { from: number; before: number };
  readonly signal?: AbortSignal | undefined;
  readonly onProgress?: ((fraction: number) => void) | undefined;
}

async function renderPass(
  sound: FilmSound,
  renderSeconds: number,
  sampleRate: number,
  normalization: number,
  withSpeech: boolean,
  inChunks = true,
  control: PassControl = {},
): Promise<{ buffer: AudioBuffer; voices: number }> {
  const { signal, onProgress } = control;
  signal?.throwIfAborted();
  const from = control.excerpt?.from ?? 0;
  const before = control.excerpt?.before ?? 0;
  const prerollFrames = Math.round(sampleRate * (OFFLINE_PREROLL_SECONDS + before));
  const frames = Math.ceil(sampleRate * renderSeconds);
  const context = offlineContext(2, prerollFrames + frames, sampleRate);
  const output = context.createBuffer(2, frames, sampleRate);
  const master = createMasterBus(context);
  setNormalization(master, normalization);
  // Stopped: nothing is heard any more, so the rest of the pass renders at once.
  const silence = (): void => master.output.disconnect();
  signal?.addEventListener('abort', silence, { once: true });
  const session = createScoreSession(master, {
    master: sound.score.master,
    speech: withSpeech ? sound.speech : null,
    footage: withSpeech ? (sound.footage ?? null) : null,
    duration: sound.score.duration,
    origin: prerollFrames / sampleRate - from,
    rate: 1,
    band: sound.score.band ?? null,
    mix: sound.score.mix ?? null,
  });
  // The narration's takes are few and start up front; the score's sounds are scheduled by stretch where they can be.
  if (withSpeech && hasVoices(sound)) session.speak(playSeconds(Math.max(0, from - before)));
  const { sounds } = sound.score;
  const route = (index: number): VoiceBus => session.busFor(sounds[index]!.patch);
  const schedule: ScheduleHeard = (bus, index) => {
    const heard = sounds[index];
    return scheduleSound(bus, heard.patch, heard.sound, session.contextTime(heard.at));
  };
  const origin = prerollFrames / sampleRate;
  const onStop = onProgress === undefined ? undefined : (at: number): void => onProgress(Math.min(1, Math.max(0, (at - origin) / renderSeconds)));
  let pass: RenderedPass | null;
  try {
    pass =
      inChunks && sounds.length > 0 && typeof context.suspend === 'function'
        ? await renderInChunks(context, session.bus, sounds, session.contextTime, schedule, { onStop, signal, route })
        : await renderWhole(context, route, sounds, schedule);
  } finally {
    signal?.removeEventListener('abort', silence);
  }
  signal?.throwIfAborted();
  if (pass === null) {
    // This context may still be rendering: let it run out silent while the pass is done whole.
    silence();
    return renderPass(sound, renderSeconds, sampleRate, normalization, withSpeech, false, control);
  }
  for (let channel = 0; channel < 2; channel++) output.copyToChannel(pass.rendered.getChannelData(channel).subarray(prerollFrames), channel);
  onProgress?.(1);
  return { buffer: output, voices: pass.voices };
}

const gains = new GainCache();

/** The level for playback, including a recent estimate when moving an effect in the editor. */
export function knownScoreGain(score: PlayedScore, sampleRate = DEFAULT_SAMPLE_RATE): number | undefined {
  return exactGain(score, sampleRate) ?? gains.preview(score, sampleRate);
}

function exactGain(score: PlayedScore, sampleRate: number): number | undefined {
  return score.sounds.length === 0 || score.master.loudness === null ? 1 : gains.known(score, sampleRate);
}

/**
 * A first guess at a score's normalization gain, used until it is measured: for a score mostly of band notes whose
 * master names a loudness, from that loudness and its gain; otherwise none.
 */
export function guessScoreGain(score: PlayedScore): number | undefined {
  const loudness = score.master.loudness;
  if (loudness === undefined || loudness === null || !Number.isFinite(loudness)) return undefined;
  const band = score.sounds.filter((heard) => heard.patch.kind === 'band').length;
  if (band * 2 <= score.sounds.length) return undefined;
  return Math.pow(10, (7 + Math.min(0, loudness + 16) - Math.max(0, score.master.gain + 6)) / 20);
}

/** A score rendered alone at unity and measured: the gain that brings it to its loudness target, and the render. */
interface MeasuredScore {
  readonly gain: number;
  readonly raw: { readonly buffer: AudioBuffer; readonly voices: number; readonly measurement: LoudnessMeasurement };
  /** Seconds rendered. */
  readonly seconds: number;
}

/** A measure under way: its render, how far it has come (0 to 1), and who is told as it goes. */
interface Measuring {
  readonly done: Promise<MeasuredScore>;
  fraction: number;
  readonly watchers: Set<(fraction: number) => void>;
  readonly clients: Set<PlayedScore>;
}

/**
 * Measures under way, by content: a film opened and exported at once measures its score once, for the player and the
 * export together. A measure is let go when it ends.
 */
const measuring = new Map<string, Measuring>();

/**
 * Renders the score alone and measures it, or joins the measure of the same score already under way. A measure runs to
 * its end whoever stops waiting for it: its gain is kept for the score.
 */
function measureScore(score: PlayedScore, sampleRate: number, key: string | undefined): Measuring {
  const under = key === undefined ? undefined : measuring.get(key);
  if (under !== undefined) {
    under.clients.add(score);
    return under;
  }
  const clients = new Set([score]);
  const seconds = Math.max(0.1, score.duration);
  const watchers = new Set<(fraction: number) => void>();
  let entry: Measuring | null = null;
  const tell = (fraction: number): void => {
    if (entry !== null) entry.fraction = fraction;
    for (const watcher of watchers) watcher(fraction);
  };
  // The whole score is measured, whatever its mix: turning the music down leaves the effects as loud as they were.
  const { mix: _mix, ...whole } = score.gainBasis ?? score;
  const done = renderPass({ score: whole, speech: null }, seconds, sampleRate, 1, false, true, { onProgress: tell }).then((raw): MeasuredScore => {
    const measurement = measureIntegratedLoudness(raw.buffer);
    const gain = loudnessGain(measurement, score.master.loudness);
    if (Number.isFinite(measurement.lufs)) {
      for (const client of clients) gains.remember(client, sampleRate, key, gain);
    }
    return { gain, raw: { ...raw, measurement }, seconds };
  });
  entry = { done, fraction: 0, watchers, clients };
  if (key !== undefined) {
    measuring.set(key, entry);
    done
      .finally(() => {
        if (measuring.get(key) === entry) measuring.delete(key);
      })
      .catch(() => undefined);
  }
  return entry;
}

/** The promise's value, or the signal's reason as soon as it aborts. */
function unlessAborted<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return promise;
  return new Promise<T>((resolve, reject) => {
    const stop = (): void => reject(signal.reason);
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Renders the score alone, measures it, and gives the gain that brings it to its loudness target. */
export async function measureScoreGain(score: PlayedScore, sampleRate = DEFAULT_SAMPLE_RATE): Promise<number> {
  const known = exactGain(score, sampleRate);
  if (known !== undefined) return known;
  const key = gainKey(score, sampleRate);
  const kept = gains.reuse(score, sampleRate, key);
  if (kept !== undefined) return kept;
  return (await measureScore(score, sampleRate, key).done).gain;
}

/**
 * The whole film's sound, for export: the score normalized to its loudness target, with the narration on top. When the
 * score's gain is not known yet, the score is rendered and measured first (or the measure under way is waited for):
 * two renders, each half of the progress told.
 */
export async function renderFilmAudio(sound: FilmSound, options: RenderOptions = {}): Promise<FilmAudioRender> {
  const { signal, onProgress } = options;
  signal?.throwIfAborted();
  const sampleRate = options.sampleRate ?? DEFAULT_SAMPLE_RATE;
  const renderSeconds = Math.max(0.1, sound.score.duration + (options.tail ?? 0));
  const startedAt = performance.now();
  const known = exactGain(sound.score, sampleRate);
  const key = known === undefined ? gainKey(sound.score, sampleRate) : undefined;
  const gainBefore = known ?? gains.reuse(sound.score, sampleRate, key);
  if (gainBefore !== undefined) {
    const pass = await renderPass(sound, renderSeconds, sampleRate, gainBefore, true, true, { signal, onProgress });
    const measurement = measureIntegratedLoudness(pass.buffer);
    return {
      buffer: pass.buffer,
      voices: pass.voices,
      ms: performance.now() - startedAt,
      lufsRaw: measurement.lufs - 20 * Math.log10(gainBefore),
      gain: gainBefore,
      ...measurement,
    };
  }
  const measure = measureScore(sound.score, sampleRate, key);
  const firstHalf = (fraction: number): void => onProgress?.(fraction / 2);
  firstHalf(measure.fraction);
  measure.watchers.add(firstHalf);
  let measured: MeasuredScore;
  try {
    measured = await unlessAborted(measure.done, signal);
  } finally {
    measure.watchers.delete(firstHalf);
  }
  const { gain, raw } = measured;
  // The score alone at unity is the film's sound when nothing is said over it and the gain is near enough to unity.
  const final =
    !hasVoices(sound) && !sound.score.gainBasis && sound.score.mix === undefined && Math.abs(20 * Math.log10(gain)) < UNITY_TOLERANCE_DB && measured.seconds === renderSeconds
      ? raw
      : await renderPass(sound, renderSeconds, sampleRate, gain, true, true, { signal, onProgress: (fraction) => onProgress?.(0.5 + fraction / 2) });
  onProgress?.(1);
  const measurement = final === raw ? raw.measurement : measureIntegratedLoudness(final.buffer);
  return {
    buffer: final.buffer,
    voices: final.voices,
    ms: performance.now() - startedAt,
    lufsRaw: raw.measurement.lufs,
    gain,
    ...measurement,
  };
}

/** Short ramps prevent clicks at a scene cut. Leave the middle of a short scene at full level. */
export function taperExcerpt(samples: Float32Array, rate: number): void {
  const attack = Math.min(samples.length, Math.round(0.02 * rate));
  const release = Math.round(Math.min(samples.length / 3, 0.3 * rate));
  for (let i = 0; i < attack; i++) samples[i] *= i / attack;
  const end = samples.length - 1;
  for (let i = 0; i < release; i++) samples[end - i] *= i / release;
}

/**
 * A scene shares the full mix's loudness and clock. Start early enough for reverb and
 * for each note already playing at the cut, then discard that lead-in sample accurately.
 * Long video and voice takes seek directly to the start of the lead-in.
 */
export async function mixExcerpt(sound: FilmSound, range: { from: number; to: number }, options: RenderOptions = {}): Promise<AudioBuffer> {
  const { from, to } = range;
  if (!(from >= 0 && to > from && Number.isFinite(to))) throw new RangeError('Invalid sound interval');
  const { signal, onProgress } = options;
  signal?.throwIfAborted();
  const leadIn = from - 4;
  const selected = sound.score.sounds.filter((note) => note.start < to && note.end > leadIn);
  const gain = selected.length ? await unlessAborted(measureScoreGain(sound.score, 12000), signal) : 1;
  signal?.throwIfAborted();
  const earliest = selected.reduce((at, note) => Math.min(at, note.at, note.start), leadIn);
  const before = from - Math.max(0, Math.floor(earliest));
  const { buffer } = await renderPass(
    { ...sound, score: { ...sound.score, sounds: selected } },
    to - from,
    options.sampleRate ?? DEFAULT_SAMPLE_RATE,
    gain,
    true,
    true,
    { signal, onProgress, excerpt: { from, before } },
  );
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) taperExcerpt(buffer.getChannelData(channel), buffer.sampleRate);
  onProgress?.(1);
  return buffer;
}

/** The score alone at unity, at a low rate, for drawing its wave: nothing is normalized or said over it. */
export async function renderScoreAlone(score: PlayedScore, sampleRate = 8000, signal?: AbortSignal): Promise<AudioBuffer> {
  const pass = await renderPass({ score, speech: null }, Math.max(0.1, score.duration), sampleRate, 1, false, true, { signal });
  return pass.buffer;
}

/** Lays takes end to end, up to the first minute, as narration's loudness is measured on them. */
export function speechForMeasure(takes: Iterable<AudioBuffer>): { clips: SpeechClip[]; duration: PlaySeconds } {
  const clips: SpeechClip[] = [];
  let duration = 0;
  for (const buffer of takes) {
    if (duration >= SPEECH_MEASURE_SECONDS) break;
    clips.push({ at: playSeconds(duration), buffer });
    duration += buffer.duration;
  }
  return { clips, duration: playSeconds(duration) };
}

/** The gain that brings narration's takes, played through the mix, to `targetLufs`. */
export async function measureSpeechGain(takes: Iterable<AudioBuffer>, targetLufs: number, sampleRate = DEFAULT_SAMPLE_RATE): Promise<number> {
  const { clips, duration } = speechForMeasure(takes);
  if (clips.length === 0) return 1;
  const master = { gain: 0, fadeOut: 0 };
  const render = await renderFilmAudio(
    { score: { sounds: [], master, duration }, speech: { clips, gain: 1, duck: [] } },
    { sampleRate },
  );
  return loudnessGain(render, targetLufs);
}
