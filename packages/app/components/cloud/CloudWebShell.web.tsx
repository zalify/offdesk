import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  Archive,
  ArrowLeft,
  BarChart3,
  Bell,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Circle,
  CircleX,
  ExternalLink,
  FileText,
  FolderKanban,
  KeyRound,
  Laptop,
  LogOut,
  Moon,
  MoreHorizontal,
  Palette,
  Plug,
  Plus,
  RefreshCw,
  Settings,
  Shapes,
  Sun,
  Tag,
  User,
  UserPlus,
  Users,
} from "lucide-react";
import {
  createCloudWebClient,
  type CloudAuthConfig,
  type CloudBridgeDevice,
  type CloudNeedsYouItem,
  type CloudWebMe,
  type CloudWebTask,
  type CloudWebTeam,
} from "@/lib/cloudWebApi";
import {
  isPublicCloudWebRoute,
  isSettingsCloudWebRoute,
  matchCloudWebRoute,
} from "@/lib/cloudWebRouter";
import { handleCloudWebMarkdownClick } from "@/lib/cloudDeepLinks";
import { renderSafeMarkdownHtml } from "@/lib/precisionChatMarkdown";
import { useI18n } from "@/lib/i18n";
import { createTaskWithNotice } from "@/lib/taskCreateNotice";
import { useTheme } from "@/lib/theme";
import {
  describeTaskStatusError,
  isTaskEnded,
  taskStatusLabel,
  type TaskCancelScope,
} from "@/lib/taskStatus";
import type { NoticeAction } from "@/lib/workspaceToast";
import { BootScreen } from "@/components/BootScreen.web";
import { TaskCancelMenuItems } from "@/components/TaskCancelMenuItems.web";
import { CloudWebAuthScreen } from "./CloudWebAuthScreen.web";
import {
  CloudWebForgotPasswordView,
  CloudWebOAuthConsentView,
  CloudWebResetPasswordView,
  CloudWebTeamInviteView,
} from "./CloudWebAuthFlows.web";
import {
  CloudWebSharedCanvasView,
  CloudWebSharedDocView,
} from "./CloudWebSharedViews.web";
import { CloudWebDownloadView } from "./CloudWebDownloadView.web";
import {
  CloudWebAccountView,
  CloudWebApiKeysView,
  CloudWebInvitesView,
  CloudWebMcpView,
  CloudWebNotificationsView,
} from "./CloudWebSettingsViews.web";
import {
  CloudWebOrgPeopleView,
  CloudWebOrgSettingsView,
  CloudWebTeamMembersView,
  CloudWebTeamSettingsView,
} from "./CloudWebOrgViews.web";
import {
  CloudWebConnectView,
  CloudWebDocDetailView,
  CloudWebTopicDetailView,
  CloudWebTopicsView,
} from "./CloudWebCollabViews.web";
import {
  CloudWebActivityLogView,
  CloudWebArchiveView,
  CloudWebReportsView,
  CloudWebTagsView,
} from "./CloudWebWorkspaceExtras.web";
import {
  CloudWebAgentDetailView,
  CloudWebDesignSystemDetailView,
  CloudWebDesignSystemsView,
} from "./CloudWebSpecialtyViews.web";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CardFrame,
  CardFrameDescription,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  EmptyDescription,
  EmptyHeader,
  EmptyState,
  EmptyTitle,
  IconButton,
  FormName,
  FormPage,
  FormText,
  Input,
  Logo,
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
  NavRow,
  Popover,
  MenuPopoverPopup,
  PopoverTrigger,
  Separator,
  StatusDot,
  UnstyledAction,
  HtmlContent,
} from "@/components/odk-ui";
import { createSharedBotsApi } from "@/lib/sharedBotsCloudApi";
import { showsOrgLayer } from "@/lib/orgLayer";
import { CloudWebSharedPageView } from "./CloudWebSharedPageView.web";
import { CloudWebSharedBotView, CloudWebSharedBotsSection } from "./CloudWebSharedBotViews.web";

type CloudNavView = "needs-you" | "tasks" | "docs" | "computers";

function resolveOptionLabel(opt: string | { id?: string; label: string }): string {
  return typeof opt === "string" ? opt : opt.label;
}

export function CloudWebShell() {
  const { locale, setLocalePreference } = useI18n();
  const { resolvedTheme, setTheme } = useTheme();
  const isZh = locale === "zh-CN";

  const client = useMemo(() => createCloudWebClient(), []);
  const sharedBotsApi = useMemo(() => createSharedBotsApi(client.apiOrigin), [client]);

  const [loc, setLoc] = useState(() => ({
    pathname: typeof window !== "undefined" ? window.location.pathname : "/",
    search: typeof window !== "undefined" ? window.location.search : "",
  }));

  useEffect(() => {
    const onPop = () => {
      setLoc({ pathname: window.location.pathname, search: window.location.search });
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const navigate = useCallback((path: string) => {
    if (typeof window === "undefined") return;
    window.history.pushState({}, "", path);
    const parsed = new URL(path, window.location.origin);
    setLoc({ pathname: parsed.pathname, search: parsed.search });
  }, []);

  const route = useMemo(() => matchCloudWebRoute(loc.pathname, loc.search), [loc.pathname, loc.search]);
  const isPublicRoute = isPublicCloudWebRoute(route);
  const isSettingsRoute = isSettingsCloudWebRoute(route);

  const [booting, setBooting] = useState(!isPublicRoute);
  const [me, setMe] = useState<CloudWebMe | null>(null);
  const [authConfig, setAuthConfig] = useState<CloudAuthConfig>({ providers: [], email: true });

  const [activeNav, setActiveNav] = useState<CloudNavView>("tasks");
  const [teams, setTeams] = useState<CloudWebTeam[]>([]);
  const [activeTeamId, setActiveTeamId] = useState<string | null>(null);
  const [tasks, setTasks] = useState<CloudWebTask[]>([]);
  const [docs, setDocs] = useState<CloudWebTask[]>([]);
  const [needsYou, setNeedsYou] = useState<CloudNeedsYouItem[]>([]);
  const [bridges, setBridges] = useState<CloudBridgeDevice[]>([]);

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [showCanceled, setShowCanceled] = useState(false);

  const [spaceSwitcherOpen, setSpaceSwitcherOpen] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [createDialogKind, setCreateDialogKind] = useState<"task" | "doc" | null>(null);
  const [dialogTitle, setDialogTitle] = useState("");
  const [dialogBody, setDialogBody] = useState("");
  const [dialogBusy, setDialogBusy] = useState(false);
  // Up here with the other hooks: below the early returns (signed out, no access yet) it
  // ran only on some renders, and getting access crashed the page (React error 310).
  /** Left with the way back: what was typed is there again the next time. */
  const leftCreateKind = useRef<"task" | "doc" | null>(null);

  const initialAuthMode = useMemo<"sign-in" | "sign-up">(() => {
    if (typeof window !== "undefined" && window.location.pathname === "/sign-up") {
      return "sign-up";
    }
    return "sign-in";
  }, []);

  const uniqueOrgs = useMemo(() => {
    const seen = new Map<string, { id: string; name: string; slug: string }>();
    for (const t of teams) {
      if (t.org?.slug && !seen.has(t.org.slug)) {
        seen.set(t.org.slug, t.org);
      }
    }
    return Array.from(seen.values());
  }, [teams]);
  // 组织 only for someone in two or more orgs: with one, nothing names the org
  const orgLayer = showsOrgLayer(uniqueOrgs.length);

  const loadWorkspaceData = useCallback(
    async (teamId: string | null) => {
      setRefreshing(true);
      try {
        const [teamList, taskList, docList, needsList, bridgeList] = await Promise.all([
          client.listTeams().catch(() => [] as CloudWebTeam[]),
          client.listTasks(teamId).catch(() => [] as CloudWebTask[]),
          client.listDocs(teamId).catch(() => [] as CloudWebTask[]),
          client.listNeedsYou().catch(() => [] as CloudNeedsYouItem[]),
          client.listBridges().catch(() => [] as CloudBridgeDevice[]),
        ]);
        setTeams(teamList);
        setTasks(taskList.filter((item) => item.kind !== "doc"));
        setDocs(docList);
        setNeedsYou(needsList);
        setBridges(bridgeList);
      } finally {
        setRefreshing(false);
      }
    },
    [client],
  );

  const bootstrap = useCallback(async () => {
    setBooting(true);
    try {
      const [session, cfg] = await Promise.all([
        client.getMe().catch(() => null),
        client.getAuthConfig().catch(() => ({ providers: [], email: true })),
      ]);
      setMe(session);
      setAuthConfig(cfg);
      if (session && (session.accountId || session.account?.id)) {
        await loadWorkspaceData(activeTeamId);
      }
    } finally {
      setBooting(false);
    }
  }, [activeTeamId, client, loadWorkspaceData]);

  useEffect(() => {
    if (isPublicRoute) {
      setBooting(false);
      return;
    }
    void bootstrap();
  }, [bootstrap, isPublicRoute]);

  useEffect(() => {
    if (!me || (!me.accountId && !me.account?.id)) return;
    void loadWorkspaceData(activeTeamId);
  }, [activeTeamId, loadWorkspaceData, me]);

  const handleSignOut = async () => {
    await client.signOut().catch(() => undefined);
    setMe(null);
    setTasks([]);
    setDocs([]);
    setNeedsYou([]);
    setTeams([]);
  };

  // A new task leaves the user on the page they are on; the toast leads to it (OFF-213)
  const createTaskInBackground = async (
    input: { title: string; description?: string },
    failureAction?: NoticeAction,
  ) => {
    // With none picked the panel shows the first task, which the new one would become
    setSelectedTaskId((cur) => cur ?? tasks[0]?.id ?? null);
    const created = await createTaskWithNotice({
      title: input.title,
      isZh,
      create: () => client.createTask({ ...input, teamId: activeTeamId }),
      onView: (task) => {
        setSelectedTaskId(task.id);
        setActiveNav("tasks");
        navigate("/");
      },
      failureAction,
    });
    setTasks((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title) return;
    setNewTaskTitle("");
    try {
      await createTaskInBackground({ title });
    } catch {
      // The toast has said why; give the text back unless something new is being typed
      setNewTaskTitle((cur) => cur || title);
    }
  };

  const handleDialogCreate = async () => {
    const title = dialogTitle.trim();
    if (!title || !createDialogKind || dialogBusy) return;
    if (createDialogKind === "task") {
      const body = dialogBody;
      setCreateDialogKind(null);
      try {
        await createTaskInBackground(
          { title, description: body.trim() || undefined },
          {
            label: isZh ? "重新打开" : "Reopen",
            run: () => {
              setDialogTitle(title);
              setDialogBody(body);
              setCreateDialogKind("task");
            },
          },
        );
      } catch {
        // The toast has said why, and reopens the dialog as it was filled in
      }
      return;
    }
    setDialogBusy(true);
    try {
      const created = await client.createTask({
        title,
        description: dialogBody.trim() || undefined,
        teamId: activeTeamId,
        kind: createDialogKind,
      });
      setDialogTitle("");
      setDialogBody("");
      setCreateDialogKind(null);
      setDocs((prev) => [created, ...prev]);
      setSelectedDocId(created.id);
      setActiveNav("docs");
      if (route.kind !== "workspace") navigate("/");
    } finally {
      setDialogBusy(false);
    }
  };

  const handleSetTaskStatus = async (task: CloudWebTask, status: string, cancelScope?: TaskCancelScope) => {
    setTaskError(null);
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status } : t)));
    try {
      await client.updateTask({ id: task.id, status, cancelScope });
      // A repeating task's next one appears or goes along with it
      if (task.recurrence) void loadWorkspaceData(activeTeamId);
    } catch (err) {
      setTaskError(describeTaskStatusError(err, isZh, "cloud"));
      void loadWorkspaceData(activeTeamId);
    }
  };

  // One tap on the circle completes a task, or reopens one that has ended
  const handleToggleTaskDone = (task: CloudWebTask) =>
    handleSetTaskStatus(task, isTaskEnded(task.status) ? "not-started" : "done");

  const handleSwitchSpace = useCallback(
    (teamId: string | null) => {
      setActiveTeamId(teamId);
      setSpaceSwitcherOpen(false);
      void client
        .setActiveTeam(teamId)
        .catch(() => undefined)
        .then(() => loadWorkspaceData(teamId));
      if (route.kind !== "workspace") navigate("/");
    },
    [client, loadWorkspaceData, navigate, route.kind],
  );

  const handleAnswerNeedsYou = async (
    item: CloudNeedsYouItem,
    action: { optionId?: string; label?: string; approve?: boolean },
  ) => {
    const key = item.id;
    setAnsweringId(key);
    try {
      if (item.source === "agent-review" && item.runId) {
        await client.reviewRun(item.runId, { approve: true });
      } else if (item.source === "hub" && item.runId) {
        if (action.optionId) {
          await client.answerHubRun(item.runId, { optionId: action.optionId });
        } else if (typeof action.approve === "boolean") {
          await client.answerHubRun(item.runId, { approve: action.approve });
        } else if (action.label) {
          await client.answerHubRun(item.runId, { text: action.label });
        }
      } else {
        const reqId = item.requestId ?? item.id;
        await client.answerRequest(reqId, {
          optionId: action.optionId,
          text: action.label,
        });
      }
      setNeedsYou((prev) => prev.filter((x) => x.id !== key));
    } finally {
      setAnsweringId(null);
    }
  };

  /* ---- Public standalone routes ---- */
  if (route.kind === "shared-doc") {
    return <CloudWebSharedDocView client={client} token={route.token} onNavigate={navigate} />;
  }
  if (route.kind === "shared-canvas") {
    return <CloudWebSharedCanvasView client={client} token={route.token} onNavigate={navigate} />;
  }
  if (route.kind === "shared-page") {
    return <CloudWebSharedPageView client={client} token={route.token} onNavigate={navigate} />;
  }
  if (route.kind === "download") {
    return <CloudWebDownloadView client={client} onNavigate={navigate} />;
  }
  if (route.kind === "download-android") {
    return <CloudWebDownloadView client={client} androidOnly onNavigate={navigate} />;
  }
  if (route.kind === "forgot-password") {
    return <CloudWebForgotPasswordView client={client} onNavigate={navigate} />;
  }
  if (route.kind === "reset-password") {
    return (
      <CloudWebResetPasswordView
        client={client}
        token={route.token}
        urlError={route.error}
        onNavigate={navigate}
      />
    );
  }

  if (booting) {
    return <BootScreen step="signin" />;
  }

  if (route.kind === "oauth-consent") {
    return (
      <CloudWebOAuthConsentView
        client={client}
        me={me}
        clientId={route.clientId}
        scopes={route.scopes}
        onNavigate={navigate}
      />
    );
  }

  if (route.kind === "team-invite") {
    return (
      <CloudWebTeamInviteView
        client={client}
        me={me}
        inviteId={route.id}
        onNavigate={navigate}
        onAccepted={bootstrap}
        onSignOut={handleSignOut}
      />
    );
  }

  const hasCloudAccess = Boolean(me && (me.accountId || me.account?.id));
  if (!me || !hasCloudAccess || route.kind === "sign-in" || route.kind === "sign-up") {
    const authInitialMode = route.kind === "sign-up" ? "sign-up" : initialAuthMode;
    const authNext = route.kind === "sign-in" || route.kind === "sign-up" ? route.next : "/";
    return (
      <CloudWebAuthScreen
        client={client}
        authConfig={authConfig}
        signedInMe={me}
        initialMode={authInitialMode}
        nextPath={authNext}
        onNavigate={navigate}
        onAuthenticated={async (dest) => {
          await bootstrap();
          if (dest && dest !== "/") {
            navigate(dest);
          } else if (route.kind === "sign-in" || route.kind === "sign-up") {
            navigate("/");
          }
        }}
        onSignOut={handleSignOut}
      />
    );
  }

  if (route.kind === "connect") {
    return (
      <CloudWebConnectView
        client={client}
        me={me}
        code={route.code}
        onNavigate={navigate}
        onConnected={bootstrap}
      />
    );
  }

  /* ---- Signed-in Precision-aligned shell ---- */
  const selectedTask = tasks.find((t) => t.id === selectedTaskId) ?? tasks[0] ?? null;
  const canceledTasks = tasks.filter((t) => t.status === "canceled");

  const renderTaskRow = (task: CloudWebTask) => {
    const done = task.status === "done";
    const canceled = task.status === "canceled";
    const active = selectedTask?.id === task.id;
    return (
      <div
        key={task.id}
        className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 ${active ? "bg-muted/70" : ""}`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <IconButton
            aria-label={canceled
                ? isZh ? "重新打开" : "Reopen"
                : done
                  ? isZh ? "标为未完成" : "Mark open"
                  : isZh ? "标为已完成" : "Mark done"}
            size="icon-xs"
            onClick={() => void handleToggleTaskDone(task)}
          >
            {canceled ? (
              <CircleX className="size-4 text-muted-foreground" />
            ) : done ? (
              <CheckCircle2 className="size-4 text-emerald-600" />
            ) : (
              <Circle className="size-4 text-muted-foreground" />
            )}
          </IconButton>
          <Button
            variant="ghost"
            size="sm"
            className="h-auto sm:h-auto min-w-0 flex-1 justify-start overflow-hidden px-1 py-0 text-left font-normal"
            onClick={() => {
              if (typeof window !== "undefined" && window.innerWidth < 1024) {
                navigate(`/p/${encodeURIComponent(task.ref || task.id)}`);
              } else {
                setSelectedTaskId(task.id);
              }
            }}
          >
            {task.ref && (
              <span className="mr-2 shrink-0 font-mono text-xs text-muted-foreground">
                {task.ref}
              </span>
            )}
            <span className={`min-w-0 flex-1 truncate text-sm ${done || canceled ? "line-through text-muted-foreground" : "text-foreground"}`}>
              {task.title}
            </span>
          </Button>
        </div>
        <Badge variant={done ? "success" : "secondary"} size="sm" className="shrink-0">
          {taskStatusLabel(task.status, isZh)}
        </Badge>
        <Menu>
          <MenuTrigger
            render={
              <IconButton aria-label={isZh ? "更多操作" : "More actions"} size="icon-xs" variant="ghost" className="shrink-0" />
            }
          >
            <MoreHorizontal className="size-4" />
          </MenuTrigger>
          <MenuPopup align="end">
            <TaskCancelMenuItems
              canceled={canceled}
              repeats={Boolean(task.recurrence)}
              isZh={isZh}
              onCancel={(scope) => void handleSetTaskStatus(task, "canceled", scope)}
              onReopen={() => void handleSetTaskStatus(task, "not-started")}
            />
          </MenuPopup>
        </Menu>
      </div>
    );
  };
  const selectedDoc = docs.find((d) => d.id === selectedDocId) ?? docs[0] ?? null;
  const activeTeam = teams.find((t) => t.id === activeTeamId) ?? null;
  const routeTeam =
    route.kind === "team-members" ||
    route.kind === "team-settings" ||
    route.kind === "design-systems" ||
    route.kind === "design-system-detail"
      ? teams.find(
          (t) =>
            (t.org?.slug?.toLowerCase() === route.org || !t.org) &&
            (t.handle?.toLowerCase() === route.team || t.slug.toLowerCase() === route.team),
        ) ?? null
      : null;
  const settingsTeam = routeTeam ?? activeTeam ?? teams[0] ?? null;
  const activeTeamName =
    activeTeamId === null
      ? isZh
        ? "个人空间"
        : "Personal"
      : activeTeam?.name ?? "Space";

  const isWorkspaceRoute = route.kind === "workspace";
  const activeScopeBase = activeTeam?.org?.slug
    ? `/${activeTeam.org.slug}/${activeTeam.handle ?? activeTeam.slug}`
    : "/me";
  const activeOrgSlug = activeTeam?.org?.slug ?? uniqueOrgs[0]?.slug ?? null;

  const openWorkspaceNav = (next: CloudNavView) => {
    setActiveNav(next);
    if (!isWorkspaceRoute) navigate("/");
  };

  const openCreateDialog = (kind: "task" | "doc") => {
    if (leftCreateKind.current !== kind) {
      setDialogTitle("");
      setDialogBody("");
    }
    leftCreateKind.current = null;
    setCreateDialogKind(kind);
  };

  const createLabel = dialogBusy ? (isZh ? "创建中…" : "Creating…") : isZh ? "创建" : "Create";

  const headerTitle = (() => {
    switch (route.kind) {
      case "account":
        return isZh ? "账号设置" : "Account";
      case "invites":
        return isZh ? "邀请好友" : "Invite friends";
      case "notifications":
        return isZh ? "通知与时区" : "Notifications";
      case "mcp":
        return isZh ? "连接 AI 代理（MCP）" : "Connect AI agents (MCP)";
      case "api-keys":
        return isZh ? "API 密钥" : "API keys";
      case "org-people":
        return isZh ? "组织成员" : "Organization people";
      case "org-settings":
        return isZh ? "组织设置" : "Organization settings";
      case "team-members":
        return isZh ? "Space 成员" : "Space members";
      case "team-settings":
        return isZh ? "Space 设置" : "Space settings";
      case "design-systems":
      case "design-system-detail":
        return isZh ? "设计系统" : "Design systems";
      case "agent-detail":
        return isZh ? "AI 队友" : "AI teammate";
      case "shared-bot":
        return isZh ? "共享 Bot" : "Shared Bot";
      case "activity-log":
        return isZh ? "动态日志" : "Activity log";
      case "doc-detail":
        return route.ref;
      case "topics":
        return isZh ? "跨空间主题" : "Topics";
      case "topic-detail":
        return isZh ? "主题详情" : "Topic";
      case "reports":
        return isZh ? "进展简报" : "Reports";
      case "tags":
        return isZh ? "标签管理" : "Tags";
      case "archive":
        return isZh ? "归档任务" : "Archive";
      default:
        return activeNav === "needs-you"
          ? isZh
            ? "待你处理"
            : "Needs you"
          : activeNav === "tasks"
            ? `${activeTeamName} · ${isZh ? "任务" : "Tasks"}`
            : activeNav === "docs"
              ? `${activeTeamName} · ${isZh ? "文档与画布" : "Docs"}`
              : isZh
                ? "电脑与 AI"
                : "Computers";
    }
  })();

  const spaceSwitcherTrigger = (
    <Popover open={spaceSwitcherOpen} onOpenChange={setSpaceSwitcherOpen}>
      <PopoverTrigger
        render={
          <UnstyledAction className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-muted/70" />
        }
      >
        <Logo size={22} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-semibold leading-tight text-foreground">
            {activeTeamName}
          </div>
          <div className="truncate text-[11px] leading-tight text-muted-foreground">
            {(orgLayer && activeTeam?.org?.name) || "Offdesk Cloud"}
          </div>
        </div>
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <MenuPopoverPopup side="bottom" align="start" sideOffset={6} className="w-60">
        <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
          {isZh ? "切换工作空间" : "Switch Space"}
        </div>
        <UnstyledAction
          className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-foreground transition-colors hover:bg-muted/70"
          onClick={() => handleSwitchSpace(null)}
        >
          <span className="truncate font-medium">{isZh ? "个人空间" : "Personal"}</span>
          {activeTeamId === null && <Check className="size-3.5 shrink-0 text-foreground" />}
        </UnstyledAction>
        {teams.map((team) => (
          <UnstyledAction
            key={team.id}
            className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-foreground transition-colors hover:bg-muted/70"
            onClick={() => handleSwitchSpace(team.id)}
          >
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">{team.name}</div>
              {orgLayer && team.org?.name && (
                <div className="truncate text-[11px] text-muted-foreground">{team.org.name}</div>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {team.key && <span className="font-mono text-[10px] text-muted-foreground">{team.key}</span>}
              {activeTeamId === team.id && <Check className="size-3.5 shrink-0 text-foreground" />}
            </div>
          </UnstyledAction>
        ))}
        {orgLayer && (
          <>
            <Separator className="my-1.5" />
            <div className="px-2 py-1 text-[11px] font-medium text-muted-foreground">
              {isZh ? "组织管理" : "Organizations"}
            </div>
            {uniqueOrgs.map((org) => (
              <UnstyledAction
                key={org.id}
                className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
                onClick={() => {
                  setSpaceSwitcherOpen(false);
                  navigate(`/${org.slug}/people`);
                }}
              >
                <span className="truncate">{org.name} · {isZh ? "成员与设置" : "People & settings"}</span>
                <Settings className="size-3.5 shrink-0" />
              </UnstyledAction>
            ))}
          </>
        )}
      </MenuPopoverPopup>
    </Popover>
  );

  /* ---- Precision-aligned 236px Desktop Sidebar ---- */
  const desktopSidebar = isSettingsRoute ? (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-13 items-center gap-2 border-b border-border px-3">
        <Button
          variant="ghost"
          size="sm"
          className="w-full justify-start gap-2 px-2 text-[13px]"
          onClick={() => navigate("/")}
        >
          <ArrowLeft className="size-4" />
          {isZh ? "返回工作台" : "Back to workspace"}
        </Button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3">
        <div className="space-y-0.5">
          <div className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground">
            {isZh ? "账号与偏好" : "Account"}
          </div>
          <NavRow active={route.kind === "account"} leading={<User className="size-4" />} onClick={() => navigate("/account")}>
            {isZh ? "账号设置" : "Profile & account"}
          </NavRow>
          <NavRow active={route.kind === "invites"} leading={<UserPlus className="size-4" />} onClick={() => navigate("/invites")}>
            {isZh ? "邀请好友" : "Invite friends"}
          </NavRow>
          <NavRow active={route.kind === "notifications"} leading={<Bell className="size-4" />} onClick={() => navigate("/settings/notifications")}>
            {isZh ? "通知与时区" : "Notifications"}
          </NavRow>
        </div>

        <div className="space-y-0.5">
          <div className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground">
            {isZh ? "开发者与集成" : "Integrations"}
          </div>
          <NavRow active={route.kind === "mcp"} leading={<Plug className="size-4" />} onClick={() => navigate("/settings/agents")}>
            {isZh ? "连接 AI (MCP)" : "Connect AI (MCP)"}
          </NavRow>
          <NavRow active={route.kind === "api-keys"} leading={<KeyRound className="size-4" />} onClick={() => navigate("/settings/api-keys")}>
            {isZh ? "API 密钥" : "API keys"}
          </NavRow>
        </div>

        {orgLayer && (
          <div className="space-y-0.5">
            <div className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground">
              {isZh ? "组织管理" : "Organization"}
            </div>
            {uniqueOrgs.map((org) => (
              <React.Fragment key={org.id}>
                <NavRow
                  active={route.kind === "org-people" && route.org === org.slug.toLowerCase()}
                  leading={<Users className="size-4" />}
                  onClick={() => navigate(`/${org.slug}/people`)}
                >
                  {org.name} · {isZh ? "成员" : "People"}
                </NavRow>
                <NavRow
                  active={route.kind === "org-settings" && route.org === org.slug.toLowerCase()}
                  leading={<Settings className="size-4" />}
                  onClick={() => navigate(`/${org.slug}/settings`)}
                >
                  {org.name} · {isZh ? "设置" : "Settings"}
                </NavRow>
              </React.Fragment>
            ))}
          </div>
        )}

        {settingsTeam?.org?.slug && (
          <div className="space-y-0.5">
            <div className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground">
              {settingsTeam.name}
            </div>
            <NavRow
              active={route.kind === "team-members"}
              leading={<Users className="size-4" />}
              onClick={() => navigate(`/${settingsTeam.org!.slug}/${settingsTeam.handle ?? settingsTeam.slug}/members`)}
            >
              {isZh ? "Space 成员" : "Members"}
            </NavRow>
            <NavRow
              active={route.kind === "team-settings"}
              leading={<Settings className="size-4" />}
              onClick={() => navigate(`/${settingsTeam.org!.slug}/${settingsTeam.handle ?? settingsTeam.slug}/settings`)}
            >
              {isZh ? "Space 设置" : "General"}
            </NavRow>
            <NavRow
              active={route.kind === "design-systems" || route.kind === "design-system-detail"}
              leading={<Palette className="size-4" />}
              onClick={() => navigate(`/${settingsTeam.org!.slug}/${settingsTeam.handle ?? settingsTeam.slug}/design-systems`)}
            >
              {isZh ? "设计系统" : "Design systems"}
            </NavRow>
          </div>
        )}
      </div>

      <div className="border-t border-border p-2.5">
        <NavRow leading={<LogOut className="size-4" />} onClick={() => void handleSignOut()}>
          {isZh ? "退出登录" : "Sign out"}
        </NavRow>
      </div>
    </div>
  ) : (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Top Space Switcher — matches PrecisionSidebar */}
      <div className="flex h-13 items-center gap-1 border-b border-border px-2.5">
        {spaceSwitcherTrigger}
        <IconButton
          aria-label={isZh ? "刷新" : "Refresh"}
          size="icon-xs"
          onClick={() => void loadWorkspaceData(activeTeamId)}
        >
          <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
        </IconButton>
      </div>

      <div className="flex flex-1 flex-col gap-3 overflow-y-auto px-2.5 py-3">
        {/* Persistent Split Create Button — matches PrecisionSidebar */}
        <div className="flex w-full shrink-0 items-stretch">
          <Button
            variant="primary"
            size="sm"
            className="h-8 min-w-0 flex-1 justify-center gap-1.5 rounded-r-none px-2.5 text-[13px] font-medium"
            onClick={() => openCreateDialog(activeNav === "docs" ? "doc" : "task")}
          >
            <Plus className="size-3.5 shrink-0" />
            <span className="truncate">
              {activeNav === "docs" ? (isZh ? "新建文档" : "New Doc") : isZh ? "新建任务" : "New Task"}
            </span>
          </Button>
          <Menu open={createMenuOpen} onOpenChange={setCreateMenuOpen}>
            <MenuTrigger
              render={
                <IconButton
                  variant="primary"
                  size="icon-sm"
                  aria-label={isZh ? "更多新建选项" : "More create options"}
                  className="h-8 w-8 shrink-0 rounded-l-none border-l border-primary-foreground/20"
                />
              }
            >
              <ChevronDown className={`size-3.5 transition-transform duration-150 ${createMenuOpen ? "rotate-180" : ""}`} />
            </MenuTrigger>
            <MenuPopup side="right" align="start" sideOffset={6} className="w-48">
              <MenuItem onClick={() => openCreateDialog("task")}>
                <CheckSquare className="size-3.5" />
                <span>{isZh ? "新建任务" : "New Task"}</span>
              </MenuItem>
              <MenuItem onClick={() => openCreateDialog("doc")}>
                <FileText className="size-3.5" />
                <span>{isZh ? "新建文档" : "New Doc"}</span>
              </MenuItem>
              {activeOrgSlug && (
                <MenuItem onClick={() => navigate(`/${activeOrgSlug}/topics`)}>
                  <FolderKanban className="size-3.5" />
                  <span>{isZh ? "跨空间主题" : "Topics"}</span>
                </MenuItem>
              )}
            </MenuPopup>
          </Menu>
        </div>

        {/* Clean 5-item primary nav — matches PrecisionSidebar */}
        <nav className="flex shrink-0 flex-col gap-0.5" aria-label="Workspace">
          <NavRow
            active={isWorkspaceRoute && activeNav === "needs-you"}
            leading={<Bell className="size-4" />}
            trailing={needsYou.length > 0 ? <Badge variant="warning" size="sm">{needsYou.length}</Badge> : undefined}
            onClick={() => openWorkspaceNav("needs-you")}
          >
            {isZh ? "待你处理" : "Needs you"}
          </NavRow>
          <NavRow
            active={isWorkspaceRoute && activeNav === "tasks"}
            leading={<CheckSquare className="size-4" />}
            trailing={
              tasks.length > canceledTasks.length ? (
                <Badge variant="secondary" size="sm">{tasks.length - canceledTasks.length}</Badge>
              ) : undefined
            }
            onClick={() => openWorkspaceNav("tasks")}
          >
            {isZh ? "任务" : "Tasks"}
          </NavRow>
          <NavRow
            active={isWorkspaceRoute && activeNav === "docs"}
            leading={<Shapes className="size-4" />}
            trailing={docs.length > 0 ? <Badge variant="secondary" size="sm">{docs.length}</Badge> : undefined}
            onClick={() => openWorkspaceNav("docs")}
          >
            {isZh ? "文档与画布" : "Docs"}
          </NavRow>
          <NavRow
            active={(isWorkspaceRoute && activeNav === "computers") || route.kind === "agent-detail" || route.kind === "shared-bot"}
            leading={<Laptop className="size-4" />}
            trailing={bridges.filter((b) => b.online).length > 0 ? <StatusDot tone="ok" size="xs" /> : undefined}
            onClick={() => openWorkspaceNav("computers")}
          >
            {isZh ? "电脑与 AI" : "Computers"}
          </NavRow>
          <NavRow
            active={route.kind === "activity-log"}
            leading={<Activity className="size-4" />}
            onClick={() => navigate("/activity-log")}
          >
            {isZh ? "动态" : "Activity"}
          </NavRow>
        </nav>

        <Separator />

        {/* Contextual Space shortcuts (compact, scoped to active Space) */}
        <div className="space-y-0.5">
          <div className="px-2.5 pb-1 text-[11px] font-medium text-muted-foreground">
            {activeTeamName}
          </div>
          {activeOrgSlug && (
            <NavRow
              active={route.kind === "topics" || route.kind === "topic-detail"}
              leading={<FolderKanban className="size-4" />}
              onClick={() => navigate(`/${activeOrgSlug}/topics`)}
            >
              {isZh ? "跨空间主题" : "Topics"}
            </NavRow>
          )}
          <NavRow
            active={route.kind === "reports"}
            leading={<BarChart3 className="size-4" />}
            onClick={() => navigate(`${activeScopeBase}/reports`)}
          >
            {isZh ? "进展简报" : "Reports"}
          </NavRow>
          <NavRow
            active={route.kind === "tags"}
            leading={<Tag className="size-4" />}
            onClick={() => navigate(`${activeScopeBase}/tags`)}
          >
            {isZh ? "标签" : "Tags"}
          </NavRow>
          <NavRow
            active={route.kind === "archive"}
            leading={<Archive className="size-4" />}
            onClick={() => navigate(`${activeScopeBase}/archive`)}
          >
            {isZh ? "归档" : "Archive"}
          </NavRow>
        </div>
      </div>

      {/* Single Settings entry + compact theme/lang controls — matches PrecisionSidebar */}
      <div className="border-t border-border p-2.5">
        <div className="flex items-center justify-between gap-1">
          <NavRow
            className="flex-1"
            leading={<Settings className="size-4" />}
            onClick={() => navigate("/account")}
          >
            {isZh ? "设置" : "Settings"}
          </NavRow>
          <IconButton
            aria-label={isZh ? "切换语言" : "Switch language"}
            size="icon-xs"
            onClick={() => setLocalePreference(isZh ? "en-US" : "zh-CN")}
          >
            <span className="text-[11px] font-medium">{isZh ? "EN" : "中"}</span>
          </IconButton>
          <IconButton
            aria-label={isZh ? "切换明暗主题" : "Toggle theme"}
            size="icon-xs"
            onClick={() => setTheme(resolvedTheme === "dark" ? "paper" : "graphite")}
          >
            {resolvedTheme === "dark" ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
          </IconButton>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh w-full flex-col overflow-hidden bg-background text-foreground md:flex-row">
      {/* Desktop 236px sidebar — matches PrecisionDesktopShell */}
      <aside className="hidden w-[236px] shrink-0 border-r border-border md:block">
        {desktopSidebar}
      </aside>

      {/* Main workspace column */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-13 shrink-0 items-center justify-between gap-2 border-b border-border px-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            {/* Mobile compact space switcher */}
            <div className="flex items-center md:hidden">
              {isSettingsRoute ? (
                <IconButton aria-label={isZh ? "返回工作台" : "Back"} size="icon-sm" onClick={() => navigate("/")}>
                  <ArrowLeft className="size-4" />
                </IconButton>
              ) : (
                spaceSwitcherTrigger
              )}
            </div>
            <h1 className="m-0 hidden truncate text-sm font-semibold text-foreground md:block">
              {headerTitle}
            </h1>
            {isSettingsRoute && (
              <h1 className="m-0 truncate text-sm font-semibold text-foreground md:hidden">
                {headerTitle}
              </h1>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {!isSettingsRoute && (
              <IconButton
                aria-label={isZh ? "新建" : "New"}
                size="icon-sm"
                className="md:hidden"
                onClick={() => openCreateDialog(activeNav === "docs" ? "doc" : "task")}
              >
                <Plus className="size-4" />
              </IconButton>
            )}
            <Button variant="outline" size="sm" onClick={() => navigate("/download")}>
              {isZh ? "下载客户端" : "Get app"}
            </Button>
          </div>
        </header>

        {/* Mobile settings sub-nav strip when in Settings mode */}
        {isSettingsRoute && (
          <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border bg-muted/30 px-3 py-2 md:hidden">
            {[
              { path: "/account", label: isZh ? "账号" : "Account", active: route.kind === "account" },
              { path: "/invites", label: isZh ? "邀请" : "Invites", active: route.kind === "invites" },
              { path: "/settings/notifications", label: isZh ? "通知" : "Alerts", active: route.kind === "notifications" },
              { path: "/settings/agents", label: "MCP", active: route.kind === "mcp" },
              { path: "/settings/api-keys", label: "API", active: route.kind === "api-keys" },
              ...(orgLayer && uniqueOrgs[0]
                ? [{ path: `/${activeOrgSlug ?? uniqueOrgs[0].slug}/people`, label: isZh ? "组织" : "Org", active: route.kind === "org-people" || route.kind === "org-settings" }]
                : []),
            ].map((tab) => (
              <Button
                key={tab.path}
                variant={tab.active ? "primary" : "ghost"}
                size="xs"
                className="shrink-0"
                onClick={() => navigate(tab.path)}
              >
                {tab.label}
              </Button>
            ))}
          </div>
        )}

        <main className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto p-4 sm:p-6">
          {route.kind === "account" && (
            <CloudWebAccountView
              client={client}
              me={me}
              authConfig={authConfig}
              onNavigate={navigate}
              onRefreshMe={bootstrap}
              onSignOut={handleSignOut}
            />
          )}
          {route.kind === "invites" && <CloudWebInvitesView client={client} />}
          {route.kind === "notifications" && (
            <CloudWebNotificationsView client={client} email={me.user.email} />
          )}
          {route.kind === "mcp" && <CloudWebMcpView apiOrigin={client.apiOrigin} />}
          {route.kind === "api-keys" && (
            <CloudWebApiKeysView client={client} apiOrigin={client.apiOrigin} />
          )}
          {route.kind === "org-people" && (
            <CloudWebOrgPeopleView
              client={client}
              orgSlug={route.org}
              currentUserId={me.user.id}
              onNavigate={navigate}
              onWorkspaceChanged={() => loadWorkspaceData(activeTeamId)}
            />
          )}
          {route.kind === "org-settings" && (
            <CloudWebOrgSettingsView
              client={client}
              orgSlug={route.org}
              onNavigate={navigate}
              onWorkspaceChanged={() => loadWorkspaceData(activeTeamId)}
            />
          )}
          {route.kind === "team-members" && (
            <CloudWebTeamMembersView
              client={client}
              orgSlug={route.org}
              teamHandle={route.team}
              teams={teams}
              currentUserId={me.user.id}
              onNavigate={navigate}
              onWorkspaceChanged={() => loadWorkspaceData(activeTeamId)}
            />
          )}
          {route.kind === "team-settings" && (
            <CloudWebTeamSettingsView
              client={client}
              orgSlug={route.org}
              teamHandle={route.team}
              teams={teams}
              onNavigate={navigate}
              onWorkspaceChanged={() => loadWorkspaceData(activeTeamId)}
            />
          )}
          {route.kind === "design-systems" && (
            <CloudWebDesignSystemsView
              client={client}
              orgSlug={route.org}
              teamHandle={route.team}
              teams={teams}
              onNavigate={navigate}
            />
          )}
          {route.kind === "design-system-detail" && (
            <CloudWebDesignSystemDetailView
              client={client}
              orgSlug={route.org}
              teamHandle={route.team}
              systemId={route.id}
              teams={teams}
              onNavigate={navigate}
            />
          )}
          {route.kind === "shared-bot" && (
            <CloudWebSharedBotView
              api={sharedBotsApi}
              shareId={route.id}
              onNavigate={(path) => (path === "/computers" ? openWorkspaceNav("computers") : navigate(path))}
            />
          )}
          {route.kind === "agent-detail" && (
            <CloudWebAgentDetailView
              client={client}
              agentKey={route.key}
              needsYou={needsYou}
              onNavigate={navigate}
              onRefresh={() => loadWorkspaceData(activeTeamId)}
            />
          )}
          {route.kind === "activity-log" && (
            <CloudWebActivityLogView client={client} onNavigate={navigate} />
          )}
          {route.kind === "doc-detail" && (
            <CloudWebDocDetailView client={client} docRef={route.ref} onNavigate={navigate} />
          )}
          {route.kind === "topics" && (
            <CloudWebTopicsView client={client} orgSlug={route.org} onNavigate={navigate} />
          )}
          {route.kind === "topic-detail" && (
            <CloudWebTopicDetailView
              client={client}
              orgSlug={route.org}
              topicId={route.id}
              onNavigate={navigate}
            />
          )}
          {route.kind === "reports" && (
            <CloudWebReportsView
              client={client}
              orgSlug={route.org}
              teamHandle={route.team}
              teams={teams}
              onNavigate={navigate}
            />
          )}
          {route.kind === "tags" && (
            <CloudWebTagsView
              client={client}
              orgSlug={route.org}
              teamHandle={route.team}
              teams={teams}
            />
          )}
          {route.kind === "archive" && (
            <CloudWebArchiveView
              client={client}
              orgSlug={route.org}
              teamHandle={route.team}
              teams={teams}
              onNavigate={navigate}
            />
          )}

          {isWorkspaceRoute && activeNav === "needs-you" && (
            <div className="mx-auto max-w-3xl space-y-4">
              {needsYou.length === 0 ? (
                <EmptyState>
                  <EmptyHeader>
                    <EmptyTitle>{isZh ? "暂无待你处理事项" : "Nothing waiting on you"}</EmptyTitle>
                    <EmptyDescription>
                      {isZh
                        ? "你的 AI 队友正在安静推进。只有真正需要你拍板时，卡片才会出现在这里。"
                        : "Your AI teammates are moving smoothly. Cards appear here only when a real decision needs you."}
                    </EmptyDescription>
                  </EmptyHeader>
                </EmptyState>
              ) : (
                needsYou.map((item) => {
                  const key = item.id;
                  const options = item.options ?? [];
                  const taskTarget = item.taskRef
                    ? `/p/${encodeURIComponent(item.taskRef)}`
                    : item.taskId
                      ? `/p/${encodeURIComponent(item.taskId)}`
                      : null;
                  const kindLabel =
                    item.source === "agent-review"
                      ? isZh
                        ? "待你审核"
                        : "Ready for review"
                      : item.source === "agent-blocked"
                        ? isZh
                          ? "执行受阻"
                          : "Blocked"
                        : item.source === "review-task"
                          ? isZh
                            ? "待审核任务"
                            : "In review"
                          : item.source === "hub"
                            ? isZh
                              ? "电脑请求"
                              : "Computer prompt"
                            : isZh
                              ? "待你拍板"
                              : "Question";
                  const bodyText =
                    item.question ||
                    item.prompt ||
                    item.summary ||
                    (item.source === "agent-review"
                      ? isZh
                        ? "AI 队友已提交阶段成果，请审核。"
                        : "AI teammate handed back finished work for your review."
                      : item.source === "agent-blocked"
                        ? isZh
                          ? "AI 队友遇到阻塞，打开任务补充指引后即可继续。"
                          : "AI teammate is blocked—open the task to add guidance."
                        : item.source === "review-task"
                          ? isZh
                            ? "该任务处于「待审核」状态，点击查看详情。"
                            : "This task is waiting in review."
                          : isZh
                            ? "请确认是否继续执行此操作。"
                            : "Confirm how to proceed.");

                  return (
                    <CardFrame key={key}>
                      <CardFrameHeader>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-2">
                            <StatusDot tone={item.source === "agent-blocked" ? "err" : "wa"} size="xs" />
                            <Badge variant="outline" size="sm" className="shrink-0">
                              {kindLabel}
                            </Badge>
                            {item.taskRef && (
                              <span className="shrink-0 font-mono text-xs text-muted-foreground">
                                {item.taskRef}
                              </span>
                            )}
                            <CardFrameTitle className="truncate">
                              {item.taskTitle ?? (isZh ? "待你处理" : "Needs you")}
                            </CardFrameTitle>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {item.teamName && (
                              <Badge variant="secondary" size="sm">
                                {item.teamName}
                              </Badge>
                            )}
                            {item.agent && (
                              <Button
                                variant="ghost"
                                size="xs"
                                onClick={() => navigate(`/agents/${encodeURIComponent(item.agent!)}`)}
                              >
                                {item.agent}
                              </Button>
                            )}
                          </div>
                        </div>
                        {item.computer && <CardFrameDescription>{item.computer}</CardFrameDescription>}
                      </CardFrameHeader>
                      <CardPanel className="space-y-3 p-4">
                        <p className="m-0 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                          {bodyText}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {item.source === "review-task" || item.source === "agent-blocked" ? (
                            taskTarget && (
                              <Button variant="primary" size="sm" onClick={() => navigate(taskTarget)}>
                                <ExternalLink className="size-3.5" />
                                {isZh ? "打开任务处理" : "Open task"}
                              </Button>
                            )
                          ) : item.source === "agent-review" ? (
                            <>
                              <Button
                                variant="primary"
                                size="sm"
                                disabled={answeringId === key}
                                onClick={() => void handleAnswerNeedsYou(item, { approve: true })}
                              >
                                {isZh ? "通过并完成" : "Approve & mark done"}
                              </Button>
                              {taskTarget && (
                                <Button variant="outline" size="sm" onClick={() => navigate(taskTarget)}>
                                  <ExternalLink className="size-3.5" />
                                  {isZh ? "查看交付详情" : "View details"}
                                </Button>
                              )}
                            </>
                          ) : options.length > 0 ? (
                            options.map((opt, idx) => {
                              const label = resolveOptionLabel(opt);
                              const optionId = typeof opt === "string" ? undefined : opt.id;
                              return (
                                <Button
                                  key={optionId ?? idx}
                                  variant={idx === 0 ? "primary" : "outline"}
                                  size="sm"
                                  disabled={answeringId === key}
                                  onClick={() => void handleAnswerNeedsYou(item, { optionId, label })}
                                >
                                  {label}
                                </Button>
                              );
                            })
                          ) : item.source === "hub" ? (
                            <>
                              <Button
                                variant="primary"
                                size="sm"
                                disabled={answeringId === key}
                                onClick={() => void handleAnswerNeedsYou(item, { approve: true })}
                              >
                                {isZh ? "允许继续" : "Approve"}
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                disabled={answeringId === key}
                                onClick={() => void handleAnswerNeedsYou(item, { approve: false })}
                              >
                                {isZh ? "拒绝" : "Deny"}
                              </Button>
                            </>
                          ) : (
                            <>
                              <Button
                                variant="primary"
                                size="sm"
                                disabled={answeringId === key}
                                onClick={() =>
                                  void handleAnswerNeedsYou(item, {
                                    approve: true,
                                    label: isZh ? "同意继续" : "Approve",
                                  })
                                }
                              >
                                {isZh ? "同意继续" : "Approve"}
                              </Button>
                              {taskTarget && (
                                <Button variant="outline" size="sm" onClick={() => navigate(taskTarget)}>
                                  <ExternalLink className="size-3.5" />
                                  {isZh ? "查看任务" : "Open task"}
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      </CardPanel>
                    </CardFrame>
                  );
                })
              )}
            </div>
          )}

          {isWorkspaceRoute && activeNav === "tasks" && (
            <div className="mx-auto grid max-w-5xl gap-5 lg:grid-cols-[1.2fr_1fr]">
              <div className="min-w-0 space-y-4">
                <form onSubmit={handleCreateTask} className="flex min-w-0 gap-2">
                  <Input
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    placeholder={isZh ? "新建任务，按回车快速添加…" : "Add a task and press Enter…"}
                    className="min-w-0 flex-1"
                  />
                  <Button type="submit" variant="primary" size="default" className="shrink-0" disabled={!newTaskTitle.trim()}>
                    <Plus className="size-4" />
                    {isZh ? "新建" : "Add"}
                  </Button>
                </form>

                {taskError && (
                  <Alert variant="error">
                    <AlertDescription>{taskError}</AlertDescription>
                  </Alert>
                )}

                {tasks.length === 0 ? (
                  <EmptyState>
                    <EmptyHeader>
                      <EmptyTitle>{isZh ? "还没有任务" : "No tasks yet"}</EmptyTitle>
                      <EmptyDescription>
                        {isZh ? "在上方输入框创建一个任务，分派给自己或 AI 队友。" : "Create your first task above to collaborate with people and AI teammates."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </EmptyState>
                ) : (
                  <CardFrame>
                    <CardPanel className="divide-y divide-border p-1">
                      {tasks.filter((task) => task.status !== "canceled").map(renderTaskRow)}
                      {canceledTasks.length > 0 && (
                        <NavRow
                          leading={
                            <ChevronDown className={`size-4 transition-transform ${showCanceled ? "" : "-rotate-90"}`} />
                          }
                          aria-expanded={showCanceled}
                          data-testid="cloud-web-canceled-toggle"
                          onClick={() => setShowCanceled((open) => !open)}
                        >
                          <span className="text-xs text-muted-foreground">
                            {taskStatusLabel("canceled", isZh)} ({canceledTasks.length})
                          </span>
                        </NavRow>
                      )}
                      {showCanceled && canceledTasks.map(renderTaskRow)}
                    </CardPanel>
                  </CardFrame>
                )}
              </div>

              <div className="hidden lg:block">
                {selectedTask ? (
                  <CardFrame>
                    <CardFrameHeader>
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          {selectedTask.ref && <Badge variant="outline" size="sm">{selectedTask.ref}</Badge>}
                          <Badge variant={selectedTask.status === "done" ? "success" : "secondary"} size="sm">
                            {taskStatusLabel(selectedTask.status, isZh)}
                          </Badge>
                        </div>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => navigate(`/p/${encodeURIComponent(selectedTask.ref || selectedTask.id)}`)}
                        >
                          <ExternalLink className="size-3" />
                          {isZh ? "详情与评论" : "Open"}
                        </Button>
                      </div>
                      <CardFrameTitle
                        className={`mt-2 ${selectedTask.status === "canceled" ? "text-muted-foreground line-through" : ""}`}
                      >
                        {selectedTask.title}
                      </CardFrameTitle>
                    </CardFrameHeader>
                    <CardPanel className="p-4 text-sm leading-relaxed text-muted-foreground">
                      {selectedTask.description || selectedTask.text ? (
                        <HtmlContent
                          className="odk-md max-w-none space-y-2 text-sm leading-relaxed text-foreground [&_a]:underline [&_a]:underline-offset-2 [&_p]:my-1.5 [&_ul]:my-1.5 [&_ul]:list-disc [&_ul]:pl-5"
                          onClick={(e) => handleCloudWebMarkdownClick(e, navigate)}
                          html={renderSafeMarkdownHtml(
                              selectedTask.description || selectedTask.text || "",
                            )}
                        />
                      ) : (
                        <span>{isZh ? "暂无详细说明。" : "No description yet."}</span>
                      )}
                    </CardPanel>
                  </CardFrame>
                ) : null}
              </div>
            </div>
          )}

          {isWorkspaceRoute && activeNav === "docs" && (
            <div className="mx-auto grid max-w-5xl gap-5 lg:grid-cols-[280px_1fr]">
              {docs.length === 0 ? (
                <div className="lg:col-span-2">
                  <EmptyState>
                    <EmptyHeader>
                      <EmptyTitle>{isZh ? "暂无文档" : "No docs yet"}</EmptyTitle>
                      <EmptyDescription>
                        {isZh ? "空间里的共享文档和 AI 产出会自动同步在这里。" : "Shared docs and AI deliverables will appear here."}
                      </EmptyDescription>
                    </EmptyHeader>
                  </EmptyState>
                </div>
              ) : (
                <>
                  <CardFrame>
                    <CardPanel className="space-y-1 p-2">
                      {docs.map((doc) => (
                        <NavRow
                          key={doc.id}
                          active={selectedDoc?.id === doc.id}
                          leading={<FileText className="size-4" />}
                          onClick={() => setSelectedDocId(doc.id)}
                        >
                          {doc.title}
                        </NavRow>
                      ))}
                    </CardPanel>
                  </CardFrame>
                  {selectedDoc && (
                    <CardFrame>
                      <CardFrameHeader>
                        <div className="flex items-center justify-between gap-2">
                          <CardFrameTitle>{selectedDoc.title}</CardFrameTitle>
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => navigate(`/p/${encodeURIComponent(selectedDoc.ref || selectedDoc.id)}`)}
                          >
                            <ExternalLink className="size-3" />
                            {isZh ? "全文 / 分享 / 评论" : "Open doc"}
                          </Button>
                        </div>
                        {selectedDoc.ref && <CardFrameDescription>{selectedDoc.ref}</CardFrameDescription>}
                      </CardFrameHeader>
                      <CardPanel className="p-5">
                        {selectedDoc.text || selectedDoc.description ? (
                          <HtmlContent
                            className="odk-md max-w-none space-y-2.5 text-sm leading-relaxed text-foreground [&_a]:underline [&_a]:underline-offset-2 [&_h1]:mt-4 [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:mt-4 [&_h2]:text-base [&_h2]:font-semibold [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-5"
                            onClick={(e) => handleCloudWebMarkdownClick(e, navigate)}
                            html={renderSafeMarkdownHtml(
                                selectedDoc.text || selectedDoc.description || "",
                              )}
                          />
                        ) : (
                          <p className="m-0 text-sm text-muted-foreground">
                            {isZh ? "空白文档" : "Empty document"}
                          </p>
                        )}
                      </CardPanel>
                    </CardFrame>
                  )}
                </>
              )}
            </div>
          )}

          {isWorkspaceRoute && activeNav === "computers" && (
            <div className="mx-auto max-w-3xl space-y-4">
              <CloudWebSharedBotsSection api={sharedBotsApi} onNavigate={navigate} />
              {bridges.length === 0 ? (
                <EmptyState>
                  <EmptyHeader>
                    <EmptyTitle>{isZh ? "尚未连接个人电脑" : "No paired computers yet"}</EmptyTitle>
                    <EmptyDescription>
                      {isZh
                        ? "在你的 Mac / Windows / Linux 上安装 Offdesk 桌面端并登录，即可在这里实时调度本地 AI 队友。"
                        : "Install Offdesk on your Mac, Windows, or Linux machine and sign in to pair it here."}
                    </EmptyDescription>
                  </EmptyHeader>
                </EmptyState>
              ) : (
                <CardFrame>
                  <CardPanel className="divide-y divide-border p-1">
                    {bridges.map((device) => (
                      <div key={device.id} className="flex items-center justify-between px-4 py-3">
                        <div className="flex items-center gap-3">
                          <Laptop className="size-4 text-muted-foreground" />
                          <div>
                            <div className="text-sm font-medium text-foreground">
                              {device.name || device.hostname || device.id}
                            </div>
                            {device.hostname && (
                              <div className="font-mono text-xs text-muted-foreground">{device.hostname}</div>
                            )}
                          </div>
                        </div>
                        <Badge variant={device.online ? "success" : "secondary"} size="sm">
                          <StatusDot tone={device.online ? "ok" : "idle"} size="xs" />
                          {device.online ? (isZh ? "在线" : "Online") : isZh ? "离线" : "Offline"}
                        </Badge>
                      </div>
                    ))}
                  </CardPanel>
                </CardFrame>
              )}
            </div>
          )}
        </main>

        {/* Mobile bottom Tab Bar — matches PrecisionMobileShell */}
        <nav
          aria-label="Mobile navigation"
          className="grid shrink-0 grid-cols-5 border-t border-border bg-background px-1 py-1.5 md:hidden"
        >
          {[
            {
              id: "needs-you",
              label: isZh ? "待处理" : "Needs",
              icon: Bell,
              active: isWorkspaceRoute && activeNav === "needs-you",
              badge: needsYou.length > 0 ? needsYou.length : null,
              onClick: () => openWorkspaceNav("needs-you"),
            },
            {
              id: "tasks",
              label: isZh ? "任务" : "Tasks",
              icon: CheckSquare,
              active: isWorkspaceRoute && activeNav === "tasks",
              badge: null,
              onClick: () => openWorkspaceNav("tasks"),
            },
            {
              id: "docs",
              label: isZh ? "文档" : "Docs",
              icon: Shapes,
              active: isWorkspaceRoute && activeNav === "docs",
              badge: null,
              onClick: () => openWorkspaceNav("docs"),
            },
            {
              id: "computers",
              label: isZh ? "电脑" : "Hubs",
              icon: Laptop,
              active: (isWorkspaceRoute && activeNav === "computers") || route.kind === "shared-bot",
              badge: null,
              onClick: () => openWorkspaceNav("computers"),
            },
            {
              id: "settings",
              label: isZh ? "设置" : "Settings",
              icon: Settings,
              active: isSettingsRoute,
              badge: null,
              onClick: () => navigate("/account"),
            },
          ].map((tab) => {
            const Icon = tab.icon;
            return (
              <UnstyledAction
                key={tab.id}
                onClick={tab.onClick}
                className={`relative flex flex-col items-center justify-center gap-0.5 rounded-lg py-1 text-[10px] font-medium transition-colors ${
                  tab.active ? "text-foreground" : "text-muted-foreground"
                }`}
              >
                <div className="relative">
                  <Icon className="size-4.5" />
                  {tab.badge !== null && (
                    <span className="absolute -top-1 -right-2 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-semibold text-white">
                      {tab.badge}
                    </span>
                  )}
                </div>
                <span>{tab.label}</span>
              </UnstyledAction>
            );
          })}
        </nav>
      </div>

      <FormPage
        open={createDialogKind !== null}
        testId="cloud-new"
        title={
          createDialogKind === "doc"
            ? isZh
              ? "新建文档"
              : "New document"
            : isZh
              ? "新建任务"
              : "New task"
        }
        description={isZh ? `将创建在「${activeTeamName}」中。` : `Will be added to ${activeTeamName}.`}
        submitLabel={createLabel}
        submitShort={createLabel}
        canSubmit={!dialogBusy && Boolean(dialogTitle.trim())}
        onSubmit={() => void handleDialogCreate()}
        onClose={() => {
          leftCreateKind.current = createDialogKind;
          setCreateDialogKind(null);
        }}
        onCancel={() => setCreateDialogKind(null)}
      >
        <FormName
          label={isZh ? "标题" : "Title"}
          short={createDialogKind === "doc" ? (isZh ? "文档标题" : "Document title") : isZh ? "任务标题" : "Task title"}
          placeholder={createDialogKind === "doc" ? (isZh ? "文档标题…" : "Document title…") : isZh ? "任务标题…" : "Task title…"}
          value={dialogTitle}
          onChange={setDialogTitle}
          onEnter={() => void handleDialogCreate()}
          autoFocus
        />
        <FormText
          label={isZh ? "正文（可选）" : "Details (optional)"}
          short={isZh ? "补充说明或 Markdown 正文（可选）" : "Details or Markdown content (optional)"}
          placeholder={isZh ? "补充说明或 Markdown 正文（可选）…" : "Details or Markdown content (optional)…"}
          value={dialogBody}
          onChange={setDialogBody}
          onEnter={() => void handleDialogCreate()}
        />
      </FormPage>
    </div>
  );
}
