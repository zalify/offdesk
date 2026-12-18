import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  Archive,
  BarChart3,
  Bell,
  CheckCircle2,
  Circle,
  ExternalLink,
  FileText,
  FolderKanban,
  KeyRound,
  Laptop,
  ListTodo,
  LogOut,
  Menu,
  Moon,
  Plug,
  Plus,
  RefreshCw,
  Settings,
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
import { isPublicCloudWebRoute, matchCloudWebRoute } from "@/lib/cloudWebRouter";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import { BootScreen } from "@/components/BootScreen.web";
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
  Badge,
  Button,
  CardFrame,
  CardFrameDescription,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  EmptyState,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  IconButton,
  Input,
  Logo,
  NavRow,
  Separator,
  Sheet,
  SheetPopup,
  StatusDot,
} from "@/components/odk-ui";

type CloudNavView = "needs-you" | "tasks" | "docs" | "computers";

function resolveOptionLabel(opt: string | { id?: string; label: string }): string {
  return typeof opt === "string" ? opt : opt.label;
}

export function CloudWebShell() {
  const { locale, setLocalePreference } = useI18n();
  const { resolvedTheme, setTheme } = useTheme();
  const isZh = locale === "zh-CN";

  const client = useMemo(() => createCloudWebClient(), []);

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
  const [creatingTask, setCreatingTask] = useState(false);
  const [answeringId, setAnsweringId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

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

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title || creatingTask) return;
    setCreatingTask(true);
    try {
      const created = await client.createTask({ title, teamId: activeTeamId });
      setNewTaskTitle("");
      setTasks((prev) => [created, ...prev]);
      setSelectedTaskId(created.id);
    } finally {
      setCreatingTask(false);
    }
  };

  const handleToggleTaskDone = async (task: CloudWebTask) => {
    const nextStatus = task.status === "done" ? "todo" : "done";
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status: nextStatus } : t)));
    try {
      await client.updateTask({ id: task.id, status: nextStatus });
    } catch {
      void loadWorkspaceData(activeTeamId);
    }
  };

  const handleAnswerNeedsYou = async (item: CloudNeedsYouItem, optionLabel: string) => {
    const reqId = item.requestId ?? item.id;
    setAnsweringId(reqId);
    try {
      await client.answerRequest(reqId, { option: optionLabel, text: optionLabel, approve: true });
      setNeedsYou((prev) => prev.filter((x) => (x.requestId ?? x.id) !== reqId));
    } finally {
      setAnsweringId(null);
    }
  };

  if (route.kind === "shared-doc") {
    return <CloudWebSharedDocView client={client} token={route.token} onNavigate={navigate} />;
  }
  if (route.kind === "shared-canvas") {
    return <CloudWebSharedCanvasView client={client} token={route.token} onNavigate={navigate} />;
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

  const selectedTask = tasks.find((t) => t.id === selectedTaskId) ?? tasks[0] ?? null;
  const selectedDoc = docs.find((d) => d.id === selectedDocId) ?? docs[0] ?? null;
  const activeTeam = teams.find((t) => t.id === activeTeamId) ?? null;
  const activeTeamName =
    activeTeamId === null
      ? isZh
        ? "个人空间"
        : "Personal"
      : activeTeam?.name ?? (isZh ? "团队空间" : "Space");

  const isWorkspaceRoute = route.kind === "workspace";

  const openWorkspaceNav = (next: CloudNavView) => {
    setActiveNav(next);
    if (!isWorkspaceRoute) navigate("/");
    setMobileMenuOpen(false);
  };

  const openRoute = (path: string) => {
    navigate(path);
    setMobileMenuOpen(false);
  };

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
        return isZh ? "空间成员" : "Space members";
      case "team-settings":
        return isZh ? "空间设置" : "Space settings";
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
              ? `${activeTeamName} · ${isZh ? "文档" : "Docs"}`
              : isZh
                ? "我的电脑"
                : "Computers";
    }
  })();

  const activeScopeBase =
    activeTeam?.org?.slug
      ? `/${activeTeam.org.slug}/${activeTeam.handle ?? activeTeam.slug}`
      : "/me";

  const sidebarContent = (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      <div className="flex h-14 items-center justify-between border-b border-border px-4">
        <div className="flex items-center gap-2.5">
          <Logo size={24} />
          <span className="text-sm font-semibold tracking-tight text-foreground">Offdesk</span>
          <Badge variant="outline" size="sm">Cloud</Badge>
        </div>
        <IconButton
          aria-label={isZh ? "刷新" : "Refresh"}
          size="icon-xs"
          onClick={() => void loadWorkspaceData(activeTeamId)}
        >
          <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
        </IconButton>
      </div>

      <div className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {/* Primary navigation */}
        <div className="space-y-1">
          <NavRow
            active={isWorkspaceRoute && activeNav === "needs-you"}
            leading={<Bell className="size-4" />}
            trailing={
              needsYou.length > 0 ? (
                <Badge variant="warning" size="sm">
                  {needsYou.length}
                </Badge>
              ) : undefined
            }
            onClick={() => openWorkspaceNav("needs-you")}
          >
            {isZh ? "待你处理" : "Needs you"}
          </NavRow>
          <NavRow
            active={isWorkspaceRoute && activeNav === "tasks"}
            leading={<ListTodo className="size-4" />}
            trailing={tasks.length > 0 ? <Badge variant="secondary" size="sm">{tasks.length}</Badge> : undefined}
            onClick={() => openWorkspaceNav("tasks")}
          >
            {isZh ? "任务" : "Tasks"}
          </NavRow>
          <NavRow
            active={isWorkspaceRoute && activeNav === "docs"}
            leading={<FileText className="size-4" />}
            trailing={docs.length > 0 ? <Badge variant="secondary" size="sm">{docs.length}</Badge> : undefined}
            onClick={() => openWorkspaceNav("docs")}
          >
            {isZh ? "文档" : "Docs"}
          </NavRow>
          <NavRow
            active={isWorkspaceRoute && activeNav === "computers"}
            leading={<Laptop className="size-4" />}
            trailing={
              bridges.filter((b) => b.online).length > 0 ? (
                <StatusDot tone="ok" size="xs" />
              ) : undefined
            }
            onClick={() => openWorkspaceNav("computers")}
          >
            {isZh ? "我的电脑" : "Computers"}
          </NavRow>
          <NavRow
            active={route.kind === "activity-log"}
            leading={<Activity className="size-4" />}
            onClick={() => openRoute("/activity-log")}
          >
            {isZh ? "动态日志" : "Activity log"}
          </NavRow>
        </div>

        <Separator />

        {/* Current scope views */}
        <div className="space-y-1">
          <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
            {activeTeamName}
          </div>
          <NavRow
            active={route.kind === "reports"}
            leading={<BarChart3 className="size-4" />}
            onClick={() => openRoute(`${activeScopeBase}/reports`)}
          >
            {isZh ? "进展简报" : "Reports"}
          </NavRow>
          <NavRow
            active={route.kind === "tags"}
            leading={<Tag className="size-4" />}
            onClick={() => openRoute(`${activeScopeBase}/tags`)}
          >
            {isZh ? "标签" : "Tags"}
          </NavRow>
          <NavRow
            active={route.kind === "archive"}
            leading={<Archive className="size-4" />}
            onClick={() => openRoute(`${activeScopeBase}/archive`)}
          >
            {isZh ? "归档" : "Archive"}
          </NavRow>
        </div>

        <Separator />

        {/* Spaces / Teams */}
        <div className="space-y-1">
          <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
            {isZh ? "工作空间" : "Spaces"}
          </div>
          <NavRow
            active={isWorkspaceRoute && activeTeamId === null}
            onClick={() => {
              setActiveTeamId(null);
              if (!isWorkspaceRoute) navigate("/");
              setMobileMenuOpen(false);
            }}
          >
            {isZh ? "个人空间" : "Personal"}
          </NavRow>
          {teams.map((team) => (
            <NavRow
              key={team.id}
              active={isWorkspaceRoute && activeTeamId === team.id}
              trailing={team.key ? <span className="font-mono text-[10px] text-muted-foreground">{team.key}</span> : undefined}
              onClick={() => {
                setActiveTeamId(team.id);
                if (!isWorkspaceRoute) navigate("/");
                setMobileMenuOpen(false);
              }}
            >
              {team.name}
            </NavRow>
          ))}
        </div>

        {uniqueOrgs.length > 0 && (
          <>
            <Separator />
            <div className="space-y-1">
              <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
                {isZh ? "组织管理" : "Organizations"}
              </div>
              {uniqueOrgs.map((org) => (
                <React.Fragment key={org.id}>
                  <NavRow
                    active={(route.kind === "topics" || route.kind === "topic-detail") && route.org === org.slug.toLowerCase()}
                    leading={<FolderKanban className="size-4" />}
                    onClick={() => openRoute(`/${org.slug}/topics`)}
                  >
                    {org.name} · {isZh ? "主题" : "Topics"}
                  </NavRow>
                  <NavRow
                    active={route.kind === "org-people" && route.org === org.slug.toLowerCase()}
                    leading={<Users className="size-4" />}
                    onClick={() => openRoute(`/${org.slug}/people`)}
                  >
                    {org.name} · {isZh ? "成员" : "People"}
                  </NavRow>
                  <NavRow
                    active={route.kind === "org-settings" && route.org === org.slug.toLowerCase()}
                    leading={<Settings className="size-4" />}
                    onClick={() => openRoute(`/${org.slug}/settings`)}
                  >
                    {org.name} · {isZh ? "设置" : "Settings"}
                  </NavRow>
                </React.Fragment>
              ))}
            </div>
          </>
        )}

        <Separator />

        {/* Account & Integrations */}
        <div className="space-y-1">
          <div className="px-2 pb-1 text-[11px] font-medium text-muted-foreground">
            {isZh ? "设置与集成" : "Settings"}
          </div>
          <NavRow
            active={route.kind === "account"}
            leading={<User className="size-4" />}
            onClick={() => openRoute("/account")}
          >
            {isZh ? "账号设置" : "Account"}
          </NavRow>
          <NavRow
            active={route.kind === "invites"}
            leading={<UserPlus className="size-4" />}
            onClick={() => openRoute("/invites")}
          >
            {isZh ? "邀请好友" : "Invite friends"}
          </NavRow>
          <NavRow
            active={route.kind === "notifications"}
            leading={<Bell className="size-4" />}
            onClick={() => openRoute("/settings/notifications")}
          >
            {isZh ? "通知与时区" : "Notifications"}
          </NavRow>
          <NavRow
            active={route.kind === "mcp"}
            leading={<Plug className="size-4" />}
            onClick={() => openRoute("/settings/agents")}
          >
            {isZh ? "连接 AI (MCP)" : "Connect AI (MCP)"}
          </NavRow>
          <NavRow
            active={route.kind === "api-keys"}
            leading={<KeyRound className="size-4" />}
            onClick={() => openRoute("/settings/api-keys")}
          >
            {isZh ? "API 密钥" : "API keys"}
          </NavRow>
        </div>
      </div>

      {/* Footer account controls */}
      <div className="border-t border-border p-3">
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="ghost"
            size="default"
            className="h-auto sm:h-auto min-h-0 min-w-0 flex-1 flex-col items-start gap-0.5 px-1.5 py-1.5 text-left leading-tight"
            onClick={() => openRoute("/account")}
          >
            <span className="w-full truncate text-xs font-medium leading-snug text-foreground">{me.user.name}</span>
            <span className="w-full truncate text-[11px] font-normal leading-snug text-muted-foreground">{me.user.email}</span>
          </Button>
          <div className="flex items-center gap-1">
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
            <IconButton
              aria-label={isZh ? "退出登录" : "Sign out"}
              size="icon-xs"
              onClick={() => void handleSignOut()}
            >
              <LogOut className="size-3.5" />
            </IconButton>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-background text-foreground">
      {/* Desktop sidebar */}
      <aside className="hidden w-[248px] shrink-0 border-r border-border md:block">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetPopup side="left" className="w-[272px] p-0">
          {sidebarContent}
        </SheetPopup>
      </Sheet>

      {/* Main workspace column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <IconButton
              aria-label={isZh ? "打开导航" : "Open navigation"}
              size="icon-sm"
              className="md:hidden"
              onClick={() => setMobileMenuOpen(true)}
            >
              <Menu className="size-4" />
            </IconButton>
            <h1 className="m-0 text-sm font-semibold text-foreground">{headerTitle}</h1>
          </div>
          <div className="flex items-center gap-2">
            {isWorkspaceRoute && activeTeam?.org?.slug && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  openRoute(`/${activeTeam.org!.slug}/${activeTeam.handle ?? activeTeam.slug}/settings`)
                }
              >
                <Settings className="size-3.5" />
                {isZh ? "空间设置" : "Space settings"}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => navigate("/download")}
            >
              {isZh ? "下载桌面端 / 手机端" : "Get desktop & mobile app"}
            </Button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-4 sm:p-6">
          {route.kind === "account" && (
            <CloudWebAccountView
              client={client}
              me={me}
              authConfig={authConfig}
              onNavigate={openRoute}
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
              onNavigate={openRoute}
              onWorkspaceChanged={() => loadWorkspaceData(activeTeamId)}
            />
          )}
          {route.kind === "org-settings" && (
            <CloudWebOrgSettingsView
              client={client}
              orgSlug={route.org}
              onNavigate={openRoute}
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
              onNavigate={openRoute}
              onWorkspaceChanged={() => loadWorkspaceData(activeTeamId)}
            />
          )}
          {route.kind === "team-settings" && (
            <CloudWebTeamSettingsView
              client={client}
              orgSlug={route.org}
              teamHandle={route.team}
              teams={teams}
              onNavigate={openRoute}
              onWorkspaceChanged={() => loadWorkspaceData(activeTeamId)}
            />
          )}
          {route.kind === "activity-log" && (
            <CloudWebActivityLogView client={client} onNavigate={openRoute} />
          )}
          {route.kind === "doc-detail" && (
            <CloudWebDocDetailView client={client} docRef={route.ref} onNavigate={openRoute} />
          )}
          {route.kind === "topics" && (
            <CloudWebTopicsView client={client} orgSlug={route.org} onNavigate={openRoute} />
          )}
          {route.kind === "topic-detail" && (
            <CloudWebTopicDetailView
              client={client}
              orgSlug={route.org}
              topicId={route.id}
              onNavigate={openRoute}
            />
          )}
          {route.kind === "reports" && (
            <CloudWebReportsView
              client={client}
              orgSlug={route.org}
              teamHandle={route.team}
              teams={teams}
              onNavigate={openRoute}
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
              onNavigate={openRoute}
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
                  const reqId = item.requestId ?? item.id;
                  const options = item.options ?? [];
                  return (
                    <CardFrame key={reqId}>
                      <CardFrameHeader>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <StatusDot tone="wa" size="xs" />
                            <CardFrameTitle>
                              {item.taskRef ? `${item.taskRef} · ` : ""}
                              {item.taskTitle ?? (isZh ? "待你拍板" : "Decision needed")}
                            </CardFrameTitle>
                          </div>
                          {item.agent && <Badge variant="outline" size="sm">{item.agent}</Badge>}
                        </div>
                        {item.computer && (
                          <CardFrameDescription>{item.computer}</CardFrameDescription>
                        )}
                      </CardFrameHeader>
                      <CardPanel className="space-y-3 p-4">
                        <p className="m-0 text-sm leading-relaxed text-foreground">
                          {item.question ?? item.prompt ?? (isZh ? "请确认是否继续执行此操作。" : "Confirm how to proceed.")}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {options.length > 0 ? (
                            options.map((opt, idx) => {
                              const label = resolveOptionLabel(opt);
                              return (
                                <Button
                                  key={idx}
                                  variant={idx === 0 ? "primary" : "outline"}
                                  size="sm"
                                  disabled={answeringId === reqId}
                                  onClick={() => void handleAnswerNeedsYou(item, label)}
                                >
                                  {label}
                                </Button>
                              );
                            })
                          ) : (
                            <Button
                              variant="primary"
                              size="sm"
                              disabled={answeringId === reqId}
                              onClick={() => void handleAnswerNeedsYou(item, isZh ? "同意继续" : "Approve")}
                            >
                              {isZh ? "同意继续" : "Approve"}
                            </Button>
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
              <div className="space-y-4">
                <form onSubmit={handleCreateTask} className="flex gap-2">
                  <Input
                    value={newTaskTitle}
                    onChange={(e) => setNewTaskTitle(e.target.value)}
                    placeholder={isZh ? "新建任务，按回车快速添加…" : "Add a task and press Enter…"}
                    className="flex-1"
                  />
                  <Button type="submit" variant="primary" size="default" disabled={creatingTask || !newTaskTitle.trim()}>
                    <Plus className="size-4" />
                    {isZh ? "新建" : "Add"}
                  </Button>
                </form>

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
                      {tasks.map((task) => {
                        const done = task.status === "done";
                        const active = selectedTask?.id === task.id;
                        return (
                          <div
                            key={task.id}
                            className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2.5 ${active ? "bg-muted/70" : ""}`}
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                              <IconButton
                                aria-label={done ? (isZh ? "标为未完成" : "Mark open") : isZh ? "标为已完成" : "Mark done"}
                                size="icon-xs"
                                onClick={() => void handleToggleTaskDone(task)}
                              >
                                {done ? (
                                  <CheckCircle2 className="size-4 text-emerald-600" />
                                ) : (
                                  <Circle className="size-4 text-muted-foreground" />
                                )}
                              </IconButton>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-auto sm:h-auto min-w-0 flex-1 justify-start px-1 py-0 text-left font-normal"
                                onClick={() => setSelectedTaskId(task.id)}
                              >
                                {task.ref && (
                                  <span className="mr-2 font-mono text-xs text-muted-foreground">
                                    {task.ref}
                                  </span>
                                )}
                                <span className={`truncate text-sm ${done ? "line-through text-muted-foreground" : "text-foreground"}`}>
                                  {task.title}
                                </span>
                              </Button>
                            </div>
                            <Badge variant={done ? "success" : "secondary"} size="sm">
                              {task.status}
                            </Badge>
                          </div>
                        );
                      })}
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
                            {selectedTask.status}
                          </Badge>
                        </div>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => openRoute(`/p/${encodeURIComponent(selectedTask.ref || selectedTask.id)}`)}
                        >
                          <ExternalLink className="size-3" />
                          {isZh ? "详情与评论" : "Open"}
                        </Button>
                      </div>
                      <CardFrameTitle className="mt-2">{selectedTask.title}</CardFrameTitle>
                    </CardFrameHeader>
                    <CardPanel className="p-4 text-sm leading-relaxed text-muted-foreground">
                      {selectedTask.description || selectedTask.text || (isZh ? "暂无详细说明。" : "No description yet.")}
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
                            onClick={() => openRoute(`/p/${encodeURIComponent(selectedDoc.ref || selectedDoc.id)}`)}
                          >
                            <ExternalLink className="size-3" />
                            {isZh ? "全文 / 分享 / 评论" : "Open doc"}
                          </Button>
                        </div>
                        {selectedDoc.ref && <CardFrameDescription>{selectedDoc.ref}</CardFrameDescription>}
                      </CardFrameHeader>
                      <CardPanel className="p-5">
                        <pre className="m-0 whitespace-pre-wrap font-sans text-sm leading-relaxed text-foreground">
                          {selectedDoc.text || selectedDoc.description || (isZh ? "空白文档" : "Empty document")}
                        </pre>
                      </CardPanel>
                    </CardFrame>
                  )}
                </>
              )}
            </div>
          )}

          {isWorkspaceRoute && activeNav === "computers" && (
            <div className="mx-auto max-w-3xl space-y-4">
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
      </div>
    </div>
  );
}
