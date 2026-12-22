import { useEffect, useRef, useState, type ReactElement } from 'react';
import { callsForFigures, recordForChoice, type Film, type RecoloredColor } from '@openartifactsai/motion-core';
import { applyFilmRecords } from '../engine/applied-film.ts';
import { filmStageFaces } from '../engine/film-faces.ts';
import { readFilmRecords } from '../engine/records.ts';
import { snapshotPixels } from '../engine/snapshot-pixels.ts';
import { buildStageFilm } from '../engine/stage-film.ts';
import { assetBytes, assetUrl } from '../host/assets.ts';
import { pageFontsIo } from '../host/fonts.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { useWorking } from '../stores/working.ts';
import { opaquePicture, peekScale, usePalettePeek, PEEK_DELAY_MS } from './peek-model.ts';
import { peekStage } from './probe-runner.ts';

/** The frame at `t` of the film in the colors `pairs`, as a picture; `null` when it cannot or should not be drawn. */
async function tryPalette(film: Film, pairs: readonly RecoloredColor[], t: number, scale: number, wanted: () => boolean): Promise<ImageData | null> {
  // Films with drawn people or animals are slow to draw again; they are not tried.
  if (callsForFigures([film.script, ...film.modules.map((module) => module.text)])) return null;
  const records = { ...readFilmRecords(film), recolored: recordForChoice({ pairs: [...pairs] }) };
  const applied = applyFilmRecords(film, records);
  const fonts = await filmStageFaces(applied.script, applied.modules, pageFontsIo);
  const { stageFilm } = await buildStageFilm(film, { script: applied.script, modules: applied.modules, faces: fonts.faces }, 'final', { bytes: assetBytes, url: assetUrl });
  const stage = peekStage();
  if (stage === null || !wanted()) return null;
  const meta = await stage.load(stageFilm);
  if (meta === null || !wanted()) return null;
  const frame = await stage.frame(t, scale);
  const [width, height] = [Math.round(frame.pw), Math.round(frame.ph)];
  const pixels = await snapshotPixels(frame.svg, width, height);
  if (pixels === null || !wanted() || width <= 0 || height <= 0 || pixels.length !== width * height * 4 || !opaquePicture(pixels)) return null;
  return new ImageData(new Uint8ClampedArray(pixels), width, height);
}

/** Over the picture: the frame on show in the palette under the pointer, while the film is paused. */
export function PalettePeek(): ReactElement {
  const pairs = usePalettePeek((state) => state.pairs);
  const playing = usePlayback((state) => state.playing);
  const time = usePlayback((state) => state.time);
  const width = useFilm((state) => state.meta?.width ?? null);
  const film = useFilm((state) => state.film);
  const draws = useWorking((state) => state.activity !== 'working');
  const canvas = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState(false);
  const on = pairs !== null && !playing;

  useEffect(() => setShown(false), [on, pairs, time, width]);
  useEffect(() => {
    if (!on || !draws || shown || width === null || film === null) return;
    let wanted = true;
    const timer = setTimeout(() => {
      void tryPalette(film, pairs, time, peekScale(width), () => wanted)
        .catch(() => null)
        .then((picture) => {
          const target = canvas.current;
          if (!wanted || picture === null || target === null) return;
          target.width = picture.width;
          target.height = picture.height;
          target.getContext('2d')?.putImageData(picture, 0, 0);
          setShown(true);
        });
    }, PEEK_DELAY_MS);
    return () => {
      wanted = false;
      clearTimeout(timer);
    };
  }, [on, draws, shown, film, pairs, time, width]);

  return <canvas ref={canvas} aria-hidden="true" data-palette-peek="" hidden={!(on && shown)} className="pointer-events-none absolute inset-0 size-full" />;
}
