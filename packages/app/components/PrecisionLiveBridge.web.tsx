import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useQuery } from "@tanstack/react-query";
import type { NewChatStart } from "./PrecisionNewChatPage.web";
import type { NewAgentPayload } from "./PrecisionNewAgentDialog.web";
import { createCloudWebClient } from "@/lib/cloudWebApi";
import { ChatWithPreview } from "./ChatPreviewPlace.web";
import type { NewProjectInput } from "./PrecisionNewProjectForm.web";
import { hydrateHubPrefs, setHubPrefsWriter } from "@/lib/hubPrefs";
import { useFirstLoad } from "@/lib/useFirstLoad";
import { useThreadLastMessageBackfill } from "@/lib/threadLastMessageBackfill";
import type {
  AgentBrowserInfo,
  AgentKind,
  AgentRunInfo,
  AgentSessionInfo,
  BrowserStateSnapshot,
  CloudTaskItem,
  CloudTaskStatus,
  LocalAgentTaskRecord,
} from "@offdesk/shared";
import {
  ApiError,
  createBotSession,
  createSpace,
  createTerminal,
  createTodo,
  destroyTerminal,
  handTodo,
  deleteSpace,
  deleteTodo,
  getDeviceId,
  clearCloudCache,
  getCloudCache,
  getSettings,
  putCloudCache,
  openAgentSessionTerminal,
  patchTodo,
  promptBotSession,
  renameTerminal,
  requestControl,
  setAgentSessionModel,
  terminalWsUrl,
  updateSettings,
  updateSpace,
} from "@/lib/api";
import { waitingRunsByTerminal } from "@/lib/agentRunRequests";
import { answerRunRequest } from "@/lib/answerRunRequest";
import {
  answerBotAsk,
  filterOpenBotAsksForThread,
  fulfillBotAskSecret,
  isBotAskAlreadyClosedError,
  skipBotAsk,
  type BotAskInfo,
  type FulfillBotAskSecretPayload,
} from "@/lib/botAsksApi";
import {
  adoptTerminalBot,
  normalizeBotRuntimeMode,
  normalizeBotStructuredSessionId,
  patchTerminalBot,
  restartBot,
  sendToBot,
  registerSideChat,
  removeSideChat,
  setSideChatState,
  switchBotModel,
  switchBotRuntime,
  switchBotRuntimeMode,
  switchTerminalRuntime,
  upgradeTerminalToStructured,
  reloadTerminal,
  listWorkItems,
  type RestartBotOptions,
  type SwitchBotRuntimeModeResponse,
  type TerminalBot,
  type TerminalBotRuntimeMode,
  type WorkItem,
} from "@/lib/terminalBotsApi";
import { changeBotTask, itemStatusOfTask } from "@/lib/botTasks";
import type { TodoInfo } from "@/lib/api";
import { isClosedMainChat } from "@/lib/agentChats";
import { resolveBotActiveThreadId } from "@/lib/botRuntimeMode";
import {
  getComposerEngineSpec,
  readThreadComposerPrefs,
  splitModelEffort,
  writeThreadComposerPrefs,
} from "@/lib/composerEngineControls";
import {
  chatReloadActionKey,
  chatReloadAvailability,
  chatReloadErrorText,
  type ChatReloadAvailability,
} from "@/lib/chatReload";
import {
  PrecisionAgentEditDialog,
  PrecisionThreadRuntimeSwitchDialog,
  type BotRuntimeEngine,
} from "./PrecisionAgentDialogs.web";
import {
  detectBotNotificationTransitions,
  dispatchBotSystemNotification,
  type ThreadNotificationActivityState,
} from "@/lib/botNotifications";
import {
  buildConversationHandoffPrompt,
  formatRuntimeDisplayName,
} from "@/lib/conversationRuntimeSwitch";
import {
  canUnnest,
  derivedThreadTree,
  mergeRunChildren,
  mergeSideChats,
  openSideChatCount,
  resolveThreadOrigins,
  removeThreadForkLink,
  saveThreadForkLink,
  seedThreadForkLinks,
  stripRuntimeSuffix,
  useThreadForkLinks,
} from "@/lib/threadForks";
import { seedAgentAvatarChoices } from "@/lib/agentAvatarChoice";
import { seedAgentAvatarSet } from "@/lib/agentAvatarSets";
import {
  buildMentionDispatchPrompt,
  resolveAgentHandle,
} from "@/lib/composerAgentMention";
import { isTaskEnded, type TaskCancelScope } from "@/lib/taskStatus";
import { createTaskWithNotice } from "@/lib/taskCreateNotice";
import { dismissNotice, showNotice, type NoticeAction } from "@/lib/workspaceToast";
import { isTaskImageFile, taskUploadErrorMessage } from "@/lib/taskAttachments";
import { CheckCircle2, Globe } from "lucide-react";
import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  NoticeBanner,
  StatusDot,
  type DetailPlace,
  PaneLoading,
} from "@/components/odk-ui";
import {
  browserNeedsPerson,
  findNewHandoffs,
  pickBrowserToOpen,
  type BrowserOverlayMode,
} from "@/lib/agentBrowserOverlay";
import { upsertAgentBrowser } from "@/lib/bootstrapState";
import { lazyComponent } from "@/lib/lazyWithReload";
const AgentBrowserOverlay = lazyComponent(() =>
  import("./AgentBrowserOverlay.web").then((m) => ({
    default: m.AgentBrowserOverlay,
  })),
);
import { useFormFactor } from "@/lib/useIsPhone";
import {
  cleanConversationTitle,
  resolveConversationAgent,
} from "./PrecisionAgentIcon.web";

import { putSoul } from "@/lib/botDossierApi";
import {
  getCachedTaskAiSettings,
  recordTaskAiError,
  resolveTaskAiTargetMachineId,
  mergeTaskAiDraftFields,
  runBackgroundTaskAiEnrich,
} from "@/lib/taskAiEnrich";
import {
  ORG_NAME_SETTING,
  ORG_OVERVIEW_SCOPE_ID,
  deriveActiveOrgMeta,
  takeLegacyCustomOrgName,
  deriveUnifiedSpaces,
  type UnifiedSpace,
} from "@/lib/unifiedSpaces";
import { useWorkspaceLogos } from "@/lib/workspaceLogos";
import { countCloudOrgs, showsOrgLayer, topLevelName } from "@/lib/orgLayer";
import {
  registerInAppCloudLinkDispatcher,
  type CloudDeepLinkTarget,
} from "@/lib/cloudDeepLinks";
import { openInStack } from "@/lib/commandGrid";
import {
  PINNED_THREADS_SETTING,
  resolveThreadMainView,
  setPinnedThreadsMutationHandler,
  setPinnedThreadsPersistence,
  useOdkUiStore,
} from "@/lib/odkUiStore";
import {
  createPinnedThreadsSyncController,
  type PinnedThreadsSyncController,
} from "@/lib/pinnedThreadsSync";
import { resolveMobileFormFactor } from "@/lib/mobileFormFactor";
import { useTerminalThreadIds } from "@/lib/terminalThreads";
import {
  odkQueryClient,
  odkQueryKeys,
  setSharedQueryData,
} from "@/lib/queryClient";
import {
  CloudApiError,
  CloudClient,
  hydrateCloudConfig,
  loadCloudConfig,
  setCloudConfigPersistence,
  takeLegacyCloudConfig,
  useCloudWorkspace,
  type CloudTeamMember,
} from "@/lib/cloudClient";
import { setCloudCachePersistence } from "@/lib/cloudListCache";
import { CloudWorkspaceContext } from "@/lib/cloudWorkspaceContext";
import { listUnmigratedLocalItems } from "@/lib/cloudDataSource";
import { clearCloudInvitations, useCloudInvitationsSync } from "@/lib/cloudInvitations";
import {
  draftEditFingerprint,
  listDraftsWithUnsyncedEdits,
  migrateLocalDataToCloud,
  pushLocalDraftEditsToCloud,
} from "@/lib/cloudMigration";
import { chatHeading } from "@/lib/chatHeading";
import { chatTasks, type ChatTask } from "@/lib/chatTasks";
import { cn } from "@/lib/cn";
import { extractLatestPlanSteps } from "@/lib/planSteps";
import {
  deriveThreadTitleFromMessages,
  deriveThreadTitleFromText,
  isGenericThreadTitle,
} from "@/lib/threadTitleAndRecap";
import {
  getTerminalTranscript,
  type TerminalTranscriptMessage,
} from "@/lib/terminalTranscriptApi";
import { useI18n } from "@/lib/i18n";
import {
  localTaskRefStore,
  setLocalTaskStatusOverride,
  type LocalTaskRefStore,
} from "@/lib/localTaskRefs";
import {
  deriveActiveTaskDocData,
  deriveAgentMembers,
  deriveFilesMachines,
  deriveFilesPinnedFolders,
  deriveFilesTreesByMachine,
  deriveMergedListsAndTasks,
  derivePrimaryMachine,
  deriveRecentCwds,
  deriveResolvedMachines,
  resolveEffectiveActiveThread,
  resolveTerminalSlotConfig,
  stabilizeAgentMembers,
} from "@/lib/precisionLiveDerivations";
import {
  resolveStableActiveThread,
  sortActiveThreads,
} from "@/lib/precisionThreadGrouping";
import {
  bindCloudTaskToLocalSession,
  createLocalSessionRecord,
  promoteLocalSessionToCloud,
  resolveRelayStatus,
  seedDefaultLocalSessions,
  type CloudWorkspaceOverride,
  type CreateLocalSessionInput,
  type RelayFailoverOverride,
} from "@/lib/precisionSessionHelpers";
import { useSecureConnectionStatus } from "@/lib/secureTransport";
import { useTheme } from "@/lib/theme";
import {
  usePrecisionHubChat,
} from "@/lib/usePrecisionHubChat";
import {
  FULL_HUB_SYNC_SCOPE,
  HubSeqTracker,
  hubSyncScopeForEvent,
  mergeHubSyncScope,
  routeHubWsEvent,
  unwrapHubWsFrame,
  type HubSyncScope,
} from "@/lib/hubEventRouter";
import {
  promoteTaskToCloudList,
  resolveSessionModelSwitch,
  usePrecisionComposerDrafts,
  usePrecisionHubState,
  usePrecisionRelayStatus,
} from "@/lib/usePrecisionHubState";
import { usePrecisionRemoteFiles } from "@/lib/usePrecisionRemoteFiles";
import {
  isStructuredSessionThread,
  resolveThreadSleepState,
  usePrecisionTranscripts,
} from "@/lib/usePrecisionTranscripts";
import {
  buildThreadLiveActivityMap,
  resolveEffectiveStructuredStatus,
} from "@/lib/threadLiveActivity";
import {
  checkTerminalRewindCheckpoint,
  type TerminalQueueSnapshot,
} from "@/lib/promptQueueApi";
import {
  type AssignTaskToBotOptions,
  buildTaskHandoffPrompt,
  handoffStartsTask,
  localTodoExternalRef,
} from "@/lib/taskHandoffPrompt";
import {
  type PrecisionStageTab,
} from "./PrecisionDesktopShell.web";
import { PrecisionChatPane } from "./PrecisionChatPane.web";
import { takePendingJoinedSpaceId } from "@/lib/chatSenderAttribution";
import {
  isLocalHubUrl,
  PrecisionConnectionDialog,
} from "./PrecisionConnectionDialog.web";
import { ChatSendersContext } from "@/lib/chatSenders";
import {
  popStackedChat,
  popStackedChatToIndex,
  pruneStackedChats,
  pushStackedChat,
  resolveAgentThreadId,
} from "@/lib/stackedChatStack";
import { PrecisionStackedChatDrawer } from "./PrecisionStackedChatDrawer.web";
import { PrecisionLiveChatHeader } from "./PrecisionLiveChatHeader.web";
import { buildBotSessionTabs } from "./PrecisionBotSessionTabs.web";
import { ChatSummaryPanel, type ChatOverview } from "./PrecisionChatSummary.web";
import { ConnectPhoneAside, ConnectPhoneRow } from "./ConnectPhonePanel.web";
import { useRemoteAccess } from "@/lib/useRemoteAccess";
import { PreferredNameFirstRunDialog } from "./PrecisionPreferredName.web";
import { PrecisionBotSkillsSection } from "./PrecisionBotSkillsSection.web";
import {
  PrecisionForkBotDialog,
  type ForkBotDialogTarget,
} from "./PrecisionForkBotDialog.web";
import {
  PrecisionCreateCloneDialog,
  type CreateCloneDialogTarget,
  type CreateCloneSubmitPayload,
} from "./PrecisionCreateCloneDialog.web";
import { PrecisionQuickTerminalDrawer } from "./PrecisionQuickTerminalDrawer.web";

import type { AgentSettingsSection } from "./PrecisionBotSettingsDrawer.web";
import type { BotFatherLaunchRequest } from "./PrecisionBotFatherStudio.web";
const PrecisionBotSettingsDrawer = lazyComponent(() =>
  import("./PrecisionBotSettingsDrawer.web").then((m) => ({
    default: m.PrecisionBotSettingsDrawer,
  })),
);

const PrecisionAdoptAgentDialog = lazyComponent(() =>
  import("./PrecisionAdoptAgentDialog.web").then((m) => ({
    default: m.PrecisionAdoptAgentDialog,
  })),
);
const PrecisionHandoffAgentDialog = lazyComponent(() =>
  import("./PrecisionHandoffAgentDialog.web").then((m) => ({
    default: m.PrecisionHandoffAgentDialog,
  })),
);
const PrecisionTerminalSlot = lazyComponent(() =>
  import("./PrecisionTerminalSlot.web").then((m) => ({
    default: m.PrecisionTerminalSlot,
  })),
);
const PrecisionSpaceMembersDialog = lazyComponent(() =>
  import("./PrecisionSpaceMembersDialog.web").then((m) => ({
    default: m.PrecisionSpaceMembersDialog,
  })),
);
const PrecisionNewChatPage = lazyComponent(() =>
  import("./PrecisionNewChatPage.web").then((m) => ({
    default: m.PrecisionNewChatPage,
  })),
);
const PrecisionNewAgentDialog = lazyComponent(() =>
  import("./PrecisionNewAgentDialog.web").then((m) => ({
    default: m.PrecisionNewAgentDialog,
  })),
);
const PrecisionNewTaskDialog = lazyComponent(() =>
  import("./PrecisionNewTaskDialog.web").then((m) => ({
    default: m.PrecisionNewTaskDialog,
  })),
);
import { useAuth } from "@/lib/auth";
import { defaultPreferredName } from "@/lib/preferredName";
import { personalTaskListId, taskListId } from "@/lib/taskListId";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { PrecisionWorkbench } from "./PrecisionWorkbench.web";

/** Mirrors the Hub's limit of side chats per conversation that aren't done. */
const MAX_OPEN_SIDE_CHATS = 5;

export {
  seedDefaultLocalSessions,
  createLocalSessionRecord,
  bindCloudTaskToLocalSession,
  promoteLocalSessionToCloud,
  resolveRelayStatus,
  type CreateLocalSessionInput,
  type CloudWorkspaceOverride,
  type RelayFailoverOverride,
};

/** True when the workbench lays out as desktop (not phone/foldable), matching PrecisionWorkbench. */
function subscribeViewportResize(onChange: () => void): () => void {
  window.addEventListener("resize", onChange);
  return () => window.removeEventListener("resize", onChange);
}

function useIsDesktopFormFactor(): boolean {
  return useSyncExternalStore(
    subscribeViewportResize,
    () => resolveMobileFormFactor(window.innerWidth, window.innerHeight) === "desktop",
    () => true,
  );
}

export interface PrecisionLiveBridgeProps {
  /** Optional `LocalTaskRefStore` override (defaults to shared `localTaskRefStore`). */
  taskRefStore?: LocalTaskRefStore;
  /** Optional live Cloud workspace data (`useCloudWorkspace()` integration hook). */
  cloudOverride?: CloudWorkspaceOverride;
  /** Optional live Relay failover state (`RelayFailoverController` integration hook). */
  relayOverride?: RelayFailoverOverride;
  /** Whether to seed default `ODK-*` sessions when the local store is empty. Defaults to `true`. */
  seedIfEmpty?: boolean;
  /** Optional callback for `⌘K` command palette trigger. */
  onOpenCommandPalette?: () => void;
}

/** Beside its list, with nothing over or under it. */
const DESKTOP_CHAT_PLACE: DetailPlace = { density: "dense" };
const EMPTY_WORK_ITEMS: readonly WorkItem[] = [];
const EMPTY_TRANSCRIPT_MESSAGES: readonly never[] = [];
const EMPTY_FALLBACK_MESSAGES: readonly never[] = [];
const EMPTY_RUNS: readonly never[] = [];
const EMPTY_GRID_THREADS: readonly LocalAgentTaskRecord[] = [];
const EMPTY_QUEUED_PROMPTS: readonly never[] = [];

export function formatRewindCheckpointUnavailableReason(
  reason: string | null | undefined,
  isZh: boolean,
): string {
  switch (reason) {
    case "not_git_repo":
      return isZh
        ? "当前工作区不是 Git 仓库，仅支持回退对话，无法还原文件。"
        : "This workspace is not a Git repository — only conversation rewind is available.";
    case "git_locked":
      return isZh
        ? "当前 Git 仓库正被占用（存在锁文件），暂时无法还原工作区文件。"
        : "Git is currently locked in this workspace — workspace file restore is temporarily unavailable.";
    case "no_checkpoint":
      return isZh
        ? "这条消息发送前没有可用的工作区文件快照，仅支持回退对话。"
        : "No workspace file snapshot was recorded before this message — conversation-only rewind.";
    case "legacy_pty":
      return isZh
        ? "当前会话运行在旧版终端模式，不支持工作区文件快照还原。"
        : "This session is running in legacy terminal mode — file snapshots are unavailable.";
    case "node_too_old":
      return isZh
        ? "当前电脑节点版本较旧，升级后即可支持工作区文件快照还原。"
        : "This computer's node version is too old for workspace file snapshots. Update to enable.";
    case "offline":
      return isZh
        ? "电脑当前离线，无法检查工作区文件快照。"
        : "Computer is offline — unable to check workspace file snapshot.";
    default:
      return isZh
        ? "暂无法还原这条消息之前的工作区文件，仅支持回退对话。"
        : "Workspace file restore is unavailable for this message — conversation-only rewind.";
  }
}

export function shouldAdvanceHubSnapshotFetchedAt(params: {
  prevSessions: readonly AgentSessionInfo[] | undefined;
  nextSessions: readonly AgentSessionInfo[] | undefined;
  localPatchedSessions: WeakSet<readonly AgentSessionInfo[]>;
}): boolean {
  const { prevSessions, nextSessions, localPatchedSessions } = params;
  if (!nextSessions || nextSessions === prevSessions) return false;
  return !localPatchedSessions.has(nextSessions);
}

export function supportsNativeDirectSteer(params: {
  isStructuredSession: boolean;
  agentKind?: string | null;
}): boolean {
  if (!params.isStructuredSession) return false;
  const kind = (params.agentKind ?? "").trim().toLowerCase();
  return kind === "antigravity" || kind === "claude" || kind === "codex";
}

export function isTerminalBackedThread(
  thread: Pick<LocalAgentTaskRecord, "id" | "agentKind">,
  hubSnapshot:
    | {
        terminals?: BrowserStateSnapshot["terminals"];
        agent_sessions?: BrowserStateSnapshot["agent_sessions"];
      }
    | null,
  hubBots: readonly Pick<
    TerminalBot,
    "terminal_id" | "archived_at" | "sessions" | "runtime_mode" | "structured_session_id"
  >[],
): boolean {
  // Structured `agent_sessions` (and Bots in `runtime_mode === "structured"`)
  // render via `transcriptsByThread` and send through `sendPromptToLiveTerminal`
  // (`/api/terminals/{id}/queue/steer` -> Hub `PromptTarget::StructuredSession`),
  // giving 0ms optimistic user bubbles, automatic dormant-session resume, live WS
  // streaming into `transcriptsByThread`, and zero control-lease 403/409 failures.
  if (hubSnapshot?.agent_sessions?.some((s) => s.id === thread.id)) {
    return true;
  }
  if (
    hubBots.some(
      (b) =>
        !b.archived_at &&
        b.runtime_mode === "structured" &&
        b.structured_session_id === thread.id,
    )
  ) {
    return true;
  }
  if (thread.agentKind === "terminal") return true;
  if (hubSnapshot?.terminals?.some((t) => t.id === thread.id)) return true;
  if (
    hubBots.some(
      (b) =>
        !b.archived_at &&
        (b.terminal_id === thread.id ||
          Boolean(b.sessions?.some((s) => s.terminal_id === thread.id))),
    )
  ) {
    return true;
  }
  return Boolean(hubSnapshot);
}

export function PrecisionLiveBridge({
  taskRefStore = localTaskRefStore,
  cloudOverride,
  relayOverride,
  seedIfEmpty = false,
  onOpenCommandPalette,
}: PrecisionLiveBridgeProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const records = useSyncExternalStore(
    taskRefStore.subscribe,
    taskRefStore.getSnapshot,
    taskRefStore.getSnapshot,
  );

  // Client UI state & unified dispatchers live in Zustand (`useOdkUiStore`)
  const activeThreadId = useOdkUiStore((s) => s.activeThreadId);
  const setActiveThreadId = useOdkUiStore((s) => s.setActiveThreadId);
  const unpinThread = useOdkUiStore((s) => s.unpinThread);
  const hydratePinnedThreadIds = useOdkUiStore((s) => s.hydratePinnedThreadIds);
  const newChatOpen = useOdkUiStore((s) => s.newChatOpen);
  const setNewChatOpen = useOdkUiStore((s) => s.setNewChatOpen);
  const newAgentOpen = useOdkUiStore((s) => s.newAgentOpen);
  const setNewAgentOpen = useOdkUiStore((s) => s.setNewAgentOpen);
  const connectionDialogOpen = useOdkUiStore((s) => s.connectionDialogOpen);
  const setConnectionDialogOpen = useOdkUiStore(
    (s) => s.setConnectionDialogOpen,
  );
  const handoffTargetThread = useOdkUiStore((s) => s.handoffTargetThread);
  const setHandoffTargetThread = useOdkUiStore((s) => s.setHandoffTargetThread);
  const focusedFileTarget = useOdkUiStore((s) => s.focusedFileTarget);
  const setFocusedFileTarget = useOdkUiStore((s) => s.setFocusedFileTarget);
  const focusedTaskTarget = useOdkUiStore((s) => s.focusedTaskTarget);
  const focusTask = useOdkUiStore((s) => s.focusTask);
  const focusedDocTarget = useOdkUiStore((s) => s.focusedDocTarget);
  const focusDoc = useOdkUiStore((s) => s.focusDoc);
  const focusedWorkItem = useOdkUiStore((s) => s.focusedWorkItem);
  const setFocusedWorkItem = useOdkUiStore((s) => s.setFocusedWorkItem);
  const newTaskOpen = useOdkUiStore((s) => s.newTaskOpen);
  const setNewTaskOpen = useOdkUiStore((s) => s.setNewTaskOpen);
  // Keep PrecisionNewTaskDialog lazy until first open, then stay mounted so closing
  // during async creation preserves form state if the request fails and user reopens (OFF-213).
  const [newTaskMounted, setNewTaskMounted] = useState(false);
  useEffect(() => {
    if (newTaskOpen) setNewTaskMounted(true);
  }, [newTaskOpen]);
  const activeSpaceId = useOdkUiStore((s) => s.activeSpaceId);
  const setActiveSpaceId = useOdkUiStore((s) => s.setActiveSpaceId);
  const [spaceMembersTarget, setSpaceMembersTarget] = useState<{
    id: string;
    name: string;
  } | null>(null);
  const [forkBotTarget, setForkBotTarget] =
    useState<ForkBotDialogTarget | null>(null);
  const [createCloneTarget, setCreateCloneTarget] =
    useState<CreateCloneDialogTarget | null>(null);
  const [quickTerminal, setQuickTerminal] = useState<{
    open: boolean;
    creating: boolean;
    error: string | null;
    machineId: string | null;
    terminalId: string | null;
    cwd: string | null;
    cols: number;
    rows: number;
  }>({
    open: false,
    creating: false,
    error: null,
    machineId: null,
    terminalId: null,
    cwd: null,
    cols: 120,
    rows: 30,
  });
  const quickTerminalIdsRef = useRef<Set<string>>(new Set());
  const quickTerminalSeenLiveRef = useRef(false);
  const customOrgName = useOdkUiStore((s) => s.customOrgName);
  const setCustomOrgName = useOdkUiStore((s) => s.setCustomOrgName);
  const secureConnection = useSecureConnectionStatus();

  const {
    hubSnapshot,
    hubHydrating,
    firstSync,
    setHubSnapshot,
    hubTodos,
    hubDrafts,
    setHubDrafts,
    hubBots,
    archivedAgents,
    refreshArchivedAgents,
    restoreAgent,
    forkSessionToBot,
    hubSpaces,
    hubBotAsks,
    setHubBotAsks,
    adoptDialog,
    setAdoptDialog,
    syncFromRealHub,
    applyHubWsDelta,
    protectSessionRecord,
    renameThread,
    deleteThread,
    deleteThreads,
    selectAgent,
    openAdoptThread,
    submitAdoptThread,
    archiveAgent,
    updateAgent,
    setAgentGroup,
    launchNewChat,
    launchNewTerminal,
    startAgentSession,
    handoffThreadToAgent,
    markAgentSeen,
    markAllAgentsSeen,
  } = usePrecisionHubState({
    taskRefStore,
    seedIfEmpty,
    isZh,
    activeThreadId,
    setActiveThreadId,
  });

  // Pin activeThreadId once threads load so background reorders of sortedThreads[0]
  // can never hijack an unpinned chat pane.
  useEffect(() => {
    if (activeThreadId !== null || records.length === 0) return;
    const first = resolveEffectiveActiveThread(records, null);
    if (first) {
      setActiveThreadId(first.id);
    }
  }, [activeThreadId, records, setActiveThreadId]);

  const {
    composerDraftsByThread,
    activeDraftKey,
    setComposerValueForThread,
    appendFileReference: handleReferenceFileInChat,
  } = usePrecisionComposerDrafts(activeThreadId);

  const lastResolvedEffectiveThreadRef = useRef<LocalAgentTaskRecord | null>(
    null,
  );
  const effectiveActiveThread = useMemo(() => {
    const sorted = sortActiveThreads(records);
    const resolved = resolveStableActiveThread({
      threads: sorted,
      activeThreadId,
      lastResolvedThread: lastResolvedEffectiveThreadRef.current,
    });
    if (
      resolved &&
      activeThreadId &&
      (resolved.id === activeThreadId || resolved.ref === activeThreadId)
    ) {
      lastResolvedEffectiveThreadRef.current = resolved;
    } else if (!activeThreadId) {
      lastResolvedEffectiveThreadRef.current = resolved;
    }
    return resolved;
  }, [activeThreadId, records]);

  const cloudWorkspace = useCloudWorkspace({ fallbackToMock: false });
  // On the computer that is the Hub: remote access turns on once the account is signed in
  const remoteAccess = useRemoteAccess(cloudWorkspace).access;
  const { user: hubUser } = useAuth();
  const preferredNameSuggestion = defaultPreferredName(
    cloudWorkspace.me?.name,
    hubUser?.displayName,
  );
  const autoSyncInFlightRef = useRef(false);
  const autoSyncedIdsRef = useRef<Set<string>>(new Set());
  // Draft id -> the title and text last pushed to its Cloud copy this session, so an
  // edit is sent once even if the Hub still bumps `updated_at` on the anchor write.
  const pushedEditsRef = useRef<Map<string, string>>(new Map());
  useEffect(() => {
    if (cloudWorkspace.status !== "connected") {
      autoSyncedIdsRef.current.clear();
      pushedEditsRef.current.clear();
      return;
    }
    if (autoSyncInFlightRef.current) return;
    const pending = listUnmigratedLocalItems(hubTodos, hubDrafts);
    const freshDrafts = pending.drafts.filter(
      (d) => !autoSyncedIdsRef.current.has(`draft:${d.id}`),
    );
    const freshTodos = pending.todos.filter(
      (t) => !autoSyncedIdsRef.current.has(`todo:${t.id}`),
    );
    // Renamed or rewritten after upload: update the same Cloud doc (OFF-182)
    const editedDrafts = listDraftsWithUnsyncedEdits(hubDrafts).filter(
      (d) => pushedEditsRef.current.get(d.id) !== draftEditFingerprint(d),
    );
    if (freshDrafts.length === 0 && freshTodos.length === 0 && editedDrafts.length === 0) {
      return;
    }
    const cfg = loadCloudConfig();
    if (!cfg?.token) return;
    for (const d of freshDrafts) autoSyncedIdsRef.current.add(`draft:${d.id}`);
    for (const t of freshTodos) autoSyncedIdsRef.current.add(`todo:${t.id}`);
    for (const d of editedDrafts) pushedEditsRef.current.set(d.id, draftEditFingerprint(d));
    autoSyncInFlightRef.current = true;
    const cloud = { baseUrl: cfg.baseUrl, token: cfg.token };
    void (async () => {
      let changed = false;
      if (freshDrafts.length > 0 || freshTodos.length > 0) {
        const res = await migrateLocalDataToCloud({
          cloud,
          lists: cloudWorkspace.lists,
          todos: freshTodos,
          drafts: freshDrafts,
          existingCloudDocs: cloudWorkspace.docs.map((doc) => ({
            id: doc.id,
            title: doc.title,
            ref: doc.listKey,
          })),
          existingCloudTasks: cloudWorkspace.tasks.map((task) => ({
            id: task.id,
            title: task.title,
            ref: task.ref,
          })),
        });
        changed ||= res.migratedTodos > 0 || res.migratedDrafts > 0;
        if (res.todosLeftToHub) {
          for (const t of freshTodos) autoSyncedIdsRef.current.delete(`todo:${t.id}`);
        }
      }
      if (editedDrafts.length > 0) {
        const res = await pushLocalDraftEditsToCloud({ cloud, drafts: editedDrafts });
        changed ||= res.pushed > 0 || res.unchanged > 0;
      }
      if (changed) {
        void Promise.all([syncFromRealHub(), cloudWorkspace.refresh()]);
      }
    })()
      .catch(() => {})
      .finally(() => {
        autoSyncInFlightRef.current = false;
      });
  }, [cloudWorkspace, hubDrafts, hubTodos, syncFromRealHub]);
  const wsSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wsSyncTranscriptRef = useRef<boolean>(false);
  const wsSyncScopeRef = useRef<HubSyncScope | null>(null);
  const hubSeqTrackerRef = useRef<HubSeqTracker>(new HubSeqTracker());
  const ingestTranscriptDeltaRef = useRef<
    ((terminalId: string, messages: TerminalTranscriptMessage[]) => void) | null
  >(null);
  const ingestTerminalQueueUpdateRef = useRef<
    | ((
        snapshot: Pick<TerminalQueueSnapshot, "terminal_id" | "paused" | "items">,
      ) => void)
    | null
  >(null);
  const markReconcilingForResyncRef = useRef<(() => void) | null>(null);
  const pinnedSyncRef = useRef<PinnedThreadsSyncController | null>(null);
  const prevHubAgentSessionsRef = useRef(hubSnapshot?.agent_sessions);
  const wsPatchedAgentSessionsRef = useRef(
    new WeakSet<readonly AgentSessionInfo[]>(),
  );
  const hubSnapshotFetchedAtMsRef = useRef<number>(
    hubSnapshot?.agent_sessions ? Date.now() : 0,
  );
  if (
    shouldAdvanceHubSnapshotFetchedAt({
      prevSessions: prevHubAgentSessionsRef.current,
      nextSessions: hubSnapshot?.agent_sessions,
      localPatchedSessions: wsPatchedAgentSessionsRef.current,
    })
  ) {
    hubSnapshotFetchedAtMsRef.current = Date.now();
  }
  prevHubAgentSessionsRef.current = hubSnapshot?.agent_sessions;
  const hubSnapshotFetchedAtMs = hubSnapshotFetchedAtMsRef.current;
  const patchLocalAgentSessions = useCallback(
    (
      transform: (
        prevSessions: AgentSessionInfo[],
      ) => AgentSessionInfo[] | null,
    ) => {
      setHubSnapshot((prev) => {
        if (!prev) return prev;
        const prevSessions = prev.agent_sessions ?? [];
        const nextSessions = transform(prevSessions);
        if (!nextSessions || nextSessions === prevSessions) return prev;
        wsPatchedAgentSessionsRef.current.add(nextSessions);
        return {
          ...prev,
          agent_sessions: nextSessions,
        };
      });
    },
    [setHubSnapshot],
  );
  useEffect(() => {
    return () => {
      if (wsSyncTimerRef.current !== null) {
        clearTimeout(wsSyncTimerRef.current);
      }
    };
  }, []);
  const scheduleHubSync = useCallback(
    (includeTranscript: boolean, scope: HubSyncScope = { core: true }) => {
      if (includeTranscript) {
        wsSyncTranscriptRef.current = true;
      }
      wsSyncScopeRef.current = mergeHubSyncScope(wsSyncScopeRef.current, scope);
      if (wsSyncTimerRef.current !== null) {
        clearTimeout(wsSyncTimerRef.current);
      }
      wsSyncTimerRef.current = setTimeout(() => {
        const shouldInvalidateTranscript = wsSyncTranscriptRef.current;
        const nextScope = wsSyncScopeRef.current ?? { core: true };
        wsSyncTimerRef.current = null;
        wsSyncTranscriptRef.current = false;
        wsSyncScopeRef.current = null;
        void syncFromRealHub(nextScope);
        if (shouldInvalidateTranscript) {
          void odkQueryClient.invalidateQueries({
            queryKey: ["odk", "transcript"],
            refetchType: "active",
          });
        }
      }, 120);
    },
    [syncFromRealHub],
  );
  const handleHubWsEvent = useCallback(
    (rawEvent: Record<string, unknown>) => {
      const unwrapped = unwrapHubWsFrame(rawEvent);
      if (
        (unwrapped.eventType === "agent_browser_created" ||
          unwrapped.eventType === "agent_browser_updated") &&
        unwrapped.payload.browser &&
        typeof unwrapped.payload.browser === "object"
      ) {
        const nextBrowser = unwrapped.payload.browser as AgentBrowserInfo;
        setHubSnapshot((prev) =>
          prev
            ? {
                ...prev,
                agent_browsers: upsertAgentBrowser(
                  prev.agent_browsers ?? [],
                  nextBrowser,
                ),
              }
            : prev,
        );
      } else if (
        unwrapped.eventType === "agent_browser_destroyed" &&
        typeof unwrapped.payload.browser_id === "string"
      ) {
        const removedId = unwrapped.payload.browser_id;
        const removedMachine =
          typeof unwrapped.payload.machine_id === "string"
            ? unwrapped.payload.machine_id
            : null;
        setHubSnapshot((prev) =>
          prev
            ? {
                ...prev,
                agent_browsers: (prev.agent_browsers ?? []).filter(
                  (b) =>
                    !(
                      b.id === removedId &&
                      (!removedMachine || b.machine_id === removedMachine)
                    ),
                ),
              }
            : prev,
        );
      } else if (
        (unwrapped.eventType === "agent_session_created" ||
          unwrapped.eventType === "agent_session_updated") &&
        unwrapped.payload.session &&
        typeof unwrapped.payload.session === "object"
      ) {
        const nextSession = unwrapped.payload.session as AgentSessionInfo;
        patchLocalAgentSessions((prevSessions) => {
          const idx = prevSessions.findIndex((s) => s.id === nextSession.id);
          return idx >= 0
            ? prevSessions.map((s, i) =>
                i === idx ? { ...s, ...nextSession } : s,
              )
            : [...prevSessions, nextSession];
        });
      } else if (
        unwrapped.eventType === "agent_session_destroyed" &&
        typeof unwrapped.payload.session_id === "string"
      ) {
        const removedSessionId = unwrapped.payload.session_id;
        patchLocalAgentSessions((prevSessions) => {
          const filtered = prevSessions.filter(
            (s) => s.id !== removedSessionId,
          );
          return filtered.length === prevSessions.length ? null : filtered;
        });
      }
      const routed = routeHubWsEvent(rawEvent);
      const seqCheck = hubSeqTrackerRef.current.observe(routed.seq);
      if (seqCheck.gapDetected || seqCheck.resetDetected) {
        scheduleHubSync(true, FULL_HUB_SYNC_SCOPE);
      }
      if (routed.kind === "transcript-delta") {
        ingestTranscriptDeltaRef.current?.(routed.terminalId, routed.messages);
        if (routed.syncHubState) {
          scheduleHubSync(false, { core: true, botAsks: true });
        }
        return;
      }
      if (routed.kind === "queue-updated") {
        ingestTerminalQueueUpdateRef.current?.({
          terminal_id: routed.terminalId,
          paused: routed.paused,
          items: routed.items,
        });
        return;
      }
      if (routed.kind === "settings-updated") {
        if (PINNED_THREADS_SETTING in routed.settings) {
          pinnedSyncRef.current?.applyRemoteSetting(
            routed.settings[PINNED_THREADS_SETTING],
          );
        }
        return;
      }
      if (routed.kind === "state-sync") {
        if (routed.eventType === "requires_resync") {
          markReconcilingForResyncRef.current?.();
          scheduleHubSync(true, FULL_HUB_SYNC_SCOPE);
          return;
        }
        if (routed.eventType === "open_artifact_changed") {
          void odkQueryClient.invalidateQueries({
            queryKey: ["odk", "hub", "open-artifacts"],
          });
          return;
        }
        if (routed.eventType === "terminal_bots_changed") {
          void odkQueryClient.invalidateQueries({
            queryKey: odkQueryKeys.hubAgentAvatars(),
          });
        }
        if (applyHubWsDelta(rawEvent)) {
          return;
        }
        scheduleHubSync(
          routed.domains.includes("transcript"),
          hubSyncScopeForEvent(routed.eventType),
        );
      }
    },
    [applyHubWsDelta, patchLocalAgentSessions, scheduleHubSync, setHubSnapshot],
  );
  const hubChat = usePrecisionHubChat({
    taskRefStore,
    onHubEvent: handleHubWsEvent,
  });

  const commandGridMode = useOdkUiStore((s) => s.commandGridMode);
  const commandGridSlotIds = useOdkUiStore((s) => s.commandGridSlotIds);
  const [stackedChatIds, setStackedChatIds] = useState<string[]>([]);

  // Prune any deleted thread or entry matching the newly-selected main base thread.
  useEffect(() => {
    setStackedChatIds((prev) => {
      if (prev.length === 0) return prev;
      const validIds = new Set(records.map((r) => r.id));
      const next = pruneStackedChats(prev, validIds, effectiveActiveThread?.id ?? null);
      if (
        next.length === prev.length &&
        next.every((id, idx) => id === prev[idx])
      ) {
        return prev;
      }
      return next;
    });
  }, [effectiveActiveThread?.id, records]);

  const openStackedChat = useCallback(
    (threadId: string) => {
      setStackedChatIds((prev) =>
        pushStackedChat(prev, threadId, effectiveActiveThread?.id ?? null),
      );
    },
    [effectiveActiveThread?.id],
  );

  const extraVisibleGridThreads = useMemo(() => {
    const activeId = effectiveActiveThread?.id ?? null;
    const gridIds =
      commandGridMode === "single" ? [] : commandGridSlotIds;
    if (gridIds.length === 0 && stackedChatIds.length === 0) {
      return EMPTY_GRID_THREADS;
    }
    const byId = new Map(records.map((r) => [r.id, r] as const));
    const out: LocalAgentTaskRecord[] = [];
    const seen = new Set<string>();
    for (const id of [...gridIds, ...stackedChatIds]) {
      if (!id || id === activeId || seen.has(id)) continue;
      const rec = byId.get(id);
      if (rec) {
        seen.add(id);
        out.push(rec);
      }
    }
    return out;
  }, [
    commandGridMode,
    commandGridSlotIds,
    effectiveActiveThread?.id,
    records,
    stackedChatIds,
  ]);

  const {
    transcriptsByThread,
    backgroundTailByThread,
    transcriptLoadingId,
    pendingTurnSinceByThread,
    sendingByThread,
    interruptedAtByThread,
    usageByThread,
    swarmMembersByThread,
    swarmUpdatedAtByThread,
    swarmExpiryTick,
    swarmOverviewByThread,
    backgroundWorkByThread,
    backgroundWorkUpdatedAtByThread,
    structuredStatusByThread,
    pendingStructuredQuestionsByThread,
    answerStructuredQuestion,
    reconcilingByThread,
    contextResetNoticeByThread,
    dismissContextResetNotice,
    markReconcilingForResync,
    answeredQuestions,
    answeredQuestionAt,
    questionErrorByMsgId,
    queuedByThread,
    queuePausedByThread,
    canRewindByThread,
    earlierMessagesStatus,
    loadEarlierMessages,
    recallingMessageIdByThread,
    recallMessage,
    resolveThreadAgentActivity,
    sendPromptToLiveTerminal,
    retryLastUnconfirmed,
    steerQueuedItem,
    removeQueuedItem,
    interruptThread,
    submitQuestions,
    nudgeQuestionConfirm,
    seedOptimisticTurn,
    clearThreadTranscript,
    ingestTranscriptDelta,
    ingestTerminalQueueUpdate,
  } = usePrecisionTranscripts({
    activeThread: effectiveActiveThread,
    extraVisibleThreads: extraVisibleGridThreads,
    hubSnapshot,
    hubSnapshotFetchedAtMs,
    hubBots,
    isZh,
    onHubSnapshot: setHubSnapshot,
    onFallbackSend: (thread, text) => {
      void hubChat.sendMessage(thread, text);
    },
    onWakeTriggered: () => {
      void syncFromRealHub();
    },
    onWsReconnect: () => {
      void syncFromRealHub(FULL_HUB_SYNC_SCOPE);
    },
    sendHubWsMessage: hubChat.sendWsMessage,
    wsOpenGen: hubChat.wsOpenGen,
  });
  ingestTranscriptDeltaRef.current = ingestTranscriptDelta;
  ingestTerminalQueueUpdateRef.current = ingestTerminalQueueUpdate;
  markReconcilingForResyncRef.current = markReconcilingForResync;

  const resolvedMachines = useMemo(
    () => deriveResolvedMachines(hubSnapshot, hubChat.hubStatus.machines),
    [hubChat.hubStatus.machines, hubSnapshot],
  );
  const threadLiveActivityById = useMemo(
    () =>
      buildThreadLiveActivityMap({
        threads: records,
        hubSnapshot,
        transcriptsByThread,
        backgroundTailByThread,
        pendingTurnSinceByThread,
        sendingByThread,
        interruptedAtByThread,
        structuredStatusByThread,
        hubSnapshotFetchedAtMs,
        swarmMembersByThread,
        swarmUpdatedAtByThread,
        backgroundWorkByThread,
        backgroundWorkUpdatedAtByThread,
        isZh,
      }),
    [
      backgroundTailByThread,
      backgroundWorkByThread,
      backgroundWorkUpdatedAtByThread,
      hubSnapshot,
      hubSnapshotFetchedAtMs,
      interruptedAtByThread,
      isZh,
      pendingTurnSinceByThread,
      records,
      sendingByThread,
      structuredStatusByThread,
      swarmExpiryTick,
      swarmMembersByThread,
      swarmUpdatedAtByThread,
      transcriptsByThread,
    ],
  );
  const primaryMachine = useMemo(
    () => derivePrimaryMachine(resolvedMachines),
    [resolvedMachines],
  );

  const formFactor = useFormFactor();
  // Live Agent Browser overlay state (shared across Chat, Agents, Tasks, Artifacts & Computer)
  const allAgentBrowsers = useMemo<AgentBrowserInfo[]>(
    () => hubSnapshot?.agent_browsers ?? [],
    [hubSnapshot?.agent_browsers],
  );
  const anyBrowserNeedsPerson = useMemo(
    () => allAgentBrowsers.some(browserNeedsPerson),
    [allAgentBrowsers],
  );
  const [browserOverlayMode, setBrowserOverlayMode] =
    useState<BrowserOverlayMode>("closed");
  const [browserOverlayMachineId, setBrowserOverlayMachineId] = useState<
    string | null
  >(null);
  const [selectedBrowserByMachine, setSelectedBrowserByMachine] = useState<
    Record<string, string | null>
  >({});
  const openAgentBrowserOverlay = useCallback(
    (opts?: {
      machineId?: string | null;
      browserId?: string | null;
      activeTerminalId?: string | null;
    }) => {
      const targetMachineId =
        opts?.machineId &&
        allAgentBrowsers.some((b) => b.machine_id === opts.machineId)
          ? opts.machineId
          : allAgentBrowsers.find(browserNeedsPerson)?.machine_id ??
            allAgentBrowsers[0]?.machine_id ??
            opts?.machineId ??
            primaryMachine?.id ??
            null;
      if (!targetMachineId) return;
      const machineBrowsersList = allAgentBrowsers.filter(
        (b) => b.machine_id === targetMachineId,
      );
      const pickedId =
        opts?.browserId ??
        pickBrowserToOpen(
          machineBrowsersList,
          selectedBrowserByMachine[targetMachineId] ?? null,
          opts?.activeTerminalId ?? effectiveActiveThread?.id ?? null,
        );
      setBrowserOverlayMachineId(targetMachineId);
      if (pickedId) {
        setSelectedBrowserByMachine((prev) => ({
          ...prev,
          [targetMachineId]: pickedId,
        }));
      }
      setBrowserOverlayMode("expanded");
    },
    [
      allAgentBrowsers,
      effectiveActiveThread?.id,
      primaryMachine?.id,
      selectedBrowserByMachine,
    ],
  );

  // Auto-surface the live browser window when an agent newly requests human handoff (e.g. captcha/login)
  const prevBrowsersRef = useRef<AgentBrowserInfo[] | null>(null);
  useEffect(() => {
    const prev = prevBrowsersRef.current;
    prevBrowsersRef.current = allAgentBrowsers;
    if (prev === null) return;
    const freshHandoffs = findNewHandoffs(prev, allAgentBrowsers);
    if (freshHandoffs.length === 0) return;
    const target = freshHandoffs[0];
    if (!target.machine_id) return;
    setBrowserOverlayMachineId(target.machine_id);
    setSelectedBrowserByMachine((map) => ({
      ...map,
      [target.machine_id!]: target.id,
    }));
    setBrowserOverlayMode("expanded");
  }, [allAgentBrowsers]);

  const activeBrowserOverlayMachineId =
    browserOverlayMachineId ??
    allAgentBrowsers.find(browserNeedsPerson)?.machine_id ??
    allAgentBrowsers[0]?.machine_id ??
    primaryMachine?.id ??
    "";
  const activeBrowserOverlayMachineName =
    resolvedMachines.find((m) => m.id === activeBrowserOverlayMachineId)?.name ??
    activeBrowserOverlayMachineId;
  const activeOverlayBrowsers = useMemo(
    () =>
      allAgentBrowsers.filter(
        (b) => b.machine_id === activeBrowserOverlayMachineId,
      ),
    [activeBrowserOverlayMachineId, allAgentBrowsers],
  );
  const browserOverlayDeviceId = getDeviceId() || null;
  // The 电脑 page lists the pages itself
  const onComputerPage = useOdkUiStore((s) => s.activeNav === "files");
  const showBrowserPill =
    allAgentBrowsers.length > 0 && browserOverlayMode === "closed" && !onComputerPage;
  const browserPillLabel = anyBrowserNeedsPerson
    ? isZh
      ? "浏览器等你操作"
      : "Browser needs you"
    : isZh
      ? `实时浏览器 (${allAgentBrowsers.length})`
      : `Live browser (${allAgentBrowsers.length})`;
  const browserPill = !showBrowserPill ? null : (
    <Button
      variant={anyBrowserNeedsPerson ? "primary" : "outline"}
      size="sm"
      data-testid="precision-browser-floating-pill"
      onClick={() => openAgentBrowserOverlay()}
      className={cn(
        "gap-1.5 rounded-full shadow-lg/5 backdrop-blur",
        formFactor === "foldable" && "h-9 px-3 text-xs",
        !anyBrowserNeedsPerson && "bg-surface/95",
      )}
    >
      <Globe size={14} strokeWidth={1.9} />
      <span>{browserPillLabel}</span>
      <StatusDot tone={anyBrowserNeedsPerson ? "err" : "online"} size="xs" />
    </Button>
  );
  const effectiveHubConnected =
    Boolean(hubSnapshot) || hubChat.hubStatus.connected;

  const remoteFiles = usePrecisionRemoteFiles({
    machineId: primaryMachine?.id ?? hubChat.hubStatus.machineId,
    enabled: effectiveHubConnected,
  });

  const relayStatus = usePrecisionRelayStatus({
    relayOverride,
    effectiveHubConnected,
    hubChatConnected: hubChat.hubStatus.connected,
    hubLatencyMs: hubChat.hubStatus.latencyMs,
    primaryMachineName: primaryMachine?.name,
    isZh,
    activeHubUrl: secureConnection?.endpoint.hub_url,
    isLocalHubUrl,
  });

  const messagesByThread = hubChat.messagesByThread;

  const filesMachines = useMemo(
    () => deriveFilesMachines(resolvedMachines, relayStatus.mode),
    [relayStatus.mode, resolvedMachines],
  );
  const filesPinnedFolders = useMemo(
    () =>
      deriveFilesPinnedFolders(
        records,
        primaryMachine?.id ?? hubChat.hubStatus.machineId,
      ),
    [hubChat.hubStatus.machineId, primaryMachine?.id, records],
  );
  const filesTreesByMachine = useMemo(
    () =>
      deriveFilesTreesByMachine({
        machineId: primaryMachine?.id ?? hubChat.hubStatus.machineId,
        isLive: remoteFiles.isLive,
        entries: remoteFiles.entries,
      }),
    [
      hubChat.hubStatus.machineId,
      primaryMachine?.id,
      remoteFiles.entries,
      remoteFiles.isLive,
    ],
  );

  const hubConnected = relayStatus.mode !== "offline";
  // The start shows the message list whole or as loading: conversations without their
  // agents, last words, pins and groups look like somebody else's list
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [pinsLoaded, setPinsLoaded] = useState(false);
  const [cloudConfigLoaded, setCloudConfigLoaded] = useState(false);
  const listSeededRef = useRef(false);
  const listLoading = useFirstLoad({
    ready: firstSync === "done" && prefsLoaded && pinsLoaded,
    failed: firstSync === "failed",
    skip: seedIfEmpty || firstSync === "done",
  });
  // Sort by each conversation's real last message, where an older Hub doesn't say when it was
  useThreadLastMessageBackfill(records, hubSnapshot?.terminals, hubConnected && !listLoading);
  const threadForkLinks = useThreadForkLinks(hubConnected);
  // Side chats the Hub tracks (with their state) on top of the links saved in settings
  // and, under them, agents another agent started (orchestration workers)
  const threadForks = useMemo(
    () => mergeRunChildren(mergeSideChats(threadForkLinks, hubSnapshot?.side_chats), hubSnapshot?.agent_runs),
    [threadForkLinks, hubSnapshot?.side_chats, hubSnapshot?.agent_runs],
  );
  const threadOrigins = useMemo(
    () => resolveThreadOrigins(records, threadForks),
    [records, threadForks],
  );

  // Space invitations waiting for this person (Settings → Space 邀请, and a dot on Settings)
  useCloudInvitationsSync(cloudWorkspace.status === "connected");
  useEffect(() => {
    if (cloudWorkspace.status === "logged-out") clearCloudInvitations();
  }, [cloudWorkspace.status]);

  // Preferences (model choice, theme, fonts, sidebar view...) live in the Hub's settings,
  // so every device paired to it shows the same ones (lib/hubPrefs.ts).
  useEffect(() => {
    if (!hubConnected) {
      setHubPrefsWriter(null);
      return;
    }
    setHubPrefsWriter((patch) => updateSettings(patch));
    let cancelled = false;
    void getSettings()
      .then((res) => {
        if (cancelled) return;
        hydrateHubPrefs(res?.settings);
        if (listSeededRef.current) return;
        listSeededRef.current = true;
        seedAgentAvatarChoices(res?.settings);
        seedAgentAvatarSet(res?.settings);
        seedThreadForkLinks(res?.settings);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setPrefsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [hubConnected]);

  // The Cloud sign-in lives in the Hub (per-user setting `cloud.config`), never in this
  // browser's storage: signing in on one device signs in every device paired to the Hub.
  useEffect(() => {
    if (!hubConnected) return;
    setCloudConfigPersistence((raw) => {
      void updateSettings({ "cloud.config": raw ?? "" }).catch(() => {});
    });
    // What was last read from Cloud is kept on the Hub too, so the lists are there at once
    // on every device; a Hub from before this simply keeps nothing.
    setCloudCachePersistence({
      put: (entries, remove) => void putCloudCache(entries, remove).catch(() => {}),
      clear: () => void clearCloudCache().catch(() => {}),
    });
    let cancelled = false;
    // Not waited for long: without it the lists are read from Cloud as before
    const keptLists = Promise.race([
      getCloudCache().then((res) => res?.entries ?? null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ]).catch(() => null);
    void Promise.all([getSettings(), keptLists])
      .then(([res, kept]) => {
        if (cancelled) return;
        // Signed in here while the Hub was away, or by an older version in this
        // browser's storage (moved to the Hub once)
        const here = loadCloudConfig();
        const legacyRaw = takeLegacyCloudConfig();
        hydrateCloudConfig(res?.settings?.["cloud.config"] ?? null);
        const hubCfg = loadCloudConfig();
        if (hubCfg?.token) {
          if (cloudWorkspace.status !== "connected") void cloudWorkspace.connect(hubCfg, kept);
          return;
        }
        hydrateCloudConfig(legacyRaw);
        const carried = here?.token ? here : loadCloudConfig();
        if (!carried?.token) {
          hydrateCloudConfig(null);
          return;
        }
        hydrateCloudConfig(JSON.stringify(carried));
        void updateSettings({ "cloud.config": JSON.stringify(carried) }).catch(() => {});
        if (cloudWorkspace.status !== "connected") void cloudWorkspace.connect(carried);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setCloudConfigLoaded(true);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hubConnected]);

  const onTasksPage = useOdkUiStore((s) => s.activeNav === "tasks");
  const workItemsQuery = useQuery<WorkItem[], Error>(
    {
      queryKey: odkQueryKeys.hubWorkItems(),
      queryFn: ({ signal }) => listWorkItems({ includeClosed: true }, signal),
      enabled: Boolean(hubConnected),
      staleTime: 15_000,
      // The Hub doesn't say when a Bot's task changes
      refetchInterval: onTasksPage ? 15_000 : false,
    },
    odkQueryClient,
  );
  const workItems = Array.isArray(workItemsQuery.data) ? workItemsQuery.data : EMPTY_WORK_ITEMS;
  const { mergedLists, mergedTasks } = useMemo(
    () =>
      deriveMergedListsAndTasks({
        hubTodos,
        cloudLists: cloudWorkspace.lists,
        cloudTasks: cloudWorkspace.tasks,
        linkedLists: hubSpaces.flatMap((s) =>
          s.cloud_list_id && s.cloud_key ? [{ id: s.cloud_list_id, key: s.cloud_key }] : [],
        ),
        workItems,
        bots: hubBots,
        recordsCount: records.length,
        primaryMachineName: primaryMachine?.name,
        isZh,
      }),
    [
      cloudWorkspace.lists,
      cloudWorkspace.tasks,
      hubBots,
      hubSpaces,
      hubTodos,
      isZh,
      primaryMachine?.name,
      records.length,
      workItems,
    ],
  );

  const activeTaskDocData = useMemo(
    () =>
      deriveActiveTaskDocData({
        hubDrafts,
        primaryMachineName: primaryMachine?.name,
        isZh,
      }),
    [hubDrafts, isZh, primaryMachine?.name],
  );

  const cloudSignedIn =
    cloudOverride?.signedIn ??
    (cloudWorkspace.status === "connected" ||
      hubTodos.length > 0 ||
      effectiveHubConnected);
  const cloudLists = cloudOverride?.lists ?? mergedLists;
  const personalListId = personalTaskListId(cloudLists);
  const cloudTasks = cloudOverride?.tasks ?? mergedTasks;

  const rawUnifiedSpaces = useMemo(
    () => deriveUnifiedSpaces(hubSpaces, cloudLists),
    [cloudLists, hubSpaces],
  );
  const activeOrgMeta = useMemo(
    () =>
      deriveActiveOrgMeta({
        customOrgName,
        cloudLists,
        isZh,
      }),
    [cloudLists, customOrgName, isZh],
  );
  // 组织 only for someone in two or more Cloud orgs: otherwise Spaces sit under the
  // person's own name and nothing names an org (no renaming it, no org logo)
  const orgLayer = showsOrgLayer(countCloudOrgs(cloudLists));
  const activeOrgName = topLevelName({
    orgLayer,
    orgName: activeOrgMeta.name,
    userName: cloudWorkspace.me?.name,
    isZh,
  });
  // Until Cloud says who this is, no name: a stand-in would change to the real one
  const orgNameLoading = useFirstLoad({
    ready:
      Boolean(cloudWorkspace.me) ||
      cloudWorkspace.status === "connected" ||
      cloudWorkspace.status === "error" ||
      cloudWorkspace.status === "offline" ||
      (cloudConfigLoaded && !loadCloudConfig()?.token),
    failed: firstSync === "failed",
    skip: seedIfEmpty,
  });
  const workspaceLogos = useWorkspaceLogos({
    hubConnected: effectiveHubConnected,
    cloudWorkspace,
    orgMeta: activeOrgMeta,
    unifiedSpaces: rawUnifiedSpaces,
  });
  const unifiedSpaces = useMemo(
    () => workspaceLogos.enrichSpacesWithLogos(rawUnifiedSpaces),
    [rawUnifiedSpaces, workspaceLogos],
  );
  // Sync pinned conversations with Hub settings across devices via serialized
  // read-modify-write ops, live `/ws/events` `settings_updated` broadcasts, and
  // foreground/focus reconciliation so stale devices never overwrite each other.
  useEffect(() => {
    if (!hubConnected) {
      pinnedSyncRef.current?.dispose();
      pinnedSyncRef.current = null;
      setPinnedThreadsMutationHandler(null);
      setPinnedThreadsPersistence(null);
      return;
    }
    const controller = createPinnedThreadsSyncController({
      getSettings,
      updateSettings,
      onApply: hydratePinnedThreadIds,
      getInitialLocalIds: () => useOdkUiStore.getState().pinnedThreadIds,
    });
    pinnedSyncRef.current = controller;
    setPinnedThreadsPersistence(null);
    setPinnedThreadsMutationHandler((op) => controller.enqueueOp(op));

    let cancelled = false;
    void controller
      .refreshFromHub({ force: true, seedLegacyIfUnset: true })
      .finally(() => {
        if (!cancelled) setPinsLoaded(true);
      });

    const refreshOnResume = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }
      void controller.refreshFromHub();
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", refreshOnResume);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", refreshOnResume);
      window.addEventListener("online", refreshOnResume);
    }

    return () => {
      cancelled = true;
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", refreshOnResume);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", refreshOnResume);
        window.removeEventListener("online", refreshOnResume);
      }
      controller.dispose();
      if (pinnedSyncRef.current === controller) {
        pinnedSyncRef.current = null;
      }
      setPinnedThreadsMutationHandler(null);
      setPinnedThreadsPersistence(null);
    };
  }, [hubConnected, hydratePinnedThreadIds]);

  // The org's name: on Cloud when the org is a Cloud org, otherwise in the Hub
  useEffect(() => {
    if (!hubConnected) return;
    let cancelled = false;
    void getSettings()
      .then((res) => {
        if (cancelled) return;
        const saved = res?.settings?.[ORG_NAME_SETTING]?.trim() || null;
        const legacy = takeLegacyCustomOrgName();
        if (!saved && legacy) {
          void updateSettings({ [ORG_NAME_SETTING]: legacy }).catch(() => {});
        }
        setCustomOrgName(saved ?? legacy);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [hubConnected, setCustomOrgName]);

  const handleRenameOrg = useCallback(
    async (nextName: string) => {
      const name = nextName.trim();
      const cfg = loadCloudConfig();
      if (activeOrgMeta.id && cfg?.token && cloudWorkspace.status === "connected") {
        if (!name) return;
        try {
          await new CloudClient({ baseUrl: cfg.baseUrl, token: cfg.token }).updateOrg(
            activeOrgMeta.id,
            { name },
          );
          await cloudWorkspace.refresh({ silent: true });
        } catch (err) {
          showNotice(
            err instanceof CloudApiError && (err.status === 403 || err.status === 401)
              ? isZh
                ? "只有组织的所有者或管理员能改名"
                : "Only the org's owners and admins can rename it"
              : err instanceof Error
                ? err.message
                : String(err),
          );
        }
        return;
      }
      setCustomOrgName(name || null);
      void updateSettings({ [ORG_NAME_SETTING]: name }).catch(() => {});
    },
    [activeOrgMeta.id, cloudWorkspace, isZh, setCustomOrgName],
  );

  const [cloudTeamMembersBySpace, setCloudTeamMembersBySpace] = useState<
    Record<string, CloudTeamMember[]>
  >({});

  const activeUnifiedSpace = useMemo(
    () => unifiedSpaces.find((s) => s.id === activeSpaceId) ?? null,
    [activeSpaceId, unifiedSpaces],
  );

  // Land straight inside a Space right after accepting an invite link; and if a
  // colleague only belongs to invited Spaces, default into their first Space.
  useEffect(() => {
    const pending = takePendingJoinedSpaceId();
    if (pending) {
      setActiveSpaceId(pending);
      // Straight to the project that was joined
      const ui = useOdkUiStore.getState();
      ui.setProjectsPlace({ showTasks: false, projectId: pending, roster: false, agentId: null });
      ui.setActiveNav("tasks");
      return;
    }
    if (
      activeSpaceId === ORG_OVERVIEW_SCOPE_ID &&
      hubSpaces.length > 0 &&
      hubSpaces.every((s) => s.role === "member")
    ) {
      setActiveSpaceId(hubSpaces[0].id);
    }
  }, [activeSpaceId, hubSpaces, setActiveSpaceId]);


  const activeNav = useOdkUiStore((s) => s.activeNav);
  const activeViewedUnreadBotId = useMemo(() => {
    if (activeNav !== "chat" && activeNav !== "bots") return null;
    const tid = effectiveActiveThread?.id;
    if (!tid) return null;
    const bot = hubBots.find(
      (b) =>
        !b.archived_at &&
        b.unread &&
        (b.terminal_id === tid ||
          b.structured_session_id === tid ||
          b.sessions?.some((s) => s.terminal_id === tid)),
    );
    return bot?.id ?? null;
  }, [activeNav, effectiveActiveThread?.id, hubBots]);

  // Clear the active Agent's unread badge on the Hub once the user stays on it
  // for 350ms while the tab/window is visible (avoids accidental clears while
  // sweeping the cursor over sidebar rows).
  useEffect(() => {
    if (!activeViewedUnreadBotId) return;
    let timer: number | null = null;
    const schedule = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        return;
      }
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = null;
        markAgentSeen(activeViewedUnreadBotId);
      }, 350);
    };
    schedule();
    const onResume = () => schedule();
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onResume);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("focus", onResume);
    }
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onResume);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("focus", onResume);
      }
    };
  }, [activeViewedUnreadBotId, markAgentSeen]);

  useEffect(() => {
    const cloudListId = activeUnifiedSpace?.cloudListId;
    if (!cloudListId || cloudWorkspace.status !== "connected") return;
    if (cloudTeamMembersBySpace[cloudListId]) return;
    const cfg = loadCloudConfig();
    if (!cfg?.token) return;
    let cancelled = false;
    const client = new CloudClient({
      baseUrl: cfg.baseUrl,
      token: cfg.token,
    });
    void client
      .fetchTeamMembers(cloudListId)
      .then((members) => {
        if (!cancelled) {
          setCloudTeamMembersBySpace((prev) => ({
            ...prev,
            [cloudListId]: members,
          }));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeUnifiedSpace?.cloudListId, cloudTeamMembersBySpace, cloudWorkspace.status]);

  const handlePromoteSpaceToCloud = useCallback(
    async (space: Pick<UnifiedSpace, "name" | "localSpaceId">) => {
      const cfg = loadCloudConfig();
      if (!cfg?.token) {
        throw new Error(
          isZh
            ? "请先在「设置 → Offdesk Cloud」中登录并连接云端，再升级为云端项目。"
            : "Please sign in to Offdesk Cloud in Settings before syncing this project.",
        );
      }
      const client = new CloudClient({
        baseUrl: cfg.baseUrl,
        token: cfg.token,
      });
      const existingOrgId =
        unifiedSpaces.find((s) => s.orgId)?.orgId ?? undefined;
      const createdTeam = await client.createTeam(space.name, existingOrgId);
      if (space.localSpaceId) {
        await updateSpace(space.localSpaceId, {
          cloud_list_id: createdTeam.id,
          cloud_key:
            createdTeam.key ?? createdTeam.name.slice(0, 3).toUpperCase(),
          cloud_org_id: createdTeam.org?.id ?? null,
          cloud_org_name: createdTeam.org?.name ?? null,
        }).catch(() => {});
      }
      await Promise.all([syncFromRealHub(), cloudWorkspace.refresh()]);
      return createdTeam;
    },
    [cloudWorkspace, isZh, syncFromRealHub, unifiedSpaces],
  );

  /** A Space on this Hub: rename, recolor, unlink from Cloud. */
  const handleUpdateSpace = useCallback(
    async (spaceId: string, patch: Parameters<typeof updateSpace>[1]) => {
      await updateSpace(spaceId, patch);
      await syncFromRealHub();
    },
    [syncFromRealHub],
  );
  /** Its conversations, Bots and outputs go back to the default Space. */
  const handleDeleteSpace = useCallback(
    async (spaceId: string) => {
      await deleteSpace(spaceId);
      if (activeSpaceId === spaceId) setActiveSpaceId(ORG_OVERVIEW_SCOPE_ID);
      await syncFromRealHub();
    },
    [activeSpaceId, setActiveSpaceId, syncFromRealHub],
  );

  const prevAgentMembersRef = useRef<PrecisionAgentMember[]>([]);
  const agentMembers = useMemo(() => {
    const derived = deriveAgentMembers(
      hubBots,
      hubSnapshot?.agent_runs,
      hubSnapshot?.terminals,
      hubSnapshot?.agent_sessions,
    );
    const stabilized = stabilizeAgentMembers(
      prevAgentMembersRef.current,
      derived,
    );
    prevAgentMembersRef.current = stabilized;
    return stabilized;
  }, [
    hubBots,
    hubSnapshot?.agent_runs,
    hubSnapshot?.agent_sessions,
    hubSnapshot?.terminals,
  ]);

  const recentCwds = useMemo(
    () =>
      deriveRecentCwds({
        records,
        activeThreadId,
        terminals: hubSnapshot?.terminals,
      }),
    [activeThreadId, hubSnapshot?.terminals, records],
  );

  const handleCreateSession = useCallback(
    (input?: CreateLocalSessionInput) => {
      const created = createLocalSessionRecord(taskRefStore, input);
      protectSessionRecord(created);
      setActiveThreadId(created.id);
      return created;
    },
    [protectSessionRecord, setActiveThreadId, taskRefStore],
  );

  const autoTitledRef = useRef<Map<string, string>>(new Map());

  const handleRenameThread = useCallback(
    (record: LocalAgentTaskRecord, nextTitle: string) =>
      renameThread(record, nextTitle, primaryMachine?.id),
    [primaryMachine?.id, renameThread],
  );

  // Auto-update generic placeholder titles (e.g. "ODK-36", folder name, "Terminal")
  // as the conversation progresses with the AI, without ever overwriting user-set titles
  // or pinned Bot names.
  useEffect(() => {
    const thread = effectiveActiveThread;
    if (!thread) return;
    if (agentMembers.some((a) => a.terminalId === thread.id)) return;
    if (!isGenericThreadTitle(thread.title, thread)) return;

    const transcript = transcriptsByThread[thread.id] ?? [];
    const fallback = messagesByThread[thread.id] ?? [];
    const source =
      transcript.length > 0
        ? transcript.map((m) => ({ role: m.role, text: m.text }))
        : fallback.map((m) => ({ role: m.role, text: m.text }));
    if (source.length === 0) return;

    const derived = deriveThreadTitleFromMessages(source);
    if (!derived) return;
    if (autoTitledRef.current.get(thread.id) === derived) return;
    autoTitledRef.current.set(thread.id, derived);
    void handleRenameThread(thread, derived);
  }, [
    agentMembers,
    effectiveActiveThread,
    handleRenameThread,
    messagesByThread,
    transcriptsByThread,
  ]);

  const handleDeleteThread = useCallback(
    (record: LocalAgentTaskRecord) => {
      unpinThread(record.id);
      deleteThread(record, {
        activeThreadId,
        fallbackMachineId: primaryMachine?.id,
        clearThreadTranscript,
      });
    },
    [
      activeThreadId,
      clearThreadTranscript,
      deleteThread,
      primaryMachine?.id,
      unpinThread,
    ],
  );

  const handleDeleteThreads = useCallback(
    (recordsToDelete: readonly LocalAgentTaskRecord[]) => {
      for (const record of recordsToDelete) {
        unpinThread(record.id);
      }
      deleteThreads(recordsToDelete, {
        activeThreadId,
        fallbackMachineId: primaryMachine?.id,
        clearThreadTranscript,
      });
    },
    [
      activeThreadId,
      clearThreadTranscript,
      deleteThreads,
      primaryMachine?.id,
      unpinThread,
    ],
  );

  const spaceNameById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const s of hubSpaces) {
      map[s.id] = s.name;
    }
    for (const s of unifiedSpaces) {
      map[s.id] = s.name;
      if (s.localSpaceId) map[s.localSpaceId] = s.name;
    }
    return map;
  }, [hubSpaces, unifiedSpaces]);

  const effectiveMentionSpaceId = useMemo(() => {
    if (activeSpaceId && activeSpaceId !== ORG_OVERVIEW_SCOPE_ID) {
      const matched = unifiedSpaces.find((s) => s.id === activeSpaceId);
      return matched?.localSpaceId || matched?.id || activeSpaceId;
    }
    return null;
  }, [activeSpaceId, unifiedSpaces]);

  const handleDispatchMentionToAgent = useCallback(
    async (
      sourceThread: LocalAgentTaskRecord | null,
      targetAgent: PrecisionAgentMember,
      body: string,
    ) => {
      const handle = resolveAgentHandle(targetAgent);
      const sourceTranscript = sourceThread
        ? (transcriptsByThread[sourceThread.id] ?? [])
        : [];
      const recentMessages = sourceTranscript
        .filter(
          (m) =>
            (m.role === "user" || m.role === "agent") &&
            Boolean(m.text?.trim()),
        )
        .slice(-3)
        .map((m) => ({
          role: (m.role === "user" ? "user" : "assistant") as
            | "user"
            | "assistant",
          text: m.text,
        }));

      const prompt = buildMentionDispatchPrompt({
        body,
        sourceThreadTitle: sourceThread?.title ?? null,
        sourceThreadRef:
          sourceThread?.cloudBinding?.cloudRef ?? sourceThread?.ref ?? null,
        recentMessages,
        isZh,
      });

      try {
        await sendToBot(targetAgent.id, prompt);
        if (targetAgent.terminalId) {
          seedOptimisticTurn(targetAgent.terminalId, body);
        }
        showNotice(
          isZh
            ? `已派活给 ${targetAgent.name} (@${handle})`
            : `Dispatched to ${targetAgent.name} (@${handle})`,
          {
            id: `mention-dispatch-${targetAgent.id}`,
            timeoutMs: 7000,
            action: {
              label: isZh ? "前往查看" : "Open",
              run: () => selectAgent(targetAgent),
            },
          },
        );
        void syncFromRealHub();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        showNotice(
          isZh
            ? `派活给 ${targetAgent.name} 失败：${msg}`
            : `Failed to dispatch to ${targetAgent.name}: ${msg}`,
          { tone: "error", timeoutMs: 6000 },
        );
      }
    },
    [
      isZh,
      seedOptimisticTurn,
      selectAgent,
      syncFromRealHub,
      transcriptsByThread,
    ],
  );

  const handleOpenTaskChat = useCallback(
    (task: CloudTaskItem) => {
      const bound = bindCloudTaskToLocalSession(taskRefStore, task, {
        machineId: relayStatus.machineName,
      });
      setActiveThreadId(bound.id);
    },
    [relayStatus.machineName, taskRefStore],
  );

  const handleMoveToCloud = useCallback(
    (task: CloudTaskItem, targetListId: string) => {
      promoteTaskToCloudList({
        task,
        targetListId,
        taskRefStore,
        cloudOverride,
        cloudWorkspace,
      });
    },
    [cloudOverride, cloudWorkspace, taskRefStore],
  );

  const handleCreateLocalTask = useCallback(
    async (input: {
      title: string;
      notes?: string;
      listId?: string;
      tags?: string[];
      startDate?: string | null;
      dueDate?: string | null;
      status?: CloudTaskStatus;
      attachments?: File[];
      aiEnrich?: boolean;
    }, failureAction?: NoticeAction) => {
      const attachments = input.attachments ?? [];
      const isCloud = cloudWorkspace.status === "connected";
      const targetList = cloudLists.find((l) => l.id === input.listId);
      let resolvedTeamId: string | null = null;

      if (isCloud) {
        if (input.listId) {
          resolvedTeamId = targetList?.kind === "team" ? targetList.id : null;
        } else if (activeUnifiedSpace?.cloudListId) {
          resolvedTeamId = activeUnifiedSpace.cloudListId;
        }
      }

      const createTask = async (): Promise<{
        id: string;
        ref?: string;
        teamId?: string | null;
        version?: number | null;
      }> => {
        if (isCloud) {
          return cloudWorkspace.createTask({
            title: input.title,
            description: input.notes ?? null,
            status: input.status ?? "not-started",
            tags: input.tags ?? [],
            startDate: input.startDate ?? null,
            dueDate: input.dueDate ?? null,
            teamId: resolvedTeamId,
          });
        }
        const created = await createTodo({
          title: input.title,
          notes: input.notes,
          // The Hub knows a list by its key
          project_group: targetList?.key,
          due_date: input.dueDate ?? null,
          tags: input.tags ?? [],
        });
        if (
          (input.status && input.status !== "not-started") ||
          input.startDate
        ) {
          await patchTodo(created.id, {
            ...(input.status ? { status: input.status } : {}),
            ...(input.startDate ? { start_date: input.startDate } : {}),
          });
        }
        // The task is there even when this refresh fails
        await syncFromRealHub().catch(() => {});
        return { id: created.id };
      };

      // Stay on the current page; the toast says how it went and leads to the task (OFF-213)
      const created = await createTaskWithNotice({
        title: input.title,
        isZh,
        aiEnrich: input.aiEnrich,
        create: createTask,
        onView: (task) =>
          focusTask(task.id, input.listId ?? taskListId(task, personalListId)),
        failureAction,
      });
      const createdTaskId = created.id;
      const createdVersion = created.version ?? null;

      // Videos and files go straight onto the task; the local PM AI reads screenshots only
      const uploadToTask = (files: readonly File[], taskId: string) => {
        if (!isCloud) return;
        for (const file of files) {
          void cloudWorkspace.uploadAttachment(taskId, file).catch((err) => {
            showNotice(taskUploadErrorMessage(file.name, err, isZh), {
              tone: "error",
            });
          });
        }
      };
      const aiImages = attachments.filter(isTaskImageFile);

      if (input.aiEnrich) {
        uploadToTask(
          attachments.filter((file) => !isTaskImageFile(file)),
          createdTaskId,
        );
        const pmBotId = getCachedTaskAiSettings().pmBotId;
        const pmBot = pmBotId
          ? hubBots.find((b) => b.id === pmBotId) ?? null
          : null;
        const targetMachineId = resolveTaskAiTargetMachineId({
          pmBotMachineId: pmBot?.machine_id ?? null,
          primaryMachine,
          machines: resolvedMachines,
        });
        const targetCwd =
          effectiveActiveThread?.cwd || recentCwds[0] || undefined;
        const recentTitles = cloudTasks
          .filter((t) => !isTaskEnded(t.status) && t.id !== createdTaskId)
          .slice(0, 15)
          .map((t) => t.title)
          .filter(Boolean);
        const availableBots = agentMembers.slice(0, 12).map((a) => ({
          id: a.id,
          name: a.name,
          role: a.role,
          cwd: a.cwd ?? null,
        }));
        const taskIdForClosure = createdTaskId;
        const baseTags = input.tags ?? [];
        const baseStartDate = input.startDate ?? null;
        const baseDueDate = input.dueDate ?? null;

        void runBackgroundTaskAiEnrich({
          taskId: taskIdForClosure,
          originalTitle: input.title,
          originalNotes: input.notes ?? "",
          attachments: aiImages,
          machineId: targetMachineId,
          cwd: targetCwd,
          spaceName: activeUnifiedSpace?.name ?? targetList?.name,
          recentTaskTitles: recentTitles,
          availableBots,
          locale,
          onUploadTaskAttachment: isCloud
            ? async (file) => {
                await cloudWorkspace.uploadAttachment(taskIdForClosure, file);
              }
            : undefined,
          cloudWriteBack: isCloud
            ? {
                baseVersion: createdVersion,
                baseTags,
                baseStartDate,
                baseDueDate,
                getAccess: async () =>
                  (await cloudWorkspace.getHandOffAccess?.()) ?? null,
                onSaved: () => cloudWorkspace.refresh({ silent: true }),
              }
            : undefined,
          onApplyEnriched: async (draft, mergedDescription) => {
            const {
              tags: mergedTags,
              startDate: nextStartDate,
              dueDate: nextDueDate,
              recurrence: nextRecurrence,
            } = mergeTaskAiDraftFields(draft, {
              tags: baseTags,
              startDate: baseStartDate,
              dueDate: baseDueDate,
            });
            if (isCloud) {
              await cloudWorkspace.updateTask(taskIdForClosure, {
                title: draft.title,
                description: mergedDescription,
                ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
                ...(nextStartDate ? { startDate: nextStartDate } : {}),
                ...(nextDueDate ? { dueDate: nextDueDate } : {}),
                ...(nextRecurrence ? { recurrence: nextRecurrence } : {}),
              });
            } else {
              const saved = await patchTodo(taskIdForClosure, {
                title: draft.title,
                notes: mergedDescription,
                ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
                ...(nextStartDate ? { start_date: nextStartDate } : {}),
                ...(nextDueDate ? { due_date: nextDueDate } : {}),
                ...(nextRecurrence ? { recurrence: nextRecurrence } : {}),
              });
              // Cloud came back while the AI was writing, and has the first version
              if (saved.cloud_id) {
                await cloudWorkspace
                  .updateTask(saved.cloud_id, {
                    title: draft.title,
                    description: mergedDescription,
                    ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
                    ...(nextStartDate ? { startDate: nextStartDate } : {}),
                    ...(nextDueDate ? { dueDate: nextDueDate } : {}),
                    ...(nextRecurrence ? { recurrence: nextRecurrence } : {}),
                  })
                  .catch(() => {});
              }
              await syncFromRealHub();
            }
          },
        });
      } else {
        uploadToTask(attachments, createdTaskId);
      }

      return createdTaskId;
    },
    [
      activeUnifiedSpace?.cloudListId,
      activeUnifiedSpace?.name,
      agentMembers,
      cloudLists,
      cloudTasks,
      cloudWorkspace,
      effectiveActiveThread?.cwd,
      focusTask,
      hubBots,
      isZh,
      locale,
      personalListId,
      primaryMachine,
      recentCwds,
      resolvedMachines,
      syncFromRealHub,
    ],
  );

  const handleCreatePmBot = useCallback(async (): Promise<string | null> => {
    const targetMachine =
      (primaryMachine?.online ? primaryMachine : null) ??
      resolvedMachines.find((m) => m.online) ??
      null;
    if (!targetMachine) {
      throw new Error(
        isZh
          ? "当前没有在线的本机节点，请先连接一台设备。"
          : "No online machine found. Connect a machine first.",
      );
    }
    const deviceId = getDeviceId();
    try {
      await requestControl(targetMachine.id, deviceId);
    } catch {
      // Best-effort lease acquisition
    }
    const cwd = effectiveActiveThread?.cwd || recentCwds[0] || "~";
    const name = isZh ? "PM 助手" : "Task PM";
    const role = isZh
      ? "负责分析任务截图、梳理需求与生成结构化任务描述的本机 PM 智能体"
      : "Local PM agent for analyzing task screenshots and drafting structured task specs";
    const session = await createBotSession(targetMachine.id, {
      agent_kind: "claude",
      cwd,
      title: name,
      auto_run: true,
      device_id: deviceId,
      bot: true,
    });
    const createdBot = await adoptTerminalBot({
      terminal_id: session.id,
      name,
      role,
    });
    const pmSoul = isZh
      ? [
          "你是用户的专属本地产品经理（PM）智能体，专门负责在新建任务时分析截图、用户速记与项目上下文，产出清晰、可执行、简洁的任务标题和结构化 Markdown 描述。",
          "- 标题简明扼要、动词开头、不含多余前缀。",
          "- 描述分「背景 / 现象」「目标 / 验收标准」等要点，紧扣截图细节与现有代码/业务上下文。",
          "- 永远保持只读分析，不修改代码、不执行破坏性操作。",
        ].join("\n")
      : [
          "You are the user's dedicated local Product Manager (PM) agent, specialized in turning rough notes and screenshots into clear, actionable task titles and structured Markdown descriptions.",
          "- Keep titles crisp and action-oriented.",
          "- Organize descriptions into clear sections (Context/Observation, Goal/Acceptance Criteria) grounded in screenshots and project context.",
          "- Stay strictly read-only; never edit files or run destructive commands.",
        ].join("\n");
    await putSoul(createdBot.id, pmSoul).catch(() => {});
    await syncFromRealHub();
    return createdBot.id;
  }, [
    effectiveActiveThread?.cwd,
    isZh,
    primaryMachine,
    recentCwds,
    resolvedMachines,
    syncFromRealHub,
  ]);

  const handleRetryTaskAiEnrich = useCallback(
    async (task: CloudTaskItem) => {
      const isCloud =
        cloudWorkspace.status === "connected" &&
        !hubTodos.some((t) => t.id === task.id);
      const pmBotId = getCachedTaskAiSettings().pmBotId;
      const pmBot = pmBotId
        ? hubBots.find((b) => b.id === pmBotId) ?? null
        : null;
      const targetMachineId = resolveTaskAiTargetMachineId({
        pmBotMachineId: pmBot?.machine_id ?? null,
        primaryMachine,
        machines: resolvedMachines,
      });
      const targetCwd =
        effectiveActiveThread?.cwd || recentCwds[0] || undefined;

      // Download existing image attachments from Cloud so local PM AI can inspect them
      const imageFiles: File[] = [];
      if (isCloud) {
        try {
          const atts = await cloudWorkspace.listAttachments(task.id);
          const imgs = atts
            .filter(
              (a) =>
                a.contentType?.startsWith("image/") ||
                /\.(png|jpe?g|webp|gif|bmp)$/i.test(a.name ?? ""),
            )
            .slice(0, 4);
          await Promise.all(
            imgs.map(async (att) => {
              try {
                const blobUrl = await cloudWorkspace.fetchAttachmentBlobUrl(
                  att.url,
                );
                try {
                  const res = await fetch(blobUrl);
                  const blob = await res.blob();
                  imageFiles.push(
                    new File([blob], att.name || "screenshot.png", {
                      type: att.contentType || blob.type || "image/png",
                    }),
                  );
                } finally {
                  URL.revokeObjectURL(blobUrl);
                }
              } catch {
                // ignore individual attachment download failure
              }
            }),
          );
        } catch (err) {
          // Without its screenshots the draft would be a guess from the title alone:
          // say so instead (the 20 s Cloud timeout, when the phone can't reach Cloud).
          recordTaskAiError(
            task.id,
            isZh
              ? `无法从 Cloud 取回截图：${err instanceof Error ? err.message : String(err)}`
              : `Could not fetch the screenshots from Cloud: ${err instanceof Error ? err.message : String(err)}`,
          );
          return;
        }
      }

      const recentTitles = cloudTasks
        .filter((t) => !isTaskEnded(t.status) && t.id !== task.id)
        .slice(0, 15)
        .map((t) => t.title)
        .filter(Boolean);
      const availableBots = agentMembers.slice(0, 12).map((a) => ({
        id: a.id,
        name: a.name,
        role: a.role,
        cwd: a.cwd ?? null,
      }));
      const baseTags = task.tags ?? [];
      const baseStartDate = task.startDate ?? null;
      const baseDueDate = task.dueDate ?? null;

      await runBackgroundTaskAiEnrich({
        taskId: task.id,
        originalTitle: task.title,
        originalNotes: task.description ?? "",
        attachments: imageFiles,
        machineId: targetMachineId,
        cwd: targetCwd,
        spaceName: activeUnifiedSpace?.name ?? task.listKey,
        recentTaskTitles: recentTitles,
        availableBots,
        locale,
        // Attachments are already on the Cloud task; only upload to machine /tmp.
        onUploadTaskAttachment: undefined,
        cloudWriteBack: isCloud
          ? {
              baseVersion: task.version ?? null,
              baseTags,
              baseStartDate,
              baseDueDate,
              getAccess: async () =>
                (await cloudWorkspace.getHandOffAccess?.()) ?? null,
              onSaved: () => cloudWorkspace.refresh({ silent: true }),
            }
          : undefined,
        onApplyEnriched: async (draft, mergedDescription) => {
          const {
            tags: mergedTags,
            startDate: nextStartDate,
            dueDate: nextDueDate,
            recurrence: nextRecurrence,
          } = mergeTaskAiDraftFields(draft, {
            tags: baseTags,
            startDate: baseStartDate,
            dueDate: baseDueDate,
          });
          if (isCloud) {
            await cloudWorkspace.updateTask(task.id, {
              title: draft.title,
              description: mergedDescription,
              ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
              ...(nextStartDate ? { startDate: nextStartDate } : {}),
              ...(nextDueDate ? { dueDate: nextDueDate } : {}),
              ...(nextRecurrence ? { recurrence: nextRecurrence } : {}),
            });
          } else {
            await patchTodo(task.id, {
              title: draft.title,
              notes: mergedDescription,
              ...(mergedTags.length > 0 ? { tags: mergedTags } : {}),
              ...(nextStartDate ? { start_date: nextStartDate } : {}),
              ...(nextDueDate ? { due_date: nextDueDate } : {}),
              ...(nextRecurrence ? { recurrence: nextRecurrence } : {}),
            });
            await syncFromRealHub();
          }
        },
      });
    },
    [
      activeUnifiedSpace?.name,
      agentMembers,
      cloudTasks,
      cloudWorkspace,
      effectiveActiveThread?.cwd,
      hubBots,
      hubTodos,
      isZh,
      locale,
      primaryMachine,
      recentCwds,
      resolvedMachines,
      syncFromRealHub,
    ],
  );

  const handleUpdateLocalTask = useCallback(
    async (
      taskId: string,
      patch: {
        title?: string;
        notes?: string;
        status?: CloudTaskStatus;
        cancelScope?: TaskCancelScope;
        startDate?: string | null;
        dueDate?: string | null;
        recurrence?: string | null;
        assigneeId?: string | null;
        moveTo?: string | null;
        tags?: string[];
      },
    ) => {
      // A task kept on the Hub and on Cloud goes by Cloud's id on the page; it is written on the
      // Hub, whose copy is the one shown from then on (deriveMergedListsAndTasks)
      const existingTodo =
        hubTodos.find((item) => item.id === taskId) ??
        hubTodos.find((item) => item.cloud_id === taskId) ??
        null;
      const existingLocalRecord =
        records.find((r) => r.id === taskId) ?? null;

      // 0. One that only a Bot has
      const botItem = existingTodo ? null : (workItems.find((item) => item.id === taskId) ?? null);
      if (botItem) {
        // The row changes at the tap; the Hub's list then replaces it
        const itemsKey = odkQueryKeys.hubWorkItems();
        const putItem = (next: WorkItem) =>
          setSharedQueryData<WorkItem[]>(
            itemsKey,
            (prev) => prev.map((item) => (item.id === taskId ? next : item)),
            [],
          );
        putItem({
          ...botItem,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.status !== undefined ? { status: itemStatusOfTask[patch.status] } : {}),
        });
        try {
          await changeBotTask(botItem, patch, isZh);
        } catch (err) {
          putItem(botItem);
          throw err;
        } finally {
          void odkQueryClient.invalidateQueries({ queryKey: itemsKey });
          void odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.hubWorkItem(taskId) });
        }
        return;
      }

      // 1. Live local agent session task (ODK-* from taskRefStore)
      if (!existingTodo && existingLocalRecord) {
        if (patch.status !== undefined) {
          setLocalTaskStatusOverride(taskId, patch.status);
          taskRefStore.update(taskId, { status: patch.status });
        }
        if (patch.title !== undefined) {
          taskRefStore.update(taskId, { title: patch.title });
          if (existingLocalRecord.machineId) {
            void renameTerminal(
              existingLocalRecord.machineId,
              taskId,
              patch.title,
            ).catch(() => {});
          }
        }
        const hasTodoFields =
          patch.notes !== undefined ||
          patch.startDate !== undefined ||
          patch.dueDate !== undefined ||
          patch.tags !== undefined;
        if (hasTodoFields) {
          const linkedTodo =
            hubTodos.find((t) => t.source_terminal_id === taskId) ?? null;
          if (linkedTodo) {
            await patchTodo(linkedTodo.id, {
              ...(patch.title !== undefined ? { title: patch.title } : {}),
              ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
              ...(patch.status !== undefined ? { status: patch.status } : {}),
              ...(patch.startDate !== undefined
                ? { start_date: patch.startDate }
                : {}),
              ...(patch.dueDate !== undefined ? { due_date: patch.dueDate } : {}),
              ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
            });
          } else {
            const created = await createTodo({
              title: patch.title ?? existingLocalRecord.title,
              notes: patch.notes ?? "",
              due_date: patch.dueDate ?? null,
              tags: patch.tags ?? [],
              source_terminal_id: taskId,
            });
            if (patch.status || patch.startDate) {
              await patchTodo(created.id, {
                ...(patch.status ? { status: patch.status } : {}),
                ...(patch.startDate ? { start_date: patch.startDate } : {}),
              });
            }
          }
          await syncFromRealHub();
        }
        return;
      }

      // 2. Cloud task when signed into Offdesk Cloud
      if (cloudWorkspace.status === "connected" && !existingTodo) {
        const cloudTask = cloudWorkspace.tasks.find((t) => t.id === taskId);
        await cloudWorkspace.updateTask(taskId, {
          teamId: cloudTask?.teamId ?? null,
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.notes !== undefined ? { description: patch.notes } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.cancelScope !== undefined ? { cancelScope: patch.cancelScope } : {}),
          ...(patch.startDate !== undefined ? { startDate: patch.startDate } : {}),
          ...(patch.dueDate !== undefined ? { dueDate: patch.dueDate } : {}),
          ...(patch.recurrence !== undefined ? { recurrence: patch.recurrence } : {}),
          ...(patch.assigneeId !== undefined ? { assigneeId: patch.assigneeId } : {}),
          ...(patch.moveTo !== undefined ? { moveTo: patch.moveTo } : {}),
          ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
        });
        return;
      }

      // 3. Hub SQLite personal todo
      if (
        patch.title !== undefined ||
        patch.notes !== undefined ||
        patch.status !== undefined ||
        patch.startDate !== undefined ||
        patch.dueDate !== undefined ||
        patch.recurrence !== undefined ||
        patch.tags !== undefined
      ) {
        // The row changes at the tap; the Hub's answer then replaces it
        const todoId = existingTodo?.id ?? taskId;
        const todosKey = odkQueryKeys.hubTodos();
        const putTodo = (next: TodoInfo) =>
          setSharedQueryData<TodoInfo[]>(
            todosKey,
            (prev) => prev.map((t) => (t.id === todoId ? next : t)),
            [],
          );
        if (existingTodo) {
          putTodo({
            ...existingTodo,
            ...(patch.title !== undefined ? { title: patch.title } : {}),
            ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
            ...(patch.status !== undefined ? { status: patch.status } : {}),
            ...(patch.startDate !== undefined ? { start_date: patch.startDate } : {}),
            ...(patch.dueDate !== undefined ? { due_date: patch.dueDate } : {}),
            ...(patch.recurrence !== undefined ? { recurrence: patch.recurrence } : {}),
            ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
            updated_at: Date.now(),
          });
        }
        let saved: TodoInfo;
        try {
          saved = await patchTodo(todoId, {
          ...(patch.title !== undefined ? { title: patch.title } : {}),
          ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
          ...(patch.status !== undefined ? { status: patch.status } : {}),
          ...(patch.startDate !== undefined ? { start_date: patch.startDate } : {}),
          ...(patch.dueDate !== undefined ? { due_date: patch.dueDate } : {}),
          ...(patch.recurrence !== undefined ? { recurrence: patch.recurrence } : {}),
          ...(patch.assigneeId !== undefined ? { assigneeId: patch.assigneeId } : {}),
          ...(patch.moveTo !== undefined ? { moveTo: patch.moveTo } : {}),
          ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
          });
        } catch (err) {
          if (existingTodo) putTodo(existingTodo);
          throw err;
        }
        if (saved && typeof saved === "object" && saved.id === todoId) putTodo(saved);
        // What else the change moved (a repeating task's next one) follows by itself
        void syncFromRealHub({ todos: true });
        return;
      }
      await syncFromRealHub();
    },
    [cloudWorkspace, hubTodos, isZh, records, syncFromRealHub, taskRefStore, workItems],
  );

  const handleCloudMigrated = useCallback(() => {
    void Promise.all([syncFromRealHub(), cloudWorkspace.refresh()]);
  }, [cloudWorkspace, syncFromRealHub]);

  const handleDeleteLocalTask = useCallback(
    async (taskId: string) => {
      const isLocalTodo = hubTodos.some((item) => item.id === taskId);
      if (cloudWorkspace.status === "connected" && !isLocalTodo) {
        const cloudTask = cloudWorkspace.tasks.find((t) => t.id === taskId);
        await cloudWorkspace.deleteTask(taskId, cloudTask?.teamId ?? null);
        return;
      }
      await deleteTodo(taskId);
      await syncFromRealHub();
    },
    [cloudWorkspace, hubTodos, syncFromRealHub],
  );

  const handleStartAgentInFolder = useCallback(
    (machineId: string, folderPath: string) => {
      void hubChat
        .startSessionInFolder(machineId, folderPath)
        .then((res) => {
          setActiveThreadId(res.localRecord.id);
        });
    },
    [hubChat],
  );

  const handleSendMessage = useCallback(
    async (
      thread: LocalAgentTaskRecord | null,
      overrideText?: string,
      opts?: { forceSteer?: boolean },
    ): Promise<boolean> => {
      const threadKey = thread?.id ?? activeDraftKey;
      const text = (overrideText ?? composerDraftsByThread[threadKey] ?? "").trim();
      if (!text) return false;

      const targetThread =
        thread ??
        handleCreateSession({
          title: text.slice(0, 64),
          machineId:
            primaryMachine?.id ??
            hubChat.hubStatus.machineId ??
            relayStatus.machineName,
        });

      taskRefStore.update(targetThread.id, { updatedAt: Date.now() });

      // Immediately replace a generic placeholder title (e.g. "ODK-36" or cwd name)
      // on the first substantive prompt sent in a non-Bot conversation.
      if (
        !agentMembers.some((a) => a.terminalId === targetThread.id) &&
        isGenericThreadTitle(targetThread.title, targetThread)
      ) {
        const autoTitle = deriveThreadTitleFromText(text);
        if (autoTitle && autoTitledRef.current.get(targetThread.id) !== autoTitle) {
          autoTitledRef.current.set(targetThread.id, autoTitle);
          void handleRenameThread(targetThread, autoTitle);
        }
      }

      if (isTerminalBackedThread(targetThread, hubSnapshot, hubBots)) {
        // Clear the composer immediately at 0ms alongside the optimistic user
        // bubble so slow wake/resume round-trips never leave sent text stuck in
        // the input box; restore only if delivery fails and the user hasn't
        // typed a new draft in the meantime.
        setComposerValueForThread(threadKey, "");
        const ok = await sendPromptToLiveTerminal(targetThread, text, opts);
        if (!ok) {
          setComposerValueForThread(threadKey, (prev) => (prev ? prev : text));
        }
        return ok;
      }
      setComposerValueForThread(threadKey, "");
      const res = await hubChat.sendMessage(targetThread, text);
      return Boolean(res.delivered);
    },
    [
      activeDraftKey,
      agentMembers,
      composerDraftsByThread,
      handleCreateSession,
      handleRenameThread,
      hubBots,
      hubChat,
      hubSnapshot,
      primaryMachine?.id,
      relayStatus.machineName,
      sendPromptToLiveTerminal,
      setComposerValueForThread,
    ],
  );

  // Pending rewind confirmation dialog state (chat-only by default, optional file revert)
  const [pendingRewind, setPendingRewind] = useState<{
    thread: LocalAgentTaskRecord;
    message: TerminalTranscriptMessage;
    agent: "claude" | "codex" | "antigravity" | null;
    isStructured: boolean;
  } | null>(null);
  const [pendingRewindRevertFiles, setPendingRewindRevertFiles] = useState(false);
  const [rewindCheckpointState, setRewindCheckpointState] = useState<
    "checking" | { canRestoreFiles: boolean; reason?: string | null }
  >("checking");

  const isStructuredThread = useCallback(
    (thread: LocalAgentTaskRecord | null): boolean =>
      isStructuredSessionThread({
        threadId: thread?.id,
        agentSessions: hubSnapshot?.agent_sessions,
        hubBots,
      }),
    [hubBots, hubSnapshot?.agent_sessions],
  );

  const resolveThreadRewindAgent = useCallback(
    (
      thread: LocalAgentTaskRecord | null,
    ): "claude" | "codex" | "antigravity" | null => {
      if (!thread) return null;
      const sessionKind = hubSnapshot?.agent_sessions?.find(
        (s) => s.id === thread.id,
      )?.agent_kind;
      const agent = resolveConversationAgent({
        agentKind:
          sessionKind ||
          hubSnapshot?.agent_runs?.find((r) => r.terminal_id === thread.id)
            ?.agent ||
          thread.agentKind,
        title: thread.title,
      });
      if (agent === "claude" || agent === "codex" || agent === "antigravity") {
        return agent;
      }
      return null;
    },
    [hubSnapshot?.agent_runs, hubSnapshot?.agent_sessions],
  );

  // When the rewind dialog opens for a structured session, preflight-check whether a
  // pre-turn workspace Git checkpoint exists for that message.
  useEffect(() => {
    if (!pendingRewind || !pendingRewind.isStructured) {
      return;
    }
    const abortController = new AbortController();
    setRewindCheckpointState("checking");
    setPendingRewindRevertFiles(false);
    checkTerminalRewindCheckpoint(
      pendingRewind.thread.id,
      pendingRewind.message.id,
      pendingRewind.message.text,
      abortController.signal,
    )
      .then((res) => {
        if (abortController.signal.aborted) return;
        const canRestoreFiles = Boolean(res.can_restore_files);
        setRewindCheckpointState({
          canRestoreFiles,
          reason: res.reason ?? null,
        });
        if (!canRestoreFiles) {
          setPendingRewindRevertFiles(false);
        }
      })
      .catch(() => {
        if (abortController.signal.aborted) return;
        setRewindCheckpointState({
          canRestoreFiles: false,
          reason: "no_checkpoint",
        });
        setPendingRewindRevertFiles(false);
      });
    return () => {
      abortController.abort();
    };
  }, [pendingRewind]);

  const canRevertPendingRewindFiles = pendingRewind
    ? pendingRewind.isStructured
      ? rewindCheckpointState !== "checking" &&
        rewindCheckpointState.canRestoreFiles
      : pendingRewind.agent === "antigravity" ||
        pendingRewind.agent === "claude"
    : false;

  // Open confirmation dialog before rewinding (defaults to conversation-only;
  // structured sessions check Git checkpoint availability across all engines, while
  // legacy PTY threads keep Antigravity/Claude file-revert opt-in).
  const handleRecallMessage = useCallback(
    (
      thread: LocalAgentTaskRecord | null,
      message: TerminalTranscriptMessage,
    ) => {
      if (!thread) return;
      const structured = isStructuredThread(thread);
      const agent = resolveThreadRewindAgent(thread);
      if (!structured && !agent) return;
      setPendingRewindRevertFiles(false);
      if (structured) {
        setRewindCheckpointState("checking");
      }
      setPendingRewind({ thread, message, agent, isStructured: structured });
    },
    [isStructuredThread, resolveThreadRewindAgent],
  );

  const handleConfirmRewind = useCallback(async () => {
    if (!pendingRewind) return;
    const { thread, message } = pendingRewind;
    const revertFiles = Boolean(
      pendingRewindRevertFiles && canRevertPendingRewindFiles,
    );
    setPendingRewind(null);
    const result = await recallMessage(thread, message, { revertFiles });
    if (!result) return;
    if (!result.ok) {
      showNotice(result.error, { tone: "error" });
      return;
    }
    const draft = (composerDraftsByThread[thread.id] ?? "").trim();
    setComposerValueForThread(
      thread.id,
      draft ? `${message.text}\n\n${draft}` : message.text,
    );
    const didRestoreFiles =
      result.filesRestored !== undefined
        ? Boolean(result.filesRestored)
        : revertFiles;
    showNotice(
      didRestoreFiles
        ? isZh
          ? "已撤回对话并还原工作区文件"
          : "Rewound conversation & restored workspace files"
        : isZh
          ? "已撤回对话"
          : "Rewound conversation",
    );
  }, [
    canRevertPendingRewindFiles,
    composerDraftsByThread,
    isZh,
    pendingRewind,
    pendingRewindRevertFiles,
    recallMessage,
    setComposerValueForThread,
  ]);

  // All structured sessions (Antigravity, Claude, Codex, Grok, Kimi, etc.) and legacy
  // Claude Code / Codex / Antigravity PTY terminals support rewind on capable nodes.
  const canRecallIn = useCallback(
    (thread: LocalAgentTaskRecord | null): boolean => {
      if (!thread || !canRewindByThread[thread.id]) return false;
      if (isStructuredThread(thread)) return true;
      return resolveThreadRewindAgent(thread) !== null;
    },
    [canRewindByThread, isStructuredThread, resolveThreadRewindAgent],
  );

  // Send model/effort switches and slash commands directly without clearing
  // whatever the user has already typed in the composer draft or mutating thread title.
  const handleRunControlCommand = useCallback(
    async (
      thread: LocalAgentTaskRecord | null,
      command: string,
    ): Promise<boolean> => {
      const trimmed = command.trim();
      if (!thread || !trimmed) return false;
      if (isTerminalBackedThread(thread, hubSnapshot, hubBots)) {
        return sendPromptToLiveTerminal(thread, trimmed);
      }
      const res = await hubChat.sendMessage(thread, trimmed);
      return Boolean(res.delivered);
    },
    [hubBots, hubChat, hubSnapshot, sendPromptToLiveTerminal],
  );

  const handleSendCanvasInstruction = useCallback(
    (instruction: string, artboardLabel: string) => {
      const prompt = `[Canvas · ${artboardLabel}] ${instruction}`;
      handleSendMessage(effectiveActiveThread, prompt);
    },
    [effectiveActiveThread, handleSendMessage],
  );

  const [answeringRequestId, setAnsweringRequestId] = useState<string | null>(
    null,
  );
  const [answerRequestErrorByRun, setAnswerRequestErrorByRun] = useState<
    Record<string, string | null>
  >({});
  const [answeringBotAskId, setAnsweringBotAskId] = useState<string | null>(
    null,
  );
  const [botAskError, setBotAskError] = useState<string | null>(null);

  const handleAnswerBotAsk = useCallback(
    async (
      ask: BotAskInfo,
      answer: { option_id?: string; text?: string },
    ) => {
      setAnsweringBotAskId(ask.id);
      setBotAskError(null);
      const replyLabel =
        answer.text?.trim() ||
        (answer.option_id
          ? (ask.options.find((o) => o.id === answer.option_id)?.label ??
            answer.option_id)
          : "");
      const targetThreadId =
        effectiveActiveThread?.id || ask.terminal_id || "";
      try {
        await answerBotAsk(ask.id, answer);
        // Remove the answered ask immediately (bumps botAskMutationSeqRef so any
        // in-flight stale sync cannot resurrect the card) and seed an optimistic
        // bubble only if the confirmed delivery hasn't already landed.
        setHubBotAsks((prev) => prev.filter((item) => item.id !== ask.id));
        if (targetThreadId && replyLabel) {
          seedOptimisticTurn(targetThreadId, replyLabel);
        }
        void syncFromRealHub();
      } catch (err) {
        if (isBotAskAlreadyClosedError(err)) {
          setHubBotAsks((prev) => prev.filter((item) => item.id !== ask.id));
          void syncFromRealHub();
        } else {
          setBotAskError(
            err instanceof Error
              ? err.message
              : isZh
                ? "提交答复失败，请重试"
                : "Failed to submit answer",
          );
        }
      } finally {
        setAnsweringBotAskId(null);
      }
    },
    [
      effectiveActiveThread?.id,
      isZh,
      seedOptimisticTurn,
      setHubBotAsks,
      syncFromRealHub,
    ],
  );

  const handleFulfillSecretBotAsk = useCallback(
    async (ask: BotAskInfo, payload: FulfillBotAskSecretPayload) => {
      setAnsweringBotAskId(ask.id);
      setBotAskError(null);
      const targetThreadId =
        effectiveActiveThread?.id || ask.terminal_id || "";
      try {
        const res = await fulfillBotAskSecret(ask.id, payload);
        setHubBotAsks((prev) => prev.filter((item) => item.id !== ask.id));
        const safeReplyLabel =
          res.ask?.answer_text?.trim() ||
          (res.secret
            ? `offdesk vault exec --stdin ${res.secret.id.slice(0, 8)} -- <cmd>`
            : "");
        if (targetThreadId && safeReplyLabel) {
          seedOptimisticTurn(targetThreadId, safeReplyLabel);
        }
        void syncFromRealHub();
      } catch (err) {
        if (isBotAskAlreadyClosedError(err)) {
          setHubBotAsks((prev) => prev.filter((item) => item.id !== ask.id));
          void syncFromRealHub();
        } else {
          setBotAskError(
            err instanceof Error
              ? err.message
              : isZh
                ? "加密存入密钥失败，请重试"
                : "Failed to save encrypted secret",
          );
          throw err;
        }
      } finally {
        setAnsweringBotAskId(null);
      }
    },
    [
      effectiveActiveThread?.id,
      isZh,
      seedOptimisticTurn,
      setHubBotAsks,
      syncFromRealHub,
    ],
  );

  const handleSkipBotAsk = useCallback(
    async (ask: BotAskInfo) => {
      setAnsweringBotAskId(ask.id);
      setBotAskError(null);
      try {
        await skipBotAsk(ask.id);
        setHubBotAsks((prev) => prev.filter((item) => item.id !== ask.id));
        void syncFromRealHub();
      } catch (err) {
        if (isBotAskAlreadyClosedError(err)) {
          setHubBotAsks((prev) => prev.filter((item) => item.id !== ask.id));
          void syncFromRealHub();
        } else {
          setBotAskError(
            err instanceof Error
              ? err.message
              : isZh
                ? "跳过失败，请重试"
                : "Failed to skip ask",
          );
        }
      } finally {
        setAnsweringBotAskId(null);
      }
    },
    [isZh, setHubBotAsks, syncFromRealHub],
  );

  const handleSkipAllBotAsks = useCallback(
    async (asks: readonly BotAskInfo[]) => {
      if (asks.length === 0) return;
      setAnsweringBotAskId("__all__");
      setBotAskError(null);
      try {
        const results = await Promise.allSettled(
          asks.map((ask) => skipBotAsk(ask.id)),
        );
        const dismissedIds = new Set<string>();
        let firstError: unknown = null;
        results.forEach((result, index) => {
          const ask = asks[index];
          if (!ask) return;
          if (result.status === "fulfilled") {
            dismissedIds.add(ask.id);
          } else if (isBotAskAlreadyClosedError(result.reason)) {
            dismissedIds.add(ask.id);
          } else if (!firstError) {
            firstError = result.reason;
          }
        });
        if (dismissedIds.size > 0) {
          setHubBotAsks((prev) =>
            prev.filter((item) => !dismissedIds.has(item.id)),
          );
        }
        if (firstError) {
          setBotAskError(
            firstError instanceof Error
              ? firstError.message
              : isZh
                ? "批量忽略失败，请重试"
                : "Failed to dismiss asks",
          );
        }
        void syncFromRealHub();
      } finally {
        setAnsweringBotAskId(null);
      }
    },
    [isZh, setHubBotAsks, syncFromRealHub],
  );

  const waitingRunsMap = useMemo(
    () => waitingRunsByTerminal(hubSnapshot?.agent_runs ?? []),
    [hubSnapshot?.agent_runs],
  );

  const handleAnswerRunRequest = useCallback(
    async (
      run: AgentRunInfo,
      answer: { approve?: boolean; option_id?: string },
    ) => {
      const request = run.request;
      if (!request) return;
      setAnsweringRequestId(request.id);
      setAnswerRequestErrorByRun((prev) => ({ ...prev, [run.id]: null }));
      try {
        await answerRunRequest(run, answer);
        void syncFromRealHub();
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : isZh
              ? "发送确认失败，请打开终端操作"
              : "Failed to send response; try opening the terminal";
        setAnswerRequestErrorByRun((prev) => ({ ...prev, [run.id]: msg }));
      } finally {
        setAnsweringRequestId((cur) => (cur === request.id ? null : cur));
      }
    },
    [isZh, syncFromRealHub],
  );

  const handleOpenCloudLink = useCallback(
    async (target: CloudDeepLinkTarget, _rawHref: string): Promise<boolean> => {
      if (target.kind !== "cloud-page") return false;
      const needle = target.ref.trim().toLowerCase();
      if (!needle) return false;

      // 1. Instant match against synced Cloud docs (prefer local synced draft id if present)
      const matchedDoc = cloudWorkspace.docs.find(
        (d) =>
          (d.ref && d.ref.trim().toLowerCase() === needle) ||
          d.id.trim().toLowerCase() === needle,
      );
      if (matchedDoc) {
        const localSynced = hubDrafts.find(
          (draft) => !draft.archived && draft.cloud_id === matchedDoc.id,
        );
        focusDoc(localSynced ? localSynced.id : `cloud-doc:${matchedDoc.id}`, matchedDoc.listKey);
        return true;
      }

      // 2. Instant match against synced Cloud tasks (and local tasks with matching ref)
      const matchedTask = cloudTasks.find(
        (t) =>
          (t.ref && t.ref.trim().toLowerCase() === needle) ||
          t.id.trim().toLowerCase() === needle,
      );
      if (matchedTask) {
        focusTask(matchedTask.id, taskListId(matchedTask, personalListId));
        return true;
      }

      // 3. Instant match against local Hub drafts with cloud_ref / cloud_id
      const matchedDraft = hubDrafts.find(
        (draft) =>
          !draft.archived &&
          ((draft.cloud_ref && draft.cloud_ref.trim().toLowerCase() === needle) ||
            (draft.cloud_id && draft.cloud_id.trim().toLowerCase() === needle)),
      );
      if (matchedDraft) {
        focusDoc(matchedDraft.id);
        return true;
      }

      // 4. Live lookup from Offdesk Cloud when connected (handles newly created docs/tasks)
      if (
        cloudWorkspace.status === "connected" &&
        cloudWorkspace.resolveCloudRef
      ) {
        try {
          const resolved = await cloudWorkspace.resolveCloudRef(target.ref);
          if (resolved?.kind === "doc") {
            const localSynced = hubDrafts.find(
              (draft) => !draft.archived && draft.cloud_id === resolved.doc.id,
            );
            focusDoc(
              localSynced ? localSynced.id : `cloud-doc:${resolved.doc.id}`,
              resolved.doc.listKey,
            );
            return true;
          }
          if (resolved?.kind === "task") {
            focusTask(resolved.task.id, taskListId(resolved.task, personalListId));
            return true;
          }
        } catch {
          // Fall back to external browser below
        }
      }

      return false;
    },
    [cloudTasks, cloudWorkspace, focusDoc, focusTask, hubDrafts, personalListId],
  );

  useEffect(() => {
    registerInAppCloudLinkDispatcher(
      handleOpenCloudLink,
      cloudWorkspace.baseUrl || null,
    );
    return () => {
      registerInAppCloudLinkDispatcher(null, null);
    };
  }, [cloudWorkspace.baseUrl, handleOpenCloudLink]);

  const resetRuntimeSwitchClientState = useCallback(
    (terminalId: string | null | undefined, machineId: string | null | undefined) => {
      if (terminalId) {
        clearThreadTranscript(terminalId);
        writeThreadComposerPrefs(terminalId, {
          model: undefined,
          effort: undefined,
        });
        setHubSnapshot((prev) => {
          if (!prev?.agent_runs?.length) return prev;
          const now = Date.now();
          let changed = false;
          const nextRuns = prev.agent_runs.map((run) => {
            if (run.terminal_id !== terminalId || run.ended_at_ms) return run;
            changed = true;
            return {
              ...run,
              status: "done" as const,
              ended_at_ms: now,
              updated_at_ms: now,
            };
          });
          return changed ? { ...prev, agent_runs: nextRuns } : prev;
        });
      }
      if (machineId) {
        void odkQueryClient.invalidateQueries({
          queryKey: ["offdesk", "machine-agents", machineId],
        });
      }
    },
    [clearThreadTranscript, setHubSnapshot],
  );

  const handleSwitchAgentRuntime = useCallback(
    async (
      agentId: string,
      options: {
        agent: BotRuntimeEngine;
        carryContext: boolean;
        force?: boolean;
      },
    ) => {
      const targetBot =
        hubBots.find((b) => b.id === agentId) ?? null;
      const targetMember =
        agentMembers.find((a) => a.id === agentId) ?? null;
      const targetTerminalId =
        resolveBotActiveThreadId(targetBot) ||
        resolveBotActiveThreadId(targetMember) ||
        null;
      const targetMachineId =
        targetBot?.machine_id ?? targetMember?.machineId ?? null;

      const result = await switchBotRuntime(agentId, {
        agent: options.agent,
        carry_context: options.carryContext,
        wake: true,
        ...(options.force ? { force: true } : {}),
      });
      setSharedQueryData<TerminalBot[]>(
        odkQueryKeys.hubBots(),
        (prev) => prev.map((b) => (b.id === result.bot.id ? result.bot : b)),
        [],
      );
      const nextThreadId = resolveBotActiveThreadId(result.bot) || null;
      resetRuntimeSwitchClientState(targetTerminalId, targetMachineId);
      if (nextThreadId && nextThreadId !== targetTerminalId) {
        resetRuntimeSwitchClientState(nextThreadId, targetMachineId);
        const existing = taskRefStore.getBySessionId(nextThreadId);
        const record =
          existing ??
          taskRefStore.allocate({
            sessionId: nextThreadId,
            title: result.bot.name,
            cwd: result.bot.cwd || "~",
            machineId: result.bot.machine_id,
            agentKind: options.agent,
            status: "in-progress",
          });
        protectSessionRecord(record);
        if (normalizeBotRuntimeMode(result.bot.runtime_mode) === "structured") {
          patchLocalAgentSessions((prevSessions) => {
            if (prevSessions.some((s) => s.id === nextThreadId)) return null;
            return [
              {
                id: nextThreadId,
                machine_id: result.bot.machine_id,
                agent_kind: options.agent as AgentKind,
                cwd: result.bot.cwd || "~",
                title: result.bot.name,
                status: "starting" as const,
                auto_run: true,
                acp_session_id: null,
                last_event_seq: 0,
                created_at_ms: Date.now(),
              },
              ...prevSessions,
            ];
          });
        }
        if (
          activeThreadId === targetTerminalId ||
          activeThreadId === targetBot?.structured_session_id ||
          activeThreadId === targetBot?.terminal_id
        ) {
          setActiveThreadId(nextThreadId);
        }
      }
      await syncFromRealHub();
      const label =
        options.agent === "claude"
          ? "Claude Code"
          : options.agent === "codex"
            ? "Codex"
            : "Antigravity";
      showNotice(
        isZh
          ? result.carried_messages > 0
            ? `已切换运行引擎为 ${label}（已延续 ${result.carried_messages} 条上下文）`
            : `已切换运行引擎为 ${label}`
          : result.carried_messages > 0
            ? `Switched runtime to ${label} (${result.carried_messages} context messages carried)`
            : `Switched runtime to ${label}`,
      );
    },
    [
      activeThreadId,
      agentMembers,
      hubBots,
      isZh,
      protectSessionRecord,
      resetRuntimeSwitchClientState,
      setActiveThreadId,
      setHubSnapshot,
      syncFromRealHub,
      taskRefStore,
    ],
  );

  const handleRestartBot = useCallback(
    async (
      agentId: string,
      opts?: RestartBotOptions,
    ): Promise<TerminalBot> => {
      const updated = await restartBot(agentId, opts);
      await syncFromRealHub();
      showNotice(
        isZh
          ? opts?.fresh
            ? "已清空上下文并在原地重启智能体"
            : opts?.force
              ? "已强制原地重启智能体"
              : "已发起原地重启，上下文与配置将保留"
          : opts?.fresh
            ? "Restarted agent in place with a fresh conversation"
            : opts?.force
              ? "Force-restarted agent in place"
              : "Restarting agent in place with context preserved",
      );
      return updated;
    },
    [isZh, syncFromRealHub],
  );

  const [switchRuntimeThread, setSwitchRuntimeThread] =
    useState<LocalAgentTaskRecord | null>(null);
  const [botSettingsAgentId, setBotSettingsAgentId] = useState<string | null>(
    null,
  );
  const [botSettingsSection, setBotSettingsSection] =
    useState<AgentSettingsSection>("profile");
  const botFatherLaunchSeqRef = useRef(0);
  const [botFatherLaunchRequest, setBotFatherLaunchRequest] =
    useState<BotFatherLaunchRequest | null>(null);
  const [editingDrawerAgentId, setEditingDrawerAgentId] = useState<
    string | null
  >(null);
  const [creatingBotSessionId, setCreatingBotSessionId] = useState<
    string | null
  >(null);

  const handleSwitchBotRuntimeMode = useCallback(
    async (
      agentId: string,
      options: {
        mode: TerminalBotRuntimeMode;
        carryContext: boolean;
        force?: boolean;
      },
    ): Promise<SwitchBotRuntimeModeResponse> => {
      const prevBot = hubBots.find((b) => b.id === agentId) ?? null;
      const wasViewingThisBot = Boolean(
        prevBot &&
          activeThreadId &&
          (activeThreadId === prevBot.terminal_id ||
            activeThreadId === prevBot.structured_session_id ||
            prevBot.sessions?.some((s) => s.terminal_id === activeThreadId)),
      );

      const res = await switchBotRuntimeMode(agentId, {
        mode: options.mode,
        carry_context: options.carryContext,
        ...(options.force ? { force: true } : {}),
      });

      setSharedQueryData<TerminalBot[]>(
        odkQueryKeys.hubBots(),
        (prev) => prev.map((b) => (b.id === res.bot.id ? res.bot : b)),
        [],
      );

      const nextMode = normalizeBotRuntimeMode(
        res.bot.runtime_mode ?? options.mode,
      );
      const nextStructuredId = normalizeBotStructuredSessionId(
        res.structured_session_id ?? res.bot.structured_session_id,
      );
      const nextThreadId =
        nextMode === "structured" && nextStructuredId
          ? nextStructuredId
          : res.bot.terminal_id?.trim() || null;

      if (nextThreadId) {
        const existing = taskRefStore.getBySessionId(nextThreadId);
        const record =
          existing ??
          taskRefStore.allocate({
            sessionId: nextThreadId,
            title: res.bot.name,
            cwd: res.bot.cwd || "~",
            machineId: res.bot.machine_id,
            agentKind: res.bot.engine || "claude",
            status: "in-progress",
          });
        protectSessionRecord(record);

        if (nextMode === "structured" && nextStructuredId) {
          const engineKind = (res.bot.engine || "claude") as AgentKind;
          patchLocalAgentSessions((prevSessions) => {
            if (prevSessions.some((s) => s.id === nextStructuredId)) {
              return null;
            }
            return [
              {
                id: nextStructuredId,
                machine_id: res.bot.machine_id,
                agent_kind: engineKind,
                cwd: res.bot.cwd || "~",
                title: res.bot.name,
                status: "idle" as const,
                auto_run: true,
                acp_session_id: res.resumed_session_ref ?? null,
                last_event_seq: 0,
                created_at_ms: Date.now(),
              },
              ...prevSessions,
            ];
          });
        }

        if (wasViewingThisBot || botSettingsAgentId === agentId) {
          setActiveThreadId(nextThreadId);
        }
      }

      await syncFromRealHub();

      showNotice(
        isZh
          ? nextMode === "structured"
            ? "已切到原生结构化模式（免终端）"
            : "已切回终端 PTY 模式"
          : nextMode === "structured"
            ? "Switched to Native Structured mode (terminal-free)"
            : "Switched back to Terminal PTY mode",
      );
      return res;
    },
    [
      activeThreadId,
      botSettingsAgentId,
      hubBots,
      isZh,
      protectSessionRecord,
      setActiveThreadId,
      setHubSnapshot,
      syncFromRealHub,
      taskRefStore,
    ],
  );

  const botSettingsAgent = useMemo(
    () =>
      botSettingsAgentId
        ? (agentMembers.find((a) => a.id === botSettingsAgentId) ?? null)
        : null,
    [agentMembers, botSettingsAgentId],
  );
  const editingDrawerAgent = useMemo(
    () =>
      editingDrawerAgentId
        ? (agentMembers.find((a) => a.id === editingDrawerAgentId) ?? null)
        : null,
    [agentMembers, editingDrawerAgentId],
  );
  const botSettingsMachineName = useMemo(() => {
    if (!botSettingsAgent) return null;
    return (
      resolvedMachines.find((m) => m.id === botSettingsAgent.machineId)?.name ??
      botSettingsAgent.machineId
    );
  }, [botSettingsAgent, resolvedMachines]);

  // Observe Bot-owned thread transitions and fire browser system notifications only
  // when permitted by each Bot's per-Bot notification settings (notify_muted / notify_on_*).
  const prevBotNotifyStatesRef = useRef<
    Map<string, ThreadNotificationActivityState>
  >(new Map());
  useEffect(() => {
    const nextStates = new Map<string, ThreadNotificationActivityState>();
    const titles = new Map<string, string>();
    for (const rec of records) {
      titles.set(rec.id, cleanConversationTitle(rec.title, ""));
      const live = threadLiveActivityById.get(rec.id);
      const botForRec = hubBots.find(
        (b) =>
          !b.archived_at &&
          (b.terminal_id === rec.id ||
            b.structured_session_id === rec.id ||
            Boolean(b.sessions?.some((s) => s.terminal_id === rec.id))),
      );
      if (
        botForRec?.stuck_reason === "run_error" ||
        botForRec?.run_status === "error"
      ) {
        nextStates.set(rec.id, "error");
      } else if (live?.state === "waiting") {
        nextStates.set(rec.id, "waiting");
      } else if (live?.state === "working") {
        nextStates.set(rec.id, "working");
      } else {
        nextStates.set(rec.id, "idle");
      }
    }

    const candidates = detectBotNotificationTransitions({
      prevStates: prevBotNotifyStatesRef.current,
      nextStates,
      bots: agentMembers,
      threadTitles: titles,
      isZh,
    });
    prevBotNotifyStatesRef.current = nextStates;

    for (const item of candidates) {
      const bot = agentMembers.find((a) => a.id === item.botId);
      if (!bot) continue;
      dispatchBotSystemNotification({
        bot,
        kind: item.kind,
        title: item.title,
        body: item.body,
        tag: `offdesk:bot:${item.botId}:${item.threadId}:${item.kind}`,
        onClick: () => {
          useOdkUiStore.getState().setSelectedAgentId(bot.id);
          setActiveThreadId(item.threadId);
        },
      });
    }
  }, [agentMembers, hubBots, isZh, records, setActiveThreadId, threadLiveActivityById]);

  const handleCreateBotSubSession = useCallback(
    async (agent: PrecisionAgentMember) => {
      if (creatingBotSessionId === agent.id) return;
      setCreatingBotSessionId(agent.id);
      try {
        const created = await startAgentSession(agent, {
          fallbackMachineId:
            primaryMachine?.id ?? hubChat.hubStatus.machineId ?? undefined,
          fallbackCwd: recentCwds[0] ?? "~",
        });
        useOdkUiStore.getState().setSelectedAgentId(agent.id);
        setActiveThreadId(created.id);
      } catch (err) {
        showNotice(
          err instanceof Error
            ? err.message
            : isZh
              ? "新建子会话失败"
              : "Failed to start new session",
        );
      } finally {
        setCreatingBotSessionId(null);
      }
    },
    [
      creatingBotSessionId,
      hubChat.hubStatus.machineId,
      isZh,
      primaryMachine?.id,
      recentCwds,
      setActiveThreadId,
      startAgentSession,
    ],
  );

  // 重载对话 (OFF-197): restart the agent on the same session so its MCP servers load again.
  const reloadAvailabilityFor = useCallback(
    (thread: LocalAgentTaskRecord): ChatReloadAvailability => {
      const agent = resolveConversationAgent({
        agentKind:
          hubSnapshot?.agent_runs?.find((r) => r.terminal_id === thread.id)
            ?.agent || thread.agentKind,
        title: thread.title,
      });
      return chatReloadAvailability(
        agent,
        resolveThreadAgentActivity(thread).busy,
        isZh,
      );
    },
    [hubSnapshot?.agent_runs, isZh, resolveThreadAgentActivity],
  );

  const handleReloadThread = useCallback(
    (thread: LocalAgentTaskRecord) => {
      const key = chatReloadActionKey(thread.id);
      const machineId =
        thread.machineId || primaryMachine?.id || hubChat.hubStatus.machineId;
      void useOdkUiStore.getState().runTrackedAction(key, async () => {
        if (!machineId) {
          const text = isZh ? "未找到可用机器" : "No available machine";
          showNotice(text, { id: key, tone: "error" });
          throw new Error(text);
        }
        showNotice(isZh ? "正在重载对话…" : "Reloading the chat…", {
          id: key,
          timeoutMs: 0,
          dismissOnClick: false,
        });
        try {
          await reloadTerminal(machineId, thread.id);
        } catch (err) {
          const text = chatReloadErrorText(err, isZh);
          showNotice(text, { id: key, tone: "error", timeoutMs: 8000 });
          throw new Error(text);
        }
        void syncFromRealHub();
        showNotice(isZh ? "已重新连接" : "Reconnected", {
          id: key,
          action: {
            label: isZh ? "查看 MCP" : "View MCP",
            run: () =>
              useOdkUiStore.getState().openMcpServers({ machineId }),
          },
        });
      });
    },
    [hubChat.hubStatus.machineId, isZh, primaryMachine?.id, syncFromRealHub],
  );

  const handleSwitchThreadRuntime = useCallback(
    async (
      thread: LocalAgentTaskRecord,
      options: {
        agent: BotRuntimeEngine;
        carryContext: boolean;
        force?: boolean;
      },
    ) => {
      const ownerAgent =
        agentMembers.find(
          (a) =>
            a.terminalId === thread.id ||
            a.structuredSessionId === thread.id ||
            Boolean(a.sessionIds?.includes(thread.id)),
        ) ?? null;
      const targetMachineId =
        thread.machineId ||
        ownerAgent?.machineId ||
        primaryMachine?.id ||
        hubChat.hubStatus.machineId;
      if (!targetMachineId) {
        throw new Error(isZh ? "未找到可用机器" : "No available machine");
      }

      const targetLabel = formatRuntimeDisplayName(options.agent);

      // 1. Primary path (Hub v0.52.0+): true in-place temporary switch keeping the exact
      //    same terminal_id (or seamlessly following the new structured session id) and
      //    leaving any owning Agent's default engine untouched.
      try {
        const res = await switchTerminalRuntime(targetMachineId, thread.id, {
          agent: options.agent,
          carry_context: options.carryContext,
          ...(options.force ? { force: true } : {}),
        });
        resetRuntimeSwitchClientState(thread.id, targetMachineId);
        const nextThreadId = res.terminal_id?.trim() || thread.id;
        if (nextThreadId !== thread.id) {
          resetRuntimeSwitchClientState(nextThreadId, targetMachineId);
          const existing = taskRefStore.getBySessionId(nextThreadId);
          const record =
            existing ??
            taskRefStore.allocate({
              sessionId: nextThreadId,
              title: ownerAgent?.name || thread.title || targetLabel,
              cwd: thread.cwd || recentCwds[0] || "~",
              machineId: targetMachineId,
              agentKind: options.agent,
              status: "in-progress",
            });
          protectSessionRecord(record);
          if (!res.in_place) {
            patchLocalAgentSessions((prevSessions) => {
              if (prevSessions.some((s) => s.id === nextThreadId)) return null;
              return [
                {
                  id: nextThreadId,
                  machine_id: targetMachineId,
                  agent_kind: options.agent as AgentKind,
                  cwd: thread.cwd || recentCwds[0] || "~",
                  title: ownerAgent?.name || thread.title || targetLabel,
                  status: "starting" as const,
                  auto_run: true,
                  acp_session_id: null,
                  last_event_seq: 0,
                  created_at_ms: Date.now(),
                },
                ...prevSessions,
              ];
            });
          }
          if (ownerAgent) {
            setSharedQueryData<TerminalBot[]>(
              odkQueryKeys.hubBots(),
              (prev) =>
                prev.map((b) =>
                  b.id === ownerAgent.id
                    ? { ...b, structured_session_id: nextThreadId }
                    : b,
                ),
              [],
            );
          }
          setActiveThreadId(nextThreadId);
        }
        await syncFromRealHub();
        showNotice(
          isZh
            ? res.carried_messages > 0
              ? `已临时切换当前对话为 ${targetLabel}（延续 ${res.carried_messages} 条上下文，默认引擎未改）`
              : `已临时切换当前对话为 ${targetLabel}（默认引擎未改）`
            : res.carried_messages > 0
              ? `Switched this chat to ${targetLabel} (${res.carried_messages} context turns carried; default engine unchanged)`
              : `Switched this chat to ${targetLabel} (default engine unchanged)`,
        );
        return;
      } catch (err) {
        // Older Hub (e.g. v0.51.0) without `/terminals/{id}/switch-runtime` returns 404:
        // fall through seamlessly to a context-carrying continuation session.
        if (!(err instanceof ApiError && err.status === 404)) {
          throw err;
        }
      }

      // 2. Fallback path (older Hub): fetch recent turns and launch a continuation session
      //    on the target engine in the same cwd & Agent group, without changing Agent default.
      let sourceMessages: Array<{ role: string; text: string }> = [];
      if (options.carryContext) {
        try {
          const fetched = await getTerminalTranscript(
            targetMachineId,
            thread.id,
            { limit: 40 },
          );
          if (fetched.found && fetched.messages.length > 0) {
            sourceMessages = fetched.messages.map((m) => ({
              role: m.role,
              text: m.text,
            }));
          }
        } catch {
          // Best-effort: fall back to already-loaded transcript/messages in memory
        }
        if (sourceMessages.length === 0) {
          const loaded = transcriptsByThread[thread.id] ?? [];
          if (loaded.length > 0) {
            sourceMessages = loaded.map((m) => ({
              role: m.role,
              text: m.text,
            }));
          } else {
            const fallback = messagesByThread[thread.id] ?? [];
            sourceMessages = fallback.map((m) => ({
              role: m.role,
              text: m.text,
            }));
          }
        }
      }

      const handoff = buildConversationHandoffPrompt({
        fromAgent: thread.agentKind,
        toAgent: options.agent,
        messages: sourceMessages,
        carryContext: options.carryContext,
        isZh,
      });

      let forkChildId: string | null = null;
      const baseTitle = stripRuntimeSuffix(thread.title || "") || targetLabel;
      const nextTitle = baseTitle.includes(targetLabel)
        ? baseTitle
        : `${baseTitle} (${targetLabel})`;

      if (ownerAgent) {
        const taskRef =
          ownerAgent.sessionTaskRefs?.[thread.id] ??
          thread.cloudBinding?.cloudRef ??
          undefined;
        const created = await startAgentSession(ownerAgent, {
          title: nextTitle,
          taskRef,
          initialPrompt: handoff.prompt,
          fallbackMachineId: targetMachineId,
          fallbackCwd: thread.cwd || recentCwds[0] || "~",
          cwdOverride: thread.cwd || undefined,
          engineOverride: options.agent,
        });
        seedOptimisticTurn(created.id, handoff.prompt);
        forkChildId = created.id;
      } else {
        const deviceId = getDeviceId();
        try {
          await requestControl(targetMachineId, deviceId);
        } catch {
          // Best-effort control lease
        }
        const cwd = thread.cwd || recentCwds[0] || "~";
        const session = await createBotSession(targetMachineId, {
          agent_kind: options.agent,
          cwd,
          title: nextTitle,
          auto_run: true,
          device_id: deviceId,
        });
        const switchRecord =
          taskRefStore.getBySessionId(session.id) ??
          taskRefStore.allocate({
            sessionId: session.id,
            title: nextTitle,
            cwd: session.cwd || cwd,
            machineId: session.machine_id || targetMachineId,
            agentKind: options.agent,
            status: "in-progress",
          });
        protectSessionRecord(switchRecord);
        patchLocalAgentSessions((prevSessions) => [
          session,
          ...prevSessions.filter((s) => s.id !== session.id),
        ]);
        seedOptimisticTurn(session.id, handoff.prompt);
        void promptBotSession(targetMachineId, session.id, {
          text: handoff.prompt,
          device_id: deviceId,
        }).catch(() => {});
        setActiveThreadId(session.id);
        forkChildId = session.id;
      }

      // Nest the continuation under the conversation it came from (Hub settings,
      // shared by every device paired to this Hub).
      if (forkChildId && forkChildId !== thread.id) {
        void saveThreadForkLink(forkChildId, {
          parentId: thread.id,
          agent: options.agent,
          at: Date.now(),
        }).catch(() => {});
      }

      showNotice(
        isZh
          ? handoff.carriedMessages > 0
            ? `已用 ${targetLabel} 续接对话（带入 ${handoff.carriedMessages} 条上下文，默认引擎未改）`
            : `已用 ${targetLabel} 续接对话（默认引擎未改）`
          : handoff.carriedMessages > 0
            ? `Continued on ${targetLabel} (${handoff.carriedMessages} context turns carried; default engine unchanged)`
            : `Continued on ${targetLabel} (default engine unchanged)`,
      );
    },
    [
      agentMembers,
      hubChat.hubStatus.machineId,
      isZh,
      messagesByThread,
      primaryMachine?.id,
      protectSessionRecord,
      recentCwds,
      resetRuntimeSwitchClientState,
      seedOptimisticTurn,
      setActiveThreadId,
      setHubSnapshot,
      startAgentSession,
      syncFromRealHub,
      taskRefStore,
      transcriptsByThread,
    ],
  );

  /**
   * Open the unified Clone (分身) creation dialog for either a Bot or a standalone chat.
   */
  const openCreateCloneDialog = useCallback(
    (
      agent: PrecisionAgentMember | null,
      thread: LocalAgentTaskRecord | null,
    ) => {
      const resolvedAgent =
        agent ??
        (thread
          ? (agentMembers.find(
              (a) =>
                a.terminalId === thread.id ||
                a.structuredSessionId === thread.id ||
                Boolean(a.sessionIds?.includes(thread.id)),
            ) ?? null)
          : null);
      const resolvedThread =
        thread ??
        (resolvedAgent
          ? (() => {
              const primaryId = resolveBotActiveThreadId(resolvedAgent);
              return (
                (primaryId
                  ? records.find((r) => r.id === primaryId)
                  : undefined) ?? null
              );
            })()
          : null);
      setCreateCloneTarget({
        agent: resolvedAgent,
        thread: resolvedThread,
      });
    },
    [agentMembers, records],
  );

  /**
   * Unified Clone (分身) creation: always spawns a native structured `agent_session`
   * (no legacy PTY) for both Bot clones and standalone chat clones.
   * - `carryContext: false` → fresh parallel clone (Bot clones inherit identity & dossier).
   * - `carryContext: true`  → carries recent turns from the source chat and registers
   *   in `side_chats` for `offdesk chat title/done` + review confirmation + fold-away.
   */
  const handleCreateClone = useCallback(
    async (
      target: CreateCloneDialogTarget,
      payload: CreateCloneSubmitPayload,
    ) => {
      const sourceThread = target.thread;
      const customTitle = payload.title.trim();

      const loadRecentTurns = async (
        machineId: string,
        source: LocalAgentTaskRecord,
      ): Promise<Array<{ role: string; text: string }>> => {
        const localTurns = (
          messagesByThread[source.id] ??
          transcriptsByThread[source.id] ??
          []
        )
          .filter((m) => Boolean(m.text?.trim()))
          .map((m) => ({ role: m.role, text: m.text }));
        if (localTurns.length > 0) return localTurns;
        const isStructured = Boolean(
          hubSnapshot?.agent_sessions?.some((s) => s.id === source.id),
        );
        if (!isStructured) {
          try {
            const fetched = await getTerminalTranscript(machineId, source.id, {
              limit: 40,
            });
            if (fetched.found) {
              return fetched.messages.map((m) => ({
                role: m.role,
                text: m.text,
              }));
            }
          } catch {
            // Fall back to empty context if transcript unavailable
          }
        }
        return [];
      };

      // Case 1: Agent (Bot) clone — attached to the Bot's session tabs & inherits identity.
      if (target.agent) {
        const ownerAgent = target.agent;
        const machineId =
          ownerAgent.machineId ||
          sourceThread?.machineId ||
          primaryMachine?.id ||
          hubChat.hubStatus.machineId;
        if (!machineId) {
          throw new Error(isZh ? "未找到可用机器" : "No available machine");
        }
        const kind = (
          ownerAgent.engine ||
          sourceThread?.agentKind ||
          "antigravity"
        ).toLowerCase();
        const engine: BotRuntimeEngine =
          kind === "claude" || kind === "codex" || kind === "antigravity"
            ? kind
            : "antigravity";

        if (payload.carryContext && sourceThread) {
          if (
            openSideChatCount(threadForks, sourceThread.id) >=
            MAX_OPEN_SIDE_CHATS
          ) {
            throw new Error(
              isZh
                ? `这个对话已有 ${MAX_OPEN_SIDE_CHATS} 个分身没收尾，先确认或关掉一个再开`
                : `This chat already has ${MAX_OPEN_SIDE_CHATS} open clones: confirm or close one first`,
            );
          }
          const turns = await loadRecentTurns(machineId, sourceThread);
          const handoff = buildConversationHandoffPrompt({
            fromAgent: sourceThread.agentKind,
            toAgent: engine,
            messages: turns,
            carryContext: true,
            isZh,
            purpose: "branch",
          });
          const baseTitle =
            stripRuntimeSuffix(
              cleanConversationTitle(sourceThread.title || ownerAgent.name),
            ) || ownerAgent.name;
          const label =
            customTitle ||
            (isZh ? `${baseTitle} · 分身` : `${baseTitle} · clone`);
          const record = await startAgentSession(ownerAgent, {
            title: label,
            initialPrompt: handoff.prompt,
            fallbackMachineId:
              primaryMachine?.id ?? hubChat.hubStatus.machineId ?? undefined,
            fallbackCwd: recentCwds[0] ?? "~",
          });
          seedOptimisticTurn(record.id, handoff.prompt);
          void saveThreadForkLink(record.id, {
            parentId: sourceThread.id,
            agent: engine,
            at: Date.now(),
            kind: "branch",
          }).catch(() => {});
          void registerSideChat(record.id, sourceThread.id).catch(() => {});
          showNotice(
            isZh
              ? `已创建分身（带入 ${handoff.carriedMessages} 条上下文），主对话不受影响`
              : `Clone opened (${handoff.carriedMessages} context turns carried); the main chat is untouched`,
          );
          return;
        }

        await startAgentSession(ownerAgent, {
          title: customTitle || undefined,
          fallbackMachineId:
            primaryMachine?.id ?? hubChat.hubStatus.machineId ?? undefined,
          fallbackCwd: recentCwds[0] ?? "~",
        });
        showNotice(
          isZh
            ? "已创建分身（全新上下文）"
            : "Blank clone opened",
        );
        return;
      }

      // Case 2: Standalone conversation clone — structured session nested under parent.
      if (!sourceThread) {
        throw new Error(isZh ? "未找到源对话" : "No source conversation");
      }
      const kind = (sourceThread.agentKind ?? "").toLowerCase();
      const agent: BotRuntimeEngine =
        kind === "claude" || kind === "codex" || kind === "antigravity"
          ? kind
          : "antigravity";
      if (
        openSideChatCount(threadForks, sourceThread.id) >= MAX_OPEN_SIDE_CHATS
      ) {
        throw new Error(
          isZh
            ? `这个对话已有 ${MAX_OPEN_SIDE_CHATS} 个分身没收尾，先确认或关掉一个再开`
            : `This chat already has ${MAX_OPEN_SIDE_CHATS} open clones: confirm or close one first`,
        );
      }
      const machineId =
        sourceThread.machineId ||
        primaryMachine?.id ||
        hubChat.hubStatus.machineId;
      if (!machineId) {
        throw new Error(isZh ? "未找到可用机器" : "No available machine");
      }
      const deviceId = getDeviceId();
      try {
        await requestControl(machineId, deviceId);
      } catch {
        // Best-effort control lease
      }
      const cwd = sourceThread.cwd || recentCwds[0] || "~";
      const baseTitle =
        stripRuntimeSuffix(cleanConversationTitle(sourceThread.title || "")) ||
        (isZh ? "对话" : "Chat");
      const label =
        customTitle || (isZh ? `${baseTitle} · 分身` : `${baseTitle} · clone`);

      const session = await createBotSession(machineId, {
        agent_kind: agent,
        cwd,
        title: label,
        auto_run: true,
        device_id: deviceId,
      });

      const branchRecord =
        taskRefStore.getBySessionId(session.id) ??
        taskRefStore.allocate({
          sessionId: session.id,
          title: session.title || label,
          cwd: session.cwd || cwd,
          machineId: session.machine_id || machineId,
          agentKind: session.agent_kind || agent,
          status: "in-progress",
        });
      protectSessionRecord(branchRecord);
      patchLocalAgentSessions((prevSessions) => [
        session,
        ...prevSessions.filter((s) => s.id !== session.id),
      ]);

      void saveThreadForkLink(session.id, {
        parentId: sourceThread.id,
        agent,
        at: Date.now(),
        kind: "branch",
      }).catch(() => {});
      void registerSideChat(session.id, sourceThread.id).catch(() => {});

      if (payload.carryContext) {
        const turns = await loadRecentTurns(machineId, sourceThread);
        const handoff = buildConversationHandoffPrompt({
          fromAgent: sourceThread.agentKind,
          toAgent: agent,
          messages: turns,
          carryContext: true,
          isZh,
          purpose: "branch",
        });
        seedOptimisticTurn(session.id, handoff.prompt);
        void promptBotSession(machineId, session.id, {
          text: handoff.prompt,
          device_id: deviceId,
        }).catch(() => {});
        setActiveThreadId(session.id);
        showNotice(
          isZh
            ? `已创建分身（带入 ${handoff.carriedMessages} 条上下文），主对话不受影响`
            : `Clone opened (${handoff.carriedMessages} context turns carried); the main chat is untouched`,
        );
      } else {
        setActiveThreadId(session.id);
        showNotice(
          isZh
            ? "已创建分身（全新上下文）"
            : "Blank clone opened",
        );
      }
    },
    [
      hubChat.hubStatus.machineId,
      hubSnapshot?.agent_sessions,
      isZh,
      messagesByThread,
      primaryMachine?.id,
      protectSessionRecord,
      recentCwds,
      seedOptimisticTurn,
      setActiveThreadId,
      setHubSnapshot,
      startAgentSession,
      taskRefStore,
      threadForks,
      transcriptsByThread,
    ],
  );

  /** 转为主对话: a side chat (or switch) moves back to the top of the list. */
  const handleUnnestThread = useCallback(
    (thread: LocalAgentTaskRecord) => {
      void Promise.all([
        removeSideChat(thread.id).catch((err) => {
          // An older Hub, or not a Hub side chat: only the settings link
          if (!(err instanceof ApiError && err.status === 404)) throw err;
        }),
        removeThreadForkLink(thread.id),
      ])
        .then(() => void syncFromRealHub())
        .then(() =>
          showNotice(isZh ? "已转为主对话" : "Moved to the main list"),
        )
        .catch(() =>
          showNotice(isZh ? "没能转为主对话，请稍后再试" : "Couldn't move it, try again"),
        );
    },
    [isZh, syncFromRealHub],
  );

  /** The user confirms a side chat the agent handed back (it folds away), or sends it back. */
  const handleResolveSideChat = useCallback(
    (thread: LocalAgentTaskRecord, accept: boolean) => {
      void setSideChatState(thread.id, accept ? "done" : "active")
        .then(() => syncFromRealHub())
        .then(() =>
          showNotice(
            accept
              ? isZh ? "分身已完成，已收起" : "Clone done and folded away"
              : isZh ? "已打回，分身继续" : "Sent back to the clone",
          ),
        )
        .catch((err) => showNotice(err instanceof Error ? err.message : String(err)));
    },
    [isZh, syncFromRealHub],
  );

  const renderTerminal = useCallback(
    ({
      activeThread,
      autoFocus = false,
    }: {
      activeThread: LocalAgentTaskRecord | null;
      autoFocus?: boolean;
    }) => {
      if (!activeThread) {
        return (
          <div
            data-testid="precision-live-terminal-slot"
            className="flex h-full min-h-0 w-full items-center justify-center bg-surface p-6 font-mono text-xs text-foreground-muted"
          >
            {isZh ? "请先选择一个对话" : "Select a conversation first"}
          </div>
        );
      }

      const slot = resolveTerminalSlotConfig(
        activeThread,
        hubSnapshot?.terminals,
        primaryMachine?.id,
      );
      if (!slot) {
        return (
          <div
            data-testid="precision-live-terminal-slot"
            className="flex h-full min-h-0 w-full items-center justify-center bg-surface p-6 font-mono text-xs text-foreground-muted"
          >
            {isZh ? "当前会话没有关联终端" : "No live terminal attached"}
          </div>
        );
      }

      const { machineId, terminalId, cols, rows, cwd } = slot;
      return (
        <React.Suspense
          fallback={
            <div className="flex h-full min-h-0 w-full items-center justify-center bg-surface p-6 font-mono text-xs text-foreground-muted">
              {isZh ? "正在加载终端…" : "Loading terminal…"}
            </div>
          }
        >
          <PrecisionTerminalSlot
            machineId={machineId}
            terminalId={terminalId}
            wsUrl={terminalWsUrl(machineId, terminalId, getDeviceId())}
            cols={cols}
            rows={rows}
            cwd={cwd}
            isZh={isZh}
            autoFocus={autoFocus}
          />
        </React.Suspense>
      );
    },
    [hubSnapshot?.terminals, isZh, primaryMachine?.id],
  );

  const isDesktopFormFactor = useIsDesktopFormFactor();
  const threadMainViews = useOdkUiStore((s) => s.threadMainViews);
  const setThreadMainView = useOdkUiStore((s) => s.setThreadMainView);
  /** OFF-194: on desktop a conversation with a live terminal shows the terminal in the main column. */
  const threadHasTerminal = useCallback(
    (thread: LocalAgentTaskRecord | null) =>
      Boolean(
        thread &&
          !(hubSnapshot?.agent_sessions ?? []).some((s) => s.id === thread.id) &&
          !hubBots.some(
            (b) =>
              !b.archived_at &&
              b.runtime_mode === "structured" &&
              b.structured_session_id === thread.id,
          ) &&
          resolveTerminalSlotConfig(thread, hubSnapshot?.terminals, primaryMachine?.id),
      ),
    [hubBots, hubSnapshot?.agent_sessions, hubSnapshot?.terminals, primaryMachine?.id],
  );
  const terminalThreadIds = useTerminalThreadIds(hubConnected);
  const mainShowsTerminal = useCallback(
    (thread: LocalAgentTaskRecord | null) =>
      (isDesktopFormFactor || Boolean(thread && terminalThreadIds.has(thread.id))) &&
      threadHasTerminal(thread) &&
      resolveThreadMainView(
        threadMainViews,
        thread?.id,
        Boolean(thread && terminalThreadIds.has(thread.id)),
      ) === "terminal",
    [isDesktopFormFactor, terminalThreadIds, threadHasTerminal, threadMainViews],
  );

  const [openingTerminalSessionId, setOpeningTerminalSessionId] = useState<
    string | null
  >(null);

  const resolveQuickTerminalTarget = useCallback(() => {
    const source = records.find((r) => r.id === activeThreadId) ?? null;
    const machineId =
      source?.machineId ||
      primaryMachine?.id ||
      hubChat.hubStatus.machineId ||
      null;
    const cwd =
      machineId && source?.machineId === machineId && source.cwd
        ? source.cwd
        : (recentCwds[0] ?? "~");
    return { machineId, cwd };
  }, [activeThreadId, hubChat.hubStatus.machineId, primaryMachine?.id, recentCwds, records]);

  const spawnQuickTerminal = useCallback(async () => {
    const { machineId, cwd } = resolveQuickTerminalTarget();
    if (!machineId) {
      const msg = isZh ? "没有可用的电脑" : "No machine available";
      setQuickTerminal((prev) => ({
        ...prev,
        open: true,
        creating: false,
        error: msg,
      }));
      showNotice(msg);
      return;
    }
    setQuickTerminal((prev) => ({
      ...prev,
      open: true,
      creating: true,
      error: null,
      machineId,
      cwd,
    }));
    const deviceId = getDeviceId();
    try {
      await requestControl(machineId, deviceId).catch(() => {});
      const term = await createTerminal(
        machineId,
        cwd,
        deviceId,
        undefined,
        120,
        30,
      );
      quickTerminalIdsRef.current.add(term.id);
      quickTerminalSeenLiveRef.current = false;
      useOdkUiStore.getState().requestFitOnOpen(term.id);
      setQuickTerminal({
        open: true,
        creating: false,
        error: null,
        machineId: term.machine_id || machineId,
        terminalId: term.id,
        cwd: term.cwd || cwd,
        cols: term.cols || 120,
        rows: term.rows || 30,
      });
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isZh
            ? "无法启动终端，请重试"
            : "Failed to start terminal";
      setQuickTerminal((prev) => ({
        ...prev,
        open: true,
        creating: false,
        error: msg,
      }));
    }
  }, [isZh, resolveQuickTerminalTarget]);

  const handleToggleQuickTerminal = useCallback(() => {
    setQuickTerminal((prev) => {
      if (prev.open) {
        return { ...prev, open: false };
      }
      if (prev.terminalId) {
        return { ...prev, open: true };
      }
      return prev;
    });
    if (!quickTerminal.open && !quickTerminal.terminalId && !quickTerminal.creating) {
      void spawnQuickTerminal();
    }
  }, [
    quickTerminal.creating,
    quickTerminal.open,
    quickTerminal.terminalId,
    spawnQuickTerminal,
  ]);

  const handleCloseQuickTerminal = useCallback(() => {
    const tid = quickTerminal.terminalId;
    const mid = quickTerminal.machineId;
    setQuickTerminal({
      open: false,
      creating: false,
      error: null,
      machineId: null,
      terminalId: null,
      cwd: null,
      cols: 120,
      rows: 30,
    });
    quickTerminalSeenLiveRef.current = false;
    if (tid && mid) {
      const deviceId = getDeviceId();
      void (async () => {
        await requestControl(mid, deviceId).catch(() => {});
        await destroyTerminal(mid, tid, deviceId).catch(() => {});
      })();
      setHubSnapshot((prev) =>
        prev
          ? {
              ...prev,
              terminals: (prev.terminals ?? []).filter((t) => t.id !== tid),
            }
          : prev,
      );
      taskRefStore.remove(tid);
    }
  }, [quickTerminal.machineId, quickTerminal.terminalId, setHubSnapshot, taskRefStore]);

  const handleRespawnQuickTerminalHere = useCallback(() => {
    const oldTid = quickTerminal.terminalId;
    const oldMid = quickTerminal.machineId;
    if (oldTid && oldMid) {
      const deviceId = getDeviceId();
      void (async () => {
        await requestControl(oldMid, deviceId).catch(() => {});
        await destroyTerminal(oldMid, oldTid, deviceId).catch(() => {});
      })();
      setHubSnapshot((prev) =>
        prev
          ? {
              ...prev,
              terminals: (prev.terminals ?? []).filter((t) => t.id !== oldTid),
            }
          : prev,
      );
      taskRefStore.remove(oldTid);
    }
    setQuickTerminal((prev) => ({
      ...prev,
      terminalId: null,
      error: null,
    }));
    quickTerminalSeenLiveRef.current = false;
    void spawnQuickTerminal();
  }, [
    quickTerminal.machineId,
    quickTerminal.terminalId,
    setHubSnapshot,
    spawnQuickTerminal,
    taskRefStore,
  ]);

  // Auto-clear Quick Terminal state if the user exits the shell (`exit` / Ctrl-D).
  useEffect(() => {
    const tid = quickTerminal.terminalId;
    if (!tid) return;
    const isLive = Boolean(hubSnapshot?.terminals?.some((t) => t.id === tid));
    if (isLive) {
      quickTerminalSeenLiveRef.current = true;
    } else if (quickTerminalSeenLiveRef.current) {
      quickTerminalSeenLiveRef.current = false;
      setQuickTerminal({
        open: false,
        creating: false,
        error: null,
        machineId: null,
        terminalId: null,
        cwd: null,
        cols: 120,
        rows: 30,
      });
    }
  }, [hubSnapshot?.terminals, quickTerminal.terminalId]);

  const handleUpgradeTerminalToStructured = useCallback(
    async (
      record: LocalAgentTaskRecord,
      opts: { carryContext: boolean; force?: boolean },
    ) => {
      const machineId =
        record.machineId || primaryMachine?.id || hubChat.hubStatus.machineId;
      if (!machineId) {
        throw new Error(isZh ? "未找到可用机器" : "No available machine");
      }
      const res = await upgradeTerminalToStructured(machineId, record.id, {
        carry_context: opts.carryContext,
        force: opts.force,
      });
      const nextSession = res.session;
      const upgradedRecord =
        taskRefStore.getBySessionId(nextSession.id) ??
        taskRefStore.allocate({
          sessionId: nextSession.id,
          title: nextSession.title || record.title,
          cwd: nextSession.cwd || record.cwd,
          machineId: nextSession.machine_id || machineId,
          agentKind: nextSession.agent_kind || record.agentKind,
          status: "in-progress",
        });
      protectSessionRecord(upgradedRecord);
      setHubSnapshot((prev) =>
        prev
          ? {
              ...prev,
              terminals: (prev.terminals ?? []).filter(
                (t) => t.id !== record.id,
              ),
              agent_sessions: [
                nextSession,
                ...(prev.agent_sessions ?? []).filter(
                  (s) => s.id !== nextSession.id,
                ),
              ],
            }
          : prev,
      );
      const existingFork = threadForkLinks.get(record.id);
      if (existingFork && nextSession.id !== record.id) {
        void saveThreadForkLink(nextSession.id, {
          ...existingFork,
          at: existingFork.at || Date.now(),
        }).catch(() => {});
        void removeThreadForkLink(record.id).catch(() => {});
      }
      setActiveThreadId(nextSession.id);
      void syncFromRealHub();
      showNotice(
        res.resumed_session_ref
          ? isZh
            ? "已升级为 Native Structured（无 PTY），并恢复原会话上下文"
            : "Upgraded to Native Structured (No PTY) with resumed history"
          : res.carried_messages > 0
            ? isZh
              ? `已升级为 Native Structured（带入 ${res.carried_messages} 条上下文）`
              : `Upgraded to Native Structured (${res.carried_messages} context turns carried)`
            : isZh
              ? "已升级为 Native Structured（无 PTY）"
              : "Upgraded to Native Structured (No PTY)",
      );
    },
    [
      hubChat.hubStatus.machineId,
      isZh,
      primaryMachine?.id,
      protectSessionRecord,
      setActiveThreadId,
      setHubSnapshot,
      syncFromRealHub,
      taskRefStore,
      threadForkLinks,
    ],
  );

  const handleOpenSessionTerminal = useCallback(
    async (record: LocalAgentTaskRecord) => {
      if (openingTerminalSessionId === record.id) return;
      setOpeningTerminalSessionId(record.id);
      const deviceId = getDeviceId();
      const machineId = record.machineId || primaryMachine?.id || "";
      try {
        if (machineId) {
          try {
            await requestControl(machineId, deviceId);
          } catch {
            // Best-effort control lease acquisition
          }
        }
        const res = await openAgentSessionTerminal(record.id, { deviceId });
        const openedTerm = res.terminal;
        if (openedTerm) {
          setHubSnapshot((prev) =>
            prev
              ? {
                  ...prev,
                  terminals: [
                    openedTerm,
                    ...(prev.terminals ?? []).filter(
                      (t) => t.id !== openedTerm.id,
                    ),
                  ],
                }
              : prev,
          );
        }
        const allocated =
          taskRefStore.getBySessionId(res.terminal_id) ??
          taskRefStore.allocate({
            sessionId: res.terminal_id,
            title:
              openedTerm?.title ||
              record.title ||
              res.agent_kind ||
              "Terminal",
            cwd: openedTerm?.cwd || record.cwd,
            machineId: res.machine_id || machineId,
            agentKind: res.agent_kind || record.agentKind || "terminal",
            status: "in-progress",
          });
        protectSessionRecord(allocated);
        useOdkUiStore.getState().requestFitOnOpen(res.terminal_id);
        setThreadMainView(res.terminal_id, "terminal");
        setActiveThreadId(res.terminal_id);
        if (!openedTerm) {
          void syncFromRealHub();
        }
        showNotice(
          isZh ? "已在终端中打开该对话" : "Opened conversation in terminal",
        );
      } catch (err) {
        showNotice(
          err instanceof Error
            ? err.message
            : isZh
              ? "在终端中打开失败，请重试"
              : "Failed to open in terminal",
          { tone: "error" },
        );
      } finally {
        setOpeningTerminalSessionId((prev) =>
          prev === record.id ? null : prev,
        );
      }
    },
    [
      isZh,
      openingTerminalSessionId,
      primaryMachine?.id,
      protectSessionRecord,
      setActiveThreadId,
      setHubSnapshot,
      setThreadMainView,
      syncFromRealHub,
      taskRefStore,
    ],
  );

  // The stage's Terminal tab: when the main column already shows this terminal, a
  // second view of it would fight it over the PTY size, so point there instead.
  const renderStageTerminal = useCallback(
    ({ activeThread }: { activeThread: LocalAgentTaskRecord | null }) => {
      if (activeThread && mainShowsTerminal(activeThread)) {
        return (
          <div
            data-testid="precision-stage-terminal-in-main"
            className="flex h-full min-h-0 w-full flex-col items-center justify-center gap-3 bg-surface p-6 text-center text-sm text-foreground-muted"
          >
            <span>{isZh ? "终端正在左侧主区域显示" : "The terminal is open in the main view"}</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setThreadMainView(activeThread.id, "chat")}
            >
              {isZh ? "主区域切到对话" : "Show chat in the main view"}
            </Button>
          </div>
        );
      }
      return renderTerminal({ activeThread });
    },
    [isZh, mainShowsTerminal, renderTerminal, setThreadMainView],
  );

  /** The agent a conversation belongs to. */
  const chatAgentOf = useCallback(
    (thread: LocalAgentTaskRecord) =>
      agentMembers.find(
        (a) =>
          a.terminalId === thread.id ||
          a.structuredSessionId === thread.id ||
          Boolean(a.sessionIds?.includes(thread.id)),
      ) ?? null,
    [agentMembers],
  );

  const relatedDraftsOf = useCallback(
    (thread: LocalAgentTaskRecord | null, agent: PrecisionAgentMember | null) => {
      const ids = new Set(
        [thread?.id, agent?.terminalId, ...(agent?.sessionIds ?? [])].filter(Boolean),
      );
      return hubDrafts.filter(
        (d) => !d.archived && d.source_terminal_id && ids.has(d.source_terminal_id),
      );
    },
    [hubDrafts],
  );

  const chatHeadingOf = useCallback(
    (thread: LocalAgentTaskRecord) =>
      chatHeading({
        thread,
        agent: chatAgentOf(thread),
        displayRef: thread.cloudBinding?.cloudRef,
        isZh,
      }),
    [chatAgentOf, isZh],
  );

  /** What the chat's title menu and its 摘要 tab list, on every end. */
  const reopenMainChat = useCallback(
    async (bot: TerminalBot) => {
      const noticeId = `reopen-main-chat-${bot.id}`;
      showNotice(isZh ? "主对话已关闭，正在重新打开" : "The main chat was closed. Opening it again", {
        id: noticeId,
        progress: true,
      });
      try {
        await restartBot(bot.id, { force: true });
        await syncFromRealHub();
        useOdkUiStore.getState().setSelectedAgentId(bot.id);
        setActiveThreadId(bot.terminal_id);
        dismissNotice(noticeId);
      } catch {
        showNotice(
          isZh ? "没能打开主对话，请稍后再试" : "Couldn't open the main chat, try again",
          { id: noticeId, tone: "error" },
        );
      }
    },
    [isZh, setActiveThreadId, syncFromRealHub],
  );
  const openChatById = useCallback(
    (threadId: string) => {
      setStackedChatIds([]);
      const record = records.find((r) => r.id === threadId);
      // With no conversation behind it, selecting it would show the latest one instead
      const closed = record ? undefined : hubBots.find((b) => isClosedMainChat(b, threadId));
      if (closed) {
        void reopenMainChat(closed);
        return;
      }
      const owner = record ? chatAgentOf(record) : null;
      if (owner) useOdkUiStore.getState().setSelectedAgentId(owner.id);
      setActiveThreadId(threadId);
    },
    [chatAgentOf, hubBots, records, reopenMainChat, setActiveThreadId],
  );
  // What an agent has open changes while it works: look again when a chat opens
  useEffect(() => {
    if (!activeThreadId) return;
    void odkQueryClient.refetchQueries({
      queryKey: odkQueryKeys.hubWorkItems(),
      type: "active",
      stale: true,
    });
  }, [activeThreadId]);
  const taskListKeys = useMemo(
    () => cloudLists.filter((list) => list.id !== "local-odk").map((list) => list.key),
    [cloudLists],
  );
  /** From a chat to its task, whose way back leads to the chat again. */
  const openChatTask = useCallback(
    async (task: ChatTask, threadId: string) => {
      const loaded = cloudTasks.find(
        (t) => t.id === task.taskId || t.ref.toUpperCase() === task.ref,
      );
      if (loaded) {
        focusTask(loaded.id, taskListId(loaded, personalListId), threadId);
        return;
      }
      // Its list hasn't been opened yet
      const noticeId = "open-chat-task";
      showNotice(isZh ? `正在打开 ${task.ref}` : `Opening ${task.ref}`, {
        id: noticeId,
        progress: true,
      });
      const found = await cloudWorkspace.resolveCloudRef?.(task.ref).catch(() => null);
      if (found?.kind === "task") {
        dismissNotice(noticeId);
        focusTask(found.task.id, taskListId(found.task, personalListId), threadId);
        return;
      }
      showNotice(
        isZh
          ? `没能打开任务 ${task.ref}，可能已删除，或你不在它的项目里`
          : `Couldn't open ${task.ref}. It may be deleted, or in a space you're not in`,
        { id: noticeId, tone: "error" },
      );
    },
    [cloudTasks, cloudWorkspace, focusTask, isZh, personalListId],
  );
  const chatOverviewOf = useCallback(
    (thread: LocalAgentTaskRecord): ChatOverview => {
      const agent = chatAgentOf(thread);
      const origin = threadOrigins.get(thread.id) ?? null;
      const parent = origin ? (records.find((r) => r.id === origin.parentId) ?? null) : null;
      const transcriptMessages = transcriptsByThread[thread.id] ?? EMPTY_TRANSCRIPT_MESSAGES;
      return {
        thread,
        agent,
        chats: agent
          ? buildBotSessionTabs({
              agent,
              bot: hubBots.find((b) => b.id === agent.id) ?? null,
              threads: records,
              liveActivityById: threadLiveActivityById,
              isZh,
            })
          : [],
        threads: records,
        origin,
        parent,
        parentTitle: parent ? chatHeadingOf(parent).title : null,
        derived: derivedThreadTree(thread.id, records, threadOrigins),
        steps: extractLatestPlanSteps(transcriptMessages),
        transcriptMessages,
        fallbackMessages: messagesByThread[thread.id] ?? EMPTY_FALLBACK_MESSAGES,
        hubDrafts,
        relatedDrafts: relatedDraftsOf(thread, agent),
        agents: agentMembers,
        spaceId: agent?.spaceId ?? effectiveMentionSpaceId,
        creatingChat: Boolean(agent) && creatingBotSessionId === agent?.id,
        tasks: chatTasks({
          thread,
          agent,
          isOwn: chatHeadingOf(thread).isPrimary,
          items: workItems,
          tasks: cloudTasks,
          listKeys: taskListKeys,
        }),
        onOpenTask: (task) => void openChatTask(task, thread.id),
        onOpenChat: openChatById,
        onNewChat: agent ? () => void handleCreateBotSubSession(agent) : undefined,
        onArtifact: (request) => {
          // It opens beside the chat, so the terminal gives way to it
          if (mainShowsTerminal(thread)) setThreadMainView(thread.id, "chat");
          useOdkUiStore.getState().setChatArtifactRequest({ ...request, threadId: thread.id });
        },
      };
    },
    [
      agentMembers,
      chatAgentOf,
      chatHeadingOf,
      cloudTasks,
      creatingBotSessionId,
      effectiveMentionSpaceId,
      handleCreateBotSubSession,
      hubBots,
      hubDrafts,
      isZh,
      mainShowsTerminal,
      messagesByThread,
      openChatTask,
      records,
      relatedDraftsOf,
      setActiveThreadId,
      setThreadMainView,
      taskListKeys,
      threadForks,
      threadLiveActivityById,
      threadOrigins,
      transcriptsByThread,
      workItems,
    ],
  );

  const renderChatSummary = useCallback(
    ({ activeThread }: { activeThread: LocalAgentTaskRecord }) => (
      <ChatSummaryPanel
        key={activeThread.id}
        overview={chatOverviewOf(activeThread)}
        isZh={isZh}
      />
    ),
    [chatOverviewOf, isZh],
  );

  const renderChat = useCallback(
    ({
      activeThread,
      onSelectStageTab,
      stageOpen,
      onToggleStage,
      hideHeader = false,
      place = DESKTOP_CHAT_PLACE,
      onOpenSideBySide,
      onUnifiedViewerOpenChange,
      closeUnifiedViewerNonce,
    }: {
      activeThread: LocalAgentTaskRecord | null;
      activeStageTab: PrecisionStageTab;
      onSelectStageTab: (tab: PrecisionStageTab) => void;
      stageOpen: boolean;
      onToggleStage: () => void;
      hideHeader?: boolean;
      place?: DetailPlace;
      onOpenSideBySide?: () => void;
      onUnifiedViewerOpenChange?: (open: boolean) => void;
      closeUnifiedViewerNonce?: number;
    }) => {
      const displayRef = activeThread?.cloudBinding?.cloudRef ?? "";
      const threadMessages = activeThread
        ? (messagesByThread[activeThread.id] ?? EMPTY_FALLBACK_MESSAGES)
        : EMPTY_FALLBACK_MESSAGES;
      const transcriptMessages = activeThread
        ? (transcriptsByThread[activeThread.id] ?? EMPTY_TRANSCRIPT_MESSAGES)
        : EMPTY_TRANSCRIPT_MESSAGES;
      const isLoadingTranscript =
        Boolean(activeThread) && transcriptLoadingId === activeThread?.id;
      const activeAgent = activeThread ? chatAgentOf(activeThread) : null;
      const activeWaitingRun = activeThread
        ? (waitingRunsMap.get(activeThread.id) ?? null)
        : null;
      const activeSideChat = activeThread ? (threadForks.get(activeThread.id) ?? null) : null;
      const sideChatInReview =
        activeThread && activeSideChat?.kind === "branch" && activeSideChat.state === "review"
          ? activeSideChat
          : null;
      // A phone has the terminal in its panel
      const showTerminalMain = !hideHeader && !place.onBack && mainShowsTerminal(activeThread);
      const chatMachineBrowsers =
        activeThread?.machineId
          ? allAgentBrowsers.filter((b) => b.machine_id === activeThread.machineId)
          : allAgentBrowsers;
      const effectiveChatBrowsers =
        chatMachineBrowsers.length > 0 ? chatMachineBrowsers : allAgentBrowsers;
      const activeThreadHandoffBrowser =
        effectiveChatBrowsers.find(
          (b) =>
            browserNeedsPerson(b) &&
            activeThread &&
            b.opener_terminal_id === activeThread.id,
        ) ??
        effectiveChatBrowsers.find(browserNeedsPerson) ??
        null;
      const activeAgentSession = activeThread
        ? (hubSnapshot?.agent_sessions ?? []).find(
            (s) => s.id === activeThread.id,
          ) ?? null
        : null;
      const isStructuredActiveThread = Boolean(
        activeAgentSession ||
          (activeThread &&
            activeAgent &&
            activeAgent.runtimeMode === "structured" &&
            activeAgent.structuredSessionId === activeThread.id),
      );
      const activeStructuredSessionId =
        activeAgentSession?.id ??
        (isStructuredActiveThread && activeThread ? activeThread.id : null);
      const baseSessionUsage = activeThread
        ? (usageByThread[activeThread.id] ?? null)
        : null;
      const effectiveSessionUsage =
        activeAgentSession?.current_model_id && !baseSessionUsage?.model
          ? {
              ...(baseSessionUsage ?? {}),
              model: activeAgentSession.current_model_id,
            }
          : baseSessionUsage;

      return (
        <ChatWithPreview
          data-testid="precision-live-chat"
          data-main-view={showTerminalMain ? "terminal" : "chat"}
          data-theme-mode={isDark ? "dark" : "light"}
          className="bg-background-secondary text-foreground"
        >
          <PrecisionLiveChatHeader
            activeThread={activeThread}
            activeAgent={activeAgent}
            heading={activeThread && !hideHeader ? chatHeadingOf(activeThread) : null}
            overview={activeThread && !hideHeader ? chatOverviewOf(activeThread) : null}
            stageOpen={stageOpen}
            hideHeader={hideHeader}
            place={place}
            onOpenSideBySide={onOpenSideBySide}
            onSelectStageTab={onSelectStageTab}
            onToggleStage={onToggleStage}
            onRenameThread={handleRenameThread}
            onAdoptThread={(record) =>
              openAdoptThread(record, effectiveMentionSpaceId)
            }
            onHandoffThread={setHandoffTargetThread}
            onSwitchThreadRuntime={setSwitchRuntimeThread}
            onUpgradeToStructured={
              activeThread &&
              !isStructuredActiveThread &&
              threadHasTerminal(activeThread) &&
              !terminalThreadIds.has(activeThread.id) &&
              (activeThread.agentKind === "claude" ||
                activeThread.agentKind === "codex" ||
                activeThread.agentKind === "antigravity" ||
                Boolean(activeAgent))
                ? handleUpgradeTerminalToStructured
                : undefined
            }
            onReloadThread={handleReloadThread}
            reloadAvailabilityFor={reloadAvailabilityFor}
            browserCount={effectiveChatBrowsers.length}
            onOpenBrowser={() =>
              openAgentBrowserOverlay({
                machineId:
                  activeThreadHandoffBrowser?.machine_id ??
                  activeThread?.machineId ??
                  null,
                browserId: activeThreadHandoffBrowser?.id ?? null,
                activeTerminalId: activeThread?.id ?? null,
              })
            }
            onToggleBotSettings={
              activeAgent
                ? () => {
                    setBotSettingsSection("profile");
                    setBotSettingsAgentId((prev) =>
                      prev === activeAgent.id ? null : activeAgent.id,
                    );
                  }
                : undefined
            }
            onOpenBotDebug={
              activeAgent
                ? () => {
                    setBotSettingsSection("debug");
                    setBotSettingsAgentId(activeAgent.id);
                  }
                : undefined
            }
            onRestartBot={
              activeAgent
                ? (agent, opts) => {
                    void handleRestartBot(agent.id, opts).catch((err) =>
                      showNotice(
                        err instanceof Error
                          ? err.message
                          : isZh
                            ? "原地重启失败，请重试"
                            : "Failed to restart agent",
                      ),
                    );
                  }
                : undefined
            }
            onDeleteThread={handleDeleteThread}
            onStartAgentThread={(agent) => {
              openCreateCloneDialog(agent, activeThread ?? null);
            }}
            onForkThreadToBot={(record, sourceAgent) =>
              setForkBotTarget({ thread: record, sourceAgent })
            }
            mainView={
              !hideHeader && isDesktopFormFactor && threadHasTerminal(activeThread)
                ? activeThread && terminalThreadIds.has(activeThread.id)
                  ? "terminal-only"
                  : showTerminalMain
                    ? "terminal"
                    : "chat"
                : undefined
            }
            onSelectMainView={(view) => {
              if (activeThread) setThreadMainView(activeThread.id, view);
            }}
            onOpenSessionTerminal={
              isStructuredActiveThread ? handleOpenSessionTerminal : undefined
            }
            onToggleQuickTerminal={handleToggleQuickTerminal}
            quickTerminalOpen={quickTerminal.open}
            sessionAcpId={activeAgentSession?.acp_session_id ?? null}
            openingSessionTerminal={Boolean(
              activeThread && openingTerminalSessionId === activeThread.id,
            )}
            onBranchThread={(record) => {
              openCreateCloneDialog(activeAgent ?? null, record);
            }}
            onUnnestThread={
              activeThread && canUnnest(threadForks, activeThread.id)
                ? handleUnnestThread
                : undefined
            }
          />

          <div
            className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface"
          >
            {activeThreadHandoffBrowser ? (
              <div className="shrink-0 px-3 pt-3">
                <NoticeBanner
                  data-testid="precision-chat-browser-handoff-banner"
                  tone="danger"
                  icon={<Globe size={15} className="text-destructive" />}
                  title={
                    isZh
                      ? `智能体浏览器正在等你操作${activeThreadHandoffBrowser.handoff?.reason ? `：${activeThreadHandoffBrowser.handoff.reason}` : ""}`
                      : `Agent browser needs you${activeThreadHandoffBrowser.handoff?.reason ? `: ${activeThreadHandoffBrowser.handoff.reason}` : ""}`
                  }
                  actions={
                    <Button
                      size="sm"
                      variant="primary"
                      data-testid="precision-chat-browser-handoff-open"
                      onClick={() =>
                        openAgentBrowserOverlay({
                          machineId: activeThreadHandoffBrowser.machine_id ?? null,
                          browserId: activeThreadHandoffBrowser.id,
                          activeTerminalId: activeThread?.id ?? null,
                        })
                      }
                    >
                      <Globe size={13} />
                      <span>{isZh ? "打开实时浏览器" : "Open live browser"}</span>
                    </Button>
                  }
                />
              </div>
            ) : null}
            {activeThread && sideChatInReview ? (
              <div className="shrink-0 px-3 pt-3">
                <NoticeBanner
                  data-testid="precision-side-chat-review-banner"
                  tone="success"
                  icon={<CheckCircle2 size={15} className="text-success" />}
                  title={isZh ? "分身说做完了，等你确认" : "This clone says it's done"}
                  description={sideChatInReview.summary || undefined}
                  actions={
                    <>
                      <Button
                        size="sm"
                        data-testid="precision-side-chat-accept"
                        onClick={() => handleResolveSideChat(activeThread, true)}
                      >
                        {isZh ? "确认完成" : "Confirm"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        data-testid="precision-side-chat-reject"
                        onClick={() => handleResolveSideChat(activeThread, false)}
                      >
                        {isZh ? "还没好" : "Not yet"}
                      </Button>
                    </>
                  }
                />
              </div>
            ) : null}
            {showTerminalMain ? (
              <div
                className="flex min-h-0 flex-1 flex-col"
                data-testid="precision-main-terminal"
              >
                {renderTerminal({ activeThread, autoFocus: true })}
              </div>
            ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <ChatSendersContext.Provider
                value={{
                  threadId: activeThread?.id ?? null,
                  agentId: activeAgent?.id ?? null,
                  parentId: activeThread
                    ? (threadOrigins.get(activeThread.id)?.parentId ?? null)
                    : null,
                  threads: records,
                  runs: hubSnapshot?.agent_runs ?? EMPTY_RUNS,
                  agents: agentMembers,
                  agentOf: chatAgentOf,
                  titleOf: (thread) => cleanConversationTitle(thread.title, ""),
                  onOpen: openStackedChat,
                }}
              >
                <PrecisionChatPane
                  onUnifiedViewerOpenChange={onUnifiedViewerOpenChange}
                  closeUnifiedViewerNonce={closeUnifiedViewerNonce}
                  activeThread={activeThread}
                  displayRef={
                    activeAgent?.name ||
                    displayRef ||
                    (activeThread?.title
                      ? activeThread.title
                          .replace(/^[^\w\u4e00-\u9fa5]+/, "")
                          .trim()
                          .slice(0, 24)
                      : "")
                  }
                  activeBotName={activeAgent?.name ?? null}
                  botSleepState={
                    resolveThreadSleepState(hubBots, activeThread?.id) ??
                    activeAgent?.sleepState ??
                    null
                  }
                  transcriptMessages={transcriptMessages}
                  fallbackMessages={threadMessages}
                  isLoadingTranscript={isLoadingTranscript}
                  earlierMessages={
                    activeThread ? earlierMessagesStatus(activeThread.id) : "none"
                  }
                  onLoadEarlierMessages={
                    activeThread ? () => loadEarlierMessages(activeThread) : undefined
                  }
                  agentActivity={(() => {
                    const base = resolveThreadAgentActivity(activeThread);
                    const live = activeThread
                      ? threadLiveActivityById.get(activeThread.id)
                      : undefined;
                    if (
                      base.busy &&
                      !base.waking &&
                      !base.sending &&
                      !base.stopping &&
                      live?.summary
                    ) {
                      return { ...base, detail: live.summary };
                    }
                    return base;
                  })()}
                  sessionModels={activeAgentSession?.available_models ?? null}
                  sessionUsage={effectiveSessionUsage}
                  swarmMembers={
                    activeThread ? swarmMembersByThread[activeThread.id] : undefined
                  }
                  swarmOverview={
                    activeThread ? swarmOverviewByThread[activeThread.id] : undefined
                  }
                  backgroundWork={
                    activeThread ? backgroundWorkByThread[activeThread.id] : undefined
                  }
                  queuedPrompts={(() => {
                    if (!activeThread) return EMPTY_QUEUED_PROMPTS;
                    const raw = queuedByThread[activeThread.id];
                    if (!raw || raw.length === 0) return EMPTY_QUEUED_PROMPTS;
                    const tail =
                      transcriptMessages[transcriptMessages.length - 1];
                    if (
                      tail?.role === "user" &&
                      tail.id.startsWith("optimistic-send-")
                    ) {
                      const tailTrim = tail.text.trim();
                      const filtered = raw.filter(
                        (item) => item.body.trim() !== tailTrim,
                      );
                      return filtered.length > 0
                        ? filtered
                        : EMPTY_QUEUED_PROMPTS;
                    }
                    return raw;
                  })()}
                  onSteerQueuedPrompt={(itemId, body) => {
                    if (activeThread) steerQueuedItem(activeThread, itemId, body);
                  }}
                  queuePaused={Boolean(
                    activeThread && queuePausedByThread[activeThread.id],
                  )}
                  structuredSessionStatus={
                    activeThread
                      ? resolveEffectiveStructuredStatus({
                          liveEntry: structuredStatusByThread[activeThread.id],
                          snapshotStatus: activeAgentSession?.status ?? null,
                          hubSnapshotFetchedAtMs,
                        })
                      : (activeAgentSession?.status ?? null)
                  }
                  pendingStructuredQuestions={
                    activeThread
                      ? pendingStructuredQuestionsByThread[activeThread.id]
                      : undefined
                  }
                  onAnswerStructuredQuestion={
                    activeThread
                      ? (requestId, optionId, text) =>
                          answerStructuredQuestion(
                            activeThread.id,
                            requestId,
                            optionId,
                            text,
                          )
                      : undefined
                  }
                  reconciling={Boolean(
                    activeThread &&
                      (reconcilingByThread[activeThread.id] ||
                        hubChat.wsReconnecting),
                  )}
                  contextResetNotice={
                    activeThread
                      ? (contextResetNoticeByThread[activeThread.id] ?? null)
                      : null
                  }
                  onDismissContextResetNotice={
                    activeThread
                      ? () => dismissContextResetNotice(activeThread.id)
                      : undefined
                  }
                  onRemoveQueuedPrompt={(itemId) => {
                    if (activeThread) removeQueuedItem(activeThread, itemId);
                  }}
                  onInterrupt={() => {
                    if (activeThread) void interruptThread(activeThread);
                  }}
                  composerValue={
                    composerDraftsByThread[activeThread?.id ?? "__new__"] ?? ""
                  }
                  onComposerChange={(next) =>
                    setComposerValueForThread(activeThread?.id ?? "__new__", next)
                  }
                  onSend={(finalText) => handleSendMessage(activeThread, finalText)}
                  onSteerSend={
                    activeThread &&
                    supportsNativeDirectSteer({
                      isStructuredSession: Boolean(activeAgentSession),
                      agentKind:
                        activeAgentSession?.agent_kind ?? activeThread.agentKind,
                    })
                      ? (finalText) =>
                          handleSendMessage(activeThread, finalText, {
                            forceSteer: true,
                          })
                      : undefined
                  }
                  onSwitchModel={(modelId, command) => {
                    if (activeStructuredSessionId) {
                      const currentEffort =
                        splitModelEffort(activeAgentSession?.current_model_id)
                          .effort ??
                        readThreadComposerPrefs(activeStructuredSessionId)
                          .effort ??
                        undefined;
                      const next = resolveSessionModelSwitch(
                        activeAgentSession?.agent_kind ?? activeThread?.agentKind,
                        modelId,
                        currentEffort,
                      );
                      const persisted = next.persisted;
                      const deviceId = getDeviceId();
                      const targetMachineId =
                        activeAgentSession?.machine_id ||
                        activeThread?.machineId ||
                        "";
                      const ensureLease = targetMachineId
                        ? requestControl(targetMachineId, deviceId).catch(
                            () => {},
                          )
                        : Promise.resolve();
                      return ensureLease
                        .then(() =>
                          setAgentSessionModel(
                            activeStructuredSessionId,
                            next.model,
                            next.effort,
                            deviceId,
                          ),
                        )
                        .then(() => {
                          patchLocalAgentSessions((prevSessions) =>
                            prevSessions.map((s) =>
                              s.id === activeStructuredSessionId
                                ? { ...s, current_model_id: persisted }
                                : s,
                            ),
                          );
                          void syncFromRealHub();
                          return true;
                        })
                        .catch((err) => {
                          showNotice(
                            err instanceof Error
                              ? err.message
                              : isZh
                                ? "切换模型失败"
                                : "Failed to switch model",
                            { tone: "error" },
                          );
                          return false;
                        });
                    }
                    const activeBrand = activeThread
                      ? resolveConversationAgent({
                          agentKind: activeThread.agentKind,
                          title: activeThread.title,
                        })
                      : null;
                    const primaryBot = activeThread
                      ? hubBots.find(
                          (b) => !b.archived_at && b.terminal_id === activeThread.id,
                        )
                      : null;
                    if (activeBrand === "codex" && primaryBot) {
                      return switchBotModel(primaryBot.id, {
                        engine: "codex",
                        model: modelId,
                      })
                        .then(() => {
                          void syncFromRealHub();
                          return true;
                        })
                        .catch((err) => {
                          showNotice(
                            err instanceof Error
                              ? err.message
                              : isZh
                                ? "切换 Codex 模型失败"
                                : "Failed to switch Codex model",
                          );
                          return false;
                        });
                    }
                    return handleRunControlCommand(activeThread, command);
                  }}
                  onSwitchEffort={(effortId, command) => {
                    if (activeStructuredSessionId) {
                      const activeBrand = activeThread
                        ? resolveConversationAgent({
                            agentKind: activeThread.agentKind,
                            title: activeThread.title,
                          })
                        : null;
                      const parsed = splitModelEffort(
                        activeAgentSession?.current_model_id,
                      );
                      const baseModel =
                        parsed.modelId ||
                        readThreadComposerPrefs(activeStructuredSessionId)
                          .model ||
                        getComposerEngineSpec(activeBrand ?? "claude")
                          ?.models[0]?.id ||
                        "";
                      if (!baseModel) return false;
                      const next = resolveSessionModelSwitch(
                        activeAgentSession?.agent_kind ?? activeThread?.agentKind,
                        baseModel,
                        effortId,
                      );
                      const persisted = next.persisted;
                      const deviceId = getDeviceId();
                      const targetMachineId =
                        activeAgentSession?.machine_id ||
                        activeThread?.machineId ||
                        "";
                      const ensureLease = targetMachineId
                        ? requestControl(targetMachineId, deviceId).catch(
                            () => {},
                          )
                        : Promise.resolve();
                      return ensureLease
                        .then(() =>
                          setAgentSessionModel(
                            activeStructuredSessionId,
                            next.model,
                            next.effort,
                            deviceId,
                          ),
                        )
                        .then(() => {
                          patchLocalAgentSessions((prevSessions) =>
                            prevSessions.map((s) =>
                              s.id === activeStructuredSessionId
                                ? { ...s, current_model_id: persisted }
                                : s,
                            ),
                          );
                          void syncFromRealHub();
                          return true;
                        })
                        .catch((err) => {
                          showNotice(
                            err instanceof Error
                              ? err.message
                              : isZh
                                ? "切换推理强度失败"
                                : "Failed to switch reasoning effort",
                            { tone: "error" },
                          );
                          return false;
                        });
                    }
                    const activeBrand = activeThread
                      ? resolveConversationAgent({
                          agentKind: activeThread.agentKind,
                          title: activeThread.title,
                        })
                      : null;
                    const primaryBot = activeThread
                      ? hubBots.find(
                          (b) => !b.archived_at && b.terminal_id === activeThread.id,
                        )
                      : null;
                    if (activeBrand === "codex" && primaryBot) {
                      return switchBotModel(primaryBot.id, {
                        engine: "codex",
                        effort: effortId,
                      })
                        .then(() => {
                          void syncFromRealHub();
                          return true;
                        })
                        .catch((err) => {
                          showNotice(
                            err instanceof Error
                              ? err.message
                              : isZh
                                ? "切换 Codex 思考强度失败"
                                : "Failed to switch Codex reasoning effort",
                          );
                          return false;
                        });
                    }
                    return handleRunControlCommand(activeThread, command);
                  }}
                  onRunSlashCommand={(command) =>
                    handleRunControlCommand(activeThread, command)
                  }
                  onRetrySend={
                    activeThread
                      ? () => retryLastUnconfirmed(activeThread)
                      : undefined
                  }
                  onRecallMessage={
                    canRecallIn(activeThread)
                      ? (message) =>
                          void handleRecallMessage(activeThread, message)
                      : undefined
                  }
                  recallingMessageId={
                    activeThread
                      ? (recallingMessageIdByThread[activeThread.id] ?? null)
                      : null
                  }
                  answeredQuestions={answeredQuestions}
                  answeredQuestionAt={answeredQuestionAt}
                  questionErrorByMsgId={questionErrorByMsgId}
                  onSubmitQuestions={(msgId, questions, answers) => {
                    if (activeThread) {
                      return submitQuestions(activeThread, msgId, questions, answers);
                    }
                  }}
                  onNudgeQuestionConfirm={
                    activeThread
                      ? () => nudgeQuestionConfirm(activeThread)
                      : undefined
                  }
                  onOpenFileLink={(filePath, targetMachineId) => {
                    const resolvedMachineId =
                      targetMachineId ||
                      activeThread?.machineId ||
                      primaryMachine?.id ||
                      hubChat.hubStatus.machineId ||
                      "";
                    if (!resolvedMachineId) return;
                    const isDir = filePath.endsWith("/");
                    setFocusedFileTarget({
                      machineId: resolvedMachineId,
                      path: isDir ? filePath.replace(/\/+$/, "") || "/" : filePath,
                      cwd: activeThread?.cwd,
                      kind: isDir ? "dir" : "file",
                      seq: Date.now(),
                    });
                    onSelectStageTab("files");
                  }}
                  onOpenWorkItem={(link) => {
                    setFocusedWorkItem(link);
                    onSelectStageTab("task");
                  }}
                  hubDrafts={hubDrafts}
                  relatedDrafts={relatedDraftsOf(activeThread, activeAgent)}
                  onOpenDraft={(draft) => {
                    useOdkUiStore.getState().focusDoc(draft.id);
                  }}
                  onDraftCreated={(created) => {
                    setHubDrafts((prev) => [
                      created,
                      ...prev.filter((d) => d.id !== created.id),
                    ]);
                  }}
                  onDraftUpdated={(updated) => {
                    setHubDrafts((prev) =>
                      prev.map((d) => (d.id === updated.id ? updated : d)),
                    );
                  }}
                  onDraftDeleted={(id) => {
                    setHubDrafts((prev) => prev.filter((d) => d.id !== id));
                  }}
                  waitingRun={activeWaitingRun}
                  answeringRequestId={answeringRequestId}
                  answerRequestError={
                    activeWaitingRun
                      ? (answerRequestErrorByRun[activeWaitingRun.id] ?? null)
                      : null
                  }
                  onAnswerRunRequest={(run, answer) => {
                    void handleAnswerRunRequest(run, answer);
                  }}
                  openBotAsks={filterOpenBotAsksForThread(
                    hubBotAsks,
                    activeThread?.id,
                  )}
                  answeringBotAskId={answeringBotAskId}
                  botAskError={botAskError}
                  onAnswerBotAsk={(ask, answer) => {
                    void handleAnswerBotAsk(ask, answer);
                  }}
                  onFulfillSecretBotAsk={handleFulfillSecretBotAsk}
                  onSkipBotAsk={(ask) => {
                    void handleSkipBotAsk(ask);
                  }}
                  onSkipAllBotAsks={(asks) => {
                    void handleSkipAllBotAsks(asks);
                  }}
                  onManageMcp={(serverName) => {
                    useOdkUiStore.getState().openMcpServers({
                      machineId: activeThread?.machineId ?? null,
                      serverName,
                    });
                  }}
                  onOpenTerminal={() => {
                    if (activeThread && !hideHeader && isDesktopFormFactor) {
                      setThreadMainView(activeThread.id, "terminal");
                      return;
                    }
                    onSelectStageTab("terminal");
                  }}
                  agents={agentMembers}
                  activeAgentId={activeAgent?.id ?? null}
                  currentSpaceId={
                    activeAgent?.spaceId ?? effectiveMentionSpaceId
                  }
                  spaceNameById={spaceNameById}
                  onDispatchToAgent={(targetAgent, body) =>
                    handleDispatchMentionToAgent(activeThread, targetAgent, body)
                  }
                  onOpenAgent={(targetAgent, opts) => {
                    const ui = useOdkUiStore.getState();
                    const prevThreadId = activeThread?.id ?? ui.activeThreadId;
                    if (
                      ui.commandGridMode !== "stack" &&
                      !(opts?.openBeside && isDesktopFormFactor)
                    ) {
                      const targetThreadId = resolveAgentThreadId(
                        targetAgent,
                        records,
                      );
                      if (targetThreadId) {
                        openStackedChat(targetThreadId);
                        return;
                      }
                    }
                    ui.setSelectedAgentId(targetAgent.id);
                    selectAgent(targetAgent);
                    const nextActiveId = useOdkUiStore.getState().activeThreadId;
                    if (!nextActiveId) return;
                    if (ui.commandGridMode === "stack") {
                      const sourceIdx = prevThreadId
                        ? ui.commandGridSlotIds.indexOf(prevThreadId)
                        : -1;
                      const nextStack = openInStack({
                        slotIds: ui.commandGridSlotIds,
                        focusedSlot: ui.commandGridFocusedSlot,
                        threadId: nextActiveId,
                        afterIndex: sourceIdx >= 0 ? sourceIdx : undefined,
                      });
                      ui.setCommandGridState(nextStack);
                    } else if (
                      opts?.openBeside &&
                      isDesktopFormFactor &&
                      prevThreadId &&
                      prevThreadId !== nextActiveId
                    ) {
                      ui.setCommandGridState({
                        mode: "stack",
                        slotIds: [prevThreadId, nextActiveId],
                        focusedSlot: 1,
                      });
                    }
                  }}
                />
              </ChatSendersContext.Provider>
            </div>
            )}
          </div>
        </ChatWithPreview>
      );
    },
    [
      allAgentBrowsers,
      hubBots,
      openAgentBrowserOverlay,
      threadLiveActivityById,
      isDesktopFormFactor,
      terminalThreadIds,
      mainShowsTerminal,
      renderTerminal,
      setThreadMainView,
      threadHasTerminal,
      agentMembers,
      effectiveMentionSpaceId,
      spaceNameById,
      retryLastUnconfirmed,
      canRecallIn,
      handleRecallMessage,
      recallingMessageIdByThread,
      submitQuestions,
      nudgeQuestionConfirm,
      answerRequestErrorByRun,
      answeredQuestions,
      answeredQuestionAt,
      questionErrorByMsgId,
      answeringBotAskId,
      answeringRequestId,
      botAskError,
      composerDraftsByThread,
      handleAnswerBotAsk,
      handleAnswerRunRequest,
      handleDispatchMentionToAgent,
      openCreateCloneDialog,
      handleOpenSessionTerminal,
      handleToggleQuickTerminal,
      quickTerminal.open,
      handleRenameThread,
      handleRestartBot,
      handleResolveSideChat,
      handleRunControlCommand,
      handleSendMessage,
      handleSkipBotAsk,
      hubBotAsks,
      hubDrafts,
      hubSnapshot?.agent_sessions,
      interruptThread,
      isDark,
      isZh,
      messagesByThread,
      openingTerminalSessionId,
      queuedByThread,
      queuePausedByThread,
      removeQueuedItem,
      resolveThreadAgentActivity,
      setComposerValueForThread,
      setHubSnapshot,
      steerQueuedItem,
      transcriptLoadingId,
      threadForks,
      selectAgent,
      transcriptsByThread,
      usageByThread,
      swarmMembersByThread,
      swarmOverviewByThread,
      backgroundWorkByThread,
      waitingRunsMap,
      chatAgentOf,
      chatHeadingOf,
      chatOverviewOf,
      relatedDraftsOf,
      archiveAgent,
      earlierMessagesStatus,
      handleDeleteThread,
      handleReloadThread,
      handleSkipAllBotAsks,
      hubChat,
      loadEarlierMessages,
      openAdoptThread,
      primaryMachine,
      reloadAvailabilityFor,
      openChatById,
      openStackedChat,
      threadOrigins,
      records,
      hubSnapshot?.agent_runs,
    ],
  );

  const handleCreateSpace = useCallback(
    async (input: { name: string; color?: string }) => {
      const created = await createSpace({
        name: input.name,
        color: input.color ?? null,
      });
      await syncFromRealHub();
      return created;
    },
    [syncFromRealHub],
  );

  const handleCreateProject = useCallback(
    async (input: NewProjectInput) => {
      const created = await createSpace({
        name: input.name,
        color: input.color,
        default_cwd: input.cwd ?? null,
      });
      // The project is there from here on: what follows is told apart if it fails
      const failed: string[] = [];
      await Promise.all(
        input.moveAgentIds.map((id) =>
          patchTerminalBot(id, { space_id: created.id }).catch(() => {
            failed.push(agentMembers.find((a) => a.id === id)?.name ?? id);
          }),
        ),
      );
      const machineId = primaryMachine?.id;
      if (input.newAgent && machineId) {
        const { name, role, ...run } = input.newAgent;
        await launchNewChat({
          ...run,
          machineId,
          cwd: input.cwd || "~",
          background: true,
          asAgent: { name, role, spaceId: created.id },
        }).catch(() => {
          failed.push(name);
        });
      }
      // People are invited by Offdesk Cloud: the project gets its team there first
      const unsent: string[] = [];
      if (input.emails.length > 0) {
        try {
          const team = await handlePromoteSpaceToCloud({ name: created.name, localSpaceId: created.id });
          const cfg = loadCloudConfig();
          const web = createCloudWebClient({
            apiOrigin: cfg?.baseUrl ?? "",
            getToken: () => loadCloudConfig()?.token ?? null,
          });
          await Promise.all(
            input.emails.map((email) =>
              web.inviteToTeam(team.id, email, "member").catch(() => {
                unsent.push(email);
              }),
            ),
          );
        } catch {
          unsent.push(...input.emails);
        }
      }
      await syncFromRealHub();
      const problems = [
        failed.length > 0
          ? isZh
            ? `这些 AI 员工没能加进来：${failed.join("、")}`
            : `these AI employees couldn't be added: ${failed.join(", ")}`
          : null,
        unsent.length > 0
          ? isZh
            ? `这些邀请没发出去：${unsent.join("、")}`
            : `these invitations weren't sent: ${unsent.join(", ")}`
          : null,
      ].filter(Boolean);
      if (problems.length > 0) {
        showNotice(
          isZh
            ? `项目建好了，但${problems.join("；")}`
            : `The project is there, but ${problems.join("; ")}`,
          { tone: "error" },
        );
      }
      return created;
    },
    [
      agentMembers,
      handlePromoteSpaceToCloud,
      isZh,
      launchNewChat,
      primaryMachine?.id,
      syncFromRealHub,
    ],
  );

  const handleMoveAgentToSpace = useCallback(
    async (agentId: string, spaceId: string | null) => {
      let targetLocalSpaceId = spaceId;
      if (spaceId && spaceId.startsWith("cloud:")) {
        // Cloud-only team Space without a local Hub Space yet: create the
        // matching local Hub Space automatically so the Agent can move cleanly.
        const cloudSpace = unifiedSpaces.find((s) => s.id === spaceId);
        if (cloudSpace) {
          const created = await createSpace({
            name: cloudSpace.name,
            color: cloudSpace.color,
          });
          targetLocalSpaceId = created.id;
        }
      }
      await patchTerminalBot(agentId, { space_id: targetLocalSpaceId });
      await syncFromRealHub();
    },
    [syncFromRealHub, unifiedSpaces],
  );

  const handleUpdateBotGroupOrder = useCallback(
    async (spaceId: string, order: string[]) => {
      const target = unifiedSpaces.find(
        (s) => s.id === spaceId || s.localSpaceId === spaceId,
      );
      const localSpaceId = target?.localSpaceId ?? null;
      if (!localSpaceId) return;
      await updateSpace(localSpaceId, { bot_group_order: order });
      await syncFromRealHub();
    },
    [syncFromRealHub, unifiedSpaces],
  );

  // The first run starts its task before this screen is up: show what was asked right away
  const sentTurn = useOdkUiStore((state) => state.sentTurn);
  useEffect(() => {
    if (!sentTurn) return;
    seedOptimisticTurn(sentTurn.threadId, sentTurn.text);
    useOdkUiStore.getState().setSentTurn(null);
  }, [seedOptimisticTurn, sentTurn]);

  const handleStartAgentSession = useCallback(
    async (
      agent: PrecisionAgentMember,
      options?: {
        initialPrompt?: string;
        title?: string;
        taskRef?: string;
        externalRef?: string;
        background?: boolean;
        model?: string;
        effort?: string;
      },
    ): Promise<LocalAgentTaskRecord> => {
      const record = await startAgentSession(agent, {
        ...options,
        fallbackMachineId:
          primaryMachine?.id ?? hubChat.hubStatus.machineId ?? undefined,
        fallbackCwd: recentCwds[0] ?? "~",
      });
      if (options?.initialPrompt?.trim()) {
        seedOptimisticTurn(record.id, options.initialPrompt);
      }
      return record;
    },
    [
      hubChat.hubStatus.machineId,
      primaryMachine?.id,
      recentCwds,
      seedOptimisticTurn,
      startAgentSession,
    ],
  );

  // A chat that opened, by whatever way, takes the place of the 新对话 page
  useEffect(() => {
    setNewChatOpen(false);
  }, [activeThreadId, setNewChatOpen]);

  const startNewChat = useCallback(
    async ({ tool, title, ...start }: NewChatStart) => {
      const id = await launchNewChat({ ...start, engine: tool, label: title });
      seedOptimisticTurn(id, start.prompt);
    },
    [launchNewChat, seedOptimisticTurn],
  );
  const launchNewAgent = useCallback(
    async ({ name, handle, role, isManager, ...launch }: NewAgentPayload) => {
      await launchNewChat({ ...launch, asAgent: { name, handle, role, isManager } });
    },
    [launchNewChat],
  );
  const renderNewChat = useCallback(
    ({ place }: { place: DetailPlace }) => (
      <React.Suspense fallback={<PaneLoading className="bg-background-secondary" />}>
        <PrecisionNewChatPage
          place={place}
          agents={agentMembers}
          spaceId={effectiveMentionSpaceId}
          spaceNameById={spaceNameById}
          projectFolder={
            hubSpaces.find((s) => s.id === effectiveMentionSpaceId)?.default_cwd ?? null
          }
          chats={records}
          machines={resolvedMachines}
          defaultMachineId={primaryMachine?.id ?? null}
          onStart={startNewChat}
          onStartWithAgent={async (agent, options) => {
            await handleStartAgentSession(agent, options);
          }}
          isZh={isZh}
        />
      </React.Suspense>
    ),
    [
      agentMembers,
      effectiveMentionSpaceId,
      handleStartAgentSession,
      hubSpaces,
      isZh,
      primaryMachine?.id,
      records,
      resolvedMachines,
      spaceNameById,
      startNewChat,
    ],
  );

  /** The box on a project's page: what is said there starts a conversation in the project. */
  const renderProjectComposer = useCallback(
    ({
      project,
      onOpened,
    }: {
      project: { id: string; name: string; spaceId: string | null };
      onOpened: (threadId: string) => void;
    }) => (
      <React.Suspense fallback={null}>
        <PrecisionNewChatPage
          key={project.id}
          inProject={project}
          agents={agentMembers}
          spaceId={project.spaceId}
          spaceNameById={spaceNameById}
          projectFolder={hubSpaces.find((s) => s.id === project.spaceId)?.default_cwd ?? null}
          chats={records}
          machines={resolvedMachines}
          defaultMachineId={primaryMachine?.id ?? null}
          onStart={async ({ tool, title, ...start }) => {
            const id = await launchNewChat({ ...start, engine: tool, label: title });
            seedOptimisticTurn(id, start.prompt);
            onOpened(id);
          }}
          onStartWithAgent={async (agent, options) => {
            const record = await handleStartAgentSession(agent, options);
            onOpened(record.id);
          }}
          isZh={isZh}
        />
      </React.Suspense>
    ),
    [
      agentMembers,
      handleStartAgentSession,
      hubSpaces,
      isZh,
      launchNewChat,
      primaryMachine?.id,
      records,
      resolvedMachines,
      seedOptimisticTurn,
      spaceNameById,
    ],
  );

  const handleAssignTaskToBot = useCallback(
    async (
      task: CloudTaskItem,
      agent: PrecisionAgentMember,
      options?: AssignTaskToBotOptions,
    ): Promise<string | undefined> => {
      if (task.status === "canceled") {
        throw new Error(
          isZh
            ? "任务已取消，先重新打开再指派"
            : "the task is canceled; reopen it first",
        );
      }
      const todo = hubTodos.find((item) => item.id === task.id);
      // The run is linked to its task: a Cloud task by its ref, a local task (Hub todo) by
      // its id. The Agent reports to the Hub (offdesk run …), which keeps a local task up
      // with it; Cloud does for its own tasks. It needs the whole task and how to report.
      const cloud =
        !todo && !task.isLocalOnly && cloudWorkspace.status === "connected";
      const externalRef = todo
        ? localTodoExternalRef(todo.id)
        : task.isLocalOnly
          ? ""
          : undefined;
      let description = todo?.notes ?? task.description ?? null;
      if (cloud) {
        // The list only carries the start of the description
        description = await cloudWorkspace
          .fetchFullDoc(task.id)
          .then((full) => full.content)
          .catch(() => description);
      }
      const prompt = buildTaskHandoffPrompt({
        ref: task.ref,
        title: task.title,
        description,
        linked: cloud || Boolean(externalRef),
        comment: options?.comment,
        isZh,
      });
      // It's that Bot's from here on; an older Hub learns it from the run
      if (todo) await handTodo(todo.id, agent.id).catch(() => null);
      try {
        const record = await handleStartAgentSession(agent, {
          title: `${task.ref} ${task.title}`,
          taskRef: task.ref,
          externalRef,
          initialPrompt: prompt,
          background: options?.stay,
        });
        // Shown right away; the Hub or Cloud sets the same once it hears of the run, so a
        // failure here only means waiting for that
        if ((todo || cloud) && handoffStartsTask(task.status, cloud)) {
          void handleUpdateLocalTask(task.id, { status: "in-progress" }).catch(() => {});
        }
        return record.id;
      } catch (err) {
        // The task stays open, which says it couldn't start
        if (options?.stay) throw err;
        // Fallback to existing agent terminal if spawning fails
        selectAgent(agent);
        if (agent.terminalId) {
          setComposerValueForThread(agent.terminalId, prompt);
          return agent.terminalId;
        }
        return undefined;
      }
    },
    [
      cloudWorkspace,
      handleStartAgentSession,
      handleUpdateLocalTask,
      hubTodos,
      isZh,
      selectAgent,
      setComposerValueForThread,
    ],
  );


  const visibleWorkbenchThreads = useMemo(
    () => records.filter((r) => !quickTerminalIdsRef.current.has(r.id)),
    [records, quickTerminal.terminalId],
  );
  const quickTerminalTargetCwd = resolveQuickTerminalTarget().cwd;

  return (
    <CloudWorkspaceContext.Provider value={cloudWorkspace}>
      <PrecisionWorkbench
        phoneDockAccessory={browserPill}
        botFatherLaunchRequest={botFatherLaunchRequest}
        cloudSignedIn={cloudSignedIn}
        hubConnected={hubConnected}
        hubLoading={hubHydrating}
        listLoading={listLoading}
        preferredNameSuggestion={preferredNameSuggestion}
        taskRefStore={taskRefStore}
        threads={visibleWorkbenchThreads}
        activeThreadId={activeThreadId}
        onSelectThread={(record) => setActiveThreadId(record.id)}
        onDeleteThread={handleDeleteThread}
        onDeleteThreads={handleDeleteThreads}
        onRenameThread={handleRenameThread}
        onNewChat={() => {
          setNewTaskOpen(false);
          setNewChatOpen(true);
        }}
        onToggleQuickTerminal={handleToggleQuickTerminal}
        quickTerminalOpen={quickTerminal.open}
        onNewTerminal={() => {
          const source = records.find((r) => r.id === activeThreadId) ?? null;
          const machineId =
            source?.machineId || primaryMachine?.id || hubChat.hubStatus.machineId;
          if (!machineId) {
            showNotice(isZh ? "没有可用的电脑" : "No machine available");
            return;
          }
          const cwd =
            source?.machineId === machineId && source.cwd
              ? source.cwd
              : (recentCwds[0] ?? "~");
          void launchNewTerminal({ machineId, cwd }).catch((err) =>
            showNotice(err instanceof Error ? err.message : String(err)),
          );
        }}
        onNewTask={() => {
          setNewTaskOpen(true);
        }}
        onNewAgent={() => {
          setNewTaskOpen(false);
          setNewAgentOpen(true);
        }}
        agents={agentMembers}
        threadLiveActivityById={threadLiveActivityById}
        threadForks={threadForks}
        spaces={hubSpaces}
        unifiedSpaces={unifiedSpaces}
        orgName={activeOrgName}
        orgNameLoading={orgNameLoading}
        orgLayer={orgLayer}
        orgLogo={orgLayer ? workspaceLogos.orgLogo : null}
        onRenameOrg={orgLayer ? handleRenameOrg : undefined}
        onUploadOrgLogo={orgLayer ? workspaceLogos.uploadOrgLogo : undefined}
        onRemoveOrgLogo={orgLayer ? workspaceLogos.removeOrgLogo : undefined}
        onUploadSpaceLogo={workspaceLogos.uploadSpaceLogo}
        onRemoveSpaceLogo={workspaceLogos.removeSpaceLogo}
        activeSpaceId={activeSpaceId}
        onSelectSpace={setActiveSpaceId}
        onCreateSpace={handleCreateSpace}
        onCreateProject={handleCreateProject}
        projectFolders={recentCwds}
        newAgentMachineId={primaryMachine?.id ?? null}
        onOpenSpaceMembers={setSpaceMembersTarget}
        onMoveAgentToSpace={handleMoveAgentToSpace}
        onSetAgentGroup={setAgentGroup}
        onUpdateBotGroupOrder={handleUpdateBotGroupOrder}
        onPromoteSpaceToCloud={handlePromoteSpaceToCloud}
        onUpdateSpace={handleUpdateSpace}
        onDeleteSpace={handleDeleteSpace}
        cloudTeamMembers={
          activeUnifiedSpace?.cloudListId
            ? (cloudTeamMembersBySpace[activeUnifiedSpace.cloudListId] ?? [])
            : []
        }
        onSelectAgent={selectAgent}
        onMarkAllAgentsRead={markAllAgentsSeen}
        onAdoptThread={(record) =>
          openAdoptThread(record, effectiveMentionSpaceId)
        }
        onHandoffThread={setHandoffTargetThread}
        onBranchThread={(record) => {
          openCreateCloneDialog(null, record);
        }}
        onUnnestThread={handleUnnestThread}
        onArchiveAgent={archiveAgent}
        onForkThreadToBot={(record, sourceAgent) =>
          setForkBotTarget({ thread: record, sourceAgent })
        }
        archivedAgents={archivedAgents}
        onLoadArchivedAgents={refreshArchivedAgents}
        onRestoreAgent={restoreAgent}
        onAgentUpdated={updateAgent}
        onSwitchAgentRuntime={handleSwitchAgentRuntime}
        onStartAgentSession={async (agent, options) => {
          if (
            options &&
            (options.initialPrompt ||
              options.title ||
              options.taskRef ||
              options.model ||
              options.effort)
          ) {
            return handleStartAgentSession(agent, options);
          }
          openCreateCloneDialog(agent, null);
        }}
        onDispatchToAgent={(targetAgent, body) =>
          handleDispatchMentionToAgent(null, targetAgent, body)
        }
        chatAside={<ConnectPhoneAside remoteReady={remoteAccess?.state === "ready"} />}
        sidebarNotice={<ConnectPhoneRow />}
        relay={relayStatus}
        onRelayClick={
          relayOverride?.onClick ?? (() => setConnectionDialogOpen(true))
        }
        cloudLists={cloudLists}
        cloudTasks={cloudTasks}
        hubTodos={hubTodos}
        onCreateLocalTask={handleCreateLocalTask}
        onCreatePmBot={handleCreatePmBot}
        onRetryTaskAiEnrich={handleRetryTaskAiEnrich}
        onUpdateLocalTask={handleUpdateLocalTask}
        onDeleteLocalTask={handleDeleteLocalTask}
        onAssignTaskToBot={handleAssignTaskToBot}
        cloudWorkspace={cloudWorkspace}
        onCloudMigrated={handleCloudMigrated}
        filesMachines={filesMachines}
        filesPinnedFolders={filesPinnedFolders}
        filesTreesByMachine={filesTreesByMachine}
        focusedFileTarget={focusedFileTarget}
        onClearFocusedFile={() => setFocusedFileTarget(null)}
        focusedTaskTarget={focusedTaskTarget}
        focusedDocTarget={focusedDocTarget}
        focusedWorkItem={focusedWorkItem}
        onSelectWorkItem={setFocusedWorkItem}
        taskDocData={activeTaskDocData}
        hubDrafts={hubDrafts}
        onDraftsChanged={setHubDrafts}
        onMoveToCloud={handleMoveToCloud}
        onOpenTaskChat={handleOpenTaskChat}
        renderChat={renderChat}
        renderNewChat={renderNewChat}
        renderProjectComposer={renderProjectComposer}
        renderChatSummary={renderChatSummary}
        renderTerminal={renderStageTerminal}
        onOpenCommandPalette={onOpenCommandPalette}
        onReferenceFileInChat={handleReferenceFileInChat}
        onSendCanvasInstruction={handleSendCanvasInstruction}
        onStartAgentInFolder={handleStartAgentInFolder}
        onPeekThread={(threadId, fallbackAgentId) => {
          if (records.some((r) => r.id === threadId)) {
            openStackedChat(threadId);
            return;
          }
          if (fallbackAgentId) {
            const agent = agentMembers.find((a) => a.id === fallbackAgentId);
            const fallbackTid = resolveBotActiveThreadId(agent) || null;
            if (fallbackTid && records.some((r) => r.id === fallbackTid)) {
              openStackedChat(fallbackTid);
              return;
            }
          }
          openStackedChat(threadId);
        }}
      />

      <PrecisionConnectionDialog
        open={connectionDialogOpen}
        onOpenChange={setConnectionDialogOpen}
        machines={resolvedMachines}
      />

      {spaceMembersTarget !== null ? (
        <React.Suspense fallback={null}>
          <PrecisionSpaceMembersDialog
            open
            onOpenChange={(next) => {
              if (!next) setSpaceMembersTarget(null);
            }}
            spaceId={spaceMembersTarget.id}
            spaceName={spaceMembersTarget.name}
            currentUserId={hubUser?.id ?? null}
            isZh={isZh}
            onMembersChanged={() => {
              void syncFromRealHub();
            }}
          />
        </React.Suspense>
      ) : null}

      {newAgentOpen ? (
        <React.Suspense fallback={null}>
          <PrecisionNewAgentDialog
            open
            onOpenChange={setNewAgentOpen}
            machines={resolvedMachines.map((m) => ({
              id: m.id,
              name: m.name,
              online: m.online,
            }))}
            recentCwds={recentCwds}
            defaultMachineId={primaryMachine?.id ?? null}
            defaultCwd={recentCwds[0] ?? "~"}
            onLaunch={launchNewAgent}
          />
        </React.Suspense>
      ) : null}

      {newTaskMounted ? (
        <React.Suspense fallback={null}>
          <PrecisionNewTaskDialog
            open={newTaskOpen}
            onOpenChange={setNewTaskOpen}
            lists={cloudLists}
            defaultListId={activeUnifiedSpace?.cloudListId ?? personalListId}
            onCreate={(payload) =>
              handleCreateLocalTask(payload, {
                label: isZh ? "重新打开" : "Reopen",
                run: () => setNewTaskOpen(true),
              })
            }
          />
        </React.Suspense>
      ) : null}

      {adoptDialog ? (
        <React.Suspense fallback={null}>
          <PrecisionAdoptAgentDialog
            state={adoptDialog}
            spaces={hubSpaces}
            onChangeState={setAdoptDialog}
            onSubmit={submitAdoptThread}
          />
        </React.Suspense>
      ) : null}

      <PrecisionQuickTerminalDrawer
        open={quickTerminal.open}
        creating={quickTerminal.creating}
        error={quickTerminal.error}
        machineId={quickTerminal.machineId}
        terminalId={quickTerminal.terminalId}
        wsUrl={
          quickTerminal.machineId && quickTerminal.terminalId
            ? terminalWsUrl(
                quickTerminal.machineId,
                quickTerminal.terminalId,
                getDeviceId(),
              )
            : null
        }
        cols={quickTerminal.cols}
        rows={quickTerminal.rows}
        cwd={quickTerminal.cwd}
        targetCwd={quickTerminalTargetCwd}
        isZh={isZh}
        isMobile={!isDesktopFormFactor}
        onMinimize={() =>
          setQuickTerminal((prev) => ({ ...prev, open: false }))
        }
        onCloseTerminal={handleCloseQuickTerminal}
        onRespawnHere={handleRespawnQuickTerminalHere}
      />

      <PrecisionCreateCloneDialog
        target={createCloneTarget}
        onOpenChange={(open) => {
          if (!open) setCreateCloneTarget(null);
        }}
        onSubmit={handleCreateClone}
      />

      <PrecisionForkBotDialog
        target={forkBotTarget}
        spaces={hubSpaces}
        defaultSpaceId={effectiveMentionSpaceId}
        onOpenChange={(open) => {
          if (!open) setForkBotTarget(null);
        }}
        onSubmit={async (input) => {
          const res = await forkSessionToBot(input);
          showNotice(
            isZh
              ? `已独立分叉为新智能体「${res.bot.name}」`
              : `Forked into new Agent "${res.bot.name}"`,
          );
          return res;
        }}
      />

      {handoffTargetThread ? (
        <React.Suspense fallback={null}>
          <PrecisionHandoffAgentDialog
            thread={handoffTargetThread}
            agents={agentMembers}
            currentAgentId={
              agentMembers.find(
                (a) =>
                  a.terminalId === handoffTargetThread.id ||
                  Boolean(a.sessionIds?.includes(handoffTargetThread.id)),
              )?.id ?? null
            }
            onClose={() => setHandoffTargetThread(null)}
            onConfirm={async (thread, agent, { injectContext }) => {
              await handoffThreadToAgent(thread, agent, {
                injectContext,
                onSendPrompt: (target, prompt) => handleSendMessage(target, prompt),
              });
            }}
            onPromoteNewAgent={openAdoptThread}
          />
        </React.Suspense>
      ) : null}

      <Dialog
        open={Boolean(pendingRewind)}
        onOpenChange={(open) => {
          if (!open) setPendingRewind(null);
        }}
        maxWidth="sm"
        aria-label={isZh ? "确认撤回对话" : "Confirm rewind"}
        data-testid="precision-rewind-confirm-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh ? "撤回到这条消息？" : "Rewind to this message?"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? "将回退模型上下文，清除这条消息及之后的所有回复，并把原文放回输入框方便修改重发。"
              : "Rolls the agent context back before this message, removes later turns, and places the text back in the composer."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {pendingRewind?.message.text ? (
            <div className="max-h-24 overflow-hidden rounded-lg border border-border-outline bg-background-secondary/70 px-3 py-2 text-xs leading-relaxed text-foreground-secondary">
              <div className="line-clamp-3 whitespace-pre-wrap break-words">
                {pendingRewind.message.text}
              </div>
            </div>
          ) : null}
          {(() => {
            const isStructured = Boolean(pendingRewind?.isStructured);
            const isChecking = isStructured && rewindCheckpointState === "checking";
            const supportsFiles = canRevertPendingRewindFiles;
            const labelTitle = isStructured
              ? isZh
                ? "同时撤销工作区文件改动"
                : "Also revert workspace files"
              : isZh
                ? "同时撤销文件改动"
                : "Also revert file changes";
            const description = isStructured
              ? isChecking
                ? isZh
                  ? "正在检查工作区文件快照…"
                  : "Checking workspace file snapshot…"
                : supportsFiles
                  ? isZh
                    ? "将工作区文件还原到这条消息发送前的 Git 快照（不会影响 Git 分支或提交历史）"
                    : "Restores workspace files to the Git snapshot captured before this message (does not alter Git branches or commit history)."
                  : formatRewindCheckpointUnavailableReason(
                      rewindCheckpointState !== "checking"
                        ? rewindCheckpointState.reason
                        : null,
                      isZh,
                    )
              : supportsFiles
                ? isZh
                  ? "撤销这条消息之后对工作区文件的修改或新建（默认仅回退对话，不改文件）"
                  : "Reverts workspace file edits created after this message (off by default: chat only)."
                : isZh
                  ? "Codex 暂仅支持回退对话，不会改动工作区文件。"
                  : "Codex currently supports conversation-only rewind.";
            return (
              <label
                className={
                  supportsFiles
                    ? "flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-outline bg-surface px-3 py-2.5"
                    : "flex cursor-not-allowed items-start gap-2.5 rounded-lg border border-border-outline/70 bg-background-secondary/40 px-3 py-2.5 opacity-70"
                }
              >
                <Checkbox
                  checked={supportsFiles && pendingRewindRevertFiles}
                  disabled={!supportsFiles}
                  onCheckedChange={(checked) =>
                    setPendingRewindRevertFiles(Boolean(checked))
                  }
                  data-testid="precision-rewind-revert-files"
                  className="mt-0.5"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-xs font-medium text-foreground">
                    {labelTitle}
                  </span>
                  <span className="text-xs leading-snug text-foreground-muted">
                    {description}
                  </span>
                </div>
              </label>
            );
          })()}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setPendingRewind(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant={
              canRevertPendingRewindFiles && pendingRewindRevertFiles
                ? "destructive"
                : "primary"
            }
            size="sm"
            data-testid="precision-rewind-confirm"
            onClick={() => void handleConfirmRewind()}
          >
            {canRevertPendingRewindFiles && pendingRewindRevertFiles
              ? isZh
                ? "撤回对话和文件"
                : "Rewind chat & files"
              : isZh
                ? "确认撤回对话"
                : "Rewind chat"}
          </Button>
        </DialogFooter>
      </Dialog>

      <PreferredNameFirstRunDialog
        isZh={isZh}
        enabled={hubConnected}
        suggestion={preferredNameSuggestion}
      />

      {botSettingsAgent ? (
        <React.Suspense fallback={null}>
          <PrecisionBotSettingsDrawer
            open
            onOpenChange={(next) => {
              if (!next) setBotSettingsAgentId(null);
            }}
            agent={botSettingsAgent}
            machineName={botSettingsMachineName}
            initialSection={botSettingsSection}
            activeTerminalId={activeThreadId ?? null}
            activeThreadTitle={
              activeThreadId
                ? (records.find((r) => r.id === activeThreadId)?.title ?? null)
                : null
            }
            spaceName={
              unifiedSpaces.find(
                (s) =>
                  s.id === botSettingsAgent.spaceId ||
                  s.localSpaceId === botSettingsAgent.spaceId,
              )?.name ?? null
            }
            skillsSection={
              <PrecisionBotSkillsSection
                botId={botSettingsAgent.id}
                machineId={botSettingsAgent.machineId}
              />
            }
            onOpenManageAgents={() => {
              useOdkUiStore.getState().setActiveNav("bots");
            }}
            onOpenBotChat={(botId) => {
              const target = agentMembers.find((a) => a.id === botId);
              if (!target) return;
              const tid =
                resolveBotActiveThreadId(target) || target.terminalId || null;
              if (tid) useOdkUiStore.getState().setActiveThreadId(tid);
              useOdkUiStore.getState().setActiveNav("chat");
            }}
            onOpenBotFather={(opts) => {
              botFatherLaunchSeqRef.current += 1;
              setBotFatherLaunchRequest({
                targetBotId: opts.botId,
                mode: opts.mode ?? "debug",
                handoffContext: opts.handoffContext,
                seq: botFatherLaunchSeqRef.current,
              });
            }}
            onSwitchRuntime={handleSwitchAgentRuntime}
            onSwitchRuntimeMode={handleSwitchBotRuntimeMode}
            onRestartBot={handleRestartBot}
            onOpenDossier={(section) => {
              const ui = useOdkUiStore.getState();
              ui.focusDossierTab(section);
              ui.setActiveStageTab("agent");
              ui.setStageOpen(true);
            }}
            onEditProfile={() => setEditingDrawerAgentId(botSettingsAgent.id)}
            onArchiveAgent={archiveAgent}
            onBotPatched={() => {
              void syncFromRealHub();
            }}
          />
        </React.Suspense>
      ) : null}

      {editingDrawerAgent ? (
        <PrecisionAgentEditDialog
          open
          onOpenChange={(next) => {
            if (!next) setEditingDrawerAgentId(null);
          }}
          agent={editingDrawerAgent}
          agents={agentMembers}
          spaces={unifiedSpaces}
          onSaveProfile={updateAgent}
          onMoveAgentToSpace={handleMoveAgentToSpace}
          onSwitchRuntime={handleSwitchAgentRuntime}
        />
      ) : null}

      <PrecisionThreadRuntimeSwitchDialog
        open={Boolean(switchRuntimeThread)}
        onOpenChange={(open) => {
          if (!open) setSwitchRuntimeThread(null);
        }}
        threadId={switchRuntimeThread?.id ?? null}
        threadTitle={switchRuntimeThread?.title ?? ""}
        currentEngine={switchRuntimeThread?.agentKind ?? null}
        isBusy={Boolean(
          switchRuntimeThread &&
            (threadLiveActivityById.get(switchRuntimeThread.id)?.state ===
              "working" ||
              threadLiveActivityById.get(switchRuntimeThread.id)?.state ===
                "waiting"),
        )}
        agentName={
          switchRuntimeThread
            ? (agentMembers.find(
                (a) =>
                  a.terminalId === switchRuntimeThread.id ||
                  Boolean(a.sessionIds?.includes(switchRuntimeThread.id)),
              )?.name ?? null)
            : null
        }
        onConfirmSwitch={async (options) => {
          if (!switchRuntimeThread) return;
          await handleSwitchThreadRuntime(switchRuntimeThread, options);
        }}
      />
      <PrecisionStackedChatDrawer
        stack={stackedChatIds}
        records={records}
        chatAgentOf={chatAgentOf}
        renderStackedChat={(thread) =>
          renderChat({
            activeThread: thread,
            activeStageTab: "summary",
            onSelectStageTab: () => {},
            stageOpen: false,
            onToggleStage: () => {},
            hideHeader: true,
          })
        }
        onPop={() => setStackedChatIds((prev) => popStackedChat(prev))}
        onPopToIndex={(idx) =>
          setStackedChatIds((prev) => popStackedChatToIndex(prev, idx))
        }
        onCloseAll={() => setStackedChatIds([])}
        onExpandToMain={(threadId) => openChatById(threadId)}
        isZh={isZh}
      />

      {browserPill && formFactor === "desktop" ? (
        <div className="fixed bottom-4 right-4 z-40">{browserPill}</div>
      ) : null}

      {activeBrowserOverlayMachineId ? (
        <React.Suspense fallback={null}>
          <AgentBrowserOverlay
            mode={browserOverlayMode}
            machineId={activeBrowserOverlayMachineId}
            machineName={activeBrowserOverlayMachineName}
            browsers={activeOverlayBrowsers}
            selectedId={
              selectedBrowserByMachine[activeBrowserOverlayMachineId] ?? null
            }
            deviceId={browserOverlayDeviceId}
            terminals={hubSnapshot?.terminals ?? []}
            activeTerminalId={effectiveActiveThread?.id ?? null}
            onSelect={(browserId) =>
              setSelectedBrowserByMachine((prev) => ({
                ...prev,
                [activeBrowserOverlayMachineId]: browserId,
              }))
            }
            onClose={() => setBrowserOverlayMode("closed")}
            onMinimize={() => setBrowserOverlayMode("mini")}
            onExpand={() => setBrowserOverlayMode("expanded")}
          />
        </React.Suspense>
      ) : null}
    </CloudWorkspaceContext.Provider>
  );
}

export default PrecisionLiveBridge;
