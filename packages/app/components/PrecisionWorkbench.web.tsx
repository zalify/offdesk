import React, { useEffect, useState, type ReactNode } from "react";
import type {
  CloudTaskItem,
  CloudTaskList,
  LocalAgentTaskRecord,
} from "@offdesk/shared";
import type { CloudWorkspaceState } from "@/lib/cloudClient";
import type { LocalTaskRefStore } from "@/lib/localTaskRefs";
import { useTheme } from "@/lib/theme";
import {
  PrecisionDesktopShell,
  type PrecisionAgentMember,
  type PrecisionDesktopShellProps,
  type PrecisionRelayStatus,
} from "./PrecisionDesktopShell.web";
import type { DraftInfo } from "@/lib/api";
import { PrecisionAgentDossierPanel } from "./PrecisionAgentDossierPanel.web";
import { PrecisionDocsCanvasWorkspace } from "./PrecisionDocsCanvasWorkspace.web";
import { PrecisionMobileShell } from "./PrecisionMobileShell.web";
import { PrecisionPairMobileCard } from "./PrecisionPairMobileCard.web";
import { PrecisionWorkItemDetail } from "./PrecisionWorkItemDetail.web";
import { LiveCanvasStage } from "./LiveCanvasStage.web";
import { TaskDocStage, type TaskDocData } from "./TaskDocStage.web";
import {
  CloudMultiListView,
  countTasksByList,
  LoggedOutCloudCard,
  mergeLocalTasksWithCloudTasks,
  NoHubDegradedView,
  type TaskListFilter,
} from "./CloudMultiListView.web";
import { MOCK_CLOUD_TASK_LISTS, MOCK_CLOUD_TASKS } from "@/lib/cloudMockData";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  PrecisionFilesView,
  type FilesMachineOption,
  type PinnedFolderItem,
  type PrecisionFileNode,
} from "./PrecisionFilesView.web";
import {
  FoldableWorkbench,
  resolveMobileFormFactor,
} from "./FoldableWorkbench.web";
import { PrecisionAppearancePanel } from "./PrecisionAppearancePanel.web";
import { PrecisionCloudConnectPanel } from "./PrecisionCloudConnectPanel.web";
import { PrecisionRemoteFilePreview } from "./PrecisionRemoteFilePreview.web";

export interface PrecisionWorkbenchProps {
  /** Whether the user is signed in to offdesk.so (or a self-hosted server). */
  cloudSignedIn?: boolean;
  /** Whether a remote or local Hub node is currently connected. */
  hubConnected?: boolean;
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
  /** Called when the user renames a conversation title. */
  onRenameThread?: (record: LocalAgentTaskRecord, nextTitle: string) => void;
  /** Called when the user clicks "+ New chat" in the left sidebar. */
  onNewChat?: () => void;
  /** Called when the user clicks the per-project/worktree `+` button in grouped view. */
  onNewChatInCwd?: (cwd: string) => void;
  /** Called when the user clicks the circular `+` button at the end of the Agents strip. */
  onNewAgent?: () => void;
  /** Slack-style AI Members (Hub TerminalBots). */
  agents?: readonly PrecisionAgentMember[];
  /** Called when the user selects an AI Member in the sidebar. */
  onSelectAgent?: (agent: PrecisionAgentMember) => void;
  /** Called when the user promotes a regular conversation into an AI Member. */
  onAdoptThread?: (record: LocalAgentTaskRecord) => void;
  /** Called when the user archives an AI Member. */
  onArchiveAgent?: (agent: PrecisionAgentMember) => void;
  /** Called when an AI Member's name/role is updated from the Dossier panel. */
  onAgentUpdated?: (agentId: string, patch: { name: string; role: string }) => void;
  /** Optional relay status override for the bottom sidebar pill. */
  relay?: PrecisionRelayStatus;
  /** Called when the user clicks the bottom relay pill. */
  onRelayClick?: () => void;
  /** Optional Cloud task lists override. */
  cloudLists?: CloudTaskList[];
  /** Optional Cloud tasks override. */
  cloudTasks?: CloudTaskItem[];
  /** Called when the user promotes a local `ODK-*` task to a Cloud list. */
  onMoveToCloud?: (task: CloudTaskItem, targetListKey: string) => void;
  /** Called when the user clicks Open/Start Chat on a Cloud or local task. */
  onOpenTaskChat?: (task: CloudTaskItem) => void;
  /** Optional chat column renderer for the split workspace. */
  renderChat?: PrecisionDesktopShellProps["renderChat"];
  /** Optional live terminal renderer for the secondary `Terminal` tab. */
  renderTerminal?: PrecisionDesktopShellProps["renderTerminal"];
  /** Optional command palette trigger (`⌘K`). */
  onOpenCommandPalette?: () => void;
  /** Optional live Cloud workspace controller shared with Settings Cloud Connect panel. */
  cloudWorkspace?: CloudWorkspaceState;
  /** Optional live remote machines list for the Files workspace. */
  filesMachines?: FilesMachineOption[];
  /** Optional live pinned project folders derived from active Hub sessions. */
  filesPinnedFolders?: PinnedFolderItem[];
  /** Optional live remote file trees keyed by machine id. */
  filesTreesByMachine?: Record<string, PrecisionFileNode[]>;
  /** Optional focused remote file to preview directly in the Files stage (e.g. clicked from chat). */
  focusedFileTarget?: { machineId: string; path: string; cwd?: string } | null;
  /** Called when the user returns from the single-file preview to the folder tree. */
  onClearFocusedFile?: () => void;
  /** Optional focused Hub work-item number (e.g. `9` from clicking `#9` in chat). */
  focusedWorkItemNumber?: number | null;
  /** Called when selecting or clearing the focused work-item number in the Task stage. */
  onSelectWorkItemNumber?: (num: number | null) => void;
  /** Optional real Hub task/doc data for the Doc & Task stages. */
  taskDocData?: TaskDocData;
  /** Optional live Hub drafts for the Docs & Canvas workspace. */
  hubDrafts?: readonly DraftInfo[];
  /** Called when drafts are created/updated/deleted in Docs & Canvas. */
  onDraftsChanged?: (drafts: DraftInfo[]) => void;
  /** Optional callback to reference a file path in the active Agent chat. */
  onReferenceFileInChat?: (path: string) => void;
  /** Optional callback to start an Agent session in a specific directory. */
  onStartAgentInFolder?: (machineId: string, folderPath: string) => void;
}

const TERMINAL_DARK_KEY = "offdesk:terminal-always-dark";

function readTerminalDark(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(TERMINAL_DARK_KEY);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}

function useViewportSize(): { width: number; height: number } {
  const [size, setSize] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  }));

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () =>
      setSize({ width: window.innerWidth, height: window.innerHeight });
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
  cloudSignedIn = true,
  hubConnected = true,
  taskRefStore,
  threads,
  activeThreadId,
  onSelectThread,
  onDeleteThread,
  onRenameThread,
  onNewChat,
  onNewChatInCwd,
  onNewAgent,
  agents,
  onSelectAgent,
  onAdoptThread,
  onArchiveAgent,
  onAgentUpdated,
  relay,
  onRelayClick,
  cloudLists,
  cloudTasks,
  onMoveToCloud,
  onOpenTaskChat,
  renderChat,
  renderTerminal,
  onOpenCommandPalette,
  cloudWorkspace,
  filesMachines,
  filesPinnedFolders,
  filesTreesByMachine,
  focusedFileTarget,
  onClearFocusedFile,
  focusedWorkItemNumber,
  onSelectWorkItemNumber,
  taskDocData,
  hubDrafts,
  onDraftsChanged,
  onReferenceFileInChat,
  onStartAgentInFolder,
}: PrecisionWorkbenchProps) {
  const { width, height } = useViewportSize();
  const formFactor = resolveMobileFormFactor(width, height);
  const { theme, resolvedTheme, setTheme, accent, setAccent } = useTheme();
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";
  const [terminalDark, setTerminalDark] = useState<boolean>(readTerminalDark);
  const [selectedTaskListKey, setSelectedTaskListKey] =
    useState<TaskListFilter>("ALL");

  const effectiveTaskLists = cloudLists ?? MOCK_CLOUD_TASK_LISTS;
  const effectiveMergedTasks = mergeLocalTasksWithCloudTasks(
    threads ?? [],
    cloudTasks ?? MOCK_CLOUD_TASKS,
  );
  const taskListCounts = countTasksByList(
    effectiveMergedTasks,
    effectiveTaskLists,
    false,
  );
  const cloudTeamTaskLists = effectiveTaskLists.filter(
    (l) => l.kind === "team",
  );

  const appearance =
    theme === "system" ? "system" : theme === "paper" ? "light" : "dark";

  const handleAppearanceChange = (next: "system" | "light" | "dark") => {
    if (next === "system") setTheme("system");
    else if (next === "light") setTheme("paper");
    else setTheme("graphite");
  };

  const handleTerminalDarkChange = (next: boolean) => {
    setTerminalDark(next);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(TERMINAL_DARK_KEY, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
    }
  };

  const resolvedRelay =
    relay ??
    (hubConnected
      ? { machineName: "Mac Studio", mode: "direct" as const, latencyMs: 12 }
      : { machineName: "Offline", mode: "offline" as const, latencyMs: null });

  const sharedSlots = {
    renderChat,
    renderAgentDossier: ({ agent }: { agent: PrecisionAgentMember }) => (
      <PrecisionAgentDossierPanel
        agent={agent}
        onAgentUpdated={(patch) => onAgentUpdated?.(agent.id, patch)}
      />
    ),
    renderCanvas: ({ activeThread }: { activeThread: LocalAgentTaskRecord | null }) => (
      <LiveCanvasStage
        taskRef={activeThread?.cloudBinding?.cloudRef ?? activeThread?.ref ?? "ODK"}
        version=""
        artboards={[]}
        syncState="idle"
      />
    ),
    renderTaskDoc: ({
      mode,
      activeThread,
      surface,
    }: {
      mode: "doc" | "task";
      activeThread: LocalAgentTaskRecord | null;
      surface?: "stage" | "nav";
    }) =>
      mode === "task" ? (
        <PrecisionWorkItemDetail
          itemNumber={focusedWorkItemNumber}
          botId={
            activeThread
              ? (agents?.find((a) => a.terminalId === activeThread.id)?.id ?? null)
              : null
          }
          onSelectItemNumber={onSelectWorkItemNumber}
        />
      ) : hubConnected ? (
        <PrecisionDocsCanvasWorkspace
          surface={surface ?? "stage"}
          initialDrafts={hubDrafts}
          sourceTerminalId={activeThread?.id ?? null}
          activeTaskRef={
            activeThread?.cloudBinding?.cloudRef ?? activeThread?.ref ?? "ODK"
          }
          onDraftsChanged={onDraftsChanged}
          onReferenceDocInChat={onReferenceFileInChat}
        />
      ) : (
        <TaskDocStage task={taskDocData} />
      ),
    renderFiles: (opts: {
      activeThread: LocalAgentTaskRecord | null;
      surface: "stage" | "nav";
    }) =>
      hubConnected ? (
        opts.surface === "stage" && focusedFileTarget ? (
          <PrecisionRemoteFilePreview
            machineId={focusedFileTarget.machineId}
            path={focusedFileTarget.path}
            cwd={focusedFileTarget.cwd}
            onBackToTree={() => onClearFocusedFile?.()}
            onReferenceInChat={onReferenceFileInChat}
          />
        ) : (
          <PrecisionFilesView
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
      ),
    renderTerminal:
      renderTerminal ??
      (() =>
        hubConnected ? (
          <div className="h-full p-4 font-mono text-xs text-foreground-muted">
            Terminal view
          </div>
        ) : (
          <NoHubDegradedView />
        )),
    renderMultiList: ({
      onOpenThread,
    }: {
      activeThread: LocalAgentTaskRecord | null;
      onOpenThread: (threadId: string) => void;
    }) =>
      cloudSignedIn ? (
        <CloudMultiListView
          lists={cloudLists}
          tasks={cloudTasks}
          localRecords={threads}
          selectedListKey={selectedTaskListKey}
          onSelectListKey={setSelectedTaskListKey}
          onMoveToCloud={onMoveToCloud}
          onOpenChat={(task) => {
            onOpenTaskChat?.(task);
            onOpenThread(task.id);
          }}
        />
      ) : (
        <LoggedOutCloudCard />
      ),
    renderTasksSidebar: () => (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <div className="px-2.5 pb-1 font-sans text-xs font-medium text-foreground-muted">
            {isZh ? "任务清单" : "Task Lists"}
          </div>
          <button
            type="button"
            onClick={() => setSelectedTaskListKey("ALL")}
            className={cn(
              "box-border flex min-h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left font-sans text-[13px] transition-all duration-150",
              selectedTaskListKey === "ALL"
                ? "border-border-outline bg-surface font-medium text-foreground shadow-sm"
                : "border-transparent bg-transparent text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground",
            )}
          >
            <span className="truncate">{t("tasks.all")}</span>
            <span className="shrink-0 font-mono text-[11px] text-foreground-muted">
              {taskListCounts.ALL ?? 0}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSelectedTaskListKey("ODK")}
            className={cn(
              "box-border flex min-h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left font-sans text-[13px] transition-all duration-150",
              selectedTaskListKey === "ODK"
                ? "border-border-outline bg-surface font-medium text-foreground shadow-sm"
                : "border-transparent bg-transparent text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground",
            )}
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span className="shrink-0 font-mono text-[11px] text-foreground-muted">
                ODK
              </span>
              <span className="truncate">{t("tasks.personalLocal")}</span>
            </span>
            <span className="shrink-0 font-mono text-[11px] text-foreground-muted">
              {taskListCounts.ODK ?? 0}
            </span>
          </button>
        </div>

        {cloudTeamTaskLists.length > 0 ? (
          <div className="flex flex-col gap-0.5">
            <div className="px-2.5 pb-1 font-sans text-[11px] font-medium text-foreground-muted">
              {isZh ? "云端团队清单" : "Cloud Team Lists"}
            </div>
            {cloudTeamTaskLists.map((list) => {
              const active = selectedTaskListKey === list.key;
              return (
                <button
                  key={list.id}
                  type="button"
                  onClick={() => setSelectedTaskListKey(list.key)}
                  className={cn(
                    "box-border flex min-h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left font-sans text-[13px] transition-all duration-150",
                    active
                      ? "border-border-outline bg-surface font-medium text-foreground shadow-sm"
                      : "border-transparent bg-transparent text-foreground-muted hover:bg-surface-hover/60 hover:text-foreground",
                  )}
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5">
                    <span
                      className={cn(
                        "shrink-0 font-mono text-[11px]",
                        active ? "text-brand" : "text-foreground-muted",
                      )}
                    >
                      {list.key}
                    </span>
                    <span className="truncate">{list.name}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-foreground-muted">
                    {taskListCounts[list.key] ?? 0}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
    ),
    renderSettings: () => (
      <div className="flex h-full min-h-0 w-full flex-col bg-background-secondary">
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-border-outline bg-background-secondary px-5">
          <h1 className="m-0 font-sans text-sm font-semibold text-foreground">
            {isZh ? "设置" : "Settings"}
          </h1>
          <span className="font-mono text-xs text-foreground-muted">
            {resolvedRelay.machineName}
          </span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex w-full max-w-[820px] flex-col gap-5 p-4 sm:gap-6 sm:p-6">
            {onRelayClick ? (
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-border-outline bg-surface px-4 py-3.5 shadow-sm">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-[13.5px] font-semibold text-foreground">
                    {resolvedRelay.mode === "direct"
                      ? "Hub · WLAN / 局域网直连"
                      : resolvedRelay.mode === "encrypted"
                        ? "Hub · 云端加密中继 (Relay)"
                        : "Hub · 未连接"}
                  </span>
                  <span className="truncate text-xs text-foreground-muted">
                    {resolvedRelay.machineName}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onRelayClick}
                  className="inline-flex h-8 shrink-0 cursor-pointer items-center rounded-lg border border-border-outline bg-background px-3 text-xs font-medium text-foreground shadow-xs transition-colors hover:bg-surface-hover/60"
                >
                  切换线路
                </button>
              </div>
            ) : null}
            <PrecisionPairMobileCard />
            <PrecisionAppearancePanel
              appearance={appearance}
              onAppearanceChange={handleAppearanceChange}
              accent={accent}
              onAccentChange={setAccent}
              terminalDark={terminalDark}
              onTerminalDarkChange={handleTerminalDarkChange}
            />
            <PrecisionCloudConnectPanel workspace={cloudWorkspace} />
          </div>
        </div>
      </div>
    ),
  };

  if (formFactor === "phone" || formFactor === "foldable") {
    return (
      <PrecisionMobileShell
        viewportWidth={width}
        viewportHeight={height}
        threads={threads ?? []}
        activeThreadId={activeThreadId ?? null}
        onSelectThread={(record) => onSelectThread?.(record)}
        onNewChat={onNewChat}
        onNewChatInCwd={onNewChatInCwd}
        onNewAgent={onNewAgent}
        agents={agents}
        onSelectAgent={onSelectAgent}
        relay={resolvedRelay}
        onRelayClick={onRelayClick}
        {...sharedSlots}
      />
    );
  }

  return (
    <PrecisionDesktopShell
      taskRefStore={taskRefStore}
      threads={threads}
      activeThreadId={activeThreadId}
      onSelectThread={onSelectThread}
      onDeleteThread={onDeleteThread}
      onRenameThread={onRenameThread}
      onNewChat={onNewChat}
      onNewChatInCwd={onNewChatInCwd}
      onNewAgent={onNewAgent}
      agents={agents}
      onSelectAgent={onSelectAgent}
      onAdoptThread={onAdoptThread}
      onArchiveAgent={onArchiveAgent}
      relay={resolvedRelay}
      onRelayClick={onRelayClick}
      resolvedTheme={resolvedTheme}
      onToggleTheme={() =>
        setTheme(resolvedTheme === "dark" ? "paper" : "graphite")
      }
      accent={accent}
      onSelectAccent={setAccent}
      onOpenCommandPalette={onOpenCommandPalette}
      {...sharedSlots}
    />
  );
}

export default PrecisionWorkbench;
