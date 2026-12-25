/**
 * Shared Bot Group Chat Room UI (`PrecisionBotGroupChat`) & Group Creation Dialog (`CreateBotGroupDialog`).
 *
 * Strictly built with `@/components/odk-ui` primitives (Coss UI):
 * - Header: group name, member avatar stack, member management dialog, red "停止全部 / Stop All" circuit-breaker
 * - Message stream: human owner messages on right, Bot replies on left with avatar + name badge + `@BotA -> @BotB` handoff indicator
 * - Composer: `@` mention quick chips for group members + Enter to send
 */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  OctagonX,
  Send,
  Settings2,
  Trash2,
  Users,
} from "lucide-react";
import {
  createBotGroup,
  deleteBotGroup,
  getBotGroup,
  postBotGroupMessage,
  stopBotGroup,
  updateBotGroup,
  type BotGroupDetail,
  type BotGroupMember,
  type BotGroupMessage,
  type BotGroupSummary,
} from "@/lib/botGroupsApi";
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
  EmptyState,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Input,
  NoticeBanner,
  SelectableCard,
  Spinner,
  Textarea,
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
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useDialogOpenInit(open, `create-group:${spaceId ?? "all"}`, () => {
    setName("");
    setSelectedIds(agents.slice(0, 2).map((a) => a.id));
    setError(null);
  });

  const minRequired = agents.length >= 2 ? 2 : 1;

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
              ? `请至少选择 ${minRequired} 位智能体成员`
              : `Pick at least ${minRequired} Bot members`,
          );
        }
        return createBotGroup({
          name: trimmed,
          space_id: spaceId,
          member_bot_ids: selectedIds,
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
            ? "将多个智能体拉入同一个协作房间，支持 @提及 自动交接与一键停止熔断。"
            : "Bring multiple Bots into one shared room with @mention handoffs and one-click Stop."}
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
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh
                ? `选择成员（至少 ${minRequired} 位）`
                : `Select Members (at least ${minRequired})`}
            </span>
            <span className="font-mono text-[11px] text-foreground-muted">
              {selectedIds.length} / {agents.length}
            </span>
          </div>
          {agents.length === 0 ? (
            <p className="rounded-lg border border-border-outline bg-background-secondary/50 px-3 py-2.5 text-xs text-foreground-muted">
              {isZh
                ? "当前空间暂无可用智能体，请先新建或升格智能体。"
                : "No Bots available in this Space yet."}
            </p>
          ) : (
            <div className="flex max-h-60 flex-col gap-1.5 overflow-y-auto pr-0.5">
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

        {error ? (
          <NoticeBanner tone="danger" title={error} />
        ) : null}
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
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    group.members.map((m) => m.bot_id),
  );
  const [error, setError] = useState<string | null>(null);

  useDialogOpenInit(open, `manage-group:${group.id}:${group.updated_at}`, () => {
    setName(group.name);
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
          terminalId: "",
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
        return updateBotGroup(group.id, {
          name: trimmed !== group.name ? trimmed : undefined,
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
            ? "修改群聊名称、增减智能体成员，或归档此群聊。"
            : "Rename the group, manage Bot members, or archive this room."}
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
            {isZh ? "群成员" : "Members"}
          </span>
          <div className="flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-0.5">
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

export interface PrecisionBotGroupChatProps {
  groupId: string;
  agents: readonly PrecisionAgentMember[];
  onGroupDeleted?: () => void;
}

export function PrecisionBotGroupChat({
  groupId,
  agents,
  onGroupDeleted,
}: PrecisionBotGroupChatProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [draft, setDraft] = useState("");
  const [manageOpen, setManageOpen] = useState(false);
  const [notice, setNotice] = useState<{
    tone: "danger" | "neutral" | "brand";
    text: string;
  } | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const lastMsgCountRef = useRef(0);

  const groupQuery = useQuery(
    {
      queryKey: odkQueryKeys.hubBotGroup(groupId),
      queryFn: ({ signal }) => getBotGroup(groupId, signal),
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
    setNotice(null);
    lastMsgCountRef.current = 0;
  }, [groupId]);

  const sendMutation = useMutation(
    {
      mutationFn: (text: string) => postBotGroupMessage(groupId, text),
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
      mutationFn: () => stopBotGroup(groupId),
      onSuccess: (res) => {
        setNotice({
          tone: "brand",
          text: isZh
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
        className="flex h-full min-h-0 flex-1 items-center justify-center p-6"
        data-testid="bot-group-chat-error"
      >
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
    );
  }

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
      {/* Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border-outline bg-surface px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex -space-x-1.5">
            {group.members.slice(0, 4).map((member) => (
              <div
                key={member.bot_id}
                className="rounded-lg ring-2 ring-surface"
                title={`${member.bot_name} (@${member.bot_handle})`}
              >
                <AgentAvatarBadge
                  agent={memberToAvatarAgent(member, agentById)}
                  size="xs"
                />
              </div>
            ))}
            {group.members.length > 4 ? (
              <Badge variant="neutral" size="sm" className="ml-2">
                +{group.members.length - 4}
              </Badge>
            ) : null}
          </div>
          <div className="flex min-w-0 flex-col">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[14.5px] font-semibold text-foreground">
                {group.name}
              </h2>
              <Badge variant="neutral" size="sm">
                {group.members.length} {isZh ? "位成员" : "members"}
              </Badge>
              {isStoppedAtHead ? (
                <Badge variant="danger" size="sm">
                  {isZh ? "已熔断停止" : "Stopped"}
                </Badge>
              ) : null}
            </div>
            <span className="truncate text-[11.5px] text-foreground-muted">
              {group.members.map((m) => `@${m.bot_handle}`).join(" · ")}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setManageOpen(true)}
            data-testid="bot-group-manage-btn"
          >
            <Settings2 size={13.5} />
            <span>{isZh ? "成员管理" : "Members"}</span>
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={stopMutation.isPending}
            onClick={() => stopMutation.mutate()}
            data-testid="bot-group-stop-btn"
          >
            {stopMutation.isPending ? (
              <Spinner className="size-3.5" />
            ) : (
              <OctagonX size={13.5} />
            )}
            <span>{isZh ? "停止全部" : "Stop All"}</span>
          </Button>
        </div>
      </header>

      {/* Optional inline status / circuit-breaker notice */}
      {notice ? (
        <div className="shrink-0 px-4 pt-3">
          <NoticeBanner tone={notice.tone} title={notice.text} />
        </div>
      ) : null}

      {/* Message stream */}
      <div
        className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4"
        data-testid="bot-group-messages"
      >
        {group.messages.length === 0 ? (
          <div className="my-auto flex items-center justify-center py-10">
            <EmptyState>
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Users size={18} />
                </EmptyMedia>
                <EmptyTitle>
                  {isZh ? "开始群聊协作" : "Start collaborating"}
                </EmptyTitle>
                <EmptyDescription>
                  {isZh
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
            />
          ))
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Composer */}
      <footer className="shrink-0 border-t border-border-outline bg-surface px-4 py-3">
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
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
              <span className="text-foreground-muted">{member.bot_name}</span>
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
              isZh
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
    </div>
  );
}

function GroupMessageBubble({
  msg,
  memberById,
  agentById,
  isZh,
}: {
  msg: BotGroupMessage;
  memberById: ReadonlyMap<string, BotGroupMember>;
  agentById: ReadonlyMap<string, PrecisionAgentMember>;
  isZh: boolean;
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
        <div className="max-w-[78%] rounded-2xl rounded-tr-sm bg-primary px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap break-words text-primary-foreground shadow-xs">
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

  return (
    <div
      className="flex items-start gap-2.5"
      data-testid={`bot-group-msg-${msg.seq}`}
    >
      <div className="mt-0.5 shrink-0">
        <AgentAvatarBadge agent={avatarAgent} size="sm" />
      </div>
      <div className="flex min-w-0 max-w-[80%] flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-foreground-muted">
          <span className="font-medium text-foreground">{msg.author_name}</span>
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
