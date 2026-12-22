/**
 * The music and sound-effects rows: which parts the score has and which variation the stage played, the waves drawn
 * for them, the band picked and its card, and what a person changes of them in laid.json.
 */

import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import { identityTimeline, playScore, renderScoreAlone } from '@openartifactsai/motion-audio';
import {
  LAID_MODULE,
  filmSeconds,
  freeScoreTakes,
  isEffectsEvent,
  isScoreTakeModule,
  moduleDocumentPath,
  scoreTakeModule,
  serializeLaidRecord,
  splitModule,
  withLaidBand,
  type FilmModule,
  type LaidBandChange,
  type LaidBandName,
  type ScoreData,
} from '@openartifactsai/motion-core';
import type { DocumentValue } from '@openartifactsai/live-store';
import type { PlayedScore } from '@openartifactsai/motion-stage';
import { filmEngine } from '../engine/engine-context.ts';
import { pushUndo } from '../engine/undo.ts';
import { showToolbarNote } from '../edit-tools/notes.ts';
import { UNDO } from '../edit-tools/words.ts';
import { writeFilmDocuments } from '../host/live-film.ts';
import { changeLaid, laidBlock, laidNow } from '../laid/state.ts';
import { useFilm } from '../stores/film.ts';
import * as words from './words.ts';

/** What the stage played of the score: whether it has music and effects, the variation heard, and one that failed. */
export interface ScoreParts {
  music: boolean;
  effects: boolean;
  take: number;
  failed: number | null;
}

/** A part of the score rendered alone, its peak at 1. */
export interface BandWave {
  samples: Float32Array;
  rate: number;
}

/** The card of a picked band, at `x` pixels into its row; `byKey` when it was opened from the keyboard. */
export interface BandCard {
  cue?: string;
  band: LaidBandName;
  x: number;
  byKey: boolean;
}

interface ScoreBandsState {
  parts: ScoreParts | null;
  /** The score the stage played, on the play clock; null when the film has none. */
  score: PlayedScore | null;
  /** Seconds as played. */
  duration: number;
  waves: { music: BandWave | null; effects: BandWave | null };
  picked: LaidBandName | null;
  card: BandCard | null;
  /** The variations asked of the agent and not here yet. */
  asking: readonly number[];
}

export const useScoreBands = create<ScoreBandsState>()(() => ({
  parts: null,
  score: null,
  duration: 0,
  waves: { music: null, effects: null },
  picked: null,
  card: null,
  asking: [],
}));

export const pickBand = (band: LaidBandName | null): void => {
  if (useScoreBands.getState().picked !== band) useScoreBands.setState(band === null ? { picked: null, card: null } : { picked: band });
};

export const openBandCard = (card: BandCard | null): void => useScoreBands.setState({ card });

/** Where a band's row is, for focus to go back to. */
export const bandRowSelector = (band: LaidBandName): string => `[data-score-part="${band}"]`;
export const bandRow = (band: LaidBandName): HTMLElement | null => document.querySelector<HTMLElement>(bandRowSelector(band));

/** What a press leaves the band picked through: the rows, their card (and the list its select opens), and the delete tool. */
export const BAND_KEEP_SELECTOR = '[data-score-part], [data-score-cue], [data-score-card], [data-score-delete], [role="listbox"]';

export function partsOf(score: (Pick<ScoreData, 'take' | 'failed'> & { events: readonly { kind: ScoreData['events'][number]['kind'] }[] }) | null): ScoreParts | null {
  if (score === null) return null;
  return {
    music: score.events.some((event) => !isEffectsEvent(event)),
    effects: score.events.some(isEffectsEvent),
    take: score.take ?? 1,
    failed: score.failed ?? null,
  };
}

/** The modules' names, whole. */
export const moduleNames = (modules: readonly FilmModule[]): string[] => modules.map((module) => module.name);

function peakOf(buffer: AudioBuffer | null): number {
  if (buffer === null) return 0;
  const samples = buffer.getChannelData(0);
  let peak = 0;
  for (let index = 0; index < samples.length; index += 1) peak = Math.max(peak, Math.abs(samples[index] ?? 0));
  return peak;
}

function waveOf(buffer: AudioBuffer | null, top: number): BandWave | null {
  if (buffer === null || !(top > 0)) return null;
  const samples = Float32Array.from(buffer.getChannelData(0), (sample) => sample / top);
  return { samples, rate: buffer.sampleRate };
}

let rendering = 0;
/** How many sets of rows that show the waves are on screen: the score is measured only while one is. */
let rowsOnScreen = 0;

/** Renders the music and the effects apart, on one scale, for the rows' waves. */
async function drawWaves(score: PlayedScore, duration: number): Promise<void> {
  const token = ++rendering;
  useScoreBands.setState({ waves: { music: null, effects: null } });
  if (typeof OfflineAudioContext === 'undefined' || !(duration > 0)) return;
  const timeline = identityTimeline(filmSeconds(duration));
  const part = async (keep: (effects: boolean) => boolean): Promise<AudioBuffer | null> => {
    const events = score.events.filter((event) => keep(isEffectsEvent(event))).map((event) => ({ ...event, t: filmSeconds(event.t) }));
    if (events.length === 0) return null;
    const { mix: _mix, ...rest } = score;
    return renderScoreAlone(playScore({ ...rest, events }, timeline));
  };
  try {
    const [music, effects] = await Promise.all([part((effects) => !effects), part((effects) => effects)]);
    if (token !== rendering) return;
    const top = Math.max(peakOf(music), peakOf(effects));
    useScoreBands.setState({ waves: { music: waveOf(music, top), effects: waveOf(effects, top) } });
  } catch {
    // No wave: the rows show their names alone.
  }
}

/** Follows what the stage says of the score each time the film comes up; its waves are drawn while the rows show. */
export function watchScoreBands(): () => void {
  const engine = filmEngine();
  if (engine === null) return () => undefined;
  return engine.onStageMessage((message) => {
    if (message.type !== 'ready') return;
    useScoreBands.setState({ parts: partsOf(message.score), score: message.score, duration: message.meta.duration });
    if (message.score !== null && rowsOnScreen > 0) void drawWaves(message.score, message.meta.duration);
    else {
      rendering += 1;
      useScoreBands.setState({ waves: { music: null, effects: null } });
    }
  });
}

/** The rows that show the waves are on screen until the returned call: the score is measured the first time they show, and no more once none does. */
export function showWaveRows(): () => void {
  rowsOnScreen += 1;
  const { score, duration, waves } = useScoreBands.getState();
  if (rowsOnScreen === 1 && score !== null && waves.music === null && waves.effects === null) void drawWaves(score, duration);
  return () => {
    rowsOnScreen -= 1;
    if (rowsOnScreen > 0) return;
    rendering += 1;
    useScoreBands.setState({ waves: { music: null, effects: null } });
  };
}

/** Changes one band in laid.json as one undo step; `said` is announced once it shows, unless `quiet`. */
export function changeBand(label: string, band: LaidBandName, change: LaidBandChange, said: string, quiet = false): boolean {
  return changeLaid(label, (record) => withLaidBand(record, band, change), quiet ? undefined : said) !== null;
}

/** Removes a band, with a note over the tools to undo it. */
export function removeBand(band: LaidBandName): boolean {
  if (!changeBand(words.UNDO_LABELS.remove, band, { off: true }, words.bandRemoved(band), true)) return false;
  showToolbarNote({ key: `band:${band}`, text: words.bandRemoved(band), action: UNDO, back: () => bandRow(band) });
  return true;
}

/** The documents a module is stored as: the whole, or its parts. */
function storedPaths(module: FilmModule): string[] {
  const parts = module.parts ?? 0;
  return parts > 0 ? Array.from({ length: parts }, (_, index) => moduleDocumentPath(`${module.name}~${index + 1}`)) : [moduleDocumentPath(module.name)];
}

const laidWrite = (take: number): [string, DocumentValue | null] => {
  const text = serializeLaidRecord(withLaidBand(laidNow(), 'music', { take }));
  return [moduleDocumentPath(LAID_MODULE), text === null ? null : { kind: 'json', text }];
};

/**
 * Deletes variation `take`'s module, as one undo step; the music goes back to variation 1 if it was playing. Undone,
 * it comes back under its number, or the lowest free one if that was taken since.
 */
export function dropTake(take: number): boolean {
  const block = laidBlock();
  if (block !== null) {
    toast.add({ title: block });
    return false;
  }
  const film = useFilm.getState().film;
  const removed = (film?.modules ?? []).filter((module) => isScoreTakeModule(module.name, take));
  if (removed.length === 0) return false;
  const playing = laidNow().music?.take === take;
  let number = take;
  const drop = (): boolean => {
    const writes = new Map<string, DocumentValue | null>();
    for (const module of removed) for (const path of storedPaths({ ...module, name: module.name.replace(scoreTakeModule(take), scoreTakeModule(number)) })) writes.set(path, null);
    if (playing) writes.set(...laidWrite(1));
    return writeFilmDocuments(writes);
  };
  const bringBack = (): unknown => {
    const free = freeScoreTakes(moduleNames(useFilm.getState().film?.modules ?? []));
    const back = free.includes(take) ? take : free[0];
    if (back === undefined) return { said: words.variationDeleted(number), keep: true };
    const writes = new Map<string, DocumentValue | null>();
    for (const module of removed) {
      const name = module.name.replace(scoreTakeModule(take), scoreTakeModule(back));
      for (const part of splitModule(name, module.kind, module.text) ?? []) writes.set(moduleDocumentPath(part.name), { kind: part.document.kind, text: part.document.text });
    }
    if (playing) writes.set(...laidWrite(back));
    number = back;
    writeFilmDocuments(writes);
    return undefined;
  };
  if (!drop()) return false;
  pushUndo({ label: words.UNDO_LABELS.drop, undo: bringBack, redo: drop });
  showToolbarNote({ key: `take:${take}`, text: words.variationDeleted(take), action: UNDO, back: () => bandRow('music') });
  return true;
}
