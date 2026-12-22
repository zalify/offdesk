import { uiText } from '../i18n/labels.ts';
import {
  CLIP_MUSIC_MODULE,
  checkedMusic,
  isLaidTakeAsset,
  musicKey,
  musicProject,
  musicReport,
  musicText,
  reviewFor,
  soundStem,
  type ClipSoundUse,
  type FilmAsset,
  type MusicReview,
} from '@openartifactsai/motion-core';
import { create } from 'zustand';
import { maybeSession } from '../host/session.ts';
import { recordText, writeRecord } from '../tweaks/record-documents.ts';
import { useFilm } from '../stores/film.ts';
import { modelRate } from './features.ts';

export const musicSettings = { threshold: 0.2, minimum: 0.2, windows: 24, timeout: 60_000 };
type Job = { ref: string; buffer: AudioBuffer; from: number; to: number; offset: number };
const waiting = new Map<string, Job>();
let processing = false;
let worker: Worker | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let active = '';
const lastStart = new Map<string, number>();
export const useHeard = create<{ start: ReadonlyMap<string, number>; error: boolean }>(() => ({ start: lastStart, error: false }));
const projectId = (): string | null => {
  const id = maybeSession()?.shell?.artifactId;
  return id ? musicProject(id) : null;
};
function analysis(): ReturnType<typeof musicReport> {
  return musicReport(recordText(CLIP_MUSIC_MODULE));
}

export function currentChoice(data: MusicReview): MusicReview['choice'] {
  return reviewFor(data, projectId());
}

function write(entries: Map<string, MusicReview>): boolean {
  if (!maybeSession()?.canEdit) return false;
  const stored = recordText(CLIP_MUSIC_MODULE);
  if (stored) {
    try {
      if (JSON.parse(stored)?.v !== 1) return false;
    } catch {
      return false;
    }
  }
  return writeRecord(CLIP_MUSIC_MODULE, musicText(entries));
}

export function chooseMusic(ref: string, choice: MusicReview['choice']): boolean {
  const all = analysis();
  const key = musicKey(ref),
    entry = all.get(key);
  if (!entry?.music) return false;
  const id = projectId();
  const next: MusicReview = { music: true, span: entry.span, share: entry.share };
  if (choice) next.choice = choice;
  if (choice === 'rights' && id) next.film = id;
  all.set(key, next);
  return write(all);
}

async function mono({ buffer, from, to }: Job): Promise<Float32Array> {
  const context = new OfflineAudioContext(1, Math.max(1, Math.ceil((to - from) * modelRate)), modelRate);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start(0, from, to - from);
  return (await context.startRendering()).getChannelData(0);
}

function stopWorker(): void {
  worker?.terminate();
  worker = undefined;
}

async function predict(samples: Float32Array): Promise<number[]> {
  clearTimeout(idle);
  let model: ArrayBuffer | undefined;
  if (!worker) {
    const response = await fetch(new URL('../../models/music.bin', import.meta.url));
    if (!response.ok) throw new Error(uiText('Could not load local music detection.'));
    model = await response.arrayBuffer();
    worker = new Worker(new URL('./music.worker.ts', import.meta.url), { type: 'module' });
  }
  const detect = worker;
  const reply = await new Promise<number[]>((resolve, reject) => {
    const fail = (): void => {
      clearTimeout(timeout);
      stopWorker();
      reject(new Error(uiText('Music detection unavailable.')));
    };
    const timeout = setTimeout(fail, musicSettings.timeout);
    detect.onmessage = ({ data }: MessageEvent<number[] | null>) => {
      if (!data?.length || !data.every(Number.isFinite)) {
        fail();
        return;
      }
      clearTimeout(timeout);
      resolve(data);
    };
    detect.onerror = fail;
    detect.onmessageerror = fail;
    try {
      detect.postMessage({ model, samples, windows: musicSettings.windows }, model ? [model, samples.buffer] : [samples.buffer]);
    } catch {
      fail();
    }
  });
  idle = setTimeout(stopWorker, 15_000);
  return reply;
}

async function run(): Promise<void> {
  if (processing) return;
  processing = true;
  try {
    while (waiting.size) {
      const job = waiting.values().next().value;
      if (!job) break;
      const key = musicKey(job.ref);
      waiting.delete(key);
      const a = job.from + job.offset,
        b = job.to + job.offset;
      if (checkedMusic(analysis().get(key), a, b)) continue;
      active = key;
      try {
        const votes = await predict(await mono(job));
        const share = votes.filter((n) => n > musicSettings.threshold).length / votes.length;
        const report = analysis();
        if (checkedMusic(report.get(key), a, b) || !useFilm.getState().film?.assets.some((x) => x.ref === job.ref)) continue;
        report.delete(key);
        report.set(key, { music: share >= musicSettings.minimum, share, span: [a, b] });
        write(report);
        useHeard.setState({ error: false });
      } catch {
        useHeard.setState({ error: true });
      } finally {
        active = '';
      }
    }
  } finally {
    processing = false;
  }
}

/** Check only the portion heard in the edit, up to five minutes per file. Voices and sound effects have their own tracks. */
export function reviewSound(asset: FilmAsset, buffer: AudioBuffer, uses: readonly ClipSoundUse[], offset = 0): void {
  if (!maybeSession()?.canEdit || !asset.mime.startsWith('video/') || isLaidTakeAsset(asset.name) || soundStem(asset.name) !== null) return;
  const spans = uses.filter((x) => x.name === asset.name && x.level > 0 && !x.take);
  if (!spans.length) return;
  const ref = asset.ref;
  const key = musicKey(ref);
  const from = Math.max(0, Math.min(...spans.map((x) => (x.loop ? 0 : x.second))));
  const to = Math.min(buffer.duration, from + 300, Math.max(...spans.map((x) => (x.loop ? buffer.duration : x.second + x.dur * x.rate))));
  const starts = useHeard.getState().start;
  const at = Math.min(...spans.map((x) => x.at));
  if (starts.get(key) !== at) useHeard.setState({ start: new Map(starts).set(key, at) });
  if (to <= from || active === key || checkedMusic(analysis().get(key), from + offset, to + offset)) return;
  waiting.set(key, { ref, buffer, from, to, offset });
  void run();
}
