import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  Bell,
  Building2,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Laptop,
  Plug,
  Settings2,
  UserPlus,
  UserRound,
  Users,
} from "lucide-react";

import {
  Button,
  NavRow,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/odk-ui";
import {
  CloudWebAccountView,
  CloudWebApiKeysView,
  CloudWebInvitesView,
  CloudWebMcpView,
  CloudWebNotificationsView,
} from "@/components/cloud/CloudWebSettingsViews.web";
import {
  CloudWebOrgPeopleView,
  CloudWebOrgSettingsView,
  CloudWebTeamMembersView,
  CloudWebTeamSettingsView,
} from "@/components/cloud/CloudWebOrgViews.web";
import { loadCloudConfig, type CloudWorkspaceState } from "@/lib/cloudClient";
import {
  createCloudWebClient,
  type CloudAuthConfig,
  type CloudWebMe,
  type CloudWebTeam,
} from "@/lib/cloudWebApi";
import { cn } from "@/lib/cn";
import { useOdkUiStore, type SettingsSection } from "@/lib/odkUiStore";
import {
  settingsSectionForCloudPath,
  visibleSettingsGroups,
} from "@/lib/settingsSections";

export interface PrecisionSettingsViewProps {
  isZh: boolean;
  /** Hub, machines, pairing, appearance, updates: the device's own settings. */
  deviceContent: ReactNode;
  /** Signing in to Offdesk Cloud, shown under 账户 while signed out. */
  cloudConnectPanel: ReactNode;
  cloudWorkspace?: CloudWorkspaceState;
  /** The Cloud team of the Space that is open, to start the Space pages on it. */
  activeCloudTeamId?: string | null;
  /** Right of the title (the Hub's host). */
  headerDetail?: ReactNode;
}

const SECTION_ICONS: Record<SettingsSection, ReactNode> = {
  account: <UserRound className="size-4" />,
  notifications: <Bell className="size-4" />,
  agents: <Plug className="size-4" />,
  "api-keys": <KeyRound className="size-4" />,
  invites: <UserPlus className="size-4" />,
  org: <Building2 className="size-4" />,
  "org-people": <Users className="size-4" />,
  space: <Settings2 className="size-4" />,
  "space-members": <Users className="size-4" />,
  device: <Laptop className="size-4" />,
};

/**
 * Settings in four groups: 账户 and 组织 and Space come from Offdesk Cloud (the same
 * pages as the website, signed in with the app's token); 这台设备 is the Hub and this
 * device. Wide: the groups on the left, the page on the right. Narrow (phone): the
 * list, and a page with a back button.
 */
export function PrecisionSettingsView({
  isZh,
  deviceContent,
  cloudConnectPanel,
  cloudWorkspace,
  activeCloudTeamId,
  headerDetail,
}: PrecisionSettingsViewProps) {
  const section = useOdkUiStore((s) => s.settingsSection);
  const setSection = useOdkUiStore((s) => s.setSettingsSection);

  const signedIn = cloudWorkspace?.status === "connected";
  const apiOrigin = cloudWorkspace?.baseUrl || loadCloudConfig()?.baseUrl || "";
  const client = useMemo(
    () =>
      createCloudWebClient({
        apiOrigin,
        getToken: () => loadCloudConfig()?.token ?? null,
      }),
    [apiOrigin],
  );

  const [me, setMe] = useState<CloudWebMe | null>(null);
  const [authConfig, setAuthConfig] = useState<CloudAuthConfig | null>(null);
  const [teams, setTeams] = useState<CloudWebTeam[]>([]);
  const [pickedTeamId, setPickedTeamId] = useState<string | null>(null);

  const refreshAccount = useCallback(async () => {
    const [nextMe, nextTeams, nextAuth] = await Promise.all([
      client.getMe().catch(() => null),
      client.listTeams().catch(() => [] as CloudWebTeam[]),
      client.getAuthConfig().catch(() => null),
    ]);
    setMe(nextMe);
    setTeams(nextTeams);
    if (nextAuth) setAuthConfig(nextAuth);
  }, [client]);

  useEffect(() => {
    if (!signedIn) {
      setMe(null);
      setTeams([]);
      return;
    }
    void refreshAccount();
  }, [refreshAccount, signedIn]);

  const onWorkspaceChanged = useCallback(async () => {
    await Promise.all([refreshAccount(), cloudWorkspace?.refresh({ silent: true })]);
  }, [cloudWorkspace, refreshAccount]);

  const team =
    teams.find((t) => t.id === pickedTeamId) ??
    teams.find((t) => t.id === activeCloudTeamId) ??
    teams[0] ??
    null;
  const org = team?.org ?? teams.find((t) => t.org)?.org ?? null;
  const orgTeams = useMemo(
    () => (org ? teams.filter((t) => t.org?.id === org.id) : teams),
    [org, teams],
  );

  const groups = visibleSettingsGroups({ signedIn, hasOrg: Boolean(org), hasTeam: Boolean(team) });
  const visible = new Set(groups.flatMap((g) => g.sections));
  // Wide: a page is always open; a section that can't show falls back to the device
  const current: SettingsSection | null = section && visible.has(section) ? section : null;

  const onNavigate = useCallback(
    (path: string) => setSection(settingsSectionForCloudPath(path)),
    [setSection],
  );

  const label = (key: SettingsSection) =>
    key === "account" && !signedIn
      ? isZh
        ? "登录 Offdesk Cloud"
        : "Sign in to Offdesk Cloud"
      : SECTION_LABELS[key][isZh ? 0 : 1];

  const renderPage = (key: SettingsSection): ReactNode => {
    if (key === "device") return deviceContent;
    if (key === "account" && !signedIn) return cloudConnectPanel;
    if (!me) {
      return (
        <div className="py-10 text-center text-sm text-muted-foreground">
          {isZh ? "正在读取 Cloud 账户…" : "Loading your Cloud account…"}
        </div>
      );
    }
    const orgSlug = org?.slug?.toLowerCase() ?? "";
    const teamHandle = (team?.handle || team?.slug || "").toLowerCase();
    switch (key) {
      case "account":
        return (
          <div className="flex flex-col gap-5">
            <CloudWebAccountView
              client={client}
              me={me}
              authConfig={authConfig ?? { providers: [], email: true }}
              onNavigate={onNavigate}
              onRefreshMe={refreshAccount}
              onSignOut={async () => {
                cloudWorkspace?.disconnect();
                setSection(null);
              }}
              embedded
            />
            {cloudConnectPanel}
          </div>
        );
      case "notifications":
        return <CloudWebNotificationsView client={client} email={me.user.email} />;
      case "agents":
        return <CloudWebMcpView apiOrigin={apiOrigin} />;
      case "api-keys":
        return <CloudWebApiKeysView client={client} apiOrigin={apiOrigin} />;
      case "invites":
        return <CloudWebInvitesView client={client} />;
      case "org":
        return (
          <CloudWebOrgSettingsView
            client={client}
            orgSlug={orgSlug}
            onNavigate={onNavigate}
            onWorkspaceChanged={onWorkspaceChanged}
          />
        );
      case "org-people":
        return (
          <CloudWebOrgPeopleView
            client={client}
            orgSlug={orgSlug}
            currentUserId={me.user.id}
            onNavigate={onNavigate}
            onWorkspaceChanged={onWorkspaceChanged}
          />
        );
      case "space":
        return (
          <CloudWebTeamSettingsView
            client={client}
            orgSlug={orgSlug}
            teamHandle={teamHandle}
            teams={teams}
            onNavigate={onNavigate}
            onWorkspaceChanged={onWorkspaceChanged}
          />
        );
      case "space-members":
        return (
          <CloudWebTeamMembersView
            client={client}
            orgSlug={orgSlug}
            teamHandle={teamHandle}
            teams={teams}
            currentUserId={me.user.id}
            onNavigate={onNavigate}
            onWorkspaceChanged={onWorkspaceChanged}
          />
        );
      default:
        return null;
    }
  };

  const teamPicker =
    orgTeams.length > 1 && team ? (
      <Select
        value={team.id}
        items={Object.fromEntries(orgTeams.map((t) => [t.id, t.name]))}
        onValueChange={(id) => {
          if (typeof id === "string") setPickedTeamId(id);
        }}
      >
        <SelectTrigger
          size="sm"
          className="h-7 w-full min-w-0"
          data-testid="precision-settings-space-picker"
        >
          <SelectValue>{team.name}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {orgTeams.map((t) => (
            <SelectItem key={t.id} value={t.id}>
              {t.name}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    ) : null;

  const nav = (
    <nav
      className="flex flex-col gap-4"
      aria-label={isZh ? "设置" : "Settings"}
      data-testid="precision-settings-nav"
    >
      {groups.map((group) => (
        <div key={group.key} className="flex flex-col gap-0.5">
          <div className="flex items-center gap-2 px-2.5 pb-1">
            <span className="text-[11.5px] font-medium text-foreground-muted">
              {group.key === "org" && org
                ? org.name
                : group.key === "space" && team && !teamPicker
                  ? team.name
                  : GROUP_LABELS[group.key][isZh ? 0 : 1]}
            </span>
          </div>
          {group.key === "space" && teamPicker ? (
            <div className="px-1.5 pb-1">{teamPicker}</div>
          ) : null}
          {group.sections.map((key) => (
            <NavRow
              key={key}
              active={(current ?? "device") === key}
              leading={SECTION_ICONS[key]}
              trailing={
                <ChevronRight className="size-3.5 text-foreground-muted @2xl:hidden" />
              }
              onClick={() => setSection(key)}
              data-testid={`precision-settings-nav-${key}`}
            >
              <span className="min-w-0 flex-1 truncate">{label(key)}</span>
            </NavRow>
          ))}
        </div>
      ))}
    </nav>
  );

  return (
    <div
      className="@container flex h-full min-h-0 w-full flex-col bg-background-secondary"
      data-testid="precision-settings"
    >
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background-secondary px-3 @2xl:px-5">
        <div className="flex min-w-0 items-center gap-1">
          {current ? (
            <Button
              variant="ghost"
              size="icon-sm"
              className="@2xl:hidden"
              aria-label={isZh ? "返回设置" : "Back to Settings"}
              onClick={() => setSection(null)}
              data-testid="precision-settings-back"
            >
              <ChevronLeft className="size-4" />
            </Button>
          ) : null}
          <h1 className="m-0 truncate font-sans text-sm font-semibold text-foreground">
            <span className={cn(current && "hidden @2xl:inline")}>
              {isZh ? "设置" : "Settings"}
            </span>
            {current ? <span className="@2xl:hidden">{label(current)}</span> : null}
          </h1>
        </div>
        {headerDetail ? (
          <span className="min-w-0 truncate font-mono text-xs text-foreground-muted">
            {headerDetail}
          </span>
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1">
        <div
          className={cn(
            "min-h-0 w-full overflow-y-auto p-3 @2xl:block @2xl:w-56 @2xl:shrink-0 @2xl:border-r @2xl:border-border-outline",
            current ? "hidden" : "block",
          )}
        >
          {nav}
        </div>
        <div
          className={cn(
            "min-h-0 min-w-0 flex-1 overflow-y-auto",
            current ? "block" : "hidden @2xl:block",
          )}
        >
          <div className="mx-auto flex w-full max-w-[820px] flex-col gap-5 p-4 sm:gap-6 sm:p-6">
            {renderPage(current ?? "device")}
          </div>
        </div>
      </div>
    </div>
  );
}

const GROUP_LABELS: Record<"account" | "org" | "space" | "device", [string, string]> = {
  account: ["账户", "Account"],
  org: ["组织", "Organization"],
  space: ["Space", "Space"],
  device: ["这台设备", "This device"],
};

const SECTION_LABELS: Record<SettingsSection, [string, string]> = {
  account: ["个人资料", "Profile"],
  notifications: ["通知", "Notifications"],
  agents: ["连接智能体", "Connect agents"],
  "api-keys": ["API Key", "API keys"],
  invites: ["内测邀请", "Beta invites"],
  org: ["组织设置", "Organization"],
  "org-people": ["组织成员", "People"],
  space: ["Space 设置", "Space settings"],
  "space-members": ["Space 成员", "Members"],
  device: ["Hub 与设备", "Hub & device"],
};
