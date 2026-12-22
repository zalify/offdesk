import { watchFrames } from './flash.ts';
import { EXPORT_SETTINGS } from '@openartifactsai/motion-core';
import type { ExportFormat, ExportProblem } from '@openartifactsai/motion-core';
import { playSeconds } from '@openartifactsai/motion-core';
import { mixExcerpt, renderFilmAudio, stretchChannels } from '@openartifactsai/motion-audio';
import type { FilmSound } from '@openartifactsai/motion-audio';
import { againAfterCanvasLoss, onPhone } from './canvas-loss.ts';
import { ExportCheckError, VideoUnsupportedError, exportAbortError, isAborted } from './errors.ts';
import { VIDEO_PROBE_FRACTIONS, gifSeconds, probeGif, probeRuns, videoProbeRun, videoSeconds } from './estimate.ts';
import { exportFilename } from './filename.ts';
import { createHeadway, type Headway } from './frames.ts';
import type { FilmFacts, FrameSource } from './frame-source.ts';
import { encodeGif } from './gif/encode.ts';
import { createGifEstimator } from './gif/estimator.ts';
import { encodeMov } from './mov/encode.ts';
import { createMovProbe, movSeconds } from './mov/estimate.ts';
import { planMovFrames } from './mov/plan.ts';
import type { MovChoices } from './mov/plan.ts';
import { createAlphaSurface } from './mov/surface.ts';
import type { GifMeasureTools } from './gif/estimator.ts';
import type { SurfaceMaker } from './gif/surface.ts';
import { estimateVideoBytes, planGifFrames, resolveGifPreset, resolveVideoSettings } from './plan.ts';
import type { GifPresetName, VideoSettings } from './plan.ts';
import { gifExportFormat, heldProblem, videoExportFormat } from './problems.ts';
import { createRasterHost } from './raster/host.ts';
import type { RasterCache, RasterHost } from './raster/host.ts';
import { stageExportFrame } from './stage-frame.ts';
import type { ExportEstimate, ExportFrame, ExportRunOptions, RenderedFile } from './types.ts';
import { newEncoderMemory } from './video/attempts.ts';
import type { EncoderMemory } from './video/attempts.ts';
import { encodeVideo } from './video/encode.ts';
import { planVideoExport } from './video/format.ts';
import type { VideoFormat, VideoPlan } from './video/format.ts';
import type { EncodeTryListener } from './visibility.ts';
import { formatLabels, words } from './words.ts';

export interface ExportEngineOptions {
  source: FrameSource;
  /** The raster frame's script (`virtual:motion-raster-frame`, or `buildRasterFrame()`). */
  rasterScript: string;
  document?: Document;
  /** Which encoder set-up worked last; kept by the editor across exports. */
  memory?: EncoderMemory;
  onTry?: EncodeTryListener;
  rasterCache?: RasterCache;
  surface?: SurfaceMaker;
  /** Where a MOV's frames are drawn and read back with their alpha. */
  alphaSurface?: SurfaceMaker;
  gifTools?: GifMeasureTools;
}

/** A finished video or GIF, with what to tell the agent about it. */
export interface ExportResult extends RenderedFile {
  flashAt?: number;
  format: ExportFormat;
  /** Frames that had to be held; null when every frame was drawn. */
  problem: ExportProblem | null;
}

export interface ExportEngine {
  /** The format a video with these settings would be; null when this browser cannot make one. */
  videoFormat(settings: Partial<VideoSettings>): Promise<VideoFormat | null>;
  estimateVideo(settings: Partial<VideoSettings>, signal?: AbortSignal): Promise<ExportEstimate | null>;
  estimateGif(preset: GifPresetName, signal?: AbortSignal): Promise<ExportEstimate | null>;
  estimateMov(choices: Partial<MovChoices>, signal?: AbortSignal): Promise<ExportEstimate | null>;
  /** Rejects with the error that stopped it; `failedProblem(error)` says whether the film was to blame. */
  exportVideo(settings: Partial<VideoSettings>, options?: ExportRunOptions): Promise<ExportResult>;
  exportGif(preset: GifPresetName, options?: ExportRunOptions): Promise<ExportResult>;
  /** A QuickTime Animation movie that keeps the film's transparent background, with its sound as PCM. */
  exportMov(choices: Partial<MovChoices>, options?: ExportRunOptions): Promise<ExportResult>;
  dispose(): void;
}

const audible = (sound: FilmSound | null): sound is FilmSound =>
  sound !== null && (sound.score.sounds.length > 0 || (sound.speech?.clips.length ?? 0) > 0 || (sound.footage?.pieces.length ?? 0) > 0);

const withSignal = (signal: AbortSignal | undefined): { signal?: AbortSignal } => (signal !== undefined ? { signal } : {});

/** The film's sound being rendered, and how far it has come. */
interface SoundRender {
  audio: Promise<AudioBuffer>;
  audioHeadway: Headway;
}

/**
 * The film's sound, rendered while the frames are drawn: the encoder waits for it after the last frame, saying how far
 * it has come. Cancelling the export stops it. A failure after the export stopped for another reason is let go.
 */
const soundOf = (sound: FilmSound, signal: AbortSignal | undefined, speed: number, excerpt: FrameSource['excerpt']): SoundRender => {
  const audioHeadway = createHeadway();
  const options = { ...withSignal(signal), onProgress: audioHeadway.tell };
  const mix = excerpt ? mixExcerpt(sound, excerpt, options) : renderFilmAudio(sound, options).then((render) => render.buffer);
  const audio = mix.then((buffer) => atSpeed(buffer, speed));
  audio.catch(() => undefined);
  return { audio, audioHeadway };
};

/** Makes videos, GIFs and MOVs of the film a FrameSource draws. */
/** The film as a file of it plays: at its own speed, so its length divided by it. */
function asPlayed(film: FilmFacts): FilmFacts {
  const speed = film.speed ?? 1;
  return speed === 1 ? film : { ...film, duration: playSeconds(film.duration / speed) };
}

/** Frames of the file at its own times: second `t` of the file is second `t × speed` of the film. */
function atFilmSpeed(frame: ExportFrame, speed: number, duration: number): ExportFrame {
  return speed === 1 ? frame : (t, width, height) => frame(playSeconds(Math.min(duration, t * speed)), width, height);
}

/** The film's sound played `speed` times as fast, its pitch kept. */
function atSpeed(buffer: AudioBuffer, speed: number): AudioBuffer {
  if (speed === 1) return buffer;
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  const played = stretchChannels(channels, speed, buffer.sampleRate);
  const out = new AudioBuffer({ length: Math.max(1, played[0]?.length ?? 0), numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  played.forEach((samples, index) => out.getChannelData(index).set(samples));
  return out;
}

export function createExportEngine(options: ExportEngineOptions): ExportEngine {
  const { source } = options;
  const page = options.document ?? document;
  const memory = options.memory ?? newEncoderMemory();
  const plans = new Map<string, Promise<VideoPlan | null>>();
  const rasters = new Set<RasterHost>();

  const facts = (): FilmFacts => {
    const known = source.facts();
    if (known === null) throw new ExportCheckError(words.noFilm, 'no_film');
    return asPlayed(known);
  };
  const speed = (): number => source.facts()?.speed ?? 1;

  const planFor = (film: FilmFacts, settings: Partial<VideoSettings>): Promise<VideoPlan | null> => {
    const resolved = resolveVideoSettings(settings, film);
    const key = JSON.stringify([film.width, film.height, film.fps, film.duration, resolved]);
    let plan = plans.get(key);
    if (plan === undefined) {
      plan = planVideoExport(film, resolved).then((made) => (made !== null && EXPORT_SETTINGS.withoutH264 === 'none' && made.format.videoCodec !== 'avc' ? null : made));
      plan.catch(() => plans.delete(key));
      plans.set(key, plan);
    }
    return plan;
  };

  /** Starts the frames over once after the canvas was lost; on a phone, only while the page is in view. */
  const again = <T>(frames: number, run: ExportRunOptions, make: () => Promise<T>): Promise<T> =>
    againAfterCanvasLoss(make, () => run.onProgress?.({ done: 0, total: frames, phase: 'frames', again: true }), {
      ...withSignal(run.signal),
      evenHidden: !onPhone(),
      page,
    });

  /** Runs `work` with the stage lent to the export and a raster frame of its own; both are given back after. */
  async function withStage<T>(work: (frame: ExportFrame) => Promise<T>): Promise<T> {
    const release = source.borrow();
    const raster = createRasterHost({
      script: options.rasterScript,
      document: page,
      clippedTextWaitMs: () => source.clippedTextWaitMs(),
      ...(options.rasterCache !== undefined ? { cache: options.rasterCache } : {}),
    });
    rasters.add(raster);
    try {
      return await work(atFilmSpeed(stageExportFrame(source, raster), speed(), source.facts()?.duration ?? 0));
    } finally {
      rasters.delete(raster);
      raster.dispose();
      await release();
    }
  }

  return {
    async videoFormat(settings) {
      const film = source.facts();
      return film === null ? null : ((await planFor(asPlayed(film), settings))?.format ?? null);
    },

    async estimateVideo(settings, signal) {
      const film = facts();
      const plan = await planFor(film, settings);
      if (plan === null || isAborted(signal)) return null;
      const withAudio = plan.format.audioCodec !== null && audible(source.sound());
      const scale = settings.supersample === true ? 2 : 1;
      const size = { width: plan.width * scale, height: plan.height * scale };
      const msPerFrame = await withStage((frame) =>
        probeRuns(
          frame,
          VIDEO_PROBE_FRACTIONS.map((fraction) => film.duration * fraction),
          videoProbeRun(plan.fps, film.duration, plan.frames),
          size,
          signal,
        ),
      );
      if (isAborted(signal)) return null;
      return {
        bytes: estimateVideoBytes(plan, film.duration, withAudio),
        seconds: videoSeconds(plan.frames, msPerFrame, film.duration, withAudio),
        label: plan.format.label,
      };
    },

    async estimateGif(presetName, signal) {
      const film = facts();
      const preset = resolveGifPreset(presetName);
      const plan = planGifFrames(film, preset);
      const estimator = createGifEstimator(plan, options.surface, options.gifTools);
      const probed = await withStage((frame) => probeGif(frame, plan, preset, film.duration, estimator, signal));
      if (probed === null || isAborted(signal)) return null;
      return {
        bytes: probed.measure.bytes,
        seconds: gifSeconds(plan.frames, probed.frameMs, probed.measure.msPerFrame),
        label: formatLabels.gif,
        ...(probed.measure.atLeast === true ? { atLeast: true } : {}),
      };
    },

    async estimateMov(choices, signal) {
      const film = facts();
      const plan = planMovFrames(film, choices);
      const withAudio = audible(source.sound());
      const scale = choices.supersample === true ? 2 : 1;
      const probe = createMovProbe(plan, film.duration, (options.alphaSurface ?? createAlphaSurface)(plan));
      try {
        const frameMs = await withStage((frame) =>
          probeRuns(
            frame,
            VIDEO_PROBE_FRACTIONS.map((fraction) => film.duration * fraction),
            videoProbeRun(plan.fps, film.duration, plan.frames),
            { width: plan.width * scale, height: plan.height * scale },
            signal,
            (bitmap) => probe.add(bitmap),
          ),
        );
        if (isAborted(signal)) return null;
        const measure = probe.measure(withAudio);
        return {
          bytes: measure.bytes,
          seconds: movSeconds(plan.frames, frameMs, measure.encodeMs, film.duration, withAudio),
          label: formatLabels.mov,
          mov: { bytesPerSecond: measure.bytesPerSecond },
        };
      } finally {
        probe.dispose();
      }
    },

    async exportVideo(settings, run = {}) {
      const film = facts();
      const plan = await planFor(film, settings);
      if (plan === null) throw new VideoUnsupportedError();
      const sound = source.sound();
      if (isAborted(run.signal)) throw exportAbortError();
      const rendering = plan.format.audioCodec !== null && audible(sound) ? soundOf(sound, run.signal, speed(), source.excerpt) : null;
      const made = await watchFrames(plan,inspect=>again(plan.frames, run, () => withStage((frame) =>
        encodeVideo({
          plan,
          frame,
          inspect,
          ...(run.destination?{destination:run.destination}:{}),
          ...(rendering ?? { audio: null }),
          supersample: settings.supersample === true,
          firstPacketMs: EXPORT_SETTINGS.firstPacketS * 1000,
          nextOnBreak: EXPORT_SETTINGS.onBreak === 'next',
          rangeFromStream: EXPORT_SETTINGS.rangeLabel === 'stream',
          lastInSoftware: EXPORT_SETTINGS.lastTry === 'software',
          stoppedMs: EXPORT_SETTINGS.stoppedS * 1000,
          redoShort: EXPORT_SETTINGS.redoShort && EXPORT_SETTINGS.againOnReturn > 0,
          keepSoftware: EXPORT_SETTINGS.keepSoftware,
          holdHidden: EXPORT_SETTINGS.holdHidden,
          slowFrames: EXPORT_SETTINGS.slowFrameS > 0,
          stalls: EXPORT_SETTINGS.stallsInView,
          page,
          memory,
          ...(options.onTry !== undefined ? { onTry: options.onTry } : {}),
          ...(run.onProgress !== undefined ? { onProgress: run.onProgress } : {}),
          ...withSignal(run.signal),
        }),
      )));
      return {
        ...(made.flashAt === undefined ? {} : { flashAt: made.flashAt }),
        blob: new Blob([made.bytes], { type: 'video/mp4' }),
        filename: exportFilename(film.title, 'mp4'),
        mime: 'video/mp4',
        held: made.held,
        ms: made.ms,
        format: videoExportFormat(plan),
        problem: heldProblem(made.held, true),
      };
    },

    async exportGif(presetName, run = {}) {
      const film = facts();
      const preset = resolveGifPreset(presetName);
      const plan = planGifFrames(film, preset);
      const made = await watchFrames(plan,inspect=>again(plan.frames, run, () => withStage((frame) =>
        encodeGif({
          plan,
          duration: film.duration,
          frame,
          inspect,
          maxBytes: preset.maxBytes,
          endsIfLost: true,
          page,
          ...(options.surface !== undefined ? { surface: options.surface } : {}),
          ...(run.onProgress !== undefined ? { onProgress: run.onProgress } : {}),
          ...withSignal(run.signal),
        }),
      )));
      return {
        ...(made.flashAt === undefined ? {} : { flashAt: made.flashAt }),
        blob: new Blob([made.bytes.slice()], { type: 'image/gif' }),
        filename: exportFilename(film.title, 'gif'),
        mime: 'image/gif',
        held: made.held,
        ms: made.ms,
        format: gifExportFormat(plan),
        problem: heldProblem(made.held, true),
      };
    },

    async exportMov(choices, run = {}) {
      const film = facts();
      const plan = planMovFrames(film, choices);
      const sound = source.sound();
      if (isAborted(run.signal)) throw exportAbortError();
      const rendering = audible(sound) ? soundOf(sound, run.signal, speed(), source.excerpt) : null;
      const made = await watchFrames(plan,inspect=>again(plan.frames, run, () => withStage((frame) =>
        encodeMov({
          plan,
          frame,
          inspect,
          ...(rendering ?? { audio: null }),
          supersample: choices.supersample === true,
          endsIfLost: true,
          page,
          ...(options.alphaSurface !== undefined ? { surface: options.alphaSurface } : {}),
          ...(run.onProgress !== undefined ? { onProgress: run.onProgress } : {}),
          ...withSignal(run.signal),
        }),
      )));
      return {
        ...(made.flashAt === undefined ? {} : { flashAt: made.flashAt }),
        blob: made.blob,
        filename: exportFilename(film.title, 'mov'),
        mime: 'video/quicktime',
        held: made.held,
        ms: made.ms,
        format: videoExportFormat(plan),
        problem: heldProblem(made.held, true),
      };
    },

    dispose() {
      for (const raster of rasters) raster.dispose();
      rasters.clear();
      plans.clear();
    },
  };
}
