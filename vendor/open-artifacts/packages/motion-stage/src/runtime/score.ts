import { BAND_MOVES, BAND_TRACKS, BAND_TRACK_KINDS, MAX_PUMP_DB, isBandTrack, isInterfaceSound } from '@openartifactsai/motion-core';
import type { BandTrack, FilmSeconds, ScoreData, ScoreEvent, ScoreEventKind, VoiceParameters } from '@openartifactsai/motion-core';

/** What a score call is given: film code's own object, read field by field. */
export type ScoreOptions = Record<string, unknown>;

/** One note of a scene's music: track, beat from the scene's first beat, length in beats, MIDI note (a list: a chord) or null, loudness 0 to 1, instrument. */
export type BandNote = (track: unknown, beat?: unknown, beats?: unknown, pitch?: unknown, loud?: unknown, instrument?: unknown, options?: ScoreOptions) => void;
/** The beat, counted as BandNote counts them, that falls `seconds` into the scene. */
export type BandAt = (seconds?: unknown) => number;

export interface ScoreBuilder {
  /** The music of one scene: its beats count from the beat nearest `t`, so no cut breaks the groove. */
  scene(t: unknown, notesOf: unknown): ScoreBuilder;
  tempo(bpm?: number, options?: ScoreOptions): ScoreBuilder;
  beat(beat: number): number;
  toBeat(time: number): number;
  seed(seed: number): ScoreBuilder;
  rand(): number;
  program(track: string, patch?: string, options?: ScoreOptions): ScoreBuilder;
  note(track: string, pitch: unknown, options?: ScoreOptions): ScoreBuilder;
  chord(track: string, pitches: unknown, options?: ScoreOptions): ScoreBuilder;
  pattern(track: string, pattern: string, options?: ScoreOptions): ScoreBuilder;
  run(track: string, pitches: unknown, options?: ScoreOptions): ScoreBuilder;
  drum(name: string, options?: ScoreOptions): ScoreBuilder;
  drums(patterns: Record<string, string>, options?: ScoreOptions): ScoreBuilder;
  fx(name: string, time?: number, options?: ScoreOptions): ScoreBuilder;
  ticks(times: ArrayLike<number>, options?: ScoreOptions): ScoreBuilder;
  master(options?: ScoreOptions): ScoreBuilder;
}

export type ScoreParameters = VoiceParameters;

const MOST_EVENTS = 20000;
const LONGEST_S = 72000;
/** The longest band note, in seconds. */
const LONGEST_NOTE_S = 600;

const NOTE_STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const VOICE_KEYS = ['pan', 'gain', 'rev', 'detune', 'bright'] as const;
const FX_KEYS = [...VOICE_KEYS, 'into', 'rate'] as const;
type ParameterKey = (typeof FX_KEYS)[number] | 'bend';

const num = (value: unknown, fallback: number): number => (typeof value === 'number' && isFinite(value) ? value : fallback);
const field = (options: ScoreOptions | undefined, key: string): unknown => (options ? options[key] : undefined);

function textOf(value: unknown): string {
  try {
    return String(value);
  } catch {
    return typeof value;
  }
}

function isListLike(value: unknown): value is ArrayLike<unknown> {
  return value !== null && typeof value === 'object' && typeof Reflect.get(value, 'length') === 'number' && Number(Reflect.get(value, 'length')) >= 0;
}

/**
 * Runs `write(S)` and gives back plain score data on the film's own clock. A pitch that cannot be read costs its
 * own note, not the score; past MOST_EVENTS refusals it throws all the same, so an endless list ends.
 */
export function recordScore(write: (builder: ScoreBuilder) => void): ScoreData {
  const events: ScoreEvent[] = [];
  // A cut can remove an entry in the scene clock. Distinguish a missing reference
  // (explicit undefined, NaN after arithmetic) from an optional argument.
  let lost = 0;
  function skip(condition: boolean): boolean {
    if (condition) lost++;
    return condition;
  }
  const badBeat = (value: unknown): boolean => (typeof value === 'number' && !Number.isFinite(value)) || value instanceof Number;
  const givenTime = (o: ScoreOptions | undefined): boolean => !!o && typeof o === 'object' && 't' in o;
  let master: ScoreData['master'] = { gain: -6, fadeOut: 1, loudness: -16 };
  const grid = { bpm: 120, t0: 0 };
  const tracks = new Map<string, { patch: string; params: ScoreParameters | null }>();
  const refused = { count: 0, names: [] as string[] };
  let seed = 7;

  const random = (): number => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const secondsPerBeat = (): number => 60 / grid.bpm;
  const beatTime = (beat: number): number => grid.t0 + beat * secondsPerBeat();

  const refuse = (pitch: unknown, where: string): null => {
    if (refused.count >= MOST_EVENTS) throw new Error('score: over 20,000 pitches could not be read');
    const name = (pitch === null || pitch === undefined || typeof pitch === 'number' ? String(pitch) : JSON.stringify(textOf(pitch).slice(0, 24))) + where;
    refused.count++;
    if (refused.names.length < 6 && !refused.names.includes(name)) refused.names.push(name);
    return null;
  };
  const midiOf = (pitch: unknown): number | null => {
    let midi = NaN;
    if (typeof pitch === 'number') midi = pitch;
    else {
      const found = /^([A-Ga-g])([#b♯♭]?)(-?\d)$/.exec(textOf(pitch).trim());
      if (found) {
        const [, letter = 'C', accidental = '', octave = '0'] = found;
        midi = 12 * (Number(octave) + 1) + (NOTE_STEPS[letter.toUpperCase()] ?? 0) + (/[#♯]/.test(accidental) ? 1 : accidental ? -1 : 0);
      }
    }
    return Number.isNaN(midi) ? refuse(pitch, '') : Math.max(0, Math.min(127, Math.round(midi)));
  };
  // Anything that is not a list is refused whole: a chord's name such as "G7" would otherwise play as one very high note.
  const listOf = (pitches: unknown, call: string): ArrayLike<unknown> => (isListLike(pitches) ? pitches : (refuse(pitches, ' where ' + call + ' takes a list'), []));
  /** {beat, beats} on the grid or {t, dur} in seconds. */
  const when = (options: ScoreOptions | undefined, defaultDur: number): [number, number] | null => {
    const seconds = field(options, 't');
    const beat = field(options, 'beat');
    const useSeconds = givenTime(options) && (seconds !== undefined || beat === undefined);
    if (skip(useSeconds ? !Number.isFinite(seconds) : badBeat(beat))) return null;
    const t = useSeconds ? num(seconds, 0) : beatTime(num(beat, 0));
    const given = field(options, 'dur');
    const beats = field(options, 'beats');
    const dur = given !== undefined ? num(given, defaultDur) : beats !== undefined ? num(beats, 1) * secondsPerBeat() : defaultDur;
    return [t, Math.max(0.01, dur)];
  };
  let sceneAt: number | undefined;
  const push = (
    kind: ScoreEventKind,
    patch: string,
    midi: number | null,
    at: number,
    dur: number,
    vel: unknown,
    params: ScoreParameters | null,
    track?: BandTrack,
  ): void => {
    if (midi === null) return;
    // Humanized jitter round beat 0.
    const t = at < 0 && at > -0.1 ? 0 : at;
    if (!(t >= 0) || t > LONGEST_S) return;
    const loudness = Math.max(1, Math.min(127, Math.round(num(vel, 64))));
    events.push({
      t: t as FilmSeconds,
      dur,
      kind,
      ...(kind === 'fx' && sceneAt !== undefined && t < sceneAt ? { sceneAt } : {}),
      patch: String(patch),
      midi,
      vel: loudness,
      ...(params ? { params } : {}),
      ...(track ? { track } : {}),
    });
  };
  // One note of S.scene, `from` beats into the grid. A move (stop, filter) and a drum or effect may go without a note.
  const bandNote = (from: number, track: unknown, beat: unknown, beats: unknown, pitch: unknown, loud: unknown, instrument: unknown, options: ScoreOptions | undefined): void => {
    if (!isBandTrack(track)) throw new Error(JSON.stringify(textOf(track).slice(0, 24)) + ' is not a track (use ' + BAND_TRACKS.slice(0, -1).join(', ') + ' or air)');
    if (skip(badBeat(beat))) return;
    const kind = BAND_TRACK_KINDS[track];
    const name = instrument === null || instrument === undefined ? '' : textOf(instrument);
    const move = (BAND_MOVES as readonly string[]).includes(name);
    const loudness = num(loud, 0.5);
    if (!(loudness > 0) && name !== 'filter') return;
    const t = beatTime(from + num(beat, 0));
    const dur = Math.max(0.01, Math.min(LONGEST_NOTE_S, num(beats, 1) * secondsPerBeat()));
    const bend = merged(null, options, ['bend']);
    for (const each of Array.isArray(pitch) ? pitch : [pitch]) {
      if (events.length >= MOST_EVENTS) return;
      const midi = (each === null || each === undefined) && (kind !== 'note' || move) ? 0 : midiOf(each);
      push(kind, name, midi, t, dur, loudness * 127, bend, track);
    }
  };
  const notes = (patch: string, pitch: unknown, t: number, dur: number, vel: unknown, params: ScoreParameters | null): void => {
    for (const each of Array.isArray(pitch) ? pitch : [pitch]) push('note', patch, midiOf(each), t, dur, vel, params);
  };
  const trackOf = (name: string): { patch: string; params: ScoreParameters | null } => tracks.get(name) ?? { patch: String(name), params: null };
  const merged = (base: ScoreParameters | null, options: ScoreOptions | undefined, keys: readonly ParameterKey[]): ScoreParameters | null => {
    let out: ScoreParameters | null = base ? { ...base } : null;
    for (const key of keys) {
      const value = field(options, key);
      if (typeof value === 'number') out = { ...(out ?? {}), [key]: value };
    }
    return out;
  };

  const builder: ScoreBuilder = {
    // A scene whose notes throw keeps those it wrote, and costs the other scenes nothing.
    scene(t, notesOf) {
      if (skip(!Number.isFinite(t))) return builder;
      const at = num(t, 0);
      const start = (at - grid.t0) / secondsPerBeat();
      const from = Math.round(start);
      if (typeof notesOf !== 'function') return builder;
      const note: BandNote = (track, beat, beats, pitch, loud, instrument, options) =>
        bandNote(from, track, beat, beats, pitch, loud, instrument, options);
      const beatOf: BandAt = (seconds) => (badBeat(seconds) ? NaN : start - from + num(seconds, 0) / secondsPerBeat());
      const lastScene = sceneAt;
      sceneAt = at;
      try {
        Reflect.apply(notesOf, undefined, [note, beatOf]);
      } catch (error) {
        console.error(
          'score: S.scene(' +
            textOf(t).slice(0, 24) +
            ') stopped, and its later notes are left out: ' +
            (error instanceof Error ? error.message : textOf(error)),
        );
      } finally {
        sceneAt = lastScene;
      }
      return builder;
    },
    // The grid: beats per minute and where beat 0 sits on the film clock.
    tempo(bpm, options) {
      grid.bpm = Math.max(20, Math.min(300, num(bpm, 120)));
      grid.t0 = num(field(options, 't0'), 0);
      return builder;
    },
    beat: (beat) => beatTime(beat),
    toBeat: (time) => (time - grid.t0) / secondsPerBeat(),
    seed(next) {
      seed = num(next, 7) | 0;
      return builder;
    },
    rand: random,
    program(track, patch, options) {
      tracks.set(track, { patch: String(patch || track), params: merged(null, options, VOICE_KEYS) });
      return builder;
    },
    note(track, pitch, options) {
      const chosen = trackOf(track);
      const timing = when(options, 0.3);
      if (!timing) return builder;
      const [t, dur] = timing;
      notes(chosen.patch, pitch, t, dur, field(options, 'vel'), merged(chosen.params, options, VOICE_KEYS));
      return builder;
    },
    chord(track, pitches, options) {
      const chosen = trackOf(track);
      const timing = when(options, 1);
      if (!timing) return builder;
      const [t, dur] = timing;
      const spread = num(field(options, 'spread'), 0);
      const list = listOf(pitches, 'chord');
      for (let i = 0; i < list.length; i++)
        notes(chosen.patch, list[i], t + i * spread, Math.max(0.02, dur - i * spread), field(options, 'vel'), merged(chosen.params, options, VOICE_KEYS));
      return builder;
    },
    // 'x.x.x-xx' on a step grid from beat `from`: x a hit (the pitch list cycles), X an accent, anything else a rest.
    pattern(track, pattern, options = {}) {
      const chosen = trackOf(track);
      const step = num(options['step'], 0.5);
      if (skip(badBeat(options['from']))) return builder;
      const from = num(options['from'], 0);
      const repeats = Math.max(1, num(options['repeat'], 1));
      const given = options['pitch'];
      const pitches: unknown[] = Array.isArray(given) ? given : [given !== undefined ? given : 'C4'];
      const vel = num(options['vel'], 64);
      const human = num(options['humanize'], 0.004);
      let hit = 0;
      for (let r = 0; r < repeats; r++)
        for (let i = 0; i < pattern.length; i++) {
          const mark = pattern.charAt(i);
          if (mark !== 'x' && mark !== 'X') continue;
          const beat = from + (r * pattern.length + i) * step;
          notes(
            chosen.patch,
            pitches[hit % pitches.length],
            beatTime(beat) + (random() * 2 - 1) * human,
            num(options['dur'], step * secondsPerBeat() * 0.9),
            vel + (mark === 'X' ? 12 : 0) + Math.round((random() * 2 - 1) * num(options['velJitter'], 4)),
            merged(chosen.params, options, VOICE_KEYS),
          );
          hit++;
        }
      return builder;
    },
    // Evenly stepped, in seconds.
    run(track, pitches, options = {}) {
      if (skip(givenTime(options) && !Number.isFinite(options['t']))) return builder;
      const chosen = trackOf(track);
      const t = num(options['t'], 0);
      const step = num(options['step'], 0.1);
      const list = listOf(pitches, 'run');
      for (let i = 0; i < list.length; i++)
        notes(chosen.patch, list[i], t + i * step, num(options['dur'], 0.3), num(options['vel'], 64) + num(options['cresc'], 0) * i, merged(chosen.params, options, VOICE_KEYS));
      return builder;
    },
    drum(name, options) {
      const timing = when(options, 0.1);
      if (!timing) return builder;
      const [t, dur] = timing;
      push('drum', name, 0, t, dur, field(options, 'vel'), merged(null, options, VOICE_KEYS));
      return builder;
    },
    drums(patterns, options = {}) {
      const step = num(options['step'], 0.5);
      if (skip(badBeat(options['from']))) return builder;
      const from = num(options['from'], 0);
      const repeats = Math.max(1, num(options['repeat'], 1));
      for (const [name, written] of Object.entries(patterns)) {
        const pattern = String(written);
        for (let r = 0; r < repeats; r++)
          for (let i = 0; i < pattern.length; i++) {
            const mark = pattern.charAt(i);
            if (mark !== 'x' && mark !== 'X' && mark !== 'o') continue;
            const accent = mark === 'X' ? 16 : mark === 'o' ? -22 : 0;
            push('drum', name, 0, beatTime(from + (r * pattern.length + i) * step), 0.1, num(options['vel'], 70) + accent + Math.round((random() * 2 - 1) * 4), merged(null, options, VOICE_KEYS));
          }
      }
      return builder;
    },
    // Foley at an exact film time, off the grid.
    fx(name, time, options = {}) {
      if (skip(arguments.length > 1 && !Number.isFinite(time))) return builder;
      const pitch = options['pitch'];
      push('fx', name, (pitch !== undefined && midiOf(pitch)) || 0, num(time, 0), Math.max(0.01, num(options['dur'], 0.25)), num(options['vel'], 64), merged(null, options, FX_KEYS));
      return builder;
    },
    // One tick per time: typing.
    ticks(times, options = {}) {
      const jitter = num(options['jitter'], 6);
      const name = typeof options['name'] === 'string' ? options['name'] : 'tick';
      for (let i = 0; i < times.length; i++)
        builder.fx(name, times[i], { vel: num(options['vel'], 36) + Math.round((random() * 2 - 1) * jitter), pan: options['pan'] });
      return builder;
    },
    // gain trims before the master; loudness is the integrated LUFS the host normalizes to (false leaves it raw).
    master(options = {}) {
      const loudness = options['loudness'];
      master = {
        gain: Math.max(-40, Math.min(6, num(options['gain'], -6))),
        fadeOut: Math.max(0, Math.min(10, num(options['fadeOut'], 1))),
        loudness: loudness === false || loudness === null ? null : Math.max(-40, Math.min(-6, num(loudness, -16))),
      };
      const pump = num(options['pump'], 0);
      if (pump > 0) master.pump = Math.min(MAX_PUMP_DB, pump);
      return builder;
    },
  };

  write(builder);
  if (lost) console.warn(`score: skipped ${lost} cues or groups with missing times. Check the scene names and beat offsets.`);
  if (refused.count) {
    const { names, count } = refused;
    const subject = count === 1 ? 'pitch could not be read and was' : 'pitches could not be read and were';
    const examples = names.slice(0, 5).join(', ') + (names.length > 5 ? ' and others' : '');
    console.error(`score: ${count} ${subject} left out: ${examples} (write "C4", "F#3", "Bb2" or a MIDI number)`);
  }
  events.sort((a, b) => a.t - b.t);
  if (events.length > MOST_EVENTS) events.length = MOST_EVENTS;
  // Key the sound family to the opening music. Inserting or moving interface
  // sounds alone must leave all the other buttons and alerts sounding alike.
  let palette = Math.round(grid.bpm * 10);
  let used = 0;
  const assigned: ScoreEvent[] = [];
  for (const event of events) {
    if (event.track === 'fx' || (event.track && isInterfaceSound(event.patch))) {
      assigned.push(event);
    } else if (event.kind !== 'fx' && used < 16) {
      used++;
      const token = event.patch + event.midi;
      for (let i = 0; i < token.length; i++) palette = (31 * palette + token.charCodeAt(i)) % 9999;
    }
  }
  for (const event of assigned) event.params = { ...event.params, deal: palette + 1 };
  return { events, master, tempo: { bpm: grid.bpm, t0: grid.t0 as FilmSeconds } };
}
