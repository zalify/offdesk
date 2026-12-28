/**
 * Shared Bots (共享 Bot), the member's side in the Cloud app: Bots someone in the Space
 * shared with you, the conversations you had with each, and one conversation (messages,
 * what it waits on you for, files, a reply). They run on that person's computer.
 */
import React, { useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Bot, Eye, Loader2, Paperclip, Plus, Send } from "lucide-react";
import { renderSafeMarkdownHtml } from "@/lib/precisionChatMarkdown";
import { useI18n } from "@/lib/i18n";
import { odkQueryClient } from "@/lib/queryClient";
import {
  waitingRequest,
  type SharedBot,
  type SharedBotsApi,
  type SharedConversation,
  type SharedMessage,
  type SharedUploadProgress,
} from "@/lib/sharedBotsCloudApi";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  EmptyDescription,
  EmptyHeader,
  EmptyState,
  EmptyTitle,
  FileInput,
  NavRow,
  NoticeBanner,
  StatusDot,
  Textarea,
  HtmlContent,
} from "@/components/odk-ui";

const PROSE_CLASS =
  "odk-md max-w-none space-y-2 text-sm leading-relaxed text-foreground [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1.5 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3";

/** Where what was shared with this person is kept (also the phone's account home). */
export const sharedBotKeys = {
  all: () => ["odk", "cloud-shared-bots"] as const,
  list: () => ["odk", "cloud-shared-bots"] as const,
  conversations: (shareId: string) => ["odk", "cloud-shared-bots", shareId, "conversations"] as const,
  messages: (runId: string) => ["odk", "cloud-shared-runs", runId, "messages"] as const,
};
const sharedKeys = sharedBotKeys;

function errorText(err: unknown, isZh: boolean): string {
  const code = (err as { code?: string; status?: number })?.code;
  const status = (err as { status?: number })?.status;
  if (code === "paused" || status === 403) return isZh ? "这个 AI 员工暂时停用了" : "This Bot is paused for now";
  if (status === 429) return isZh ? "本月额度用完了，找分享人加一点" : "This month's allowance is used up";
  if (code === "offline" || status === 503) return isZh ? "AI 员工所在的电脑不在线" : "The Bot's computer is offline";
  if (code === "hub_outdated") return isZh ? "对方的 Offdesk 版本太旧，还不能传文件" : "Their Offdesk is too old to take files";
  return err instanceof Error ? err.message : String(err);
}

function usageLine(bot: SharedBot, isZh: boolean): string | null {
  if (!bot.usage) return null;
  const spent = `$${bot.usage.estUsd.toFixed(2)}`;
  const limit = bot.usage.monthlyUsd == null ? "" : ` / $${bot.usage.monthlyUsd.toFixed(0)}`;
  return isZh ? `本月 ${spent}${limit}` : `${spent}${limit} this month`;
}

/** The list in 电脑与 AI: one row per Bot shared with you. */
export function CloudWebSharedBotsSection({
  api,
  onNavigate,
}: {
  api: SharedBotsApi;
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const query = useQuery({ queryKey: sharedKeys.list(), queryFn: api.list, staleTime: 15_000 }, odkQueryClient);
  const bots = query.data ?? [];
  if (bots.length === 0) return null;

  return (
    <section className="space-y-2" data-testid="cloud-shared-bots">
      <h2 className="px-1 text-xs font-medium text-muted-foreground">
        {isZh ? `分享给我的 AI 员工 (${bots.length})` : `Bots shared with me (${bots.length})`}
      </h2>
      <CardFrame>
        <CardPanel className="divide-y divide-border p-1">
          {bots.map((bot) => (
            <NavRow
              key={bot.id}
              data-testid={`cloud-shared-bot-${bot.id}`}
              leading={<Bot className="size-4" />}
              trailing={
                bot.state === "paused" ? (
                  <Badge variant="secondary" size="sm">{isZh ? "已暂停" : "Paused"}</Badge>
                ) : (
                  <StatusDot tone={bot.online ? "ok" : "idle"} size="xs" />
                )
              }
              onClick={() => onNavigate(`/bots/${encodeURIComponent(bot.id)}`)}
            >
              <span className="flex min-w-0 flex-col py-1 text-left">
                <span className="truncate text-sm font-medium text-foreground">{bot.bot.name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {isZh ? `${bot.sharedBy.name} 分享` : `From ${bot.sharedBy.name}`}
                  {bot.bot.role ? ` · ${bot.bot.role}` : ""}
                </span>
              </span>
            </NavRow>
          ))}
        </CardPanel>
      </CardFrame>
    </section>
  );
}

/** `/bots/:shareId`: your conversations with one shared Bot, and the open one. */
export function CloudWebSharedBotView({
  api,
  shareId,
  onNavigate,
}: {
  api: SharedBotsApi;
  shareId: string;
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [openRunId, setOpenRunId] = useState<string | null>(null);

  const listQuery = useQuery({ queryKey: sharedKeys.list(), queryFn: api.list, staleTime: 15_000 }, odkQueryClient);
  const bot = listQuery.data?.find((b) => b.id === shareId) ?? null;
  const conversationsQuery = useQuery(
    {
      queryKey: sharedKeys.conversations(shareId),
      queryFn: () => api.conversations(shareId),
      refetchInterval: 10_000,
    },
    odkQueryClient,
  );
  const conversations = conversationsQuery.data ?? [];
  const open = openRunId ? conversations.find((c) => c.id === openRunId) ?? null : null;

  if (listQuery.isSuccess && !bot) {
    return (
      <EmptyState>
        <EmptyHeader>
          <EmptyTitle>{isZh ? "这个 AI 员工不再分享给你" : "This Bot is no longer shared with you"}</EmptyTitle>
          <EmptyDescription>
            <Button variant="outline" size="sm" onClick={() => onNavigate("/computers")}>
              {isZh ? "返回" : "Back"}
            </Button>
          </EmptyDescription>
        </EmptyHeader>
      </EmptyState>
    );
  }

  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col gap-3" data-testid="cloud-shared-bot-view">
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => (open ? setOpenRunId(null) : onNavigate("/computers"))}
          aria-label={isZh ? "返回" : "Back"}
        >
          <ArrowLeft className="size-3.5" />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-foreground">
            {open ? open.label || bot?.bot.name : bot?.bot.name ?? "…"}
          </div>
          {bot ? (
            <div className="truncate text-xs text-muted-foreground">
              {isZh ? `${bot.sharedBy.name} 分享` : `From ${bot.sharedBy.name}`}
              {usageLine(bot, isZh) ? ` · ${usageLine(bot, isZh)}` : ""}
            </div>
          ) : null}
        </div>
        {bot ? (
          <Badge variant={bot.online ? "success" : "secondary"} size="sm">
            <StatusDot tone={bot.online ? "ok" : "idle"} size="xs" />
            {bot.online ? (isZh ? "在线" : "Online") : isZh ? "离线" : "Offline"}
          </Badge>
        ) : null}
      </div>

      {bot ? (
        <NoticeBanner
          data-testid="cloud-shared-bot-visibility-banner"
          tone="neutral"
          icon={<Eye className="size-[15px]" />}
          title={
            isZh
              ? `对话对 ${bot.sharedBy.name} 可见，AI 员工只能用 TA 开放的能力`
              : `${bot.sharedBy.name} can read these conversations; the Bot can only do what they allowed`
          }
        />
      ) : null}

      {open && bot ? (
        <SharedConversationPane api={api} bot={bot} conversation={open} />
      ) : bot ? (
        <SharedConversationList
          api={api}
          bot={bot}
          conversations={conversations}
          loading={conversationsQuery.isLoading}
          onOpen={setOpenRunId}
        />
      ) : null}
    </div>
  );
}

function SharedConversationList({
  api,
  bot,
  conversations,
  loading,
  onOpen,
}: {
  api: SharedBotsApi;
  bot: SharedBot;
  conversations: SharedConversation[];
  loading: boolean;
  onOpen: (runId: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [prompt, setPrompt] = useState("");
  const start = useMutation(
    {
      mutationFn: (text: string) => api.start(bot.id, text),
      onSuccess: (conversation) => {
        setPrompt("");
        void odkQueryClient.invalidateQueries({ queryKey: sharedKeys.conversations(bot.id) });
        onOpen(conversation.id);
      },
    },
    odkQueryClient,
  );
  const paused = bot.state === "paused";

  return (
    <div className="flex flex-col gap-3">
      <CardFrame>
        <CardPanel className="flex flex-col gap-2 p-3">
          <Textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder={isZh ? `让 ${bot.bot.name} 做点什么…` : `Ask ${bot.bot.name} to do something…`}
            rows={3}
            disabled={paused}
            data-testid="cloud-shared-bot-prompt"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-destructive">{start.error ? errorText(start.error, isZh) : ""}</span>
            <Button
              size="sm"
              disabled={!prompt.trim() || start.isPending || paused}
              onClick={() => start.mutate(prompt.trim())}
              data-testid="cloud-shared-bot-start"
            >
              {start.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
              {isZh ? "新对话" : "New conversation"}
            </Button>
          </div>
        </CardPanel>
      </CardFrame>

      {loading ? null : conversations.length === 0 ? (
        <p className="px-1 text-xs text-muted-foreground">{isZh ? "还没有对话" : "No conversations yet"}</p>
      ) : (
        <CardFrame>
          <CardPanel className="divide-y divide-border p-1">
            {conversations.map((c) => {
              const waiting = waitingRequest(c);
              return (
                <NavRow
                  key={c.id}
                  onClick={() => onOpen(c.id)}
                  trailing={
                    waiting ? (
                      <Badge variant="warning" size="sm">{isZh ? "等你确认" : "Needs you"}</Badge>
                    ) : c.endedAt ? (
                      <Badge variant="secondary" size="sm">{isZh ? "已结束" : "Ended"}</Badge>
                    ) : undefined
                  }
                >
                  <span className="flex min-w-0 flex-col py-1 text-left">
                    <span className="truncate text-sm text-foreground">{c.label || (isZh ? "对话" : "Conversation")}</span>
                    <span className="text-xs text-muted-foreground">{new Date(c.updatedAt).toLocaleString()}</span>
                  </span>
                </NavRow>
              );
            })}
          </CardPanel>
        </CardFrame>
      )}
    </div>
  );
}

function SharedConversationPane({
  api,
  bot,
  conversation,
}: {
  api: SharedBotsApi;
  bot: SharedBot;
  conversation: SharedConversation;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [text, setText] = useState("");
  const [upload, setUpload] = useState<SharedUploadProgress | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const ended = !!conversation.endedAt;

  const messagesQuery = useQuery(
    {
      queryKey: sharedKeys.messages(conversation.id),
      queryFn: () => api.messages(conversation.id),
      refetchInterval: ended ? false : 4_000,
    },
    odkQueryClient,
  );
  const messages = messagesQuery.data?.messages ?? [];
  // The fresher of the two reads of what it waits on
  const current = messagesQuery.data?.conversation ?? conversation;
  const waiting = waitingRequest(current);

  const refresh = () => {
    void odkQueryClient.invalidateQueries({ queryKey: sharedKeys.messages(conversation.id) });
    void odkQueryClient.invalidateQueries({ queryKey: sharedKeys.conversations(bot.id) });
  };

  const send = useMutation(
    {
      mutationFn: (body: string) => api.send(conversation.id, body),
      onSuccess: () => {
        setText("");
        refresh();
      },
    },
    odkQueryClient,
  );
  const answer = useMutation(
    {
      mutationFn: (body: Parameters<SharedBotsApi["answer"]>[1]) => api.answer(conversation.id, body),
      onSuccess: refresh,
    },
    odkQueryClient,
  );

  const attach = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setNotice(null);
    try {
      setUpload({ name: file.name, sent: 0, size: file.size });
      const saved = await api.upload(conversation.id, file, setUpload);
      setText((prev) => `${prev}${prev ? "\n" : ""}${saved.path}`);
    } catch (err) {
      setNotice(errorText(err, isZh));
    } finally {
      setUpload(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const error = send.error ?? answer.error ?? messagesQuery.error;

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto" data-testid="cloud-shared-messages">
        {messages.map((m) => (
          <SharedMessageRow key={m.id} message={m} />
        ))}
        {messagesQuery.isLoading ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : null}
      </div>

      {waiting ? (
        <CardFrame>
          <CardPanel className="flex flex-col gap-2.5 p-3" data-testid="cloud-shared-request">
            <p className="whitespace-pre-wrap text-sm text-foreground">
              {waiting.prompt || (isZh ? `${bot.bot.name} 想继续，要你确认` : `${bot.bot.name} wants to go on`)}
            </p>
            <div className="flex flex-wrap gap-2">
              {waiting.options?.length ? (
                waiting.options.map((option, i) => (
                  <Button
                    key={option.id ?? i}
                    size="sm"
                    variant={i === 0 ? "default" : "outline"}
                    disabled={answer.isPending}
                    onClick={() => answer.mutate({ optionId: option.id ?? option.label })}
                  >
                    {option.label}
                  </Button>
                ))
              ) : waiting.kind === "input" ? null : (
                <>
                  <Button size="sm" disabled={answer.isPending} onClick={() => answer.mutate({ approve: true })}>
                    {isZh ? "允许" : "Allow"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={answer.isPending}
                    onClick={() => answer.mutate({ approve: false })}
                  >
                    {isZh ? "拒绝" : "Deny"}
                  </Button>
                </>
              )}
            </div>
          </CardPanel>
        </CardFrame>
      ) : null}

      {notice || error ? (
        <p className="text-xs text-destructive">{notice ?? errorText(error, isZh)}</p>
      ) : null}
      {upload ? (
        <p className="text-xs text-muted-foreground">
          {isZh ? "正在上传" : "Uploading"} {upload.name} · {Math.floor((upload.sent / Math.max(1, upload.size)) * 100)}%
        </p>
      ) : null}

      {ended ? (
        <p className="text-xs text-muted-foreground">{isZh ? "这个对话已结束，开个新对话继续" : "This conversation ended"}</p>
      ) : (
        <CardFrame>
          <CardPanel className="flex flex-col gap-2 p-2.5">
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={2}
              placeholder={
                waiting?.kind === "input"
                  ? isZh
                    ? "回答它的问题…"
                    : "Answer its question…"
                  : isZh
                    ? "回复…"
                    : "Reply…"
              }
              data-testid="cloud-shared-reply"
            />
            <div className="flex items-center justify-between gap-2">
              <FileInput inputRef={fileRef} onChange={(e) => void attach(e.target.files)} />
              <Button
                variant="outline"
                size="sm"
                disabled={!!upload}
                onClick={() => fileRef.current?.click()}
                data-testid="cloud-shared-attach"
              >
                {upload ? <Loader2 className="size-3.5 animate-spin" /> : <Paperclip className="size-3.5" />}
                {isZh ? "文件" : "File"}
              </Button>
              <Button
                size="sm"
                disabled={!text.trim() || send.isPending || answer.isPending}
                onClick={() =>
                  waiting?.kind === "input" ? answer.mutate({ text: text.trim() }) : send.mutate(text.trim())
                }
                data-testid="cloud-shared-send"
              >
                {send.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Send className="size-3.5" />}
                {isZh ? "发送" : "Send"}
              </Button>
            </div>
          </CardPanel>
        </CardFrame>
      )}
    </div>
  );
}

function SharedMessageRow({ message }: { message: SharedMessage }) {
  const html = useMemo(
    () => (message.role === "agent" ? renderSafeMarkdownHtml(message.text) : ""),
    [message.role, message.text],
  );
  if (message.role === "tool") {
    return <div className="truncate px-1 font-mono text-[11px] text-muted-foreground">{message.text}</div>;
  }
  if (message.role === "user") {
    return (
      <div className="ml-auto max-w-[85%] whitespace-pre-wrap rounded-2xl bg-muted px-3 py-2 text-sm text-foreground">
        {message.text}
      </div>
    );
  }
  return <HtmlContent className={PROSE_CLASS} html={html} />;
}
