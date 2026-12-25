import React, { useCallback, useEffect, useMemo, useState } from "react";
import { cloudHostLabel } from "@/lib/cloudEndpoints";
import { Check, Copy, Mail, Settings, Trash2, UserPlus, Users } from "lucide-react";
import {
  CloudWebApiError,
  type CloudJoinRequest,
  type CloudOrgDetail,
  type CloudOrgMember,
  type CloudPendingInvitation,
  type CloudRole,
  type CloudTeamMember,
  type CloudWebClient,
  type CloudWebTeam,
} from "@/lib/cloudWebApi";
import { useI18n } from "@/lib/i18n";
import { CloudWebSpaceImSync } from "./CloudWebSpaceImSync.web";
import {
  Alert,
  AlertDescription,
  Avatar,
  AvatarFallback,
  AvatarImage,
  ActionChip,
  Badge,
  Button,
  CardFrame,
  CardPanel,
  ConfirmDialog,
  EmptyDescription,
  EmptyHeader,
  EmptyState,
  EmptyTitle,
  Input,
  SectionCard,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Skeleton,
  useConfirmDelete,
} from "@/components/odk-ui";

function initials(name?: string | null, email?: string | null): string {
  const src = (name || email || "?").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function normalizeRole(raw: string | null | undefined): CloudRole {
  if (!raw) return "member";
  if (raw.includes("owner")) return "owner";
  if (raw.includes("admin")) return "admin";
  return "member";
}

function canManageRole(role: CloudRole | null | undefined): boolean {
  return role === "owner" || role === "admin";
}

function asHandle(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9-]/g, "-");
}

function roleLabelMap(isZh: boolean): Record<CloudRole, string> {
  return {
    owner: isZh ? "创建者" : "Creator",
    admin: isZh ? "管理员" : "Admin",
    member: isZh ? "成员" : "Member",
  };
}

function RoleSelector({
  value,
  allowTopRole,
  isZh,
  onChange,
}: {
  value: CloudRole;
  allowTopRole: boolean;
  isZh: boolean;
  onChange: (next: CloudRole) => void;
}) {
  const labels = useMemo(() => roleLabelMap(isZh), [isZh]);
  const items = useMemo(() => {
    const map: Record<string, string> = {};
    if (allowTopRole || value === "owner") map.owner = labels.owner;
    map.admin = labels.admin;
    map.member = labels.member;
    return map;
  }, [allowTopRole, labels, value]);

  return (
    <Select
      value={value}
      items={items}
      onValueChange={(next) => {
        if (next === "owner" || next === "admin" || next === "member") {
          onChange(next);
        }
      }}
    >
      <SelectTrigger size="sm" className="w-auto min-w-0 shrink-0">
        <SelectValue>{items[value] ?? labels[value]}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {Object.entries(items).map(([k, label]) => (
          <SelectItem key={k} value={k}>
            {label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/* -------------------------------------------------------------------------- */
/* /:org/people                                                               */
/* -------------------------------------------------------------------------- */

export function CloudWebOrgPeopleView({
  client,
  orgSlug,
  currentUserId,
  onNavigate,
  onWorkspaceChanged,
}: {
  client: CloudWebClient;
  orgSlug: string;
  currentUserId: string;
  onNavigate: (path: string) => void;
  onWorkspaceChanged: () => Promise<void>;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const labels = useMemo(() => roleLabelMap(isZh), [isZh]);

  const [orgDetail, setOrgDetail] = useState<CloudOrgDetail | null>(null);
  const [members, setMembers] = useState<CloudOrgMember[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [detail, list] = await Promise.all([
        client.getOrg(orgSlug),
        client.listOrgMembers(orgSlug),
      ]);
      setOrgDetail(detail);
      setMembers(list);
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "无法加载组织成员列表。" : "Could not load organization people.");
      setMembers([]);
    }
  }, [client, isZh, orgSlug]);

  useEffect(() => {
    void load();
  }, [load]);

  const myRole = orgDetail?.org.role ?? null;
  const canManage = canManageRole(myRole);

  const handleRoleChange = async (member: CloudOrgMember, role: CloudRole) => {
    setError(null);
    setInfo(null);
    setMembers((prev) => prev?.map((m) => (m.userId === member.userId ? { ...m, role } : m)) ?? null);
    try {
      await client.setOrgRole(orgSlug, member.userId, role);
      setInfo(isZh ? `已更新 ${member.name} 的角色。` : `Updated ${member.name}'s role.`);
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "更新角色失败。" : "Could not update role.");
      await load();
    }
  };

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const handleRemove = async (member: CloudOrgMember) => {
    setError(null);
    setInfo(null);
    try {
      await client.removeOrgMember(orgSlug, member.userId);
      if (member.userId === currentUserId) {
        await onWorkspaceChanged();
        onNavigate("/");
        return;
      }
      setMembers((prev) => prev?.filter((m) => m.userId !== member.userId) ?? null);
      setInfo(isZh ? `已将 ${member.name} 移出组织。` : `Removed ${member.name} from the organization.`);
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "移除成员失败。" : "Could not remove member.");
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-lg font-semibold text-foreground">
            {orgDetail ? `${orgDetail.org.name} · ${isZh ? "成员管理" : "People"}` : isZh ? "成员管理" : "People"}
          </h2>
          <p className="mt-1 mb-0 text-xs text-muted-foreground">
            {isZh
              ? "查看组织内所有成员与所属 Space；移除组织成员会同时移出其所在的 Space。"
              : "Everyone in the organization and the spaces they belong to."}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => onNavigate(`/${orgSlug}/settings`)}>
          <Settings className="size-3.5" />
          {isZh ? "组织设置" : "Org settings"}
        </Button>
      </div>

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {info && (
        <Alert variant="success">
          <AlertDescription>{info}</AlertDescription>
        </Alert>
      )}

      <SectionCard
        title={isZh ? "组织成员" : "Organization members"}
        action={members ? <Badge variant="outline" size="sm">{members.length}</Badge> : null}
        rows
      >
        {!members ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : members.length === 0 ? (
          <div className="p-6">
            <EmptyState>
              <EmptyHeader>
                <EmptyTitle>{isZh ? "暂无成员记录" : "No members found"}</EmptyTitle>
                <EmptyDescription>
                  {isZh ? "未查询到可展示的组织成员。" : "No organization members to display."}
                </EmptyDescription>
              </EmptyHeader>
            </EmptyState>
          </div>
        ) : (
          members.map((member) => {
            const isMe = member.userId === currentUserId;
            const allowRemove = isMe || (canManage && (member.role !== "owner" || myRole === "owner"));
            return (
              <div key={member.userId} className="flex items-start gap-3 px-4 py-3">
                <Avatar className="size-8 shrink-0">
                  {member.image && <AvatarImage src={member.image} alt={member.name} />}
                  <AvatarFallback>{initials(member.name, member.email)}</AvatarFallback>
                </Avatar>
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground">{member.name}</span>
                    {isMe && <Badge variant="secondary" size="sm">{isZh ? "你" : "You"}</Badge>}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">{member.email}</div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {member.teams.length === 0 ? (
                      <span className="text-xs text-muted-foreground">
                        {isZh ? "暂未加入 Space" : "No spaces"}
                      </span>
                    ) : (
                      member.teams.map((t) => (
                        <ActionChip
                          key={t.id}
                          className="h-5 rounded-md px-1.5 text-[11px]"
                          onClick={() => onNavigate(`/${orgSlug}/${t.handle}/members`)}
                        >
                          {t.name}
                        </ActionChip>
                      ))
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {canManage && !isMe ? (
                    <RoleSelector
                      value={member.role}
                      allowTopRole={myRole === "owner"}
                      isZh={isZh}
                      onChange={(next) => void handleRoleChange(member, next)}
                    />
                  ) : (
                    <Badge variant="outline" size="sm">{labels[member.role]}</Badge>
                  )}
                  {allowRemove && (
                    <Button variant="outline" size="xs" onClick={() =>
                        confirmDelete({
                          title: isMe
                            ? isZh
                              ? "退出这个组织？"
                              : "Leave this organization?"
                            : isZh
                              ? `移除「${member.name}」？`
                              : `Remove “${member.name}”?`,
                          description: isMe
                            ? isZh
                              ? "你会同时退出组织里的所有 Space，重新加入需要新的邀请。"
                              : "You leave all of its Spaces too, and need a new invite to come back."
                            : isZh
                              ? "对方会同时移出组织里的所有 Space，重新加入需要新的邀请。"
                              : "They leave all of its Spaces too, and need a new invite to come back.",
                          action: isMe ? (isZh ? "退出" : "Leave") : isZh ? "移除" : "Remove",
                          onDelete: () => handleRemove(member),
                        })
                      }>
                      {isMe ? (isZh ? "退出" : "Leave") : isZh ? "移除" : "Remove"}
                    </Button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </SectionCard>
      {confirmDeleteDialog}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /:org/settings                                                             */
/* -------------------------------------------------------------------------- */

export function CloudWebOrgSettingsView({
  client,
  orgSlug,
  onNavigate,
  onWorkspaceChanged,
}: {
  client: CloudWebClient;
  orgSlug: string;
  onNavigate: (path: string) => void;
  onWorkspaceChanged: () => Promise<void>;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [detail, setDetail] = useState<CloudOrgDetail | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState(orgSlug);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    client
      .getOrg(orgSlug)
      .then((res) => {
        if (!cancelled) {
          setDetail(res);
          setName(res.org.name);
          setSlug(res.org.slug);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof CloudWebApiError ? err.message : isZh ? "加载组织设置失败。" : "Could not load organization settings.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, isZh, orgSlug]);

  const canManage = canManageRole(detail?.org.role);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !canManage || saving) return;
    const changes: { name?: string; slug?: string } = {};
    if (name.trim() && name.trim() !== detail.org.name) changes.name = name.trim();
    if (slug.trim() && slug.trim() !== detail.org.slug) changes.slug = slug.trim();
    if (!Object.keys(changes).length) return;

    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      const res = await client.renameOrg(orgSlug, changes);
      await onWorkspaceChanged();
      setDetail((prev) => (prev ? { ...prev, org: { ...prev.org, name: res.org.name, slug: res.org.slug } } : prev));
      setSavedMsg(isZh ? "组织设置已保存。" : "Organization settings saved.");
      if (changes.slug && changes.slug !== orgSlug) {
        onNavigate(`/${changes.slug}/settings`);
      }
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "保存失败，请检查名称或域名标识是否已被占用。" : "Could not save organization settings.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-lg font-semibold text-foreground">
            {detail ? `${detail.org.name} · ${isZh ? "组织设置" : "Organization settings"}` : isZh ? "组织设置" : "Organization settings"}
          </h2>
          <p className="mt-1 mb-0 text-xs text-muted-foreground">
            {isZh ? "管理组织名称、专属路径以及组织下的 Space。" : "Manage your organization's display name, URL slug, and spaces."}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => onNavigate(`/${orgSlug}/people`)}>
          <Users className="size-3.5" />
          {isZh ? "成员管理" : "People"}
        </Button>
      </div>

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {savedMsg && (
        <Alert variant="success">
          <AlertDescription>{savedMsg}</AlertDescription>
        </Alert>
      )}

      {!detail ? (
        <CardFrame>
          <CardPanel className="space-y-4 p-5">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </CardPanel>
        </CardFrame>
      ) : (
        <>
          <SectionCard
            title={isZh ? "基本信息" : "General"}
            description={
              canManage
                ? undefined
                : isZh
                  ? "只有组织管理员可以修改以下配置。"
                  : "Only organization admins can update these settings."
            }
            actions={
              canManage ? (
                <Button type="submit" form="cloud-org-general-form" variant="primary" size="sm" disabled={saving}>
                  {saving ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存更改" : "Save changes"}
                </Button>
              ) : null
            }
          >
            <form id="cloud-org-general-form" onSubmit={handleSave} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">{isZh ? "组织名称" : "Organization name"}</label>
                <Input
                  value={name}
                  disabled={!canManage}
                  maxLength={60}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-foreground">{isZh ? "专属链接路径" : "URL slug"}</label>
                <div className="flex items-center gap-2">
                  <span className="shrink-0 font-mono text-xs text-muted-foreground">{cloudHostLabel(client.apiOrigin)}/</span>
                  <Input
                    value={slug}
                    disabled={!canManage}
                    onChange={(e) => setSlug(asHandle(e.target.value))}
                    required
                    className="font-mono"
                  />
                </div>
                <p className="m-0 text-xs text-muted-foreground">
                  {isZh ? "更改链接路径后，旧的组织链接将不再自动跳转。" : "Changing the slug updates all space links in this organization."}
                </p>
              </div>
            </form>
          </SectionCard>

          <SectionCard
            title={isZh ? "组织下的 Space" : "Spaces in this organization"}
            rows
          >
            {detail.teams.length === 0 ? (
              <div className="p-4 text-xs text-muted-foreground">
                {isZh ? "该组织下还没有 Space。" : "No spaces in this organization yet."}
              </div>
            ) : (
              detail.teams.map((team) => (
                <div key={team.id} className="flex items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-foreground">{team.name}</div>
                    <div className="flex text-xs text-muted-foreground">
                      <span className="truncate">{cloudHostLabel(client.apiOrigin)}/{orgSlug}/{team.handle}</span>
                      <span className="shrink-0 whitespace-pre"> · {team.members} {isZh ? "位成员" : "members"}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button variant="ghost" size="xs" onClick={() => onNavigate(`/${orgSlug}/${team.handle}/members`)}>
                      {isZh ? "成员" : "Members"}
                    </Button>
                    <Button variant="outline" size="xs" onClick={() => onNavigate(`/${orgSlug}/${team.handle}/settings`)}>
                      {isZh ? "设置" : "Settings"}
                    </Button>
                  </div>
                </div>
              ))
            )}
          </SectionCard>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /:org/:team/members                                                        */
/* -------------------------------------------------------------------------- */

export function CloudWebTeamMembersView({
  client,
  orgSlug,
  teamHandle,
  teams,
  currentUserId,
  onNavigate,
  onWorkspaceChanged,
}: {
  client: CloudWebClient;
  orgSlug: string;
  teamHandle: string;
  teams: CloudWebTeam[];
  currentUserId: string;
  onNavigate: (path: string) => void;
  onWorkspaceChanged: () => Promise<void>;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();
  const labels = useMemo(() => roleLabelMap(isZh), [isZh]);

  const team = useMemo(
    () =>
      teams.find(
        (t) =>
          (t.org?.slug?.toLowerCase() === orgSlug || !t.org) &&
          (t.handle?.toLowerCase() === teamHandle || t.slug.toLowerCase() === teamHandle),
      ) ?? null,
    [orgSlug, teamHandle, teams],
  );

  const myRole = normalizeRole(team?.role);
  const canManage = canManageRole(myRole);

  const [members, setMembers] = useState<CloudTeamMember[] | null>(null);
  const [requests, setRequests] = useState<CloudJoinRequest[]>([]);
  const [invitations, setInvitations] = useState<CloudPendingInvitation[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [inviting, setInviting] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!team) return;
    setError(null);
    try {
      const [memberList, reqList, invList] = await Promise.all([
        client.listTeamMembers(team.id),
        canManage ? client.listJoinRequests(team.id).catch(() => []) : Promise.resolve([]),
        canManage ? client.listTeamInvitations(team.id).catch(() => []) : Promise.resolve([]),
      ]);
      setMembers(memberList);
      setRequests(reqList);
      setInvitations(invList.filter((inv) => inv.status === "pending"));
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "加载 Space 成员失败。" : "Could not load space members.");
      setMembers([]);
    }
  }, [canManage, client, isZh, team]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!team) {
    return (
      <div className="mx-auto w-full max-w-2xl">
        <EmptyState>
          <EmptyHeader>
            <EmptyTitle>{isZh ? "未找到这个 Space" : "Space not found"}</EmptyTitle>
            <EmptyDescription>
              {isZh ? "你可能尚未加入此 Space，或链接路径已变更。" : "You may not have access to this space, or its URL changed."}
            </EmptyDescription>
          </EmptyHeader>
        </EmptyState>
      </div>
    );
  }

  const inviteRoleItems: Record<string, string> = {
    member: labels.member,
    admin: labels.admin,
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = inviteEmail.trim();
    if (!target || inviting) return;
    setInviting(true);
    setError(null);
    setInfo(null);
    try {
      const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target);
      if (isEmail) {
        await client.inviteToTeam(team.id, target, inviteRole);
        setInfo(isZh ? `已向 ${target} 发送邀请邮件。` : `Invitation sent to ${target}.`);
      } else {
        await client.addTeamMember(team.id, target, inviteRole);
        setInfo(isZh ? `已将 ${target} 加入 Space。` : `Added ${target} to the space.`);
      }
      setInviteEmail("");
      await load();
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "邀请或添加成员失败。" : "Could not invite or add member.");
    } finally {
      setInviting(false);
    }
  };

  const handleCopyInviteLink = async (id: string) => {
    const url = `${window.location.origin}/invite/${encodeURIComponent(id)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-lg font-semibold text-foreground">
            {team.name} · {isZh ? "Space 成员" : "Members"}
          </h2>
          <p className="mt-1 mb-0 text-xs text-muted-foreground">
            {orgSlug}/{teamHandle}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => onNavigate(`/${orgSlug}/${teamHandle}/settings`)}>
          <Settings className="size-3.5" />
          {isZh ? "Space 设置" : "Space settings"}
        </Button>
      </div>

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {info && (
        <Alert variant="success">
          <AlertDescription>{info}</AlertDescription>
        </Alert>
      )}

      {canManage && (
        <SectionCard
          title={isZh ? "邀请或添加成员" : "Invite or add people"}
          description={isZh ? "输入邮箱发送邀请链接，或输入用户名直接加入。" : "Enter an email to send an invite, or a username to add them right away."}
        >
          <form onSubmit={handleInvite} className="flex flex-wrap gap-2">
            <Input
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder={isZh ? "同事邮箱或用户名…" : "Email or username…"}
              className="basis-full @lg:flex-1"
            />
            <Select
              value={inviteRole}
              items={inviteRoleItems}
              onValueChange={(v) => {
                if (v === "member" || v === "admin") setInviteRole(v);
              }}
            >
              <SelectTrigger className="w-28 flex-1 @lg:flex-none">
                <SelectValue>{inviteRoleItems[inviteRole]}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="member">{labels.member}</SelectItem>
                <SelectItem value="admin">{labels.admin}</SelectItem>
              </SelectPopup>
            </Select>
            <Button type="submit" variant="primary" size="default" disabled={inviting || !inviteEmail.trim()}>
              <UserPlus className="size-4" />
              {inviting ? (isZh ? "处理中…" : "Sending…") : isZh ? "发送邀请" : "Invite"}
            </Button>
          </form>
        </SectionCard>
      )}

      {canManage && requests.length > 0 && (
        <SectionCard
          title={isZh ? `待审批加入申请（${requests.length}）` : `Join requests (${requests.length})`}
          rows
        >
          {requests.map((req) => (
            <div key={req.userId} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-foreground">{req.name}</div>
                <div className="truncate text-xs text-muted-foreground">{req.email}</div>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="primary"
                  size="xs"
                  onClick={() => void client.approveJoinRequest(team.id, req.userId).then(load)}
                >
                  <Check className="size-3.5" />
                  {isZh ? "批准" : "Approve"}
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => void client.declineJoinRequest(team.id, req.userId).then(load)}
                >
                  {isZh ? "拒绝" : "Decline"}
                </Button>
              </div>
            </div>
          ))}
        </SectionCard>
      )}

      {canManage && invitations.length > 0 && (
        <SectionCard
          title={isZh ? `待接受的邀请（${invitations.length}）` : `Pending invitations (${invitations.length})`}
          rows
        >
          {invitations.map((inv) => (
            <div key={inv.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <Mail className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate text-sm text-foreground">{inv.email}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button variant="outline" size="xs" onClick={() => void handleCopyInviteLink(inv.id)}>
                  {copiedId === inv.id ? <Check className="size-3" /> : <Copy className="size-3" />}
                  {copiedId === inv.id ? (isZh ? "已复制" : "Copied") : isZh ? "复制链接" : "Copy link"}
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    confirmDelete({
                      title: isZh ? `撤销给「${inv.email}」的邀请？` : `Revoke the invitation to “${inv.email}”?`,
                      description: isZh
                        ? "邀请链接会马上失效，无法恢复。需要时可以重新邀请。"
                        : "The link stops working and can't be restored. You can invite them again.",
                      action: isZh ? "撤销" : "Revoke",
                      onDelete: () => client.cancelTeamInvitation(team.id, inv.id).then(load),
                    })
                  }
                >
                  {isZh ? "撤销" : "Revoke"}
                </Button>
              </div>
            </div>
          ))}
        </SectionCard>
      )}

      <SectionCard
        title={isZh ? "Space 成员" : "Space members"}
        action={members ? <Badge variant="outline" size="sm">{members.length}</Badge> : null}
        rows
      >
        {!members ? (
          <div className="space-y-3 p-4">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : (
          members.map((member) => {
            const role = normalizeRole(member.role);
            const isMe = member.userId === currentUserId;
            return (
              <div key={member.userId} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <Avatar className="size-8 shrink-0">
                    {member.image && <AvatarImage src={member.image} alt={member.name} />}
                    <AvatarFallback>{initials(member.name, member.email)}</AvatarFallback>
                  </Avatar>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium text-foreground">{member.name}</span>
                      {isMe && <Badge variant="secondary" size="sm">{isZh ? "你" : "You"}</Badge>}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">{member.email}</div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {canManage && !isMe ? (
                    <RoleSelector
                      value={role}
                      allowTopRole={myRole === "owner"}
                      isZh={isZh}
                      onChange={(next) =>
                        void client
                          .setTeamRole(team.id, member.userId, next)
                          .then(load)
                          .catch((err) => setError(err instanceof CloudWebApiError ? err.message : "Failed"))
                      }
                    />
                  ) : (
                    <Badge variant="outline" size="sm">{labels[role]}</Badge>
                  )}
                  {isMe ? (
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() =>
                        confirmDelete({
                          title: isZh ? `退出「${team.name}」？` : `Leave “${team.name}”?`,
                          description: isZh
                            ? "之后看不到这个 Space 的任务和文档，重新加入需要新的邀请。"
                            : "You lose access to its tasks and docs, and need a new invite to come back.",
                          action: isZh ? "退出" : "Leave",
                          onDelete: async () => {
                            await client.leaveTeam(team.id);
                            await onWorkspaceChanged();
                            onNavigate("/");
                          },
                        })
                      }
                    >
                      {isZh ? "退出" : "Leave"}
                    </Button>
                  ) : canManage && (role !== "owner" || myRole === "owner") ? (
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() =>
                        confirmDelete({
                          title: isZh ? `移除「${member.name}」？` : `Remove “${member.name}”?`,
                          description: isZh
                            ? "对方会失去这个 Space 的访问权限，重新加入需要新的邀请。"
                            : "They lose access to this Space, and need a new invite to come back.",
                          action: isZh ? "移除" : "Remove",
                          onDelete: () => client.removeTeamMember(team.id, member.userId).then(load),
                        })
                      }
                    >
                      {isZh ? "移除" : "Remove"}
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </SectionCard>
      {confirmDeleteDialog}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /:org/:team/settings                                                       */
/* -------------------------------------------------------------------------- */

export function CloudWebTeamSettingsView({
  client,
  orgSlug,
  teamHandle,
  teams,
  onNavigate,
  onWorkspaceChanged,
}: {
  client: CloudWebClient;
  orgSlug: string;
  teamHandle: string;
  teams: CloudWebTeam[];
  onNavigate: (path: string) => void;
  onWorkspaceChanged: () => Promise<void>;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const team = useMemo(
    () =>
      teams.find(
        (t) =>
          (t.org?.slug?.toLowerCase() === orgSlug || !t.org) &&
          (t.handle?.toLowerCase() === teamHandle || t.slug.toLowerCase() === teamHandle),
      ) ?? null,
    [orgSlug, teamHandle, teams],
  );

  const role = normalizeRole(team?.role);
  const canManage = canManageRole(role);

  const [name, setName] = useState(team?.name ?? "");
  const [refKey, setRefKey] = useState(team?.key ?? "");
  const [handle, setHandle] = useState(team?.handle ?? team?.slug ?? teamHandle);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [deleteOpen, setDeleteOpen] = useState(false);

  useEffect(() => {
    if (!team) return;
    setName(team.name);
    setRefKey(team.key ?? "");
    setHandle(team.handle ?? team.slug);
  }, [team]);

  if (!team) {
    return (
      <div className="mx-auto w-full max-w-2xl">
        <EmptyState>
          <EmptyHeader>
            <EmptyTitle>{isZh ? "未找到这个 Space" : "Space not found"}</EmptyTitle>
            <EmptyDescription>
              {isZh ? "你可能尚未加入此 Space，或链接路径已变更。" : "You may not have access to this space, or its URL changed."}
            </EmptyDescription>
          </EmptyHeader>
        </EmptyState>
      </div>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage || saving) return;
    const changes: { name?: string; key?: string; handle?: string } = {};
    if (name.trim() && name.trim() !== team.name) changes.name = name.trim();
    if (refKey.trim() && refKey.trim() !== (team.key ?? "")) changes.key = refKey.trim().toUpperCase();
    if (handle.trim() && handle.trim() !== (team.handle ?? team.slug)) changes.handle = handle.trim();
    if (!Object.keys(changes).length) return;

    setSaving(true);
    setError(null);
    setSavedMsg(null);
    try {
      await client.renameTeam(team.id, changes);
      await onWorkspaceChanged();
      setSavedMsg(isZh ? "Space 设置已保存。" : "Space settings saved.");
      if (changes.handle) {
        onNavigate(`/${orgSlug}/${changes.handle}/settings`);
      }
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "保存 Space 设置失败。" : "Could not save space settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleLeave = async () => {
    setError(null);
    try {
      await client.leaveTeam(team.id);
      await onWorkspaceChanged();
      onNavigate("/");
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "退出 Space 失败。" : "Could not leave space.");
    }
  };

  const handleDelete = async () => {
    setError(null);
    try {
      await client.deleteTeam(team.id, team.name.trim());
      await onWorkspaceChanged();
      onNavigate("/");
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "删除 Space 失败。" : "Could not delete space.");
    }
  };

  return (
    <div className="mx-auto w-full max-w-2xl space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="m-0 text-lg font-semibold text-foreground">
            {team.name} · {isZh ? "Space 设置" : "Space settings"}
          </h2>
          <p className="mt-1 mb-0 text-xs text-muted-foreground">
            {cloudHostLabel(client.apiOrigin)}/{orgSlug}/{team.handle ?? team.slug}
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={() => onNavigate(`/${orgSlug}/${teamHandle}/members`)}>
          <Users className="size-3.5" />
          {isZh ? "成员管理" : "Members"}
        </Button>
      </div>

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {savedMsg && (
        <Alert variant="success">
          <AlertDescription>{savedMsg}</AlertDescription>
        </Alert>
      )}

      <SectionCard
        title={isZh ? "基本配置" : "General"}
        actions={
          canManage ? (
            <Button type="submit" form="cloud-team-general-form" variant="primary" size="sm" disabled={saving}>
              {saving ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存更改" : "Save changes"}
            </Button>
          ) : null
        }
      >
        <form id="cloud-team-general-form" onSubmit={handleSave} className="space-y-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">{isZh ? "Space 名称" : "Space name"}</label>
            <Input value={name} disabled={!canManage} maxLength={60} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-foreground">{isZh ? "任务编号前缀" : "Reference key"}</label>
            <Input
              value={refKey}
              disabled={!canManage}
              onChange={(e) => setRefKey(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))}
              placeholder="OFF"
              className="w-36 font-mono uppercase"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-foreground">{isZh ? "Space 链接" : "Space URL"}</label>
            <div className="flex flex-wrap items-center gap-2">
              <span className="max-w-full truncate font-mono text-xs text-muted-foreground">{cloudHostLabel(client.apiOrigin)}/{orgSlug}/</span>
              <Input
                value={handle}
                disabled={!canManage}
                onChange={(e) => setHandle(asHandle(e.target.value))}
                required
                className="min-w-48 flex-1 font-mono"
              />
            </div>
          </div>
        </form>
      </SectionCard>

      <CloudWebSpaceImSync client={client} team={team} isZh={isZh} />

      <SectionCard
        title={isZh ? "退出与危险操作" : "Leave & danger zone"}
        rows
      >
        <div className="flex items-center justify-between gap-3 px-4 py-3.5">
          <div className="min-w-0">
            <div className="text-sm font-medium text-foreground">{isZh ? `退出 ${team.name}` : `Leave ${team.name}`}</div>
            <div className="text-xs text-muted-foreground">
              {isZh ? "退出后你将无法再查看该 Space 的任务与文档。" : "You will lose access to this space's tasks and docs."}
            </div>
          </div>
          <Button variant="outline" size="xs" onClick={() =>
              confirmDelete({
                title: isZh ? `退出「${team.name}」？` : `Leave “${team.name}”?`,
                description: isZh
                  ? "之后看不到这个 Space 的任务和文档，重新加入需要新的邀请。"
                  : "You lose access to its tasks and docs, and need a new invite to come back.",
                action: isZh ? "退出" : "Leave",
                onDelete: handleLeave,
              })
            }>
            {isZh ? "退出 Space" : "Leave"}
          </Button>
        </div>
        {role === "owner" && (
          <div className="flex items-center justify-between gap-3 px-4 py-3.5">
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">{isZh ? `删除 ${team.name}` : `Delete ${team.name}`}</div>
              <div className="text-xs text-muted-foreground">
                {isZh ? "永久删除此 Space 及所有任务、文档和记录，不可恢复。" : "Permanently delete this space and all its tasks and docs."}
              </div>
            </div>
            <Button variant="destructive" size="xs" onClick={() => setDeleteOpen(true)}>
              <Trash2 className="size-3.5" />
              {isZh ? "删除 Space" : "Delete"}
            </Button>
          </div>
        )}
      </SectionCard>

      <ConfirmDialog
        testId="cloud-team-delete-confirm"
        title={isZh ? `删除「${team.name}」？` : `Delete “${team.name}”?`}
        description={
          isZh
            ? "里面的任务、文档和记录会一起删除，无法恢复。输入 Space 的完整名称来确认。"
            : "Its tasks, docs and records are deleted with it. This can't be undone. Type the exact space name to confirm."
        }
        action={isZh ? "删除" : "Delete"}
        typeToConfirm={team.name}
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        onConfirm={handleDelete}
      />
      {confirmDeleteDialog}
    </div>
  );
}
