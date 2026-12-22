/** Orchestration for microphone takes. Level the entire recording once,
 * distribute short stretches, then limit the reassembled result. */
import type { FilterJob, FilterReply, WorkerReply } from './voice-filter.ts';
import { voiceRate } from './voice-fft.ts';

type Progress = (fraction: number) => void;
type Filter = (request: FilterJob, progress: Progress) => Promise<FilterReply>;

const crossfade = voiceRate / 2;
const quietMs = 30_000;

export function voiceRanges(length: number) {
  const pieces = length > 18 * voiceRate ? Math.ceil(length / (15 * voiceRate)) : 1;
  const boundary = (n: number) => Math.round(n * length / pieces);
  return Array.from({ length: pieces }, (_, i) => {
    const start = boundary(i), end = boundary(i + 1);
    // Extra context gives each filter time to settle before its first
    // audible sample and enough signal for the blend at the opposite end.
    const from = Math.max(start - voiceRate * 2, 0);
    const to = Math.min(length, end + 3 * voiceRate / 4);
    return { from, start, end, to };
  });
}

export async function filterTake(input: Float32Array<ArrayBuffer>, pool: readonly Filter[], notify: Progress): Promise<Float32Array<ArrayBuffer>> {
  if (!pool.length) throw new Error('Missing recording processor.');
  const ranges = voiceRanges(input.length);
  const mixed = new Float32Array(input.length);
  const { pcm, gain } = await pool[0]!({ task: 'level', pcm: input }, () => notify(0));
  if (pcm.length !== mixed.length || !gain || !Number.isFinite(gain)) throw new Error('Invalid recording level.');
  const fractions = new Float64Array(ranges.length);
  let cursor = 0;
  await Promise.all(pool.map(async (process) => {
    while (cursor < ranges.length) {
      const n = cursor++;
      const { from, to, start, end } = ranges[n]!;
      const update: Progress = (value) => {
        fractions[n] = Math.max(fractions[n]!, Math.min(value, 1));
        notify(0.95 * fractions.reduce((a, b) => a + b) / ranges.length);
      };
      const filtered = await process({ task: 'filter', pcm: pcm.slice(from, to) }, update);
      if (filtered.pcm.length !== to - from) throw new Error('Incomplete recording section.');
      const stop = Math.min(end + crossfade, mixed.length);
      for (let i = start; i < stop; i++) {
        const front = start === 0 ? 1 : (i - start) / crossfade;
        const tail = 1 - (i - end) / crossfade;
        mixed[i] = mixed[i]! + filtered.pcm[i - from]! * Math.min(1, front, tail);
      }
      update(1);
    }
  }));
  const result = await pool[0]!({ task: 'limit', pcm: mixed, gain }, () => {});
  if (result.pcm.length !== pcm.length || !result.pcm.every(Number.isFinite)) throw new Error('Invalid filtered samples.');
  notify(1);
  return result.pcm;
}

function service(worker: Worker): Filter {
  return (job, progress) => new Promise((resolve, reject) => {
    worker.onerror = (event) => {
      event.preventDefault();
      reject(new Error(event.message));
    };
    worker.onmessageerror = () => reject(new Error('Cannot read the voice processor response.'));
    worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
      if (data === null || typeof data !== 'object') return reject(new Error('Invalid voice response.'));
      if ('progress' in data) progress(data.progress);
      else if ('error' in data) reject(new Error(data.error));
      else resolve(data);
    };
    worker.postMessage(job, [job.pcm.buffer]);
  });
}

/** A tightly packed mono WAV. Use the same symmetric scale for both signs. */
export function waveFromVoice(samples: Float32Array): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const field = new DataView(buffer);
  const ascii = (s: string, at: number): void => new Uint8Array(buffer, at, s.length).set(new TextEncoder().encode(s));
  ascii('RIFF', 0);
  ascii('WAVEfmt ', 8);
  ascii('data', 36);
  field.setUint32(4, buffer.byteLength - 8, true);
  field.setUint32(16, 16, true);
  field.setUint16(20, 1, true);
  field.setUint16(22, 1, true);
  field.setUint32(24, voiceRate, true);
  field.setUint32(28, voiceRate * 2, true);
  field.setUint16(32, 2, true);
  field.setUint16(34, 16, true);
  field.setUint32(40, buffer.byteLength - 44, true);
  for (let i = 0; i < samples.length; i++) {
    field.setInt16(44 + i * 2, Math.round(32767 * Math.min(1, Math.max(-1, samples[i]!))), true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

export function canFilterVoice(duration: number): boolean {
  if (!(duration > 0 && Number.isFinite(duration))) return false;
  if (typeof Worker !== 'function' || typeof OfflineAudioContext !== 'function' || typeof AudioEncoder !== 'function') return false;
  if (duration <= 90) return true;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return !globalThis.matchMedia?.('(pointer: coarse)').matches && (memory === undefined || memory > 4);
}

async function readMono(wave: Blob): Promise<Float32Array<ArrayBuffer>> {
  const context = new OfflineAudioContext(1, 1, voiceRate);
  const decoded = await context.decodeAudioData(await wave.arrayBuffer());
  const mono = decoded.getChannelData(0).slice();
  for (let c = 1; c < decoded.numberOfChannels; c++) {
    const track = decoded.getChannelData(c);
    for (let i = 0; i < track.length; i++) mono[i] = mono[i]! + (track[i]! - mono[i]!) / (c + 1);
  }
  return mono;
}

export async function cleanRecording(
  wave: Blob, seconds: number, onProgress: Progress, signal?: AbortSignal,
): Promise<Blob | null> {
  if (!wave.size || signal?.aborted || !canFilterVoice(seconds)) return null;
  const pool: Worker[] = [];
  let giveUp!: () => void;
  let stopped = false;
  const quit = new Promise<null>((resolve) => {
    giveUp = () => { stopped = true; resolve(null); };
  });
  const reset = () => setTimeout(giveUp, quietMs);
  let quiet = reset();
  const deadline = setTimeout(giveUp, quietMs + Math.ceil(seconds * 1000));
  const update: Progress = (fraction) => {
    if (stopped) return;
    clearTimeout(quiet);
    quiet = reset();
    onProgress(fraction);
  };
  async function work(): Promise<Blob | null> {
    const pcm = await readMono(wave);
    if (!pcm.length || stopped) return null;
    update(0);
    const available = Math.max(1, (navigator.hardwareConcurrency || 2) - 1);
    const count = Math.min(3, available, voiceRanges(pcm.length).length);
    for (let n = 0; n < count; n++) {
      pool.push(new Worker(new URL('./voice-worker.ts', import.meta.url), { type: 'module', name: 'open-artifacts-voice' }));
    }
    return waveFromVoice(await filterTake(pcm, pool.map(service), update));
  }
  signal?.addEventListener('abort', giveUp, { once: true });
  try {
    return await Promise.race([quit, work().catch(() => null)]);
  } finally {
    stopped = true;
    signal?.removeEventListener('abort', giveUp);
    clearTimeout(quiet);
    clearTimeout(deadline);
    for (const worker of pool) worker.terminate();
  }
}
