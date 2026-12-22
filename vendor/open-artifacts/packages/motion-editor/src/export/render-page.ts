/** A single, immutable film snapshot. This page has neither editing commands nor background saves. */
import { uiText } from '../i18n/labels.ts';
import { decodeFilm, isVersionId } from '@openartifactsai/motion-core';
import {
  fitExportDimensions,
  createExportEngine,
  VideoUnsupportedError,
  type ExportEngine,
  type FilmFacts,
  type ExportProgress,
} from '@openartifactsai/motion-export';
import { toBase64 } from '@openartifactsai/motion-stage';
import { readSnapshot } from '../host/snapshot.ts';
import runtime from 'virtual:motion-stage-runtime';
import { FilmEngine } from '../engine/film-engine.ts';
import { setFilmEngine } from '../engine/engine-context.ts';
import { updateCopies } from '../footage/files.ts';
import { assetBytes, assetUrl } from '../host/assets.ts';
import { pageFontsIo } from '../host/fonts.ts';
import type { FilmDocuments } from '../host/live-film.ts';
import { startSession } from '../host/session.ts';
import { watchLaidEnd } from '../laid/state.ts';
import { useFilm } from '../stores/film.ts';
import { editorFrameSource, filmFacts } from './frame-source.ts';
import { checkRead, requestedSpan, validRequest, type JobState, type RenderSpec } from './job.ts';

function awaitStage(): Promise<FilmFacts> {
  return new Promise((resolve, reject) => {
    const check = (): void => {
      const state = useFilm.getState();
      const facts = filmFacts();
      if (!facts && state.stage !== 'error' && !(state.film && !state.hasScript)) return;
      stop();
      clearTimeout(timer);
      if (facts) resolve(facts);
      else reject(new Error(uiText('film unavailable')));
    };
    const stop = useFilm.subscribe(check);
    const timer = setTimeout(() => {
      stop();
      reject(new Error(uiText('load timed out')));
    }, 90000);
    check();
  });
}

export function mountRenderJob(root: HTMLElement, version: string | null): void {
  root.style.cssText = 'position:fixed;inset:0;overflow:hidden';
  const stop = new AbortController();
  const missing = new Set<string>();
  const blank = new Set<string>();
  let lostFonts = 0;
  let status: JobState = { phase: 'loading', progress: 0, done: 0, total: 0 };
  // Reading the status starts the one load for this page.
  let pending: Promise<void> | undefined;
  let data: Blob | undefined;
  let stageInfo: FilmFacts | undefined;
  let film: FilmEngine | undefined;
  const onError = (error: string): void => {
    if (status.phase === 'failed') return;
    status = { ...status, phase: 'failed', error };
  };
  const mark = (p: ExportProgress): void => {
    status.progress++;
    if (p.phase === 'frames') {
      status.total = p.total;
      status.done = p.done;
    }
  };

  async function open(): Promise<void> {
    const session = await startSession().catch(() => null);
    if (session?.viewer.role !== 'owner') return onError('no_store');
    if (version !== null && !isVersionId(version)) return onError('no_version');
    let documents: FilmDocuments | null;
    try {
      documents = await readSnapshot(session.db, version);
    } catch {
      return onError('no_store');
    }
    if (documents === null) return onError('no_version');
    const snapshot = documents;
    const source = { documents: () => snapshot, loaded: () => true, subscribe: () => () => {} };
    const media = decodeFilm(snapshot).assets;
    // Read only a copy already supplied for a local clip. Do not reopen a device file.
    updateCopies(media);
    film = new FilmEngine({ runtime, source, assets: { bytes: assetBytes, url: assetUrl }, fonts: { ...pageFontsIo, store: () => {} } });
    setFilmEngine(film);
    const release = watchLaidEnd();
    film.onFilmLoad(({ missingFonts, stageFilm }) => {
      lostFonts = missingFonts.length;
      const present = new Set(stageFilm.assets.map((asset) => asset.name));
      for (const asset of media)
        if (!present.has(asset.name)) {
          missing.add(asset.name);
          if (asset.mime.startsWith('video/')) blank.add(asset.name);
        }
    });
    window.addEventListener(
      'pagehide',
      () => {
        stop.abort();
        release();
        film?.dispose();
        setFilmEngine(null);
      },
      { once: true },
    );
    film.attach(root);
    film.setMode('final');
    film.start();
    const info = await awaitStage();
    stageInfo = info;
    const { width, height, fps, duration } = info;
    status = { ...status, phase: 'ready', width, height, fps, duration, durationMs: Math.round(duration * 1000), missing: missing.size };
  }

  async function make(spec: RenderSpec): Promise<void> {
    if (!stageInfo || !film) return onError('load');
    const range = requestedSpan(spec, stageInfo.duration, stageInfo.speed);
    if (range.bitrate < 150000) return onError('too_large');
    const { signal } = stop;
    const [assets, voice, raster] = await Promise.all([
      film.whenFootageSettled(60000, signal),
      film.voiceReady(signal, 60000),
      import('virtual:motion-raster-frame'),
    ]);
    const source = editorFrameSource(film, { ...(spec.fromMs === undefined ? {} : { excerpt: range }), fps: spec.fps });
    const engine: ExportEngine = createExportEngine({ source, rasterScript: raster.default });
    let over = false;
    const settings = { height: spec.height, fps: spec.fps, maxVideoBitrate: range.bitrate, renderSize: true };
    try {
      const codec = await engine.videoFormat(settings);
      if (!codec) return onError('no_video');
      const result = await engine.exportVideo(settings, {
        signal,
        onProgress: (p) => {
          mark(p);
          if ((p.bytes ?? 0) > spec.maxBytes) {
            over = true;
            stop.abort();
          }
        },
      });
      if (signal.aborted) return onError(over ? 'too_large' : 'cancelled');
      if (result.blob.size > spec.maxBytes) return onError('too_large');
      data = result.blob;
      const meta = useFilm.getState().meta;
      const active = new Set(meta?.parts.map((part) => part.key));
      const failedScenes = meta?.scenes?.filter((scene) => scene.state === 'failed' && active.has(scene.id)).length ?? 0;
      const mix = source.sound();
      const audio = !!codec.audioCodec && !!(mix?.speech?.clips.length || mix?.footage?.pieces.length || mix?.score.sounds.length);
      status = {
        ...status,
        ...fitExportDimensions(stageInfo, spec.height),
        fps: spec.fps,
        phase: 'done',
        bytes: data.size,
        mime: result.mime,
        done: result.held.total,
        total: result.held.total,
        audio,
        held: result.held.count,
        failedScenes,
        clipsBlank: blank.size,
        fontsAbsent: lostFonts,
        voiceLost: !voice,
        clipSoundLost: assets === 'lost' || assets === 'coming',
        missing: missing.size,
        ...(result.flashAt === undefined ? {} : { flashAt: result.flashAt }),
      };
    } catch (error) {
      if (over) return onError('too_large');
      if (error instanceof VideoUnsupportedError) return onError('no_video');
      throw error;
    } finally {
      engine.dispose();
    }
  }

  const controller = {
    state(): Readonly<JobState> {
      pending ??= open().catch(() => onError('load'));
      return Object.freeze({ ...status });
    },
    start(spec: RenderSpec): void {
      if (status.phase !== 'ready') throw new Error('not_ready');
      if (!validRequest(spec, status.durationMs ?? 0)) throw new RangeError('bad_spec');
      status = { ...status, phase: 'rendering', progress: status.progress + 1 };
      void make({ ...spec }).catch((error) => onError('encode:' + (error instanceof Error ? error.name : typeof error).slice(0, 60)));
    },
    async read(offset: number, length: number): Promise<string> {
      if (status.phase !== 'done' || !data) throw new Error('not_done');
      checkRead(offset, length, data.size);
      return toBase64(await data.slice(offset, offset + length).arrayBuffer());
    },
    abort(): void {
      if (status.phase === 'rendering') {
        stop.abort();
        onError('cancelled');
      }
    },
  };
  Object.defineProperty(window, '__filmRender', { value: Object.freeze(controller) });
}
