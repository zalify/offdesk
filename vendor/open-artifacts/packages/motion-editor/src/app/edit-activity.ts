import { MISC_SETTINGS, playSeconds } from '@openartifactsai/motion-core';
import { useComments } from '../comments/comments.ts';
import { topUndo, nextRedo, useUndo } from '../engine/undo.ts';
import { useExport } from '../export/store.ts';
import { filmPending, filmSource, storedFilmDocuments, type FilmDocuments } from '../host/live-film.ts';
import { maybeSession } from '../host/session.ts';
import { useFilm } from '../stores/film.ts';
import { usePlayback } from '../stores/playback.ts';
import { editingShown, useWorking } from '../stores/working.ts';
import { useVersions } from '../versions/store.ts';
import { summarizeEdits, repeats, shortText, type Run, type EditSummary } from './edit-summary.ts';

const currentScene = (t: number) => {
  const clock = useFilm.getState().clock;
  const part = clock?.parts[clock.partAtPlay(playSeconds(t))];
  return part?.piece?.of ?? part?.key ?? undefined;
};

// Signals are local to this document. The editor never sends a prompt or starts a turn here.
export function startEditActivity(): () => void {
  const session = maybeSession();
  if (!session?.canEdit || session.inline || !MISC_SETTINGS.agentEditsPresence || location.hash.startsWith('#render')) return () => {};
  const root = document.documentElement;
  const controller = new AbortController();
  const { signal } = controller;
  const active = new Set<number>();
  const history: Run[] = [];
  let humans: number | null = session.room ? null : 1;
  const people = (peers: readonly { id: string; kind: string }[]) => {
    if (signal.aborted) return;
    humans = 1 + new Set(peers.filter((p) => p.kind === 'person' && p.id !== session.peerId).map((p) => p.id)).size;
    root.dataset.animationPeople = String(humans);
  };
  const unwatch = session.room?.onPeers(people);
  if (session.room) void session.room.peers().then(people, () => {});
  else people([]);
  const emit = (change: EditSummary) => {
    if (!editingShown(useWorking.getState())) return;
    const t = Math.round(usePlayback.getState().time * 10) / 10;
    const detail = { t, scene: currentScene(t), ...change };
    root.dataset.animationDid = JSON.stringify(detail);
    window.dispatchEvent(new CustomEvent('animation:did', { detail }));
  };
  let idle = Date.now(),
    linger = false,
    opened = false;
  const reset = () => {
    idle = Date.now();
    linger = false;
  };
  let stored = storedFilmDocuments();
  let view = useVersions.getState().view;
  let previous = filmSource.documents();
  let base: FilmDocuments | null = null;
  let until = 0;
  let remote = false;
  let recentUndo: EditSummary | null = null;
  let undo = topUndo(),
    redo = nextRedo();
  const stopUndo = useUndo.subscribe(() => {
    const a = topUndo(),
      b = nextRedo();
    if (undo && undo === b) recentUndo = { kind: 'undo', what: shortText(undo.label) };
    else if (redo && redo === a) recentUndo = { kind: 'redo', what: shortText(redo.label) };
    undo = a;
    redo = b;
  });
  const stopFilm = filmSource.subscribe((external) => {
    const current = storedFilmDocuments(),
      nextView = useVersions.getState().view;
    if (view !== nextView) {
      base = null;
      view = nextView;
      history.length = 0;
    } else if (stored !== current) {
      if (external) {
        if (useWorking.getState().activity === 'working') remote = true;
      } else {
        base ??= previous;
        until = Date.now() + 500;
      }
      reset();
    }
    stored = current;
    previous = filmSource.documents();
  });
  let last: Run | null = null;
  const stopPlayer = usePlayback.subscribe((now, before) => {
    if (last && (now.time < before.time - 0.05 || now.time > before.time + 1 || !now.playing)) {
      if (repeats(history, { ...last, at: Date.now() }))
        emit({ kind: 'replay', what: 'watched 3 times', from: last.from.toFixed(1), to: last.to.toFixed(1) });
      last = null;
    }
    if (now.playing) {
      last ??= { from: now.time, to: now.time, at: Date.now() };
      last.to = now.time;
    }
  });
  const stopExport = useExport.subscribe((now, was) => {
    if (now.open && !was.open) emit({ kind: 'export-open' });
  });
  function settle() {
    const working = useWorking.getState(),
      comments = useComments.getState();
    const ready = useFilm.getState().stage === 'ready' && working.sync === 'live' && !filmPending();
    const saved = ready && !active.size && working.activity !== 'working';
    if (saved && humans !== null && (remote || !opened)) {
      emit({ kind: 'agent-done', what: remote ? 'updated' : 'opened' });
      remote = false;
      opened = true;
    }
    if (saved && base && Date.now() >= until) {
      const changes = recentUndo ? [recentUndo] : summarizeEdits(base, previous);
      base = null;
      recentUndo = null;
      changes.forEach(emit);
    }
    const quiet =
      humans === 1 &&
      saved &&
      !base &&
      !document.hidden &&
      editingShown(working) &&
      !useExport.getState().open &&
      !usePlayback.getState().playing &&
      !comments.on &&
      !comments.draft &&
      !comments.active &&
      !document.querySelector(
        '[role=dialog]:not([data-toast]),[role=alertdialog]:not([data-toast]),[role=menu],textarea:focus,input:focus,[contenteditable=true]:focus',
      );
    if (!quiet) reset();
    const state = humans !== null && humans > 1 ? 'shared' : quiet && Date.now() - idle > 6000 ? 'true' : '';
    if (state && root.dataset.animationQuiet !== state) root.dataset.animationQuiet = state;
    if (!state && root.hasAttribute('data-animation-quiet')) delete root.dataset.animationQuiet;
    if (quiet && !linger && Date.now() - idle >= 20000) {
      linger = true;
      emit({ kind: 'linger' });
    }
  }
  const options = { signal, capture: true };
  window.addEventListener(
    'pointerdown',
    (e) => {
      active.add(e.pointerId);
      reset();
    },
    options,
  );
  for (const name of ['pointerup', 'pointercancel'] as const)
    window.addEventListener(
      name,
      (e) => {
        active.delete(e.pointerId);
        reset();
      },
      options,
    );
  window.addEventListener(
    'blur',
    () => {
      active.clear();
      reset();
    },
    options,
  );
  for (const name of ['wheel', 'input', 'keydown', 'focus', 'visibilitychange'])
    window.addEventListener(name, reset, { ...options, passive: true });
  const timer = window.setInterval(settle, 300);
  return () => {
    controller.abort();
    unwatch?.();
    stopUndo();
    stopFilm();
    stopPlayer();
    stopExport();
    clearInterval(timer);
    delete root.dataset.animationQuiet;
    delete root.dataset.animationDid;
    delete root.dataset.animationPeople;
  };
}
