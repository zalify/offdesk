import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  ArrowLeft,
  Check,
  CheckCircle2,
  Circle,
  CircleX,
  Copy,
  Edit3,
  FileText,
  FolderKanban,
  Globe,
  Laptop,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Send,
} from "lucide-react";
import {
  CloudWebApiError,
  type CloudComment,
  type CloudConnectRequest,
  type CloudTopic,
  type CloudTopicPage,
  type CloudWebClient,
  type CloudWebMe,
  type CloudWebTask,
} from "@/lib/cloudWebApi";
import { renderSafeMarkdownHtml } from "@/lib/precisionChatMarkdown";
import { handleCloudWebMarkdownClick } from "@/lib/cloudDeepLinks";
import { useI18n } from "@/lib/i18n";
import { describeTaskStatusError, taskStatusLabel, type TaskCancelScope } from "@/lib/taskStatus";
import { TaskCancelMenuItems } from "@/components/TaskCancelMenuItems.web";
import { CommentMentionMenu, useCommentMentions } from "@/components/TaskCommentComposer.web";
import { waitingBotsNotice, withCloudBots } from "@/lib/commentMentions";
import type { CloudBot } from "@/lib/cloudClient";
import { CloudWebPublicChrome } from "./CloudWebPublicChrome.web";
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
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyDescription,
  EmptyHeader,
  EmptyState,
  EmptyTitle,
  IconButton,
  Input,
  Menu,
  MenuPopup,
  MenuTrigger,
  NoticeBanner,
  SegmentedControl,
  SegmentedControlItem,
  Skeleton,
  Spinner,
  Switch,
  Textarea,
  HtmlContent,
} from "@/components/odk-ui";

/** Teammates aren't suggested here. */
const NO_MEMBERS: never[] = [];
const CONNECT_CODE_RE = /^[A-F0-9]{12}$/;
const PROSE_CLASS =
  "odk-md max-w-none space-y-3 text-sm leading-relaxed text-foreground [&_h1]:mt-6 [&_h1]:text-xl [&_h1]:font-semibold [&_h2]:mt-5 [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:mt-4 [&_h3]:text-base [&_h3]:font-semibold [&_p]:my-2.5 [&_ul]:my-2.5 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5 [&_ol]:my-2.5 [&_ol]:list-decimal [&_ol]:space-y-1.5 [&_ol]:pl-5 [&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_a]:underline [&_a]:underline-offset-2";

function formatGroupedCode(code: string): string {
  return code.match(/.{1,4}/g)?.join(" ") ?? code;
}

function initials(name?: string | null): string {
  const src = (name || "?").trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function formatDateTime(iso: string | null | undefined, isZh: boolean): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString(isZh ? "zh-CN" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

/* -------------------------------------------------------------------------- */
/* /connect?code=...                                                          */
/* -------------------------------------------------------------------------- */

type ConnectViewState =
  | { kind: "loading" }
  | { kind: "ready"; request: CloudConnectRequest }
  | { kind: "expired" }
  | { kind: "one-hub" }
  | { kind: "connected" }
  | { kind: "error"; message: string };

export function CloudWebConnectView({
  client,
  me,
  code,
  onNavigate,
  onConnected,
}: {
  client: CloudWebClient;
  me: CloudWebMe;
  code: string;
  onNavigate: (path: string) => void;
  onConnected: () => Promise<void>;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const valid = CONNECT_CODE_RE.test(code);
  const [state, setState] = useState<ConnectViewState>({ kind: "loading" });
  const [approving, setApproving] = useState(false);

  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    setState({ kind: "loading" });
    client
      .getConnectRequest(code)
      .then((request) => {
        if (!cancelled) setState({ kind: "ready", request });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof CloudWebApiError && (err.status === 410 || err.status === 404 || err.status === 400)) {
          setState({ kind: "expired" });
        } else {
          setState({
            kind: "error",
            message: err instanceof CloudWebApiError ? err.message : isZh ? "无法加载配对请求，请重试。" : "Could not load pairing request.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [client, code, isZh, valid]);

  const handleApprove = async () => {
    setApproving(true);
    try {
      await client.approveConnect(code);
      await onConnected();
      setState({ kind: "connected" });
    } catch (err) {
      if (err instanceof CloudWebApiError && err.status === 409) {
        setState({ kind: "one-hub" });
      } else if (err instanceof CloudWebApiError && (err.status === 400 || err.status === 410)) {
        setState({ kind: "expired" });
      } else {
        setState({
          kind: "error",
          message: err instanceof CloudWebApiError ? err.message : isZh ? "授权连接失败，请重试。" : "Could not connect computer.",
        });
      }
    } finally {
      setApproving(false);
    }
  };

  return (
    <CloudWebPublicChrome onNavigate={onNavigate} showSignInAction={false}>
      <div className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
        {!valid ? (
          <CardFrame>
            <CardFrameHeader>
              <CardFrameTitle>{isZh ? "配对链接不完整" : "Incomplete pairing link"}</CardFrameTitle>
              <CardFrameDescription>
                {isZh ? "请从 Offdesk 桌面端重新点击「连接云端」打开完整的配对链接。" : "Open this page from the Offdesk desktop app to get a valid pairing code."}
              </CardFrameDescription>
            </CardFrameHeader>
            <CardPanel className="p-5">
              <Button variant="outline" fullWidth onClick={() => onNavigate("/")}>
                {isZh ? "返回工作台" : "Back to Offdesk"}
              </Button>
            </CardPanel>
          </CardFrame>
        ) : state.kind === "loading" ? (
          <div className="flex justify-center py-12">
            <Spinner />
          </div>
        ) : state.kind === "expired" ? (
          <CardFrame>
            <CardFrameHeader>
              <CardFrameTitle>{isZh ? "配对码已过期" : "Pairing code expired"}</CardFrameTitle>
              <CardFrameDescription>
                {isZh ? "每个配对码有效期为 10 分钟。请在桌面端重新生成后再试。" : "Pairing codes expire after 10 minutes. Generate a new code in the desktop app."}
              </CardFrameDescription>
            </CardFrameHeader>
            <CardPanel className="p-5">
              <Button variant="outline" fullWidth onClick={() => onNavigate("/")}>
                {isZh ? "返回工作台" : "Back to Offdesk"}
              </Button>
            </CardPanel>
          </CardFrame>
        ) : state.kind === "one-hub" ? (
          <CardFrame>
            <CardFrameHeader>
              <CardFrameTitle>{isZh ? "账号已绑定电脑" : "Computer already linked"}</CardFrameTitle>
              <CardFrameDescription>
                {isZh ? "当前账号已有绑定的在线 Hub，请先在「我的电脑」中管理设备。" : "This account already has a linked Hub. Manage devices under Computers."}
              </CardFrameDescription>
            </CardFrameHeader>
            <CardPanel className="p-5">
              <Button variant="primary" fullWidth onClick={() => onNavigate("/")}>
                {isZh ? "查看我的电脑" : "Open Computers"}
              </Button>
            </CardPanel>
          </CardFrame>
        ) : state.kind === "connected" ? (
          <CardFrame>
            <CardFrameHeader>
              <div className="flex items-center gap-2">
                <CheckCircle2 className="size-4 text-emerald-600" />
                <CardFrameTitle>{isZh ? "电脑已连接成功" : "Computer connected"}</CardFrameTitle>
              </div>
              <CardFrameDescription>
                {isZh ? "你的电脑现已接入 Offdesk Cloud，随时可在手机或网页端远程调度本地 AI 队友。" : "Your computer is now paired with Offdesk Cloud."}
              </CardFrameDescription>
            </CardFrameHeader>
            <CardPanel className="p-5">
              <Button variant="primary" fullWidth onClick={() => onNavigate("/")}>
                {isZh ? "前往工作台" : "Go to workspace"}
              </Button>
            </CardPanel>
          </CardFrame>
        ) : state.kind === "error" ? (
          <CardFrame>
            <CardFrameHeader>
              <CardFrameTitle>{isZh ? "连接遇到问题" : "Connection error"}</CardFrameTitle>
              <CardFrameDescription>{state.message}</CardFrameDescription>
            </CardFrameHeader>
            <CardPanel className="p-5">
              <Button variant="outline" fullWidth onClick={() => onNavigate("/")}>
                {isZh ? "返回工作台" : "Back to Offdesk"}
              </Button>
            </CardPanel>
          </CardFrame>
        ) : (
          <div className="space-y-4">
            <div className="text-center">
              <Badge variant="outline">
                <Laptop className="size-3" />
                {isZh ? "电脑配对确认" : "Computer pairing"}
              </Badge>
              <h1 className="mt-3 text-2xl font-semibold tracking-tight text-foreground">
                {isZh ? "确认将这台电脑连接到你的账号？" : "Connect this computer?"}
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {isZh
                  ? `即将以 ${me.user.name || me.user.email} 的身份授权连接。`
                  : `Signing in as ${me.user.name || me.user.email}.`}
              </p>
            </div>

            <CardFrame>
              <CardPanel className="space-y-5 p-6">
                <div className="rounded-xl border border-border bg-muted/50 px-4 py-5 text-center">
                  <div className="text-xs font-medium text-muted-foreground">
                    {isZh ? "请核对桌面端显示的配对码" : "Confirm this code matches your desktop app"}
                  </div>
                  <div className="mt-2 font-mono text-2xl font-semibold tracking-widest text-foreground">
                    {formatGroupedCode(state.request.code.toUpperCase())}
                  </div>
                  <div className="mt-2 font-mono text-xs text-muted-foreground">
                    Hub ID: {state.request.hubIdentity}
                  </div>
                </div>

                <ul className="m-0 list-none space-y-2 p-0 text-xs text-muted-foreground">
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-foreground" />
                    <span>{isZh ? "仅当这台电脑由你本人操作时才点击同意。" : "Only approve if you initiated this from your own computer."}</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-foreground" />
                    <span>{isZh ? "连接后可随时在「我的电脑」中断开授权。" : "You can revoke this computer anytime from Computers."}</span>
                  </li>
                </ul>

                <div className="space-y-2">
                  <Button variant="primary" size="lg" fullWidth disabled={approving} onClick={() => void handleApprove()}>
                    {approving ? (isZh ? "连接中…" : "Connecting…") : isZh ? "确认连接这台电脑" : "Connect computer"}
                  </Button>
                  <Button variant="ghost" size="default" fullWidth disabled={approving} onClick={() => onNavigate("/")}>
                    {isZh ? "这不是我的电脑" : "Cancel"}
                  </Button>
                </div>
              </CardPanel>
            </CardFrame>
          </div>
        )}
      </div>
    </CloudWebPublicChrome>
  );
}

/* -------------------------------------------------------------------------- */
/* /p/:ref, /me/p/:ref, /:org/p/:ref                                          */
/* -------------------------------------------------------------------------- */

export function CloudWebDocDetailView({
  client,
  docRef,
  onNavigate,
}: {
  client: CloudWebClient;
  docRef: string;
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [doc, setDoc] = useState<(CloudWebTask & { name?: string; publicToken?: string | null; tags?: string[] }) | null>(null);
  const [comments, setComments] = useState<CloudComment[]>([]);
  const [missing, setMissing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftBody, setDraftBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [postingComment, setPostingComment] = useState(false);
  const [togglingShare, setTogglingShare] = useState(false);
  const [copiedShare, setCopiedShare] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setMissing(false);
    try {
      const found = await client.getTask(docRef);
      setDoc(found);
      setDraftTitle(found.title || found.name || "");
      setDraftBody(found.text ?? found.description ?? "");
      const list = await client.listComments(found.id).catch(() => []);
      setComments(list);
    } catch {
      setMissing(true);
    }
  }, [client, docRef]);

  useEffect(() => {
    void load();
  }, [load]);

  const bodyText = doc?.text ?? doc?.description ?? "";
  const html = useMemo(() => (bodyText ? renderSafeMarkdownHtml(bodyText) : ""), [bodyText]);

  // The person's Bots: mentioning one hands it the task, on whichever computer it is
  const isTask = !!doc && doc.kind !== "doc";
  const [bots, setBots] = useState<CloudBot[]>([]);
  const [botNotice, setBotNotice] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setBotNotice(null);
    void client.listMyBots().then((mine) => {
      if (!cancelled) setBots(mine);
    });
    return () => {
      cancelled = true;
    };
  }, [client, docRef]);
  const mentionable = useMemo(() => withCloudBots([], isTask ? bots : []), [bots, isTask]);
  const mentions = useCommentMentions({
    value: commentText,
    onChange: setCommentText,
    agents: mentionable,
    members: NO_MEMBERS,
  });

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doc || saving) return;
    setSaving(true);
    setError(null);
    try {
      const updated = await client.updateTask({
        id: doc.id,
        title: draftTitle.trim(),
        name: draftTitle.trim(),
        text: draftBody,
        description: draftBody,
      });
      setDoc((prev) => (prev ? { ...prev, ...updated, title: draftTitle.trim(), text: draftBody } : prev));
      setEditing(false);
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "保存文档失败。" : "Could not save document.");
    } finally {
      setSaving(false);
    }
  };

  const handleSetStatus = async (status: string, cancelScope?: TaskCancelScope) => {
    if (!doc) return;
    setError(null);
    try {
      const updated = await client.updateTask({ id: doc.id, status, cancelScope });
      setDoc((prev) => (prev ? { ...prev, status: updated.status } : prev));
    } catch (err) {
      setError(describeTaskStatusError(err, isZh, "cloud"));
    }
  };

  const handleToggleShare = async (shared: boolean) => {
    if (!doc || togglingShare) return;
    setTogglingShare(true);
    setError(null);
    try {
      const updated = await client.shareDoc(doc.id, shared);
      setDoc((prev) => (prev ? { ...prev, publicToken: updated.publicToken ?? null } : prev));
    } catch {
      setError(isZh ? "更新公开分享状态失败。" : "Could not update sharing setting.");
    } finally {
      setTogglingShare(false);
    }
  };

  const handleCopyPublicLink = async () => {
    if (!doc?.publicToken) return;
    const url = `${window.location.origin}/s/${encodeURIComponent(doc.publicToken)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = commentText.trim();
    if (!doc || !clean || postingComment) return;
    setPostingComment(true);
    setError(null);
    try {
      const created = await client.addComment(doc.id, clean);
      setComments((prev) => [...prev, created]);
      setCommentText("");
      const handedTo = created.bots ?? [];
      const started = handedTo.filter((bot) => bot.online).map((bot) => bot.name);
      setBotNotice(
        [
          started.length > 0
            ? isZh
              ? `已交给 ${started.join("、")} 处理`
              : `Handed to ${started.join(", ")}.`
            : null,
          waitingBotsNotice(handedTo, isZh),
        ]
          .filter(Boolean)
          .join(isZh ? "；" : " ") || null,
      );
      // Its computer takes the task within a moment, which puts it in progress
      if (started.length > 0) {
        window.setTimeout(() => {
          void client
            .getTask(doc.id)
            .then((now) => setDoc((prev) => (prev?.id === now.id ? { ...prev, status: now.status } : prev)))
            .catch(() => {});
        }, 3000);
      }
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "发表评论失败。" : "Could not post comment.");
    } finally {
      setPostingComment(false);
    }
  };

  if (missing) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Button variant="ghost" size="sm" onClick={() => onNavigate("/")}>
          <ArrowLeft className="size-3.5" />
          {isZh ? "返回工作台" : "Back to workspace"}
        </Button>
        <EmptyState>
          <EmptyHeader>
            <EmptyTitle>{isZh ? "未找到该页面或任务" : "Page not found"}</EmptyTitle>
            <EmptyDescription>
              {isZh ? "它可能已被删除，或你当前没有访问权限。" : "It may have been deleted or you may not have access."}
            </EmptyDescription>
          </EmptyHeader>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={() => onNavigate("/")}>
          <ArrowLeft className="size-3.5" />
          {isZh ? "返回列表" : "Back"}
        </Button>
        {doc && (
          <div className="flex items-center gap-2">
            {doc.publicToken && (
              <Button variant="outline" size="xs" onClick={() => void handleCopyPublicLink()}>
                {copiedShare ? <Check className="size-3" /> : <Copy className="size-3" />}
                {copiedShare ? (isZh ? "已复制链接" : "Copied") : isZh ? "复制公开链接" : "Copy link"}
              </Button>
            )}
            <Button variant="outline" size="xs" onClick={() => setEditing((v) => !v)}>
              <Edit3 className="size-3" />
              {editing ? (isZh ? "取消编辑" : "Cancel") : isZh ? "编辑内容" : "Edit"}
            </Button>
            {doc.kind !== "doc" && (
              <Menu>
                <MenuTrigger
                  render={<IconButton aria-label={isZh ? "更多操作" : "More actions"} size="icon-xs" variant="outline" />}
                >
                  <MoreHorizontal className="size-3.5" />
                </MenuTrigger>
                <MenuPopup align="end">
                  <TaskCancelMenuItems
                    canceled={doc.status === "canceled"}
                    repeats={Boolean(doc.recurrence)}
                    isZh={isZh}
                    onCancel={(scope) => void handleSetStatus("canceled", scope)}
                    onReopen={() => void handleSetStatus("not-started")}
                  />
                </MenuPopup>
              </Menu>
            )}
          </div>
        )}
      </div>

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {!doc ? (
        <CardFrame>
          <CardPanel className="space-y-4 p-6">
            <Skeleton className="h-8 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-32 w-full" />
          </CardPanel>
        </CardFrame>
      ) : (
        <>
          <CardFrame>
            <CardFrameHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {doc.ref && <Badge variant="mono" size="sm">{doc.ref}</Badge>}
                  <Badge variant={doc.status === "done" ? "success" : "secondary"} size="sm">
                    {taskStatusLabel(doc.status, isZh)}
                  </Badge>
                  {(doc.tags ?? []).map((tag) => (
                    <Badge key={tag} variant="outline" size="sm">{tag}</Badge>
                  ))}
                </div>
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Globe className="size-3.5" />
                  <span>{isZh ? "公开分享" : "Public link"}</span>
                  <Switch
                    aria-label={isZh ? "开启或关闭公开分享" : "Toggle public link"}
                    checked={Boolean(doc.publicToken)}
                    disabled={togglingShare}
                    onCheckedChange={(checked) => void handleToggleShare(Boolean(checked))}
                  />
                </div>
              </div>
              {!editing && (
                <CardFrameTitle
                  className={`mt-2 text-xl font-semibold tracking-tight sm:text-2xl ${doc.status === "canceled" ? "text-muted-foreground line-through" : ""}`}
                >
                  {doc.title || doc.name}
                </CardFrameTitle>
              )}
            </CardFrameHeader>

            <CardPanel className="p-5 sm:p-6">
              {editing ? (
                <form onSubmit={handleSave} className="space-y-3">
                  <Input
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    placeholder={isZh ? "标题" : "Title"}
                    required
                  />
                  <Textarea
                    value={draftBody}
                    onChange={(e) => setDraftBody(e.target.value)}
                    rows={12}
                    placeholder={isZh ? "支持 Markdown 格式…" : "Write in Markdown…"}
                    className="font-mono text-xs"
                  />
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(false)}>
                      {isZh ? "取消" : "Cancel"}
                    </Button>
                    <Button type="submit" variant="primary" size="sm" disabled={saving}>
                      {saving ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存更改" : "Save"}
                    </Button>
                  </div>
                </form>
              ) : html ? (
                <HtmlContent
                  className={PROSE_CLASS}
                  onClick={(e) => handleCloudWebMarkdownClick(e, onNavigate)}
                  html={html}
                />
              ) : (
                <p className="m-0 text-sm text-muted-foreground">
                  {isZh ? "暂无正文内容，点击右上角「编辑内容」开始撰写。" : "No content yet. Click Edit to start writing."}
                </p>
              )}
            </CardPanel>
          </CardFrame>

          <CardFrame>
            <CardFrameHeader>
              <div className="flex items-center gap-2">
                <MessageSquare className="size-4 text-muted-foreground" />
                <CardFrameTitle>{isZh ? `评论与协作（${comments.length}）` : `Comments (${comments.length})`}</CardFrameTitle>
              </div>
            </CardFrameHeader>
            <CardPanel className="space-y-4 p-5">
              {comments.length === 0 ? (
                <p className="m-0 text-xs text-muted-foreground">
                  {isZh ? "还没有评论。在这里留下进展说明或 @ 队友讨论。" : "No comments yet."}
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {comments.map((c) => (
                    <div key={c.id} className="flex gap-3 py-3 first:pt-0 last:pb-0">
                      <Avatar className="size-7 shrink-0">
                        {c.author.image && <AvatarImage src={c.author.image} alt={c.author.name} />}
                        <AvatarFallback>{initials(c.author.name)}</AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-foreground">
                            {c.agent ? `${c.agent.name} · ${c.author.name}` : c.author.name}
                          </span>
                          {c.via === "mcp" && <Badge variant="outline" size="sm">MCP</Badge>}
                          <span className="text-[11px] text-muted-foreground">{formatDateTime(c.createdAt, isZh)}</span>
                        </div>
                        <HtmlContent
                          className={`${PROSE_CLASS} mt-1 text-sm`}
                          onClick={(e) => handleCloudWebMarkdownClick(e, onNavigate)}
                          html={renderSafeMarkdownHtml(c.body)}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <form onSubmit={handleAddComment} className="space-y-2 border-t border-border pt-4">
                {botNotice ? (
                  <NoticeBanner tone="neutral" title={botNotice} data-testid="comment-bot-notice" />
                ) : null}
                <div className="relative">
                  <CommentMentionMenu mentions={mentions} isZh={isZh} />
                  <Textarea
                    value={commentText}
                    onChange={(e) => mentions.onInput(e.currentTarget)}
                    onSelect={(e) => mentions.onSelect(e.currentTarget)}
                    onKeyDown={(e) => void mentions.onKeyDown(e)}
                    onBlur={mentions.onBlur}
                    rows={3}
                    data-testid="cloud-web-comment-input"
                    placeholder={
                      mentionable.length > 0
                        ? isZh
                          ? "写一条评论，@ 智能体交给它处理…"
                          : "Write a comment, @ an agent to hand it over…"
                        : isZh
                          ? "写一条评论或进展同步…"
                          : "Write a comment…"
                    }
                  />
                </div>
                <div className="flex justify-end">
                  <Button type="submit" variant="primary" size="sm" disabled={postingComment || !commentText.trim()}>
                    <Send className="size-3.5" />
                    {postingComment ? (isZh ? "发送中…" : "Posting…") : isZh ? "发表评论" : "Comment"}
                  </Button>
                </div>
              </form>
            </CardPanel>
          </CardFrame>
        </>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* /:org/topics & /:org/topics/:id                                            */
/* -------------------------------------------------------------------------- */

export function CloudWebTopicsView({
  client,
  orgSlug,
  onNavigate,
}: {
  client: CloudWebClient;
  orgSlug: string;
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [archived, setArchived] = useState(false);
  const [topics, setTopics] = useState<CloudTopic[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [overview, setOverview] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const list = await client.listTopics(orgSlug, archived);
      setTopics(list);
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "加载主题失败。" : "Could not load topics.");
      setTopics([]);
    }
  }, [archived, client, isZh, orgSlug]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = name.trim();
    if (!clean || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await client.createTopic(orgSlug, {
        name: clean,
        overview: overview.trim() || null,
        visibility: "org",
      });
      setCreating(false);
      setName("");
      setOverview("");
      onNavigate(`/${orgSlug}/topics/${created.id}`);
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "创建主题失败。" : "Could not create topic.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl>
          <SegmentedControlItem aria-pressed={!archived} onClick={() => setArchived(false)}>
            {isZh ? "进行中" : "Active"}
          </SegmentedControlItem>
          <SegmentedControlItem aria-pressed={archived} onClick={() => setArchived(true)}>
            {isZh ? "已归档" : "Archived"}
          </SegmentedControlItem>
        </SegmentedControl>
        <Button variant="primary" size="sm" onClick={() => setCreating(true)}>
          <Plus className="size-4" />
          {isZh ? "新建主题" : "New topic"}
        </Button>
      </div>

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {!topics ? (
        <CardFrame>
          <CardPanel className="space-y-3 p-5">
            <Skeleton className="h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </CardPanel>
        </CardFrame>
      ) : topics.length === 0 ? (
        <EmptyState>
          <EmptyHeader>
            <EmptyTitle>{archived ? (isZh ? "暂无已归档主题" : "No archived topics") : isZh ? "还没有跨空间主题" : "No topics yet"}</EmptyTitle>
            <EmptyDescription>
              {isZh
                ? "主题可以把跨团队的相关任务与文档汇总在一页里，方便统一追踪项目进度。"
                : "Topics bring related tasks and docs from multiple spaces together into one view."}
            </EmptyDescription>
          </EmptyHeader>
        </EmptyState>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {topics.map((topic) => (
            <CardFrame key={topic.id}>
              <CardFrameHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardFrameTitle>{topic.name}</CardFrameTitle>
                  <Badge variant="outline" size="sm">
                    {topic.progress.done}/{topic.progress.tasks} {isZh ? "任务" : "tasks"}
                  </Badge>
                </div>
                <CardFrameDescription>
                  {topic.progress.docs} {isZh ? "篇文档" : "docs"} · {topic.visibility === "org" ? (isZh ? "所有成员可见" : "Everyone") : isZh ? "指定成员可见" : "Selected"}
                </CardFrameDescription>
              </CardFrameHeader>
              <CardPanel className="flex flex-col justify-between gap-3 p-4">
                <p className="m-0 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {topic.overview || (isZh ? "暂无主题说明。" : "No overview yet.")}
                </p>
                <div className="flex justify-end">
                  <Button variant="outline" size="xs" onClick={() => onNavigate(`/${orgSlug}/topics/${topic.id}`)}>
                    <FolderKanban className="size-3.5" />
                    {isZh ? "打开主题" : "Open topic"}
                  </Button>
                </div>
              </CardPanel>
            </CardFrame>
          ))}
        </div>
      )}

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogHeader>
          <DialogTitle>{isZh ? "新建跨空间主题" : "Create topic"}</DialogTitle>
          <DialogDescription>
            {isZh ? "将多个空间里围绕同一目标的任务与文档聚合在一起。" : "Group related tasks and docs across spaces."}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleCreate}>
          <DialogBody className="space-y-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">{isZh ? "主题名称" : "Topic name"}</label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={isZh ? "例如：夏季版官网发布" : "e.g. Summer Launch"}
                required
                autoFocus
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-foreground">{isZh ? "说明（可选）" : "Overview (optional)"}</label>
              <Textarea
                value={overview}
                onChange={(e) => setOverview(e.target.value)}
                rows={4}
                placeholder={isZh ? "支持 Markdown 简要描述目标与里程碑…" : "Markdown summary of goals and milestones…"}
              />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="ghost" size="sm" onClick={() => setCreating(false)}>
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button type="submit" variant="primary" size="sm" disabled={submitting || !name.trim()}>
              {submitting ? (isZh ? "创建中…" : "Creating…") : isZh ? "创建主题" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </div>
  );
}

export function CloudWebTopicDetailView({
  client,
  orgSlug,
  topicId,
  onNavigate,
}: {
  client: CloudWebClient;
  orgSlug: string;
  topicId: string;
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [data, setData] = useState<CloudTopicPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toggling, setToggling] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await client.getTopic(topicId);
      setData(res);
    } catch (err) {
      setError(err instanceof CloudWebApiError ? err.message : isZh ? "无法加载主题详情。" : "Could not load topic.");
    }
  }, [client, isZh, topicId]);

  useEffect(() => {
    void load();
  }, [load]);

  const overviewHtml = useMemo(
    () => (data?.topic.overview ? renderSafeMarkdownHtml(data.topic.overview) : ""),
    [data?.topic.overview],
  );

  const handleToggleArchive = async () => {
    if (!data || toggling) return;
    setToggling(true);
    try {
      const updated = await client.updateTopic(topicId, { archived: !data.topic.archivedAt });
      setData((prev) => (prev ? { ...prev, topic: updated } : prev));
    } finally {
      setToggling(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={() => onNavigate(`/${orgSlug}/topics`)}>
          <ArrowLeft className="size-3.5" />
          {isZh ? "返回主题列表" : "All topics"}
        </Button>
        {data?.topic.canManage && (
          <Button variant="outline" size="xs" disabled={toggling} onClick={() => void handleToggleArchive()}>
            <Archive className="size-3.5" />
            {data.topic.archivedAt ? (isZh ? "恢复主题" : "Unarchive") : isZh ? "归档主题" : "Archive topic"}
          </Button>
        )}
      </div>

      {error && (
        <Alert variant="error">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {!data ? (
        <CardFrame>
          <CardPanel className="space-y-4 p-6">
            <Skeleton className="h-8 w-1/2" />
            <Skeleton className="h-24 w-full" />
          </CardPanel>
        </CardFrame>
      ) : (
        <>
          <CardFrame>
            <CardFrameHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardFrameTitle className="text-xl">{data.topic.name}</CardFrameTitle>
                <div className="flex items-center gap-2">
                  <Badge variant="success" size="sm">
                    {data.topic.progress.done}/{data.topic.progress.tasks} {isZh ? "已完成" : "done"}
                  </Badge>
                  <Badge variant="outline" size="sm">
                    {data.topic.progress.docs} {isZh ? "篇文档" : "docs"}
                  </Badge>
                </div>
              </div>
            </CardFrameHeader>
            {overviewHtml && (
              <CardPanel className="p-5">
                <HtmlContent
                  className={PROSE_CLASS}
                  onClick={(e) => handleCloudWebMarkdownClick(e, onNavigate)}
                  html={overviewHtml}
                />
              </CardPanel>
            )}
          </CardFrame>

          <CardFrame>
            <CardFrameHeader>
              <CardFrameTitle>{isZh ? "关联的任务与文档" : "Linked tasks & docs"}</CardFrameTitle>
            </CardFrameHeader>
            <CardPanel className="divide-y divide-border p-1">
              {data.items.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  {isZh ? "该主题下暂无关联项。" : "No tasks or docs linked to this topic yet."}
                </div>
              ) : (
                data.items.map((item) => {
                  const done = item.status === "done";
                  const canceled = item.status === "canceled";
                  const label = item.title || item.name || item.ref || item.id;
                  const targetPath = item.ref ? `/${orgSlug}/p/${encodeURIComponent(item.ref)}` : `/p/${encodeURIComponent(item.id)}`;
                  return (
                    <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5">
                        {item.kind === "doc" ? (
                          <FileText className="size-4 shrink-0 text-muted-foreground" />
                        ) : done ? (
                          <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
                        ) : canceled ? (
                          <CircleX className="size-4 shrink-0 text-muted-foreground" />
                        ) : (
                          <Circle className="size-4 shrink-0 text-muted-foreground" />
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-auto sm:h-auto min-w-0 flex-1 justify-start px-1 py-0 text-left font-normal"
                          onClick={() => onNavigate(targetPath)}
                        >
                          {item.ref && <span className="mr-2 font-mono text-xs text-muted-foreground">{item.ref}</span>}
                          <span className={`truncate text-sm ${canceled ? "text-muted-foreground line-through" : "text-foreground"}`}>{label}</span>
                        </Button>
                      </div>
                      <Badge variant={done ? "success" : "secondary"} size="sm">
                        {taskStatusLabel(item.status, isZh)}
                      </Badge>
                    </div>
                  );
                })
              )}
            </CardPanel>
          </CardFrame>
        </>
      )}
    </div>
  );
}
