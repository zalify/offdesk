/**
 * Live sync and undo: binds the board store to the live board document
 * over the session's `db` capability, and records this person's edits as
 * undo steps.
 *
 * - Local edits arrive through the board store's sink ({@link changeBoard}).
 *   Each becomes one step that records what changed field by field, so
 *   undoing a move never takes back someone else's text edit, and an undo
 *   that would take back text edited elsewhere since leaves that item and
 *   says so. Edits with
 *   the same gesture key merge into one step, including across pauses.
 *   Repeated keyboard edits and follow-up corrections merge in quick succession.
 * - The engine's snapshots flow back into the board store: the board, the
 *   save status, refusals and one-time notices (shown as toasts). Once the
 *   fonts have loaded, the board shown is fitted to them (text wraps widen
 *   to their longest word, shapes grow to fit overflowing text); the fitted
 *   sizes are stored with the next edit of the element.
 * - The agent answers by writing to the store. When this page asked the
 *   agent recently, the agent's writes become one step named
 *   {@link AGENT_STEP_LABEL}, so the person can take back the answer at once.
 * - The save state goes to the Shell (when one frames the page), and the
 *   page asks before closing with unsaved edits outside a Shell.
 * - A copy of the board as saved is kept on this device
 *   ({@link savedCopyCache}), so when the store cannot be reached at load
 *   the board still shows, and edits wait until it can.
 */

import { uiFormat, uiText } from '../i18n/locale.ts';
import { errorToast, toast } from '@openartifactsai/ui';
import type { ChromeCommand } from '@openartifactsai/runtime';
import {
  AGENT_STEP_LABEL,
  applyBoardDiff,
  BOARD_OUT_OF_STORAGE,
  MAX_BOARD_ELEMENTS,
  boardPages,
  createBoardStepCommitter,
  TEXT_KEPT_MESSAGES,
  createCommandHistory,
  createFontFitContent,
  createLiveBoardDocument,
  createStepSaysUndo,
  createTableEditor,
  diffBoardContents,
  pageContent,
  withPageContent,
  planSectionGrowth,
  sectionStillNeedsGrowth,
  type Board,
  type BoardContent,
  type BoardStepCommit,
  type ElementId,
  type HistoryStep,
  type LiveBoardDocument,
  type PageId,
  type LiveSnapshot,
  type LiveCache,
  localStorageCache,
  type StepDocument,
  type SyncChangeEvent,
  type SyncTransport,
} from '@openartifactsai/whiteboard-core';
import { onBoardFontsLoaded } from '../lib/fonts.ts';
import { createSaveWait, shellSaved } from './save-state.ts';
import { setBoardSink, setBoardSnapshot, tellRemoteChange, useBoard, type ChangeOptions, type SyncStatus } from '../state/board.ts';
import { PAGE_MESSAGES, setPageHistory, switchPage } from './pages.ts';
import { useHistory } from '../state/history.ts';
import { goToElement } from './navigation.ts';
import { layoutTableStickers } from '@openartifactsai/whiteboard-core';
import { currentMeasures, useMeasures } from '../state/measures.ts';
import { useSelection } from '../state/selection.ts';
import { focusedItemId, tellRemoteEdit } from './remote-edits.ts';
import { isGestureKey } from '../tools/gesture.ts';
import { askedRecently, useAgent } from './agent.ts';
import { installUndoHandler, redo, undo } from './commands.ts';
import { session } from './session.ts';
import { followArtifactCards } from './linked-artifacts.ts';
import { onShellCommand, setShellReport, useShellDraws } from './shell.ts';
import { boardScope } from './storage-scope.ts';
import { setLayerHistory } from './drawing-layers.ts';
import { flushTableCell, setTableEditor } from './table-edits.ts';

/** Longest pause between keyboard edits or follow-up corrections that still merge. */
export const COALESCE_WINDOW_MS = 1500;
/** The agent's writes count as an answer to this page when it asked within this long. */
export const AGENT_ANSWER_WINDOW_MS = 15 * 60 * 1000;
/** An answer ends after this long without agent writes (while the agent is not working). */
export const AGENT_ANSWER_QUIET_MS = 4000;

/** Options of {@link startSync}. */
export interface SyncOptions {
  /** Speaks a short message to screen readers (undo, redo, refusals). */
  announce?: (message: string) => void;
}

/** The running live board, for code that needs the document itself (exports, checks). */
let live: LiveBoardDocument | null = null;

/** The live board document, or `null` before sync started. */
export function liveBoard(): LiveBoardDocument | null {
  return live;
}

let localChangeRefused = false;

/** Whether the last local change was turned down for going over the board's limit. */
export function lastLocalChangeRefused(): boolean {
  return localChangeRefused;
}

/**
 * The saved copy of this page's board in local storage, filed by the board's
 * {@link boardScope} and the viewer (another account on this browser, or the
 * same one with another role, never opens someone else's copy). Too large a
 * copy is dropped rather than kept stale; storage that is unavailable
 * (private windows, blocked site data) just means no copy.
 */
export function savedCopyCache(key = savedCopyKey()): LiveCache {
  return localStorageCache(key);
}

/** The key of this viewer's saved copy of this board. */
export function savedCopyKey(scope = boardScope()): string {
  const { viewer } = session();
  return `wb-copy:${scope}:${encodeURIComponent(viewer.id)}:${viewer.role}`;
}

/** Board store status for an engine status. */
function storeStatus(snapshot: LiveSnapshot<Board>): SyncStatus {
  switch (snapshot.status) {
    case 'loading':
      return 'loading';
    case 'cached':
      return 'cached';
    case 'offline':
      return 'offline';
    case 'error':
      return 'error';
    default:
      return 'ready';
  }
}

/** The element id a document path names (`elements/<id>`), if any. */
function elementIdOfPath(path: string): ElementId | undefined {
  const match = /^elements\/([^/]+)$/.exec(path);
  return match?.[1];
}

/** A coalescing step still open for merging. */
interface OpenStep {
  /** The run's coalesce key; `undefined` for a step only a follow-up joins. */
  key: string | undefined;
  label: string;
  /** The content before the first edit of the run. */
  start: BoardContent;
  /** The content after the last edit of the run. */
  end: BoardContent;
  step: HistoryStep;
  at: number;
}

/** The agent's answer being gathered into one step. */
interface AgentAnswer {
  /** The page the answer is recorded on. */
  page: PageId;
  /** That page's content before the agent's first write. */
  before: BoardContent;
  ids: Set<ElementId>;
  timer: ReturnType<typeof setTimeout> | undefined;
}

const views = new WeakMap<BoardContent, Map<PageId, BoardContent>>();

/** One page of the board's content, the same object while the content is. */
function viewOf(content: BoardContent, page: PageId): BoardContent {
  let byPage = views.get(content);
  if (byPage === undefined) views.set(content, (byPage = new Map()));
  let view = byPage.get(page);
  if (view === undefined) byPage.set(page, (view = pageContent(content, page)));
  return view;
}

/** True when two contents differ in their pinned style or snap to grid alone (neither is an undo step). */
function onlyBoardWideChanged(previous: BoardContent, next: BoardContent): boolean {
  return (
    next.elements === previous.elements &&
    next.timer === previous.timer &&
    next.inks === previous.inks &&
    next.claimed === previous.claimed &&
    next.pages === previous.pages &&
    next.paged === previous.paged
  );
}

/**
 * Starts syncing the board over the session's document store and installs
 * undo. Resolves nothing; the board store shows `loading` until the first
 * snapshot is in. Returns a function that flushes and stops.
 */
export function startSync(options: SyncOptions = {}): () => void {
  const { db, canEdit } = session();
  const announce = options.announce ?? (() => {});
  const stops: Array<() => void> = [followArtifactCards()];

  // ---- the agent's answers --------------------------------------------------------------------------------------

  // ---- the board as shown (fitted to the loaded fonts) -----------------------------------------------------------

  let fitContent = createFontFitContent();
  let localWrite = false;
  function writeContent(content: BoardContent): boolean {
    localWrite = true;
    try {
      const accepted = doc.setContent(content);
      if (accepted) shown();
      return accepted;
    } finally {
      localWrite = false;
    }
  }
  let fontsReady = document.fonts?.status === 'loaded';
  let lastRaw: Board | undefined;
  let lastShown: Board | undefined;
  /** The document's board, fitted to the fonts once they have loaded. */
  const shown = (): Board => {
    const raw = doc.value();
    if (!fontsReady) return raw;
    if (raw === lastRaw && lastShown !== undefined) return lastShown;
    const content = fitContent(raw.content, localWrite);
    lastRaw = raw;
    lastShown = content === raw.content ? raw : { title: raw.title, content };
    return lastShown;
  };

  let answer: AgentAnswer | null = null;
  let commit: BoardStepCommit | null = null;

  const closeAnswer = (): void => {
    const current = answer;
    if (!current || !commit) return;
    answer = null;
    if (current.timer !== undefined) clearTimeout(current.timer);
    const record = commit;
    onStepPage(current.page, () => {
      const now = stepDoc.content();
      if (current.ids.size > 0 && now !== current.before) record(AGENT_STEP_LABEL, current.before, now, current.ids);
    });
  };

  const armAnswerEnd = (): void => {
    if (!answer) return;
    if (answer.timer !== undefined) clearTimeout(answer.timer);
    answer.timer = setTimeout(() => {
      if (useAgent.getState().busy) armAnswerEnd();
      else closeAnswer();
    }, AGENT_ANSWER_QUIET_MS);
  };

  /** Called with an agent change before the engine applies it (the document still holds the content before). */
  const noteAgentChange = (event: SyncChangeEvent): void => {
    if (!canEdit || !askedRecently(AGENT_ANSWER_WINDOW_MS)) return;
    const ids = Object.keys(event.changes).flatMap((path) => elementIdOfPath(path) ?? []);
    if (ids.length === 0) return;
    answer ??= { page: useBoard.getState().page, before: viewOf(shown().content, useBoard.getState().page), ids: new Set(), timer: undefined };
    for (const id of ids) answer.ids.add(id);
    armAnswerEnd();
  };

  stops.push(
    useAgent.subscribe((state, previous) => {
      if (previous.busy && !state.busy && answer) armAnswerEnd();
    }),
  );

  // ---- the document -----------------------------------------------------------------------------------------------

  const transport: SyncTransport = {
    get: (path) => db.get(path),
    list: (collection) => db.list(collection),
    listing: async (collection) => (db.listing ? db.listing(collection) : { documents: await db.list(collection) }),
    // Paths come from the board codec, which only writes well-formed document paths.
    write: (writes) => db.write(writes as Parameters<typeof db.write>[0]),
    onChange: (listener) =>
      db.onChange((event) => {
        if (event.author === 'agent') noteAgentChange(event);
        listener(event);
      }),
  };
  const doc = createLiveBoardDocument({
    transport,
    cache: savedCopyCache(),
    readOnly: !canEdit,
    measures: currentMeasures,
    initial: useBoard.getState().whole,
    formatTime: (epochMs) => new Date(epochMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
  });
  live = doc;

  // ---- history ----------------------------------------------------------------------------------------------------

  const raw = createCommandHistory();
  const { undo: history, stepSays } = createStepSaysUndo(raw, announce);
  let lastSeeded: HistoryStep | undefined;
  let refused = false;
  // Steps read and write the board as shown, so an edit's `before` is what the person saw. A step works on the page it was
  // made on: `stepPage` while it runs, the open page otherwise.
  let stepPage: PageId | undefined;
  const currentStepPage = (): PageId => stepPage ?? useBoard.getState().page;
  const stepDoc: StepDocument = {
    content: () => viewOf(shown().content, currentStepPage()),
    setContent(view) {
      const page = currentStepPage();
      const whole = shown().content;
      return writeContent(withPageContent(whole, page, viewOf(whole, page), view));
    },
  };
  /** Runs `action` with the steps' document on `page`. */
  function onStepPage<T>(page: PageId, action: () => T): T {
    const outer = stepPage;
    stepPage = page;
    try {
      return action();
    } finally {
      stepPage = outer;
    }
  }
  /** Opens the page of a step made on another page instead of applying it; true when it did. */
  const showStepPage = (page: PageId, direction: 'undo' | 'redo'): boolean => {
    const { whole, page: open } = useBoard.getState();
    if (page === open) return false;
    const listed = boardPages(whole.content).find((each) => each.id === page);
    if (listed === undefined) return false;
    switchPage(page);
    const message = PAGE_MESSAGES.stepIsOn(direction, listed.name);
    toast.add({ title: message });
    announce(message);
    return true;
  };
  /** `step`, tied to the page open now. */
  const onPage = (step: HistoryStep): HistoryStep => {
    const page = useBoard.getState().page;
    return {
      ...(step.label !== undefined ? { label: step.label } : {}),
      do: () => onStepPage(page, () => step.do()),
      undo: () => onStepPage(page, () => step.undo()),
      canDo: () => !showStepPage(page, 'redo') && onStepPage(page, () => step.canDo?.() ?? true),
      canUndo: () => !showStepPage(page, 'undo') && onStepPage(page, () => step.canUndo?.() ?? true),
    };
  };
  const pagedHistory = { seed: (step: HistoryStep) => history.seed(onPage(step)) };
  setPageHistory({ seed: (step) => history.seed(step), stepSays });
  stops.push(() => setPageHistory(null));
  commit = createBoardStepCommitter(
    stepDoc,
    {
      seed(step) {
        const tied = onPage(step);
        lastSeeded = tied;
        history.seed(tied);
      },
    },
    {
      onRefused(message) {
        refused = true;
        localChangeRefused = true;
        toast.add({ title: message });
        announce(message);
      },
      growth: {
        plan: (elements, changed) => planSectionGrowth(elements, changed, currentMeasures()),
        stillNeedsGrowth: (elements, section, size, moved) => sectionStillNeedsGrowth(elements, section, size, currentMeasures(), moved),
      },
      onTextKept(direction) {
        const message = TEXT_KEPT_MESSAGES[direction];
        stepSays(message);
        toast.add({ title: message });
      },
    },
  );
  const commitStep = commit;

  let open: OpenStep | null = null;
  /** Steps that select items again when they are undone. */
  const reselectAfterUndo = new WeakMap<HistoryStep, readonly ElementId[]>();

  // Table content records steps of its own (board steps leave cells, rows and columns as the document has them).
  const tables = createTableEditor(stepDoc, pagedHistory, {
    onRefused(message) {
      toast.add({ title: message });
      announce(message);
    },
  });
  /** Ends the open run and the agent's answer, so a table or layer step lands after them. */
  const beforeTableEdit = (): void => {
    open = null;
    closeAnswer();
  };
  setTableEditor({
    has: tables.has,
    typeCell: (...args) => (beforeTableEdit(), tables.typeCell(...args)),
    setCell: (...args) => (beforeTableEdit(), tables.setCell(...args)),
    setCells: (...args) => (beforeTableEdit(), tables.setCells(...args)),
    addRow: (...args) => (beforeTableEdit(), tables.addRow(...args)),
    addCol: (...args) => (beforeTableEdit(), tables.addCol(...args)),
    removeRow: (...args) => (beforeTableEdit(), tables.removeRow(...args)),
    removeCol: (...args) => (beforeTableEdit(), tables.removeCol(...args)),
    colWidth: (...args) => (beforeTableEdit(), tables.colWidth(...args)),
    fill: (...args) => (beforeTableEdit(), tables.fill(...args)),
    setFills: (...args) => (beforeTableEdit(), tables.setFills(...args)),
    setHeat: (...args) => (beforeTableEdit(), tables.setHeat(...args)),
    removeLines: (...args) => (beforeTableEdit(), tables.removeLines(...args)),
    duplicateLines: (...args) => (beforeTableEdit(), tables.duplicateLines(...args)),
    moveLine: (...args) => (beforeTableEdit(), tables.moveLine(...args)),
    moveLines: (...args) => (beforeTableEdit(), tables.moveLines(...args)),
    setHead: (...args) => (beforeTableEdit(), tables.setHead(...args)),
    setAlign: (...args) => (beforeTableEdit(), tables.setAlign(...args)),
    setAligns: (...args) => (beforeTableEdit(), tables.setAligns(...args)),
  });
  stops.push(() => {
    flushTableCell();
    setTableEditor(null);
  });
  // Layer edits record steps of their own too (undoing one takes back only that layer).
  setLayerHistory({ begin: beforeTableEdit, seed: (step) => pagedHistory.seed(step) });
  stops.push(() => setLayerHistory(null));

  /**
   * Records a local edit as a step, merging it into the open run when the
   * key matches.
   *
   * The edit always applies as a step of its own first, against the
   * document as it is now. Only then do that step and the run's step become
   * one step from where the run started. (Committing straight from the
   * run's start would rebase the edit onto the document, and a table's
   * cells rebase to what the document holds, dropping the new text.)
   */
  const commitLocal = (before: BoardContent, after: BoardContent, change: ChangeOptions): void => {
    closeAnswer();
    const now = Date.now();
    const coalesce = change.coalesce;
    const sameKey = coalesce !== undefined && open?.key === coalesce;
    const joins = open !== null && (
      (sameKey && isGestureKey(coalesce)) ||
      (now - open.at <= COALESCE_WINDOW_MS && (sameKey || change.follows === true))
    );
    const run = joins ? open : null;
    const label = change.follows === true && run ? run.label : (change.label ?? uiText('Edit'));
    const key = change.follows === true && run ? run.key : change.coalesce;
    lastSeeded = undefined;
    refused = false;
    localChangeRefused = false;
    if (!commitStep(label, before, after)) {
      if (!refused) writeContent(after);
      return;
    }
    open = null;
    let step = lastSeeded;
    let start = before;
    // Join the run only when its step is right below this one (nothing else was recorded between).
    if (run && step !== undefined && raw.above(run.step)?.length === 1 && raw.drop(step) && raw.drop(run.step)) {
      lastSeeded = undefined;
      // Keep remote changes that arrived between the two local edits out of the undo step.
      const intervening = run.end === before ? null : diffBoardContents(run.end, before);
      start = intervening ? applyBoardDiff(run.start, intervening, 'forward') : run.start;
      // `false`: the run ended where it began (dragged back), so it leaves no step.
      step = commitStep(label, start, stepDoc.content()) ? lastSeeded : undefined;
    }
    if (step !== undefined) open = { key, label, start, end: stepDoc.content(), step, at: now };
    if (step !== undefined && change.reselectOnUndo !== undefined && change.reselectOnUndo.length > 0) reselectAfterUndo.set(step, change.reselectOnUndo);
  };

  const publishHistory = (): void => {
    useHistory.setState({ canUndo: raw.canUndo(), canRedo: raw.canRedo(), undoLabel: undefined, redoLabel: raw.waiting().at(-1)?.label, redoDepth: raw.redoDepth() });
    setShellReport({
      actions: [
        { id: 'undo', disabled: !raw.canUndo() },
        { id: 'redo', disabled: !raw.canRedo() },
        { id: 'save_now', disabled: doc.getSnapshot().pending === 0 },
      ],
    });
  };
  stops.push(
    history.subscribe(() => {
      publishHistory();
      useHistory.setState((state) => ({ changes: state.changes + 1 }));
    }),
  );
  stops.push(
    installUndoHandler({
      undo() {
        open = null;
        closeAnswer();
        flushTableCell();
        const depth = raw.redoDepth();
        history.undo();
        const undone = raw.redoDepth() === depth + 1 ? raw.waiting().at(-1) : undefined;
        const back = undone === undefined ? undefined : reselectAfterUndo.get(undone);
        if (back !== undefined) {
          const { byId } = useBoard.getState();
          const present = back.filter((id) => byId.has(id));
          if (present.length > 0) useSelection.getState().select(present);
        }
      },
      redo() {
        open = null;
        closeAnswer();
        history.redo();
      },
    }),
  );

  // ---- board store ⇄ document -------------------------------------------------------------------------------------

  let lastNotice = 0;
  // Out of storage: an error that stays until saving works again. A board holding more items than it shows: said
  // once, a moment after it loads.
  let storageToast: string | undefined;
  let moreTold = false;
  let moreTimer: ReturnType<typeof setTimeout> | undefined;
  let moreToast: string | undefined;
  const tellStorage = (snapshot: LiveSnapshot<Board>): void => {
    const full = canEdit && snapshot.refusal === BOARD_OUT_OF_STORAGE;
    if (full && storageToast === undefined) storageToast = errorToast(SYNC_MESSAGES.outOfStorage, 0);
    else if (!full && storageToast !== undefined) {
      toast.close(storageToast);
      storageToast = undefined;
    }
    if (moreTold || snapshot.loadState !== 'live' || !doc.holdsMore()) return;
    moreTold = true;
    moreTimer = setTimeout(() => {
      moreToast = toast.add({ title: canEdit ? SYNC_MESSAGES.holdsMore : SYNC_MESSAGES.holdsMoreRead, timeout: 0 });
    }, HOLDS_MORE_SAY_MS);
  };
  stops.push(() => {
    clearTimeout(moreTimer);
    for (const id of [storageToast, moreToast]) if (id !== undefined) toast.close(id);
  });
  // Edits kept on this page while the store is out of reach: say why, and count down to calling them not saved.
  const saveWait = createSaveWait();
  let meetingRevision: string | undefined;
  let lastMeetingNotice = -Infinity;
  let takingNotes = false;
  const noteMeeting = (content: BoardContent): void => {
    const revision = content.meeting;
    if (!revision || revision.digest === meetingRevision) return;
    meetingRevision = revision.digest;
    const now = Date.now();
    const recent = !revision.finished && revision.at !== undefined && Math.abs(now - revision.at) < 300000;
    if (recent && !takingNotes) announce(uiText('The agent is taking notes'));
    takingNotes = recent;
    const section = content.elements.find(item => item.id === revision.latest);
    if (!recent || section?.type !== 'container' || now - lastMeetingNotice < 30000) return;
    lastMeetingNotice = now;
    const title = section.text ? uiFormat`The agent now updates a new \u201c${section.text}\u201d section.` : uiText('The agent now updates a new section.');
    toast.add({ title, actionProps: { children: uiText('Go to section'), onClick: () => { goToElement(section.id); } } });
  };
  let overdueTimer: ReturnType<typeof setTimeout> | undefined;
  const publish = (): void => {
    const snapshot = doc.getSnapshot();
    tellStorage(snapshot);
    if (snapshot.loadState === 'live') noteMeeting(snapshot.value.content);
    const now = Date.now();
    const wait = saveWait(snapshot, navigator.onLine !== false, now);
    clearTimeout(overdueTimer);
    overdueTimer = wait.overdueAt === undefined ? undefined : setTimeout(publish, Math.max(0, wait.overdueAt - now));
    setBoardSnapshot(shown(), {
      status: storeStatus(snapshot),
      refusal: snapshot.refusal ?? null,
      pending: snapshot.pending,
      error: snapshot.loadState === 'failed' ? snapshot.message : null,
      saveWhy: wait.why ?? null,
      saveOverdue: wait.overdue,
    });
    if (snapshot.notice && snapshot.notice.id !== lastNotice) {
      lastNotice = snapshot.notice.id;
      toast.add({ title: snapshot.notice.message });
    }
    setShellReport({
      saved: shellSaved(snapshot, wait),
      savedWhy: wait.why,
      leaveLosesWork: snapshot.pending > 0,
      hasContent: snapshot.value.content.elements.length > 0,
    });
    publishHistory();
  };
  // Going offline or online changes what the board says about waiting edits.
  window.addEventListener('online', publish);
  window.addEventListener('offline', publish);
  stops.push(() => {
    clearTimeout(overdueTimer);
    window.removeEventListener('online', publish);
    window.removeEventListener('offline', publish);
  });
  stops.push(
    doc.subscribe((change) => {
      const { board: previous, byId: byIdBefore } = useBoard.getState();
      const place = change.remote && change.valueChanged ? { editing: useSelection.getState().editing, on: focusedItemId() } : undefined;
      publish();
      if (change.remote && change.valueChanged) {
        const { board, byId } = useBoard.getState();
        useSelection.getState().prune((id) => byId.has(id));
        if (place !== undefined) tellRemoteEdit(place, byIdBefore, byId, announce);
        tellRemoteChange(board, previous);
      }
    }),
  );

  // Fonts that arrive later (a board font first used by a remote edit) refit too.
  stops.push(onBoardFontsLoaded(() => {
    fontsReady = true;
    lastRaw = undefined;
    fitContent = createFontFitContent();
    publish();
  }));

  setBoardSink((next, previous, change) => {
    if (next.title !== previous.title) doc.setTitle(next.title);
    if (next.content.pinnedStyle !== previous.content.pinnedStyle) doc.setPinnedStyle(next.content.pinnedStyle ?? false);
    if (next.content.snap !== previous.content.snap) doc.setSnap(next.content.snap === true);
    if (next.content !== previous.content && !onlyBoardWideChanged(previous.content, next.content)) {
      const { page } = useBoard.getState();
      if (change.history === false) writeContent(next.content);
      else commitLocal(viewOf(previous.content, page), viewOf(next.content, page), change);
    }
    // The document may have refused (loading, read-only, full) or normalized the edit.
    if (useBoard.getState().whole !== shown()) publish();
  });
  stops.push(() => setBoardSink(null));
  // The first layout can use estimated line counts. Once the actual row
  // heights arrive, resolve votes again without creating an undo step.
  stops.push(useMeasures.subscribe(({ measures }, previous) => {
    if (measures === previous.measures) return;
    const { board, whole, page, status } = useBoard.getState();
    if (status !== 'ready' || !board.content.elements.some((s) => s.type === 'sticker' && s.cell)) return;
    const elements = layoutTableStickers(board.content.elements, measures, false);
    if (elements === board.content.elements) return;
    const next = withPageContent(whole.content, page, board.content, { ...board.content, elements: [...elements] });
    if (canEdit) writeContent(next);
    else setBoardSnapshot({ ...whole, content: next });
  }));
  publish();

  // ---- the Shell and leaving --------------------------------------------------------------------------------------

  stops.push(
    onShellCommand((command: ChromeCommand) => {
      if (command.cmd === 'rename') {
        // Edit details: the board's own title (board/meta), which the artifact's name follows.
        const title = command.title.trim();
        const state = !canEdit ? 'refused' : title !== '' && doc.setTitle(title) ? 'done' : 'failed';
        if (command.request !== undefined) session().shell?.renameState(command.request, state);
        return;
      }
      if (command.cmd !== 'action') return;
      if (command.id === 'undo') undo();
      else if (command.id === 'redo') redo();
      else if (command.id === 'save_now') {
        doc.retry();
        void doc.flush();
      }
    }),
  );

  const onBeforeUnload = (event: BeforeUnloadEvent): void => {
    if (doc.getSnapshot().pending === 0) return;
    void doc.flush();
    // A Shell asks before closing on its own (it has `leaveLosesWork`).
    if (!useShellDraws.getState().framed) event.preventDefault();
  };
  const onHide = (): void => {
    if (document.visibilityState === 'hidden') void doc.flush();
  };
  window.addEventListener('beforeunload', onBeforeUnload);
  document.addEventListener('visibilitychange', onHide);
  stops.push(() => {
    window.removeEventListener('beforeunload', onBeforeUnload);
    document.removeEventListener('visibilitychange', onHide);
  });

  return () => {
    closeAnswer();
    for (const stop of stops.reverse()) stop();
    void doc.flush().finally(() => doc.dispose());
    if (live === doc) live = null;
  };
}

/** How long after loading a board that holds more items than it shows says so, ms. */
const HOLDS_MORE_SAY_MS = 3000;

/** What saving says beyond the status badge. */
export const SYNC_MESSAGES = {
  outOfStorage: uiText('Couldn\u2019t save because this board is out of storage. Keep this tab open and delete some items, like long pen strokes, drawings, or web embeds.'),
  holdsMore: uiFormat`Some items aren\u2019t shown, because a board shows up to ${MAX_BOARD_ELEMENTS.toLocaleString('en-US')}. To see them, delete some items and reload the page.`,
  holdsMoreRead: uiFormat`Some items aren\u2019t shown, because a board shows up to ${MAX_BOARD_ELEMENTS.toLocaleString('en-US')}.`,
} as const;

/** Retries a failed load or parked writes now (the status badge's retry). */
export function retrySync(): void {
  live?.retry();
}

/** Writes waiting edits now (a gesture ended: others should see where it landed soon). */
export function flushSync(): void {
  void live?.flush();
}
