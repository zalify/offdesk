import { videoFlags } from '../host/flags.ts';
import { uiText } from '../i18n/labels.ts';
import { FlashSequence } from '@openartifactsai/motion-export';
import { sceneSound, narrationHolds, flashSpans } from '@openartifactsai/motion-stage/tools';
import type { JsonRecord } from '@openartifactsai/runtime';
import { checkControls } from './controls.ts';
import { moments, rounded, type Inspection } from './request.ts';
import { contactSheet, type Tile } from './sheet.ts';
import type { CheckStage } from './stage.ts';

export interface InspectionResult {
  sheets: Blob[];
  details: JsonRecord;
}

async function soundReport({ ready }: CheckStage): Promise<JsonRecord> {
  const { score, clips, meta } = ready;
  if (!score) return {};
  const { levels, faults: heard } = await sceneSound(meta, score, clips);
  const sound = levels?.map(({ scene, at, dur, all, tracks }) => ({
    scene,
    at,
    dur,
    all,
    tracks: Object.fromEntries(Object.entries(tracks).map(([key, pair]) => [key, [...pair]])),
  }));
  return { sound: sound ?? [], heard };
}

/** Look for rapid changes on a short, bounded pass. Do not play the frames on the visible stage. */
async function flashes(stage: CheckStage, report: (error: string) => void): Promise<void> {
  const { width, height, fps, duration, speed = 1 } = stage.ready.meta;
  const deadline = performance.now() + 3200;
  const w = Math.max(2, Math.round((160 * width) / Math.max(width, height)));
  const h = Math.max(2, Math.round((160 * height) / Math.max(width, height)));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
  if (!ctx) return;
  const meter = new FlashSequence(w, fps);
  try {
    const parts = stage.ready.meta.parts.map((p) => ({ at: p.p0, length: p.dur }));
    for (const [from, to] of flashSpans(duration, parts)) {
      for (let i = 0; from + (i * speed) / fps < to; i++) {
        if (performance.now() > deadline) return;
        const frame = await stage.draw(from + (i * speed) / fps, 160);
        try {
          ctx.drawImage(frame, 0, 0, w, h);
        } finally {
          frame.close();
        }
        meter.add(ctx.getImageData(0, 0, w, h).data, i);
        if (meter.first !== null) {
          report(uiText('Rapid flashes near {0}s.', rounded(from + meter.first * speed)));
          return;
        }
      }
    }
  } finally {
    meter.dispose();
  }
}

async function pictures(stage: CheckStage, ask: Inspection, report: (error: string) => void): Promise<InspectionResult> {
  const { meta } = stage.ready;
  const times = moments(ask, meta);
  if (!times.length) throw new Error(uiText('There is no matching scene in this view.'));
  const whole = ask.scene === null && !ask.full && !ask.times.length;
  const two = whole && ask.sheets === 2 && times.length > 8;
  const edge = ask.full ? 1920 : two ? 840 : times.length > 4 ? 540 : 960;
  const tiles: Tile[] = [];
  const drawn: number[] = [];
  const sound = soundReport(stage).catch(() => ({}));
  try {
    for (const [i, time] of times.entries()) {
      const part = meta.parts.find((p) => time >= p.p0 && time < p.p0 + p.dur) ?? meta.parts.at(-1);
      const label = part?.key ?? '';
      try {
        const image = await stage.draw(time, edge, times.slice(i + 1));
        tiles.push({ image, caption: `${time.toFixed(2)}s   ${label}` });
        drawn.push(time);
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') throw error;
        report(`${time}s \u00b7 ${error instanceof Error ? error.message : 'frame failed'}`);
      }
    }
    if (!tiles.length) throw new Error(uiText('No frames were drawn.'));
    const split = Math.ceil(tiles.length / 2);
    const sheets =
      two && tiles.length > 8
        ? [await contactSheet(tiles.slice(0, split), true), await contactSheet(tiles.slice(split), true)]
        : [await contactSheet(tiles, false)];
    if (whole) {
      if (videoFlags().lookFlashes) await flashes(stage, report).catch(() => {});
      const until = performance.now() + 3500;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        const notes = await narrationHolds(
          meta,
          stage.ready.narration,
          async (time, w, h) => {
            canvas.width = w;
            canvas.height = h;
            const frame = await stage.draw(time, 192);
            try {
              ctx.drawImage(frame, 0, 0, w, h);
            } finally {
              frame.close();
            }
            return ctx.getImageData(0, 0, w, h).data;
          },
          () => performance.now() > until,
        ).catch(() => []);
        for (const note of notes) report(note);
      }
    }
    return {
      sheets,
      details: { times: drawn, ...(await sound) },
    };
  } finally {
    for (const tile of tiles) tile.image.close();
  }
}

export async function inspect(stage: CheckStage, ask: Inspection, report: (error: string) => void): Promise<InspectionResult> {
  const { meta } = stage.ready;
  const scenes = meta.parts.map((p) => {
    const info = meta.scenes?.find((scene) => scene.id === (p.split?.of ?? p.key));
    return { id: p.key, ...(p.split ? { of: p.split.of } : {}), at: rounded(p.p0), dur: rounded(p.dur), state: info?.state ?? 'ready' };
  });
  const result: InspectionResult = ask.controls === null ? await pictures(stage, ask, report) : await checkControls(stage, ask.controls, report);
  return {
    sheets: result.sheets,
    details: {
      revision: stage.revision,
      width: meta.width,
      height: meta.height,
      ...(ask.version ? { version: ask.version } : {}),
      ...(ask.ratio ? { ratio: ask.ratio } : {}),
      scenes,
      ...result.details,
    },
  };
}
