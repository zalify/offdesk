import React, { useMemo, useState } from "react";
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CornerLeftUp,
  FileText,
  Frame,
  GitBranch,
  ListChecks,
  MessageSquare,
  Pencil,
  Plus,
  Shapes,
  Table2,
} from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import type { DraftInfo } from "@/lib/api";
import { orderAgentChats, shortAgentChats } from "@/lib/agentChats";
import { filterAgentChatsByQuery } from "@/lib/botClonePicker";
import {
  chatArtifactKey,
  filterChatArtifacts,
  type ChatArtifactItem,
} from "@/lib/chatArtifacts";
import { chatTaskStatusWord, type ChatTask } from "@/lib/chatTasks";
import { cn } from "@/lib/cn";
import { formatInboxTime, splitTaskRef } from "@/lib/imInboxModel";
import type { ChatArtifactRequest } from "@/lib/odkUiStore";
import {
  CREATABLE_OPEN_ARTIFACT_TYPES,
  getOpenArtifactTypeMeta,
} from "@/lib/openArtifactsApi";
import type {
  TerminalPlanStep,
  TerminalTranscriptMessage,
} from "@/lib/terminalTranscriptApi";
import {
  derivedThreadStatus,
  formatThreadOriginKind,
  type DerivedThreadNode,
  type ThreadOrigin,
} from "@/lib/threadForks";
import { deriveThreadRecap } from "@/lib/threadTitleAndRecap";
import { useChatArtifacts } from "@/lib/useChatArtifacts";
import {
  Button,
  DetailBarButton,
  IconButton,
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  NavRow,
  SearchInput,
  Spinner,
  StatusDot,
} from "@/components/odk-ui";
import { OpenArtifactTypeIcon } from "./OpenArtifactTypeIcon.web";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import type { BotSessionTabItem } from "./PrecisionBotSessionTabs.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { DerivedStatusBadge, ThreadOriginIcon } from "./PrecisionThreadLineage.web";

/** Everything the chat's title menu and its 摘要 tab list about one conversation. */
export interface ChatOverview {
  thread: LocalAgentTaskRecord;
  agent: PrecisionAgentMember | null;
  /** The agent's conversations, this one included. */
  chats: readonly BotSessionTabItem[];
  /** The ones that are over, folded away in the message list too. */
  doneIds?: ReadonlySet<string>;
  threads: readonly LocalAgentTaskRecord[];
  origin: ThreadOrigin | null;
  parent: LocalAgentTaskRecord | null;
  /** What the parent is called over its own chat. */
  parentTitle: string | null;
  derived: readonly DerivedThreadNode[];
  steps: readonly TerminalPlanStep[];
  transcriptMessages: readonly TerminalTranscriptMessage[];
  fallbackMessages: readonly { role: "user" | "agent" | "system"; text: string }[];
  hubDrafts: readonly DraftInfo[];
  relatedDrafts: readonly DraftInfo[];
  agents: readonly PrecisionAgentMember[];
  spaceId: string | null;
  creatingChat: boolean;
  /** The tasks it leads to: the one it was started from, or what an agent has open. */
  tasks: readonly ChatTask[];
  onOpenTask: (task: ChatTask) => void;
  onOpenChat: (threadId: string) => void;
  onNewChat?: () => void;
  onArtifact: (request: Omit<ChatArtifactRequest, "threadId">) => void;
}

/** How many of a list show before 展开 / 查看全部. */
const MENU_CHATS = 4;
const MENU_DERIVED = 3;
const MENU_ARTIFACTS = 3;
const PANEL_CHATS = 6;
const PANEL_ARTIFACTS = 8;

const ROW =
  "min-h-8 border-0 px-2 text-[13.5px] text-foreground pointer-coarse:min-h-10 pointer-coarse:text-[14.5px]";
const ICON = "size-4 shrink-0 text-foreground-secondary";

function useOverviewArtifacts(overview: ChatOverview, isZh: boolean) {
  return useChatArtifacts({
    threadId: overview.thread.id,
    agentId: overview.agent?.id,
    agents: overview.agents,
    spaceId: overview.spaceId,
    hubDrafts: overview.hubDrafts,
    relatedDrafts: overview.relatedDrafts,
    transcriptMessages: overview.transcriptMessages,
    fallbackMessages: overview.fallbackMessages,
    isZh,
  }).artifacts;
}

function SectionLabel({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-7 shrink-0 items-center justify-between gap-2 px-2 text-xs font-medium text-foreground-muted">
      <span className="min-w-0 truncate">{children}</span>
      {action}
    </div>
  );
}

function ArtifactIcon({ item }: { item: ChatArtifactItem }) {
  if (item.kind === "open-artifact") {
    return <OpenArtifactTypeIcon type={item.artifactType} size={16} className={ICON} />;
  }
  const Icon = item.kind === "database" ? Table2 : item.isInteractive ? Frame : FileText;
  return <Icon strokeWidth={1.8} className={ICON} />;
}

function ArtifactRow({ item, onOpen }: { item: ChatArtifactItem; onOpen: () => void }) {
  return (
    <NavRow
      data-testid={
        item.kind === "draft"
          ? `precision-chat-artifact-${item.id}`
          : `precision-chat-${item.kind}-${item.id}`
      }
      title={item.title}
      onClick={onOpen}
      className={ROW}
      leading={<ArtifactIcon item={item} />}
    >
      <span className="min-w-0 truncate">{item.title}</span>
    </NavRow>
  );
}

function MoreRow({
  count,
  isZh,
  onClick,
  "data-testid": testId,
}: {
  count: number;
  isZh: boolean;
  onClick: () => void;
  "data-testid": string;
}) {
  return (
    <NavRow
      data-testid={testId}
      onClick={onClick}
      className={cn(ROW, "text-foreground-secondary")}
      leading={<ChevronDown strokeWidth={1.8} className={ICON} />}
    >
      {isZh ? `还有 ${count} 个` : `${count} more`}
    </NavRow>
  );
}

function ChatRows({
  overview,
  limit,
  isZh,
  onOpen,
}: {
  overview: ChatOverview;
  limit: number;
  isZh: boolean;
  onOpen: (threadId: string) => void;
}) {
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState("");
  const derivedById = useMemo(
    () => new Map(overview.derived.map((node) => [node.record.id, node])),
    [overview.derived],
  );
  const chats = useMemo(
    () =>
      orderAgentChats(
        overview.chats,
        overview.threads,
        new Set(derivedById.keys()),
      ),
    [overview.chats, derivedById, overview.threads],
  );
  const searching = query.trim().length > 0;
  const matched = useMemo(
    () => (searching ? filterAgentChatsByQuery(chats, query) : chats),
    [chats, query, searching],
  );
  const shown =
    searching || all ? matched : shortAgentChats(matched, overview.thread.id, limit);
  const hidden = searching ? 0 : matched.length - shown.length;
  return (
    <>
      {chats.length > limit ? (
        <div className="px-1 py-1">
          <SearchInput
            size="sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isZh ? "搜索分身…" : "Search clones…"}
            aria-label={isZh ? "搜索分身对话" : "Search clone chats"}
            data-testid="precision-chat-switch-search"
          />
        </div>
      ) : null}
      {shown.map((chat) => {
        const active = chat.terminalId === overview.thread.id;
        const { label } = chat;
        const derivedNode = derivedById.get(chat.terminalId);
        const isBranch = !chat.isPrimary && derivedNode?.origin.kind === "branch";
        const Icon = isBranch ? GitBranch : MessageSquare;
        return (
          <NavRow
            key={chat.terminalId}
            data-testid={`precision-chat-switch-${chat.terminalId}`}
            aria-current={active ? "true" : undefined}
            title={label}
            onClick={() => onOpen(chat.terminalId)}
            className={ROW}
            leading={<Icon strokeWidth={1.8} className={ICON} />}
            trailing={
              active ? (
                <Check strokeWidth={2} className="size-4 shrink-0 text-foreground-muted" />
              ) : chat.tone ? (
                <StatusDot tone={chat.tone} size="xs" />
              ) : undefined
            }
          >
            <span className="min-w-0 truncate">{label}</span>
          </NavRow>
        );
      })}
      {searching && shown.length === 0 ? (
        <div className="px-2 py-2 text-center text-xs text-foreground-muted">
          {isZh ? "没有匹配的分身" : "No matching clones"}
        </div>
      ) : null}
      {hidden > 0 ? (
        <MoreRow
          data-testid="precision-chat-switch-more"
          count={hidden}
          isZh={isZh}
          onClick={() => setAll(true)}
        />
      ) : null}
    </>
  );
}

function OriginRow({
  overview,
  isZh,
  onOpen,
}: {
  overview: ChatOverview;
  isZh: boolean;
  onOpen: (threadId: string) => void;
}) {
  const { origin, parent } = overview;
  if (!origin || !parent) return null;
  const title = overview.parentTitle ?? cleanConversationTitle(parent.title);
  return (
    <NavRow
      data-testid="precision-thread-origin-open-parent"
      onClick={() => onOpen(parent.id)}
      title={title}
      className={ROW}
      leading={<CornerLeftUp strokeWidth={1.8} className={ICON} />}
      trailing={
        <span className="shrink-0 text-xs text-foreground-muted">
          {formatThreadOriginKind(origin.kind, isZh)}
        </span>
      }
    >
      <span className="min-w-0 truncate">{isZh ? `来自 ${title}` : `From ${title}`}</span>
    </NavRow>
  );
}

function DerivedRows({
  overview,
  limit = Infinity,
  isZh,
  onOpen,
}: {
  overview: ChatOverview;
  limit?: number;
  isZh: boolean;
  onOpen: (threadId: string) => void;
}) {
  const [all, setAll] = useState(false);
  if (overview.derived.length === 0) return null;
  // One more row than the limit is shown instead of a row that says there is one more
  const shown =
    all || overview.derived.length <= limit + 1 ? overview.derived : overview.derived.slice(0, limit);
  return (
    <div data-testid="precision-derived-threads-list" className="flex flex-col">
      <SectionLabel>{isZh ? "从这个对话派生的" : "Started from this chat"}</SectionLabel>
      {shown.map(({ record, origin, depth }) => (
        <NavRow
          key={record.id}
          data-testid={`precision-derived-thread-${record.ref}`}
          data-depth={depth}
          onClick={() => onOpen(record.id)}
          title={cleanConversationTitle(record.title)}
          className={cn(ROW, depth === 2 && "pl-6", depth >= 3 && "pl-10")}
          leading={<ThreadOriginIcon record={record} origin={origin} size={16} />}
          trailing={<DerivedStatusBadge status={derivedThreadStatus(origin.link)} isZh={isZh} />}
        >
          <span className="min-w-0 truncate">{cleanConversationTitle(record.title)}</span>
        </NavRow>
      ))}
      {shown.length < overview.derived.length ? (
        <MoreRow
          data-testid="precision-derived-threads-more"
          count={overview.derived.length - shown.length}
          isZh={isZh}
          onClick={() => setAll(true)}
        />
      ) : null}
    </div>
  );
}

function stepProgress(steps: readonly TerminalPlanStep[]): string | null {
  if (steps.length === 0) return null;
  return `${steps.filter((s) => s.status === "completed").length}/${steps.length}`;
}

/**
 * In the chat's bar, the way to the task it is about, by its number. An agent's own chat has a
 * menu instead: what the agent has open, and its other chats that aren't over.
 */
export function ChatTasksMenu({
  overview,
  isOwn,
  isZh,
}: {
  overview: ChatOverview;
  isOwn: boolean;
  isZh: boolean;
}) {
  const { chats, threads, doneIds, thread, tasks, onOpenTask } = overview;
  const others = useMemo(() => {
    if (!isOwn) return [];
    const byId = new Map(threads.map((t) => [t.id, t]));
    return orderAgentChats(
      chats.filter(
        (chat) =>
          !chat.isPrimary &&
          chat.terminalId !== thread.id &&
          byId.has(chat.terminalId) &&
          !doneIds?.has(chat.terminalId),
      ),
      threads,
    ).map((chat) => ({
      ...chat,
      title: splitTaskRef(chat.label).title,
      at: byId.get(chat.terminalId)?.updatedAt ?? 0,
    }));
  }, [chats, doneIds, isOwn, thread.id, threads]);
  if (tasks.length === 0 && others.length === 0) return null;

  const only = tasks.length === 1 && others.length === 0 ? tasks[0] : null;
  if (only) {
    return (
      <DetailBarButton
        data-testid="precision-chat-task"
        aria-label={isZh ? `打开任务 ${only.ref}` : `Open task ${only.ref}`}
        title={only.title ?? undefined}
        onClick={() => onOpenTask(only)}
      >
        <CheckSquare aria-hidden="true" />
        {only.ref}
      </DetailBarButton>
    );
  }
  const counted = tasks.length || others.length;
  const label = isZh
    ? `${counted} 个${tasks.length > 0 ? "任务" : "对话"}`
    : `${counted} ${tasks.length > 0 ? "task" : "chat"}${counted === 1 ? "" : "s"}`;
  return (
    <Menu>
      <MenuTrigger render={<DetailBarButton data-testid="precision-chat-tasks" />}>
        {label}
        <ChevronDown aria-hidden="true" />
      </MenuTrigger>
      <MenuPopup align="end" className="max-h-[min(420px,60dvh)] w-[300px] max-w-[calc(100vw-1rem)]">
        {tasks.length > 0 ? (
          <MenuGroup>
            {others.length > 0 ? <MenuGroupLabel>{isZh ? "任务" : "Tasks"}</MenuGroupLabel> : null}
            {tasks.map((task) => (
              <MenuItem
                key={task.ref}
                data-testid={`precision-chat-task-${task.ref}`}
                onClick={() => onOpenTask(task)}
              >
                <CheckSquare aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-medium">{task.title ?? task.ref}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {task.status ? chatTaskStatusWord(task.status, isZh) : task.title ? task.ref : null}
                </span>
              </MenuItem>
            ))}
          </MenuGroup>
        ) : null}
        {tasks.length > 0 && others.length > 0 ? <MenuSeparator /> : null}
        {others.length > 0 ? (
          <MenuGroup>
            {tasks.length > 0 ? <MenuGroupLabel>{isZh ? "对话" : "Chats"}</MenuGroupLabel> : null}
            {others.map((chat) => (
              <MenuItem
                key={chat.terminalId}
                data-testid={`precision-chat-other-${chat.terminalId}`}
                onClick={() => overview.onOpenChat(chat.terminalId)}
              >
                <MessageSquare aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate font-medium">{chat.title}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {chat.tone === "run"
                    ? isZh
                      ? "进行中"
                      : "Working"
                    : chat.tone === "wa"
                      ? isZh
                        ? "等你"
                        : "Needs you"
                      : formatInboxTime(chat.at, Date.now(), isZh)}
                </span>
              </MenuItem>
            ))}
          </MenuGroup>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

/** What opens from the chat's title: the agent's other chats, related ones and the outputs. */
export function ChatTitleMenu({
  overview,
  isZh,
  onClose,
  onRename,
  onShowSummary,
}: {
  overview: ChatOverview;
  isZh: boolean;
  onClose: () => void;
  onRename?: () => void;
  onShowSummary: () => void;
}) {
  const artifacts = useOverviewArtifacts(overview, isZh);
  const progress = stepProgress(overview.steps);
  const open = (threadId: string) => {
    onClose();
    if (threadId !== overview.thread.id) overview.onOpenChat(threadId);
  };
  const showSummary = () => {
    onClose();
    onShowSummary();
  };
  return (
    <div
      data-testid="precision-chat-title-menu"
      className="flex max-h-[min(74dvh,640px)] flex-col gap-1.5 overflow-y-auto overscroll-contain [&>*]:shrink-0"
    >
      {overview.origin && overview.parent ? (
        <div data-origin="" className="flex flex-col border-b border-border-outline pb-1.5">
          <OriginRow overview={overview} isZh={isZh} onOpen={open} />
        </div>
      ) : null}
      {overview.agent ? (
        <div className="flex flex-col">
          <SectionLabel>
            {isZh ? `${overview.agent.name} 的对话` : `Chats with ${overview.agent.name}`}
          </SectionLabel>
          <ChatRows overview={overview} limit={MENU_CHATS} isZh={isZh} onOpen={open} />
          {overview.onNewChat ? (
            <NavRow
              data-testid="precision-header-new-agent-session"
              disabled={overview.creatingChat}
              onClick={() => {
                onClose();
                overview.onNewChat?.();
              }}
              className={cn(ROW, "text-foreground-secondary")}
              leading={
                overview.creatingChat ? (
                  <Spinner className="size-4" />
                ) : (
                  <Plus strokeWidth={1.8} className={ICON} />
                )
              }
            >
              {isZh ? "新建分身" : "New clone"}
            </NavRow>
          ) : null}
        </div>
      ) : null}
      {artifacts.length > 0 ? (
        <div className="flex flex-col">
          <SectionLabel>{isZh ? "产出" : "Outputs"}</SectionLabel>
          {artifacts.slice(0, MENU_ARTIFACTS).map((item) => (
            <ArtifactRow
              key={chatArtifactKey(item)}
              item={item}
              onOpen={() => {
                onClose();
                overview.onArtifact({ open: item });
              }}
            />
          ))}
          {artifacts.length > MENU_ARTIFACTS ? (
            <NavRow
              data-testid="precision-chat-title-all-artifacts"
              onClick={showSummary}
              className={cn(ROW, "text-foreground-secondary")}
              leading={<Shapes strokeWidth={1.8} className={ICON} />}
            >
              {isZh ? `查看全部 ${artifacts.length} 个` : `See all ${artifacts.length}`}
            </NavRow>
          ) : null}
        </div>
      ) : null}
      <DerivedRows overview={overview} limit={MENU_DERIVED} isZh={isZh} onOpen={open} />
      <div className="flex flex-col border-border-outline not-first:border-t not-first:pt-1.5 [[data-origin]+&]:border-t-0 [[data-origin]+&]:pt-0">
        <NavRow
          data-testid="precision-chat-title-summary"
          onClick={showSummary}
          className={ROW}
          leading={<ListChecks strokeWidth={1.8} className={ICON} />}
          trailing={
            <span className="flex shrink-0 items-center gap-1 text-xs tabular-nums text-foreground-muted">
              {progress}
              <ChevronRight size={14} strokeWidth={1.8} />
            </span>
          }
        >
          {isZh ? "做到哪了" : "Progress"}
        </NavRow>
        {onRename ? (
          <NavRow
            data-testid="precision-header-rename-btn"
            onClick={() => {
              onClose();
              onRename();
            }}
            className={ROW}
            leading={<Pencil strokeWidth={1.8} className={ICON} />}
          >
            {isZh ? "重命名" : "Rename"}
          </NavRow>
        ) : null}
      </div>
    </div>
  );
}

function StepRow({ step }: { step: TerminalPlanStep }) {
  const done = step.status === "completed";
  const active = step.status === "in_progress";
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 text-[13px] leading-5",
        done
          ? "text-foreground-muted"
          : active
            ? "font-medium text-foreground"
            : "text-foreground-secondary",
      )}
    >
      <span aria-hidden="true" className="flex h-5 w-4 shrink-0 items-center justify-center">
        {done ? (
          <Check size={14} strokeWidth={2} />
        ) : (
          <span
            className={cn("size-1.5 rounded-full", active ? "bg-brand" : "bg-foreground-muted/40")}
          />
        )}
      </span>
      <span className="min-w-0 break-words">{step.title}</span>
    </div>
  );
}

function NewArtifactMenu({ overview, isZh }: { overview: ChatOverview; isZh: boolean }) {
  return (
    <Menu>
      <MenuTrigger
        render={
          <IconButton
            variant="ghost"
            size="icon-xs"
            aria-label={isZh ? "新建产出" : "New output"}
            title={isZh ? "新建文档、表格、幻灯片或白板" : "New doc, table, slides or board"}
            data-testid="precision-chat-artifacts-create"
          />
        }
      >
        <Plus size={15} strokeWidth={1.9} />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-[180px]">
        <MenuItem onClick={() => overview.onArtifact({ create: "doc" })}>
          <FileText size={14} />
          <span>{isZh ? "文档" : "Doc"}</span>
        </MenuItem>
        <MenuItem onClick={() => overview.onArtifact({ create: "database" })}>
          <Table2 size={14} />
          <span>{isZh ? "多维表" : "Database"}</span>
        </MenuItem>
        <MenuSeparator />
        {CREATABLE_OPEN_ARTIFACT_TYPES.filter((type) =>
          ["slides", "sheets", "whiteboard", "design", "data", "page"].includes(type.id),
        ).map((type) => {
          const meta = getOpenArtifactTypeMeta(type.id);
          return (
            <MenuItem key={type.id} onClick={() => overview.onArtifact({ create: type.id })}>
              <OpenArtifactTypeIcon type={type.id} size={14} />
              <span>{isZh ? meta.labelZh : meta.labelEn}</span>
            </MenuItem>
          );
        })}
      </MenuPopup>
    </Menu>
  );
}

/** The side panel's 摘要 tab: where the work stands, the outputs and the agent's other chats. */
export function ChatSummaryPanel({ overview, isZh }: { overview: ChatOverview; isZh: boolean }) {
  const artifacts = useOverviewArtifacts(overview, isZh);
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);
  const recap = useMemo(
    () =>
      deriveThreadRecap(
        overview.transcriptMessages,
        overview.fallbackMessages,
        overview.steps,
        isZh,
      ),
    [isZh, overview.fallbackMessages, overview.steps, overview.transcriptMessages],
  );
  const progress = stepProgress(overview.steps);
  const found = filterChatArtifacts(artifacts, search);
  const shown = showAll || search.trim() ? found : found.slice(0, PANEL_ARTIFACTS);
  const open = (threadId: string) => {
    if (threadId !== overview.thread.id) overview.onOpenChat(threadId);
  };

  return (
    <div
      data-testid="precision-chat-summary"
      className="flex h-full min-h-0 flex-col gap-5 overflow-y-auto overscroll-contain bg-surface px-2 py-4 [&>*]:shrink-0"
    >
      <section className="flex flex-col gap-1">
        <SectionLabel
          action={progress ? <span className="shrink-0 tabular-nums">{progress}</span> : null}
        >
          {isZh ? "做到哪了" : "Progress"}
        </SectionLabel>
        <div className="odk-selectable flex flex-col gap-2.5 px-2 text-[13.5px] leading-[1.55] text-foreground">
          {recap?.summary ? (
            <p data-testid="precision-chat-recap-block" className="m-0 break-words">
              {recap.summary}
            </p>
          ) : overview.steps.length === 0 ? (
            <p className="m-0 text-foreground-muted">
              {isZh ? "还没有开始，发条消息试试。" : "Nothing yet. Send a message to start."}
            </p>
          ) : null}
          {recap && recap.highlights.length > 0 && overview.steps.length === 0 ? (
            <ul className="m-0 flex list-disc flex-col gap-1 pl-4 text-[13px] text-foreground-secondary">
              {recap.highlights.map((item) => (
                <li key={item} className="break-words">
                  {item}
                </li>
              ))}
            </ul>
          ) : null}
          {overview.steps.length > 0 ? (
            <div className="flex flex-col gap-1.5">
              {overview.steps.map((step, i) => (
                <StepRow key={`${i}-${step.title}`} step={step} />
              ))}
            </div>
          ) : null}
        </div>
      </section>

      <section data-testid="precision-chat-artifacts-block" className="flex flex-col">
        <SectionLabel action={<NewArtifactMenu overview={overview} isZh={isZh} />}>
          {isZh ? "产出" : "Outputs"}
          {artifacts.length > 0 ? <span className="tabular-nums"> {artifacts.length}</span> : null}
        </SectionLabel>
        {artifacts.length > PANEL_ARTIFACTS ? (
          <div className="px-2 py-1">
            <SearchInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isZh ? "搜索产出" : "Search outputs"}
              aria-label={isZh ? "搜索产出" : "Search outputs"}
            />
          </div>
        ) : null}
        {shown.map((item) => (
          <ArtifactRow
            key={chatArtifactKey(item)}
            item={item}
            onOpen={() => overview.onArtifact({ open: item })}
          />
        ))}
        {found.length === 0 ? (
          <p className="m-0 px-2 py-1 text-[13px] text-foreground-muted">
            {artifacts.length > 0
              ? isZh
                ? "没有匹配的产出"
                : "No matching outputs"
              : isZh
                ? "还没有产出"
                : "No outputs yet"}
          </p>
        ) : null}
        {found.length > shown.length ? (
          <Button
            variant="ghost"
            size="sm"
            data-testid="precision-chat-artifacts-show-all"
            onClick={() => setShowAll(true)}
            className="mt-1 w-full justify-center text-foreground-secondary"
          >
            {isZh ? `查看全部 ${found.length} 个` : `See all ${found.length}`}
          </Button>
        ) : null}
      </section>

      {overview.origin && overview.parent ? (
        <section className="flex flex-col">
          <SectionLabel>{isZh ? "来源" : "Came from"}</SectionLabel>
          <OriginRow overview={overview} isZh={isZh} onOpen={open} />
        </section>
      ) : null}
      <DerivedRows overview={overview} isZh={isZh} onOpen={open} />
      {overview.agent && overview.chats.length > 1 ? (
        <section className="flex flex-col">
          <SectionLabel>
            {isZh ? `${overview.agent.name} 的对话` : `Chats with ${overview.agent.name}`}
          </SectionLabel>
          <ChatRows overview={overview} limit={PANEL_CHATS} isZh={isZh} onOpen={open} />
        </section>
      ) : null}
    </div>
  );
}
