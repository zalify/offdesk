import type { FilmSeconds, PlaySeconds } from '@openartifactsai/motion-core';
import { assetNameOfUrl } from '../assets.ts';
import { chaptersOf } from '../cut.ts';
import { film, filmAt, type Cut } from '../film.ts';
import { say } from '../port.ts';
import { builtStage } from '../stage.ts';
import { motifJoins } from '../kit/motif-host.ts';
import { LookMemo, lookAtFrame } from './frame-checks.ts';
import { SpaceScan } from './space.ts';
import { readSpace } from './space-read.ts';

/** One memo a load: a new cut starts the faults afresh. */
const memos = new WeakMap<Cut, LookMemo>();

/** The scene on show at a moment of the film's own time, where the film's chapters are its scenes. */
function sceneAt(cut: Cut, t: FilmSeconds): string {
  const scenes = film.meta?.scenes ?? null;
  const chapters = chaptersOf(cut);
  if (scenes === null || chapters.length !== scenes.length) return '';
  let index = -1;
  chapters.forEach((chapter, i) => {
    if (chapter.t <= t + 1e-6) index = i;
  });
  return index >= 0 ? (scenes[index]?.id ?? '') : '';
}

/** One scan a load, of a film that draws with the motifs. */
const scans = new WeakMap<Cut, SpaceScan>();

/** The film's beat, when its code gives one (`W.beat`). */
function filmBeat(): number | null {
  const shared: unknown = Reflect.get(window, 'W');
  const beat: unknown = typeof shared === 'object' && shared !== null ? Reflect.get(shared, 'beat') : undefined;
  return typeof beat === 'number' && Number.isFinite(beat) ? beat : null;
}

/**
 * Reads the frame just drawn into the scan of how the reel uses its frame, and says what the scan finds as console
 * errors; `end`: the scan's last frame. Only a film that draws with the motifs is scanned.
 */
export function lookAtSpace(t: FilmSeconds, end: boolean): void {
  const cut = film.cut;
  const joins = motifJoins();
  if (!cut || joins === null) return;
  let scan = scans.get(cut);
  if (!scan) scans.set(cut, (scan = new SpaceScan(film.meta?.duration ?? cut.duration, filmBeat())));
  const parts = builtStage();
  let frame = null;
  try {
    frame = readSpace(parts.stage, !parts.fxWatch.blank());
  } catch {
    frame = null;
  }
  scan.read(t, sceneAt(cut, t), frame);
  if (end) scan.finish();
  // A chapter needs a join where it and the one before are both final and no scene entrance brings it on.
  const scenes = film.meta?.scenes ?? [];
  const entered = new Set((film.meta?.entrances ?? []).map((entrance) => entrance.to));
  const chapters = chaptersOf(cut).flatMap((chapter, i): [number, string][] => {
    const scene = scenes[i];
    const before = scenes[i - 1];
    if (i === 0 || !scene || !before || scene.state !== 'final' || before.state !== 'final' || entered.has(scene.id)) return [];
    return [[chapter.t, scene.id]];
  });
  for (const text of scan.say(chapters, joins, t)) say({ type: 'console', level: 'error', text });
}

/** Checks the frame just drawn for a look, and sends what it finds as console errors. */
export function lookAtDrawnFrame(t: FilmSeconds, toDraw: readonly PlaySeconds[]): void {
  const cut = film.cut;
  if (!cut) return;
  let memo = memos.get(cut);
  if (!memo) memos.set(cut, (memo = new LookMemo()));
  const parts = builtStage();
  const lines = lookAtFrame(parts.stage, { t, scene: sceneAt(cut, t) }, memo, {
    assetName: assetNameOfUrl,
    fxDrawn: !parts.fxWatch.blank(),
    toDraw: toDraw.map((later) => filmAt(later).T),
  });
  for (const text of lines) say({ type: 'console', level: 'error', text });
}
