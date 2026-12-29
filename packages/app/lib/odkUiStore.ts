import { create } from "zustand";
import { sameTaskKeys } from "@/lib/chatTaskMentions";
import type { AgentBrowserView, LocalAgentTaskRecord } from "@offdesk/shared";
import type { ChatArtifactItem } from "@/lib/chatArtifacts";
import type { OpenArtifactType } from "@/lib/openArtifactsApi";
import type { AdoptAgentDialogState } from "@/components/PrecisionAdoptAgentDialog.web";
import type { SettingsSection } from "@/lib/settingsSections";
import type { WorkItemLink } from "@/lib/workItemLinks";
import type { OutputsFilter } from "@/lib/outputsList";
import { ORG_OVERVIEW_SCOPE_ID } from "@/lib/unifiedSpaces";
import { reorderVisiblePinnedIds } from "@/lib/pinnedOrder";
import {
  MAX_PINNED_THREADS,
  PINNED_THREADS_SETTING,
  normalizePinnedThreadIds,
  parsePinnedThreadsSetting,
  type PinnedThreadsOp,
} from "@/lib/pinnedThreadsSync";
import {
  DEFAULT_COMMAND_GRID_STATE,
  readPersistedCommandGrid,
  writePersistedCommandGrid,
  type CommandGridMode,
  type PersistedCommandGridState,
} from "@/lib/commandGrid";

export type { SettingsSection };

/** The 问题反馈 dialog: where it was opened and the error that led there. */
export interface FeedbackDialogState {
  source: "sidebar" | "settings" | "palette" | "error" | "hint";
  /** The error notice it was opened from, put in the description to start. */
  errorText?: string | null;
  /** Bumped on each open, so the form starts fresh. */
  seq: number;
}

/** A file just exported on iOS, shown in the app before it's shared. */
export interface ExportedFileState {
  filename: string;
  mime: string;
  blobUrl: string;
  share: () => Promise<void>;
  /** What the file is missing, if anything. */
  note?: string;
}

const ACTIVE_THREAD_STORAGE_KEY = "odk.precision.activeThreadId";
const PINNED_THREADS_STORAGE_KEY = "odk.precision.pinnedThreadIds";
export {
  MAX_PINNED_THREADS,
  PINNED_THREADS_SETTING,
  parsePinnedThreadsSetting,
  type PinnedThreadsOp,
};

let persistPinnedThreadsToHub: ((ids: string[]) => void) | null = null;
let onPinnedThreadsMutation: ((op: PinnedThreadsOp) => void) | null = null;

export function setPinnedThreadsPersistence(
  fn: ((ids: string[]) => void) | null,
): void {
  persistPinnedThreadsToHub = fn;
}

export function setPinnedThreadsMutationHandler(
  fn: ((op: PinnedThreadsOp) => void) | null,
): void {
  onPinnedThreadsMutation = fn;
}

function uniquePinKeys(
  primaryId: string,
  aliases?: readonly string[],
): string[] {
  const out: string[] = [];
  const add = (value: string | null | undefined) => {
    const trimmed = value?.trim();
    if (trimmed && !out.includes(trimmed)) out.push(trimmed);
  };
  add(primaryId);
  if (aliases) {
    for (const alias of aliases) add(alias);
  }
  return out;
}

/**
 * Pins live in the Hub's settings (`pinned.threads`). Older versions kept them in
 * this browser's storage too: taken once, so the bridge can hand them to a Hub
 * that has none, and removed.
 */
function takeLegacyPinnedThreadIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PINNED_THREADS_STORAGE_KEY);
    window.localStorage.removeItem(PINNED_THREADS_STORAGE_KEY);
    return parsePinnedThreadsSetting(raw);
  } catch {
    return [];
  }
}

function readInitialActiveThreadId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(ACTIVE_THREAD_STORAGE_KEY);
  } catch {
    return null;
  }
}

function persistActiveThreadId(next: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (next) {
      window.sessionStorage.setItem(ACTIVE_THREAD_STORAGE_KEY, next);
    } else {
      window.sessionStorage.removeItem(ACTIVE_THREAD_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted WebViews
  }
}

export interface FocusedFileTarget {
  machineId: string;
  path: string;
  cwd?: string;
  /** A directory (a chat link to a folder) opens the file browser there, not the preview. */
  kind?: "file" | "dir";
  /** Bumped on each open, so following the same folder link again goes back to it. */
  seq?: number;
}

export interface FocusedTaskTarget {
  taskId: string;
  /** The list it's in, by id. */
  listId?: string;
  /** The conversation it was opened from: the way back leads there. */
  fromThreadId?: string;
  seq: number;
}

/** Settings › MCP 服务 opened from elsewhere (a conversation whose MCP server failed). */
export interface McpServersFocus {
  /** The computer whose servers to show. */
  machineId: string | null;
  /** The server to point at. */
  serverName: string | null;
  seq: number;
}

/** `McpServersFocus.seq`: never repeats, even after the focus is cleared. */
let mcpServersFocusSeq = 0;

export interface ProjectsPlace {
  /** The tasks page is shown, in place of the projects. */
  showTasks: boolean;
  /** The project open beside the list; none while the list is all there is. */
  projectId: string | null;
  /** 全部成员 is open beside the list, in place of a project. */
  roster: boolean;
  /** The AI employee whose page is open, from a project's members or from 全部成员. */
  agentId: string | null;
}

export interface FocusedDocTarget {
  docId: string;
  listKey?: string;
  seq: number;
}

export type OdkPrimaryNav =
  | "chat"
  | "bots"
  | "tasks"
  | "docs"
  | "files"
  | "settings";

/** An output to open beside a conversation, or a new one to make there. */
export interface ChatArtifactRequest {
  threadId: string;
  open?: Pick<ChatArtifactItem, "kind" | "id" | "title">;
  create?: "doc" | "database" | OpenArtifactType;
}

export type OdkStageTab =
  | "summary"
  | "agent"
  | "canvas"
  | "doc"
  | "task"
  | "files"
  | "terminal";

export type OdkDossierSubTab = "soul" | "rules" | "memory" | "learning";

export interface FocusedDossierTab {
  tab: OdkDossierSubTab;
  seq: number;
}

/**
 * A tapped banner / inline action: running, or how its last run ended. Kept here (not
 * in the button's own state) so it survives the banner re-rendering or remounting, and
 * any view showing the same action (list row, detail panel) shows the same state.
 */
export interface OdkActionState {
  status: "running" | "done" | "failed";
  at: number;
  error?: string;
}

/** The desktop main column: the live terminal, or the chat built from its transcript. */
export type ThreadMainView = "terminal" | "chat";

/**
 * A conversation made with New Terminal is always its terminal. Every other
 * conversation shows its chat unless switched to the terminal.
 */
export function resolveThreadMainView(
  views: Readonly<Record<string, ThreadMainView>>,
  threadId: string | null | undefined,
  madeWithNewTerminal: boolean,
): ThreadMainView {
  if (!threadId) return "chat";
  if (madeWithNewTerminal) return "terminal";
  return views[threadId] ?? "chat";
}

export interface OdkUiState {
  // ── Navigation, Stage & Scope ─────────────────────────────────────────
  activeNav: OdkPrimaryNav;
  activeStageTab: OdkStageTab;
  stageOpen: boolean;
  stageMaximized: boolean;
  selectedAgentId: string | null;
  /**
   * What the desktop main column shows for each agent conversation, when switched
   * from the default chat (OFF-194). Kept in memory only.
   */
  threadMainViews: Record<string, ThreadMainView>;
  /** Terminals just created here: fit them to their pane once they first paint. */
  fitOnOpenTerminalIds: Record<string, true>;
  activeThreadId: string | null;
  /** The tasks each open chat names (refs and ids, the latest first): see `chatTaskMentions`. */
  chatTaskKeys: Record<string, readonly string[]>;
  pinnedThreadIds: string[];
  /** Horizontal Stacked Panes layout mode & open thread stack (desktop wide screens). */
  commandGridMode: CommandGridMode;
  commandGridSlotIds: string[];
  commandGridFocusedSlot: number;
  activeSpaceId: string;
  /** Views that want the whole phone screen (a doc's canvas) and hide the dock. */
  phoneDockHiders: number;
  /** Number of active chat artifact split views requesting foldable master-pane yield. */
  foldableArtifactSplitCount: number;
  /** Bumped by tapping 消息 while its list shows: the list scrolls to the next unread row. */
  inboxJumpSeq: number;
  jumpToNextUnread: () => void;
  /** Bumped when search / deep-link opens a chat: expands collapsed sections, scrolls it into view, and briefly highlights it. */
  inboxLocateSeq: number;
  inboxLocateRowId: string | null;
  locateInboxRow: (rowId: string) => void;
  /** Asked for from the chat's title or its 摘要 tab; the conversation's chat does it and clears it. */
  chatArtifactRequest: ChatArtifactRequest | null;
  setChatArtifactRequest: (request: ChatArtifactRequest | null) => void;
  /** The live browser viewport picked on this device; null follows the screen (phone page on a phone). */
  agentBrowserView: AgentBrowserView | null;
  setAgentBrowserView: (view: AgentBrowserView) => void;
  customOrgName: string | null;
  /** The page open in Settings; `null` is the list (phone) or 这台设备 (wide). */
  settingsSection: SettingsSection | null;
  setSettingsSection: (section: SettingsSection | null) => void;
  mcpServersFocus: McpServersFocus | null;
  /** Opens Settings › MCP 服务 on that computer, checking its servers. */
  openMcpServers: (target: { machineId?: string | null; serverName?: string | null }) => void;
  /** The MCP 服务 page has shown it. */
  clearMcpServersFocus: () => void;
  focusedFileTarget: FocusedFileTarget | null;
  focusedTaskTarget: FocusedTaskTarget | null;
  focusedDocTarget: FocusedDocTarget | null;
  /** Where the 项目 page is: the project open in it, or the tasks page it leads to. */
  projectsPlace: ProjectsPlace;
  focusedDossierTab: FocusedDossierTab | null;
  /** The task open in a conversation's side panel, as the link that opened it named it. */
  focusedWorkItem: WorkItemLink | null;
  composerDraftsByThread: Record<string, string>;
  /**
   * Folded subtask rows in the conversation list, by the conversation that started them:
   * opened (`true`) or closed (`false`) by hand. Unset follows whether the open
   * conversation is one of them.
   */
  subtaskGroupsExpanded: Record<string, boolean>;
  /** The conversation list shows its done side chats and subtasks (已收起 N 个 opened). */
  foldedDoneThreadsShown: boolean;
  /** Tapped actions by key, e.g. "task-ai:retry-save:<taskId>" (see `runTrackedAction`). */
  actionStates: Record<string, OdkActionState>;

  // ── Global Dialogs & Overlays ─────────────────────────────────────────
  /** The 新对话 page is in place of the open chat. */
  newChatOpen: boolean;
  newAgentOpen: boolean;
  newTaskOpen: boolean;
  connectionDialogOpen: boolean;
  /** The phone panel beside the chat: opened or closed by hand, or `null` (first run decides). */
  phonePanelOpen: boolean | null;
  /** Which kind the 产出 page shows; kept while the app is open, so coming back finds it. */
  outputsFilter: OutputsFilter;
  /** A message a screen outside the chat just sent, to show there until the transcript has it. */
  sentTurn: { threadId: string; text: string } | null;
  handoffTargetThread: LocalAgentTaskRecord | null;
  adoptDialog: AdoptAgentDialogState | null;
  /** 问题反馈 (OFF-176): open, and what it was opened from (see lib/feedbackOpen.ts). */
  feedback: FeedbackDialogState | null;
  exportedFile: ExportedFileState | null;

  // ── Unified Dispatcher Actions ────────────────────────────────────────
  setActiveNav: (nav: OdkPrimaryNav) => void;
  setActiveStageTab: (tab: OdkStageTab) => void;
  setStageOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  setStageMaximized: (max: boolean | ((prev: boolean) => boolean)) => void;
  setSelectedAgentId: (agentId: string | null) => void;
  setThreadMainView: (threadId: string, view: ThreadMainView) => void;
  setChatTaskKeys: (threadId: string, keys: readonly string[]) => void;
  requestFitOnOpen: (terminalId: string) => void;
  /** True once per requested terminal: the caller fits it. */
  takeFitOnOpen: (terminalId: string) => boolean;
  setActiveThreadId: (
    next: string | null | ((prev: string | null) => string | null),
  ) => void;
  togglePinThread: (threadId: string, aliases?: readonly string[]) => void;
  unpinThread: (threadId: string, aliases?: readonly string[]) => void;
  reorderPinnedThreads: (nextVisibleIds: readonly string[]) => void;
  hydratePinnedThreadIds: (ids: readonly string[]) => void;
  setCommandGridState: (next: Partial<PersistedCommandGridState>) => void;
  setActiveSpaceId: (spaceId: string) => void;
  /** Hides the phone dock until the returned release is called. */
  hidePhoneDock: () => () => void;
  /** Signals that an inline chat artifact split is open so foldable auto-yields its left list. */
  holdFoldableArtifactSplit: () => () => void;
  setCustomOrgName: (name: string | null) => void;
  setFocusedFileTarget: (target: FocusedFileTarget | null) => void;
  focusTask: (taskId: string, listId?: string, fromThreadId?: string) => void;
  clearFocusedTask: () => void;
  focusDoc: (docId: string, listKey?: string) => void;
  clearFocusedDoc: () => void;
  setProjectsPlace: (place: Partial<ProjectsPlace>) => void;
  focusDossierTab: (tab: OdkDossierSubTab) => void;
  clearFocusedDossierTab: () => void;
  setFocusedWorkItem: (link: WorkItemLink | null) => void;
  setComposerDraft: (
    threadKey: string,
    next: string | ((prev: string) => string),
  ) => void;
  setSubtaskGroupExpanded: (parentId: string, expanded: boolean) => void;
  setFoldedDoneThreadsShown: (shown: boolean) => void;
  /**
   * Runs a tapped action under `key`: marks it running (a second tap while it runs is
   * ignored), then done or failed. Its error is kept in the state, not thrown.
   */
  runTrackedAction: (key: string, run: () => unknown) => Promise<void>;
  clearActionState: (key: string) => void;

  setNewChatOpen: (open: boolean) => void;
  setNewAgentOpen: (open: boolean) => void;
  setNewTaskOpen: (open: boolean) => void;
  setConnectionDialogOpen: (open: boolean) => void;
  setPhonePanelOpen: (open: boolean) => void;
  setSentTurn: (turn: { threadId: string; text: string } | null) => void;
  setHandoffTargetThread: (thread: LocalAgentTaskRecord | null) => void;
  setAdoptDialog: (
    next:
      | AdoptAgentDialogState
      | null
      | ((prev: AdoptAgentDialogState | null) => AdoptAgentDialogState | null),
  ) => void;

  setFeedback: (next: FeedbackDialogState | null) => void;
  setOutputsFilter: (next: OutputsFilter) => void;

  /** Reset store state to clean defaults (used in unit tests). */
  resetUiStore: () => void;
}

function createInitialDataState() {
  const initialGrid = readPersistedCommandGrid();
  return {
    activeNav: "chat" as OdkPrimaryNav,
    activeStageTab: "summary" as OdkStageTab,
    stageOpen: false,
    stageMaximized: false,
    selectedAgentId: null as string | null,
    threadMainViews: {} as Record<string, ThreadMainView>,
    fitOnOpenTerminalIds: {} as Record<string, true>,
    activeThreadId: readInitialActiveThreadId(),
    chatTaskKeys: {} as Record<string, readonly string[]>,
    pinnedThreadIds: takeLegacyPinnedThreadIds(),
    commandGridMode: initialGrid.mode,
    commandGridSlotIds: initialGrid.slotIds,
    commandGridFocusedSlot: initialGrid.focusedSlot,
    activeSpaceId: ORG_OVERVIEW_SCOPE_ID,
    phoneDockHiders: 0,
    foldableArtifactSplitCount: 0,
    inboxJumpSeq: 0,
    inboxLocateSeq: 0,
    inboxLocateRowId: null as string | null,
    chatArtifactRequest: null as ChatArtifactRequest | null,
    agentBrowserView: null as AgentBrowserView | null,
    // The Hub's `org.name`, loaded once it is connected
    customOrgName: null,
    settingsSection: null,
    mcpServersFocus: null as McpServersFocus | null,
    focusedFileTarget: null as FocusedFileTarget | null,
    focusedTaskTarget: null as FocusedTaskTarget | null,
    focusedDocTarget: null as FocusedDocTarget | null,
    projectsPlace: { showTasks: false, projectId: null, roster: false, agentId: null } as ProjectsPlace,
    focusedDossierTab: null as FocusedDossierTab | null,
    focusedWorkItem: null as WorkItemLink | null,
    composerDraftsByThread: {} as Record<string, string>,
    subtaskGroupsExpanded: {} as Record<string, boolean>,
    foldedDoneThreadsShown: false,
    actionStates: {} as Record<string, OdkActionState>,
    newChatOpen: false,
    newAgentOpen: false,
    newTaskOpen: false,
    connectionDialogOpen: false,
    phonePanelOpen: null as boolean | null,
    outputsFilter: "all" as OutputsFilter,
    sentTurn: null as { threadId: string; text: string } | null,
    handoffTargetThread: null as LocalAgentTaskRecord | null,
    adoptDialog: null as AdoptAgentDialogState | null,
    feedback: null as FeedbackDialogState | null,
    exportedFile: null as ExportedFileState | null,
  };
}

/**
 * Unified Zustand Client UI Store & Dispatcher for ODK.
 *
 * State boundary contract:
 * - Server / remote entities (Hub bootstrap, bots, todos, drafts, spaces, asks,
 *   transcripts, Cloud tasks/canvases) live in TanStack Query (`odkQueryClient`).
 * - Client-side navigation, space scope, focus targets, and global dialogs live
 *   here so any view or event handler can dispatch cleanly without prop-drilling
 *   or re-rendering unrelated subtrees.
 */
export const useOdkUiStore = create<OdkUiState>((set, get) => ({
  ...createInitialDataState(),

  runTrackedAction: async (key, run) => {
    if (get().actionStates[key]?.status === "running") return;
    const mark = (next: OdkActionState) =>
      set((state) => ({ actionStates: { ...state.actionStates, [key]: next } }));
    mark({ status: "running", at: Date.now() });
    try {
      await run();
      mark({ status: "done", at: Date.now() });
    } catch (err) {
      mark({
        status: "failed",
        at: Date.now(),
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  clearActionState: (key) =>
    set((state) => {
      if (!(key in state.actionStates)) return state;
      const next = { ...state.actionStates };
      delete next[key];
      return { actionStates: next };
    }),

  setChatArtifactRequest: (request) => set({ chatArtifactRequest: request }),
  jumpToNextUnread: () => set((state) => ({ inboxJumpSeq: state.inboxJumpSeq + 1 })),
  locateInboxRow: (rowId) =>
    set((state) => {
      const clean = rowId.trim();
      if (!clean) return state;
      return {
        inboxLocateSeq: state.inboxLocateSeq + 1,
        inboxLocateRowId: clean,
      };
    }),

  setActiveNav: (nav) =>
    set((state) => (state.activeNav === nav ? state : { activeNav: nav })),

  setActiveStageTab: (tab) =>
    set((state) =>
      state.activeStageTab === tab ? state : { activeStageTab: tab },
    ),

  setStageOpen: (open) =>
    set((state) => {
      const next = typeof open === "function" ? open(state.stageOpen) : open;
      if (next === state.stageOpen) return state;
      return next
        ? { stageOpen: true }
        : { stageOpen: false, stageMaximized: false };
    }),

  setStageMaximized: (max) =>
    set((state) => {
      const next =
        typeof max === "function" ? max(state.stageMaximized) : max;
      return next === state.stageMaximized ? state : { stageMaximized: next };
    }),

  setSelectedAgentId: (agentId) =>
    set((state) =>
      state.selectedAgentId === agentId ? state : { selectedAgentId: agentId },
    ),

  setThreadMainView: (threadId, view) =>
    set((state) =>
      (state.threadMainViews[threadId] ?? "chat") === view
        ? state
        : { threadMainViews: { ...state.threadMainViews, [threadId]: view } },
    ),

  setChatTaskKeys: (threadId, keys) =>
    set((state) =>
      sameTaskKeys(state.chatTaskKeys[threadId], keys)
        ? state
        : { chatTaskKeys: { ...state.chatTaskKeys, [threadId]: keys } },
    ),

  requestFitOnOpen: (terminalId) =>
    set((state) => ({
      fitOnOpenTerminalIds: { ...state.fitOnOpenTerminalIds, [terminalId]: true },
    })),

  takeFitOnOpen: (terminalId) => {
    if (!get().fitOnOpenTerminalIds[terminalId]) return false;
    set((state) => {
      const next = { ...state.fitOnOpenTerminalIds };
      delete next[terminalId];
      return { fitOnOpenTerminalIds: next };
    });
    return true;
  },

  setActiveThreadId: (next) =>
    set((state) => {
      const resolved =
        typeof next === "function" ? next(state.activeThreadId) : next;
      if (resolved === state.activeThreadId) return state;
      persistActiveThreadId(resolved);
      return { activeThreadId: resolved };
    }),

  togglePinThread: (threadId, aliases) =>
    set((state) => {
      const keys = uniquePinKeys(threadId, aliases);
      const id = keys[0];
      if (!id) return state;
      const keySet = new Set(keys);
      const exists = state.pinnedThreadIds.some((item) => keySet.has(item));
      const next = exists
        ? state.pinnedThreadIds.filter((item) => !keySet.has(item))
        : [...state.pinnedThreadIds, id].slice(-MAX_PINNED_THREADS);
      if (onPinnedThreadsMutation) {
        onPinnedThreadsMutation(
          exists ? { kind: "unpin", ids: keys } : { kind: "pin", id },
        );
      } else {
        persistPinnedThreadsToHub?.(next);
      }
      return { pinnedThreadIds: next };
    }),

  unpinThread: (threadId, aliases) =>
    set((state) => {
      const keys = uniquePinKeys(threadId, aliases);
      if (keys.length === 0) return state;
      const keySet = new Set(keys);
      if (!state.pinnedThreadIds.some((item) => keySet.has(item))) return state;
      const next = state.pinnedThreadIds.filter((item) => !keySet.has(item));
      if (onPinnedThreadsMutation) {
        onPinnedThreadsMutation({ kind: "unpin", ids: keys });
      } else {
        persistPinnedThreadsToHub?.(next);
      }
      return { pinnedThreadIds: next };
    }),

  reorderPinnedThreads: (nextVisibleIds) =>
    set((state) => {
      const next = reorderVisiblePinnedIds(state.pinnedThreadIds, nextVisibleIds);
      if (
        next.length === state.pinnedThreadIds.length &&
        next.every((id, idx) => id === state.pinnedThreadIds[idx])
      ) {
        return state;
      }
      if (onPinnedThreadsMutation) {
        onPinnedThreadsMutation({ kind: "reorder", visibleIds: [...nextVisibleIds] });
      } else {
        persistPinnedThreadsToHub?.(next);
      }
      return { pinnedThreadIds: next };
    }),

  hydratePinnedThreadIds: (ids) =>
    set((state) => {
      const normalized = normalizePinnedThreadIds(ids);
      if (
        normalized.length === state.pinnedThreadIds.length &&
        normalized.every((id, idx) => id === state.pinnedThreadIds[idx])
      ) {
        return state;
      }
      return { pinnedThreadIds: normalized };
    }),

  setAgentBrowserView: (view) => set({ agentBrowserView: view }),

  hidePhoneDock: () => {
    set((state) => ({ phoneDockHiders: state.phoneDockHiders + 1 }));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      set((state) => ({ phoneDockHiders: Math.max(0, state.phoneDockHiders - 1) }));
    };
  },

  holdFoldableArtifactSplit: () => {
    set((state) => ({
      foldableArtifactSplitCount: state.foldableArtifactSplitCount + 1,
    }));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      set((state) => ({
        foldableArtifactSplitCount: Math.max(
          0,
          state.foldableArtifactSplitCount - 1,
        ),
      }));
    };
  },

  setActiveSpaceId: (spaceId) =>
    set((state) =>
      state.activeSpaceId === spaceId ? state : { activeSpaceId: spaceId },
    ),

  setSettingsSection: (section) => set({ settingsSection: section }),

  setFeedback: (next) => set({ feedback: next }),
  setOutputsFilter: (next) => set({ outputsFilter: next }),

  openMcpServers: ({ machineId, serverName }) => {
    mcpServersFocusSeq += 1;
    set({
      settingsSection: "mcp-servers",
      mcpServersFocus: {
        machineId: machineId ?? null,
        serverName: serverName ?? null,
        seq: mcpServersFocusSeq,
      },
    });
  },

  clearMcpServersFocus: () => set({ mcpServersFocus: null }),

  setCustomOrgName: (name) => {
    set({ customOrgName: name?.trim() ? name.trim() : null });
  },

  setCommandGridState: (patch) =>
    set((state) => {
      const nextMode = patch.mode ?? state.commandGridMode;
      const nextSlots = patch.slotIds ?? state.commandGridSlotIds;
      const nextFocused = patch.focusedSlot ?? state.commandGridFocusedSlot;
      if (
        nextMode === state.commandGridMode &&
        nextSlots === state.commandGridSlotIds &&
        nextFocused === state.commandGridFocusedSlot
      ) {
        return state;
      }
      writePersistedCommandGrid({
        mode: nextMode,
        slotIds: nextSlots,
        focusedSlot: nextFocused,
      });
      return {
        commandGridMode: nextMode,
        commandGridSlotIds: nextSlots,
        commandGridFocusedSlot: nextFocused,
      };
    }),

  setFocusedFileTarget: (target) => set({ focusedFileTarget: target }),

  focusTask: (taskId, listId, fromThreadId) =>
    set((state) => ({
      focusedTaskTarget: {
        taskId,
        listId,
        fromThreadId,
        seq: (state.focusedTaskTarget?.seq ?? 0) + 1,
      },
    })),

  clearFocusedTask: () => set({ focusedTaskTarget: null }),

  focusDoc: (docId, listKey) =>
    set((state) => ({
      focusedDocTarget: {
        docId,
        listKey,
        seq: (state.focusedDocTarget?.seq ?? 0) + 1,
      },
    })),

  clearFocusedDoc: () => set({ focusedDocTarget: null }),

  setProjectsPlace: (place) =>
    set((state) => ({ projectsPlace: { ...state.projectsPlace, ...place } })),

  focusDossierTab: (tab) =>
    set((state) => ({
      focusedDossierTab: {
        tab,
        seq: (state.focusedDossierTab?.seq ?? 0) + 1,
      },
    })),

  clearFocusedDossierTab: () => set({ focusedDossierTab: null }),

  setFocusedWorkItem: (link) => set({ focusedWorkItem: link }),

  setComposerDraft: (threadKey, next) =>
    set((state) => {
      const cur = state.composerDraftsByThread[threadKey] ?? "";
      const resolved = typeof next === "function" ? next(cur) : next;
      if (resolved === cur) return state;
      return {
        composerDraftsByThread: {
          ...state.composerDraftsByThread,
          [threadKey]: resolved,
        },
      };
    }),

  setSubtaskGroupExpanded: (parentId, expanded) =>
    set((state) =>
      state.subtaskGroupsExpanded[parentId] === expanded
        ? state
        : {
            subtaskGroupsExpanded: {
              ...state.subtaskGroupsExpanded,
              [parentId]: expanded,
            },
          },
    ),

  setFoldedDoneThreadsShown: (shown) =>
    set((state) => (state.foldedDoneThreadsShown === shown ? state : { foldedDoneThreadsShown: shown })),

  setNewChatOpen: (open) =>
    set((state) => (state.newChatOpen === open ? state : { newChatOpen: open })),

  setNewAgentOpen: (open) =>
    set((state) => (state.newAgentOpen === open ? state : { newAgentOpen: open })),

  setNewTaskOpen: (open) =>
    set((state) =>
      state.newTaskOpen === open ? state : { newTaskOpen: open },
    ),

  setPhonePanelOpen: (open) =>
    set((state) => (state.phonePanelOpen === open ? state : { phonePanelOpen: open })),
  setSentTurn: (sentTurn) => set({ sentTurn }),
  setConnectionDialogOpen: (open) =>
    set((state) =>
      state.connectionDialogOpen === open
        ? state
        : { connectionDialogOpen: open },
    ),

  setHandoffTargetThread: (thread) => set({ handoffTargetThread: thread }),

  setAdoptDialog: (next) =>
    set((state) => ({
      adoptDialog: typeof next === "function" ? next(state.adoptDialog) : next,
    })),

  resetUiStore: () =>
    set({
      activeNav: "chat",
      activeStageTab: "summary",
      stageOpen: false,
      stageMaximized: false,
      selectedAgentId: null,
      threadMainViews: {},
      fitOnOpenTerminalIds: {},
      activeThreadId: null,
      pinnedThreadIds: [],
      commandGridMode: DEFAULT_COMMAND_GRID_STATE.mode,
      commandGridSlotIds: [...DEFAULT_COMMAND_GRID_STATE.slotIds],
      commandGridFocusedSlot: DEFAULT_COMMAND_GRID_STATE.focusedSlot,
      activeSpaceId: ORG_OVERVIEW_SCOPE_ID,
      phoneDockHiders: 0,
      foldableArtifactSplitCount: 0,
      agentBrowserView: null,
      customOrgName: null,
      focusedFileTarget: null,
      focusedTaskTarget: null,
      focusedDocTarget: null,
      projectsPlace: { showTasks: false, projectId: null, roster: false, agentId: null },
      focusedDossierTab: null,
      chatArtifactRequest: null,
      focusedWorkItem: null,
      composerDraftsByThread: {},
      actionStates: {},
      newChatOpen: false,
      newAgentOpen: false,
      newTaskOpen: false,
      connectionDialogOpen: false,
      phonePanelOpen: null,
      sentTurn: null,
      handoffTargetThread: null,
      adoptDialog: null,
      feedback: null,
    }),
}));
