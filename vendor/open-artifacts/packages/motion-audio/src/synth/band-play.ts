/**
 * Plays one band note: its samples (from the cache) as a buffer into its track's chain, at its level and place, an air
 * bed looping under its fades. A note handed over after its time starts part way in, with a short fade.
 */

import { AIR_FADE_SECONDS, airLevelAt, airOffset } from './band-air.ts';
import type { BandPatch } from './band.ts';
import { TAPE_STOP_POINTS, bandDelay, bandGain, bandPan, bandRender, bandSamples, renderRateFor, tapeSpeed } from './band.ts';
import type { VoiceBus } from './nodes.ts';
import type { ResolvedPatch } from './presets.ts';
import type { Sound } from './voice.ts';

/** A late note comes in over this long. */
export const LATE_FADE_SECONDS = 0.008;
/** Points a second on an air bed's level curve. */
const AIR_CURVE_RATE = 100;

/** Buffers made from cached samples, for as long as the cache keeps those samples. */
const buffers = new WeakMap<Float32Array[], AudioBuffer>();

/** The samples as a buffer. Once made, the cache's arrays become the buffer's own, so the samples are held once. */
export function bufferOf(context: BaseAudioContext, channels: Float32Array[], rate: number): AudioBuffer {
  const kept = buffers.get(channels);
  if (kept !== undefined) return kept;
  const buffer = context.createBuffer(channels.length, Math.max(1, channels[0]!.length), rate);
  channels.forEach((channel, index) => {
    buffer.getChannelData(index).set(channel);
    channels[index] = buffer.getChannelData(index);
  });
  buffers.set(channels, buffer);
  return buffer;
}

/** Hands a band note to its track at context time `at`. False when the bus has no band or `at` is not a time. */
export function scheduleBand(bus: VoiceBus, patch: BandPatch, sound: Sound, at: number): boolean {
  const into = bus.band?.input(patch.track) ?? null;
  if (into === null || !Number.isFinite(at)) return false;
  const { context } = bus;
  const air = patch.instrument.sort === 'air';
  const render = bandRender(patch, air ? { ...sound, cut: undefined } : sound, renderRateFor(context.sampleRate));
  const channels = bandSamples(render);
  if (channels.length === 0 || channels[0]!.length === 0) return false;
  const buffer = bufferOf(context, channels, render.rate);
  const begins = at + bandDelay(patch, sound.dur);
  const now = context.currentTime;
  const late = Math.max(0, now - begins);
  const start = begins + late;
  const level = bandGain(patch, sound.vel) * (sound.level ?? 1);

  const source = context.createBufferSource();
  source.buffer = buffer;
  if (sound.shift) source.detune.value = sound.shift * 100;
  const gain = context.createGain();
  source.connect(gain);
  const pan = bandPan(patch.track, render.midi);
  if (pan !== 0) {
    const panner = context.createStereoPanner();
    panner.pan.value = pan;
    gain.connect(panner);
    panner.connect(into);
  } else {
    gain.connect(into);
  }

  if (air) {
    source.loop = true;
    // A bed's level follows its fades, sampled on a curve from where it starts to be heard.
    const heard = sound.cut === undefined ? sound.dur + AIR_FADE_SECONDS : Math.min(sound.dur + AIR_FADE_SECONDS, sound.cut.after + sound.cut.length);
    const span = heard - late;
    if (span <= 0) return false;
    const points = Math.max(2, Math.ceil(span * AIR_CURVE_RATE) + 1);
    const curve = new Float32Array(points);
    for (let i = 0; i < points; i++) {
      const t = late + (span * i) / (points - 1);
      let value = airLevelAt(t, sound.dur) * level;
      if (sound.cut !== undefined && t > sound.cut.after) {
        const x = (t - sound.cut.after) / sound.cut.length;
        value *= x < 0.75 ? 1 : Math.max(0, (1 - x) / 0.25);
      }
      curve[i] = value;
    }
    gain.gain.setValueCurveAtTime(curve, start, span);
    if (sound.cut !== undefined) {
      const stopAt = begins + sound.cut.after;
      const rates = new Float32Array(TAPE_STOP_POINTS);
      for (let i = 0; i < TAPE_STOP_POINTS; i++) rates[i] = Math.max(0.0001, tapeSpeed(i / (TAPE_STOP_POINTS - 1)));
      if (stopAt >= start) source.playbackRate.setValueCurveAtTime(rates, stopAt, sound.cut.length);
    }
    source.start(start, (airOffset(patch.t) + late) % buffer.duration);
    source.stop(start + span);
  } else {
    if (late >= buffer.duration) return false;
    if (late > 0) {
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(level, start + LATE_FADE_SECONDS);
    } else {
      gain.gain.value = level;
    }
    source.start(start, late);
  }
  bus.track(source);
  source.addEventListener('ended', () => gain.disconnect());
  return true;
}

/** How far into a score the band's samples are made before it plays, and how long each go at it runs. */
export const WARM_SECONDS = 40;
const WARM_SLICE_MS = 8;

let warming: readonly unknown[] | null = null;

/**
 * Makes the samples of the band notes in a score's first {@link WARM_SECONDS} ahead of playing them, a few milliseconds
 * at a time between the page's other work. A newer score takes over from one still warming.
 */
export function warmBand(sounds: readonly { readonly patch: ResolvedPatch; readonly sound: Sound; readonly at: number }[], sampleRate: number): void {
  const rate = renderRateFor(sampleRate);
  const queue = sounds.filter((heard) => heard.patch.kind === 'band' && heard.at < WARM_SECONDS);
  if (queue.length === 0) return;
  warming = sounds;
  let next = 0;
  const step = (): void => {
    if (warming !== sounds) return;
    const until = performance.now() + WARM_SLICE_MS;
    while (next < queue.length && performance.now() < until) {
      const { patch, sound } = queue[next++]!;
      if (patch.kind !== 'band') continue;
      bandSamples(bandRender(patch, patch.instrument.sort === 'air' ? { ...sound, cut: undefined } : sound, rate));
    }
    if (next < queue.length) setTimeout(step, 0);
    else if (warming === sounds) warming = null;
  };
  setTimeout(step, 0);
}
