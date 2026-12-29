import { Suspense, useState } from "react";
import { ClipboardList, CopyPlus, MessageSquare, SlidersHorizontal, Sparkles, Wrench } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  Button,
  DetailBar,
  DetailBarButton,
  DetailBarMenu,
  DetailBody,
  DetailProperties,
  DetailProperty,
  DetailTitle,
  ListAvatar,
  ListRow,
  ListSection,
  ListState,
  ListWorking,
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  NoticeBanner,
  PaneLoading,
} from "@/components/odk-ui";
import { useI18n } from "@/lib/i18n";
import { lazyComponent } from "@/lib/lazyWithReload";
import { formatThreadActivityAge } from "@/lib/precisionThreadGrouping";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import type { UnifiedSpace } from "@/lib/unifiedSpaces";
import { collectAgentThreads, resolveAgentPrimaryThread } from "@/lib/agentThreads";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";
import { AgentPortrait } from "./AgentPortrait.web";
import { countAgentWork } from "./PrecisionAgentList.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import type { TeamOpsTab } from "./PrecisionTeamOpsDashboard.web";
import type {
  BotFatherCreateDraft,
  BotFatherLaunchRequest,
} from "./PrecisionBotFatherStudio.web";

const PrecisionTeamOpsDashboard = lazyComponent(() =>
  import("./PrecisionTeamOpsDashboard.web").then((m) => ({
    default: m.PrecisionTeamOpsDashboard,
  })),
);

const PrecisionBotFatherStudio = lazyComponent(() =>
  import("./PrecisionBotFatherStudio.web").then((m) => ({
    default: m.PrecisionBotFatherStudio,
  })),
);

const NO_SPACE = "__none__";

/** @botfather 调试工坊, shown where an agent's page would be. */
export function PrecisionBotFatherPane({
  agents,
  launch,
  onOpenChat,
  onCreateFromDraft,
}: {
  agents: readonly PrecisionAgentMember[];
  launch?: BotFatherLaunchRequest | null;
  onOpenChat?: (agent: PrecisionAgentMember) => void;
  onCreateFromDraft?: (draft: BotFatherCreateDraft) => void;
}) {
  const isZh = useI18n().locale === "zh-CN";
  return (
    <div
      data-testid="agent-botfather"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      <Suspense fallback={<PaneLoading />}>
        <PrecisionBotFatherStudio
          agents={agents}
          isZh={isZh}
          launch={launch}
          onCreateFromDraft={onCreateFromDraft}
          onOpenBotChat={
            onOpenChat
              ? (botId) => {
                  const matched = agents.find((agent) => agent.id === botId);
                  if (matched) onOpenChat(matched);
                }
              : undefined
          }
        />
      </Suspense>
    </div>
  );
}

/** 运营看板 for the Space shown, where an agent's page would be. */
export function PrecisionAgentOpsPane({
  spaceId,
  spaceName,
  agents,
  onOpenChat,
  onHandoffToBotFather,
  initialTab,
  requestedTab,
}: {
  spaceId: string | null;
  spaceName: string;
  agents: readonly PrecisionAgentMember[];
  onOpenChat: (agent: PrecisionAgentMember) => void;
  onHandoffToBotFather?: (opts: { botId: string; handoffContext: string[] }) => void;
  initialTab?: TeamOpsTab;
  requestedTab?: { tab: TeamOpsTab; seq: number } | null;
}) {
  const isZh = useI18n().locale === "zh-CN";
  return (
    <>
      <DetailBar>
        <DetailTitle testId="agent-ops-title" value={isZh ? "运营看板" : "Ops"} meta={spaceName} />
      </DetailBar>
      <div data-testid="agent-ops" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <Suspense fallback={<PaneLoading />}>
          <PrecisionTeamOpsDashboard
            spaceId={spaceId}
            spaceName={spaceName}
            bots={agents}
            isZh={isZh}
            initialTab={initialTab}
            requestedTab={requestedTab}
            onHandoffToBotFather={onHandoffToBotFather}
            onOpenBotChat={(botId) => {
              const matched = agents.find((agent) => agent.id === botId);
              if (matched) onOpenChat(matched);
            }}
          />
        </Suspense>
      </div>
    </>
  );
}

/** In a few words, what the agent is doing now. */
export function agentStateLabel(
  agent: PrecisionAgentMember,
  working: number,
  isZh: boolean,
): { text: string; tone: "live" | "attention" | "default" } {
  if (agent.status === "waiting" || (agent.waitingCount ?? 0) > 0) {
    return { text: isZh ? "等你拍板" : "Needs you", tone: "attention" };
  }
  if (working > 0) {
    return { text: isZh ? `${working} 件在做` : `${working} in progress`, tone: "live" };
  }
  if (agent.status === "offline" || agent.machineOnline === false) {
    return { text: isZh ? "离线" : "Offline", tone: "default" };
  }
  if (agent.sleepState === "waking") return { text: isZh ? "唤醒中" : "Waking", tone: "default" };
  if (agent.sleepState === "hibernated" || agent.sleepState === "hibernating") {
    return { text: isZh ? "休眠，发消息会唤醒" : "Asleep, wakes on a message", tone: "default" };
  }
  return { text: isZh ? "空闲" : "Idle", tone: "default" };
}

export interface PrecisionAgentPageProps {
  agent: PrecisionAgentMember;
  /** Every conversation; the agent's own are picked out here. */
  threads: readonly LocalAgentTaskRecord[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  /** The Spaces it can be moved to; none where it can't be moved. */
  spaces?: readonly UnifiedSpace[];
  onMoveToSpace?: (agentId: string, spaceId: string | null) => Promise<void> | void;
  /** Its main conversation. */
  onOpenChat: (agent: PrecisionAgentMember) => void;
  onOpenThread: (thread: LocalAgentTaskRecord) => void;
  onStartThread?: (agent: PrecisionAgentMember) => void;
  onOpenProfile?: (agent: PrecisionAgentMember) => void;
  /** Opens @botfather Studio focused on tuning or tidying this Bot. */
  onOpenBotFather?: (opts: {
    botId: string;
    mode?: "debug" | "tidy";
    handoffContext?: string[];
  }) => void;
  onNewTask?: () => void;
}

/**
 * One agent: what it is doing, where it belongs, and every conversation with it. Opened from the
 * list of agents, inside a `DetailPane` that says how to go back.
 */
export function PrecisionAgentPage({
  agent,
  threads,
  threadLiveActivityById,
  spaces = [],
  onMoveToSpace,
  onOpenChat,
  onOpenThread,
  onStartThread,
  onOpenProfile,
  onOpenBotFather,
  onNewTask,
}: PrecisionAgentPageProps) {
  const isZh = useI18n().locale === "zh-CN";
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const own = collectAgentThreads(agent, threads);
  const main = resolveAgentPrimaryThread(agent, threads);
  const working = countAgentWork(agent, threadLiveActivityById);
  const state = agentStateLabel(agent, working, isZh);
  const now = Date.now();
  const space = spaces.find((s) => s.id === agent.spaceId) ?? null;
  const noSpace = isZh ? "个人" : "Personal";
  const spaceName = (s: UnifiedSpace) =>
    s.kind === "cloud" ? `${s.name}（${isZh ? "云端" : "Cloud"}）` : s.name;

  const move = async (next: string) => {
    const target = next === NO_SPACE ? null : next;
    if (!onMoveToSpace || target === (agent.spaceId ?? null)) return;
    setMoving(true);
    setMoveError(null);
    try {
      await onMoveToSpace(agent.id, target);
    } catch (err) {
      setMoveError(
        err instanceof Error ? err.message : isZh ? "没能换项目" : "Couldn't move it to that project",
      );
    } finally {
      setMoving(false);
    }
  };

  const hasMenu = Boolean(onNewTask || onOpenProfile || onOpenBotFather);
  return (
    <>
      <DetailBar
        actions={
          <div className="flex items-center gap-1.5">
            {onOpenBotFather ? (
              <DetailBarButton
                data-testid="agent-page-botfather"
                onClick={() => onOpenBotFather({ botId: agent.id, mode: "debug" })}
              >
                <Wrench />
                {isZh ? "调试 / 整理" : "Debug / Tidy"}
              </DetailBarButton>
            ) : null}
            <DetailBarButton primary data-testid="agent-page-open-chat" onClick={() => onOpenChat(agent)}>
              <MessageSquare />
              {isZh ? "进入对话" : "Open chat"}
            </DetailBarButton>
          </div>
        }
        menu={
          hasMenu ? (
            <DetailBarMenu testId="agent-page-more">
              {onOpenBotFather ? (
                <MenuItem
                  onClick={() => onOpenBotFather({ botId: agent.id, mode: "tidy" })}
                  data-testid="agent-page-botfather-tidy"
                >
                  <Sparkles />
                  {isZh ? "档案瘦身 (@botfather)" : "Tidy dossier (@botfather)"}
                </MenuItem>
              ) : null}
              {onNewTask ? (
                <MenuItem onClick={onNewTask} data-testid="agent-page-new-task">
                  <ClipboardList />
                  {isZh ? "新建任务" : "New task"}
                </MenuItem>
              ) : null}
              {onOpenProfile ? (
                <MenuItem onClick={() => onOpenProfile(agent)} data-testid="agent-page-profile">
                  <SlidersHorizontal />
                  {isZh ? "档案与记忆" : "Profile and memory"}
                </MenuItem>
              ) : null}
            </DetailBarMenu>
          ) : undefined
        }
      >
        <DetailTitle
          testId="agent-page-title"
          value={agent.name}
          meta={agent.role?.trim() || undefined}
          picture={
            <ListAvatar size="sm" working={working > 0}>
              <AgentPortrait agent={agent} />
            </ListAvatar>
          }
        />
      </DetailBar>
      <DetailBody className="gap-4">
        {moveError ? <NoticeBanner tone="danger" title={moveError} /> : null}
        <DetailProperties testId="agent-page-properties">
          <DetailProperty label={isZh ? "状态" : "Status"} disabled>
            {state.tone === "live" ? (
              <ListWorking>{state.text}</ListWorking>
            ) : (
              <ListState tone={state.tone}>{state.text}</ListState>
            )}
          </DetailProperty>
          {onMoveToSpace && spaces.length > 0 ? (
            <Menu>
              <MenuTrigger
                render={
                  <DetailProperty
                    label={isZh ? "所在项目" : "Project"}
                    disabled={moving}
                    data-testid="agent-page-space"
                  />
                }
              >
                <span className="truncate">{space ? spaceName(space) : noSpace}</span>
              </MenuTrigger>
              <MenuPopup align="start" className="min-w-[180px]">
                <MenuRadioGroup value={agent.spaceId ?? NO_SPACE} onValueChange={(v) => void move(String(v))}>
                  {spaces.map((s) => (
                    <MenuRadioItem key={s.id} value={s.id} data-testid={`agent-page-space-${s.id}`}>
                      {spaceName(s)}
                    </MenuRadioItem>
                  ))}
                  <MenuRadioItem value={NO_SPACE}>{noSpace}</MenuRadioItem>
                </MenuRadioGroup>
              </MenuPopup>
            </Menu>
          ) : (
            <DetailProperty label={isZh ? "所在项目" : "Project"} disabled>
              <span className="truncate">{space ? spaceName(space) : noSpace}</span>
            </DetailProperty>
          )}
          {agent.engine ? (
            <DetailProperty label={isZh ? "引擎" : "Engine"} disabled>
              <span className="truncate">{agent.engine}</span>
            </DetailProperty>
          ) : null}
          <DetailProperty label={isZh ? "电脑" : "Computer"} disabled>
            <span className="truncate">
              {agent.machineOnline === false || agent.status === "offline"
                ? isZh
                  ? "离线"
                  : "Offline"
                : isZh
                  ? "在线"
                  : "Online"}
            </span>
          </DetailProperty>
        </DetailProperties>

        <ListSection
          testId="agent-page-chats"
          label={isZh ? "对话" : "Chats"}
          count={own.length}
          empty={isZh ? "还没有对话，点「进入对话」开始" : "No chats yet. Open chat to start one."}
          action={
            onStartThread ? (
              <Button
                variant="ghost"
                size="xs"
                data-testid="agent-page-new-chat"
                onClick={() => onStartThread(agent)}
              >
                <CopyPlus />
                {isZh ? "新建分身" : "New clone"}
              </Button>
            ) : undefined
          }
        >
          {own.map((thread) => {
            const live = threadLiveActivityById?.get(thread.id)?.state;
            const status = agent.sessionStatuses?.[thread.id];
            const ref = agent.sessionTaskRefs?.[thread.id];
            const age = formatThreadActivityAge(thread.updatedAt, now, isZh);
            const isMain = thread.id === main?.id;
            return (
              <ListRow
                key={thread.id}
                testId={`agent-page-chat-${thread.id}`}
                title={cleanConversationTitle(thread.title) || thread.ref}
                meta={[isMain ? (isZh ? "主对话" : "Main chat") : null, ref, age]
                  .filter(Boolean)
                  .join(" · ")}
                trailing={
                  status === "waiting" ? (
                    <ListState tone="attention">{isZh ? "等你拍板" : "Needs you"}</ListState>
                  ) : live === "working" || status === "working" ? (
                    <ListWorking>{isZh ? "工作中" : "Working"}</ListWorking>
                  ) : undefined
                }
                onOpen={() => onOpenThread(thread)}
              />
            );
          })}
        </ListSection>
      </DetailBody>
    </>
  );
}
