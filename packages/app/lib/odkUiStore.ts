import { create } from "zustand";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { AdoptAgentDialogState } from "@/components/PrecisionAdoptAgentDialog.web";
import { ORG_OVERVIEW_SCOPE_ID, readCustomOrgName, writeCustomOrgName } from "@/lib/unifiedSpaces";

const ACTIVE_THREAD_STORAGE_KEY = "odk.precision.activeThreadId";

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
}

export interface FocusedTaskTarget {
  taskId: string;
  listKey?: string;
  seq: number;
}

export interface OdkUiState {
  // ── Navigation & Scope ────────────────────────────────────────────────
  activeThreadId: string | null;
  activeSpaceId: string;
  customOrgName: string | null;
  focusedFileTarget: FocusedFileTarget | null;
  focusedTaskTarget: FocusedTaskTarget | null;
  focusedWorkItemNumber: number | null;

  // ── Global Dialogs & Overlays ─────────────────────────────────────────
  newChatOpen: boolean;
  newChatDefaultAgent: boolean;
  newChatDefaultCwd: string | null;
  newTaskOpen: boolean;
  connectionDialogOpen: boolean;
  handoffTargetThread: LocalAgentTaskRecord | null;
  adoptDialog: AdoptAgentDialogState | null;

  // ── Unified Dispatcher Actions ────────────────────────────────────────
  setActiveThreadId: (
    next: string | null | ((prev: string | null) => string | null),
  ) => void;
  setActiveSpaceId: (spaceId: string) => void;
  setCustomOrgName: (name: string | null) => void;
  setFocusedFileTarget: (target: FocusedFileTarget | null) => void;
  focusTask: (taskId: string, listKey?: string) => void;
  clearFocusedTask: () => void;
  setFocusedWorkItemNumber: (num: number | null) => void;

  openNewChatDialog: (opts?: { asAgent?: boolean; cwd?: string | null }) => void;
  closeNewChatDialog: () => void;
  setNewChatOpen: (open: boolean) => void;
  setNewTaskOpen: (open: boolean) => void;
  setConnectionDialogOpen: (open: boolean) => void;
  setHandoffTargetThread: (thread: LocalAgentTaskRecord | null) => void;
  setAdoptDialog: (
    next:
      | AdoptAgentDialogState
      | null
      | ((prev: AdoptAgentDialogState | null) => AdoptAgentDialogState | null),
  ) => void;

  /** Reset store state to clean defaults (used in unit tests). */
  resetUiStore: () => void;
}

function createInitialDataState() {
  return {
    activeThreadId: readInitialActiveThreadId(),
    activeSpaceId: ORG_OVERVIEW_SCOPE_ID,
    customOrgName: readCustomOrgName(),
    focusedFileTarget: null as FocusedFileTarget | null,
    focusedTaskTarget: null as FocusedTaskTarget | null,
    focusedWorkItemNumber: null as number | null,
    newChatOpen: false,
    newChatDefaultAgent: false,
    newChatDefaultCwd: null as string | null,
    newTaskOpen: false,
    connectionDialogOpen: false,
    handoffTargetThread: null as LocalAgentTaskRecord | null,
    adoptDialog: null as AdoptAgentDialogState | null,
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
export const useOdkUiStore = create<OdkUiState>((set) => ({
  ...createInitialDataState(),

  setActiveThreadId: (next) =>
    set((state) => {
      const resolved =
        typeof next === "function" ? next(state.activeThreadId) : next;
      if (resolved === state.activeThreadId) return state;
      persistActiveThreadId(resolved);
      return { activeThreadId: resolved };
    }),

  setActiveSpaceId: (spaceId) =>
    set((state) =>
      state.activeSpaceId === spaceId ? state : { activeSpaceId: spaceId },
    ),

  setCustomOrgName: (name) => {
    writeCustomOrgName(name);
    set({ customOrgName: name?.trim() ? name.trim() : null });
  },

  setFocusedFileTarget: (target) => set({ focusedFileTarget: target }),

  focusTask: (taskId, listKey) =>
    set((state) => ({
      focusedTaskTarget: {
        taskId,
        listKey,
        seq: (state.focusedTaskTarget?.seq ?? 0) + 1,
      },
    })),

  clearFocusedTask: () => set({ focusedTaskTarget: null }),

  setFocusedWorkItemNumber: (num) =>
    set((state) =>
      state.focusedWorkItemNumber === num
        ? state
        : { focusedWorkItemNumber: num },
    ),

  openNewChatDialog: (opts) =>
    set({
      newChatDefaultAgent: Boolean(opts?.asAgent),
      newChatDefaultCwd: opts?.cwd ?? null,
      newChatOpen: true,
    }),

  closeNewChatDialog: () =>
    set({
      newChatOpen: false,
      newChatDefaultAgent: false,
      newChatDefaultCwd: null,
    }),

  setNewChatOpen: (open) =>
    set((state) =>
      open
        ? { newChatOpen: true }
        : {
            newChatOpen: false,
            newChatDefaultAgent: state.newChatDefaultAgent,
            newChatDefaultCwd: null,
          },
    ),

  setNewTaskOpen: (open) =>
    set((state) =>
      state.newTaskOpen === open ? state : { newTaskOpen: open },
    ),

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
      activeThreadId: null,
      activeSpaceId: ORG_OVERVIEW_SCOPE_ID,
      customOrgName: null,
      focusedFileTarget: null,
      focusedTaskTarget: null,
      focusedWorkItemNumber: null,
      newChatOpen: false,
      newChatDefaultAgent: false,
      newChatDefaultCwd: null,
      newTaskOpen: false,
      connectionDialogOpen: false,
      handoffTargetThread: null,
      adoptDialog: null,
    }),
}));
