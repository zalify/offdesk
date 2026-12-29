import { useHubPref } from "@/lib/useHubPref";
import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { listWorkItems, type WorkItem } from "@/lib/terminalBotsApi";
import type {
  CloudTaskItem,
  CloudTaskList,
  CloudTaskStatus,
  LocalAgentTaskRecord,
  SpaceInfo,
} from "@offdesk/shared";
import {
  loadCloudConfig,
  type CloudTeamMember,
  type CloudWorkspaceState,
} from "@/lib/cloudClient";
import {
  ORG_OVERVIEW_SCOPE_ID,
  filterAgentsByUnifiedScope,
  type UnifiedSpace,
} from "@/lib/unifiedSpaces";
import { listBotGroups, type BotGroupSummary } from "@/lib/botGroupsApi";
import { useFirstLoad } from "@/lib/useFirstLoad";
import { CloudMigrationBanner } from "./CloudMigrationBanner.web";
import type { LocalTaskRefStore } from "@/lib/localTaskRefs";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { ThreadForkMap } from "@/lib/threadForks";
import { useTheme } from "@/lib/theme";
import type {
  PrecisionAgentMember,
  PrecisionDesktopShellProps,
  PrecisionRelayStatus,
} from "./PrecisionDesktopShell.web";
import type { DraftInfo, TodoInfo } from "@/lib/api";
import type { BotRuntimeEngine } from "./PrecisionAgentDialogs.web";
import type { TaskDocData } from "./TaskDocStage.web";
import { MOCK_CLOUD_TASK_LISTS } from "@/lib/cloudMockData";
import type { WorkItemLink } from "@/lib/workItemLinks";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import type { AssignTaskToBotOptions } from "@/lib/taskHandoffPrompt";
import type {
  FilesMachineOption,
  PinnedFolderItem,
  PrecisionFileNode,
  PrecisionFilesViewProps,
} from "./PrecisionFilesView.web";
import { resolveMobileFormFactor } from "@/lib/mobileFormFactor";
import { ArrowUpCircle, Check, Copy, LogOut, Plus, RefreshCw, Sparkles } from "lucide-react";
import { mintLoginCode } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { setDesktopRole } from "@/lib/desktopHub";
import { isTauri, isTauriMobile } from "@/lib/platform";
import { forgetSecureConnection } from "@/lib/secureTransport";
import { getServerUrl } from "@/lib/serverUrl";
import { managedUpdateLine } from "@/lib/managedUpdate";
import { runtimeName } from "./PrecisionAgentIcon.web";
import { chatToolOf } from "./PrecisionMessageList.web";
import type { OutputMaker } from "./PrecisionOutputsParts.web";
import { PrecisionSettingsView } from "./PrecisionSettingsView.web";
import { PrecisionDesktopUpdateCard } from "./PrecisionDesktopUpdateCard.web";
import { PrecisionUiUpdateCard } from "./PrecisionUiUpdateCard.web";
import { OnePasswordSettingsCard } from "./OnePasswordSettingsCard.web";
import { SecondBrainSettingsCard } from "./SecondBrainSettingsCard.web";
import { RemoteAccessCard } from "./RemoteAccessCard.web";
import {
  Badge,
  Button,
  MachineModelUsagePanel,
  PaneLoading,
  SectionCard,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Spinner,
  StatusDot,
} from "@/components/odk-ui";
import { useMachineModelUsage } from "@/lib/useMachineModelUsage";
import { useTaskAiSettings } from "@/lib/taskAiEnrich";
import { chatTaskGroups } from "@/lib/chatTaskMentions";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { ALL_TASK_LISTS, useTaskListSelection } from "@/lib/useTaskListSelection";
import { personalTaskListId, taskListId } from "@/lib/taskListId";
import { countOpenTasks, deriveProjects } from "@/lib/projects";
import { resolveAgentPrimaryThread } from "@/lib/agentThreads";
import {
  PrecisionAgentOpsPane,
  PrecisionAgentPage,
  PrecisionBotFatherPane,
} from "./PrecisionAgentPage.web";
import type { BotFatherLaunchRequest } from "./PrecisionBotFatherStudio.web";
import type { NewProjectInput } from "./PrecisionNewProjectForm.web";

/** In `projectsPlace.agentId`: 运营看板 is open where an AI employee's page would be. */
const ROSTER_OPS = "__ops__";
/** In `projectsPlace.agentId`: @botfather 调试工坊 is open where an AI employee's page would be. */
const ROSTER_BOTFATHER = "__botfather__";

import { PrecisionDesktopShell } from "./PrecisionDesktopShell.web";
import { CreateBotGroupDialog } from "./PrecisionBotGroupChat.web";
import { PrecisionAgentEditDialog } from "./PrecisionAgentDialogs.web";
import { ExportedFileDialog } from "./ExportedFileDialog.web";
import { PrecisionFeedbackDialog } from "./PrecisionFeedback.web";

// Code-split heavy mobile shell, secondary workspaces, and modals so initial Chat boot
// only downloads the active form-factor shell + Chat core.
import { lazyComponent } from "@/lib/lazyWithReload";
const PrecisionMobileShell = lazyComponent(() =>
  import("./PrecisionMobileShell.web").then((m) => ({
    default: m.PrecisionMobileShell,
  })),
);
const PrecisionAgentDossierPanel = lazyComponent(() =>
  import("./PrecisionAgentDossierPanel.web").then((m) => ({
    default: m.PrecisionAgentDossierPanel,
  })),
);
const PrecisionAgentWorkspace = lazyComponent(() =>
  import("./PrecisionAgentWorkspace.web").then((m) => ({
    default: m.PrecisionAgentWorkspace,
  })),
);
const PrecisionDocsCanvasWorkspace = lazyComponent(() =>
  import("./PrecisionDocsCanvasWorkspace.web").then((m) => ({
    default: m.PrecisionDocsCanvasWorkspace,
  })),
);
const PrecisionPairMobileCard = lazyComponent(() =>
  import("./PrecisionPairMobileCard.web").then((m) => ({
    default: m.PrecisionPairMobileCard,
  })),
);
const PrecisionWorkItemDetail = lazyComponent(() =>
  import("./PrecisionWorkItemDetail.web").then((m) => ({
    default: m.PrecisionWorkItemDetail,
  })),
);
const LiveCanvasStage = lazyComponent(() =>
  import("./LiveCanvasStage.web").then((m) => ({
    default: m.LiveCanvasStage,
  })),
);
const TaskDocStage = lazyComponent(() =>
  import("./TaskDocStage.web").then((m) => ({
    default: m.TaskDocStage,
  })),
);
const PrecisionProjectsView = lazyComponent(() =>
  import("./PrecisionProjectsView.web").then((m) => ({ default: m.PrecisionProjectsView })),
);
const CloudMultiListView = lazyComponent(() =>
  import("./CloudMultiListView.web").then((m) => ({
    default: m.CloudMultiListView,
  })),
);
const NoHubDegradedView = lazyComponent(() =>
  import("./CloudMultiListView.web").then((m) => ({
    default: m.NoHubDegradedView,
  })),
);
let loadedFilesView: React.ComponentType<PrecisionFilesViewProps> | null = null;
const importFilesView = () =>
  import("./PrecisionFilesView.web").then((m) => {
    loadedFilesView = m.PrecisionFilesView;
    return { default: m.PrecisionFilesView };
  });
const PrecisionFilesView = lazyComponent(importFilesView);
/** React holds a lazy component back for 0.3 s even when its code is there: use that directly. */
function LoadedFilesView(props: PrecisionFilesViewProps) {
  const [View] = useState(() => loadedFilesView ?? PrecisionFilesView);
  return <View {...props} />;
}
const PrecisionComputerView = lazyComponent(() => {
  // Its first section: loaded along with it, so that opening it does not wait
  void importFilesView().catch(() => undefined);
  return import("./PrecisionComputerView.web").then((m) => ({
    default: m.PrecisionComputerView,
  }));
});
const PrecisionAppearancePanel = lazyComponent(() =>
  import("./PrecisionAppearancePanel.web").then((m) => ({
    default: m.PrecisionAppearancePanel,
  })),
);
const PrecisionCloudConnectPanel = lazyComponent(() =>
  import("./PrecisionCloudConnectPanel.web").then((m) => ({
    default: m.PrecisionCloudConnectPanel,
  })),
);
const PrecisionRemoteFilePreview = lazyComponent(() =>
  import("./PrecisionRemoteFilePreview.web").then((m) => ({
    default: m.PrecisionRemoteFilePreview,
  })),
);

const LAZY_PANE_FALLBACK = <PaneLoading className="bg-surface" />;

function withLazyPane(node: ReactNode): ReactNode {
  return <Suspense fallback={LAZY_PANE_FALLBACK}>{node}</Suspense>;
}

function wrapLazySlot<Args extends unknown[]>(
  fn: (...args: Args) => ReactNode,
): (...args: Args) => ReactNode {
  return (...args: Args) => withLazyPane(fn(...args));
}

export interface PrecisionWorkbenchProps {
  /** The live browser button, for the phone's dock or the foldable's side rail. */
  phoneDockAccessory?: ReactNode;
  /** Whether the user is signed in to Offdesk Cloud (or a self-hosted server). */
  cloudSignedIn?: boolean;
  /** Whether a remote or local Hub node is currently connected. */
  hubConnected?: boolean;
  /** The suggested preferred name (Cloud account's, else the Hub user's), for Settings. */
  preferredNameSuggestion?: string;
  /** Optional local task ref store override (defaults to shared `localTaskRefStore`). */
  taskRefStore?: LocalTaskRefStore;
  /** Optional explicit thread records to render in the sidebar and multi-list view. */
  threads?: readonly LocalAgentTaskRecord[];
  /** Optional controlled active thread id or `ODK-*` ref. */
  activeThreadId?: string | null;
  /** Called when the user selects a thread in the sidebar. */
  onSelectThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user deletes a thread from the sidebar context menu. */
  onDeleteThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user batch-deletes selected threads from the sidebar. */
  onDeleteThreads?: (records: readonly LocalAgentTaskRecord[]) => void;
  /** Called when the user renames a conversation title. */
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Called when the user clicks "+ New chat" in the left sidebar or presses `⌘N`. */
  onNewChat?: () => void;
  /** OFF-194: open a plain shell terminal (no agent) as a new conversation. */
  onNewTerminal?: () => void;
  /** Toggle the floating/docked Quick Shell Terminal drawer (`⌘J` / `Ctrl+\``). */
  onToggleQuickTerminal?: () => void;
  /** Whether the Quick Shell Terminal drawer is currently open. */
  quickTerminalOpen?: boolean;
  /** Called when the user triggers New Task (`⌘T` or Command Palette). */
  onNewTask?: () => void;
  /** Called when the user clicks the circular `+` button at the end of the Agents strip. */
  onNewAgent?: () => void;
  /** Slack-style AI Members (Hub TerminalBots). */
  agents?: readonly PrecisionAgentMember[];
  /** True while the initial Hub bootstrap/agents sync is still in flight. */
  hubLoading?: boolean;
  /** The first load of the message list isn't in yet. */
  listLoading?: boolean;
  /** Live per-thread AI activity map (working/waiting/error) for sidebar loaders & tickers. */
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  /** Temporary engine-switch links (child → parent) used to nest chats. */
  threadForks?: ThreadForkMap;
  /** Hub Spaces for isolating agents by project. */
  spaces?: readonly SpaceInfo[];
  /** Unified local + Offdesk Cloud spaces (Org → Spaces). */
  unifiedSpaces?: readonly UnifiedSpace[];
  /** Top-level Org display name (e.g. "Zalify" from Better Auth Org or custom HQ name). */
  orgName?: string;
  /** Not known yet: the tile stays empty rather than show a stand-in's initial. */
  orgNameLoading?: boolean;
  /** Show the org layer (组织): only in two or more Cloud orgs (see orgLayer.ts). */
  orgLayer?: boolean;
  orgLogo?: string | null;
  onRenameOrg?: (nextName: string) => void;
  onUploadOrgLogo?: (file: File) => Promise<void>;
  onRemoveOrgLogo?: () => Promise<void>;
  onUploadSpaceLogo?: (space: UnifiedSpace, file: File) => Promise<void>;
  onRemoveSpaceLogo?: (space: UnifiedSpace) => Promise<void>;
  activeSpaceId?: string;
  onSelectSpace?: (spaceId: string) => void;
  /** Create a new Hub Space. */
  onCreateSpace?: (input: { name: string; color?: string }) => Promise<SpaceInfo | void>;
  /** 新建项目: the Space, its folder and its AI employees in one go. */
  onCreateProject?: (input: NewProjectInput) => Promise<{ id: string } | void>;
  projectFolders?: readonly string[];
  newAgentMachineId?: string | null;
  onOpenSpaceMembers?: (space: { id: string; name: string }) => void;
  /** Move an AI Member to another Hub Space. */
  onMoveAgentToSpace?: (agentId: string, spaceId: string | null) => Promise<void>;
  /** Assign or clear a Bot's 1-level sidebar group within its Space. */
  onSetAgentGroup?: (agentId: string, group: string | null) => Promise<void>;
  /** Persist custom Bot group display order for a Space. */
  onUpdateBotGroupOrder?: (spaceId: string, order: string[]) => Promise<void>;
  onPromoteSpaceToCloud?: (space: UnifiedSpace) => Promise<unknown>;
  /** Rename/recolor a Hub Space. */
  onUpdateSpace?: (spaceId: string, patch: { name?: string; color?: string | null }) => Promise<void>;
  /** Delete a Hub Space (its conversations, Bots and outputs stay, out of the Space). */
  onDeleteSpace?: (spaceId: string) => Promise<void>;
  cloudTeamMembers?: readonly CloudTeamMember[];
  /** Called when the user selects an AI Member in the sidebar. */
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  /** Called when the user marks multiple unread AI Members as read at once. */
  onMarkAllAgentsRead?: (agentIds: readonly string[]) => void;
  /** Called when the user promotes a regular conversation into an AI Member. */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  /** 支线对话: branch a conversation into a side chat nested under it. */
  onBranchThread?: (record: LocalAgentTaskRecord) => void;
  /** 转为主对话: move a nested conversation back to the top level. */
  onUnnestThread?: (record: LocalAgentTaskRecord) => void;
  onHandoffThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user archives an AI Member. */
  onArchiveAgent?: (
    agent: PrecisionAgentMember,
    options?: { force?: boolean },
  ) => Promise<unknown> | void;
  /** Fork a Bot's clone session into a brand-new independent Agent (Bot). */
  onForkThreadToBot?: (
    record: LocalAgentTaskRecord,
    sourceAgent: PrecisionAgentMember,
  ) => void;
  /** Archived Bots shown in the Team recycle bin. */
  archivedAgents?: readonly PrecisionAgentMember[];
  onLoadArchivedAgents?: () => Promise<void> | void;
  onRestoreAgent?: (agentId: string) => Promise<unknown> | void;
  /** Called when an AI Member's name/role/group/keepAwake/isManager is updated. */
  onAgentUpdated?: (
    agentId: string,
    patch: {
      name: string;
      role: string;
      group?: string | null;
      keepAwake?: boolean;
      injectNotes?: boolean;
      isManager?: boolean;
    },
  ) => Promise<void> | void;
  /** Switch a Bot's underlying runtime engine (claude / codex / antigravity) with optional context handoff. */
  onSwitchAgentRuntime?: (
    agentId: string,
    options: {
      agent: BotRuntimeEngine;
      carryContext: boolean;
      force?: boolean;
    },
  ) => Promise<void>;
  /** Spawn a brand-new independent conversation under an AI Member (1:N). */
  onStartAgentSession?: (
    agent: PrecisionAgentMember,
    options?: {
      initialPrompt?: string;
      title?: string;
      taskRef?: string;
      model?: string;
      effort?: string;
    },
  ) => Promise<LocalAgentTaskRecord | void> | void;
  /** Send a message that starts with `@agent` to that Agent, from outside a conversation. */
  onDispatchToAgent?: (
    agent: PrecisionAgentMember,
    body: string,
  ) => Promise<void> | void;
  /** Optional relay status override for the bottom sidebar pill. */
  relay?: PrecisionRelayStatus;
  /** Called when the user clicks the bottom relay pill. */
  onRelayClick?: () => void;
  /** Right of the chat while no stage is open (the first run's phone panel). */
  chatAside?: React.ReactNode;
  /** One row above the sidebar's footer. */
  sidebarNotice?: React.ReactNode;
  /** Optional Cloud task lists override. */
  cloudLists?: CloudTaskList[];
  /** Optional Cloud tasks override. */
  cloudTasks?: CloudTaskItem[];
  /** Optional raw Hub personal todos (enables local CRUD + notes editing). */
  hubTodos?: readonly TodoInfo[];
  /** Create a new local Hub or Cloud task. Returns the created task ID when available. */
  onCreateLocalTask?: (input: {
    title: string;
    notes?: string;
    listId?: string;
    tags?: string[];
    startDate?: string | null;
    dueDate?: string | null;
    status?: CloudTaskStatus;
    attachments?: File[];
    aiEnrich?: boolean;
  }) => Promise<string | void> | string | void;
  /** Newly created task to immediately focus in the Tasks detail view (desktop & mobile). */
  focusedTaskTarget?: {
    taskId: string;
    listId?: string;
    fromThreadId?: string;
    seq: number;
  } | null;
  /** Cloud or Hub doc to immediately focus in the Docs & Canvas workspace (desktop & mobile). */
  focusedDocTarget?: {
    docId: string;
    listKey?: string;
    seq: number;
  } | null;
  /** One-click create a dedicated local PM Agent for task screenshot/context drafting. */
  onCreatePmBot?: () => Promise<string | null>;
  /** Retry / run local PM AI enrichment on an existing task (re-analyzing its screenshots & text). */
  onRetryTaskAiEnrich?: (task: CloudTaskItem) => Promise<void> | void;
  /** Update a local Hub or Cloud task. */
  onUpdateLocalTask?: (
    taskId: string,
    patch: {
      title?: string;
      notes?: string;
      status?: CloudTaskStatus;
      startDate?: string | null;
      dueDate?: string | null;
      recurrence?: string | null;
      assigneeId?: string | null;
      moveTo?: string | null;
      tags?: string[];
    },
  ) => Promise<void> | void;
  /** Delete a local Hub personal task. */
  onDeleteLocalTask?: (taskId: string) => Promise<void> | void;
  /** Dispatch a task to a specific Bot; resolves to the opened/created thread id. */
  onAssignTaskToBot?: (
    task: CloudTaskItem,
    agent: PrecisionAgentMember,
    options?: AssignTaskToBotOptions,
  ) => Promise<string | void> | string | void;
  /** Called when the user promotes a local `ODK-*` task to a Cloud list. */
  onMoveToCloud?: (task: CloudTaskItem, targetListId: string) => void;
  /** Called when the user clicks Open/Start Chat on a Cloud or local task. */
  onOpenTaskChat?: (task: CloudTaskItem) => void;
  /** Optional chat column renderer for the split workspace. */
  renderChat?: PrecisionDesktopShellProps["renderChat"];
  renderNewChat?: PrecisionDesktopShellProps["renderNewChat"];
  /** The box on a project's page. */
  renderProjectComposer?: (ctx: {
    project: { id: string; name: string; spaceId: string | null };
    onOpened: (threadId: string) => void;
  }) => React.ReactNode;
  /** The open conversation's title for the phone's top bar. */
  /** The side panel's 摘要 tab. */
  renderChatSummary?: PrecisionDesktopShellProps["renderChatSummary"];
  /** Optional live terminal renderer for the secondary `Terminal` tab. */
  renderTerminal?: PrecisionDesktopShellProps["renderTerminal"];
  /** Optional command palette trigger (`⌘K`). */
  onOpenCommandPalette?: () => void;
  /** Optional live Cloud workspace controller shared with Settings Cloud Connect panel. */
  cloudWorkspace?: CloudWorkspaceState;
  /** Called after one-click migration finishes so Hub & Cloud states refresh. */
  onCloudMigrated?: () => void;
  /** Optional live remote machines list for the Files workspace. */
  filesMachines?: FilesMachineOption[];
  /** Optional live pinned project folders derived from active Hub sessions. */
  filesPinnedFolders?: PinnedFolderItem[];
  /** Optional live remote file trees keyed by machine id. */
  filesTreesByMachine?: Record<string, PrecisionFileNode[]>;
  /** Optional focused remote file to preview directly in the Files stage (e.g. clicked from chat). */
  focusedFileTarget?: {
    machineId: string;
    path: string;
    cwd?: string;
    kind?: "file" | "dir";
    seq?: number;
  } | null;
  /** Called when the user returns from the single-file preview to the folder tree. */
  onClearFocusedFile?: () => void;
  /** The task open in the side panel, from a link in the chat or the panel's own list. */
  focusedWorkItem?: WorkItemLink | null;
  onSelectWorkItem?: (link: WorkItemLink | null) => void;
  /** Optional real Hub task/doc data for the Doc & Task stages. */
  taskDocData?: TaskDocData;
  /** Optional live Hub drafts for the Docs & Canvas workspace. */
  hubDrafts?: readonly DraftInfo[];
  /** Called when drafts are created/updated/deleted in Docs & Canvas. */
  onDraftsChanged?: (drafts: DraftInfo[]) => void;
  /** Optional callback to reference a file path in the active Agent chat. */
  onReferenceFileInChat?: (path: string) => void;
  /** Optional callback to send a change instruction from a Live Canvas artboard. */
  onSendCanvasInstruction?: (instruction: string, artboardLabel: string) => void;
  /** Optional callback to start an Agent session in a specific directory. */
  onStartAgentInFolder?: (machineId: string, folderPath: string) => void;
  /** Opens a thread in the Stacked Peek Chat Drawer without leaving the current view. */
  onPeekThread?: (threadId: string, fallbackAgentId?: string) => void;
  /** External launch request to open @botfather Studio (e.g. from Bot Settings Drawer). */
  botFatherLaunchRequest?: BotFatherLaunchRequest | null;
}

const TERMINAL_DARK_KEY = "offdesk:terminal-always-dark";


function useViewportSize(): { width: number; height: number } {
  const [size, setSize] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  }));

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () =>
      setSize((prev) => {
        const next = { width: window.innerWidth, height: window.innerHeight };
        // The desktop lays itself out in CSS: only the touch shells read the numbers, so a
        // window that stays a desktop is not drawn again for every pixel it is dragged
        return resolveMobileFormFactor(prev.width, prev.height) === "desktop" &&
          resolveMobileFormFactor(next.width, next.height) === "desktop"
          ? prev
          : next;
      });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return size;
}

/**
 * Unified Offdesk Precision v3 responsive workbench.
 * - `> 1024px`: Desktop inset sidebar + Chat-first × Live Stage (`PrecisionDesktopShell`)
 * - `680px–1024px`: Foldable unfolded dual-pane with 56px thumb rail + 10px hinge-safe spine (`FoldableWorkbench`)
 * - `< 680px`: Phone Chat-first single column + 4-tab bar + Multi-List bottom sheet (`FoldableWorkbench`)
 */
export function PrecisionWorkbench({
  phoneDockAccessory,
  cloudSignedIn = true,
  hubConnected = true,
  preferredNameSuggestion = "",
  taskRefStore,
  threads,
  activeThreadId,
  onSelectThread,
  onDeleteThread,
  onDeleteThreads,
  onRenameThread,
  onNewChat,
  onNewTerminal,
  onToggleQuickTerminal,
  quickTerminalOpen = false,
  onNewTask,
  onNewAgent,
  agents,
  hubLoading = false,
  listLoading: restLoading = false,
  threadLiveActivityById,
  threadForks,
  spaces,
  unifiedSpaces = [],
  orgName,
  orgNameLoading,
  orgLayer = false,
  orgLogo,
  onRenameOrg,
  onUploadOrgLogo,
  onRemoveOrgLogo,
  onUploadSpaceLogo,
  onRemoveSpaceLogo,
  activeSpaceId = ORG_OVERVIEW_SCOPE_ID,
  onSelectSpace,
  onCreateSpace,
  onCreateProject,
  projectFolders,
  newAgentMachineId,
  onOpenSpaceMembers,
  onMoveAgentToSpace,
  onSetAgentGroup,
  onUpdateBotGroupOrder,
  onPromoteSpaceToCloud,
  onUpdateSpace,
  onDeleteSpace,
  cloudTeamMembers = [],
  onSelectAgent,
  onMarkAllAgentsRead,
  onAdoptThread,
  onBranchThread,
  onUnnestThread,
  onHandoffThread,
  onArchiveAgent,
  onForkThreadToBot,
  archivedAgents,
  onLoadArchivedAgents,
  onRestoreAgent,
  onAgentUpdated,
  onSwitchAgentRuntime,
  onStartAgentSession,
  onDispatchToAgent,
  relay,
  onRelayClick,
  chatAside,
  sidebarNotice,
  cloudLists,
  cloudTasks,
  hubTodos,
  onCreateLocalTask,
  focusedTaskTarget,
  focusedDocTarget,
  onCreatePmBot,
  onRetryTaskAiEnrich,
  onUpdateLocalTask,
  onDeleteLocalTask,
  onAssignTaskToBot,
  onMoveToCloud,
  onOpenTaskChat,
  renderChat,
  renderNewChat,
  renderProjectComposer,
  renderChatSummary,
  renderTerminal,
  onOpenCommandPalette,
  cloudWorkspace,
  onCloudMigrated,
  filesMachines,
  filesPinnedFolders,
  filesTreesByMachine,
  focusedFileTarget,
  onClearFocusedFile,
  focusedWorkItem,
  onSelectWorkItem,
  taskDocData,
  hubDrafts,
  onDraftsChanged,
  onReferenceFileInChat,
  onSendCanvasInstruction,
  onStartAgentInFolder,
  onPeekThread,
  botFatherLaunchRequest,
}: PrecisionWorkbenchProps) {
  const { width, height } = useViewportSize();
  const formFactor = resolveMobileFormFactor(width, height);
  const { theme, setTheme, accent, setAccent } = useTheme();
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const modelUsage = useMachineModelUsage(Boolean(hubConnected));
  const taskAi = useTaskAiSettings(Boolean(hubConnected));
  const stageWorkItemsQuery = useQuery<WorkItem[], Error>(
    {
      queryKey: odkQueryKeys.hubWorkItems(),
      queryFn: ({ signal }) => listWorkItems({ includeClosed: true }, signal),
      enabled: Boolean(hubConnected),
      staleTime: 15_000,
    },
    odkQueryClient,
  );
  const stageWorkItems = stageWorkItemsQuery.data;

  // Messages, agents and outputs show every project's: `activeSpaceId` is only the project
  // open in 项目, which new tasks go to and whose settings are shown
  const activeGroupSpaceId: string | null = null;

  const botGroupsQuery = useQuery<BotGroupSummary[], Error>(
    {
      queryKey: odkQueryKeys.hubBotGroups(activeGroupSpaceId),
      queryFn: ({ signal }) => listBotGroups(activeGroupSpaceId, signal),
      enabled: Boolean(hubConnected),
      staleTime: 10_000,
      retry: false,
    },
    odkQueryClient,
  );
  const botGroups: readonly BotGroupSummary[] = Array.isArray(
    botGroupsQuery.data,
  )
    ? botGroupsQuery.data
    : [];
  // Groups are rows of the message list too: it starts with them, not a moment before
  const listLoading = useFirstLoad({
    ready: !restLoading && (!hubConnected || !botGroupsQuery.isPending),
    failed: false,
    skip: !restLoading,
  });

  const scopedGroupAgents = useMemo(
    () =>
      filterAgentsByUnifiedScope(agents ?? [], ORG_OVERVIEW_SCOPE_ID, unifiedSpaces),
    [agents, unifiedSpaces],
  );

  const [selectedBotGroupId, setSelectedBotGroupId] = useState<string | null>(
    null,
  );
  const [createBotGroupOpen, setCreateBotGroupOpen] = useState(false);

  const handleSelectBotGroup = useCallback((group: BotGroupSummary) => {
    setSelectedBotGroupId(group.id);
  }, []);

  const handleClearBotGroup = useCallback(() => {
    setSelectedBotGroupId(null);
  }, []);

  const handleOpenCreateBotGroup = useCallback(() => {
    setCreateBotGroupOpen(true);
  }, []);

  const chatTaskKeys = useOdkUiStore((state) => state.chatTaskKeys);
  const getStageTabCounts = useCallback(
    ({
      activeThread,
      activeAgent,
    }: {
      activeThread: LocalAgentTaskRecord | null;
      activeAgent: PrecisionAgentMember | null;
    }) => {
      const counts: Partial<Record<"doc" | "task", number>> = {};
      if (activeThread && hubDrafts && hubDrafts.length > 0) {
        const docCount = hubDrafts.filter(
          (d) => !d.archived && d.source_terminal_id === activeThread.id,
        ).length;
        if (docCount > 0) counts.doc = docCount;
      }
      if (activeThread) {
        // The number the task panel has over its list: what the chat is about and is open
        const current = activeThread.cloudBinding?.cloudRef
          ? cloudTasks?.find((task) => task.ref === activeThread.cloudBinding?.cloudRef)
          : null;
        const openTasks =
          chatTaskGroups({
            // An older Hub can answer with something that is no list
            items: Array.isArray(stageWorkItems) ? stageWorkItems : [],
            cloudTasks: cloudTasks ?? [],
            keys: chatTaskKeys[activeThread.id] ?? [],
            botId: activeAgent?.id ?? null,
            ownChat: !activeAgent || activeAgent.terminalId === activeThread.id,
            threadRef: activeThread.cloudBinding?.cloudRef ?? activeThread.ref ?? null,
            currentRef: current?.ref,
          }).open.length + (current ? 1 : 0);
        if (openTasks > 0) counts.task = openTasks;
      }
      return counts;
    },
    [chatTaskKeys, cloudTasks, hubDrafts, stageWorkItems],
  );
  const [creatingPmBot, setCreatingPmBot] = useState(false);
  const [pmBotError, setPmBotError] = useState<string | null>(null);
  const [confirmHubUpgrade, setConfirmHubUpgrade] = useState(false);
  const { logout } = useAuth();
  const isNativeApp = isTauri();
  const [switchingHub, setSwitchingHub] = useState(false);
  const [copyingSignInLink, setCopyingSignInLink] = useState(false);
  const [copiedSignInLink, setCopiedSignInLink] = useState(false);

  const handleSwitchDesktopHub = async () => {
    if (switchingHub) return;
    setSwitchingHub(true);
    try {
      if (isTauriMobile()) {
        await forgetSecureConnection().catch(() => {});
        await logout().catch(() => {});
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("clear_mobile_hub_url").catch(() => {
          window.location.reload();
        });
        return;
      }
      await setDesktopRole("client").catch(() => {});
      await forgetSecureConnection().catch(() => {});
      await logout();
      window.location.reload();
    } finally {
      setSwitchingHub(false);
    }
  };

  const handleCopyDeviceSignInLink = async () => {
    if (copyingSignInLink) return;
    setCopyingSignInLink(true);
    try {
      const { code } = await mintLoginCode();
      const origin =
        getServerUrl()?.trim().replace(/\/+$/, "") ||
        (typeof window !== "undefined" ? window.location.origin : "");
      const link = `${origin}/?code=${encodeURIComponent(code)}`;
      await navigator.clipboard.writeText(link);
      setCopiedSignInLink(true);
      window.setTimeout(() => setCopiedSignInLink(false), 3000);
    } catch {
      // ignore clipboard/network errors
    } finally {
      setCopyingSignInLink(false);
    }
  };

  useEffect(() => {
    if (!confirmHubUpgrade) return;
    const timer = setTimeout(() => setConfirmHubUpgrade(false), 5000);
    return () => clearTimeout(timer);
  }, [confirmHubUpgrade]);
  // A preference in the Hub's settings (on unless turned off)
  const [savedTerminalDark, saveTerminalDark] = useHubPref(TERMINAL_DARK_KEY);
  const terminalDark = savedTerminalDark !== "0";
  const effectiveTaskLists = cloudLists ?? MOCK_CLOUD_TASK_LISTS;
  const personalListId = personalTaskListId(effectiveTaskLists);

  const {
    listId: selectedTaskListId,
    selectList: handleSelectTaskListId,
    selectSpace: handleSelectSpace,
    focusedTask,
  } = useTaskListSelection({
    activeSpaceId,
    onSelectSpace,
    spaces: unifiedSpaces,
    lists: effectiveTaskLists,
    personalListId,
    focusedTask: focusedTaskTarget,
  });

  // 项目: every Space with what belongs to it, put together from what is already here
  const projectsPlace = useOdkUiStore((s) => s.projectsPlace);
  const projects = useMemo(
    () =>
      deriveProjects({
        spaces: unifiedSpaces,
        agents: agents ?? [],
        threads: threads ?? [],
        lists: cloudLists ?? [],
        tasks: cloudTasks ?? [],
        personalListId,
        live: threadLiveActivityById,
      }),
    [agents, cloudLists, cloudTasks, personalListId, threadLiveActivityById, threads, unifiedSpaces],
  );
  const openTaskCount = useMemo(
    () => countOpenTasks(cloudLists ?? [], cloudTasks ?? [], personalListId),
    [cloudLists, cloudTasks, personalListId],
  );

  const navFocusSeqRef = useRef(0);
  const lastFocusedTaskSeqRef = useRef(0);
  const lastFocusedDocSeqRef = useRef(0);
  const [focusNavRequest, setFocusNavRequest] = useState<{
    nav: "chat" | "bots" | "tasks" | "docs" | "files" | "settings";
    seq: number;
  } | null>(null);
  const [editingDossierAgent, setEditingDossierAgent] =
    useState<PrecisionAgentMember | null>(null);
  const botFatherSeqRef = useRef(0);
  const [botFatherLaunch, setBotFatherLaunch] =
    useState<BotFatherLaunchRequest | null>(null);
  const [shellBotFatherLaunch, setShellBotFatherLaunch] =
    useState<BotFatherLaunchRequest | null>(null);
  const lastExternalBotFatherSeqRef = useRef(0);

  const openBotFather = useCallback(
    (opts?: {
      targetBotId?: string | null;
      botId?: string | null;
      mode?: "debug" | "tidy" | "create" | "ruminate";
      prompt?: string;
      handoffContext?: string[];
      inProjectsRoster?: boolean;
    }) => {
      botFatherSeqRef.current += 1;
      const next: BotFatherLaunchRequest = {
        targetBotId: opts?.targetBotId ?? opts?.botId ?? null,
        mode: opts?.mode ?? "debug",
        prompt: opts?.prompt,
        handoffContext: opts?.handoffContext,
        seq: botFatherSeqRef.current,
      };
      setBotFatherLaunch(next);
      if (opts?.inProjectsRoster) {
        useOdkUiStore
          .getState()
          .setProjectsPlace({ roster: true, agentId: ROSTER_BOTFATHER });
      } else {
        setShellBotFatherLaunch(next);
      }
    },
    [],
  );

  useEffect(() => {
    const seq = botFatherLaunchRequest?.seq ?? 0;
    if (!seq || seq === lastExternalBotFatherSeqRef.current) return;
    lastExternalBotFatherSeqRef.current = seq;
    openBotFather({
      targetBotId: botFatherLaunchRequest?.targetBotId,
      mode: botFatherLaunchRequest?.mode,
      prompt: botFatherLaunchRequest?.prompt,
      handoffContext: botFatherLaunchRequest?.handoffContext,
    });
  }, [botFatherLaunchRequest, openBotFather]);

  useEffect(() => {
    if (!focusedTaskTarget?.seq) return;
    if (focusedTaskTarget.seq !== lastFocusedTaskSeqRef.current) {
      lastFocusedTaskSeqRef.current = focusedTaskTarget.seq;
      // A task is opened on the tasks page, which 项目 leads to
      useOdkUiStore.getState().setProjectsPlace({ showTasks: true });
      navFocusSeqRef.current += 1;
      setFocusNavRequest({ nav: "tasks", seq: navFocusSeqRef.current });
    }
  }, [focusedTaskTarget?.seq]);

  // Settings › MCP 服务 asked for from elsewhere (a conversation's MCP error)
  const mcpFocusSeq = useOdkUiStore((s) => s.mcpServersFocus?.seq ?? 0);
  const lastMcpFocusSeqRef = useRef(0);
  useEffect(() => {
    if (!mcpFocusSeq || mcpFocusSeq === lastMcpFocusSeqRef.current) return;
    lastMcpFocusSeqRef.current = mcpFocusSeq;
    navFocusSeqRef.current += 1;
    setFocusNavRequest({ nav: "settings", seq: navFocusSeqRef.current });
  }, [mcpFocusSeq]);

  useEffect(() => {
    if (!focusedDocTarget?.seq) return;
    if (focusedDocTarget.seq !== lastFocusedDocSeqRef.current) {
      lastFocusedDocSeqRef.current = focusedDocTarget.seq;
      navFocusSeqRef.current += 1;
      setFocusNavRequest({ nav: "docs", seq: navFocusSeqRef.current });
    }
  }, [focusedDocTarget?.docId, focusedDocTarget?.seq]);

  const outputMakerOf = (terminalId: string | null, botId: string | null): OutputMaker | null => {
    const agent = agents?.find(
      (a) =>
        (botId !== null && a.id === botId) ||
        (terminalId !== null &&
          (a.terminalId === terminalId || a.sessionIds?.includes(terminalId))),
    );
    const thread = terminalId ? threads?.find((item) => item.id === terminalId) : undefined;
    if (!agent && !thread) return null;
    const tool = agent ? undefined : chatToolOf(thread);
    return {
      agent,
      tool,
      name: agent?.name ?? runtimeName(tool ?? "terminal", locale === "zh-CN"),
      threadId: thread?.id ?? null,
    };
  };


  const cloudMigrationAuth = useMemo(() => {
    if (cloudWorkspace?.status !== "connected") return null;
    const persisted = loadCloudConfig();
    if (!persisted?.token) return null;
    return {
      baseUrl: cloudWorkspace.baseUrl || persisted.baseUrl,
      token: persisted.token,
    };
  }, [cloudWorkspace?.baseUrl, cloudWorkspace?.status]);

  const appearance =
    theme === "system" ? "system" : theme === "paper" ? "light" : "dark";

  const handleAppearanceChange = (next: "system" | "light" | "dark") => {
    if (next === "system") setTheme("system");
    else if (next === "light") setTheme("paper");
    else setTheme("graphite");
  };

  const handleTerminalDarkChange = (next: boolean) => {
    saveTerminalDark(next ? "1" : "0");
  };

  const resolvedRelay =
    relay ??
    (hubConnected
      ? { machineName: "Mac Studio", mode: "direct" as const, latencyMs: 12 }
      : { machineName: "Offline", mode: "offline" as const, latencyMs: null });

  const focusedDossierTab = useOdkUiStore((s) => s.focusedDossierTab);

  const sharedSlots = {
    renderChat,
    renderNewChat,
    renderChatSummary,
    renderAgentDossier: wrapLazySlot(({
      agent,
      activeThread,
    }: {
      agent: PrecisionAgentMember;
      activeThread?: LocalAgentTaskRecord | null;
    }) => (
      <PrecisionAgentDossierPanel
        agent={agent}
        activeTerminalId={activeThread?.id ?? null}
        activeThreadTitle={activeThread?.title ?? null}
        initialTab={focusedDossierTab?.tab}
        initialTabSeq={focusedDossierTab?.seq}
        onEditProfile={() => setEditingDossierAgent(agent)}
        onOpenBotFather={(opts) => openBotFather(opts)}
      />
    )),
    renderAgentWorkspace: wrapLazySlot(({
      agent,
      initialTab,
      layout,
      selectedThreadId,
      onBack,
      onOpenThread,
      onEnterThreadMode,
    }: {
      agent: PrecisionAgentMember;
      initialTab?: "sessions" | "tasks" | "dossier" | "artifacts";
      layout?: "page" | "column";
      selectedThreadId?: string | null;
      onBack?: () => void;
      onOpenThread: (record: LocalAgentTaskRecord) => void;
      onEnterThreadMode: () => void;
    }) => (
      <PrecisionAgentWorkspace
        key={`${agent.id}:${layout ?? "page"}:${initialTab ?? "sessions"}`}
        layout={layout}
        selectedThreadId={selectedThreadId}
        onBack={onBack}
        agent={agent}
        agents={agents}
        threads={threads ?? []}
        tasks={cloudTasks ?? []}
        drafts={hubDrafts ?? []}
        spaces={unifiedSpaces}
        initialTab={initialTab}
        machineName={resolvedRelay.machineName}
        onOpenThread={onOpenThread}
        onRenameThread={onRenameThread}
        onDeleteThread={onDeleteThread}
        onOpenArtifact={(draft) => useOdkUiStore.getState().focusDoc(draft.id)}
        onOpenBotFather={(opts) => openBotFather(opts)}
        onDispatchToAgent={onDispatchToAgent}
        onStartNewSession={async (targetAgent, opts) => {
          if (onStartAgentSession) {
            const created = await onStartAgentSession(targetAgent, opts);
            if (created) {
              onOpenThread(created);
            } else {
              onEnterThreadMode();
            }
          } else {
            onSelectAgent?.(targetAgent);
            onEnterThreadMode();
          }
        }}
        onAssignTask={
          onAssignTaskToBot
            ? async (task, targetAgent) => {
                const createdId = await onAssignTaskToBot(task, targetAgent);
                const created = createdId
                  ? (threads ?? []).find((t) => t.id === createdId) ??
                    taskRefStore?.getBySessionId(createdId)
                  : undefined;
                if (created) {
                  onOpenThread(created);
                } else {
                  onEnterThreadMode();
                }
              }
            : undefined
        }
        onAgentUpdated={onAgentUpdated}
        onMoveAgentToSpace={onMoveAgentToSpace}
        onSwitchAgentRuntime={onSwitchAgentRuntime}
        onArchiveAgent={onArchiveAgent}
      />
    )),
    renderCanvas: wrapLazySlot(({ activeThread }: { activeThread: LocalAgentTaskRecord | null }) => (
      <LiveCanvasStage
        taskRef={activeThread?.cloudBinding?.cloudRef ?? activeThread?.ref ?? "ODK"}
        artboards={[]}
        onSendInstruction={onSendCanvasInstruction}
      />
    )),
    renderTaskDoc: wrapLazySlot(({
      mode,
      activeThread,
      surface,
      onOpenThread,
    }: {
      mode: "doc" | "task";
      activeThread: LocalAgentTaskRecord | null;
      surface?: "stage" | "nav";
      onOpenThread?: (threadId: string) => void;
    }) =>
      mode === "task" ? (
        <PrecisionWorkItemDetail
          key={
            surface === "stage"
              ? `stage-task:${activeThread?.id ?? "none"}`
              : "nav-task"
          }
          link={focusedWorkItem}
          botId={
            activeThread
              ? (agents?.find(
                  (a) =>
                    a.terminalId === activeThread.id ||
                    a.sessionIds?.includes(activeThread.id),
                )?.id ?? null)
              : null
          }
          threadRef={
            surface === "stage"
              ? (activeThread?.cloudBinding?.cloudRef ?? activeThread?.ref ?? null)
              : null
          }
          onSelectItem={onSelectWorkItem}
          conversationTask={
            surface === "stage" && activeThread?.cloudBinding
              ? (cloudTasks?.find(
                  (task) => task.ref === activeThread.cloudBinding?.cloudRef,
                ) ?? null)
              : null
          }
          cloudTasks={cloudTasks}
          {...(() => {
            const agent = activeThread
              ? agents?.find(
                  (a) =>
                    a.terminalId === activeThread.id || a.sessionIds?.includes(activeThread.id),
                )
              : null;
            return {
              chatTaskKeys: activeThread ? chatTaskKeys[activeThread.id] : undefined,
              ownChat: !agent || agent.terminalId === activeThread?.id,
              agentName: agent?.name ?? null,
            };
          })()}
          onOpenCloudTask={(task) =>
            useOdkUiStore.getState().focusTask(task.id, taskListId(task, personalListId))
          }
        />
      ) : hubConnected ? (
        <div className="flex h-full min-h-0 flex-col">
          {(surface ?? "stage") === "nav" && cloudMigrationAuth ? (
            <div className="shrink-0 bg-surface px-3 py-2 empty:hidden">
              <CloudMigrationBanner
                cloudBaseUrl={cloudMigrationAuth.baseUrl}
                cloudToken={cloudMigrationAuth.token}
                todos={hubTodos ?? []}
                drafts={hubDrafts ?? []}
                onMigrated={() => onCloudMigrated?.()}
              />
            </div>
          ) : null}
          <div className="min-h-0 flex-1">
            <PrecisionDocsCanvasWorkspace
              key={
                (surface ?? "stage") === "stage"
                  ? `stage-doc:${activeThread?.id ?? "none"}`
                  : "nav-doc"
              }
              surface={surface ?? "stage"}
              makerOf={outputMakerOf}
              onOpenThread={onOpenThread}
              compact={formFactor === "phone"}
              initialDrafts={hubDrafts}
              // On the 产出 page nothing belongs to the chat that happens to be open elsewhere
              sourceTerminalId={(surface ?? "stage") === "nav" ? null : (activeThread?.id ?? null)}
              activeMachineId={
                activeThread?.machineId ?? filesMachines?.[0]?.id ?? null
              }
              activeSpaceId={null}
              defaultProject={(surface ?? "stage") === "nav" ? "~" : activeThread?.cwd || "~"}
              activeTaskRef={
                activeThread?.cloudBinding?.cloudRef ?? activeThread?.ref ?? "ODK"
              }
              onDraftsChanged={onDraftsChanged}
              onReferenceDocInChat={onReferenceFileInChat}
              onSendCanvasInstruction={onSendCanvasInstruction}
              cloudWorkspace={cloudWorkspace}
              focusedDocId={
                (surface ?? "stage") === "nav"
                  ? (focusedDocTarget?.docId ?? null)
                  : null
              }
              focusedDocSeq={
                (surface ?? "stage") === "nav"
                  ? (focusedDocTarget?.seq ?? 0)
                  : 0
              }
              onSpawnTaskFromDoc={
                onCreateLocalTask
                  ? async (input) => {
                      try {
                        await onCreateLocalTask({
                          title: input.title,
                          notes: input.notes,
                        });
                      } catch {
                        // The toast has said why
                      }
                    }
                  : undefined
              }
            />
          </div>
        </div>
      ) : (
        <TaskDocStage task={taskDocData} />
      )),
    renderFiles: wrapLazySlot((opts: {
      activeThread: LocalAgentTaskRecord | null;
      surface: "stage" | "nav";
      /** Set by the nav page: render the 电脑 page (files is one of its sections). */
      onOpenThread?: (threadId: string) => void;
    }) =>
      hubConnected && opts.onOpenThread ? (
        <PrecisionComputerView
          machines={filesMachines ?? []}
          initialMachineId={opts.activeThread?.machineId ?? filesMachines?.[0]?.id}
          threads={threads ?? []}
          threadLiveActivityById={threadLiveActivityById}
          hubConnected={hubConnected}
          isZh={isZh}
          folders={filesPinnedFolders}
          onOpenThread={opts.onOpenThread}
          // Its own placeholder: the list beside or under it stays
          renderFiles={(machineId, computerOpts) => withLazyPane(
            <LoadedFilesView
              key={`computer-files:${machineId}`}
              // A tree beside the file only where there is room for both
              mode={formFactor === "desktop" ? "full" : "mobile"}
              inPage
              goTo={computerOpts.goTo}
              liveMode={Boolean(filesMachines && filesMachines.length > 0)}
              machines={filesMachines}
              initialMachineId={machineId}
              initialRootPath={
                opts.activeThread?.machineId === machineId ? opts.activeThread?.cwd || "~" : "~"
              }
              pinnedFolders={filesPinnedFolders}
              treesByMachine={filesTreesByMachine}
              onReferenceInChat={onReferenceFileInChat}
              onStartAgentHere={(dirPath, mId) => onStartAgentInFolder?.(mId, dirPath)}
              onOpenTerminalHere={computerOpts.onOpenTerminalHere}
            />,
          )}
        />
      ) : hubConnected ? (
        opts.surface === "stage" && focusedFileTarget?.kind === "dir" ? (
          <PrecisionFilesView
            key={`focused-dir:${focusedFileTarget.machineId}:${focusedFileTarget.path}:${focusedFileTarget.seq ?? 0}`}
            mode={formFactor === "phone" ? "mobile" : "inline"}
            liveMode={Boolean(filesMachines && filesMachines.length > 0)}
            machines={filesMachines}
            initialMachineId={focusedFileTarget.machineId}
            initialRootPath={focusedFileTarget.path}
            pinnedFolders={filesPinnedFolders}
            treesByMachine={filesTreesByMachine}
            onReferenceInChat={onReferenceFileInChat}
            onStartAgentHere={(dirPath, machineId) =>
              onStartAgentInFolder?.(machineId, dirPath)
            }
          />
        ) : opts.surface === "stage" && focusedFileTarget ? (
          <PrecisionRemoteFilePreview
            machineId={focusedFileTarget.machineId}
            path={focusedFileTarget.path}
            cwd={focusedFileTarget.cwd}
            onBackToTree={() => onClearFocusedFile?.()}
            onReferenceInChat={onReferenceFileInChat}
          />
        ) : (
          <PrecisionFilesView
            key={
              opts.surface === "stage"
                ? `stage-files:${opts.activeThread?.id ?? "none"}:${opts.activeThread?.cwd ?? "~"}`
                : "nav-files"
            }
            mode={
              formFactor === "phone"
                ? "mobile"
                : opts.surface === "stage"
                  ? "inline"
                  : "full"
            }
            liveMode={Boolean(filesMachines && filesMachines.length > 0)}
            machines={filesMachines}
            initialMachineId={
              opts.activeThread?.machineId ?? filesMachines?.[0]?.id
            }
            initialRootPath={opts.activeThread?.cwd || "~"}
            pinnedFolders={filesPinnedFolders}
            treesByMachine={filesTreesByMachine}
            onReferenceInChat={onReferenceFileInChat}
            onStartAgentHere={(dirPath, machineId) =>
              onStartAgentInFolder?.(machineId, dirPath)
            }
          />
        )
      ) : (
        <NoHubDegradedView />
      )),
    renderTerminal:
      renderTerminal ??
      (() =>
        hubConnected ? (
          <div className="h-full p-4 font-mono text-xs text-foreground-muted">
            Terminal view
          </div>
        ) : (
          withLazyPane(<NoHubDegradedView />)
        )),
    renderMultiList: wrapLazySlot(({
      onOpenThread,
      onNewTask,
      onEditProject,
    }: {
      activeThread: LocalAgentTaskRecord | null;
      onOpenThread: (threadId: string) => void;
      onNewTask?: () => void;
      onEditProject?: (spaceId: string) => void;
    }) => {
      const projectsAgent = projectsPlace.agentId
        ? ((agents ?? []).find((agent) => agent.id === projectsPlace.agentId) ?? null)
        : null;
      const openAgentChat = (agent: PrecisionAgentMember) => {
        const main = resolveAgentPrimaryThread(agent, threads ?? []);
        const id = main?.id ?? agent.terminalId;
        if (id) onOpenThread(id);
      };
      return !projectsPlace.showTasks ? (
        <PrecisionProjectsView
          projects={projects}
          openTaskCount={openTaskCount}
          openProjectId={projectsPlace.projectId}
          onOpenProject={(projectId) => {
            useOdkUiStore.getState().setProjectsPlace({ projectId, roster: false, agentId: null });
            // The project that is open is the one new tasks go to and settings are about
            const space = unifiedSpaces.find((sp) => sp.id === projectId);
            handleSelectSpace(space ? space.id : ORG_OVERVIEW_SCOPE_ID);
          }}
          onEditProject={onEditProject}
          onOpenProjectSettings={() => {
            navFocusSeqRef.current += 1;
            setFocusNavRequest({ nav: "settings", seq: navFocusSeqRef.current });
          }}
          rosterOpen={projectsPlace.roster}
          onOpenRoster={(roster) =>
            useOdkUiStore.getState().setProjectsPlace({ roster, agentId: null })
          }
          onOpenAgent={(agent) => useOdkUiStore.getState().setProjectsPlace({ agentId: agent.id })}
          onCloseAgent={() => useOdkUiStore.getState().setProjectsPlace({ agentId: null })}
          onNewAgent={onNewAgent}
          onOpenOps={() => useOdkUiStore.getState().setProjectsPlace({ agentId: ROSTER_OPS })}
          onOpenBotFather={(opts) =>
            openBotFather({ ...opts, inProjectsRoster: true })
          }
          botfatherActive={projectsPlace.agentId === ROSTER_BOTFATHER}
          agentActions={{
            onStartAgentThread: onStartAgentSession
              ? async (agent) => {
                  const created = await onStartAgentSession(agent);
                  if (created) onOpenThread(created.id);
                }
              : undefined,
            onOpenAgentProfile: setEditingDossierAgent,
            onArchiveAgent,
            onLoadArchivedAgents,
            onRestoreAgent,
          }}
          archivedAgents={archivedAgents}
          onOpenProjectPeople={onOpenSpaceMembers}
          agentPage={
            projectsPlace.agentId === ROSTER_BOTFATHER ? (
              <PrecisionBotFatherPane
                agents={agents ?? []}
                launch={botFatherLaunch}
                onOpenChat={openAgentChat}
                onCreateFromDraft={onNewAgent ? () => onNewAgent() : undefined}
              />
            ) : projectsPlace.agentId === ROSTER_OPS ? (
              <PrecisionAgentOpsPane
                spaceId={null}
                spaceName={orgName?.trim() || (isZh ? "全部项目" : "All projects")}
                agents={agents ?? []}
                onOpenChat={openAgentChat}
                onHandoffToBotFather={({ botId, handoffContext }) =>
                  openBotFather({
                    botId,
                    mode: "debug",
                    handoffContext,
                    inProjectsRoster: true,
                  })
                }
              />
            ) : projectsAgent ? (
              <PrecisionAgentPage
                key={projectsAgent.id}
                agent={projectsAgent}
                threads={threads ?? []}
                threadLiveActivityById={threadLiveActivityById}
                spaces={unifiedSpaces}
                onMoveToSpace={onMoveAgentToSpace}
                onOpenChat={openAgentChat}
                onOpenThread={(record) => onOpenThread(record.id)}
                onStartThread={
                  onStartAgentSession
                    ? async (agent) => {
                        const created = await onStartAgentSession(agent);
                        if (created) onOpenThread(created.id);
                      }
                    : undefined
                }
                onOpenProfile={setEditingDossierAgent}
                onOpenBotFather={(opts) =>
                  openBotFather({ ...opts, inProjectsRoster: true })
                }
                onNewTask={onNewTask}
              />
            ) : null
          }
          drafts={hubDrafts}
          threadLiveActivityById={threadLiveActivityById}
          onShowTasks={(listId) => {
            handleSelectTaskListId(listId ?? ALL_TASK_LISTS);
            useOdkUiStore.getState().setProjectsPlace({ showTasks: true });
          }}
          onOpenTask={(task) =>
            useOdkUiStore.getState().focusTask(task.id, taskListId(task, personalListId))
          }
          onOpenThread={onOpenThread}
          onOpenAgentChat={openAgentChat}
          onOpenOutput={(draft) => useOdkUiStore.getState().focusDoc(draft.id)}
          onNewChat={
            onNewChat
              ? () => {
                  useOdkUiStore.getState().setActiveNav("chat");
                  onNewChat();
                }
              : undefined
          }
          onNewTask={onNewTask}
          onCreateProject={onCreateProject}
          projectFolders={projectFolders}
          newAgentMachineId={newAgentMachineId}
          cloudSignedIn={cloudWorkspace?.status === "connected"}
          renderComposer={
            renderProjectComposer
              ? (project) => renderProjectComposer({ project, onOpened: onOpenThread })
              : undefined
          }
          folderOf={(spaceId) => spaces?.find((s) => s.id === spaceId)?.default_cwd ?? null}
        />
      ) : (
      <div className="flex h-full min-h-0 flex-col">
        {cloudMigrationAuth ? (
          <CloudMigrationBanner
            cloudBaseUrl={cloudMigrationAuth.baseUrl}
            cloudToken={cloudMigrationAuth.token}
            todos={hubTodos ?? []}
            drafts={hubDrafts ?? []}
            onMigrated={() => onCloudMigrated?.()}
            className="mx-4 mt-3 shrink-0"
          />
        ) : null}
        <div className="min-h-0 flex-1">
          <CloudMultiListView
            lists={cloudLists}
            tasks={cloudTasks}
            hubTodos={hubTodos}
            agents={agents}
            selectedListId={selectedTaskListId}
            onSelectListId={handleSelectTaskListId}
            onBack={() => useOdkUiStore.getState().setProjectsPlace({ showTasks: false })}
            onNewTask={onNewTask}
            focusedTaskId={focusedTask?.taskId ?? null}
            focusedTaskSeq={focusedTask?.seq ?? 0}
            focusedTaskFromThreadId={focusedTask?.fromThreadId ?? null}
            onRetryTaskAiEnrich={onRetryTaskAiEnrich}
            onUpdateLocalTask={onUpdateLocalTask}
            conversationThreads={threads}
            onOpenConversationThread={onOpenThread}
            cloudWorkspace={cloudWorkspace}
            onDeleteLocalTask={onDeleteLocalTask}
            onAssignTaskToBot={onAssignTaskToBot}
            onMoveToCloud={onMoveToCloud}
            onOpenChat={(task) => {
              // The Bot that has it: that's the chat it is done in
              const onIt = task.itemId ? agents?.find((a) => a.id === task.agentId) : undefined;
              if (onIt?.terminalId) {
                onOpenThread(onIt.terminalId);
                return;
              }
              onOpenTaskChat?.(task);
              onOpenThread(task.id);
            }}
          />
        </div>
      </div>
      );
    }),
    renderSettings: () => (
      <PrecisionSettingsView
        isZh={isZh}
        preferredName={
          hubConnected ? { suggestion: preferredNameSuggestion } : undefined
        }
        cloudWorkspace={cloudWorkspace}
        activeCloudTeamId={
          unifiedSpaces.find((sp) => sp.id === activeSpaceId)?.cloudListId ?? null
        }
        localSpace={(() => {
          const open = unifiedSpaces.find((sp) => sp.id === activeSpaceId);
          return open?.localSpaceId && !open.cloudListId
            ? { id: open.localSpaceId, name: open.name }
            : null;
        })()}
        onRenameLocalSpace={
          onUpdateSpace ? (spaceId, name) => onUpdateSpace(spaceId, { name }) : undefined
        }
        onDeleteLocalSpace={onDeleteSpace}
        onLinkLocalSpace={
          onPromoteSpaceToCloud
            ? async (spaceId) => {
                const space = unifiedSpaces.find((sp) => sp.localSpaceId === spaceId);
                if (!space) throw new Error("Project not found");
                const team = (await onPromoteSpaceToCloud(space)) as { id?: unknown } | undefined;
                if (typeof team?.id !== "string") {
                  throw new Error("Offdesk Cloud did not create the project");
                }
                return { id: team.id };
              }
            : undefined
        }
        headerDetail={resolvedRelay.hubHost || resolvedRelay.machineName}
        machines={filesMachines}
        feedbackConnection={hubConnected ? resolvedRelay.mode : "offline"}
        cloudConnectPanel={
          <Suspense fallback={null}>
            <PrecisionCloudConnectPanel workspace={cloudWorkspace} />
          </Suspense>
        }
        deviceContent={
          <>
            {onRelayClick ? (
              <SectionCard
                data-testid="precision-settings-hub"
                title="Hub"
                action={
                  <Badge variant="outline">
                    <StatusDot
                      tone={resolvedRelay.mode === "offline" ? "offline" : "online"}
                      size="xs"
                    />
                    {resolvedRelay.mode === "direct"
                      ? isZh
                        ? "局域网直连"
                        : "Direct over LAN"
                      : resolvedRelay.mode === "encrypted"
                        ? isZh
                          ? "云端加密中继"
                          : "Encrypted cloud relay"
                        : isZh
                          ? "未连接"
                          : "Not connected"}
                  </Badge>
                }
                actions={
                  <>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={onRelayClick}
                      className="shrink-0"
                    >
                      {isZh ? "切换线路" : "Switch route"}
                    </Button>
                    {hubConnected ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={copyingSignInLink}
                        onClick={() => void handleCopyDeviceSignInLink()}
                        className="shrink-0"
                        data-testid="settings-copy-desktop-signin-link"
                      >
                        {copiedSignInLink ? (
                          <Check size={13} strokeWidth={1.8} />
                        ) : (
                          <Copy size={13} strokeWidth={1.8} />
                        )}
                        <span>
                          {copiedSignInLink
                            ? isZh
                              ? "已复制登录链接"
                              : "Sign-in link copied"
                            : isZh
                              ? "复制桌面端登录链接"
                              : "Copy sign-in link"}
                        </span>
                      </Button>
                    ) : null}
                    {isNativeApp ? (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={switchingHub}
                        onClick={() => void handleSwitchDesktopHub()}
                        className="shrink-0"
                        data-testid="settings-switch-hub-btn"
                      >
                        <LogOut size={13} strokeWidth={1.8} />
                        <span>
                          {switchingHub
                            ? isZh
                              ? "切换中…"
                              : "Switching…"
                            : isZh
                              ? "切换 Hub"
                              : "Switch Hub"}
                        </span>
                      </Button>
                    ) : null}
                    {modelUsage.hubUpgradeState?.status === "upgrading" ? (
                      <Badge variant="brand" size="sm" className="gap-1.5">
                        <Spinner className="size-3" />
                        <span>
                          {isZh
                            ? `正在升级 Hub v${modelUsage.hubUpgradeState.targetVersion}…`
                            : `Upgrading Hub v${modelUsage.hubUpgradeState.targetVersion}…`}
                        </span>
                      </Badge>
                    ) : modelUsage.hubVersion?.update_available &&
                      modelUsage.hubVersion.latest &&
                      modelUsage.hubSupportsRemoteUpgrade ? (
                      <Button
                        variant={confirmHubUpgrade ? "primary" : "outline"}
                        size="sm"
                        onClick={() => {
                          if (!confirmHubUpgrade) {
                            setConfirmHubUpgrade(true);
                            return;
                          }
                          setConfirmHubUpgrade(false);
                          void modelUsage.upgradeHub(
                            modelUsage.hubVersion?.latest ?? undefined,
                          );
                        }}
                      >
                        <ArrowUpCircle size={13} strokeWidth={1.8} />
                        <span>
                          {confirmHubUpgrade
                            ? isZh
                              ? `确认升级 Hub v${modelUsage.hubVersion.latest}`
                              : `Confirm Hub v${modelUsage.hubVersion.latest}`
                            : isZh
                              ? `升级 Hub v${modelUsage.hubVersion.latest}`
                              : `Update Hub v${modelUsage.hubVersion.latest}`}
                        </span>
                      </Button>
                    ) : null}
                  </>
                }
              >
                <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1.5 text-xs">
                  <dt className="text-muted-foreground">{isZh ? "地址" : "Address"}</dt>
                  <dd className="m-0 min-w-0 break-all font-mono text-foreground">
                    {resolvedRelay.hubHost || resolvedRelay.machineName}
                  </dd>
                  {modelUsage.hubVersion?.hub ? (
                    <>
                      <dt className="text-muted-foreground">{isZh ? "版本" : "Version"}</dt>
                      <dd className="m-0 min-w-0 font-mono text-foreground">
                        v{modelUsage.hubVersion.hub}
                      </dd>
                    </>
                  ) : null}
                </dl>
                {modelUsage.hubVersion?.update_available &&
                modelUsage.hubVersion.latest &&
                !modelUsage.hubSupportsRemoteUpgrade ? (
                  <div className="rounded-lg border border-border-outline bg-muted/40 px-3 py-2 text-xs text-foreground-muted">
                    {isZh
                      ? `新版本 v${modelUsage.hubVersion.latest} 已发布。当前 Hub v${modelUsage.hubVersion.hub} 低于 v0.49.6，暂不支持远程一键升级；请在 Hub 宿主机直接升级 ODK.app 或运行 `
                      : `v${modelUsage.hubVersion.latest} is available. Hub v${modelUsage.hubVersion.hub} (< v0.49.6) cannot self-upgrade remotely — update ODK.app on the Hub host or run `}
                    <code className="rounded bg-background px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                      curl -fsSL https://offdesk.so/install | sh
                    </code>
                    {isZh ? "，升级后即可远程一键升级所有节点。" : "."}
                  </div>
                ) : null}
                {modelUsage.hubVersion?.managed?.auto_follow ? (() => {
                  const line = managedUpdateLine(modelUsage.hubVersion.managed.last, {
                    zh: isZh,
                    updating: modelUsage.hubVersion.managed.updating,
                  });
                  return (
                    <div className="flex flex-col gap-0.5 text-xs">
                      <span className="text-muted-foreground">
                        {isZh
                          ? "Hub / Node 由桌面 App 管理，自动跟随 Hub 发版（一小时内）。"
                          : "The desktop app manages this Hub and its Node: they follow Hub releases on their own, within the hour."}
                      </span>
                      {line ? (
                        <span
                          className={
                            line.tone === "danger"
                              ? "text-rose-600 dark:text-rose-400"
                              : "text-muted-foreground"
                          }
                        >
                          {line.text}
                        </span>
                      ) : null}
                    </div>
                  );
                })() : null}
                {modelUsage.hubUpgradeState?.status === "error" ? (
                  <div className="text-xs text-rose-600 dark:text-rose-400">
                    {isZh
                      ? `Hub 升级失败：${modelUsage.hubUpgradeState.message || "请稍后重试"}`
                      : `Hub upgrade failed: ${modelUsage.hubUpgradeState.message || "Please try again"}`}
                  </div>
                ) : null}
              </SectionCard>
            ) : null}
            <RemoteAccessCard cloudWorkspace={cloudWorkspace} />
            {hubConnected ? (
              <SectionCard
                title={isZh ? "机器与大模型剩余配额" : "Machines & model usage"}
                description={
                  isZh
                    ? "各节点自动上报本机 Claude Code、Codex 与 Antigravity 剩余可用额度。"
                    : "Remaining Claude Code, Codex, and Antigravity quota reported by each node."
                }
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={modelUsage.refreshing}
                    onClick={() => void modelUsage.refresh()}
                    className="shrink-0"
                  >
                    <RefreshCw
                      size={13}
                      className={cn(modelUsage.refreshing && "animate-spin")}
                    />
                    <span>{isZh ? "全部刷新" : "Refresh all"}</span>
                  </Button>
                }
              >
                <MachineModelUsagePanel
                  snapshots={modelUsage.snapshots}
                  loading={modelUsage.loading}
                  refreshing={modelUsage.refreshing}
                  error={modelUsage.error}
                  latestVersion={modelUsage.latestVersion}
                  hubSupportsRemoteUpgrade={modelUsage.hubSupportsRemoteUpgrade}
                  upgradingMachines={modelUsage.upgradingMachines}
                  cliUpgradeStates={modelUsage.cliUpgradeStates}
                  onRefresh={modelUsage.refresh}
                  onUpgradeMachine={modelUsage.upgradeMachine}
                  onUpgradeAgentCli={modelUsage.upgradeAgentCli}
                  locale={isZh ? "zh" : "en"}
                />
              </SectionCard>
            ) : null}
            {hubConnected ? (
              <SectionCard
                icon={<Sparkles size={15} className="shrink-0 text-brand" />}
                title={isZh ? "任务 AI（本机 PM 智能体）" : "Task AI (local PM agent)"}
                description={
                  isZh
                    ? "新建任务开启 AI 完善（支持纯文字或附带截图）时，由本机 PM 智能体在后台自动补全标题、描述、标签与排期。"
                    : "When creating tasks with AI enrich enabled (text-only or with screenshots), your local PM agent drafts the title, description, tags, and dates in the background."
                }
              >
                {(() => {
                  const availableAgents = agents ?? [];
                  const selectedBot =
                    availableAgents.find(
                      (a) => a.id === taskAi.settings.pmBotId,
                    ) ?? null;
                  const selectValue = selectedBot ? selectedBot.id : "__auto__";
                  const selectLabel = selectedBot
                    ? `${selectedBot.name}${selectedBot.engine ? ` (${selectedBot.engine})` : ""}`
                    : isZh
                      ? "自动选择在线本机 CLI（Claude / Codex）"
                      : "Auto-select online local CLI (Claude / Codex)";
                  return (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-foreground">
                          {isZh ? "负责梳理任务的 PM 智能体" : "PM Agent for Task Drafting"}
                        </span>
                        {onCreatePmBot ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={creatingPmBot}
                            onClick={async () => {
                              setCreatingPmBot(true);
                              setPmBotError(null);
                              try {
                                const newId = await onCreatePmBot();
                                if (newId) {
                                  await taskAi.update({ pmBotId: newId });
                                }
                              } catch (err) {
                                setPmBotError(
                                  err instanceof Error
                                    ? err.message
                                    : isZh
                                      ? "创建 PM 智能体失败"
                                      : "Failed to create PM agent",
                                );
                              } finally {
                                setCreatingPmBot(false);
                              }
                            }}
                          >
                            {creatingPmBot ? (
                              <Spinner className="size-3" />
                            ) : (
                              <Plus size={12} />
                            )}
                            <span>
                              {isZh ? "一键创建 PM 智能体" : "Create PM Agent"}
                            </span>
                          </Button>
                        ) : null}
                      </div>
                      <Select
                        value={selectValue}
                        onValueChange={(nextVal) => {
                          if (typeof nextVal !== "string") return;
                          void taskAi.update({
                            pmBotId: nextVal === "__auto__" ? null : nextVal,
                          });
                        }}
                      >
                        <SelectTrigger size="sm" className="w-full">
                          <SelectValue>{selectLabel}</SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          <SelectItem value="__auto__">
                            {isZh
                              ? "自动选择在线本机 CLI（Claude / Codex）"
                              : "Auto-select online local CLI (Claude / Codex)"}
                          </SelectItem>
                          {availableAgents.map((agent) => (
                            <SelectItem key={agent.id} value={agent.id}>
                              {agent.name}
                              {agent.engine ? ` (${agent.engine})` : ""}
                              {agent.role ? ` · ${agent.role.slice(0, 24)}` : ""}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                      <p className="m-0 text-[11px] leading-relaxed text-foreground-muted">
                        {isZh
                          ? "轻量极速模式：结合你的文字描述、可选截图、项目与近期任务标题（不扫描代码库），快速生成结构化标题、描述、标签、排期与重复规则。"
                          : "Fast lightweight mode: uses your text notes, optional screenshots, project, recent titles, and agent roster (without scanning the repo) for quick structured drafting."}
                      </p>
                      {pmBotError ? (
                        <div className="text-xs text-rose-600 dark:text-rose-400">
                          {pmBotError}
                        </div>
                      ) : null}
                    </div>
                  );
                })()}
              </SectionCard>
            ) : null}
            <PrecisionUiUpdateCard />
            <PrecisionDesktopUpdateCard hubManaged={modelUsage.hubVersion?.managed ?? null} />
            <Suspense fallback={null}>
              <PrecisionPairMobileCard />
            </Suspense>
            <Suspense fallback={null}>
              <PrecisionAppearancePanel
                appearance={appearance}
                onAppearanceChange={handleAppearanceChange}
                accent={accent}
                onAccentChange={setAccent}
                terminalDark={terminalDark}
                onTerminalDarkChange={handleTerminalDarkChange}
              />
            </Suspense>
            <SecondBrainSettingsCard isZh={isZh} />
            <OnePasswordSettingsCard isZh={isZh} machines={filesMachines} />
          </>
        }
      />
    ),
  };

  const dossierEditDialog = editingDossierAgent ? (
    <PrecisionAgentEditDialog
      open={Boolean(editingDossierAgent)}
      onOpenChange={(open) => {
        if (!open) setEditingDossierAgent(null);
      }}
      agent={editingDossierAgent}
      agents={agents}
      spaces={unifiedSpaces}
      onSaveProfile={onAgentUpdated}
      onMoveAgentToSpace={onMoveAgentToSpace}
      onSwitchRuntime={onSwitchAgentRuntime}
    />
  ) : null;

  // 问题反馈 (OFF-176): one dialog, opened from the sidebar, ⌘K or an error notice
  const feedbackDialog = (
    <PrecisionFeedbackDialog
      isZh={isZh}
      connection={hubConnected ? resolvedRelay.mode : "offline"}
    />
  );

  const createBotGroupDialog = (
    <CreateBotGroupDialog
      open={createBotGroupOpen}
      onOpenChange={setCreateBotGroupOpen}
      agents={scopedGroupAgents.length > 0 ? scopedGroupAgents : (agents ?? [])}
      spaceId={activeGroupSpaceId}
      onCreated={(created) => {
        setSelectedBotGroupId(created.id);
        navFocusSeqRef.current += 1;
        setFocusNavRequest({ nav: "chat", seq: navFocusSeqRef.current });
      }}
    />
  );

  if (formFactor === "phone" || formFactor === "foldable") {
    return (
      <Suspense fallback={LAZY_PANE_FALLBACK}>
        <PrecisionMobileShell
          dockAccessory={phoneDockAccessory}
          viewportWidth={width}
          viewportHeight={height}
          threads={threads ?? []}
          activeThreadId={activeThreadId ?? null}
          onSelectThread={(record) => onSelectThread?.(record)}
          onNewChat={onNewChat}
          onNewTerminal={onNewTerminal}
          onToggleQuickTerminal={onToggleQuickTerminal}
          onNewTask={onNewTask}
          onNewAgent={onNewAgent}
          onStartAgentThread={onStartAgentSession}
          agents={agents}
          hubLoading={hubLoading}
          listLoading={listLoading}
          spaces={spaces}
          botGroups={botGroups}
          activeBotGroupId={selectedBotGroupId}
          onSelectBotGroup={handleSelectBotGroup}
          onClearBotGroup={handleClearBotGroup}
          onCreateBotGroup={handleOpenCreateBotGroup}
          onPeekThread={onPeekThread}
          threadLiveActivityById={threadLiveActivityById}
          threadForks={threadForks}
          unifiedSpaces={unifiedSpaces}
          orgName={orgName}
          orgNameLoading={orgNameLoading}
          orgLayer={orgLayer}
          orgLogo={orgLogo}
          onRenameOrg={onRenameOrg}
          onUploadOrgLogo={onUploadOrgLogo}
          onRemoveOrgLogo={onRemoveOrgLogo}
          onUploadSpaceLogo={onUploadSpaceLogo}
          onRemoveSpaceLogo={onRemoveSpaceLogo}
          activeSpaceId={ORG_OVERVIEW_SCOPE_ID}
          onCreateSpace={onCreateSpace}
          onMoveAgentToSpace={onMoveAgentToSpace}
          cloudSignedIn={cloudSignedIn}
          onPromoteSpaceToCloud={onPromoteSpaceToCloud}
          cloudTeamMembers={cloudTeamMembers}
          onSelectAgent={onSelectAgent}
          onAdoptThread={onAdoptThread}
          onForkThreadToBot={onForkThreadToBot}
          onBranchThread={onBranchThread}
          onUnnestThread={onUnnestThread}
          onHandoffThread={onHandoffThread}
          onDeleteThread={onDeleteThread}
          onDeleteThreads={onDeleteThreads}
          onRenameThread={onRenameThread}
          onSetAgentGroup={onSetAgentGroup}
          onUpdateBotGroupOrder={onUpdateBotGroupOrder}
          onArchiveAgent={onArchiveAgent}
          archivedAgents={archivedAgents}
          onLoadArchivedAgents={onLoadArchivedAgents}
          onRestoreAgent={onRestoreAgent}
          relay={resolvedRelay}
          onRelayClick={onRelayClick}
          focusNavRequest={focusNavRequest}
          botFatherLaunch={shellBotFatherLaunch}
          {...sharedSlots}
        />
        {dossierEditDialog}
        {createBotGroupDialog}
        {feedbackDialog}
        <ExportedFileDialog isZh={isZh} />
      </Suspense>
    );
  }

  return (
    <>
      <PrecisionDesktopShell
        taskRefStore={taskRefStore}
        threads={threads}
        paletteTasks={cloudTasks}
        activeThreadId={activeThreadId}
        onSelectThread={(record) => {
          setSelectedBotGroupId(null);
          onSelectThread?.(record);
        }}
        onDeleteThread={onDeleteThread}
        onDeleteThreads={onDeleteThreads}
        onRenameThread={onRenameThread}
        onNewChat={onNewChat}
        onNewTerminal={onNewTerminal}
        onToggleQuickTerminal={onToggleQuickTerminal}
        quickTerminalOpen={quickTerminalOpen}
        onNewTask={onNewTask}
        onNewAgent={onNewAgent}
        onStartAgentThread={onStartAgentSession}
        agents={agents}
        hubLoading={hubLoading}
        listLoading={listLoading}
        threadLiveActivityById={threadLiveActivityById}
        threadForks={threadForks}
        spaces={spaces}
        botGroups={botGroups}
        activeBotGroupId={selectedBotGroupId}
        onSelectBotGroup={handleSelectBotGroup}
        onClearBotGroup={handleClearBotGroup}
        onCreateBotGroup={handleOpenCreateBotGroup}
        onPeekThread={onPeekThread}
        unifiedSpaces={unifiedSpaces}
        orgName={orgName}
        orgNameLoading={orgNameLoading}
        orgLayer={orgLayer}
        orgLogo={orgLogo}
        onRenameOrg={onRenameOrg}
        onUploadOrgLogo={onUploadOrgLogo}
        onRemoveOrgLogo={onRemoveOrgLogo}
        onUploadSpaceLogo={onUploadSpaceLogo}
        onRemoveSpaceLogo={onRemoveSpaceLogo}
        activeSpaceId={ORG_OVERVIEW_SCOPE_ID}
        onCreateSpace={onCreateSpace}
        onOpenSpaceMembers={onOpenSpaceMembers}
        hideStageTerminal={true}
        getStageTabCounts={getStageTabCounts}
        onMoveAgentToSpace={onMoveAgentToSpace}
        onSetAgentGroup={onSetAgentGroup}
        cloudSignedIn={cloudSignedIn}
        onPromoteSpaceToCloud={onPromoteSpaceToCloud}
        cloudTeamMembers={cloudTeamMembers}
        onSelectAgent={onSelectAgent}
        onMarkAllAgentsRead={onMarkAllAgentsRead}
        onAdoptThread={onAdoptThread}
        onBranchThread={onBranchThread}
        onUnnestThread={onUnnestThread}
        onUpdateBotGroupOrder={onUpdateBotGroupOrder}
        onHandoffThread={onHandoffThread}
        onArchiveAgent={onArchiveAgent}
        onForkThreadToBot={onForkThreadToBot}
        archivedAgents={archivedAgents}
        onLoadArchivedAgents={onLoadArchivedAgents}
        onRestoreAgent={onRestoreAgent}
        relay={resolvedRelay}
        onRelayClick={onRelayClick}
        chatAside={chatAside}
        sidebarNotice={sidebarNotice}
        onOpenCommandPalette={onOpenCommandPalette}
        focusNavRequest={focusNavRequest}
        botFatherLaunch={shellBotFatherLaunch}
        {...sharedSlots}
      />
      {dossierEditDialog}
      {createBotGroupDialog}
      {feedbackDialog}
      <ExportedFileDialog isZh={isZh} />
    </>
  );
}

export default PrecisionWorkbench;
