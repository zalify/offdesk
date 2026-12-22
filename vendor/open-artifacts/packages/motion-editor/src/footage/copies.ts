import { uiText } from '../i18n/labels.ts';
import type { DocumentValue } from '@openartifactsai/live-store';
import { create } from 'zustand';
import { toast } from '@openartifactsai/ui';
import {
  assetDocumentPath,
  CLIP_MUSIC_MODULE,
  moduleDocumentPath,
  isPlainObject,
  isFiniteNumber,
  musicReport,
  musicKey,
  parseFilmAsset,
  previewCovers,
  previewRanges,
  roundToMs,
  tagPreview,
  type FilmAsset,
  type FileInterval,
} from '@openartifactsai/motion-core';
import { filmSource, storedFilmDocuments, writeStoredFilmDocuments } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { useWorking } from '../stores/working.ts';
import { originalFile } from './files.ts';

interface Permission {
  ref: string;
  span: FileInterval;
  audio: boolean;
}
export interface CopyPlan extends Permission {
  name: string;
}
const grants = new Map<string, Permission>();
const key = (): string => 'motion-preview:' + (maybeSession()?.shell?.artifactId ?? location.pathname);
function persist(): void {
  try {
    localStorage.setItem(key(), JSON.stringify(Object.fromEntries(grants)));
  } catch {
    /* A private window may keep consent for this tab only. */
  }
}
function restore(): void {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key()) ?? '{}');
    if (!isPlainObject(data)) return;
    for (const [name, grant] of Object.entries(data)) {
      if (!isPlainObject(grant) || typeof grant.ref !== 'string' || typeof grant.audio !== 'boolean' || !isPlainObject(grant.span)) continue;
      const { at, dur } = grant.span;
      if (isFiniteNumber(at) && isFiniteNumber(dur) && at >= 0 && dur > 0 && dur <= 300)
        grants.set(name, { ref: grant.ref, audio: grant.audio, span: { at, dur } });
    }
  } catch {
    /* A new decision can always be made from Local videos. */
  }
}
export const useCopies = create<{ active: string | null; progress: number; failed: string[]; asking: CopyPlan[] | null; refresh: number }>(
  () => ({ active: null, progress: 0, failed: [], asking: null, refresh: 0 }),
);

function entries(): FilmAsset[] {
  const list: FilmAsset[] = [];
  for (const [path, value] of storedFilmDocuments()) {
    if (!path.startsWith('assets/')) continue;
    const item = parseFilmAsset(path.slice(7), value);
    if (item?.local) list.push(item);
  }
  return list;
}
function plans(local: FilmAsset[]): CopyPlan[] {
  if (!local.length) return [];
  const ranges = previewRanges(
    storedFilmDocuments(),
    local.map((a) => a.name),
  );
  const text = storedFilmDocuments().get(moduleDocumentPath(CLIP_MUSIC_MODULE))?.text;
  const checks = musicReport(typeof text === 'string' ? text : null);
  return local.flatMap(({ name, ref }) => {
    const span = ranges.get(name);
    if (!span) return [];
    return [{ name, ref, span, audio: checks.get(musicKey(ref))?.choice !== 'muted' }];
  });
}

export function copyPlans(refs?: readonly string[]): CopyPlan[] {
  return plans(entries().filter((item) => (!refs || refs.includes(item.ref)) && originalFile(item.ref)));
}

const same = (before: Permission, after: Permission): boolean =>
  before.ref === after.ref &&
  (!after.audio || before.audio) &&
  before.span.at <= after.span.at + 0.001 &&
  before.span.at + before.span.dur >= after.span.at + after.span.dur - 0.001;
const covered = (plan: CopyPlan): boolean => {
  const entry = grants.get(plan.name);
  return !!entry && same(entry, plan);
};

function need(plan: CopyPlan): boolean {
  const item = parseFilmAsset(plan.name, storedFilmDocuments().get(assetDocumentPath(plan.name)));
  if (!item?.local?.copies || !covered(plan) || plan.ref !== item.ref) return false;
  const preview = item.local.preview;
  return (
    !preview ||
    plan.audio === !!preview.muted ||
    !previewCovers(preview, plan.span) ||
    preview.at < plan.span.at - 1 ||
    preview.at + preview.dur > plan.span.at + plan.span.dur + 1
  );
}

// Revoke outdated copies even when this browser no longer has the original.
// The owner may allow a shorter or silent replacement without extending the grant.
function reviewCopies(): void {
  const items = entries().filter((a) => a.local?.copies || a.local?.preview);
  if (!items.length) return;
  const requested = plans(items);
  const writes = new Map<string, DocumentValue>();
  for (const item of items) {
    const current = item.local;
    if (!current) continue;
    const plan = requested.find((p) => p.name === item.name);
    const permit = grants.get(item.name);
    const stale = plan && permit && !same(permit, plan);
    const copy = current.preview;
    const changed =
      !!copy &&
      (!plan ||
        !previewCovers(copy, plan.span) ||
        !!copy.muted === plan.audio ||
        copy.at < plan.span.at - 1 ||
        copy.at + copy.dur > plan.span.at + plan.span.dur + 1);
    if (!changed && !stale) continue;
    // Other viewers cannot generate silent media. Leave a silent copy playable until its owner replaces it.
    if (!permit && plan?.audio && copy?.muted && previewCovers(copy, plan.span)) continue;
    const path = assetDocumentPath(item.name);
    const record = storedFilmDocuments().get(path);
    if (record) writes.set(path, { ...record, local: { bytes: current.bytes, copies: !!plan && !stale && current.copies !== false } });
    if (stale || !plan) grants.delete(item.name);
  }
  if (writes.size && writeStoredFilmDocuments(writes)) persist();
}

let liveJob: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
function schedule(ms = 4000): void {
  clearTimeout(timer);
  if (!maybeSession()?.canEdit) return;
  timer = setTimeout(() => void processCopies(), ms);
}

export function offerCopies(refs?: readonly string[]): void {
  if (!maybeSession()?.canEdit) return;
  const asking = copyPlans(refs);
  if (asking.length === 0) {
    toast.add({ title: uiText('A smaller copy needs one continuous section of the original. Check the clip or reconnect its file.') });
    return;
  }
  useCopies.setState({ asking });
}
export function cancelOffer(): void {
  useCopies.setState({ asking: null });
}
export function allowCopies(): void {
  const requested = useCopies.getState().asking;
  cancelOffer();
  if (!requested?.length || !maybeSession()?.canEdit) return;
  const allowed = copyPlans().filter((plan) => requested.some((old) => old.name === plan.name && same(old, plan)));
  if (!allowed.length) {
    toast.add({ title: uiText('These clips changed. Check the new range before sharing.') });
    return;
  }
  const writes = new Map<string, DocumentValue>();
  for (const plan of allowed) {
    const path = assetDocumentPath(plan.name);
    const item = storedFilmDocuments().get(path);
    const asset = parseFilmAsset(plan.name, item);
    if (!item || !asset?.local || asset.ref !== plan.ref) continue;
    writes.set(path, { ...item, local: { bytes: asset.local.bytes, copies: true } });
  }
  if (!writes.size || !writeStoredFilmDocuments(writes)) return;
  allowed.forEach((plan) => grants.set(plan.name, plan));
  persist();
  useCopies.setState((s) => ({ failed: [], refresh: s.refresh + 1 }));
  schedule(50);
}

export function stopCopies(refs: readonly string[]): void {
  if (!maybeSession()?.canEdit) return;
  const writes = new Map<string, DocumentValue>();
  const files = entries().filter((f) => refs.includes(f.ref));
  for (const item of files) {
    const path = assetDocumentPath(item.name);
    const data = storedFilmDocuments().get(path);
    if (data && item.local) writes.set(path, { ...data, local: { bytes: item.local.bytes, copies: false, stopped: Date.now() } });
  }
  if (!writes.size || !writeStoredFilmDocuments(writes)) return;
  if (files.some((f) => f.name === useCopies.getState().active)) liveJob?.abort();
  for (const f of files) grants.delete(f.name);
  persist();
  useCopies.setState((s) => ({ failed: s.failed.filter((n) => !files.some((f) => f.name === n)), refresh: s.refresh + 1 }));
  toast.add({ title: uiText('Stopped sharing smaller copies') });
}

function stillWanted(plan: CopyPlan, signal: AbortSignal): boolean {
  return (
    !signal.aborted &&
    !!maybeSession()?.canEdit &&
    need(plan) &&
    copyPlans().some((next) => next.name === plan.name && next.audio === plan.audio && same(plan, next) && same(next, plan))
  );
}
async function produce(plan: CopyPlan, signal: AbortSignal): Promise<void> {
  const original = originalFile(plan.ref);
  const assets = maybeSession()?.assets;
  if (!original || !assets) return;
  const { readVideoFile, convertVideoPart } = await import('@openartifactsai/motion-export');
  const facts = await readVideoFile(original);
  const ratio = Math.min(1, 720 / Math.min(facts.width, facts.height));
  const from = plan.span.at;
  const to = Math.min(facts.duration, from + plan.span.dur);
  if (!stillWanted(plan, signal)) return;
  if (to - from < 0.1) throw new Error(uiText('No video in the selected range.'));
  const options = {
    ...facts,
    width: Math.round(facts.width * ratio),
    height: Math.round(facts.height * ratio),
    fps: Math.min(30, facts.fps ?? 30),
    hasSound: plan.audio && facts.hasSound,
  };
  const result = await convertVideoPart(original, {
    start: from,
    end: to,
    facts: options,
    signal,
    onProgress: (p) => useCopies.setState({ progress: p }),
  });
  if (!stillWanted(plan, signal)) return;
  const blob = new Blob([tagPreview(result.bytes)], { type: 'video/mp4' });
  const upload = await assets.upload(blob, { name: 'motion-preview.mp4' });
  if (!stillWanted(plan, signal)) return;
  const preview = {
    ref: upload.url,
    at: from,
    dur: roundToMs(to - from),
    ...(to >= facts.duration - 0.01 ? { end: true } : {}),
    ...(!plan.audio ? { muted: true } : {}),
  };
  const path = assetDocumentPath(plan.name);
  const asset = storedFilmDocuments().get(path);
  if (asset && writeStoredFilmDocuments(new Map([[path, { ...asset, local: { bytes: original.size, copies: true, preview } }]]))) {
    toast.add({ title: options.hasSound && !result.sound ? uiText('Shared a smaller copy without sound') : uiText('Smaller copy shared') });
  }
}
async function processCopies(): Promise<void> {
  if (liveJob || !maybeSession()?.canEdit) return;
  if (useWorking.getState().activity === 'working') {
    schedule();
    return;
  }
  reviewCopies();
  if (!grants.size) return;
  const next = copyPlans().find((plan) => need(plan) && !useCopies.getState().failed.includes(plan.name));
  if (!next) return;
  const job = new AbortController();
  liveJob = job;
  useCopies.setState({ active: next.name, progress: 0 });
  try {
    await produce(next, job.signal);
  } catch {
    if (!job.signal.aborted) {
      useCopies.setState((s) => ({ failed: [...s.failed, next.name] }));
      toast.add({ title: uiText('Could not make a smaller copy of {0}. The original is still local.', next.name) });
    }
  } finally {
    liveJob = undefined;
    useCopies.setState({ active: null, progress: 0 });
    schedule(400);
  }
}

export function watchCopies(): () => void {
  restore();
  const off = filmSource.subscribe(() => {
    if (grants.size) {
      const before = grants.size;
      for (const [name, grant] of grants) {
        const asset = parseFilmAsset(name, storedFilmDocuments().get(assetDocumentPath(name)));
        if (asset?.ref !== grant.ref || !asset.local?.copies) grants.delete(name);
      }
      if (grants.size !== before) persist();
    }
    schedule();
  });
  const retry = setInterval(() => {
    if (useCopies.getState().failed.length) {
      useCopies.setState({ failed: [] });
      schedule();
    }
  }, 600_000);
  schedule();
  return () => {
    off();
    clearInterval(retry);
    clearTimeout(timer);
    liveJob?.abort();
    grants.clear();
  };
}
