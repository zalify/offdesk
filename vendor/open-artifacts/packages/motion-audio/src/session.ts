import { BAND_TRACK_KINDS, playSeconds } from '@openartifactsai/motion-core';
import type { BandTrack, PlaySeconds, ScoreMaster, ScoreMix } from '@openartifactsai/motion-core';
import { createBandMix } from './band-mix.ts';
import type { BandMix } from './band-mix.ts';
import type { BandPlan } from './band-plan.ts';
import { fadeLevel, masterGain } from './mixer.ts';
import type { MasterBus } from './mixer.ts';
import type { Footage } from './clips/footage.ts';
import { lowerOf } from './clips/footage.ts';
import { sampleEnvelope } from './narration/duck.ts';
import type { DuckPoint } from './narration/duck.ts';
import type { Speech } from './narration/speech.ts';
import { noiseBuffer } from './synth/noise.ts';
import type { BandInputs, VoiceBus } from './synth/nodes.ts';
import type { ResolvedPatch } from './synth/presets.ts';
import { contextTimeOf, playTimeAt } from './window.ts';
import { stretchChannels } from './clips/stretch.ts';

const stretched = new WeakMap<AudioBuffer, Map<number, AudioBuffer>>();

/** `buffer` played `rate` times as fast at its own pitch: a copy, made once for each rate. */
function atOwnPitch(context: BaseAudioContext, buffer: AudioBuffer, rate: number): AudioBuffer {
  if (rate === 1) return buffer;
  let byRate = stretched.get(buffer);
  if (byRate === undefined) {
    byRate = new Map();
    stretched.set(buffer, byRate);
  }
  const known = byRate.get(rate);
  if (known !== undefined) return known;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  const played = stretchChannels(channels, rate, buffer.sampleRate);
  const copy = context.createBuffer(buffer.numberOfChannels, Math.max(1, played[0]?.length ?? 0), buffer.sampleRate);
  played.forEach((samples, index) => copy.getChannelData(index).set(samples));
  byRate.set(rate, copy);
  return copy;
}

/** One pass of playback on a master bus: the score's sends and the narration, from one origin at one rate. */
export interface ScoreSession {
  readonly bus: VoiceBus;
  /** The bus a sound of this patch plays into: the music's or the effects', each at its level of the score's mix. */
  busFor(patch: ResolvedPatch): VoiceBus;
  /** The context time play time 0 stands at. */
  readonly origin: number;
  readonly rate: number;
  contextTime(play: number): number;
  /** Starts the narration's takes and the score's duck from play time `from`. */
  speak(from: PlaySeconds): void;
  /** Fades everything out over a few milliseconds and stops every source. */
  stop(): void;
}

export interface SessionOptions {
  readonly master: ScoreMaster;
  readonly speech: Speech | null;
  /** The video clips' own sound, played with the narration. */
  readonly footage?: Footage | null;
  readonly duration: PlaySeconds;
  readonly origin: number;
  readonly rate: number;
  /** The band's plan, when the score has a band. */
  readonly band?: BandPlan | null;
  /** The play time this pass starts from (0 when left out). */
  readonly from?: PlaySeconds;
  /** The levels the music and the effects play at; left out, both play in full. */
  readonly mix?: ScoreMix | null;
}

/** Whether a patch plays the score's effects (an effect, or the `fx` and `air` tracks) rather than its music. */
export const isEffectsPatch = (patch: ResolvedPatch): boolean =>
  patch.kind === 'fx' || (patch.kind === 'band' && BAND_TRACK_KINDS[patch.track] === 'fx');

/**
 * Under narration or a clip's sound a score sinks further the louder it is mastered: each point of the duck is lowered
 * by up to the master loudness above -16 LUFS (counted to at most -6), the more so the deeper that point already ducks.
 */
export function deeperDuck(points: readonly DuckPoint[], loudness: number | null | undefined): DuckPoint[] {
  const louder = Math.max(0, Math.min(-6, loudness ?? -16) + 16);
  if (louder === 0) return [...points];
  return points.map((point) => ({ t: point.t, v: point.v * Math.pow(10, (-louder * Math.min(1, (1 - point.v) * 4)) / 20) }));
}

const SPEECH_FADE_SECONDS = 0.02;
const SPEECH_TAIL_SECONDS = 0.03;
const STOP_FADE_SECONDS = 0.03;
const DUCK_RECOVERY_SECONDS = 0.5;
const DISCONNECT_DELAY_MS = 120;

export function createScoreSession(masterBus: MasterBus, options: SessionOptions): ScoreSession {
  const { context } = masterBus;
  const { origin, rate, duration, speech } = options;
  const footage = options.footage ?? null;
  const contextTime = (play: number): number => contextTimeOf(play, origin, rate);
  const level = masterGain(options.master.gain);
  const fadeOut = Math.max(0, Math.min(duration, options.master.fadeOut));
  const endTime = contextTime(duration);

  const dry = context.createGain();
  dry.gain.value = level;
  if (duration > 0 && fadeOut > 0) {
    const now = playTimeAt(context.currentTime, origin, rate);
    const fadeStart = duration - fadeOut;
    if (now <= fadeStart) {
      dry.gain.setValueAtTime(level, contextTime(fadeStart));
      dry.gain.linearRampToValueAtTime(0, endTime);
    } else if (now < duration) {
      dry.gain.setValueAtTime(fadeLevel(level, fadeOut, duration, now), context.currentTime);
      dry.gain.linearRampToValueAtTime(0, endTime);
    } else {
      dry.gain.value = 0;
    }
  }
  dry.connect(masterBus.input);

  const reverb = context.createGain();
  reverb.gain.value = level;
  reverb.connect(masterBus.reverbInput);
  if (duration > 0 && fadeOut > 0) {
    reverb.gain.setValueAtTime(level, Math.max(context.currentTime, contextTime(duration - fadeOut)));
    reverb.gain.linearRampToValueAtTime(0, Math.max(context.currentTime, endTime));
  }

  const band: BandMix | null =
    options.band === undefined || options.band === null
      ? null
      : createBandMix(context, masterBus.band, {
          plan: options.band,
          master: options.master,
          duration,
          origin,
          rate,
          from: options.from ?? playSeconds(0),
        });

  const sources = new Set<AudioScheduledSourceNode>();
  const bus: VoiceBus = {
    context,
    dry,
    reverb,
    noise: noiseBuffer(context),
    ...(band === null ? {} : { band: band.inputs }),
    track(source) {
      sources.add(source);
      source.onended = () => sources.delete(source);
    },
  };

  // A part of the mix under 1 gets a bus of its own: the same rooms and tracks, each through a gain at its level.
  const levelled = (level: number): VoiceBus => {
    const through = (target: AudioNode): GainNode => {
      const gain = context.createGain();
      gain.gain.value = level;
      gain.connect(target);
      return gain;
    };
    const inputs = new Map<BandTrack, AudioNode | null>();
    const bandInputs: BandInputs | null =
      band === null
        ? null
        : {
            input(track) {
              if (!inputs.has(track)) {
                const target = band.inputs.input(track);
                inputs.set(track, target === null ? null : through(target));
              }
              return inputs.get(track) ?? null;
            },
          };
    return { ...bus, dry: through(dry), reverb: through(reverb), ...(bandInputs === null ? {} : { band: bandInputs }) };
  };
  const mix = options.mix ?? null;
  const musicBus = mix === null || mix.music >= 1 ? bus : levelled(Math.max(0, mix.music));
  const effectsBus = mix === null || mix.effects >= 1 ? bus : levelled(Math.max(0, mix.effects));
  const busFor = (patch: ResolvedPatch): VoiceBus => (isEffectsPatch(patch) ? effectsBus : musicBus);

  const speechGain = speech === null ? null : context.createGain();
  if (speechGain !== null) {
    speechGain.gain.value = 0;
    speechGain.connect(masterBus.speech);
  }
  const footageGain = footage === null ? null : context.createGain();
  if (footageGain !== null) {
    footageGain.gain.value = 0;
    footageGain.connect(masterBus.speech);
  }
  // Recorded takes play on their own; the rest of the footage dips where a take speaks.
  const underTakes = footageGain === null || footage?.under === undefined ? null : context.createGain();
  underTakes?.connect(footageGain!);
  // Under narration and footage at once the score sits at the lower of the two levels, the deeper for a loud master.
  const ducked = deeperDuck(lowerOf(speech?.duck ?? [], footage?.duck ?? []), options.master.loudness);
  const duck = masterBus.duck.gain;

  return {
    bus,
    busFor,
    origin,
    rate,
    contextTime,
    speak(from) {
      const now = context.currentTime;
      if ((speech === null || speechGain === null) && (footage === null || footageGain === null)) {
        duck.cancelScheduledValues(now);
        duck.setValueAtTime(1, now);
        return;
      }
      const start = Math.max(now, contextTime(from));
      if (footage !== null && footageGain !== null) {
        footageGain.gain.setValueAtTime(0, start);
        footageGain.gain.linearRampToValueAtTime(1, start + SPEECH_FADE_SECONDS);
        if (endTime - SPEECH_TAIL_SECONDS > start + SPEECH_FADE_SECONDS) {
          footageGain.gain.setValueAtTime(1, endTime - SPEECH_TAIL_SECONDS);
          footageGain.gain.linearRampToValueAtTime(0, endTime);
        }
        if (underTakes !== null && footage.under !== undefined) {
          underTakes.gain.cancelScheduledValues(now);
          underTakes.gain.setValueAtTime(sampleEnvelope(footage.under, from), now);
          for (const point of footage.under) if (point.t > from) underTakes.gain.linearRampToValueAtTime(point.v, contextTime(point.t));
        }
        for (const piece of footage.pieces) {
          // Each piece is already cut to its stretch of play time; it starts part way in when playback starts inside it.
          const offset = Math.max(0, from - piece.at);
          if (offset >= piece.buffer.duration) continue;
          const level = context.createGain();
          level.gain.value = piece.gain;
          level.connect(piece.take === true || underTakes === null ? footageGain : underTakes);
          const source = context.createBufferSource();
          source.buffer = atOwnPitch(context, piece.buffer, rate);
          source.connect(level);
          bus.track(source);
          source.addEventListener('ended', () => level.disconnect());
          source.start(Math.max(now, contextTime(piece.at + offset)), offset / rate);
        }
      }
      const level = sampleEnvelope(ducked, from);
      duck.cancelScheduledValues(now);
      duck.setValueAtTime(level, now);
      duck.setValueAtTime(level, start);
      for (const point of ducked) if (point.t > from) duck.linearRampToValueAtTime(point.v, contextTime(point.t));
      if (speech === null || speechGain === null) return;
      speechGain.gain.setValueAtTime(0, start);
      speechGain.gain.linearRampToValueAtTime(speech.gain, start + SPEECH_FADE_SECONDS);
      if (endTime - SPEECH_TAIL_SECONDS > start + SPEECH_FADE_SECONDS) {
        speechGain.gain.setValueAtTime(speech.gain, endTime - SPEECH_TAIL_SECONDS);
        speechGain.gain.linearRampToValueAtTime(0, endTime);
      }
      for (const clip of speech.clips) {
        const offset = Math.max(0, from - clip.at);
        if (offset >= clip.buffer.duration) continue;
        const source = context.createBufferSource();
        source.buffer = atOwnPitch(context, clip.buffer, rate);
        source.connect(speechGain);
        bus.track(source);
        source.start(Math.max(now, contextTime(clip.at + offset)), offset / rate);
      }
    },
    stop() {
      const now = context.currentTime;
      try {
        const tail = Math.max(0, Math.min(1, (endTime - now) / SPEECH_TAIL_SECONDS));
        if (speechGain !== null && speech !== null) {
          speechGain.gain.cancelScheduledValues(now);
          speechGain.gain.setValueAtTime(speech.gain * tail, now);
          speechGain.gain.linearRampToValueAtTime(0, now + STOP_FADE_SECONDS);
        }
        if (footageGain !== null) {
          footageGain.gain.cancelScheduledValues(now);
          footageGain.gain.setValueAtTime(footageGain.gain.value * tail, now);
          footageGain.gain.linearRampToValueAtTime(0, now + STOP_FADE_SECONDS);
        }
        if (speechGain !== null || footageGain !== null) {
          duck.cancelScheduledValues(now);
          duck.setValueAtTime(sampleEnvelope(ducked, playTimeAt(now, origin, rate)), now);
          duck.linearRampToValueAtTime(1, now + DUCK_RECOVERY_SECONDS);
        }
        dry.gain.cancelScheduledValues(now);
        dry.gain.setValueAtTime(dry.gain.value, now);
        dry.gain.linearRampToValueAtTime(0, now + STOP_FADE_SECONDS);
        reverb.gain.cancelScheduledValues(now);
        reverb.gain.setValueAtTime(0, now);
      } catch {
        // A closed context refuses automation; its sources are stopped below all the same.
      }
      for (const source of sources) {
        try {
          source.stop(now + 0.05);
        } catch {
          // A source that never started cannot be stopped.
        }
      }
      band?.stop();
      setTimeout(() => {
        dry.disconnect();
        reverb.disconnect();
        speechGain?.disconnect();
        footageGain?.disconnect();
        underTakes?.disconnect();
      }, DISCONNECT_DELAY_MS);
    },
  };
}
