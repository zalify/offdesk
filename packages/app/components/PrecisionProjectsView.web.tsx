import React, { useEffect, useMemo, useRef, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import {
  ChartNoAxesColumn,
  ClipboardList,
  Folder,
  FileText,
  MessageSquare,
  Pencil,
  Settings,
  Plus,
  Sparkles,
  SquareCheckBig,
  SquarePen,
  UserRound,
  UserRoundPlus,
  UsersRound,
} from "lucide-react";
import type { CloudTaskItem, LocalAgentTaskRecord } from "@offdesk/shared";
import {
  Button,
  DetailBar,
  DetailBarButton,
  DetailBarMenu,
  DetailBody,
  DetailStep,
  DetailTabs,
  DetailTitle,
  ListAvatar,
  ListBody,
  ListDetailPage,
  ListEmpty,
  ListHeader,
  ListHeaderAction,
  ListRow,
  ListRows,
  ListSection,
  ListState,
  MenuItem,
} from "@/components/odk-ui";
import type { DraftInfo } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { formatThreadActivityAge } from "@/lib/precisionThreadGrouping";
import { PERSONAL_PROJECT_ID, type Project } from "@/lib/projects";
import { odkQueryClient } from "@/lib/queryClient";
import { listSpaceMembers, type SpaceMemberInfo } from "@/lib/spaceMembersApi";
import { isTaskEnded } from "@/lib/taskStatus";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { AgentPortrait } from "./AgentPortrait.web";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import { agentStateLabel } from "./PrecisionAgentPage.web";
import { ProjectAgentAccessSection } from "./PrecisionMemberAgentAccess.web";
import {
  countAgentWork,
  PrecisionAgentList,
  type AgentRowHandlers,
} from "./PrecisionAgentList.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { TaskStatusIcon } from "./PrecisionTaskListParts.web";
import { PrecisionNewProjectForm, type NewProjectInput } from "./PrecisionNewProjectForm.web";
import { WorkspaceSquareLogo } from "./PrecisionWorkspaceLogo.web";

type ProjectTab = "chats" | "tasks" | "outputs" | "members";

/** How many of a project's tasks and outputs its page lists before it sends on to their own page. */
/** The page's width from which 成员 and 资料 stand beside the rest. */
const ABOUT_BESIDE = 1040;
/** Under this width a project's name is said once, in the bar. */
const NAME_IN_BAR = 640;

const PREVIEW_ROWS = 12;

export interface PrecisionProjectsViewProps {
  projects: readonly Project[];
  /** Tasks that are not ended, in every list. */
  openTaskCount: number;
  /** The project open beside the list. */
  openProjectId: string | null;
  onOpenProject: (projectId: string | null) => void;
  /** 全部成员 is open beside the list. */
  rosterOpen?: boolean;
  onOpenRoster?: (open: boolean) => void;
  /** The page of the AI employee picked among the members; `onCloseAgent` leads back to them. */
  agentPage?: React.ReactNode;
  onOpenAgent?: (agent: PrecisionAgentMember) => void;
  onCloseAgent?: () => void;
  onNewAgent?: () => void;
  /** 运营看板, in place of the roster. */
  onOpenOps?: () => void;
  /** BotFather Studio, in place of the roster (pinned entry + conversational create). */
  onOpenBotFather?: (opts?: {
    targetBotId?: string | null;
    mode?: "debug" | "tidy" | "create" | "ruminate";
    handoffContext?: string[];
  }) => void;
  botfatherActive?: boolean;
  botfatherBadgeCount?: number;
  /** What can be done with an AI employee from its row in the roster. */
  agentActions?: AgentRowHandlers;
  archivedAgents?: readonly PrecisionAgentMember[];
  /** A project's people and its invites. */
  onOpenProjectPeople?: (space: { id: string; name: string }) => void;
  drafts?: readonly DraftInfo[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  /** The tasks page, on one list or on all of them (`null`). */
  onShowTasks: (listId: string | null) => void;
  onOpenTask: (task: CloudTaskItem) => void;
  onOpenThread: (threadId: string) => void;
  onOpenAgentChat?: (agent: PrecisionAgentMember) => void;
  onOpenOutput?: (draft: DraftInfo) => void;
  onNewChat?: () => void;
  onNewTask?: () => void;
  onCreateProject?: (input: NewProjectInput) => Promise<{ id: string } | void> | void;
  /** Folders used lately, to pick a new project's from. */
  projectFolders?: readonly string[];
  /** The computer a new project's new AI employee starts on. */
  newAgentMachineId?: string | null;
  /** The box at the top of a project's page: what is said there starts a conversation in it. */
  renderComposer?: (project: { id: string; name: string; spaceId: string | null }) => React.ReactNode;
  /** The folder a project's conversations start in. */
  folderOf?: (spaceId: string) => string | null;
  /** Signed in to Offdesk Cloud: a new project's people are invited by email. */
  cloudSignedIn?: boolean;
  /** A project's logo. */
  onEditProject?: (spaceId: string) => void;
  /** The settings of the project that is open. */
  onOpenProjectSettings?: () => void;
}

function projectName(project: Project, isZh: boolean): string {
  return project.space ? project.name : isZh ? "个人" : "Personal";
}

function ProjectPicture({ project, size }: { project: Project; size: "sm" | "md" }) {
  if (!project.space) {
    return (
      <ListAvatar plain size={size}>
        <UserRound />
      </ListAvatar>
    );
  }
  return (
    <ListAvatar size={size}>
      <WorkspaceSquareLogo
        kind="space"
        name={project.space.name}
        logo={project.space.logo}
        color={project.space.color}
        initial
        className="size-full rounded-none text-sub"
      />
    </ListAvatar>
  );
}

/** Under a project's name: what is going on in it, the most pressing first. */
function projectLine(
  project: Project,
  isZh: boolean,
): { text: string; tone: "live" | "attention" | "default" } {
  const parts: string[] = [];
  if (project.waiting > 0) parts.push(isZh ? `${project.waiting} 个等你确认` : `${project.waiting} need you`);
  if (project.working > 0) parts.push(isZh ? `${project.working} 个在工作` : `${project.working} working`);
  if (project.openTaskCount > 0) {
    parts.push(
      isZh
        ? `${project.openTaskCount} 个任务`
        : `${project.openTaskCount} ${project.openTaskCount === 1 ? "task" : "tasks"}`,
    );
  }
  if (parts.length === 0) {
    return { text: isZh ? "没有待办" : "Nothing to do", tone: "default" };
  }
  return {
    text: parts.join(" · "),
    tone: project.waiting > 0 ? "attention" : project.working > 0 ? "live" : "default",
  };
}

/**
 * 项目: every Space as a project, with the tasks of all of them on top. A project's page puts
 * its chats, tasks, outputs and members (people and AI employees) in one place; tasks open on
 * the tasks page, which leads back here.
 */
export function PrecisionProjectsView({
  projects,
  openTaskCount,
  openProjectId,
  onOpenProject,
  rosterOpen = false,
  onOpenRoster,
  agentPage,
  onOpenAgent,
  onCloseAgent,
  onNewAgent,
  onOpenOps,
  onOpenBotFather,
  botfatherActive = false,
  botfatherBadgeCount,
  agentActions,
  archivedAgents,
  onOpenProjectPeople,
  drafts = [],
  threadLiveActivityById,
  onShowTasks,
  onOpenTask,
  onOpenThread,
  onOpenAgentChat,
  onOpenOutput,
  onNewChat,
  onNewTask,
  onCreateProject,
  projectFolders = [],
  newAgentMachineId = null,
  cloudSignedIn = false,
  renderComposer,
  folderOf,
  onEditProject,
  onOpenProjectSettings,
}: PrecisionProjectsViewProps) {
  const isZh = useI18n().locale === "zh-CN";
  const [query, setQuery] = useState("");
  const [naming, setNaming] = useState(false);
  // Kept here: an AI employee's page takes the project's place, and going back shows the same tab
  const [tabOf, setTabOf] = useState<{ projectId: string; tab: ProjectTab } | null>(null);
  const now = Date.now();
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? projects.filter((p) => projectName(p, isZh).toLowerCase().includes(needle))
    : // The personal one only once there is something in it
      projects.filter((p) => p.space || p.threads.length > 0 || p.openTaskCount > 0);
  const open = projects.find((p) => p.id === openProjectId) ?? null;
  const title = isZh ? "项目" : "Projects";
  const agentCount = projects.reduce((n, p) => n + p.agents.length, 0);

  return (
    <>
      <ListDetailPage
        label={title}
        testId="projects-view"
        placeholder={isZh ? "选一个项目，在这里看它的对话、任务和产出" : "Pick a project to see its chats, tasks and outputs"}
        onCloseDetail={() => (rosterOpen ? onOpenRoster?.(false) : onOpenProject(null))}
        detail={
          agentPage && onCloseAgent && (open || rosterOpen) ? (
            <DetailStep onBack={onCloseAgent}>{agentPage}</DetailStep>
          ) : rosterOpen ? (
            <Roster
              projects={projects}
              threadLiveActivityById={threadLiveActivityById}
              onOpenAgent={onOpenAgent}
              onNewAgent={onNewAgent}
              onOpenOps={onOpenOps}
              onOpenBotFather={onOpenBotFather}
              botfatherActive={botfatherActive}
              botfatherBadgeCount={botfatherBadgeCount}
              agentActions={agentActions}
              archivedAgents={archivedAgents}
            />
          ) : open ? (
            <ProjectPage
              key={open.id}
              project={open}
              tab={tabOf?.projectId === open.id ? tabOf.tab : "chats"}
              setTab={(tab) => setTabOf({ projectId: open.id, tab })}
              drafts={drafts}
              threadLiveActivityById={threadLiveActivityById}
              onShowTasks={onShowTasks}
              onOpenTask={onOpenTask}
              onOpenThread={onOpenThread}
              onOpenAgentChat={onOpenAgentChat}
              onOpenAgent={onOpenAgent}
              onOpenProjectPeople={onOpenProjectPeople}
              onEditProject={onEditProject}
              onOpenProjectSettings={onOpenProjectSettings}
              onOpenOutput={onOpenOutput}
              onNewChat={onNewChat}
              onNewTask={onNewTask}
              renderComposer={renderComposer}
              folderOf={folderOf}
            />
          ) : null
        }
        list={
          <>
            <ListHeader
              testId="projects"
              title={title}
              search={{
                label: isZh ? "搜索项目" : "Search projects",
                query,
                onQueryChange: setQuery,
              }}
            >
              {onCreateProject ? (
                <ListHeaderAction
                  label={isZh ? "新建项目" : "New project"}
                  data-testid="projects-new"
                  onClick={() => setNaming(true)}
                >
                  <Plus />
                </ListHeaderAction>
              ) : null}
            </ListHeader>
            <ListBody testId="projects-list">
              {needle ? null : (
                <ListRows testId="projects-shortcuts">
                  <ListRow
                    testId="projects-all-tasks"
                    picture={
                      <ListAvatar plain>
                        <SquareCheckBig />
                      </ListAvatar>
                    }
                    title={isZh ? "全部任务" : "All tasks"}
                    meta={
                      openTaskCount > 0
                        ? isZh
                          ? `${openTaskCount} 个待办`
                          : `${openTaskCount} to do`
                        : isZh
                          ? "没有待办"
                          : "Nothing to do"
                    }
                    onOpen={() => onShowTasks(null)}
                  />
                  {onOpenRoster ? (
                    <ListRow
                      testId="projects-all-members"
                      picture={
                        <ListAvatar plain>
                          <UsersRound />
                        </ListAvatar>
                      }
                      title={isZh ? "全部成员" : "All members"}
                      meta={
                        isZh
                          ? `${agentCount} 个 AI 员工`
                          : `${agentCount} AI ${agentCount === 1 ? "employee" : "employees"}`
                      }
                      active={rosterOpen}
                      onOpen={() => onOpenRoster(true)}
                    />
                  ) : null}
                </ListRows>
              )}
              {shown.length === 0 ? (
                <ListEmpty testId="projects-empty">
                  {needle
                    ? isZh
                      ? "没有叫这个名字的项目"
                      : "No project by that name"
                    : isZh
                      ? "还没有项目。一个项目放一件持续在做的事：它的对话、任务、产出和成员。"
                      : "No projects yet. A project holds one ongoing piece of work: its chats, tasks, outputs and members."}
                </ListEmpty>
              ) : (
                <ListRows testId="projects-rows">
                  {shown.map((project) => {
                    const line = projectLine(project, isZh);
                    return (
                      <ListRow
                        key={project.id}
                        testId={`project-row-${project.id}`}
                        picture={<ProjectPicture project={project} size="md" />}
                        title={projectName(project, isZh)}
                        time={formatThreadActivityAge(project.lastActiveAt, now, isZh) ?? undefined}
                        meta={line.text}
                        metaTone={line.tone}
                        active={!rosterOpen && project.id === openProjectId}
                        onOpen={() => onOpenProject(project.id)}
                      />
                    );
                  })}
                </ListRows>
              )}
            </ListBody>
          </>
        }
      />
      {onCreateProject ? (
        <PrecisionNewProjectForm
          open={naming}
          onClose={() => setNaming(false)}
          agents={projects.flatMap((p) => p.agents)}
          projectNameOf={(agent) => {
            const home = projects.find((p) => p.agents.some((a) => a.id === agent.id));
            return home ? projectName(home, isZh) : isZh ? "个人" : "Personal";
          }}
          folders={projectFolders}
          machineId={newAgentMachineId}
          cloud={cloudSignedIn}
          canLink={Boolean(onOpenProjectPeople)}
          onCreate={onCreateProject}
          onCreated={(project, then) => {
            onOpenProject(project.id);
            if (then.link) onOpenProjectPeople?.(project);
          }}
        />
      ) : null}
    </>
  );
}

function ProjectPage({
  project,
  tab,
  setTab,
  drafts,
  threadLiveActivityById,
  onShowTasks,
  onOpenTask,
  onOpenThread,
  onOpenAgentChat,
  onOpenAgent,
  onOpenProjectPeople,
  onEditProject,
  onOpenProjectSettings,
  onOpenOutput,
  onNewChat,
  onNewTask,
  renderComposer,
  folderOf,
}: {
  project: Project;
  tab: ProjectTab;
  setTab: (next: ProjectTab) => void;
  drafts: readonly DraftInfo[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
} & Pick<
  PrecisionProjectsViewProps,
  | "onShowTasks"
  | "onOpenTask"
  | "onOpenThread"
  | "onOpenAgentChat"
  | "onOpenAgent"
  | "onOpenProjectPeople"
  | "onEditProject"
  | "onOpenProjectSettings"
  | "onOpenOutput"
  | "onNewChat"
  | "onNewTask"
  | "renderComposer"
  | "folderOf"
>) {
  const isZh = useI18n().locale === "zh-CN";
  const now = Date.now();
  const name = projectName(project, isZh);
  const spaceId = project.space?.localSpaceId ?? null;

  // The people in it: only a Space that is shared has any besides its owner
  const people = useQuery(
    {
      queryKey: ["space-members", spaceId],
      queryFn: () => listSpaceMembers(spaceId!),
      enabled: Boolean(spaceId),
      staleTime: 60_000,
      retry: false,
    },
    odkQueryClient,
  );
  // An older Hub answers something else: then only the AI employees are listed
  const humans: SpaceMemberInfo[] =
    people.data?.owner && Array.isArray(people.data.members)
      ? [people.data.owner, ...people.data.members]
      : [];

  const outputs = useMemo(
    () =>
      drafts
        .filter((draft) => !draft.archived && (draft.space_id ?? null) === spaceId)
        .sort((a, b) => b.updated_at - a.updated_at),
    [drafts, spaceId],
  );
  const openTasks = project.tasks.filter((task) => !isTaskEnded(task.status));
  const agentByThread = useMemo(() => {
    const map = new Map<string, PrecisionAgentMember>();
    for (const agent of project.agents) {
      for (const id of [agent.terminalId, agent.structuredSessionId, ...(agent.sessionIds ?? [])]) {
        if (id) map.set(id, agent);
      }
    }
    return map;
  }, [project.agents]);

  const threadRow = (thread: LocalAgentTaskRecord) => {
    const live = threadLiveActivityById?.get(thread.id);
    const agent = agentByThread.get(thread.id);
    const waits = live?.state === "waiting";
    const works = live?.state === "working";
    return (
      <ListRow
        key={thread.id}
        testId={`project-chat-${thread.id}`}
        picture={
          agent ? (
            <ListAvatar size="sm" working={works}>
              <AgentPortrait agent={agent} />
            </ListAvatar>
          ) : (
            <ListAvatar plain size="sm" working={works}>
              <MessageSquare />
            </ListAvatar>
          )
        }
        title={cleanConversationTitle(thread.title) || thread.ref}
        time={works ? undefined : (formatThreadActivityAge(thread.updatedAt, now, isZh) ?? undefined)}
        working={works ? (isZh ? "工作中" : "Working") : undefined}
        meta={
          [agent?.name, waits || works ? live?.summary : null].filter(Boolean).join(" · ") ||
          undefined
        }
        metaTone={waits ? "attention" : works ? "live" : "default"}
        onOpen={() => onOpenThread(thread.id)}
      />
    );
  };

  const active = project.threads.filter((t) => {
    const state = threadLiveActivityById?.get(t.id)?.state;
    return state === "working" || state === "waiting";
  });
  const rest = project.threads.filter((t) => !active.includes(t));
  const members = project.agents.length + humans.length;
  const folder = spaceId ? (folderOf?.(spaceId)?.trim() ?? "") : "";
  const composer = renderComposer?.({ id: project.id, name, spaceId });
  // With room beside it, who is in the project and what it works on stand in a column of their own
  // On a narrow one its name stands in the bar alone, and the tabs are as wide as the lists
  const [width, setWidth] = useState<number | null>(null);
  const wide = width !== null && width >= ABOUT_BESIDE;
  const narrow = width !== null && width < NAME_IN_BAR;
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = pageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const shownTab: ProjectTab = wide && tab === "members" ? "chats" : tab;

  const about = (
    <>
            {humans.length > 0 ? (
              <ListSection testId="project-people" label={isZh ? "人" : "People"} count={humans.length}>
                {humans.map((person) => (
                  <ListRow
                    key={person.user_id}
                    testId={`project-person-${person.user_id}`}
                    picture={<ListAvatar size="sm" text={person.display_name} />}
                    title={person.display_name}
                    trailing={
                      <ListState>
                        {person.role === "owner" ? (isZh ? "所有者" : "Owner") : isZh ? "成员" : "Member"}
                      </ListState>
                    }
                  />
                ))}
              </ListSection>
            ) : null}
            <ProjectAgentAccessSection project={project} />
            <ListSection
              testId="project-agents"
              label={isZh ? "AI 员工" : "AI employees"}
              count={project.agents.length}
              empty={isZh ? "这个项目里还没有 AI 员工" : "No AI employees in this project yet"}
            >
              {project.agents.map((agent) => {
                const working = countAgentWork(agent, threadLiveActivityById);
                const state = agentStateLabel(agent, working, isZh);
                return (
                  <ListRow
                    key={agent.id}
                    testId={`project-agent-${agent.id}`}
                    picture={
                      <ListAvatar size="sm" working={working > 0}>
                        <AgentPortrait agent={agent} />
                      </ListAvatar>
                    }
                    title={agent.name}
                    meta={agent.role?.trim() || undefined}
                    trailing={<ListState tone={state.tone}>{state.text}</ListState>}
                    onOpen={
                      onOpenAgent
                        ? () => onOpenAgent(agent)
                        : onOpenAgentChat
                          ? () => onOpenAgentChat(agent)
                          : undefined
                    }
                  />
                );
              })}
            </ListSection>
      {folder ? (
        <ListSection testId="project-materials" label={isZh ? "资料" : "Materials"}>
          <ListRow
            testId="project-folder"
            icon={<Folder />}
            title={folder.split("/").filter(Boolean).slice(-1)[0] ?? folder}
            meta={folder}
          />
        </ListSection>
      ) : null}
    </>
  );

  return (
    <>
      <DetailBar
        actions={
          onNewChat && !composer ? (
            <DetailBarButton primary data-testid="project-new-chat" onClick={onNewChat}>
              <SquarePen />
              {isZh ? "新对话" : "New chat"}
            </DetailBarButton>
          ) : undefined
        }
        menu={
          onNewTask || project.space ? (
            <DetailBarMenu testId="project-more">
              {onNewTask ? (
                <MenuItem onClick={onNewTask} data-testid="project-new-task">
                  <ClipboardList />
                  {isZh ? "新建任务" : "New task"}
                </MenuItem>
              ) : null}
              {onOpenProjectPeople && spaceId ? (
                <MenuItem
                  onClick={() => onOpenProjectPeople({ id: spaceId, name })}
                  data-testid="project-invite"
                >
                  <UserRoundPlus />
                  {isZh ? "成员和邀请" : "Members and invites"}
                </MenuItem>
              ) : null}
              {onEditProject && project.space ? (
                <MenuItem
                  onClick={() => onEditProject(project.space!.id)}
                  data-testid="project-edit"
                >
                  <Pencil />
                  {isZh ? "更换图标" : "Change logo"}
                </MenuItem>
              ) : null}
              {onOpenProjectSettings && project.space ? (
                <MenuItem onClick={onOpenProjectSettings} data-testid="project-settings">
                  <Settings />
                  {isZh ? "项目设置" : "Project settings"}
                </MenuItem>
              ) : null}
            </DetailBarMenu>
          ) : undefined
        }
      >
        <DetailTitle
          testId="project-title"
          value={name}
          picture={narrow ? <ProjectPicture project={project} size="sm" /> : undefined}
        />
      </DetailBar>
      <div ref={pageRef} className="flex min-h-0 flex-1">
      <DetailBody lists className="gap-4">
        {narrow ? null : (
          <div className="mx-2 flex items-center gap-3" data-testid="project-hero">
            <ProjectPicture project={project} size="md" />
            <div className="min-w-0">
              <h2 className="truncate text-page font-semibold text-foreground">{name}</h2>
              <p className="truncate text-sub text-muted-foreground">
                {projectLine(project, isZh).text}
              </p>
            </div>
          </div>
        )}
        {composer}
        {/* In line with the sections under it */}
        <div className="mx-2">
        <DetailTabs<ProjectTab>
          label={isZh ? "项目里的内容" : "In this project"}
          testId="project-tab"
          fill={narrow}
          value={shownTab}
          onChange={setTab}
          items={[
            { id: "chats", label: isZh ? "对话" : "Chats", count: project.threads.length },
            { id: "tasks", label: isZh ? "任务" : "Tasks", count: project.openTaskCount },
            { id: "outputs", label: isZh ? "产出" : "Outputs", count: outputs.length },
            ...(wide
              ? []
              : [{ id: "members" as const, label: isZh ? "成员" : "Members", count: members }]),
          ]}
        />
        </div>

        {shownTab === "chats" ? (
          project.threads.length === 0 ? (
            <ListEmpty testId="project-chats-empty">
              {isZh ? "这个项目还没有对话" : "No chats in this project yet"}
            </ListEmpty>
          ) : (
            <>
              {active.length > 0 ? (
                <ListSection
                  testId="project-chats-active"
                  label={isZh ? "进行中" : "In progress"}
                  count={active.length}
                >
                  {active.map(threadRow)}
                </ListSection>
              ) : null}
              {rest.length > 0 ? (
                <ListSection
                  testId="project-chats-recent"
                  label={isZh ? "最近" : "Recent"}
                  count={rest.length}
                >
                  {rest.map(threadRow)}
                </ListSection>
              ) : null}
            </>
          )
        ) : null}

        {shownTab === "tasks" ? (
          <ListSection
            testId="project-tasks"
            label={isZh ? "待办" : "To do"}
            count={project.openTaskCount}
            empty={isZh ? "没有待办的任务" : "No tasks to do"}
            action={
              <Button
                variant="ghost"
                size="xs"
                data-testid="project-tasks-all"
                onClick={() => onShowTasks(project.listId)}
              >
                {isZh ? "在任务页打开" : "Open in Tasks"}
              </Button>
            }
          >
            {openTasks.slice(0, PREVIEW_ROWS).map((task) => (
              <ListRow
                key={task.id}
                testId={`project-task-${task.ref}`}
                icon={<TaskStatusIcon status={task.status} />}
                title={task.title}
                meta={[task.ref, task.agentName ?? task.assigneeName].filter(Boolean).join(" · ")}
                onOpen={() => onOpenTask(task)}
              />
            ))}
          </ListSection>
        ) : null}

        {shownTab === "outputs" ? (
          <ListSection
            testId="project-outputs"
            label={isZh ? "最近的产出" : "Recent outputs"}
            count={outputs.length}
            empty={isZh ? "这个项目还没有产出" : "No outputs in this project yet"}
          >
            {outputs.slice(0, PREVIEW_ROWS).map((draft) => (
              <ListRow
                key={draft.id}
                testId={`project-output-${draft.id}`}
                icon={<FileText />}
                title={draft.title || (isZh ? "未命名" : "Untitled")}
                time={formatThreadActivityAge(draft.updated_at, now, isZh) ?? undefined}
                onOpen={onOpenOutput ? () => onOpenOutput(draft) : undefined}
              />
            ))}
          </ListSection>
        ) : null}

        {shownTab === "members" ? about : null}
      </DetailBody>
      {wide ? (
        <aside
          data-testid="project-about"
          className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto overscroll-contain border-l border-border px-2 py-5"
        >
          {about}
        </aside>
      ) : null}
      </div>
    </>
  );
}

/**
 * 全部成员: the people and the AI employees of every project in one place. The AI employees
 * are the same list as ever (their actions, the archived ones), in sections by project.
 */
function Roster({
  projects,
  threadLiveActivityById,
  onOpenAgent,
  onNewAgent,
  onOpenOps,
  onOpenBotFather,
  botfatherActive = false,
  botfatherBadgeCount,
  agentActions,
  archivedAgents,
}: {
  projects: readonly Project[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  onOpenAgent?: (agent: PrecisionAgentMember) => void;
  onNewAgent?: () => void;
  onOpenOps?: () => void;
  onOpenBotFather?: (opts?: {
    targetBotId?: string | null;
    mode?: "debug" | "tidy" | "create" | "ruminate";
    handoffContext?: string[];
  }) => void;
  botfatherActive?: boolean;
  botfatherBadgeCount?: number;
  agentActions?: AgentRowHandlers;
  archivedAgents?: readonly PrecisionAgentMember[];
}) {
  const isZh = useI18n().locale === "zh-CN";
  const shared = projects.filter((p) => p.space?.localSpaceId);
  const answers = useQueries(
    {
      queries: shared.map((project) => ({
        queryKey: ["space-members", project.space!.localSpaceId],
        queryFn: () => listSpaceMembers(project.space!.localSpaceId!),
        staleTime: 60_000,
        retry: false,
      })),
    },
    odkQueryClient,
  );
  // One row a person, with every project they are in
  const people = new Map<string, { person: SpaceMemberInfo; in: string[]; owner: boolean }>();
  answers.forEach((answer, index) => {
    const data = answer.data;
    if (!data?.owner || !Array.isArray(data.members)) return;
    for (const person of [data.owner, ...data.members]) {
      const entry = people.get(person.user_id) ?? { person, in: [], owner: false };
      entry.in.push(shared[index].name);
      entry.owner = entry.owner || person.role === "owner";
      people.set(person.user_id, entry);
    }
  });
  const humans = [...people.values()];
  // A section a project: the list groups by `group`, so each one is named after its project
  const employees = useMemo(
    () =>
      projects.flatMap((project) =>
        project.agents.map((agent) => ({ ...agent, group: projectName(project, isZh) })),
      ),
    [isZh, projects],
  );
  const order = useMemo(() => projects.map((p) => projectName(p, isZh)), [isZh, projects]);

  return (
    <>
      <DetailBar
        actions={
          onNewAgent ? (
            <DetailBarButton primary data-testid="roster-new-agent" onClick={onNewAgent}>
              <Plus />
              {isZh ? "新建 AI 员工" : "New AI employee"}
            </DetailBarButton>
          ) : undefined
        }
        menu={
          onOpenOps || onOpenBotFather ? (
            <DetailBarMenu testId="roster-more">
              {onOpenBotFather ? (
                <MenuItem
                  onClick={() => onOpenBotFather({ mode: "create" })}
                  data-testid="roster-draft-botfather"
                >
                  <Sparkles />
                  {isZh ? "✨ 对话式起草 (@botfather)" : "✨ Draft with @botfather"}
                </MenuItem>
              ) : null}
              {onOpenOps ? (
                <MenuItem onClick={onOpenOps} data-testid="agents-ops">
                  <ChartNoAxesColumn />
                  {isZh ? "运营看板" : "Ops"}
                </MenuItem>
              ) : null}
            </DetailBarMenu>
          ) : undefined
        }
      >
        <DetailTitle
          testId="roster-title"
          value={isZh ? "全部成员" : "All members"}
          meta={
            isZh
              ? [humans.length ? `${humans.length} 个人` : null, `${employees.length} 个 AI 员工`]
                  .filter(Boolean)
                  .join(" · ")
              : [
                  humans.length ? `${humans.length} ${humans.length === 1 ? "person" : "people"}` : null,
                  `${employees.length} AI ${employees.length === 1 ? "employee" : "employees"}`,
                ]
                  .filter(Boolean)
                  .join(" · ")
          }
        />
      </DetailBar>
      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        {humans.length > 0 ? (
          <div className="shrink-0 pt-2">
            <ListSection testId="roster-people" label={isZh ? "人" : "People"} count={humans.length}>
              {humans.map(({ person, in: names, owner }) => (
                <ListRow
                  key={person.user_id}
                  testId={`roster-person-${person.user_id}`}
                  picture={<ListAvatar size="sm" text={person.display_name} />}
                  title={person.display_name}
                  meta={names.join(isZh ? "、" : ", ")}
                  trailing={
                    <ListState>{owner ? (isZh ? "所有者" : "Owner") : isZh ? "成员" : "Member"}</ListState>
                  }
                />
              ))}
            </ListSection>
          </div>
        ) : null}
        <PrecisionAgentList
          {...agentActions}
          agents={employees}
          archivedAgents={archivedAgents}
          groupOrder={order}
          threadLiveActivityById={threadLiveActivityById}
          onSelectAgent={(agent) => onOpenAgent?.(agent)}
          onNewAgent={onNewAgent}
          onDraftAgentWithBotFather={
            onOpenBotFather ? () => onOpenBotFather({ mode: "create" }) : undefined
          }
          botfather={
            onOpenBotFather
              ? {
                  active: botfatherActive,
                  onOpen: () => onOpenBotFather(),
                  badgeCount: botfatherBadgeCount,
                }
              : undefined
          }
        />
      </div>
    </>
  );
}
