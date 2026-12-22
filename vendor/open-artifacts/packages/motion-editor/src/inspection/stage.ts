import { uiText } from '../i18n/labels.ts';
import {
  decodeFilm,
  documentsInViewRatio,
  filmExtraRatios,
  filmModule,
  HAND_TITLES_MODULE,
  playSeconds,
  retouchedWithPaletteLinks,
  sameShape,
  shapeOfRatio,
  TUNED_MODULE,
  type Film,
} from '@openartifactsai/motion-core';
import type { DbCapability } from '@openartifactsai/runtime';
import runtime from 'virtual:motion-stage-runtime';
import { applyFilmRecords } from '../engine/applied-film.ts';
import { filmStageFaces } from '../engine/film-faces.ts';
import { filmColors, readFilmRecords } from '../engine/records.ts';
import { rasterHost } from '../engine/snapshot-pixels.ts';
import { StageController, type ReadyMessage } from '../engine/stage-controller.ts';
import { buildStageFilm, withBlankPictures } from '../engine/stage-film.ts';
import { assetBytes, assetUrl } from '../host/assets.ts';
import { pageFontsIo } from '../host/fonts.ts';
import { readSnapshot } from '../host/snapshot.ts';
import type { Inspection } from './request.ts';

export interface CheckStage {
  film: Film;
  ready: ReadyMessage;
  revision: string;
  tune(text: string | null): void;
  draw(time: number, edge: number, remaining?: number[]): Promise<ImageBitmap>;
}

export async function inspectFilm(db: DbCapability, ask: Inspection): Promise<Film> {
  const stored = await readSnapshot(db, ask.version);
  if (!stored) throw new Error(uiText('No such film version.'));
  const ratio = ask.ratio === null ? null : shapeOfRatio(ask.ratio);
  const shape = ratio ? filmExtraRatios(stored).find((other) => sameShape(other, ratio)) : undefined;
  if (ask.ratio !== null && !shape) throw new Error(uiText('There is no layout for this aspect ratio.'));
  const film = decodeFilm(shape ? documentsInViewRatio(stored, { version: ask.version, ratio: shape.ratio }) : stored);
  if (!film.script && !film.scenes?.ok) throw new Error(uiText('The film has no script or scenes.'));
  return film;
}

export async function revisionOf(film: Film): Promise<string> {
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      film.script,
      [...film.modules].map((m) => [m.name, m.text]).sort(),
      [...film.assets].map((a) => [a.name, a.ref, a.local?.copies, a.local?.preview, a.excerpt]).sort(),
    ]),
  );
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash, 0, 12), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Hold only a dedicated stage. It never owns a transport, undo history, edit handlers or a sound player. */
export async function withStage<T>(
  film: Film,
  signal: AbortSignal,
  report: (text: string) => void,
  use: (stage: CheckStage) => Promise<T>,
): Promise<T> {
  const records = readFilmRecords(film);
  const applied = applyFilmRecords(film, records);
  const { builtin, fetcher, stored } = pageFontsIo;
  const fonts = await filmStageFaces(applied.script, applied.modules, { builtin, fetcher, stored });
  const { stageFilm, missing } = await buildStageFilm(film, { script: applied.script, modules: applied.modules, faces: fonts.faces }, 'final', {
    bytes: assetBytes,
    url: assetUrl,
  });
  for (const name of missing) report(uiText('Missing file {0}', name));
  const revision = await revisionOf(film);
  signal.throwIfAborted();
  const host = document.createElement('div');
  host.inert = true;
  host.style.cssText = 'position:fixed;left:-8192px;top:0;width:320px;height:180px;pointer-events:none;overflow:hidden';
  document.body.append(host);
  let receive!: (message: ReadyMessage) => void;
  let fail!: (error: Error) => void;
  const loaded = new Promise<ReadyMessage>((resolve, reject) => {
    receive = resolve;
    fail = reject;
  });
  const stage = new StageController({
    runtime,
    title: uiText('Picture check'),
    origin: 'opaque',
    events: {
      ready: receive,
      error: (_phase, message) => {
        report(message);
        fail(new Error(message));
      },
      console: (level, text) => {
        if (level === 'error' || level === 'warn') report(text);
      },
    },
  });
  const aborted = (): void => {
    fail(new Error(uiText('Drawing stopped.')));
    stage.dispose();
    host.remove();
  };
  signal.addEventListener('abort', aborted, { once: true });
  try {
    stage.attach(host);
    stage.retouch(retouchedWithPaletteLinks(records.retouched, records.recolored?.colors ?? [], filmColors(film)));
    stage.tune(filmModule(film, TUNED_MODULE)?.text ?? null);
    stage.titles(filmModule(film, HAND_TITLES_MODULE)?.text ?? null);
    stage.load(withBlankPictures(stageFilm, film.assets, missing));
    const ready = await loaded;
    const { width, height, duration } = ready.meta;
    return await use({
      film,
      revision,
      ready,
      tune: (text) => stage.tune(text),
      async draw(time, edge, remaining) {
        signal.throwIfAborted();
        const frame = await stage.pullFrame({
          t: playSeconds(Math.min(duration, Math.max(0, time))),
          scale: Math.min(1, edge / Math.max(width, height)),
          smallMedia: false,
          readFx: true,
          ...(remaining ? { check: true, toDraw: remaining.map(playSeconds) } : {}),
        });
        signal.throwIfAborted();
        return (await rasterHost()).raster(frame.svg, frame.pw, frame.ph);
      },
    });
  } finally {
    signal.removeEventListener('abort', aborted);
    stage.dispose();
    host.remove();
  }
}
