import { uiText } from '../i18n/labels.ts';
import { isVersionId, shapeOfRatio } from '@openartifactsai/motion-core';
import type { JsonRecord } from '@openartifactsai/runtime';
import { videoFlags } from '../host/flags.ts';
import { filmPending } from '../host/live-film.ts';
import type { Session } from '../host/session.ts';
import { useWorking } from '../stores/working.ts';
import { inspect } from './inspect.ts';
import { readInspection, type Inspection } from './request.ts';
import { inspectFilm, revisionOf, withStage } from './stage.ts';

const path = 'look/ask';
const answerPath = 'look/seen';
const maxAge = 600000;
const lockName = () => 'open-artifacts:motion:inspection:' + location.pathname;
const short = (message: string): string => message.trim().slice(0, 500);

function counters() {
  const key = lockName() + ':sheets';
  let times: number[] = [];
  let total = 0;
  function recent(): number[] {
    try {
      const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      if (Array.isArray(value)) times = value.filter((item): item is number => typeof item === 'number');
    } catch {
      /* Session counts are still available. */
    }
    return times.filter((t) => t > Date.now() - maxAge);
  }
  return {
    allowed: (n: number) => total + n <= 120 && recent().length + n <= 20,
    take() {
      total++;
      times = [...recent(), Date.now()];
      try {
        localStorage.setItem(key, JSON.stringify(times));
      } catch {
        /* Session only. */
      }
    },
  };
}

/** A newer ask supersedes one still drawing. Recheck the request and the film after async work, even under the tab lock. */
export function answerInspections(session: Session): () => void {
  const { db, assets } = session;
  if (session.inline || session.viewer.role !== 'owner' || !session.canEdit) return () => {};
  const count = counters();
  const busy = () => filmPending() > 0 || useWorking.getState().readOnlyReason !== null;
  let active: AbortController | null = null;
  let stopped = false;
  let queued = false;
  let current: Inspection['n'] | null = null;
  const write = (data: JsonRecord) => db.write([{ op: 'set', path: answerPath, data }]);
  async function handle(): Promise<void> {
    if (stopped) return;
    const [raw, previous] = await Promise.all([db.get(path), db.get(answerPath)]);
    const ask = readInspection(raw);
    if (!raw || !ask || stopped || previous?.n === ask.n) return;
    if (
      previous?.state === 'drawing' &&
      previous.asked === ask.n &&
      previous.by !== session.peerId &&
      typeof previous.until === 'number' &&
      previous.until > Date.now() &&
      !navigator.locks
    )
      return;
    current = ask.n;
    const controller = new AbortController();
    active = controller;
    const { signal } = controller;
    const timeout = ask.controls ? 150000 : 25000;
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      controller.abort();
    }, timeout);
    const stillAsked = async () => !stopped && (!signal.aborted || late) && (await db.get(path))?.n === ask.n;
    const errors: string[] = [];
    const report = (text: string): void => {
      const msg = short(text);
      if (msg && !errors.includes(msg) && errors.length < 12) errors.push(msg);
    };
    async function send(state: string, details: JsonRecord = {}): Promise<void> {
      if (await stillAsked()) await write({ n: current, state, errors, picture: null, ...details });
    }
    try {
      if (!videoFlags().answerLooks || !assets) return await send('off');
      if (!count.allowed(ask.sheets)) return await send('spent');
      if (raw.version != null && !isVersionId(raw.version)) throw new Error(uiText('Invalid version.'));
      if (raw.ratio != null && (typeof raw.ratio !== 'string' || !shapeOfRatio(raw.ratio))) throw new Error(uiText('Invalid aspect ratio.'));
      for (let i = 0; i < 6 && busy() && !signal.aborted; i++) await new Promise((resolve) => setTimeout(resolve, 1000));
      if (!(await stillAsked())) return;
      if (busy()) return await send('busy');
      await write({ n: null, state: 'drawing', asked: ask.n, picture: null, errors: [], by: session.peerId, until: Date.now() + timeout });
      const film = await inspectFilm(db, ask);
      const result = await withStage(film, signal, report, (stage) => inspect(stage, ask, report));
      signal.throwIfAborted();
      if (!(await stillAsked())) return;
      const pictures: string[] = [];
      for (const sheet of result.sheets) {
        signal.throwIfAborted();
        const picture = await assets.upload(sheet, { name: 'motion-look.jpg' });
        pictures.push(picture.id);
        count.take();
      }
      signal.throwIfAborted();
      if (busy() || result.details.revision !== (await revisionOf(await inspectFilm(db, ask)))) return await send('busy');
      const drawn = { ...result.details, picture: pictures[0] ?? null, ...(pictures.length > 1 ? { pictures } : {}) };
      await send('drawn', drawn);
    } catch (error) {
      if (!signal.aborted || late) {
        report(
          late
            ? uiText('Pictures took too long. Ask for fewer frames.')
            : error instanceof Error
              ? error.message
              : uiText('Picture check failed.'),
        );
        await send('failed');
      }
    } finally {
      clearTimeout(timer);
      active = null;
      current = null;
    }
  }

  let running = false;
  async function answer(): Promise<void> {
    queued = true;
    if (running || stopped) return;
    running = true;
    try {
      while (queued && !stopped) {
        queued = false;
        try {
          if (navigator.locks) await navigator.locks.request(lockName(), handle);
          else await handle();
        } catch {
          /* A reconnect delivers another read. */
        }
      }
    } finally {
      running = false;
    }
  }
  const stop = db.onChange((event) => {
    if (path in event.changes) {
      if (event.changes[path]?.n !== current) active?.abort();
      void answer();
    } else if (event.resync) void answer();
  });
  void answer();
  return () => {
    stopped = true;
    stop();
    active?.abort();
  };
}
