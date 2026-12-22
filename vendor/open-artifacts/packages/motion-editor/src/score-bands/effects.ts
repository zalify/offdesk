import { uiText } from '../i18n/labels.ts';
import {
  MAX_FX_EDITS,
  MAX_VISIBLE_CUES,
  adjustmentFor,
  filmSeconds,
  setSoundEdit,
  soundCueId,
  type SoundCue,
  type SoundAdjustment,
} from '@openartifactsai/motion-core';
import { identityTimeline, playScore, renderScoreAlone } from '@openartifactsai/motion-audio';
import type { PlayedScoreEvent } from '@openartifactsai/motion-stage';
import { toast } from '@openartifactsai/ui';
import { pause } from '../engine/actions.ts';
import { assetUrl } from '../host/assets.ts';
import { changeLaid, laidNow } from '../laid/state.ts';
import { useFilm } from '../stores/film.ts';

export interface CueSpan {
  id: string;
  cue: SoundCue;
  from: number;
  to: number;
  event: PlayedScoreEvent;
}

const swelling = (event: PlayedScoreEvent): boolean => !event.track && /^(swell|rise|revswell)$/i.test(event.patch);

export function effectSpans(events: readonly PlayedScoreEvent[]): CueSpan[] {
  const spans = new Map<string, CueSpan>();
  for (const e of events) {
    if (e.kind !== 'fx' || !e.cue || e.off) continue;
    const id = soundCueId(e.cue);
    const start = swelling(e) ? Math.max(0, e.t - e.dur) : e.t;
    const end = swelling(e) ? e.t + 0.05 : e.t + e.dur;
    const current = spans.get(id);
    if (current) {
      current.from = Math.min(current.from, start);
      current.to = Math.max(current.to, end);
    } else if (spans.size < MAX_VISIBLE_CUES) spans.set(id, { id, cue: e.cue, from: start, to: Math.max(start + 0.01, end), event: e });
  }
  return Array.from(spans.values()).sort((a, b) => a.from - b.from);
}

export function adjustSound(cue: SoundCue, patch: SoundAdjustment | null, label: string): boolean {
  const change = setSoundEdit(laidNow(), cue, patch);
  if (change === null) {
    toast.add({ title: uiText('You can change up to {0} sound effects. Reset one to change another.', MAX_FX_EDITS) });
    return false;
  }
  return changeLaid(label, () => change, patch?.off ? uiText('Sound effect deleted') : label, patch?.off ? uiText('Sound effect restored') : undefined) !== null;
}

export function moveEffect(item: CueSpan, at: number, duration: number): void {
  const next = Math.max(0, Math.min(duration - 0.01, at));
  const by = (adjustmentFor(laidNow(), item.cue)?.by ?? 0) + next - item.from;
  adjustSound(item.cue, { by }, uiText('Move sound effect'));
}

let release: (() => void) | undefined;
export function stopSample(): void {
  release?.();
  release = undefined;
}

/** A preview is independent of the transport. Stop it when the card closes or another one starts. */
export async function listenToEffect(event: PlayedScoreEvent): Promise<void> {
  stopSample();
  pause();
  const controller = new AbortController();
  const { signal } = controller;
  try {
    if (event.patch.startsWith('@')) {
      const asset = useFilm.getState().film?.assets.find((a) => a.name === event.patch.slice(1) + '.sound.mp4');
      const url = asset && assetUrl(asset.ref);
      if (!url) throw new Error(uiText('Missing sound'));
      const player = new Audio(url);
      player.preservesPitch = false;
      player.playbackRate = 2 ** ((event.shift ?? 0) / 12);
      player.volume = event.level ?? 1;
      const timer = setTimeout(() => player.pause(), 3000);
      release = () => {
        controller.abort();
        clearTimeout(timer);
        player.pause();
        player.removeAttribute('src');
      };
      await player.play();
      return;
    }
    const ctx = new AudioContext();
    release = () => {
      controller.abort();
      void ctx.close();
    };
    await ctx.resume();
    if (signal.aborted) return;
    const clip = Math.min(2.75, event.dur);
    const t = filmSeconds(swelling(event) ? clip : 0);
    const score = playScore(
      { events: [{ ...event, t, dur: clip }], master: { gain: 1, fadeOut: 0.1 } },
      identityTimeline(filmSeconds(Math.min(3, clip + 1))),
    );
    const rendered = await renderScoreAlone(score, ctx.sampleRate, signal);
    if (signal.aborted) return;
    const node = ctx.createBufferSource();
    node.buffer = rendered;
    node.connect(ctx.destination);
    node.onended = () => {
      if (!signal.aborted) stopSample();
    };
    node.start();
  } catch {
    if (!signal.aborted) {
      stopSample();
      toast.add({ title: uiText('Could not preview this sound') });
    }
  }
}
