import React, { useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_CLOUD_URL } from "@/lib/cloudEndpoints";
import {
  Bell,
  Check,
  Copy,
  KeyRound,
  LogOut,
  Plus,
  Plug,
  Sparkles,
  UserPlus,
} from "lucide-react";
import {
  CloudWebApiError,
  type CloudApiKey,
  type CloudAuthConfig,
  type CloudCreatedInvite,
  type CloudInvitesResponse,
  type CloudInviteSlot,
  type CloudNotificationSettings,
  type CloudSocialProvider,
  type CloudWebClient,
  type CloudWebMe,
} from "@/lib/cloudWebApi";
import { useI18n } from "@/lib/i18n";
import { useTheme } from "@/lib/theme";
import {
  Alert,
  AlertDescription,
  Avatar,
  AvatarFallback,
  AvatarImage,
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
  Input,
  NavRow,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Skeleton,
  Switch,
  Textarea,
} from "@/components/odk-ui";

function initials(name?: string | null, email?: string | null): string {
  const src = (name || email || "?").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function formatDate(iso: string | null | undefined, isZh: boolean): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleDateString(isZh ? "zh-CN" : "en-US", { dateStyle: "medium" });
  } catch {
    return iso;
  }
}

function CopyCodeRow({ value, copyLabel, copiedLabel }: { value: string; copyLabel: string; copiedLabel: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable in insecure context
    }
  };

  return (
    <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2">
      <code className="min-w-0 flex-1 break-all font-mono text-xs leading-relaxed text-foreground">
        {value}
      </code>
      <Button variant="ghost" size="xs" className="shrink-0" onClick={() => void handleCopy()}>
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        {copied ? copiedLabel : copyLabel}
      </Button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /account                                                                   */
/* -------------------------------------------------------------------------- */

export function CloudWebAccountView({
  client,
  me,
  authConfig,
  onNavigate,
  onRefreshMe,
  onSignOut,
  embedded = false,
}: {
  client: CloudWebClient;
  me: CloudWebMe;
  authConfig: CloudAuthConfig;
  onNavigate: (path: string) => void;
  onRefreshMe: () => Promise<void>;
  onSignOut: () => Promise<void>;
  /**
   * Inside the app's Settings: the app has its own appearance and navigation, and
   * linking a sign-in method needs the website's session, so those parts are left out.
   */
  embedded?: boolean;
}) {
  const { locale, setLocalePreference } = useI18n();
  const { resolvedTheme, setTheme } = useTheme();
  const isZh = locale === "zh-CN";

  const [linking, setLinking] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState(false);
  const [personalKey, setPersonalKey] = useState(me.personalKey ?? "");
  const [savingKey, setSavingKey] = useState(false);
  const [keyStatus, setKeyStatus] = useState<string | null>(null);

  useEffect(() => {
    setPersonalKey(me.personalKey ?? "");
  }, [me.personalKey]);

  const methods = me.methods ?? [];
  const methodRows = [
    { id: "github", label: "GitHub" },
    { id: "google", label: "Google" },
    { id: "credential", label: isZh ? "邮箱与密码" : "Email & password" },
  ].filter(
    (m) => methods.includes(m.id) || (m.id !== "credential" && authConfig.providers.includes(m.id as CloudSocialProvider)),
  );

  const handleLinkSocial = async (provider: CloudSocialProvider) => {
    setLinkError(null);
    setLinking(provider);
    try {
      const res = await client.linkSocial({
        provider,
        callbackURL: "/account",
        errorCallbackURL: "/account",
      });
      if (res.url) {
        window.location.assign(res.url);
        return;
      }
      await onRefreshMe();
      setLinking(null);
    } catch (err) {
      setLinkError(err instanceof CloudWebApiError ? err.message : isZh ? "关联账号失败，请稍后重试。" : "Could not connect account.");
      setLinking(null);
    }
  };

  const handleSavePersonalKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = personalKey.trim().toUpperCase();
    if (!clean || savingKey) return;
    setSavingKey(true);
    setKeyStatus(null);
    try {
      await client.renameMyKey(clean);
      await onRefreshMe();
      setEditingKey(false);
      setKeyStatus(isZh ? "个人编号前缀已更新。" : "Personal key updated.");
    } catch (err) {
      setKeyStatus(err instanceof CloudWebApiError ? err.message : isZh ? "更新失败，请使用 2–6 位大写字母。" : "Could not update key.");
    } finally {
      setSavingKey(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <CardFrame>
        <CardPanel className="flex items-center gap-4 p-5">
          <Avatar className="size-12">
            {me.user.image && <AvatarImage src={me.user.image} alt={me.user.name} />}
            <AvatarFallback>{initials(me.user.name, me.user.email)}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <div className="truncate text-base font-semibold text-foreground">
              {me.user.name || me.user.email}
            </div>
            <div className="truncate text-sm text-muted-foreground">{me.user.email}</div>
          </div>
          <Button variant="outline" size="sm" onClick={() => void onSignOut()}>
            <LogOut className="size-3.5" />
            {isZh ? "退出登录" : "Sign out"}
          </Button>
        </CardPanel>
      </CardFrame>

      {methodRows.length > 0 && (
        <CardFrame>
          <CardFrameHeader>
            <CardFrameTitle>{isZh ? "登录方式" : "Sign-in methods"}</CardFrameTitle>
            <CardFrameDescription>
              {isZh
                ? "管理可用于登录当前 Offdesk 账号的第三方与邮箱凭证。"
                : "Manage how you sign in to your Offdesk account."}
            </CardFrameDescription>
          </CardFrameHeader>
          <CardPanel className="divide-y divide-border p-1">
            {linkError && (
              <div className="p-3">
                <Alert variant="error">
                  <AlertDescription>{linkError}</AlertDescription>
                </Alert>
              </div>
            )}
            {methodRows.map((row) => {
              const connected = methods.includes(row.id);
              return (
                <div key={row.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-foreground">{row.label}</div>
                    <div className="truncate text-xs text-muted-foreground">
                      {connected
                        ? row.id === "credential"
                          ? me.user.email
                          : isZh
                            ? "已绑定"
                            : "Connected"
                        : isZh
                          ? "未绑定"
                          : "Not connected"}
                    </div>
                  </div>
                  {connected ? (
                    <Badge variant="success" size="sm">
                      <Check className="size-3" />
                      {isZh ? "已启用" : "Connected"}
                    </Badge>
                  ) : embedded ? null : (
                    <Button
                      variant="outline"
                      size="xs"
                      disabled={linking === row.id}
                      onClick={() => void handleLinkSocial(row.id as CloudSocialProvider)}
                    >
                      {linking === row.id ? (isZh ? "连接中…" : "Connecting…") : isZh ? "绑定" : "Connect"}
                    </Button>
                  )}
                </div>
              );
            })}
          </CardPanel>
        </CardFrame>
      )}

      {me.personalKey && (
        <CardFrame>
          <CardFrameHeader>
            <CardFrameTitle>{isZh ? "个人任务编号前缀" : "Personal reference key"}</CardFrameTitle>
            <CardFrameDescription>
              {isZh
                ? `你的个人任务与文档使用 ${me.personalKey}-1、${me.personalKey}-2 格式编号。`
                : `Your personal tasks and docs are numbered like ${me.personalKey}-1, ${me.personalKey}-2.`}
            </CardFrameDescription>
          </CardFrameHeader>
          <CardPanel className="space-y-3 p-4">
            {editingKey ? (
              <form onSubmit={handleSavePersonalKey} className="flex flex-wrap items-center gap-2">
                <Input
                  value={personalKey}
                  onChange={(e) => setPersonalKey(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))}
                  placeholder="ME"
                  className="w-32 font-mono uppercase"
                />
                <Button type="submit" variant="primary" size="sm" disabled={savingKey || !personalKey.trim()}>
                  {savingKey ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存" : "Save"}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setEditingKey(false)}>
                  {isZh ? "取消" : "Cancel"}
                </Button>
              </form>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <Badge variant="mono" size="lg">{me.personalKey}</Badge>
                <Button variant="outline" size="sm" onClick={() => setEditingKey(true)}>
                  {isZh ? "修改前缀" : "Change key"}
                </Button>
              </div>
            )}
            {keyStatus && <p className="m-0 text-xs text-muted-foreground">{keyStatus}</p>}
          </CardPanel>
        </CardFrame>
      )}

      {embedded ? null : (
        <>
          <CardFrame>
            <CardFrameHeader>
              <CardFrameTitle>{isZh ? "界面偏好" : "Appearance & language"}</CardFrameTitle>
            </CardFrameHeader>
            <CardPanel className="divide-y divide-border p-1">
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <div className="text-sm font-medium text-foreground">{isZh ? "语言" : "Language"}</div>
                  <div className="text-xs text-muted-foreground">
                    {isZh ? "切换界面显示语言" : "Choose your interface language"}
                  </div>
                </div>
                <SegmentedControl>
                  <SegmentedControlItem aria-pressed={isZh} onClick={() => setLocalePreference("zh-CN")}>
                    简体中文
                  </SegmentedControlItem>
                  <SegmentedControlItem aria-pressed={!isZh} onClick={() => setLocalePreference("en-US")}>
                    English
                  </SegmentedControlItem>
                </SegmentedControl>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div>
                  <div className="text-sm font-medium text-foreground">{isZh ? "主题风格" : "Theme"}</div>
                  <div className="text-xs text-muted-foreground">
                    {isZh ? "浅色纸白或深色石墨" : "Light Paper or Dark Graphite"}
                  </div>
                </div>
                <SegmentedControl>
                  <SegmentedControlItem aria-pressed={resolvedTheme !== "dark"} onClick={() => setTheme("paper")}>
                    {isZh ? "浅色" : "Light"}
                  </SegmentedControlItem>
                  <SegmentedControlItem aria-pressed={resolvedTheme === "dark"} onClick={() => setTheme("graphite")}>
                    {isZh ? "深色" : "Dark"}
                  </SegmentedControlItem>
                </SegmentedControl>
              </div>
            </CardPanel>
          </CardFrame>

          <CardFrame>
            <CardFrameHeader>
              <CardFrameTitle>{isZh ? "快捷入口" : "Shortcuts"}</CardFrameTitle>
            </CardFrameHeader>
            <CardPanel className="space-y-1 p-2">
              <NavRow leading={<UserPlus className="size-4" />} onClick={() => onNavigate("/invites")}>
                {isZh ? "邀请好友加入内测" : "Invite friends"}
              </NavRow>
              <NavRow leading={<Bell className="size-4" />} onClick={() => onNavigate("/settings/notifications")}>
                {isZh ? "邮件通知与时区设置" : "Email notifications & timezone"}
              </NavRow>
              <NavRow leading={<Plug className="size-4" />} onClick={() => onNavigate("/settings/agents")}>
                {isZh ? "连接 AI 代理（MCP）" : "Connect AI agents (MCP)"}
              </NavRow>
              <NavRow leading={<KeyRound className="size-4" />} onClick={() => onNavigate("/settings/api-keys")}>
                {isZh ? "管理 API 密钥" : "API keys"}
              </NavRow>
            </CardPanel>
          </CardFrame>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /invites                                                                   */
/* -------------------------------------------------------------------------- */

export function CloudWebInvitesView({ client }: { client: CloudWebClient }) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [invites, setInvites] = useState<CloudInvitesResponse | null>(null);
  const [created, setCreated] = useState<CloudCreatedInvite | null>(null);
  const [busySlot, setBusySlot] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await client.listInvites();
      setInvites(data);
    } catch {
      setInvites({ limit: 3, slots: [] });
    }
  }, [client]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (slot: CloudInviteSlot) => {
    setError(null);
    setBusySlot(slot.slot);
    try {
      const made = await client.createInvite(slot.slot);
      setCreated(made);
      setCopied(false);
      await load();
    } catch (err) {
      if (err instanceof CloudWebApiError && err.status === 409) {
        setError(isZh ? "该邀请名额状态已更新，已为你刷新最新列表。" : "That invite slot changed; refreshed.");
        await load();
      } else {
        setError(err instanceof CloudWebApiError ? err.message : isZh ? "生成邀请码失败，请稍后重试。" : "Could not create invite code.");
      }
    } finally {
      setBusySlot(null);
    }
  };

  const handleRevoke = async (slot: CloudInviteSlot) => {
    if (!slot.id) return;
    setError(null);
    setBusySlot(slot.slot);
    try {
      await client.revokeInvite(slot.id);
      if (created?.id === slot.id) setCreated(null);
      await load();
    } catch (err) {
      if (err instanceof CloudWebApiError && err.status === 409) {
        setError(isZh ? "该邀请已被使用或撤销，已刷新状态。" : "That invite was already used or revoked.");
        await load();
      } else {
        setError(err instanceof CloudWebApiError ? err.message : isZh ? "撤销邀请失败。" : "Could not revoke invite.");
      }
    } finally {
      setBusySlot(null);
    }
  };

  const handleCopyShare = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.shareText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback
    }
  };

  const available = invites?.slots.filter((s) => s.state === "available" || s.state === "expired").length ?? 0;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {error && (
        <Alert variant="warning">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {created && (
        <CardFrame>
          <CardFrameHeader>
            <div className="flex items-center gap-2">
              <Sparkles className="size-4 text-foreground" />
              <CardFrameTitle>{isZh ? "邀请文案已生成（仅展示一次）" : "Invite ready (shown once)"}</CardFrameTitle>
            </div>
            <CardFrameDescription>
              {isZh
                ? `有效期至 ${formatDate(created.expiresAt, true)}，复制下方消息发给朋友即可直接兑换内测资格。`
                : `Expires ${formatDate(created.expiresAt, false)}. Copy and send this message to your friend.`}
            </CardFrameDescription>
          </CardFrameHeader>
          <CardPanel className="space-y-3 p-4">
            <Textarea
              value={created.shareText}
              readOnly
              rows={4}
              className="font-mono text-xs"
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" size="sm" onClick={() => void handleCopyShare()}>
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                {copied ? (isZh ? "已复制" : "Copied") : isZh ? "复制邀请文案" : "Copy message"}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setCreated(null)}>
                {isZh ? "完成" : "Done"}
              </Button>
            </div>
          </CardPanel>
        </CardFrame>
      )}

      <CardFrame>
        <CardFrameHeader>
          <div className="flex items-center justify-between gap-2">
            <CardFrameTitle>{isZh ? "好友邀请名额" : "Invite slots"}</CardFrameTitle>
            {invites && (
              <Badge variant="outline" size="sm">
                {isZh ? `可用 ${available} / ${invites.limit}` : `${available} of ${invites.limit} available`}
              </Badge>
            )}
          </div>
          <CardFrameDescription>
            {isZh
              ? "每位内测成员拥有 3 个邀请名额。未使用的邀请可随时撤销并回收名额。"
              : "Every member has 3 beta invite slots. Unused invites can be revoked at any time."}
          </CardFrameDescription>
        </CardFrameHeader>
        <CardPanel className="divide-y divide-border p-1">
          {!invites ? (
            <div className="space-y-3 p-4">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : invites.slots.length === 0 ? (
            <div className="p-6">
              <EmptyState>
                <EmptyHeader>
                  <EmptyTitle>{isZh ? "暂无可用邀请名额" : "No invite slots"}</EmptyTitle>
                  <EmptyDescription>
                    {isZh ? "你的账号目前没有可分配的内测邀请名额。" : "No beta invite slots are assigned to this account yet."}
                  </EmptyDescription>
                </EmptyHeader>
              </EmptyState>
            </div>
          ) : (
            invites.slots.map((slot) => {
              const slotLabel = isZh ? `名额 #${slot.slot}` : `Slot #${slot.slot}`;
              const isBusy = busySlot === slot.slot;
              return (
                <div key={slot.slot} className="flex items-center justify-between gap-3 px-4 py-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    {slot.state === "joined" && (
                      <Avatar className="size-8">
                        <AvatarFallback>{initials(slot.recipientName, "?")}</AvatarFallback>
                      </Avatar>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium text-foreground">
                        {slot.state === "joined"
                          ? slot.recipientName
                            ? isZh
                              ? `${slot.recipientName} 已加入`
                              : `${slot.recipientName} joined`
                            : isZh
                              ? "已加入"
                              : "Joined"
                          : slot.state === "pending"
                            ? isZh
                              ? "等待使用"
                              : "Pending"
                            : slot.state === "expired"
                              ? isZh
                                ? "已过期（可重新生成）"
                                : "Expired (available)"
                              : isZh
                                ? "可用名额"
                                : "Available"}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {slot.state === "pending" && slot.expiresAt
                          ? `${slotLabel} · ${isZh ? `到期 ${formatDate(slot.expiresAt, true)}` : `Expires ${formatDate(slot.expiresAt, false)}`}`
                          : slotLabel}
                      </div>
                    </div>
                  </div>
                  {slot.state === "pending" ? (
                    <Button variant="ghost" size="xs" disabled={isBusy} onClick={() => void handleRevoke(slot)}>
                      {isZh ? "撤销" : "Revoke"}
                    </Button>
                  ) : slot.state === "available" || slot.state === "expired" ? (
                    <Button variant="outline" size="xs" disabled={isBusy} onClick={() => void handleCreate(slot)}>
                      <Plus className="size-3.5" />
                      {isZh ? "生成邀请码" : "Create code"}
                    </Button>
                  ) : (
                    <Badge variant="success" size="sm">{isZh ? "已兑换" : "Joined"}</Badge>
                  )}
                </div>
              );
            })
          )}
        </CardPanel>
      </CardFrame>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /settings/notifications & /notifications                                   */
/* -------------------------------------------------------------------------- */

const COMMON_TIMEZONES = [
  "Asia/Shanghai",
  "Asia/Hong_Kong",
  "Asia/Taipei",
  "Asia/Tokyo",
  "Asia/Singapore",
  "America/Los_Angeles",
  "America/New_York",
  "America/Chicago",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "Australia/Sydney",
  "UTC",
];

type NotifyKey =
  | "notifyAssigned"
  | "notifyComments"
  | "notifyMentions"
  | "notifyDue"
  | "notifyReports"
  | "notifyAgents";

export function CloudWebNotificationsView({
  client,
  email,
}: {
  client: CloudWebClient;
  email: string;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [settings, setSettings] = useState<CloudNotificationSettings | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    client
      .getNotificationSettings()
      .then((res) => {
        if (!cancelled) setSettings(res);
      })
      .catch(() => {
        if (!cancelled) {
          setSettings({
            notifyAssigned: true,
            notifyComments: true,
            notifyMentions: true,
            notifyDue: true,
            notifyReports: true,
            notifyAgents: true,
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  const options: Array<{ key: NotifyKey; title: string; description: string }> = [
    {
      key: "notifyAssigned",
      title: isZh ? "指派给我的任务" : "Tasks assigned to you",
      description: isZh ? "当有人或 AI 将任务指派给你时发送邮件。" : "Email when a task is assigned to you.",
    },
    {
      key: "notifyComments",
      title: isZh ? "新评论与回复" : "Comments & replies",
      description: isZh ? "你关注的任务或文档有新评论时提醒。" : "Email when someone comments on tasks or docs you follow.",
    },
    {
      key: "notifyMentions",
      title: isZh ? "提到你（@）" : "Mentions",
      description: isZh ? "有人或 AI 队友在讨论中 @ 你时提醒。" : "Email when someone or an AI teammate mentions you.",
    },
    {
      key: "notifyDue",
      title: isZh ? "截止日期提醒" : "Due date reminders",
      description: isZh ? "任务即将到期时按你的时区提前提醒。" : "Reminder emails for upcoming due dates in your time zone.",
    },
    {
      key: "notifyReports",
      title: isZh ? "每日 / 每周进展简报" : "Progress digests & reports",
      description: isZh ? "汇总空间内的关键产出与完成情况。" : "Periodic summaries of space deliverables and completions.",
    },
    {
      key: "notifyAgents",
      title: isZh ? "AI 队友「待你处理」" : "AI teammates waiting on you",
      description: isZh ? "AI 需要你拍板或审批时立即通知。" : "Notify right away when an AI teammate asks for your decision.",
    },
  ];

  const tzItems = useMemo(() => {
    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const all = Array.from(new Set([settings?.timeZone, detected, ...COMMON_TIMEZONES].filter(Boolean) as string[]));
    const map: Record<string, string> = {};
    for (const tz of all) {
      map[tz] = tz.replace(/_/g, " ");
    }
    return map;
  }, [settings?.timeZone]);

  const handleToggle = async (key: NotifyKey, checked: boolean) => {
    setError(null);
    setSettings((prev) => (prev ? { ...prev, [key]: checked } : prev));
    try {
      const updated = await client.saveNotificationSettings({ [key]: checked });
      setSettings(updated);
    } catch {
      setSettings((prev) => (prev ? { ...prev, [key]: !checked } : prev));
      setError(isZh ? "保存通知设置失败，请稍后重试。" : "Could not save notification setting.");
    }
  };

  const handleTimezoneChange = async (value: string | null) => {
    if (!value) return;
    setError(null);
    const prevTz = settings?.timeZone ?? null;
    setSettings((prev) => (prev ? { ...prev, timeZone: value } : prev));
    try {
      const updated = await client.saveNotificationSettings({ timeZone: value, timeZoneConfirmed: true });
      setSettings(updated);
    } catch {
      setSettings((prev) => (prev ? { ...prev, timeZone: prevTz } : prev));
      setError(isZh ? "保存时区设置失败。" : "Could not save time zone.");
    }
  };

  const activeTz = settings?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai";

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{isZh ? "邮件通知偏好" : "Email notifications"}</CardFrameTitle>
          <CardFrameDescription>
            {isZh ? `提醒邮件将发送至 ${email}` : `Notifications are sent to ${email}`}
          </CardFrameDescription>
        </CardFrameHeader>
        <CardPanel className="divide-y divide-border p-1">
          {!settings ? (
            <div className="space-y-3 p-4">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : (
            options.map((opt) => (
              <div key={opt.key} className="flex items-center justify-between gap-4 px-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium text-foreground">{opt.title}</div>
                  <div className="text-xs text-muted-foreground">{opt.description}</div>
                </div>
                <Switch
                  aria-label={opt.title}
                  checked={settings[opt.key] ?? true}
                  onCheckedChange={(checked) => void handleToggle(opt.key, Boolean(checked))}
                />
              </div>
            ))
          )}
        </CardPanel>
      </CardFrame>

      {settings && (
        <CardFrame>
          <CardFrameHeader>
            <CardFrameTitle>{isZh ? "时区" : "Time zone"}</CardFrameTitle>
            <CardFrameDescription>
              {isZh ? "用于日程简报与截止日期提醒的发送时间。" : "Used for due date reminders and digest delivery."}
            </CardFrameDescription>
          </CardFrameHeader>
          <CardPanel className="p-4">
            <Select
              value={activeTz}
              items={tzItems}
              onValueChange={(val) => void handleTimezoneChange(typeof val === "string" ? val : null)}
            >
              <SelectTrigger className="w-full sm:w-72">
                <SelectValue>{tzItems[activeTz] ?? activeTz}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {Object.entries(tzItems).map(([value, label]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </CardPanel>
        </CardFrame>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /settings/agents & /mcp                                                    */
/* -------------------------------------------------------------------------- */

export function CloudWebMcpView({ apiOrigin }: { apiOrigin: string }) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const origin = apiOrigin || (typeof window !== "undefined" ? window.location.origin : DEFAULT_CLOUD_URL);
  const mcpUrl = `${origin.replace(/\/+$/, "")}/api/mcp`;
  const copyLabel = isZh ? "复制" : "Copy";
  const copiedLabel = isZh ? "已复制" : "Copied";

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{isZh ? "Offdesk MCP 服务地址" : "Offdesk MCP server"}</CardFrameTitle>
          <CardFrameDescription>
            {isZh
              ? "Claude Code、Codex 与其他支持 OAuth 的 MCP 客户端可直接接入，无需手动复制密钥。"
              : "Connect Claude Code, Codex, and other OAuth-capable MCP clients—no static token required."}
          </CardFrameDescription>
        </CardFrameHeader>
        <CardPanel className="space-y-2 p-4">
          <CopyCodeRow value={mcpUrl} copyLabel={copyLabel} copiedLabel={copiedLabel} />
          <p className="m-0 text-xs text-muted-foreground">
            {isZh
              ? "首次连接时会自动打开浏览器完成 OAuth 授权确认。"
              : "On first connect, your browser opens to authorize access via OAuth."}
          </p>
        </CardPanel>
      </CardFrame>

      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>Claude Code</CardFrameTitle>
          <CardFrameDescription>
            {isZh
              ? "在终端运行下方命令添加，再到 Offdesk 应用的 设置 › MCP 服务 点「检查连接」→「登录授权」，手机上也能完成。"
              : "Run this in your terminal, then in the Offdesk app open Settings › MCP servers, Check, and Sign in (works from your phone too)."}
          </CardFrameDescription>
        </CardFrameHeader>
        <CardPanel className="p-4">
          <CopyCodeRow
            value={`claude mcp add --transport http -s user offdesk ${mcpUrl}`}
            copyLabel={copyLabel}
            copiedLabel={copiedLabel}
          />
        </CardPanel>
      </CardFrame>

      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>Codex</CardFrameTitle>
          <CardFrameDescription>
            {isZh ? "依次运行注册与登录命令即可在 Codex 中读写任务与文档。" : "Register Offdesk and complete OAuth login in Codex."}
          </CardFrameDescription>
        </CardFrameHeader>
        <CardPanel className="space-y-2.5 p-4">
          <CopyCodeRow
            value={`codex mcp add offdesk --url ${mcpUrl}`}
            copyLabel={copyLabel}
            copiedLabel={copiedLabel}
          />
          <CopyCodeRow value="codex mcp login offdesk" copyLabel={copyLabel} copiedLabel={copiedLabel} />
        </CardPanel>
      </CardFrame>

      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{isZh ? "Claude Desktop / ChatGPT / 其他客户端" : "Claude app, ChatGPT & others"}</CardFrameTitle>
        </CardFrameHeader>
        <CardPanel className="space-y-2 p-4 text-xs leading-relaxed text-muted-foreground">
          <p className="m-0">
            <strong className="font-medium text-foreground">Claude:</strong>{" "}
            {isZh
              ? "打开 Settings → Connectors → Add custom connector，粘贴上方 MCP 地址。"
              : "Go to Settings → Connectors → Add custom connector and paste the MCP URL above."}
          </p>
          <p className="m-0">
            <strong className="font-medium text-foreground">ChatGPT:</strong>{" "}
            {isZh
              ? "在 Connectors / Developer mode 中添加远程 MCP 服务并粘贴上方地址。"
              : "Add a remote MCP server in Connectors / Developer mode using the URL above."}
          </p>
        </CardPanel>
      </CardFrame>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /settings/api-keys & /api-keys                                             */
/* -------------------------------------------------------------------------- */

export function CloudWebApiKeysView({
  client,
  apiOrigin,
}: {
  client: CloudWebClient;
  apiOrigin: string;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [keys, setKeys] = useState<CloudApiKey[] | null>(null);
  const [name, setName] = useState("");
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const origin = apiOrigin || (typeof window !== "undefined" ? window.location.origin : DEFAULT_CLOUD_URL);
  const apiUrl = `${origin.replace(/\/+$/, "")}/api/v1`;

  useEffect(() => {
    let cancelled = false;
    client
      .listApiKeys()
      .then((list) => {
        if (!cancelled) setKeys(list);
      })
      .catch(() => {
        if (!cancelled) setKeys([]);
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean || busy) return;
    setError(null);
    setBusy(true);
    try {
      const { key, ...row } = await client.createApiKey(clean);
      setKeys((prev) => [row, ...(prev ?? [])]);
      setCreatedKey(key);
      setName("");
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "创建 API 密钥失败。" : "Could not create API key.");
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async (row: CloudApiKey) => {
    setError(null);
    try {
      const updated = await client.revokeApiKey(row.id);
      setKeys((prev) => prev?.map((item) => (item.id === updated.id ? updated : item)) ?? null);
    } catch {
      setError(isZh ? "撤销 API 密钥失败。" : "Could not revoke API key.");
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{isZh ? "公共 API 地址" : "Public API endpoint"}</CardFrameTitle>
          <CardFrameDescription>
            {isZh
              ? "在请求头携带 Authorization: Bearer <key>，以你的身份调用任务与文档接口。"
              : "Send Authorization: Bearer <key> to call Offdesk APIs on your behalf."}
          </CardFrameDescription>
        </CardFrameHeader>
        <CardPanel className="p-4">
          <CopyCodeRow value={apiUrl} copyLabel={isZh ? "复制" : "Copy"} copiedLabel={isZh ? "已复制" : "Copied"} />
        </CardPanel>
      </CardFrame>

      {createdKey && (
        <CardFrame>
          <CardFrameHeader>
            <CardFrameTitle>{isZh ? "新密钥已创建（请立即复制保存）" : "New key created — copy it now"}</CardFrameTitle>
            <CardFrameDescription>
              {isZh ? "离开当前页面后将无法再次查看完整密钥。" : "You won't be able to view the full secret again after leaving."}
            </CardFrameDescription>
          </CardFrameHeader>
          <CardPanel className="p-4">
            <CopyCodeRow value={createdKey} copyLabel={isZh ? "复制密钥" : "Copy key"} copiedLabel={isZh ? "已复制" : "Copied"} />
          </CardPanel>
        </CardFrame>
      )}

      <CardFrame>
        <CardFrameHeader>
          <CardFrameTitle>{isZh ? "API 密钥列表" : "API keys"}</CardFrameTitle>
        </CardFrameHeader>
        <CardPanel className="space-y-4 p-4">
          <form onSubmit={handleCreate} className="flex gap-2">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder={isZh ? "密钥名称（如 GitHub Actions / 本地脚本）" : "Key name (e.g. CI / local script)"}
              className="flex-1"
            />
            <Button type="submit" variant="primary" size="default" disabled={busy || !name.trim()}>
              <Plus className="size-4" />
              {busy ? (isZh ? "创建中…" : "Creating…") : isZh ? "新建密钥" : "Create"}
            </Button>
          </form>

          {keys === null ? (
            <div className="space-y-2.5">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : keys.length === 0 ? (
            <EmptyState>
              <EmptyHeader>
                <EmptyTitle>{isZh ? "还没有 API 密钥" : "No API keys yet"}</EmptyTitle>
                <EmptyDescription>
                  {isZh ? "在上方输入名称创建一个密钥，用于脚本或自动化集成。" : "Create a key above for scripts or automation."}
                </EmptyDescription>
              </EmptyHeader>
            </EmptyState>
          ) : (
            <div className="divide-y divide-border rounded-xl border border-border">
              {keys.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-foreground">{item.name}</span>
                      {item.revokedAt && <Badge variant="secondary" size="sm">{isZh ? "已撤销" : "Revoked"}</Badge>}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-muted-foreground">
                      <span className="font-mono">{item.prefix}…</span> ·{" "}
                      {isZh ? `创建于 ${formatDate(item.createdAt, true)}` : `Created ${formatDate(item.createdAt, false)}`} ·{" "}
                      {item.lastUsedAt
                        ? isZh
                          ? `最近使用 ${formatDate(item.lastUsedAt, true)}`
                          : `Last used ${formatDate(item.lastUsedAt, false)}`
                        : isZh
                          ? "从未使用"
                          : "Never used"}
                    </div>
                  </div>
                  {!item.revokedAt && (
                    <Button variant="outline" size="xs" onClick={() => void handleRevoke(item)}>
                      {isZh ? "撤销" : "Revoke"}
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardPanel>
      </CardFrame>
    </div>
  );
}
