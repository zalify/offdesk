import React, { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  Link2,
  QrCode,
  Trash2,
  UserMinus,
  Users,
} from "lucide-react";
import * as QRCode from "qrcode";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  IconButton,
  Separator,
  useConfirmDelete,
} from "@/components/odk-ui";
import {
  createSpaceInvite,
  listSpaceInvites,
  listSpaceMembers,
  removeSpaceMember,
  revokeSpaceInvite,
  type CreatedSpaceInvite,
  type SpaceInviteSummary,
  type SpaceMembersResponse,
} from "@/lib/spaceMembersApi";

export interface PrecisionSpaceMembersDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  spaceId: string | null;
  spaceName: string;
  currentUserId?: string | null;
  isZh?: boolean;
  onMembersChanged?: () => void;
}

function formatDateShort(ms: number | null | undefined, isZh: boolean): string {
  if (!ms) return isZh ? "永不过期" : "Never expires";
  try {
    return new Date(ms).toLocaleDateString(isZh ? "zh-CN" : "en-US", {
      month: "short",
      day: "numeric",
    });
  } catch {
    return "";
  }
}

export function PrecisionSpaceMembersDialog({
  open,
  onOpenChange,
  spaceId,
  spaceName,
  currentUserId,
  isZh = true,
  onMembersChanged,
}: PrecisionSpaceMembersDialogProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<SpaceMembersResponse | null>(null);
  const [invites, setInvites] = useState<SpaceInviteSummary[]>([]);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [latestInvite, setLatestInvite] = useState<CreatedSpaceInvite | null>(
    null,
  );
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [copied, setCopied] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!spaceId) return;
    setLoading(true);
    setError(null);
    try {
      const membersResp = await listSpaceMembers(spaceId);
      // A Hub that answers another shape (an older one) is said so, not a crash
      if (!membersResp?.owner || !Array.isArray(membersResp.members)) {
        throw new Error(
          isZh
            ? "这台 Hub 没有列出成员，更新 Hub 后再试。"
            : "This Hub didn't list the members. Update it and try again.",
        );
      }
      setData(membersResp);
      if (membersResp.is_owner) {
        const invList = await listSpaceInvites(spaceId);
        setInvites(Array.isArray(invList) ? invList : []);
      } else {
        setInvites([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [isZh, spaceId]);

  useEffect(() => {
    if (!open || !spaceId) return;
    setLatestInvite(null);
    setQrDataUrl(null);
    setShowQr(false);
    setCopied(false);
    void load();
  }, [open, spaceId, load]);

  useEffect(() => {
    if (!latestInvite?.url) {
      setQrDataUrl(null);
      return;
    }
    let cancelled = false;
    QRCode.toString(latestInvite.url, {
      type: "svg",
      margin: 2,
      color: { dark: "#0c0c0b", light: "#ffffff" },
    })
      .then((svg: string) => {
        if (!cancelled) {
          setQrDataUrl(
            `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
          );
        }
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [latestInvite?.url]);

  const handleGenerateInvite = async () => {
    if (!spaceId || creatingInvite) return;
    setCreatingInvite(true);
    setError(null);
    try {
      const created = await createSpaceInvite(spaceId);
      // Prefer the browser's current origin if Hub base_url is localhost/internal.
      const resolvedUrl =
        typeof window !== "undefined" &&
        window.location.origin.startsWith("http") &&
        !/^(https?:\/\/)?(localhost|127\.0\.0\.1)/i.test(window.location.origin)
          ? `${window.location.origin}/?space_invite=${encodeURIComponent(created.token)}`
          : created.url;
      setLatestInvite({ ...created, url: resolvedUrl });
      setInvites((prev) => [
        {
          id: created.id,
          space_id: created.space_id,
          created_at: created.created_at,
          expires_at: created.expires_at,
        },
        ...prev,
      ]);
      try {
        await navigator.clipboard.writeText(resolvedUrl);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2000);
      } catch {
        // clipboard may be blocked in non-HTTPS contexts
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleCopyInvite = async () => {
    if (!latestInvite?.url) return;
    try {
      await navigator.clipboard.writeText(latestInvite.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const handleRevokeInvite = async (inviteId: string) => {
    if (!spaceId || busyId) return;
    setBusyId(inviteId);
    setError(null);
    try {
      await revokeSpaceInvite(spaceId, inviteId);
      setInvites((prev) => prev.filter((i) => i.id !== inviteId));
      if (latestInvite?.id === inviteId) {
        setLatestInvite(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveMember = async (memberUserId: string) => {
    if (!spaceId || busyId) return;
    setBusyId(memberUserId);
    setError(null);
    try {
      await removeSpaceMember(spaceId, memberUserId);
      setData((prev) =>
        prev
          ? {
              ...prev,
              members: prev.members.filter((m) => m.user_id !== memberUserId),
            }
          : prev,
      );
      onMembersChanged?.();
      if (memberUserId === currentUserId) {
        onOpenChange(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Users size={16} />
          <span>
            {isZh
              ? `${spaceName} · 成员与邀请`
              : `${spaceName} · Members & Invites`}
          </span>
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? "受邀的人只能看到这个项目的 AI 员工、对话、产出和任务；他们发的消息会标上名字。"
            : "Invited members only see Agents, chats, Artifacts, and Tasks inside this project. Messages automatically show who sent them."}
        </DialogDescription>
      </DialogHeader>

      <DialogBody
        className="flex flex-col gap-4 pt-1"
        data-testid="precision-space-members-dialog"
      >
          {error ? (
            <Alert variant="error">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}

          {/* Invite section (Owner only) */}
          {data?.is_owner ? (
            <div className="flex flex-col gap-2.5 rounded-xl border border-border-outline bg-surface-muted/40 p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex flex-col">
                  <span className="text-[13px] font-medium text-foreground">
                    {isZh ? "邀请同事加入这个项目" : "Invite colleagues"}
                  </span>
                  <span className="text-[11.5px] text-foreground-muted">
                    {isZh
                      ? "发链接即可：浏览器直接打开，或在桌面端 / 手机端粘贴链接、扫码加入"
                      : "Share the link: open in browser, or paste / scan QR in Desktop or Mobile app"}
                  </span>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={creatingInvite}
                  onClick={() => void handleGenerateInvite()}
                  data-testid="space-generate-invite-btn"
                >
                  <Link2 size={13} />
                  <span>
                    {creatingInvite
                      ? isZh
                        ? "生成中…"
                        : "Creating…"
                      : isZh
                        ? "生成邀请链接"
                        : "Create invite link"}
                  </span>
                </Button>
              </div>

              {latestInvite ? (
                <div className="flex flex-col gap-2 rounded-lg border border-border-outline bg-surface p-2.5">
                  <div className="flex items-center gap-1.5">
                    <code
                      className="min-w-0 flex-1 truncate rounded bg-surface-muted px-2 py-1 font-mono text-[11.5px] text-foreground"
                      data-testid="space-invite-url-text"
                    >
                      {latestInvite.url}
                    </code>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => void handleCopyInvite()}
                      data-testid="space-invite-copy-btn"
                    >
                      {copied ? <Check size={12} /> : <Copy size={12} />}
                      <span>
                        {copied
                          ? isZh
                            ? "已复制"
                            : "Copied"
                          : isZh
                            ? "复制"
                            : "Copy"}
                      </span>
                    </Button>
                    {qrDataUrl ? (
                      <IconButton
                        variant={showQr ? "secondary" : "ghost"}
                        size="icon-xs"
                        aria-label={isZh ? "显示二维码" : "Toggle QR code"}
                        onClick={() => setShowQr((v) => !v)}
                        data-testid="space-invite-qr-btn"
                      >
                        <QrCode size={13} />
                      </IconButton>
                    ) : null}
                  </div>
                  {showQr && qrDataUrl ? (
                    <div className="flex flex-col items-center gap-1.5 py-2">
                      <img
                        src={qrDataUrl}
                        alt={isZh ? "项目邀请二维码" : "Project invite QR code"}
                        className="size-44 rounded-lg border border-border-outline bg-white p-1.5"
                      />
                      <span className="text-[11px] text-foreground-muted">
                        {isZh
                          ? "手机 Offdesk App 扫码直接加入"
                          : "Scan with Offdesk Mobile App to join"}
                      </span>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {invites.length > 0 ? (
                <div className="flex flex-col gap-1 pt-1">
                  <span className="text-[11px] font-medium text-foreground-muted">
                    {isZh
                      ? `有效邀请链接（${invites.length}）`
                      : `Active invite links (${invites.length})`}
                  </span>
                  {invites.map((inv) => (
                    <div
                      key={inv.id}
                      className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs text-foreground-secondary hover:bg-surface"
                    >
                      <span className="truncate font-mono text-[11px]">
                        #{inv.id.slice(0, 8)} ·{" "}
                        {isZh ? "有效期至 " : "Expires "}
                        {formatDateShort(inv.expires_at, isZh)}
                      </span>
                      <Button
                        variant="ghost"
                        size="xs"
                        disabled={busyId === inv.id}
                        onClick={() =>
                          confirmDelete({
                            title: isZh ? "撤销这个邀请链接？" : "Revoke this invite link?",
                            description: isZh
                              ? "链接会马上失效，无法恢复。需要时可以重新生成。"
                              : "The link stops working and can't be restored. You can create a new one.",
                            action: isZh ? "撤销" : "Revoke",
                            onDelete: () => handleRevokeInvite(inv.id),
                          })
                        }
                        data-testid={`space-revoke-invite-${inv.id}`}
                      >
                        <Trash2 size={11.5} />
                        <span>{isZh ? "撤销" : "Revoke"}</span>
                      </Button>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}

          <Separator />

          {/* Member list */}
          <div className="flex flex-col gap-2">
            <span className="text-xs font-medium text-foreground-muted">
              {isZh
                ? `成员列表（${(data?.members.length ?? 0) + (data?.owner ? 1 : 0)}）`
                : `Members (${(data?.members.length ?? 0) + (data?.owner ? 1 : 0)})`}
            </span>

            {loading && !data ? (
              <div className="py-4 text-center text-xs text-foreground-muted">
                {isZh ? "加载成员中…" : "Loading members…"}
              </div>
            ) : data ? (
              <div className="flex max-h-[240px] flex-col gap-1.5 overflow-y-auto">
                {/* Owner row */}
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border-outline bg-surface px-2.5 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand/15 text-[11px] font-semibold text-brand">
                      {(data.owner.display_name || "O").slice(0, 1).toUpperCase()}
                    </span>
                    <span className="truncate text-[13px] font-medium text-foreground">
                      {data.owner.display_name}
                    </span>
                  </div>
                  <Badge variant="brand" size="sm">
                    {isZh ? "创建者" : "Owner"}
                  </Badge>
                </div>

                {/* Invited members */}
                {data.members.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-border-outline px-3 py-3 text-center text-xs text-foreground-muted">
                    {isZh
                      ? "还没有邀请成员。点击上方「生成邀请链接」分享给同事。"
                      : "No members yet. Create an invite link above to share with colleagues."}
                  </div>
                ) : (
                  data.members.map((member) => {
                    const isSelf = member.user_id === currentUserId;
                    const canRemove = data.is_owner || isSelf;
                    return (
                      <div
                        key={member.user_id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border-outline bg-surface px-2.5 py-2"
                        data-testid={`space-member-row-${member.user_id}`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-surface-hover text-[11px] font-semibold text-foreground-secondary">
                            {(member.display_name || "M")
                              .slice(0, 1)
                              .toUpperCase()}
                          </span>
                          <div className="flex min-w-0 flex-col">
                            <span className="truncate text-[13px] font-medium text-foreground">
                              {member.display_name}
                              {isSelf ? (isZh ? "（我）" : " (You)") : ""}
                            </span>
                            <span className="text-[11px] text-foreground-muted">
                              {isZh ? "加入于 " : "Joined "}
                              {formatDateShort(member.joined_at, isZh)}
                            </span>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Badge variant="secondary" size="sm">
                            {isZh ? "成员" : "Member"}
                          </Badge>
                          {canRemove ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              disabled={busyId === member.user_id}
                              onClick={() =>
                                confirmDelete({
                                  title: isSelf
                                    ? isZh
                                      ? "退出这个项目？"
                                      : "Leave this project?"
                                    : isZh
                                      ? `移除「${member.display_name}」？`
                                      : `Remove “${member.display_name}”?`,
                                  description: isSelf
                                    ? isZh
                                      ? "之后看不到这个项目的内容，重新加入需要新的邀请。"
                                      : "You lose access to this project, and need a new invite to come back."
                                    : isZh
                                      ? "对方会失去这个项目的访问权限，重新加入需要新的邀请。"
                                      : "They lose access to this project, and need a new invite to come back.",
                                  action: isSelf ? (isZh ? "退出" : "Leave") : isZh ? "移除" : "Remove",
                                  onDelete: () => handleRemoveMember(member.user_id),
                                })
                              }
                              data-testid={`space-remove-member-${member.user_id}`}
                            >
                              <UserMinus size={12} />
                              <span>
                                {isSelf
                                  ? isZh
                                    ? "退出"
                                    : "Leave"
                                  : isZh
                                    ? "移除"
                                    : "Remove"}
                              </span>
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            ) : null}
          </div>
          {confirmDeleteDialog}
        </DialogBody>
    </Dialog>
  );
}
