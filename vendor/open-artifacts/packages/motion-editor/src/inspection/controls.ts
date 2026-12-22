import { uiText } from '../i18n/labels.ts';
import {
  controlBoard,
  filmModule,
  initialSetting,
  SCENES_MODULE,
  setControl,
  TUNED_MODULE,
  tuningText,
  WHOLE_FILM,
  type FilmControl,
  type ControlValue,
} from '@openartifactsai/motion-core';
import type { JsonRecord } from '@openartifactsai/runtime';
import { changedArea, rounded, sampleControls, trialValues } from './request.ts';
import { contactSheet, type Tile } from './sheet.ts';
import type { CheckStage } from './stage.ts';

const thousandths = (amount: number): number => Math.round(amount * 1000) / 1000;

function makeReadback() {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error(uiText('Cannot compare frames.'));
  return (image: ImageBitmap): Uint8ClampedArray => {
    try {
      if (canvas.width !== image.width || canvas.height !== image.height) {
        canvas.width = image.width;
        canvas.height = image.height;
      }
      ctx.clearRect(0, 0, image.width, image.height);
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height).data;
    } finally {
      image.close();
    }
  };
}

/** A keyframed default is a curve. Compare constant values first and show the default curve in its own column. */
export async function checkControls(stage: CheckStage, scope: string | true, report: (message: string) => void) {
  const read = makeReadback();
  const board = controlBoard(filmModule(stage.film, SCENES_MODULE)?.text, filmModule(stage.film, TUNED_MODULE)?.text);
  const controls: JsonRecord[] = [];
  const tiles: (Tile | null)[] = [];
  const parts = stage.ready.meta.parts;
  const all = scope === true;
  const change = (scene: string, field: FilmControl, value: ControlValue | null): void => {
    const next = value === null ? initialSetting(field) : { value, keys: [] };
    stage.tune(tuningText(setControl(board.tuning, scene, field, next)));
  };
  try {
    for (const [scene, fields] of board.fields) {
      if (scene === WHOLE_FILM || !fields.length || (!all && scope !== scene)) continue;
      const times = sampleControls(parts, scene, all);
      if (!times.length) continue;
      const start = parts.find((p) => p.key === scene || p.split?.of === scene)?.p0 ?? 0;
      for (const field of fields) {
        if (field.kind === 'range' && field.lengthens) {
          report(uiText('{0} / {1} changes duration. Check it in playback.', scene, field.label));
          continue;
        }
        const choices = trialValues(field);
        const diffs = times.map(() => 0);
        // Finish a time before sampling another, bounding working memory to one frame per option.
        for (const [i, t] of times.entries()) {
          const samples: Uint8ClampedArray[] = [];
          let max = 0;
          for (const value of choices) {
            change(scene, field, value);
            const pixels = read(await stage.draw(t, 192));
            for (const previous of samples) max = Math.max(max, changedArea(previous, pixels));
            samples.push(pixels);
          }
          diffs[i] = max;
        }
        const peak = Math.max(...diffs);
        const at = times[diffs.indexOf(peak)]!;
        const mean = diffs.reduce((a, b) => a + b, 0) / diffs.length;
        controls.push({
          ...(all ? { scene } : {}),
          id: field.id,
          label: field.label,
          peak: thousandths(peak),
          mean: thousandths(mean),
          t: rounded(at - start),
        });
        if (all && peak >= 0.01) continue;
        if (tiles.length >= 48) continue;
        const values = [null, ...choices.filter((value) => value !== field.value || initialSetting(field).keys.length)].slice(0, 4);
        for (const value of values) {
          change(scene, field, value);
          const caption = value === null ? `${all ? scene + ' / ' : ''}${field.label} \u00b7 ${rounded(at - start)}s` : String(value);
          tiles.push({ image: await stage.draw(at, 400), caption });
        }
        while (tiles.length % 4) tiles.push(null);
      }
    }
    if (!controls.length) throw new Error(uiText('No scene controls to compare in this view.'));
    return { sheets: tiles.length ? [await contactSheet(tiles, true, 4)] : [], details: { controls } };
  } finally {
    for (const tile of tiles) tile?.image.close();
  }
}
