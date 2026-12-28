/**
 * Shared Bot Group Chat Room V2 UI (`PrecisionBotGroupChat`),
 * Group Creation Dialog (`CreateBotGroupDialog`), and Settings Dialog (`ManageBotGroupDialog`).
 *
 * Strictly built with `@/components/odk-ui` primitives (Coss UI):
 * - Header: optional mobile back button, group name, topic charter, isolated-context badge,
 *   settings/members dialog, and red "停止全部 / Stop All" circuit-breaker
 * - Topic Threads Bar: `主讨论` + isolated topic thread pills + `+ 新话题` + rename/archive
 * - Member Strip: clickable Bot pills (opens Stacked Peek Chat Drawer) + per-Bot Stop button
 * - Message stream: owner messages on right, Bot replies on left with clickable avatar/name
 *   (opens Stacked Peek Chat Drawer) + `@BotA -> @BotB` handoff badges
 * - Group `Needs you` Approval/Ask Dock: directly answers pending Bot asks above composer
 * - Composer: Reply Mode Picker (`全群回复 / 仅 @ 时回复 / 指定主责 Bot`), quick `@` mention chips, Enter to send
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  AtSign,
  ChevronDown,
  ChevronLeft,
  Ellipsis,
  MessageSquare,
  OctagonX,
  Pencil,
  Plus,
  Send,
  Settings2,
  ShieldCheck,
  Square,
  Trash2,
  Users,
} from "lucide-react";
import {
  answerBotAsk,
  isBotAskAlreadyClosedError,
  skipBotAsk,
} from "@/lib/botAsksApi";
import {
  createBotGroup,
  createBotGroupThread,
  deleteBotGroup,
  deleteBotGroupThread,
  getBotGroup,
  postBotGroupMessage,
  stopBotGroup,
  updateBotGroup,
  updateBotGroupThread,
  type BotGroupDetail,
  type BotGroupMember,
  type BotGroupMessage,
  type BotGroupPendingAsk,
  type BotGroupSummary,
  type BotGroupThreadSummary,
} from "@/lib/botGroupsApi";
import { useChatSenders } from "@/lib/chatSenders";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import {
  ActionChip,
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyState,
  EmptyTitle,
  IconButton,
  Input,
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
  NoticeBanner,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  SelectableCard,
  Spinner,
  StatusDot,
  Switch,
  Textarea,
  UnstyledAction,
  useConfirmDelete,
} from "@/components/odk-ui";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

const POLL_INTERVAL_MS = 2500;

function formatTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function memberToAvatarAgent(
  member: BotGroupMember,
  agentById: ReadonlyMap<string, PrecisionAgentMember>,
): Pick<PrecisionAgentMember, "id" | "name" | "status"> & { role?: string } {
  const existing = agentById.get(member.bot_id);
  if (existing) return existing;
  return {
    id: member.bot_id,
    name: member.bot_name,
    role: member.bot_role,
    status: member.sleep_state === "hibernated" ? "offline" : "idle",
  };
}

export function formatBotGroupReplyModeLabel(
  replyMode: string | undefined,
  members: readonly Pick<BotGroupMember, "bot_id" | "bot_name">[],
  isZh: boolean,
): string {
  const normalized = (replyMode ?? "all").trim() || "all";
  if (normalized === "all") {
    return isZh ? "全群回复" : "All bots";
  }
  if (normalized === "mentions") {
    return isZh ? "仅 @ 时回复" : "Only when mentioned";
  }
  if (normalized.startsWith("bot:")) {
    const botId = normalized.slice(4);
    const target = members.find((m) => m.bot_id === botId);
    const name = target?.bot_name || botId.slice(0, 8);
    return isZh ? `默认 @${name}` : `Default @${name}`;
  }
  return isZh ? "全群回复" : "All bots";
}

function memberStatusTone(
  member: BotGroupMember,
  agentById: ReadonlyMap<string, PrecisionAgentMember>,
): "run" | "wa" | "online" | "offline" {
  const agent = agentById.get(member.bot_id);
  if (agent?.status === "working") return "run";
  if (agent?.status === "waiting") return "wa";
  const sleep = (member.sleep_state ?? "").toLowerCase();
  if (sleep === "hibernated" || sleep === "hibernating" || sleep === "offline") {
    return "offline";
  }
  return "online";
}

export interface CreateBotGroupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agents: readonly PrecisionAgentMember[];
  spaceId: string | null;
  onCreated?: (group: BotGroupSummary) => void;
}

export function CreateBotGroupDialog({
  open,
  onOpenChange,
  agents,
  spaceId,
  onCreated,
}: CreateBotGroupDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [replyMode, setReplyMode] = useState("all");
  const [isolateSessions, setIsolateSessions] = useState(true);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useDialogOpenInit(open, `create-group:${spaceId ?? "all"}`, () => {
    setName("");
    setTopic("");
    setReplyMode("all");
    setIsolateSessions(true);
    setSelectedIds(agents.slice(0, 2).map((a) => a.id));
    setError(null);
  });

  const minRequired = 1;

  const selectedMembersForLabel = useMemo(
    () =>
      agents
        .filter((a) => selectedIds.includes(a.id))
        .map((a) => ({ bot_id: a.id, bot_name: a.name })),
    [agents, selectedIds],
  );

  const effectiveReplyMode = useMemo(() => {
    if (replyMode.startsWith("bot:")) {
      const targetId = replyMode.slice(4);
      if (!selectedIds.includes(targetId)) return "all";
    }
    return replyMode;
  }, [replyMode, selectedIds]);

  const replyModeLabel = formatBotGroupReplyModeLabel(
    effectiveReplyMode,
    selectedMembersForLabel,
    isZh,
  );

  const toggleMember = (botId: string) => {
    setSelectedIds((prev) =>
      prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId],
    );
  };

  const createMutation = useMutation(
    {
      mutationFn: async () => {
        const trimmed = name.trim();
        if (!trimmed) {
          throw new Error(isZh ? "请输入群聊名称" : "Please enter a group name");
        }
        if (selectedIds.length < minRequired) {
          throw new Error(
            isZh
              ? "请至少选择 1 位智能体成员"
              : "Pick at least 1 Bot member",
          );
        }
        return createBotGroup({
          name: trimmed,
          space_id: spaceId,
          member_bot_ids: selectedIds,
          topic: topic.trim() || undefined,
          reply_mode: effectiveReplyMode,
          isolate_sessions: isolateSessions,
        });
      },
      onSuccess: (created) => {
        void odkQueryClient.invalidateQueries({
          queryKey: ["odk", "hub", "bot-groups"],
        });
        onOpenChange(false);
        onCreated?.(created);
      },
      onError: (err) => {
        setError(err instanceof Error ? err.message : String(err));
      },
    },
    odkQueryClient,
  );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      maxWidth="md"
      data-testid="create-bot-group-dialog"
    >
      <DialogHeader>
        <DialogTitle>{isZh ? "新建智能体群聊" : "New Bot Group"}</DialogTitle>
        <DialogDescription>
          {isZh
            ? "将智能体拉入共享协作房间，支持话题分流、@提及交接与按群隔离上下文。"
            : "Bring Bots into a shared room with topic threads, @mention handoffs, and isolated group sessions."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "群聊名称" : "Group Name"}
          </span>
          <Input
            size="sm"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={isZh ? "例如：发布协同 / 架构评审" : "e.g. Release Sync"}
            data-testid="create-bot-group-name-input"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                createMutation.mutate();
              }
            }}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "群目标 / 背景说明（可选）" : "Group Charter / Topic (optional)"}
          </span>
          <Textarea
            size="sm"
            rows={2}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={
              isZh
                ? "例如：负责每周发版验收，@qa 跑回归，@ops 执行灰度上线。"
                : "e.g. Weekly release war room — @qa validates, @ops ships canary."
            }
            data-testid="create-bot-group-topic-input"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? "选择成员（至少 1 位）" : "Select Members (at least 1)"}
            </span>
            <span className="font-mono text-[11px] text-foreground-muted">
              {selectedIds.length} / {agents.length}
            </span>
          </div>
          {agents.length === 0 ? (
            <p className="rounded-lg border border-border-outline bg-background-secondary/50 px-3 py-2.5 text-xs text-foreground-muted">
              {isZh
                ? "当前项目暂无可用智能体，请先新建或升格智能体。"
                : "No Bots available in this project yet."}
            </p>
          ) : (
            <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto pr-0.5">
              {agents.map((agent) => {
                const checked = selectedIds.includes(agent.id);
                return (
                  <SelectableCard
                    key={agent.id}
                    selected={checked}
                    onClick={() => toggleMember(agent.id)}
                    data-testid={`create-bot-group-member-${agent.id}`}
                    className="w-full"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Checkbox
                        checked={checked}
                        aria-hidden="true"
                        tabIndex={-1}
                      />
                      <AgentAvatarBadge agent={agent} size="xs" />
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate text-[13px] font-medium text-foreground">
                          {agent.name}
                        </span>
                        <span className="truncate font-mono text-[11px] text-foreground-muted">
                          @{agent.handle ?? agent.id.slice(0, 8)}
                          {agent.role ? ` · ${agent.role}` : ""}
                        </span>
                      </span>
                    </span>
                  </SelectableCard>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "默认回复模式" : "Default Reply Mode"}
          </span>
          <Select
            value={effectiveReplyMode}
            onValueChange={(val) => {
              if (typeof val === "string") setReplyMode(val);
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-full"
              data-testid="create-bot-group-reply-mode-select"
            >
              <SelectValue>{replyModeLabel}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="all">
                {isZh ? "全群回复（未 @ 时通知全体成员）" : "All bots (notify everyone by default)"}
              </SelectItem>
              <SelectItem value="mentions">
                {isZh ? "仅 @ 时回复（静默观察，按需唤醒）" : "Only when mentioned"}
              </SelectItem>
              {selectedMembersForLabel.map((m) => (
                <SelectItem key={m.bot_id} value={`bot:${m.bot_id}`}>
                  {isZh ? `默认 @${m.bot_name} 统筹` : `Default @${m.bot_name}`}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border-outline bg-background-secondary/40 px-3 py-2.5">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs font-medium text-foreground">
              {isZh ? "按群隔离独立上下文" : "Isolate sessions per group"}
            </span>
            <span className="text-[11px] leading-snug text-foreground-muted">
              {isZh
                ? "开启后，每位成员在本群拥有独立会话上下文，不与私聊互相干扰。"
                : "Each Bot runs an isolated group session instead of sharing its direct chat."}
            </span>
          </span>
          <Switch
            checked={isolateSessions}
            onCheckedChange={setIsolateSessions}
            data-testid="create-bot-group-isolate-switch"
          />
        </label>

        {error ? <NoticeBanner tone="danger" title={error} /> : null}
      </DialogBody>
      <DialogFooter>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onOpenChange(false)}
          disabled={createMutation.isPending}
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={
            createMutation.isPending ||
            !name.trim() ||
            selectedIds.length < minRequired
          }
          onClick={() => createMutation.mutate()}
          data-testid="create-bot-group-submit"
        >
          {createMutation.isPending ? <Spinner className="size-3.5" /> : null}
          <span>{isZh ? "创建群聊" : "Create Group"}</span>
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

interface ManageBotGroupDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  group: BotGroupDetail;
  allAgents: readonly PrecisionAgentMember[];
  onDeleted?: () => void;
}

function ManageBotGroupDialog({
  open,
  onOpenChange,
  group,
  allAgents,
  onDeleted,
}: ManageBotGroupDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [name, setName] = useState(group.name);
  const [topic, setTopic] = useState(group.topic ?? "");
  const [replyMode, setReplyMode] = useState(group.reply_mode ?? "all");
  const [isolateSessions, setIsolateSessions] = useState(
    group.isolate_sessions ?? true,
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    group.members.map((m) => m.bot_id),
  );
  const [error, setError] = useState<string | null>(null);

  useDialogOpenInit(open, `manage-group:${group.id}:${group.updated_at}`, () => {
    setName(group.name);
    setTopic(group.topic ?? "");
    setReplyMode(group.reply_mode ?? "all");
    setIsolateSessions(group.isolate_sessions ?? true);
    setSelectedIds(group.members.map((m) => m.bot_id));
    setError(null);
  });

  const initialSet = useMemo(
    () => new Set(group.members.map((m) => m.bot_id)),
    [group.members],
  );

  const candidateAgents = useMemo(() => {
    const byId = new Map<string, PrecisionAgentMember>();
    for (const a of allAgents) {
      byId.set(a.id, a);
    }
    for (const m of group.members) {
      if (!byId.has(m.bot_id)) {
        byId.set(m.bot_id, {
          id: m.bot_id,
          terminalId: m.session_terminal_id ?? "",
          machineId: "",
          name: m.bot_name,
          handle: m.bot_handle,
          role: m.bot_role,
          status: m.sleep_state === "hibernated" ? "offline" : "idle",
        });
      }
    }
    return Array.from(byId.values());
  }, [allAgents, group.members]);

  const selectedMembersForLabel = useMemo(
    () =>
      candidateAgents
        .filter((a) => selectedIds.includes(a.id))
        .map((a) => ({ bot_id: a.id, bot_name: a.name })),
    [candidateAgents, selectedIds],
  );

  const effectiveReplyMode = useMemo(() => {
    if (replyMode.startsWith("bot:")) {
      const targetId = replyMode.slice(4);
      if (!selectedIds.includes(targetId)) return "all";
    }
    return replyMode;
  }, [replyMode, selectedIds]);

  const replyModeLabel = formatBotGroupReplyModeLabel(
    effectiveReplyMode,
    selectedMembersForLabel,
    isZh,
  );

  const toggleMember = (botId: string) => {
    setSelectedIds((prev) =>
      prev.includes(botId) ? prev.filter((id) => id !== botId) : [...prev, botId],
    );
  };

  const saveMutation = useMutation(
    {
      mutationFn: async () => {
        const trimmed = name.trim();
        if (!trimmed) {
          throw new Error(isZh ? "群聊名称不能为空" : "Group name cannot be empty");
        }
        if (selectedIds.length === 0) {
          throw new Error(
            isZh ? "群聊至少保留一位智能体成员" : "Keep at least one Bot member",
          );
        }
        const addBotIds = selectedIds.filter((id) => !initialSet.has(id));
        const removeBotIds = Array.from(initialSet).filter(
          (id) => !selectedIds.includes(id),
        );
        const trimmedTopic = topic.trim();
        const currentTopic = (group.topic ?? "").trim();
        const currentReplyMode = group.reply_mode ?? "all";
        const currentIsolate = group.isolate_sessions ?? true;
        return updateBotGroup(group.id, {
          name: trimmed !== group.name ? trimmed : undefined,
          topic: trimmedTopic !== currentTopic ? trimmedTopic : undefined,
          reply_mode:
            effectiveReplyMode !== currentReplyMode
              ? effectiveReplyMode
              : undefined,
          isolate_sessions:
            isolateSessions !== currentIsolate ? isolateSessions : undefined,
          add_bot_ids: addBotIds.length > 0 ? addBotIds : undefined,
          remove_bot_ids: removeBotIds.length > 0 ? removeBotIds : undefined,
        });
      },
      onSuccess: () => {
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBotGroup(group.id),
        });
        void odkQueryClient.invalidateQueries({
          queryKey: ["odk", "hub", "bot-groups"],
        });
        onOpenChange(false);
      },
      onError: (err) => {
        setError(err instanceof Error ? err.message : String(err));
      },
    },
    odkQueryClient,
  );

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const deleteMutation = useMutation(
    {
      mutationFn: () => deleteBotGroup(group.id),
      onSuccess: () => {
        void odkQueryClient.invalidateQueries({
          queryKey: ["odk", "hub", "bot-groups"],
        });
        onOpenChange(false);
        onDeleted?.();
      },
      onError: (err) => {
        setError(err instanceof Error ? err.message : String(err));
      },
    },
    odkQueryClient,
  );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      maxWidth="md"
      data-testid="manage-bot-group-dialog"
    >
      {confirmDeleteDialog}
      <DialogHeader>
        <DialogTitle>{isZh ? "群聊设置与成员" : "Group Settings & Members"}</DialogTitle>
        <DialogDescription>
          {isZh
            ? "修改群聊名称、群目标、回复模式、上下文隔离或增减智能体成员。"
            : "Update group name, charter, reply mode, session isolation, or members."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "群聊名称" : "Group Name"}
          </span>
          <Input
            size="sm"
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-testid="manage-bot-group-name-input"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "群目标 / 背景说明" : "Group Charter / Topic"}
          </span>
          <Textarea
            size="sm"
            rows={2}
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={
              isZh
                ? "说明本群的职责分工或协作规范…"
                : "Describe this group's purpose and roles..."
            }
            data-testid="manage-bot-group-topic-input"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "默认回复模式" : "Default Reply Mode"}
          </span>
          <Select
            value={effectiveReplyMode}
            onValueChange={(val) => {
              if (typeof val === "string") setReplyMode(val);
            }}
          >
            <SelectTrigger
              size="sm"
              className="w-full"
              data-testid="manage-bot-group-reply-mode-select"
            >
              <SelectValue>{replyModeLabel}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="all">
                {isZh ? "全群回复" : "All bots"}
              </SelectItem>
              <SelectItem value="mentions">
                {isZh ? "仅 @ 时回复" : "Only when mentioned"}
              </SelectItem>
              {selectedMembersForLabel.map((m) => (
                <SelectItem key={m.bot_id} value={`bot:${m.bot_id}`}>
                  {isZh ? `默认 @${m.bot_name} 统筹` : `Default @${m.bot_name}`}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-border-outline bg-background-secondary/40 px-3 py-2">
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="text-xs font-medium text-foreground">
              {isZh ? "按群隔离独立上下文" : "Isolate sessions per group"}
            </span>
            <span className="text-[11px] text-foreground-muted">
              {isZh
                ? "每位成员在本群使用独立会话上下文"
                : "Keep each Bot's group session isolated from direct chats"}
            </span>
          </span>
          <Switch
            checked={isolateSessions}
            onCheckedChange={setIsolateSessions}
            data-testid="manage-bot-group-isolate-switch"
          />
        </label>
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "群成员" : "Members"}
          </span>
          <div className="flex max-h-48 flex-col gap-1.5 overflow-y-auto pr-0.5">
            {candidateAgents.map((agent) => {
              const checked = selectedIds.includes(agent.id);
              return (
                <SelectableCard
                  key={agent.id}
                  selected={checked}
                  onClick={() => toggleMember(agent.id)}
                  className="w-full"
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Checkbox checked={checked} aria-hidden="true" tabIndex={-1} />
                    <AgentAvatarBadge agent={agent} size="xs" />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-[13px] font-medium text-foreground">
                        {agent.name}
                      </span>
                      <span className="truncate font-mono text-[11px] text-foreground-muted">
                        @{agent.handle ?? agent.id.slice(0, 8)}
                      </span>
                    </span>
                  </span>
                </SelectableCard>
              );
            })}
          </div>
        </div>
        {error ? <NoticeBanner tone="danger" title={error} /> : null}
      </DialogBody>
      <DialogFooter className="justify-between">
        <Button
          variant="destructive-outline"
          size="sm"
          disabled={deleteMutation.isPending || saveMutation.isPending}
          onClick={() =>
            confirmDelete({
              title: isZh ? `归档「${group.name}」？` : `Archive “${group.name}”?`,
              description: isZh
                ? "群聊会从列表里移除，目前没有恢复入口。里面的智能体不受影响。"
                : "The group leaves the list and can't be brought back from the app. Its Bots stay.",
              action: isZh ? "归档" : "Archive",
              onDelete: () => deleteMutation.mutateAsync().catch(() => {}),
            })
          }
          data-testid="manage-bot-group-delete-btn"
        >
          <Trash2 size={13} />
          <span>{isZh ? "归档群聊" : "Archive"}</span>
        </Button>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            disabled={saveMutation.isPending}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={
              saveMutation.isPending || !name.trim() || selectedIds.length === 0
            }
            onClick={() => saveMutation.mutate()}
            data-testid="manage-bot-group-save-btn"
          >
            {saveMutation.isPending ? <Spinner className="size-3.5" /> : null}
            <span>{isZh ? "保存" : "Save"}</span>
          </Button>
        </div>
      </DialogFooter>
    </Dialog>
  );
}

interface RenameThreadDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groupId: string;
  thread: BotGroupThreadSummary | null;
}

function RenameThreadDialog({
  open,
  onOpenChange,
  groupId,
  thread,
}: RenameThreadDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [title, setTitle] = useState(thread?.title ?? "");
  const [error, setError] = useState<string | null>(null);

  useDialogOpenInit(open, `rename-thread:${thread?.id ?? "none"}`, () => {
    setTitle(thread?.title ?? "");
    setError(null);
  });

  const renameMutation = useMutation(
    {
      mutationFn: async () => {
        if (!thread) return;
        const trimmed = title.trim();
        if (!trimmed) {
          throw new Error(isZh ? "请输入话题名称" : "Please enter a topic title");
        }
        return updateBotGroupThread(groupId, thread.id, { title: trimmed });
      },
      onSuccess: () => {
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBotGroup(groupId),
        });
        onOpenChange(false);
      },
      onError: (err) => {
        setError(err instanceof Error ? err.message : String(err));
      },
    },
    odkQueryClient,
  );

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      maxWidth="sm"
      data-testid="rename-bot-group-thread-dialog"
    >
      <DialogHeader>
        <DialogTitle>{isZh ? "重命名话题" : "Rename Topic"}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <Input
          size="sm"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={isZh ? "输入话题名称…" : "Enter topic title..."}
          data-testid="rename-bot-group-thread-input"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              renameMutation.mutate();
            }
          }}
        />
        {error ? <NoticeBanner tone="danger" title={error} /> : null}
      </DialogBody>
      <DialogFooter>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onOpenChange(false)}
          disabled={renameMutation.isPending}
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={renameMutation.isPending || !title.trim()}
          onClick={() => renameMutation.mutate()}
          data-testid="rename-bot-group-thread-submit"
        >
          {renameMutation.isPending ? <Spinner className="size-3.5" /> : null}
          <span>{isZh ? "保存" : "Save"}</span>
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

interface BotGroupApprovalDockProps {
  groupId: string;
  pendingAsks: readonly BotGroupPendingAsk[];
  agentById: ReadonlyMap<string, PrecisionAgentMember>;
  isZh: boolean;
  onError: (msg: string) => void;
}

function BotGroupApprovalDock({
  groupId,
  pendingAsks,
  agentById,
  isZh,
  onError,
}: BotGroupApprovalDockProps) {
  const [selectedAskId, setSelectedAskId] = useState<string | null>(null);
  const [replyDraft, setReplyDraft] = useState("");

  const activeAsk = useMemo(
    () =>
      pendingAsks.find((a) => a.id === selectedAskId) ?? pendingAsks[0] ?? null,
    [pendingAsks, selectedAskId],
  );

  const answerMutation = useMutation(
    {
      mutationFn: async ({
        askId,
        text,
      }: {
        askId: string;
        text: string;
      }) => answerBotAsk(askId, { text }),
      onSuccess: () => {
        setReplyDraft("");
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBotGroup(groupId),
        });
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBotAsks(),
        });
      },
      onError: (err) => {
        if (isBotAskAlreadyClosedError(err)) {
          setReplyDraft("");
          void odkQueryClient.invalidateQueries({
            queryKey: odkQueryKeys.hubBotGroup(groupId),
          });
          void odkQueryClient.invalidateQueries({
            queryKey: odkQueryKeys.hubBotAsks(),
          });
          return;
        }
        onError(err instanceof Error ? err.message : String(err));
      },
    },
    odkQueryClient,
  );

  const skipMutation = useMutation(
    {
      mutationFn: (askId: string) => skipBotAsk(askId),
      onSuccess: () => {
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBotGroup(groupId),
        });
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBotAsks(),
        });
      },
      onError: (err) => {
        if (isBotAskAlreadyClosedError(err)) {
          void odkQueryClient.invalidateQueries({
            queryKey: odkQueryKeys.hubBotGroup(groupId),
          });
          void odkQueryClient.invalidateQueries({
            queryKey: odkQueryKeys.hubBotAsks(),
          });
          return;
        }
        onError(err instanceof Error ? err.message : String(err));
      },
    },
    odkQueryClient,
  );

  if (!activeAsk) return null;

  const busy = answerMutation.isPending || skipMutation.isPending;
  const avatarAgent = agentById.get(activeAsk.bot_id) ?? {
    id: activeAsk.bot_id,
    name: activeAsk.bot_name,
    status: "waiting" as const,
  };
  const activeSwitcherLabel = `${activeAsk.bot_name} · ${isZh ? "等你拍板" : "Needs you"}`;

  const submitFreeText = () => {
    const trimmed = replyDraft.trim();
    if (!trimmed || busy) return;
    answerMutation.mutate({ askId: activeAsk.id, text: trimmed });
  };

  return (
    <div
      className="shrink-0 border-t border-border-outline bg-background-secondary/60 px-3 py-2.5 sm:px-4"
      data-testid="bot-group-approval-dock"
    >
      <div className="flex flex-col gap-2 rounded-xl border border-border-outline bg-card px-3 py-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <AgentAvatarBadge agent={avatarAgent} size="xs" />
            {pendingAsks.length > 1 ? (
              <Select
                value={activeAsk.id}
                onValueChange={(val) => {
                  if (typeof val === "string") setSelectedAskId(val);
                }}
              >
                <SelectTrigger
                  size="sm"
                  className="h-7 w-fit max-w-[240px]"
                  data-testid="bot-group-ask-switcher"
                >
                  <SelectValue>{activeSwitcherLabel}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {pendingAsks.map((ask) => (
                    <SelectItem key={ask.id} value={ask.id}>
                      {ask.bot_name} · {isZh ? "等你拍板" : "Needs you"}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : (
              <span className="truncate text-xs font-semibold text-foreground">
                {activeAsk.bot_name} · {isZh ? "等你拍板" : "Needs you"}
              </span>
            )}
            <Badge variant="warning" size="sm">
              {pendingAsks.length > 1
                ? `${pendingAsks.findIndex((a) => a.id === activeAsk.id) + 1}/${pendingAsks.length}`
                : isZh
                  ? "待确认"
                  : "Pending"}
            </Badge>
          </div>
          <Button
            variant="ghost"
            size="xs"
            disabled={busy}
            onClick={() => skipMutation.mutate(activeAsk.id)}
            data-testid="bot-group-ask-skip"
          >
            {isZh ? "跳过" : "Skip"}
          </Button>
        </div>

        <p
          className="m-0 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground"
          data-testid="bot-group-ask-question"
        >
          {activeAsk.question}
        </p>

        {activeAsk.options.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {activeAsk.options.map((opt, idx) => (
              <Button
                key={`${activeAsk.id}-opt-${idx}`}
                variant={idx === 0 ? "primary" : "outline"}
                size="xs"
                disabled={busy}
                onClick={() =>
                  answerMutation.mutate({ askId: activeAsk.id, text: opt })
                }
                data-testid={`bot-group-ask-option-${idx}`}
              >
                {opt}
              </Button>
            ))}
          </div>
        ) : null}

        <div className="flex items-center gap-1.5">
          <Input
            size="sm"
            value={replyDraft}
            disabled={busy}
            onChange={(e) => setReplyDraft(e.target.value)}
            placeholder={
              activeAsk.options.length > 0
                ? isZh
                  ? "或直接输入回复给该智能体…"
                  : "Or type a custom reply..."
                : isZh
                  ? "输入你的拍板回复…"
                  : "Type your answer..."
            }
            data-testid="bot-group-ask-input"
            className="min-w-0 flex-1"
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submitFreeText();
              }
            }}
          />
          <Button
            variant="primary"
            size="xs"
            disabled={busy || !replyDraft.trim()}
            onClick={submitFreeText}
            data-testid="bot-group-ask-submit"
          >
            {busy ? <Spinner className="size-3" /> : <Send size={12} />}
            <span>{isZh ? "回复" : "Reply"}</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

export interface PrecisionBotGroupChatProps {
  groupId: string;
  agents: readonly PrecisionAgentMember[];
  compact?: boolean;
  onBack?: () => void;
  onPeekThread?: (threadId: string, fallbackAgentId?: string) => void;
  onOpenAgent?: (
    agent: PrecisionAgentMember,
    sessionTerminalId?: string | null,
  ) => void;
  onGroupDeleted?: () => void;
}

export function PrecisionBotGroupChat({
  groupId,
  agents,
  compact = false,
  onBack,
  onPeekThread,
  onOpenAgent,
  onGroupDeleted,
}: PrecisionBotGroupChatProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const chatSenders = useChatSenders();
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [manageOpen, setManageOpen] = useState(false);
  const [renameThreadTarget, setRenameThreadTarget] =
    useState<BotGroupThreadSummary | null>(null);
  const [notice, setNotice] = useState<{
    tone: "danger" | "neutral" | "brand";
    text: string;
  } | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const lastMsgCountRef = useRef(0);
  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const groupQuery = useQuery(
    {
      queryKey: odkQueryKeys.hubBotGroup(groupId, activeThreadId),
      queryFn: ({ signal }) => getBotGroup(groupId, signal, activeThreadId),
      refetchInterval: POLL_INTERVAL_MS,
      staleTime: 1000,
    },
    odkQueryClient,
  );

  const group = groupQuery.data ?? null;

  const agentById = useMemo(() => {
    const map = new Map<string, PrecisionAgentMember>();
    for (const a of agents) {
      map.set(a.id, a);
    }
    return map;
  }, [agents]);

  const memberById = useMemo(() => {
    const map = new Map<string, BotGroupMember>();
    for (const m of group?.members ?? []) {
      map.set(m.bot_id, m);
    }
    return map;
  }, [group?.members]);

  useEffect(() => {
    const count = group?.messages.length ?? 0;
    if (count !== lastMsgCountRef.current) {
      lastMsgCountRef.current = count;
      scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [group?.messages.length]);

  useEffect(() => {
    setActiveThreadId(null);
    setNotice(null);
    lastMsgCountRef.current = 0;
  }, [groupId]);

  useEffect(() => {
    lastMsgCountRef.current = 0;
  }, [activeThreadId]);

  const canPeekMember = (member: BotGroupMember | undefined): boolean => {
    if (!member) return false;
    const agent = agentById.get(member.bot_id);
    if (onOpenAgent && agent) return true;
    const targetId =
      member.session_terminal_id ||
      agent?.terminalId ||
      agent?.sessionIds?.[0] ||
      null;
    return Boolean(targetId && (onPeekThread || chatSenders?.onOpen));
  };

  const handlePeekMember = (member: BotGroupMember | undefined) => {
    if (!member) return;
    const agent = agentById.get(member.bot_id);
    if (onOpenAgent && agent) {
      onOpenAgent(agent, member.session_terminal_id);
      return;
    }
    const targetId =
      member.session_terminal_id ||
      agent?.terminalId ||
      agent?.sessionIds?.[0] ||
      null;
    if (!targetId) return;
    if (onPeekThread) {
      onPeekThread(targetId, member.bot_id);
    } else if (chatSenders?.onOpen) {
      chatSenders.onOpen(targetId);
    }
  };

  const sendMutation = useMutation(
    {
      mutationFn: (text: string) =>
        postBotGroupMessage(groupId, text, activeThreadId),
      onSuccess: () => {
        setDraft("");
        setNotice(null);
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBotGroup(groupId),
        });
        void odkQueryClient.invalidateQueries({
          queryKey: ["odk", "hub", "bot-groups"],
        });
      },
      onError: (err) => {
        setNotice({
          tone: "danger",
          text: err instanceof Error ? err.message : String(err),
        });
      },
    },
    odkQueryClient,
  );

  const stopMutation = useMutation(
    {
      mutationFn: (botId?: string) =>
        stopBotGroup(
          groupId,
          botId || activeThreadId
            ? {
                botId: botId || undefined,
                threadId: activeThreadId ?? undefined,
              }
            : undefined,
        ),
      onSuccess: (res, botId) => {
        const stoppedMember = botId ? memberById.get(botId) : undefined;
        setNotice({
          tone: "brand",
          text: stoppedMember
            ? isZh
              ? `已停止 @${stoppedMember.bot_handle}（至 #${res.stopped_through_seq}），取消了 ${res.canceled_deliveries} 条待投递交接。`
              : `Stopped @${stoppedMember.bot_handle} through #${res.stopped_through_seq} (${res.canceled_deliveries} pending canceled).`
            : isZh
              ? `已触发熔断停止（至 #${res.stopped_through_seq}），取消了 ${res.canceled_deliveries} 条待投递交接。发送新消息可继续群聊。`
              : `Stopped all handoffs through #${res.stopped_through_seq} (${res.canceled_deliveries} pending delivery canceled). Send a new message to resume.`,
        });
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBotGroup(groupId),
        });
        void odkQueryClient.invalidateQueries({
          queryKey: ["odk", "hub", "bot-groups"],
        });
      },
      onError: (err) => {
        setNotice({
          tone: "danger",
          text: err instanceof Error ? err.message : String(err),
        });
      },
    },
    odkQueryClient,
  );

  const replyModeMutation = useMutation(
    {
      mutationFn: (nextMode: string) =>
        updateBotGroup(groupId, { reply_mode: nextMode }),
      onMutate: async (nextMode) => {
        const key = odkQueryKeys.hubBotGroup(groupId, activeThreadId);
        const previous = odkQueryClient.getQueryData<BotGroupDetail>(key);
        if (previous) {
          odkQueryClient.setQueryData<BotGroupDetail>(key, {
            ...previous,
            reply_mode: nextMode,
          });
        }
        return { key, previous };
      },
      onError: (err, _nextMode, ctx) => {
        if (ctx?.previous) {
          odkQueryClient.setQueryData(ctx.key, ctx.previous);
        }
        setNotice({
          tone: "danger",
          text: err instanceof Error ? err.message : String(err),
        });
      },
      onSettled: () => {
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBotGroup(groupId),
        });
        void odkQueryClient.invalidateQueries({
          queryKey: ["odk", "hub", "bot-groups"],
        });
      },
    },
    odkQueryClient,
  );

  const createThreadMutation = useMutation(
    {
      mutationFn: () => createBotGroupThread(groupId),
      onSuccess: (created) => {
        setActiveThreadId(created.id);
        setNotice(null);
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBotGroup(groupId),
        });
        void odkQueryClient.invalidateQueries({
          queryKey: ["odk", "hub", "bot-groups"],
        });
      },
      onError: (err) => {
        setNotice({
          tone: "danger",
          text: err instanceof Error ? err.message : String(err),
        });
      },
    },
    odkQueryClient,
  );

  const deleteThreadMutation = useMutation(
    {
      mutationFn: (threadId: string) => deleteBotGroupThread(groupId, threadId),
      onSuccess: () => {
        setActiveThreadId(null);
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBotGroup(groupId),
        });
        void odkQueryClient.invalidateQueries({
          queryKey: ["odk", "hub", "bot-groups"],
        });
      },
      onError: (err) => {
        setNotice({
          tone: "danger",
          text: err instanceof Error ? err.message : String(err),
        });
      },
    },
    odkQueryClient,
  );

  const handleSend = () => {
    const text = draft.trim();
    if (!text || sendMutation.isPending) return;
    sendMutation.mutate(text);
  };

  const insertMention = (member: BotGroupMember) => {
    const token = `@${member.bot_handle} `;
    setDraft((prev) => {
      if (!prev) return token;
      const needsSpace = !/\s$/.test(prev);
      return `${prev}${needsSpace ? " " : ""}${token}`;
    });
  };

  if (groupQuery.isLoading && !group) {
    return (
      <div
        className="flex h-full min-h-0 flex-1 items-center justify-center text-foreground-muted"
        data-testid="bot-group-chat-loading"
      >
        <Spinner className="size-5" />
      </div>
    );
  }

  if (groupQuery.isError || !group) {
    return (
      <div
        className="flex h-full min-h-0 flex-1 flex-col bg-background"
        data-testid="bot-group-chat-error"
      >
        {onBack ? (
          <div className="flex shrink-0 items-center border-b border-border-outline bg-surface px-3 py-2.5">
            <IconButton
              size="icon-sm"
              variant="ghost"
              aria-label={isZh ? "返回消息列表" : "Back to messages"}
              data-testid="bot-group-back-btn"
              onClick={onBack}
            >
              <ChevronLeft size={18} />
            </IconButton>
          </div>
        ) : null}
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <EmptyState>
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Users size={18} />
              </EmptyMedia>
              <EmptyTitle>
                {isZh ? "无法加载群聊" : "Could not load group"}
              </EmptyTitle>
              <EmptyDescription>
                {groupQuery.error instanceof Error
                  ? groupQuery.error.message
                  : isZh
                    ? "群聊可能已被归档或删除。"
                    : "This group may have been archived."}
              </EmptyDescription>
            </EmptyHeader>
          </EmptyState>
        </div>
      </div>
    );
  }

  const threads = group.threads ?? [];
  const pendingAsks = group.pending_asks ?? [];
  const activeThread = activeThreadId
    ? (threads.find((t) => t.id === activeThreadId) ?? null)
    : null;
  const currentReplyMode = (group.reply_mode ?? "all").trim() || "all";
  const replyModeLabel = formatBotGroupReplyModeLabel(
    currentReplyMode,
    group.members,
    isZh,
  );
  const groupTopic = (group.topic ?? "").trim();
  const isIsolated = group.isolate_sessions !== false;
  const isStoppedAtHead =
    group.stopped_through_seq > 0 &&
    group.stopped_through_seq >= group.latest_seq &&
    group.latest_seq > 0;

  return (
    <div
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background"
      data-testid="precision-bot-group-chat"
      data-group-id={group.id}
    >
      {confirmDeleteDialog}

      {/* Header */}
      <header
        className={cn(
          "flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface",
          compact ? "px-3 py-2.5" : "px-4 py-3",
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          {onBack ? (
            <IconButton
              size="icon-sm"
              variant="ghost"
              aria-label={isZh ? "返回消息列表" : "Back to messages"}
              data-testid="bot-group-back-btn"
              onClick={onBack}
              className="-ml-1 shrink-0"
            >
              <ChevronLeft size={18} />
            </IconButton>
          ) : null}

          <div className="hidden shrink-0 -space-x-1.5 sm:flex">
            {group.members.slice(0, 4).map((member) => {
              const peekable = canPeekMember(member);
              return (
                <UnstyledAction
                  key={member.bot_id}
                  disabled={!peekable}
                  onClick={() => handlePeekMember(member)}
                  className={cn(
                    "rounded-lg ring-2 ring-surface transition-transform",
                    peekable && "hover:z-10 hover:scale-105",
                  )}
                  title={
                    peekable
                      ? isZh
                        ? `查看 ${member.bot_name} 的会话`
                        : `Peek ${member.bot_name}'s chat`
                      : `${member.bot_name} (@${member.bot_handle})`
                  }
                  data-testid={`bot-group-header-member-${member.bot_handle}`}
                >
                  <AgentAvatarBadge
                    agent={memberToAvatarAgent(member, agentById)}
                    size="xs"
                  />
                </UnstyledAction>
              );
            })}
            {group.members.length > 4 ? (
              <Badge variant="neutral" size="sm" className="ml-2">
                +{group.members.length - 4}
              </Badge>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex flex-wrap items-center gap-1.5">
              <h2 className="truncate text-[14.5px] font-semibold text-foreground">
                {group.name}
              </h2>
              <Badge variant="neutral" size="sm">
                {group.members.length} {isZh ? "位" : "bots"}
              </Badge>
              {isIsolated ? (
                <Badge
                  variant="outline"
                  size="sm"
                  data-testid="bot-group-isolated-badge"
                  className="hidden gap-1 sm:inline-flex"
                >
                  <ShieldCheck size={10} />
                  <span>{isZh ? "独立上下文" : "Isolated"}</span>
                </Badge>
              ) : null}
              {isStoppedAtHead ? (
                <Badge variant="danger" size="sm">
                  {isZh ? "已熔断停止" : "Stopped"}
                </Badge>
              ) : null}
            </div>
            {groupTopic ? (
              <span
                className="truncate text-[11.5px] text-foreground-muted"
                title={groupTopic}
                data-testid="bot-group-topic"
              >
                {groupTopic}
              </span>
            ) : (
              <span className="truncate text-[11.5px] text-foreground-muted">
                {group.members.map((m) => `@${m.bot_handle}`).join(" · ")}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setManageOpen(true)}
            data-testid="bot-group-manage-btn"
            aria-label={isZh ? "群设置与成员" : "Group settings & members"}
          >
            <Settings2 size={13.5} />
            <span className="hidden sm:inline">
              {isZh ? "设置" : "Settings"}
            </span>
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={stopMutation.isPending}
            onClick={() => stopMutation.mutate(undefined)}
            data-testid="bot-group-stop-btn"
          >
            {stopMutation.isPending ? (
              <Spinner className="size-3.5" />
            ) : (
              <OctagonX size={13.5} />
            )}
            <span>{isZh ? "停止" : "Stop"}</span>
          </Button>
        </div>
      </header>

      {/* Topic Threads Bar (主讨论 + Topic Threads + 新话题) */}
      <div
        className={cn(
          "flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline/70 bg-background-secondary/45 py-1.5",
          compact ? "px-3" : "px-4",
        )}
        data-testid="bot-group-threads-bar"
      >
        <ActionChip
          active={activeThreadId === null}
          onClick={() => setActiveThreadId(null)}
          className="shrink-0 px-2.5 py-1 text-[11.5px]"
          data-testid="bot-group-thread-main"
        >
          <Users size={11.5} />
          <span>{isZh ? "主讨论" : "Main"}</span>
        </ActionChip>

        {threads.map((thread) => {
          const isActive = activeThreadId === thread.id;
          return (
            <ActionChip
              key={thread.id}
              active={isActive}
              onClick={() => setActiveThreadId(thread.id)}
              className="max-w-[180px] shrink-0 px-2.5 py-1 text-[11.5px]"
              data-testid={`bot-group-thread-${thread.id}`}
            >
              <MessageSquare size={11.5} className="shrink-0" />
              <span className="truncate">
                {thread.title || (isZh ? "新话题" : "New topic")}
              </span>
              {thread.message_count > 0 ? (
                <span className="font-mono text-[10px] text-foreground-muted">
                  {thread.message_count}
                </span>
              ) : null}
            </ActionChip>
          );
        })}

        <ActionChip
          onClick={() => createThreadMutation.mutate()}
          disabled={createThreadMutation.isPending}
          className="shrink-0 border-dashed px-2.5 py-1 text-[11.5px]"
          data-testid="bot-group-new-thread-btn"
        >
          {createThreadMutation.isPending ? (
            <Spinner className="size-3" />
          ) : (
            <Plus size={11.5} />
          )}
          <span>{isZh ? "新话题" : "New topic"}</span>
        </ActionChip>

        {activeThread ? (
          <Menu>
            <MenuTrigger
              render={
                <IconButton
                  size="icon-xs"
                  variant="ghost"
                  aria-label={isZh ? "话题操作" : "Topic actions"}
                  data-testid="bot-group-thread-actions-btn"
                  className="ml-auto shrink-0"
                />
              }
            >
              <Ellipsis size={14} />
            </MenuTrigger>
            <MenuPopup align="end" className="w-40">
              <MenuItem
                onClick={() => setRenameThreadTarget(activeThread)}
                data-testid="bot-group-thread-rename-item"
              >
                <Pencil size={13.5} />
                <span>{isZh ? "重命名话题" : "Rename topic"}</span>
              </MenuItem>
              <MenuSeparator />
              <MenuItem
                variant="destructive"
                onClick={() =>
                  confirmDelete({
                    title: isZh
                      ? `归档话题「${activeThread.title || "新话题"}」？`
                      : `Archive topic “${activeThread.title || "New topic"}”?`,
                    description: isZh
                      ? "归档后将返回主讨论区，该话题不再显示在顶部话题栏。"
                      : "You will return to the main room and this topic will be hidden.",
                    action: isZh ? "归档" : "Archive",
                    onDelete: () =>
                      deleteThreadMutation
                        .mutateAsync(activeThread.id)
                        .catch(() => {}),
                  })
                }
                data-testid="bot-group-thread-archive-item"
              >
                <Trash2 size={13.5} />
                <span>{isZh ? "归档话题" : "Archive topic"}</span>
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : null}
      </div>

      {/* Member Strip: clickable Peek + Per-Bot Stop */}
      {group.members.length > 0 ? (
        <div
          className={cn(
            "flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline/50 bg-surface/70 py-1.5",
            compact ? "px-3" : "px-4",
          )}
          data-testid="bot-group-members-strip"
        >
          {group.members.map((member) => {
            const peekable = canPeekMember(member);
            const memberStopped =
              (member.stopped_through_seq ?? 0) > 0 &&
              (member.stopped_through_seq ?? 0) >= group.latest_seq &&
              group.latest_seq > 0;
            return (
              <div
                key={member.bot_id}
                className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border-outline/80 bg-background px-2 py-0.5 text-[11.5px]"
                data-testid={`bot-group-member-pill-${member.bot_id}`}
              >
                <UnstyledAction
                  disabled={!peekable}
                  onClick={() => handlePeekMember(member)}
                  className={cn(
                    "inline-flex items-center gap-1.5 text-left",
                    peekable
                      ? "text-foreground hover:text-brand"
                      : "cursor-default text-foreground-secondary",
                  )}
                  title={
                    peekable
                      ? isZh
                        ? `查看 ${member.bot_name} 的会话`
                        : `Peek ${member.bot_name}'s chat`
                      : member.bot_name
                  }
                  data-testid={`bot-group-member-peek-${member.bot_handle}`}
                >
                  <StatusDot
                    tone={memberStatusTone(member, agentById)}
                    size="xs"
                  />
                  <span className="max-w-[96px] truncate font-medium">
                    {member.bot_name}
                  </span>
                </UnstyledAction>
                {memberStopped ? (
                  <span className="text-[10px] text-destructive-foreground">
                    {isZh ? "已停" : "stopped"}
                  </span>
                ) : null}
                <IconButton
                  size="icon-xs"
                  variant="ghost"
                  disabled={stopMutation.isPending}
                  aria-label={
                    isZh ? `停止 ${member.bot_name}` : `Stop ${member.bot_name}`
                  }
                  title={
                    isZh ? `仅停止 ${member.bot_name}` : `Stop ${member.bot_name}`
                  }
                  onClick={() => stopMutation.mutate(member.bot_id)}
                  data-testid={`bot-group-stop-bot-${member.bot_id}`}
                  className="size-4.5 rounded-full text-foreground-muted hover:bg-destructive/10 hover:text-destructive-foreground"
                >
                  <Square size={9} fill="currentColor" />
                </IconButton>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Optional inline status / circuit-breaker notice */}
      {notice ? (
        <div className={cn("shrink-0 pt-2.5", compact ? "px-3" : "px-4")}>
          <NoticeBanner tone={notice.tone} title={notice.text} />
        </div>
      ) : null}

      {/* Message stream */}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto py-3.5",
          compact ? "px-3" : "px-4",
        )}
        data-testid="bot-group-messages"
      >
        {group.messages.length === 0 ? (
          <div className="my-auto flex items-center justify-center py-8">
            <EmptyState>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Users size={18} />
                </EmptyMedia>
                <EmptyTitle>
                  {activeThread
                    ? activeThread.title || (isZh ? "新话题讨论" : "New topic")
                    : isZh
                      ? "开始群聊协作"
                      : "Start collaborating"}
                </EmptyTitle>
                <EmptyDescription>
                  {groupTopic
                    ? groupTopic
                    : isZh
                      ? "输入 @成员 指定唤醒某位智能体，或直接发送消息通知全体成员。智能体回复中的 @提及 会自动交接给队友。"
                      : "Mention @handle to wake specific Bots, or post directly to notify everyone. Bot replies containing @handle automatically hand off to teammates."}
                </EmptyDescription>
              </EmptyHeader>
            </EmptyState>
          </div>
        ) : (
          group.messages.map((msg) => (
            <GroupMessageBubble
              key={msg.id}
              msg={msg}
              memberById={memberById}
              agentById={agentById}
              isZh={isZh}
              canPeekMember={canPeekMember}
              onPeekMember={handlePeekMember}
            />
          ))
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Group Needs-You Approval/Ask Dock */}
      {pendingAsks.length > 0 ? (
        <BotGroupApprovalDock
          groupId={group.id}
          pendingAsks={pendingAsks}
          agentById={agentById}
          isZh={isZh}
          onError={(msg) => setNotice({ tone: "danger", text: msg })}
        />
      ) : null}

      {/* Composer */}
      <footer
        className={cn(
          "shrink-0 border-t border-border-outline bg-surface",
          compact ? "px-3 py-2.5" : "px-4 py-3",
        )}
      >
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          {/* Reply Mode Picker (Orca-inspired) */}
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={replyModeMutation.isPending}
                  data-testid="bot-group-reply-mode-trigger"
                  className="h-6 max-w-[200px] gap-1 border border-border-outline/80 bg-background-secondary/60 px-2"
                />
              }
            >
              <span className="shrink-0 text-[11px] text-foreground-muted">
                {isZh ? "回复:" : "Replies:"}
              </span>
              <span className="truncate text-[11.5px] font-medium text-foreground">
                {replyModeLabel}
              </span>
              {replyModeMutation.isPending ? (
                <Spinner className="size-3 shrink-0" />
              ) : (
                <ChevronDown size={11.5} className="shrink-0 text-foreground-muted" />
              )}
            </MenuTrigger>
            <MenuPopup
              side="top"
              align="start"
              className="w-56"
              data-testid="bot-group-reply-mode-menu"
            >
              <MenuGroup>
                <MenuGroupLabel>
                  {isZh ? "默认谁来回复" : "Who replies by default"}
                </MenuGroupLabel>
                <MenuRadioGroup value={currentReplyMode}>
                  <MenuRadioItem
                    value="all"
                    onClick={() => {
                      if (currentReplyMode !== "all") {
                        replyModeMutation.mutate("all");
                      }
                    }}
                    data-testid="bot-group-reply-mode-all"
                  >
                    <Users size={14} className="text-foreground-muted" />
                    <span>{isZh ? "全群回复" : "All bots"}</span>
                  </MenuRadioItem>
                  <MenuRadioItem
                    value="mentions"
                    onClick={() => {
                      if (currentReplyMode !== "mentions") {
                        replyModeMutation.mutate("mentions");
                      }
                    }}
                    data-testid="bot-group-reply-mode-mentions"
                  >
                    <AtSign size={14} className="text-foreground-muted" />
                    <span>{isZh ? "仅 @ 时回复" : "Only when mentioned"}</span>
                  </MenuRadioItem>
                  {group.members.length > 0 ? <MenuSeparator /> : null}
                  {group.members.map((member) => {
                    const value = `bot:${member.bot_id}`;
                    return (
                      <MenuRadioItem
                        key={member.bot_id}
                        value={value}
                        onClick={() => {
                          if (currentReplyMode !== value) {
                            replyModeMutation.mutate(value);
                          }
                        }}
                        data-testid={`bot-group-reply-mode-bot-${member.bot_id}`}
                      >
                        <AgentAvatarBadge
                          agent={memberToAvatarAgent(member, agentById)}
                          size="xs"
                        />
                        <span className="truncate">
                          {isZh
                            ? `默认 @${member.bot_name} 统筹`
                            : `Default @${member.bot_name}`}
                        </span>
                      </MenuRadioItem>
                    );
                  })}
                </MenuRadioGroup>
              </MenuGroup>
            </MenuPopup>
          </Menu>

          <span className="text-[11px] font-medium text-foreground-muted">
            {isZh ? "快速 @：" : "Mention:"}
          </span>
          {group.members.map((member) => (
            <ActionChip
              key={member.bot_id}
              onClick={() => insertMention(member)}
              className="px-2 py-0.5 text-[11.5px]"
              data-testid={`bot-group-mention-chip-${member.bot_handle}`}
            >
              <span>@{member.bot_handle}</span>
              <span className="hidden text-foreground-muted sm:inline">
                {member.bot_name}
              </span>
            </ActionChip>
          ))}
        </div>

        <div className="flex items-end gap-2">
          <Textarea
            size="sm"
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              activeThread
                ? isZh
                  ? `在话题「${activeThread.title || "新话题"}」中发消息（Enter 发送）`
                  : `Message in “${activeThread.title || "New topic"}” (Enter to send)`
                : isZh
                  ? "发消息到群聊（输入 @handle 指定智能体，Enter 发送，Shift+Enter 换行）"
                  : "Message the group (@handle to target a Bot, Enter to send, Shift+Enter for newline)"
            }
            data-testid="bot-group-composer-input"
            className="min-h-[44px] flex-1 resize-none"
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                handleSend();
              }
            }}
          />
          <Button
            variant="primary"
            size="sm"
            disabled={!draft.trim() || sendMutation.isPending}
            onClick={handleSend}
            data-testid="bot-group-send-btn"
            className="h-9 shrink-0 px-3.5"
          >
            {sendMutation.isPending ? (
              <Spinner className="size-3.5" />
            ) : (
              <Send size={13.5} />
            )}
            <span>{isZh ? "发送" : "Send"}</span>
          </Button>
        </div>
      </footer>

      <ManageBotGroupDialog
        open={manageOpen}
        onOpenChange={setManageOpen}
        group={group}
        allAgents={agents}
        onDeleted={onGroupDeleted}
      />

      <RenameThreadDialog
        open={Boolean(renameThreadTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameThreadTarget(null);
        }}
        groupId={group.id}
        thread={renameThreadTarget}
      />
    </div>
  );
}

function GroupMessageBubble({
  msg,
  memberById,
  agentById,
  isZh,
  canPeekMember,
  onPeekMember,
}: {
  msg: BotGroupMessage;
  memberById: ReadonlyMap<string, BotGroupMember>;
  agentById: ReadonlyMap<string, PrecisionAgentMember>;
  isZh: boolean;
  canPeekMember: (member: BotGroupMember | undefined) => boolean;
  onPeekMember: (member: BotGroupMember | undefined) => void;
}) {
  const isOwner = msg.author_kind === "owner";
  const authorMember = msg.author_bot_id
    ? memberById.get(msg.author_bot_id)
    : undefined;
  const authorHandle = authorMember?.bot_handle;
  const mentionedTargets = msg.mentioned_bot_ids
    .map((id) => memberById.get(id))
    .filter((m): m is BotGroupMember => Boolean(m));

  if (isOwner) {
    return (
      <div
        className="flex flex-col items-end gap-1"
        data-testid={`bot-group-msg-${msg.seq}`}
      >
        <div className="flex items-center gap-2 text-[11px] text-foreground-muted">
          <span>{msg.author_name}</span>
          <span className="font-mono">#{msg.seq}</span>
          <span>{formatTime(msg.created_at)}</span>
        </div>
        <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-primary px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words text-primary-foreground shadow-xs sm:max-w-[78%]">
          {msg.text}
        </div>
        {mentionedTargets.length > 0 ? (
          <div className="flex flex-wrap items-center justify-end gap-1">
            {mentionedTargets.map((target) => (
              <Badge key={target.bot_id} variant="brand" size="sm">
                <ArrowRight size={10} />
                <span>@{target.bot_handle}</span>
              </Badge>
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  const avatarAgent = authorMember
    ? memberToAvatarAgent(authorMember, agentById)
    : {
        id: msg.author_bot_id ?? msg.id,
        name: msg.author_name,
        status: "idle" as const,
      };
  const peekable = canPeekMember(authorMember);

  return (
    <div
      className="flex items-start gap-2.5"
      data-testid={`bot-group-msg-${msg.seq}`}
    >
      <UnstyledAction
        disabled={!peekable}
        onClick={() => onPeekMember(authorMember)}
        className={cn(
          "mt-0.5 shrink-0 rounded-lg transition-opacity",
          peekable ? "hover:opacity-85" : "cursor-default",
        )}
        title={
          peekable
            ? isZh
              ? `查看 ${msg.author_name} 的会话`
              : `Peek ${msg.author_name}'s chat`
            : msg.author_name
        }
        data-testid={`bot-group-msg-avatar-${msg.seq}`}
      >
        <AgentAvatarBadge agent={avatarAgent} size="sm" />
      </UnstyledAction>
      <div className="flex min-w-0 max-w-[84%] flex-col gap-1 sm:max-w-[80%]">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-foreground-muted">
          <UnstyledAction
            disabled={!peekable}
            onClick={() => onPeekMember(authorMember)}
            className={cn(
              "font-medium text-foreground",
              peekable ? "hover:text-brand hover:underline" : "cursor-default",
            )}
            data-testid={`bot-group-msg-author-${msg.seq}`}
          >
            {msg.author_name}
          </UnstyledAction>
          {authorHandle ? (
            <Badge variant="mono" size="sm">
              @{authorHandle}
            </Badge>
          ) : null}
          <span className="font-mono">#{msg.seq}</span>
          <span>{formatTime(msg.created_at)}</span>
          {msg.status === "stopped" ? (
            <Badge variant="danger" size="sm">
              {isZh ? "交接已熔断" : "Handoff stopped"}
            </Badge>
          ) : null}
        </div>
        <div className="rounded-2xl rounded-tl-sm border border-border-outline bg-card px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words text-foreground shadow-2xs">
          {msg.text}
        </div>
        {mentionedTargets.length > 0 && msg.status !== "stopped" ? (
          <div
            className="flex flex-wrap items-center gap-1"
            data-testid={`bot-group-handoff-${msg.seq}`}
          >
            {mentionedTargets.map((target) => (
              <Badge key={target.bot_id} variant="brand" size="sm">
                <span>@{authorHandle ?? msg.author_name}</span>
                <ArrowRight size={10} />
                <span>@{target.bot_handle}</span>
              </Badge>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
