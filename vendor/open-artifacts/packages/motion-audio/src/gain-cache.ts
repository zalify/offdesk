import type { PlayedScore, PlayedSound } from './played-score.ts';

const MAX_KEY = 4_000_000;
const KEEP = 4;

const signal = (item: PlayedSound) => [item.at, item.patch, item.sound];

/** A hand mix is applied after normalization. Tempo, sweeps, and pumping affect the measurement itself. */
export function gainKey(score: PlayedScore, rate: number, preview = false): string | undefined {
  const base = score.gainBasis ?? score;
  if (preview && !base.sounds.some((sound) => sound.cueId)) return undefined;
  try {
    // An effect can move past another while dragging. Keep its place in the preview key stable.
    const fixed: ReturnType<typeof signal>[] = [];
    const cues: string[] = [];
    for (const note of base.sounds) {
      if (!preview || !note.cueId) {
        fixed.push(signal(note));
        continue;
      }
      const { dur, midi, vel, settings } = note.sound;
      const track = note.patch.kind === 'band' ? note.patch.track : note.patch.kind;
      cues.push(JSON.stringify([note.cueId, track, dur, midi, vel, settings]));
    }
    const key = JSON.stringify([rate, base.duration, base.master, base.band, fixed, cues.sort()]);
    return key.length <= MAX_KEY ? key : undefined;
  } catch {
    return undefined;
  }
}

function refresh<K>(table: Map<K, number>, key: K, value: number): void {
  table.delete(key);
  table.set(key, value);
  if (table.size > KEEP) {
    const oldest = table.keys().next();
    if (!oldest.done) table.delete(oldest.value);
  }
}

export class GainCache {
  private readonly scores = new WeakMap<PlayedScore, Map<number, number>>();
  private readonly recent = new Map<string, number>();
  private readonly previews = new Map<string, number>();
  private readonly estimates = new WeakMap<PlayedScore, { rate: number; gain: number }>();

  /** Playback can keep a steady level while a cue moves. Export only reads exact hits from known/reuse. */
  preview(score: PlayedScore, rate: number): number | undefined {
    const last = this.estimates.get(score);
    if (last?.rate === rate) return last.gain;
    const key = gainKey(score, rate, true);
    if (!key) return undefined;
    const gain = this.previews.get(key);
    if (gain !== undefined) {
      // Dragging back to the initial time can find a better match than the latest estimate.
      const measured = this.reuse(score, rate, gainKey(score, rate));
      if (measured !== undefined) return measured;
      refresh(this.previews, key, gain);
      this.estimates.set(score, { rate, gain });
    }
    return gain;
  }

  known(score: PlayedScore, rate: number): number | undefined {
    return this.scores.get(score)?.get(rate);
  }

  remember(score: PlayedScore, rate: number, key: string | undefined, gain: number): void {
    if (!Number.isFinite(gain)) return;
    let values = this.scores.get(score);
    if (!values) {
      values = new Map();
      this.scores.set(score, values);
    }
    refresh(values, rate, gain);
    if (key !== undefined) {
      refresh(this.recent, key, gain);
      const preview = gainKey(score, rate, true);
      if (preview) refresh(this.previews, preview, gain);
    }
  }

  /** Reopening the film creates a new score. Associate a content hit with that score for subsequent playback. */
  reuse(score: PlayedScore, rate: number, key: string | undefined): number | undefined {
    if (key === undefined) return undefined;
    const value = this.recent.get(key);
    if (value !== undefined) this.remember(score, rate, key, value);
    return value;
  }
}
