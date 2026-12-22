import type { Frame } from './rhythm.ts';
import { arrayOf, clickTime, lines, timeline, type MoveScene, type Mouse } from './sheet.ts';

const voices = { click: 'click', travel: 'whoosh', key: 'typing', run: 'ping', land: 'thump', snap: 'cloth', become: 'puff' };
type Action = keyof typeof voices;
export interface Accent {
  kinds?: Partial<Record<Action, string | null>>;
  level?: number;
  notes?: number | number[];
  all?: boolean;
}
export type Trigger = (bus: string, time: number, duration: number, midi: number | null, velocity: number, voice: string) => void;
export interface Cues {
  duration: number;
  near(t: number): boolean;
  sheet: MoveScene;
  keys: number[][];
  shots: Frame[];
  clicks: Mouse[];
  exit?: 'light' | 'heavy';
}

export function accents(cues: Cues, play: Trigger, at: (time: number) => number, settings: Accent = {}) {
  const { sheet, duration, near, keys, shots, clicks, exit } = cues;
  const assigned = { ...voices, ...settings.kinds };
  const chord = arrayOf(settings.notes);
  if (chord.length === 0) chord.push(65, 69, 72);
  const played = new Map<Action, number[]>();
  const hit = (action: Action, t: number, len: number, level: number, note: number | null = null) => {
    const sound = assigned[action];
    if (!sound || t < 0 || t >= duration || !(settings.all || near(t))) return;
    const previous = played.get(action) ?? [];
    if (!previous.some((x) => Math.abs(t - x) < 0.09)) {
      previous.push(t);
      played.set(action, previous);
      play('fx', at(t), len, note, level * (settings.level ?? 1), sound);
    }
  };
  for (const key of clicks) {
    const t = clickTime(key);
    if (t !== null) hit('click', t, 0.25, 0.3);
  }
  for (const frame of shots.slice(1)) {
    if (frame.move === 'snap') hit('snap', frame.t - 0.12, 0.5, 0.2);
    else if (frame.distance > 0.5 && !['slow', 'cut'].includes(frame.move)) hit('travel', frame.t - 0.35, 0.9, 0.13);
  }
  for (const lift of timeline(sheet.lift)) hit('become', lift.t - 0.05, 0.4, 0.16);
  for (const swap of timeline(sheet.become)) hit('become', swap.t - 0.05, 0.4, 0.2);
  for (const fly of timeline(sheet.fly)) if (fly.to) hit('land', fly.t + (fly.move === 'quick' ? 0.16 : 0.3), 0.3, 0.2);
  for (const [, run] of lines(sheet.come)) {
    if (Array.isArray(run)) run.forEach((t, i) => hit('run', t, 0.4, 0.13, chord[i % chord.length]));
  }
  for (const row of keys)
    row.forEach((t, i) => {
      if (!(i % 2)) hit('key', t, 0.1, 0.07);
    });
  if (exit) hit('travel', duration - 0.4, 1, exit === 'light' ? 0.12 : 0.18);
}
