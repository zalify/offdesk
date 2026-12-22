/** Tab-scoped unsaved changes and recovery of interrupted saves. */
import { uiText } from '../i18n/locale.ts';
import { create } from 'zustand';
import { normalizeJson } from '@openartifactsai/editor-kit';
import { editableDeckIndex, serializeDeckIndex, type Slide } from '@openartifactsai/slides-core';
import { toast } from '@openartifactsai/ui';
import { hasUnsavedWork, readSlide, deckFaces, slideText, useDeck, type SlideEntry } from '../state/deck.ts';
import { offeredSlideChanged, type OfferedSlide } from '../lib/recovery-offer.ts';
import { combineCopies, forgetCopies, RecoverySlots, type Recovery, type StoredCopy } from '../lib/recovery-copy.ts';
import { maybeSession, session } from './session.ts';

export interface RecoveryOffer extends Recovery {
  offered: Record<string, OfferedSlide>;
  outlineSeen: string | null;
  sources: StoredCopy[];
}

export const useRecoveryState = create<{ persisted: boolean }>(() => ({ persisted: false }));
const LOOK_AGAIN = [2000, 3000, 5000, 10_000, 10_000];
let writeTimer: ReturnType<typeof setTimeout> | undefined;
let slots: RecoverySlots | undefined;
let stopLooking: (() => void) | undefined;
let lastRestored: StoredCopy[] = [];

function storage(): RecoverySlots {
  if (!slots) {
    const { viewer, artifact } = session();
    const old = !viewer.kind ? `open-artifacts-slides:recovery:${location.pathname}` : undefined;
    const tab = crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
    slots = new RecoverySlots(artifact.id, viewer.id, tab, old);
    const owner = slots;
    owner.claim();
    window.addEventListener('pagehide', () => {
      stopLooking?.();
      saveRecovery(true);
      owner.close();
    });
    window.addEventListener('pageshow', event => { if (event.persisted) owner.claim(); });
  }
  return slots;
}

function writeCopy(): void {
  writeTimer = undefined;
  const state = useDeck.getState();
  if (!hasUnsavedWork(state)) return;
  try {
    const copy: Recovery = { at: Date.now(), slides: {}, bases: {} };
    for (const [id, entry] of Object.entries(state.slides)) {
      if ((entry.slide !== entry.saved || entry.gone) && !entry.held) {
        copy.slides[id] = slideText(entry.slide, entry);
        copy.bases![id] = entry.savedText;
      }
    }
    for (const [id, entry] of Object.entries(state.trash)) {
      if (entry.hash === null) continue;
      copy.slides[id] = null;
      copy.bases![id] = entry.savedText;
    }
    if (state.index !== state.indexSaved) {
      copy.index = serializeDeckIndex(state.index);
      copy.outlineBase = state.indexSaved ? serializeDeckIndex(state.indexSaved) : null;
    }
    const persisted = storage().write(copy);
    useRecoveryState.setState({ persisted });
    if (persisted && lastRestored.length) {
      forgetCopies(lastRestored);
      lastRestored = [];
    }
  } catch {
    useRecoveryState.setState({ persisted: false });
  }
}

export function saveRecovery(immediate = false): void {
  if (!maybeSession()) return;
  clearTimeout(writeTimer);
  if (!hasUnsavedWork(useDeck.getState())) return;
  stopLooking?.();
  if (immediate) writeCopy();
  else writeTimer = setTimeout(writeCopy, 1500);
}

export function clearRecovery(): void {
  clearTimeout(writeTimer);
  if (hasUnsavedWork(useDeck.getState())) return writeCopy();
  slots?.write(null);
  if (lastRestored.length) forgetCopies(lastRestored);
  lastRestored = [];
  useRecoveryState.setState({ persisted: false });
}

export function discardRecovery(offer: RecoveryOffer): void {
  forgetCopies(offer.sources);
}

/** A change to a slide or the outline during the offer must be visible before the restore click. */
export function changedSinceOffer(offer: RecoveryOffer, state: { slides: Record<string, SlideEntry> }): string[] {
  return Object.keys(offer.offered).filter(id => {
    const entry = state.slides[id];
    return offeredSlideChanged(offer.offered[id]!, entry && { savedText: entry.savedText, edited: entry.slide !== entry.saved || Boolean(entry.gone) });
  });
}

export function outlineMoved(offer: RecoveryOffer, latest: string): boolean {
  if (!offer.index) return false;
  const current = normalizeJson(latest);
  if (normalizeJson(offer.index) === current) return false;
  return (offer.outlineSeen !== null && current !== normalizeJson(offer.outlineSeen))
    || (offer.outlineBase != null && normalizeJson(offer.outlineBase) !== current);
}

function pendingRecovery(sources: StoredCopy[]): RecoveryOffer | null {
  const record = combineCopies(sources);
  if (!record) return null;
  const state = useDeck.getState();
  const slides: Record<string, string | null> = {};
  const offered: Record<string, OfferedSlide> = {};
  for (const [id, text] of Object.entries(record.slides)) {
    const entry = state.slides[id];
    if (text === null ? !entry : entry?.savedText === text) continue;
    slides[id] = text;
    offered[id] = { text, present: !!entry, seen: entry?.savedText ?? null, base: record.bases?.[id] };
  }
  const outlineSeen = state.indexSaved ? serializeDeckIndex(state.indexSaved) : null;
  const index = record.index !== undefined && (outlineSeen === null || normalizeJson(record.index) !== normalizeJson(outlineSeen)) ? record.index : undefined;
  if (!Object.keys(slides).length && index === undefined) {
    forgetCopies(sources);
    return null;
  }
  return { ...record, slides, index, offered, outlineSeen, sources };
}

/** A preceding tab can finish its last write or release its lock after the first check. */
export function watchRecovery(show: (offer: RecoveryOffer) => void): void {
  stopLooking?.();
  const owner = storage();
  const opened = useDeck.getState().edits;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
    stopLooking = undefined;
  };
  stopLooking = stop;
  const valid = () => !stopped && !useDeck.getState().readOnly && opened === useDeck.getState().edits;
  const check = async (round: number) => {
    if (!valid()) return;
    const copies = await owner.abandoned();
    if (!valid()) return;
    const offer = pendingRecovery(copies);
    if (offer) {
      stop();
      show(offer);
      return;
    }
    const delay = LOOK_AGAIN[round];
    if (delay !== undefined) timer = setTimeout(() => void check(round + 1), delay);
    else stop();
  };
  void check(0);
}

/** Restore as one undo step. Never throw away a copy we cannot read or a change that is not yet durable. */
export function restoreRecovery(record: RecoveryOffer): boolean {
  const state = useDeck.getState();
  if (state.readOnly) return false;
  const fail = (): false => {
    toast.add({ title: uiText('These edits could not be read. Your saved slides and the recovery copy are unchanged.') });
    return false;
  };
  let index = state.index;
  if (record.index !== undefined) {
    const parsed = editableDeckIndex(record.index);
    if (parsed.error || state.indexError) return fail();
    index = parsed.index;
  }
  const faces = deckFaces(index);
  const slides: Record<string, Slide | null> = {};
  for (const [id, text] of Object.entries(record.slides)) {
    if (state.slides[id]?.held || state.slides[id]?.conflict) return fail();
    if (text === null) slides[id] = null;
    else {
      const read = readSlide(id, text, faces);
      if (read.held) return fail();
      slides[id] = read.slide;
      if (!state.slides[id] && !index.order.includes(id)) index = { ...index, order: [...index.order, id] };
    }
  }
  lastRestored = record.sources;
  state.apply(uiText('Restore unsaved changes'), { slides, index });
  saveRecovery(true);
  return true;
}
