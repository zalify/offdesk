/**
 * The band's mixing desk for one pass of playback: a chain per track (high-pass, an optional low-pass, the swept tone
 * filter, the pump's gain, the track's level), sends to a few rooms and to the lead's echo, all summed into the master
 * bus's band input. The chains follow the score's {@link BandPlan}.
 */

import type { BandTrack, PlaySeconds, ScoreMaster } from '@openartifactsai/motion-core';
import { PUMP_DEPTH, pumpCurve, pumpLevelAt, sweepHz, sweepLevelAt } from './band-plan.ts';
import type { BandPlan, SweepPoint } from './band-plan.ts';
import { fadeLevel, masterGain } from './mixer.ts';
import { seededRandom } from './synth/noise.ts';
import type { BandInputs } from './synth/nodes.ts';
import { playTimeAt } from './window.ts';

export type RoomName = 'hall' | 'room' | 'booth';

/** A room's reverb: its length in seconds, how steeply it dies, and below what it is cut. */
export const ROOMS: Readonly<Record<RoomName, { readonly seconds: number; readonly decay: number; readonly lowCut: number }>> = {
  hall: { seconds: 2.6, decay: 2.6, lowCut: 260 },
  room: { seconds: 1.9, decay: 3, lowCut: 300 },
  booth: { seconds: 0.9, decay: 3.5, lowCut: 500 },
};

export interface TrackChain {
  readonly level: number;
  readonly highPass: number;
  readonly lowPass?: number;
  /** A room send; `before` takes it from the track's input rather than its output. */
  readonly room?: { readonly name: RoomName; readonly send: number; readonly before?: boolean };
  /** The lead's echo send. */
  readonly echo?: number;
}

export const TRACK_CHAINS: Readonly<Record<BandTrack, TrackChain>> = {
  lead: { level: 0.7, highPass: 70, room: { name: 'room', send: 0.3 }, echo: 0.16 },
  keys: { level: 0.52, highPass: 130, room: { name: 'room', send: 0.26 } },
  pad: { level: 0.58, highPass: 140, lowPass: 7000, room: { name: 'hall', send: 0.4, before: true } },
  bass: { level: 0.7, highPass: 32, lowPass: 3200 },
  drums: { level: 0.6, highPass: 34, room: { name: 'booth', send: 0.12 } },
  fx: { level: 0.66, highPass: 45, room: { name: 'room', send: 0.3 } },
  air: { level: 0.6, highPass: 28 },
};

/** The band sits this many dB above the master level. */
export const BAND_LIFT_DB = 2;
/** The echo: its time in beats, how much comes back, and its colour. */
export const ECHO_BEATS = 0.75;
export const ECHO_FEEDBACK = 0.3;
export const ECHO_TAPS = { left: 0.38, right: 0.92 } as const;

/** A room's impulse: two channels of noise dying over its length (seeded, so every render has the same room). */
export function roomImpulse(name: RoomName, rate: number): [Float32Array, Float32Array] {
  const { seconds, decay } = ROOMS[name];
  const length = Math.max(1, Math.round(seconds * rate));
  const random = seededRandom(name === 'hall' ? 4101 : name === 'room' ? 4102 : 4103);
  const channels: [Float32Array, Float32Array] = [new Float32Array(length), new Float32Array(length)];
  for (const channel of channels) {
    for (let i = 0; i < length; i++) {
      const x = i / length;
      channel[i] = (random() * 2 - 1) * Math.pow(1 - x, decay) * Math.min(1, i / (rate * 0.004));
    }
  }
  return channels;
}

export interface BandMixOptions {
  readonly plan: BandPlan;
  readonly master: ScoreMaster;
  readonly duration: PlaySeconds;
  readonly origin: number;
  readonly rate: number;
  /** The play time playback starts from. */
  readonly from: PlaySeconds;
}

export interface BandMix {
  readonly inputs: BandInputs;
  /** Fades the band out over a few milliseconds and takes its chains apart. */
  stop(): void;
}

const STOP_FADE_SECONDS = 0.03;
const DISCONNECT_DELAY_MS = 120;

/** Sets a level that holds, then fades out over the film's last `fadeOut` seconds, from wherever playback starts. */
function holdLevel(param: AudioParam, level: number, options: BandMixOptions, now: number): void {
  const { duration, origin, rate } = options;
  const contextTime = (play: number): number => origin + play / rate;
  const fadeOut = Math.max(0, Math.min(duration, options.master.fadeOut));
  const at = playTimeAt(now, origin, rate);
  param.value = fadeLevel(level, fadeOut, duration, Math.max(0, at));
  if (duration <= 0 || fadeOut <= 0) return;
  const fadeStart = duration - fadeOut;
  if (at <= fadeStart) param.setValueAtTime(level, contextTime(fadeStart));
  else if (at < duration) param.setValueAtTime(fadeLevel(level, fadeOut, duration, at), now);
  else return;
  param.linearRampToValueAtTime(0, contextTime(duration));
}

/** Follows a track's sweeps on a filter's cutoff from play time `from`: each ramp evenly in pitch, cut short by the next. */
function followSweeps(param: AudioParam, points: readonly SweepPoint[], options: BandMixOptions, now: number, sampleRate: number): void {
  const contextTime = (play: number): number => options.origin + play / options.rate;
  param.value = sweepHz(sweepLevelAt(points, options.from), sampleRate);
  param.setValueAtTime(param.value, now);
  points.forEach((point, index) => {
    const next = points[index + 1]?.at ?? Infinity;
    const end = Math.min(point.at + point.ramp, next);
    if (end <= options.from) return;
    const begin = Math.max(point.at, options.from);
    param.setValueAtTime(sweepHz(sweepLevelAt(points, begin), sampleRate), Math.max(now, contextTime(begin)));
    param.exponentialRampToValueAtTime(sweepHz(sweepLevelAt(points, end), sampleRate), Math.max(now, contextTime(end)));
  });
}

/** Builds the band's chains into `destination` for one pass. Tracks the plan does not name get none. */
export function createBandMix(context: BaseAudioContext, destination: AudioNode, options: BandMixOptions): BandMix {
  const { plan } = options;
  const now = context.currentTime;
  const contextTime = (play: number): number => options.origin + play / options.rate;
  const out = context.createGain();
  out.connect(destination);
  const nodes: AudioNode[] = [out];
  const rooms = new Map<RoomName, AudioNode>();
  const room = (name: RoomName): AudioNode => {
    const kept = rooms.get(name);
    if (kept !== undefined) return kept;
    const convolver = context.createConvolver();
    const impulse = roomImpulse(name, context.sampleRate);
    const buffer = context.createBuffer(2, impulse[0].length, context.sampleRate);
    buffer.getChannelData(0).set(impulse[0]);
    buffer.getChannelData(1).set(impulse[1]);
    convolver.buffer = buffer;
    const cut = context.createBiquadFilter();
    cut.type = 'highpass';
    cut.frequency.value = ROOMS[name].lowCut;
    convolver.connect(cut);
    cut.connect(out);
    nodes.push(convolver, cut);
    rooms.set(name, convolver);
    return convolver;
  };
  const lift = masterGain(options.master.gain) * Math.pow(10, BAND_LIFT_DB / 20);
  const inputs = new Map<BandTrack, AudioNode>();
  for (const track of plan.tracks) {
    const chain = TRACK_CHAINS[track];
    const input = context.createGain();
    const high = context.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = chain.highPass;
    input.connect(high);
    let last: AudioNode = high;
    if (chain.lowPass !== undefined) {
      const low = context.createBiquadFilter();
      low.type = 'lowpass';
      low.frequency.value = chain.lowPass;
      last.connect(low);
      last = low;
      nodes.push(low);
    }
    const sweeps = plan.sweeps[track];
    if (sweeps !== undefined && sweeps.length > 0) {
      const tone = context.createBiquadFilter();
      tone.type = 'lowpass';
      tone.Q.value = 0.707;
      followSweeps(tone.frequency, sweeps, options, now, context.sampleRate);
      last.connect(tone);
      last = tone;
      nodes.push(tone);
    }
    const depth = PUMP_DEPTH[track];
    if (depth !== undefined && plan.pump > 0 && plan.hits.length > 0) {
      const pump = context.createGain();
      const points = pumpCurve(plan.hits, plan.pump, depth.depth, depth.release);
      pump.gain.value = pumpLevelAt(points, options.from);
      pump.gain.setValueAtTime(pump.gain.value, now);
      for (const point of points) if (point.t > options.from) pump.gain.linearRampToValueAtTime(point.v, contextTime(point.t));
      last.connect(pump);
      last = pump;
      nodes.push(pump);
    }
    const level = context.createGain();
    holdLevel(level.gain, chain.level * lift, options, now);
    last.connect(level);
    level.connect(out);
    nodes.push(input, high, level);
    if (chain.room !== undefined) {
      const send = context.createGain();
      if (chain.room.before) {
        // Taken before the chain, the send still follows the track's level and fade.
        holdLevel(send.gain, chain.room.send * chain.level * lift, options, now);
        input.connect(send);
      } else {
        send.gain.value = chain.room.send;
        level.connect(send);
      }
      send.connect(room(chain.room.name));
      nodes.push(send);
    }
    if (chain.echo !== undefined) {
      const delay = context.createDelay(4);
      delay.delayTime.value = Math.min(4, (60 / Math.max(20, plan.bpm)) * ECHO_BEATS / options.rate);
      const colour = context.createBiquadFilter();
      colour.type = 'bandpass';
      colour.frequency.value = 1800;
      colour.Q.value = 0.5;
      const feedback = context.createGain();
      feedback.gain.value = ECHO_FEEDBACK;
      level.connect(delay);
      delay.connect(colour);
      colour.connect(feedback);
      feedback.connect(delay);
      const merger = context.createChannelMerger(2);
      const left = context.createGain();
      left.gain.value = ECHO_TAPS.left * chain.echo;
      const right = context.createGain();
      right.gain.value = ECHO_TAPS.right * chain.echo;
      colour.connect(left);
      colour.connect(right);
      left.connect(merger, 0, 0);
      right.connect(merger, 0, 1);
      merger.connect(out);
      nodes.push(delay, colour, feedback, merger, left, right);
    }
    inputs.set(track, input);
  }
  return {
    inputs: { input: (track) => inputs.get(track) ?? null },
    stop() {
      const at = context.currentTime;
      try {
        out.gain.cancelScheduledValues(at);
        out.gain.setValueAtTime(out.gain.value, at);
        out.gain.linearRampToValueAtTime(0, at + STOP_FADE_SECONDS);
      } catch {
        // A closed context refuses automation.
      }
      setTimeout(() => {
        for (const node of nodes) node.disconnect();
      }, DISCONNECT_DELAY_MS);
    },
  };
}
