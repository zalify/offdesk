"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Bot,
  Brain,
  CheckCircle2,
  ClipboardCheck,
  FileWarning,
  Flag,
  FlaskConical,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  NoticeBanner,
  SearchInput,
  SectionCard,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Spinner,
  StatusDot,
  Switch,
  Textarea,
  UnstyledAction,
} from "@/components/odk-ui";
import { getTeamRules, putTeamRules, type TeamRules } from "@/lib/botDossierApi";
import type { BotImprovementsListResponse } from "@/lib/botImprovementsApi";
import { cn } from "@/lib/cn";
import {
  getEmbedConsultWhitelist,
  getEmbedOpsOverview,
  getEmbedOpsSessionTranscript,
  listEmbedOpsGaps,
  listEmbedOpsSessions,
  promoteEmbedGapToRule,
  promoteEmbedGapToWorkItem,
  putEmbedConsultWhitelist,
  type EmbedConsultWhitelistBot,
  type EmbedConsultWhitelistResponse,
  type EmbedOpsGapAction,
  type EmbedOpsGapItem,
  type EmbedOpsGapsResponse,
  type EmbedOpsOverviewResponse,
  type EmbedOpsSessionSummary,
  type EmbedOpsSessionTranscriptResponse,
} from "@/lib/embedOpsApi";
import { buildEmbedChatItems } from "@/lib/embedTranscript";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  PrecisionOpsDebugTab,
  type PrecisionOpsDebugInitialState,
} from "./PrecisionOpsDebugTab.web";
import { BotImprovementsPanel } from "./BotImprovementsPanel.web";

export type TeamOpsTab =
  | "usage"
  | "gaps"
  | "improvements"
  | "quality"
  | "rules"
  | "debug";

export interface PrecisionTeamOpsBotOption {
  id: string;
  name: string;
  handle?: string | null;
  role?: string | null;
  spaceId?: string | null;
}

export interface PrecisionTeamOpsDashboardInitialData {
  overview?: EmbedOpsOverviewResponse | null;
  whitelist?: EmbedConsultWhitelistResponse | null;
  gaps?: EmbedOpsGapsResponse | null;
  improvements?: BotImprovementsListResponse | null;
  sessions?: EmbedOpsSessionSummary[];
  teamRules?: TeamRules | null;
  debug?: PrecisionOpsDebugInitialState | null;
}

export interface PrecisionTeamOpsDashboardProps {
  spaceId: string | null;
  spaceName: string;
  bots?: readonly PrecisionTeamOpsBotOption[];
  isZh?: boolean;
  onBack?: () => void;
  onOpenBotChat?: (botId: string) => void;
  /** Hand off a debug session + turns to @botfather Studio. */
  onHandoffToBotFather?: (opts: { botId: string; handoffContext: string[] }) => void;
  initialTab?: TeamOpsTab;
  /** Monotonic tab navigation request (e.g. menu/⌘K jump straight to Debug even when already mounted). */
  requestedTab?: { tab: TeamOpsTab; seq: number } | null;
  initialData?: PrecisionTeamOpsDashboardInitialData;
  className?: string;
}

const RANGE_OPTIONS = [7, 14, 30] as const;

export function formatOpsRelativeTime(
  ts: number | null | undefined,
  nowMs: number,
  isZh: boolean,
): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) {
    return isZh ? "暂无" : "Never";
  }
  const normalizedMs = ts < 1_000_000_000_000 ? ts * 1000 : ts;
  const diffSec = Math.max(0, Math.floor((nowMs - normalizedMs) / 1000));
  if (diffSec < 60) return isZh ? "刚刚" : "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isZh ? `${diffMin} 分钟前` : `${diffMin}m ago`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return isZh ? `${diffHour} 小时前` : `${diffHour}h ago`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return isZh ? `${diffDay} 天前` : `${diffDay}d ago`;
  return new Date(normalizedMs).toLocaleDateString();
}

export function buildGapWorkItemDefaults(
  gap: EmbedOpsGapItem,
  isZh: boolean,
): { title: string; doneMeans: string } {
  const cleanTopic = gap.topic.trim() || (isZh ? "高频知识缺口" : "Knowledge gap");
  const title = isZh
    ? `补齐知识缺口：${cleanTopic}`
    : `Close knowledge gap: ${cleanTopic}`;
  const reporterText =
    gap.reporters.length > 0 ? gap.reporters.join("、") : isZh ? "一线业务员" : "sales team";
  const doneMeans = isZh
    ? `针对「${gap.question}」（累计出现 ${gap.totalCount} 次，反馈人：${reporterText}），核实标准口径并补充到知识库或 Bot 规则，确保下次问询可直接给出准确结论。`
    : `Verify the standard answer for "${gap.question}" (seen ${gap.totalCount}x, reported by ${reporterText}) and update the playbook or Bot rules.`;
  return { title, doneMeans };
}

export function buildGapRuleSuggestion(
  gap: EmbedOpsGapItem,
  isZh: boolean,
): string {
  const topic = gap.topic.trim();
  const question = gap.question.trim();
  if (isZh) {
    return topic
      ? `【${topic}】当客户询问「${question}」时，请按标准口径回复：`
      : `当客户询问「${question}」时，请按标准口径回复：`;
  }
  return topic
    ? `[${topic}] When asked "${question}", respond with the approved guidance: `
    : `When asked "${question}", respond with the approved guidance: `;
}

export function formatGapActionBadge(
  action: EmbedOpsGapAction,
  isZh: boolean,
): string {
  if (action.actionType === "work_item") {
    return action.targetRef;
  }
  if (action.actionType === "bot_rule") {
    return isZh ? "母体规则" : "Bot Rule";
  }
  if (action.actionType === "team_rule") {
    return isZh ? "项目规矩" : "Project Rule";
  }
  return action.targetRef || action.actionType;
}

/**
 * Compute next `allowedBotIds` after toggling one bot in the consult whitelist.
 * Hard-denylisted bots (such as `@bot-3211`) are ALWAYS excluded.
 */
export function normalizeWhitelistToggle(
  bots: readonly EmbedConsultWhitelistBot[],
  targetId: string,
  enabled: boolean,
): string[] {
  const next = new Set<string>();
  for (const bot of bots) {
    if (bot.denylisted) continue;
    const shouldAllow = bot.id === targetId ? enabled : bot.allowed;
    if (shouldAllow) {
      next.add(bot.id);
    }
  }
  return Array.from(next);
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim() ? err.message : fallback;
}

function KpiCard({
  label,
  value,
  sub,
  icon,
  testId,
}: {
  label: string;
  value: React.ReactNode;
  sub: React.ReactNode;
  icon: React.ReactNode;
  testId?: string;
}) {
  return (
    <CardFrame data-testid={testId}>
      <CardPanel className="flex flex-col gap-1.5 p-3.5">
        <div className="flex items-center justify-between gap-2 text-xs text-foreground-muted">
          <span className="truncate font-medium">{label}</span>
          <span className="shrink-0 opacity-75">{icon}</span>
        </div>
        <div className="font-mono text-xl font-semibold tracking-tight text-foreground tabular-nums">
          {value}
        </div>
        <div className="truncate text-[11.5px] text-foreground-muted">{sub}</div>
      </CardPanel>
    </CardFrame>
  );
}

export function PrecisionTeamOpsDashboard({
  spaceId,
  spaceName,
  bots = [],
  isZh = true,
  onBack,
  onOpenBotChat,
  onHandoffToBotFather,
  initialTab = "usage",
  requestedTab = null,
  initialData,
  className,
}: PrecisionTeamOpsDashboardProps): React.ReactElement {
  const [tab, setTab] = useState<TeamOpsTab>(requestedTab?.tab ?? initialTab);
  useEffect(() => {
    if (requestedTab) {
      setTab(requestedTab.tab);
    }
  }, [requestedTab?.seq, requestedTab?.tab]);
  const [days, setDays] = useState<number>(7);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [actionBanner, setActionBanner] = useState<{
    tone: "success" | "danger";
    title: string;
    description?: string;
  } | null>(null);

  // Quality tab filters & selection
  const [memberFilter, setMemberFilter] = useState("");
  const [customerFilter, setCustomerFilter] = useState("");
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(
    initialData?.sessions?.[0]?.sessionId ?? null,
  );

  // Whitelist mutation busy state
  const [savingWhitelistId, setSavingWhitelistId] = useState<string | null>(
    null,
  );

  // Gap -> Work Item Dialog state
  const [workItemGap, setWorkItemGap] = useState<EmbedOpsGapItem | null>(null);
  const [workItemBotId, setWorkItemBotId] = useState("");
  const [workItemTitle, setWorkItemTitle] = useState("");
  const [workItemDoneMeans, setWorkItemDoneMeans] = useState("");
  const [submittingWorkItem, setSubmittingWorkItem] = useState(false);

  // Gap -> Feed Rule Dialog state
  const [ruleGap, setRuleGap] = useState<EmbedOpsGapItem | null>(null);
  const [ruleTarget, setRuleTarget] = useState<"bot_rule" | "team_rule">(
    "team_rule",
  );
  const [ruleBotId, setRuleBotId] = useState("");
  const [ruleDraft, setRuleDraft] = useState("");
  const [submittingRule, setSubmittingRule] = useState(false);

  // Space Team Rules editor state
  const [teamRulesDraft, setTeamRulesDraft] = useState(
    initialData?.teamRules?.text ?? "",
  );
  const [teamRulesSyncedText, setTeamRulesSyncedText] = useState(
    initialData?.teamRules?.text ?? "",
  );
  const [savingTeamRules, setSavingTeamRules] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  // Queries backed by shared odkQueryClient
  const overviewQuery = useQuery<EmbedOpsOverviewResponse>(
    {
      queryKey: odkQueryKeys.embedOpsOverview(spaceId, days),
      enabled: tab === "usage" || tab === "gaps" || tab === "debug",
      initialData: initialData?.overview ?? undefined,
      queryFn: ({ signal }) => getEmbedOpsOverview({ spaceId, days }, signal),
    },
    odkQueryClient,
  );

  const whitelistQuery = useQuery<EmbedConsultWhitelistResponse>(
    {
      queryKey: odkQueryKeys.embedConsultWhitelist(spaceId),
      enabled: tab === "usage",
      initialData: initialData?.whitelist ?? undefined,
      queryFn: ({ signal }) => getEmbedConsultWhitelist(spaceId, signal),
    },
    odkQueryClient,
  );

  const gapsQuery = useQuery<EmbedOpsGapsResponse>(
    {
      queryKey: odkQueryKeys.embedOpsGaps(spaceId),
      enabled: tab === "gaps",
      initialData: initialData?.gaps ?? undefined,
      queryFn: ({ signal }) => listEmbedOpsGaps({ spaceId }, signal),
    },
    odkQueryClient,
  );

  const sessionsQuery = useQuery<{ sessions: EmbedOpsSessionSummary[] }>(
    {
      queryKey: odkQueryKeys.embedOpsSessions(
        spaceId,
        memberFilter.trim(),
        customerFilter.trim(),
      ),
      enabled: tab === "quality",
      initialData: initialData?.sessions
        ? { sessions: initialData.sessions }
        : undefined,
      queryFn: ({ signal }) =>
        listEmbedOpsSessions(
          {
            spaceId,
            member: memberFilter.trim() || undefined,
            customer: customerFilter.trim() || undefined,
            limit: 60,
          },
          signal,
        ),
    },
    odkQueryClient,
  );

  const transcriptQuery = useQuery<EmbedOpsSessionTranscriptResponse>(
    {
      queryKey: odkQueryKeys.embedOpsTranscript(selectedSessionId ?? "__none__"),
      enabled: tab === "quality" && Boolean(selectedSessionId),
      queryFn: ({ signal }) =>
        getEmbedOpsSessionTranscript(selectedSessionId!, signal),
    },
    odkQueryClient,
  );

  const teamRulesQuery = useQuery<TeamRules>(
    {
      queryKey: odkQueryKeys.spaceTeamRules(spaceId),
      enabled: tab === "rules",
      initialData: initialData?.teamRules ?? undefined,
      queryFn: ({ signal }) => getTeamRules(spaceId, signal),
    },
    odkQueryClient,
  );

  useEffect(() => {
    if (teamRulesQuery.data) {
      const next = teamRulesQuery.data.text ?? "";
      setTeamRulesDraft(next);
      setTeamRulesSyncedText(next);
    }
  }, [spaceId, teamRulesQuery.data]);

  const availableBots = useMemo<PrecisionTeamOpsBotOption[]>(() => {
    const overviewBots = overviewQuery.data?.bots;
    if (overviewBots && overviewBots.length > 0) {
      return overviewBots.map((b) => ({
        id: b.id,
        name: b.name,
        handle: b.handle,
        role: b.role,
        spaceId: b.spaceId,
      }));
    }
    return [...bots];
  }, [bots, overviewQuery.data?.bots]);

  const botSelectItems = useMemo(() => {
    const map: Record<string, string> = {};
    for (const b of availableBots) {
      map[b.id] = b.handle ? `${b.name} (@${b.handle})` : b.name;
    }
    return map;
  }, [availableBots]);

  const sessions = sessionsQuery.data?.sessions ?? [];
  const activeSessionId = useMemo(() => {
    if (
      selectedSessionId &&
      sessions.some((s) => s.sessionId === selectedSessionId)
    ) {
      return selectedSessionId;
    }
    return sessions[0]?.sessionId ?? null;
  }, [selectedSessionId, sessions]);

  useEffect(() => {
    if (activeSessionId !== selectedSessionId) {
      setSelectedSessionId(activeSessionId);
    }
  }, [activeSessionId, selectedSessionId]);

  const handleRefresh = () => {
    setActionBanner(null);
    if (tab === "usage") {
      void overviewQuery.refetch();
      void whitelistQuery.refetch();
    } else if (tab === "gaps") {
      void gapsQuery.refetch();
    } else if (tab === "improvements") {
      void odkQueryClient.invalidateQueries({
        queryKey: ["odk", "hub", "bot-improvements"],
      });
    } else if (tab === "quality") {
      void sessionsQuery.refetch();
      if (activeSessionId) void transcriptQuery.refetch();
    } else if (tab === "rules") {
      void teamRulesQuery.refetch();
    } else if (tab === "debug") {
      void overviewQuery.refetch();
      void odkQueryClient.invalidateQueries({
        queryKey: ["odk", "hub", "embed-ops-debug-customers"],
      });
    }
  };

  const handleToggleWhitelist = async (
    bot: EmbedConsultWhitelistBot,
    nextAllowed: boolean,
  ) => {
    if (bot.denylisted || !whitelistQuery.data) return;
    setSavingWhitelistId(bot.id);
    setActionBanner(null);
    try {
      const allowedBotIds = normalizeWhitelistToggle(
        whitelistQuery.data.bots,
        bot.id,
        nextAllowed,
      );
      const updated = await putEmbedConsultWhitelist({
        spaceId,
        allowedBotIds,
      });
      odkQueryClient.setQueryData(
        odkQueryKeys.embedConsultWhitelist(spaceId),
        updated,
      );
      setActionBanner({
        tone: "success",
        title: isZh
          ? `已${nextAllowed ? "允许" : "关闭"}对 @${bot.handle} 的同项目只读协查`
          : `${nextAllowed ? "Enabled" : "Disabled"} read-only consult for @${bot.handle}`,
      });
    } catch (err) {
      setActionBanner({
        tone: "danger",
        title: errorMessage(
          err,
          isZh ? "更新协查白名单失败" : "Failed to update consult whitelist",
        ),
      });
    } finally {
      setSavingWhitelistId(null);
    }
  };

  const openPromoteWorkItemDialog = (gap: EmbedOpsGapItem) => {
    const defaults = buildGapWorkItemDefaults(gap, isZh);
    setWorkItemGap(gap);
    setWorkItemBotId(availableBots[0]?.id ?? "");
    setWorkItemTitle(defaults.title);
    setWorkItemDoneMeans(defaults.doneMeans);
  };

  const handleSubmitWorkItem = async () => {
    if (!workItemGap || !workItemBotId || submittingWorkItem) return;
    setSubmittingWorkItem(true);
    setActionBanner(null);
    try {
      const res = await promoteEmbedGapToWorkItem({
        botId: workItemBotId,
        spaceId,
        fingerprint: workItemGap.fingerprint,
        topic: workItemGap.topic,
        question: workItemGap.question,
        stage: workItemGap.stage,
        category: workItemGap.category,
        totalCount: workItemGap.totalCount,
        reporters: workItemGap.reporters,
        title: workItemTitle.trim() || undefined,
        doneMeans: workItemDoneMeans.trim() || undefined,
      });
      setWorkItemGap(null);
      void odkQueryClient.invalidateQueries({
        queryKey: odkQueryKeys.embedOpsGaps(spaceId),
      });
      void odkQueryClient.invalidateQueries({
        queryKey: odkQueryKeys.hubWorkItems(),
      });
      setActionBanner({
        tone: "success",
        title: isZh
          ? `已创建任务${res.itemRef ? ` ${res.itemRef}` : ""}：${res.title}`
          : `Created task${res.itemRef ? ` ${res.itemRef}` : ""}: ${res.title}`,
      });
    } catch (err) {
      setActionBanner({
        tone: "danger",
        title: errorMessage(
          err,
          isZh ? "转为工作项失败" : "Failed to promote gap to work item",
        ),
      });
    } finally {
      setSubmittingWorkItem(false);
    }
  };

  const openPromoteRuleDialog = (gap: EmbedOpsGapItem) => {
    setRuleGap(gap);
    setRuleTarget(spaceId ? "team_rule" : "bot_rule");
    setRuleBotId(availableBots[0]?.id ?? "");
    setRuleDraft(buildGapRuleSuggestion(gap, isZh));
  };

  const handleSubmitRule = async () => {
    if (!ruleGap || !ruleDraft.trim() || submittingRule) return;
    if (ruleTarget === "bot_rule" && !ruleBotId) return;
    setSubmittingRule(true);
    setActionBanner(null);
    try {
      const res = await promoteEmbedGapToRule({
        target: ruleTarget,
        botId: ruleTarget === "bot_rule" ? ruleBotId : undefined,
        spaceId,
        fingerprint: ruleGap.fingerprint,
        ruleText: ruleDraft.trim(),
      });
      setRuleGap(null);
      void odkQueryClient.invalidateQueries({
        queryKey: odkQueryKeys.embedOpsGaps(spaceId),
      });
      void odkQueryClient.invalidateQueries({
        queryKey: odkQueryKeys.spaceTeamRules(spaceId),
      });
      void odkQueryClient.invalidateQueries({
        queryKey: odkQueryKeys.embedOpsOverview(spaceId, days),
      });
      setActionBanner({
        tone: "success",
        title:
          ruleTarget === "team_rule"
            ? isZh
              ? `已反哺到「${spaceName}」项目规矩${res.bumpedBots ? `（同步 ${res.bumpedBots} 个 Bot）` : ""}`
              : `Added to "${spaceName}" project rules${res.bumpedBots ? ` (${res.bumpedBots} bots bumped)` : ""}`
            : isZh
              ? `已反哺为母体 Bot 生效规则（v${res.dossierVersion ?? "?"}）`
              : `Added active rule to Bot (dossier v${res.dossierVersion ?? "?"})`,
      });
    } catch (err) {
      setActionBanner({
        tone: "danger",
        title: errorMessage(
          err,
          isZh ? "反哺规则失败" : "Failed to feed rule",
        ),
      });
    } finally {
      setSubmittingRule(false);
    }
  };

  const handleSaveTeamRules = async () => {
    if (savingTeamRules) return;
    setSavingTeamRules(true);
    setActionBanner(null);
    try {
      const res = await putTeamRules(teamRulesDraft, spaceId);
      const savedText = res.text ?? teamRulesDraft;
      setTeamRulesDraft(savedText);
      setTeamRulesSyncedText(savedText);
      odkQueryClient.setQueryData(odkQueryKeys.spaceTeamRules(spaceId), res);
      const bumped = res.bumped_bots ?? 0;
      setActionBanner({
        tone: "success",
        title: isZh
          ? spaceId
            ? `已保存「${spaceName}」项目规矩，已热同步至本项目内 ${bumped} 个 Bot`
            : `已保存全局默认团队规矩，已热同步至 ${bumped} 个 Bot`
          : spaceId
            ? `Saved "${spaceName}" project rules (${bumped} Bot(s) bumped)`
            : `Saved global default team rules (${bumped} Bot(s) bumped)`,
      });
    } catch (err) {
      setActionBanner({
        tone: "danger",
        title: errorMessage(
          err,
          isZh ? "保存团队规矩失败" : "Failed to save team rules",
        ),
      });
    } finally {
      setSavingTeamRules(false);
    }
  };

  const transcriptChatItems = useMemo(
    () =>
      transcriptQuery.data?.events
        ? buildEmbedChatItems(transcriptQuery.data.events)
        : [],
    [transcriptQuery.data?.events],
  );

  const overview = overviewQuery.data;
  const autoReply = overview?.autoReply;
  const whitelist = whitelistQuery.data;
  const gapsData = gapsQuery.data;
  const summary = overview?.summary;

  return (
    <div
      data-testid="precision-team-ops-dashboard"
      className={cn(
        "flex h-full min-h-0 w-full flex-col overflow-hidden bg-background-secondary text-foreground",
        className,
      )}
    >
      {/* Top Ops Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-outline bg-surface px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {onBack ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={onBack}
              data-testid="team-ops-back-btn"
              className="gap-1"
            >
              <ArrowLeft className="size-3.5" />
              <span>{isZh ? "返回团队" : "Team"}</span>
            </Button>
          ) : null}
          <div className="flex min-w-0 items-center gap-2">
            <Activity className="size-4 shrink-0 text-brand" />
            <h2 className="m-0 truncate text-sm font-semibold text-foreground">
              {isZh ? "团队运营看板" : "Team Ops Dashboard"}
            </h2>
            <Badge variant={spaceId ? "brand" : "neutral"} size="sm">
              {spaceId
                ? `${isZh ? "项目" : "Project"}: ${spaceName}`
                : isZh
                  ? "全部项目 / 全局"
                  : "All projects / Global"}
            </Badge>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            size="sm"
            aria-label={isZh ? "运营看板分组" : "Team Ops Tabs"}
            data-testid="team-ops-tab-bar"
          >
            {(
              [
                {
                  id: "usage",
                  label: isZh ? "用量与协查" : "Usage",
                  icon: Users,
                },
                {
                  id: "gaps",
                  label: isZh ? "知识缺口榜" : "Gaps",
                  icon: FileWarning,
                },
                {
                  id: "improvements",
                  label: isZh ? "改进线索" : "Improvements",
                  icon: Flag,
                },
                {
                  id: "quality",
                  label: isZh ? "质量抽检" : "Quality Review",
                  icon: ClipboardCheck,
                },
                {
                  id: "rules",
                  label: isZh ? "项目规矩" : "Team Rules",
                  icon: BookOpen,
                },
                {
                  id: "debug",
                  label: isZh ? "调试" : "Debug",
                  icon: FlaskConical,
                },
              ] as const
            ).map(({ id, label, icon: Icon }) => {
              const active = tab === id;
              return (
                <SegmentedControlItem
                  key={id}
                  aria-pressed={active}
                  data-checked={active ? "" : undefined}
                  onClick={() => setTab(id)}
                  data-testid={`team-ops-tab-${id}`}
                  className="text-xs"
                >
                  <Icon className="size-3.5" />
                  <span>{label}</span>
                </SegmentedControlItem>
              );
            })}
          </SegmentedControl>

          <Button
            variant="outline"
            size="xs"
            onClick={handleRefresh}
            data-testid="team-ops-refresh-btn"
            className="gap-1"
          >
            <RefreshCw className="size-3" />
            <span>{isZh ? "刷新" : "Refresh"}</span>
          </Button>
        </div>
      </header>

      {/* Main Scrollable Body */}
      <div
        className={cn(
          "flex min-h-0 flex-1 flex-col gap-4 p-4",
          tab === "debug" ? "overflow-hidden" : "overflow-y-auto",
        )}
      >
        {actionBanner ? (
          <NoticeBanner
            data-testid="team-ops-action-banner"
            tone={actionBanner.tone}
            icon={
              actionBanner.tone === "success" ? (
                <CheckCircle2 className="size-4 text-success" />
              ) : (
                <AlertCircle className="size-4 text-danger" />
              )
            }
            title={actionBanner.title}
            description={actionBanner.description}
            actions={
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setActionBanner(null)}
              >
                {isZh ? "关闭" : "Dismiss"}
              </Button>
            }
          />
        ) : null}

        {/* ── Tab 1: Usage & Consult Whitelist ── */}
        {tab === "usage" ? (
          <div className="flex flex-col gap-4" data-testid="team-ops-panel-usage">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-foreground-muted">
                {isZh
                  ? "免邀请业务员即可全局掌握一线 Embed 使用量、实时并发与只读协查授权。"
                  : "Owner-only visibility into Embed usage, live concurrency, and same-project read-only consult controls."}
              </div>
              <SegmentedControl size="sm" aria-label={isZh ? "统计周期" : "Date range"}>
                {RANGE_OPTIONS.map((opt) => {
                  const active = days === opt;
                  return (
                    <SegmentedControlItem
                      key={opt}
                      aria-pressed={active}
                      data-checked={active ? "" : undefined}
                      onClick={() => setDays(opt)}
                      data-testid={`team-ops-range-${opt}d`}
                      className="text-xs"
                    >
                      {isZh ? `近 ${opt} 天` : `${opt}d`}
                    </SegmentedControlItem>
                  );
                })}
              </SegmentedControl>
            </div>

            {overviewQuery.isError ? (
              <NoticeBanner
                tone="danger"
                icon={<AlertCircle className="size-4 text-danger" />}
                title={isZh ? "加载运营概览失败" : "Failed to load ops overview"}
                description={errorMessage(overviewQuery.error, "")}
              />
            ) : null}

            {/* 4 KPI Stat Cards */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <KpiCard
                testId="team-ops-kpi-members"
                label={isZh ? "活跃业务员" : "Active Salespeople"}
                value={
                  summary
                    ? `${summary.activeMembersPeriod} / ${summary.totalMembers}`
                    : "—"
                }
                sub={
                  summary
                    ? isZh
                      ? `今日活跃 ${summary.activeMembersToday} 人`
                      : `${summary.activeMembersToday} active today`
                    : isZh
                      ? "加载中…"
                      : "Loading…"
                }
                icon={<Users className="size-4 text-brand" />}
              />
              <KpiCard
                testId="team-ops-kpi-concurrency"
                label={isZh ? "实时并发" : "Live Concurrency"}
                value={
                  summary
                    ? `${summary.activeConcurrency} / ${summary.maxConcurrency}`
                    : "—"
                }
                sub={
                  summary
                    ? summary.activeConcurrency > 0
                      ? isZh
                        ? "当前有沙箱会话运行中"
                        : "Sandbox sessions running"
                      : isZh
                        ? "当前无运行中并发"
                        : "Idle right now"
                    : "—"
                }
                icon={
                  <StatusDot
                    tone={
                      summary && summary.activeConcurrency > 0 ? "run" : "ok"
                    }
                    size="sm"
                  />
                }
              />
              <KpiCard
                testId="team-ops-kpi-turns"
                label={isZh ? "对话轮次 & 会话" : "Turns & Sessions"}
                value={summary ? `${summary.totalTurns}` : "—"}
                sub={
                  summary
                    ? isZh
                      ? `${summary.totalSessions} 会话 · 24h 活跃 ${summary.activeSessions24h}`
                      : `${summary.totalSessions} sessions · ${summary.activeSessions24h} active 24h`
                    : "—"
                }
                icon={<MessageSquare className="size-4 text-brand" />}
              />
              <KpiCard
                testId="team-ops-kpi-consults"
                label={isZh ? "协查 & 客户记忆" : "Consults & Memories"}
                value={
                  summary
                    ? `${summary.repliedConsultations}/${summary.totalConsultations}`
                    : "—"
                }
                sub={
                  summary
                    ? isZh
                      ? `${summary.customerMemoryCount} 条记忆 · ${summary.customerScopeCount} 位客户`
                      : `${summary.customerMemoryCount} memories · ${summary.customerScopeCount} customers`
                    : "—"
                }
                icon={<Brain className="size-4 text-brand" />}
              />
            </div>

            {/* Per-Salesperson Activity Table */}
            <SectionCard
              title={isZh ? "业务员活跃明细" : "Salesperson Activity"}
              icon={<Users className="size-4 text-muted-foreground" />}
              description={
                isZh
                  ? `统计周期：近 ${days} 天，按最后活跃时间排序`
                  : `Period: last ${days} days, sorted by recent activity`
              }
              data-testid="team-ops-members-table"
            >
              {overviewQuery.isPending && !overview ? (
                <div className="flex items-center gap-2 py-4 text-xs text-foreground-muted">
                  <Spinner className="size-4" />
                  <span>{isZh ? "加载业务员用量…" : "Loading usage…"}</span>
                </div>
              ) : !overview?.members?.length ? (
                <div className="py-6 text-center text-xs text-foreground-muted">
                  {isZh
                    ? "该项目下暂无 Embed 业务员会话记录。"
                    : "No Embed salesperson activity recorded in this project yet."}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-border-outline text-[11px] font-medium text-foreground-muted">
                        <th className="py-2 pr-3">
                          {isZh ? "业务员" : "Salesperson"}
                        </th>
                        <th className="px-2 py-2">
                          {isZh ? "实时并发" : "Live"}
                        </th>
                        <th className="px-2 py-2 text-right">
                          {isZh ? "客户数" : "Customers"}
                        </th>
                        <th className="px-2 py-2 text-right">
                          {isZh ? "会话" : "Sessions"}
                        </th>
                        <th className="px-2 py-2 text-right">
                          {isZh ? "对话轮次" : "Turns"}
                        </th>
                        <th className="px-2 py-2 text-right">
                          {isZh ? "协查" : "Consults"}
                        </th>
                        <th className="py-2 pl-3 text-right">
                          {isZh ? "最近活跃" : "Last Active"}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border-outline/60">
                      {overview.members.map((m) => (
                        <tr key={`${m.tenantId}:${m.externalUserId}`}>
                          <td className="py-2.5 pr-3">
                            <div className="font-medium text-foreground">
                              {m.displayName || m.externalUserId}
                            </div>
                            <div className="font-mono text-[11px] text-foreground-muted">
                              {m.externalUserId}
                            </div>
                          </td>
                          <td className="px-2 py-2.5">
                            {m.activeConcurrency > 0 ? (
                              <Badge variant="brand" size="sm">
                                <StatusDot tone="run" size="xs" className="mr-1" />
                                {m.activeConcurrency}
                              </Badge>
                            ) : (
                              <Badge variant="neutral" size="sm">
                                0
                              </Badge>
                            )}
                          </td>
                          <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                            {m.customerCount}
                          </td>
                          <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                            {m.sessionCount}
                          </td>
                          <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                            {m.turnCount}
                          </td>
                          <td className="px-2 py-2.5 text-right font-mono tabular-nums">
                            {m.repliedConsultCount}/{m.consultCount}
                          </td>
                          <td className="py-2.5 pl-3 text-right text-foreground-muted">
                            {formatOpsRelativeTime(m.lastActiveAt, nowMs, isZh)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </SectionCard>

            {/* Background Auto-Reply Overview Card (@bot-3211 15-min Lock & Handoff Pool) */}
            {autoReply ? (
              <SectionCard
                title={isZh ? "后台自动回复概览" : "Background Auto-Reply Overview"}
                icon={<Bot className="size-4 text-muted-foreground" />}
                action={
                  autoReply.botHandle ? (
                    <Badge variant="mono" size="sm">
                      @{autoReply.botHandle}
                      {autoReply.botName ? ` · ${autoReply.botName}` : ""}
                    </Badge>
                  ) : null
                }
                description={
                  isZh
                    ? "15 分钟人工跟进避让锁防止与一线业务员撞单；自动回复/跳过摘要直接沉淀进对应客户的 Memory v2 作用域。"
                    : "15-minute salesperson avoidance locks prevent collisions; handoff summaries flow into each customer's Memory v2 scope."
                }
                data-testid="team-ops-auto-reply-card"
              >
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div
                      className="flex flex-col gap-1 rounded-lg border border-border-outline bg-background p-2.5"
                      data-testid="team-ops-auto-reply-locks"
                    >
                      <div className="flex items-center gap-1 text-[11px] text-foreground-muted">
                        <Lock className="size-3 text-brand" />
                        <span>
                          {isZh ? "15 分钟防撞单锁" : "15m Active Locks"}
                        </span>
                      </div>
                      <div className="font-mono text-base font-semibold text-foreground tabular-nums">
                        {autoReply.activeLocksCount}
                      </div>
                    </div>
                    <div
                      className="flex flex-col gap-1 rounded-lg border border-border-outline bg-background p-2.5"
                      data-testid="team-ops-auto-reply-handoffs"
                    >
                      <div className="text-[11px] text-foreground-muted">
                        {isZh ? `近 ${days} 天交接摘要` : `${days}d Handoffs`}
                      </div>
                      <div className="font-mono text-base font-semibold text-foreground tabular-nums">
                        {autoReply.handoffsPeriod}
                        <span className="ml-1 text-[11px] font-normal text-foreground-muted">
                          / {autoReply.handoffsTotal}
                        </span>
                      </div>
                    </div>
                    <div
                      className="flex flex-col gap-1 rounded-lg border border-border-outline bg-background p-2.5"
                      data-testid="team-ops-auto-reply-replied"
                    >
                      <div className="text-[11px] text-foreground-muted">
                        {isZh ? "自动回复次数" : "Auto-Replied"}
                      </div>
                      <div className="font-mono text-base font-semibold text-foreground tabular-nums">
                        {autoReply.repliedCount}
                      </div>
                    </div>
                    <div
                      className="flex flex-col gap-1 rounded-lg border border-border-outline bg-background p-2.5"
                      data-testid="team-ops-auto-reply-skipped"
                    >
                      <div className="text-[11px] text-foreground-muted">
                        {isZh ? "避让跳过次数" : "Lock Skipped"}
                      </div>
                      <div className="font-mono text-base font-semibold text-foreground tabular-nums">
                        {autoReply.skippedCount}
                      </div>
                    </div>
                  </div>

                  {autoReply.recentHandoffs.length > 0 ? (
                    <div className="flex flex-col gap-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground-muted">
                        {isZh ? "最近交接摘要" : "Recent Handoff Summaries"}
                      </div>
                      <div className="flex flex-col gap-1.5">
                        {autoReply.recentHandoffs.map((item) => {
                          const outcomeVariant =
                            item.outcome === "replied"
                              ? "success"
                              : item.outcome === "skipped"
                                ? "warning"
                                : "brand";
                          const outcomeLabel =
                            item.outcome === "replied"
                              ? isZh
                                ? "已自动回复"
                                : "Replied"
                              : item.outcome === "skipped"
                                ? isZh
                                  ? "避让跳过"
                                  : "Skipped"
                                : isZh
                                  ? "交接摘要"
                                  : "Handoff";
                          return (
                            <div
                              key={item.id}
                              data-testid={`team-ops-handoff-${item.id}`}
                              className="flex flex-col gap-1 rounded-lg border border-border-outline bg-background px-3 py-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                  <Badge variant="mono" size="sm">
                                    @{item.botHandle}
                                  </Badge>
                                  <span className="truncate font-medium text-foreground">
                                    {item.customerName || item.customerId}
                                  </span>
                                  <Badge variant={outcomeVariant} size="sm">
                                    {outcomeLabel}
                                  </Badge>
                                </div>
                                <span className="shrink-0 text-[11px] text-foreground-muted">
                                  {formatOpsRelativeTime(
                                    item.createdAt,
                                    nowMs,
                                    isZh,
                                  )}
                                </span>
                              </div>
                              <div className="whitespace-pre-wrap text-foreground-secondary">
                                {item.summary}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="py-2 text-xs text-foreground-muted">
                      {isZh
                        ? "暂无后台自动回复交接记录。"
                        : "No recent auto-reply handoffs yet."}
                    </div>
                  )}
                </div>
              </SectionCard>
            ) : null}

            {/* Same-Space Read-Only Consult Whitelist Card */}
            <SectionCard
              title={
                isZh
                  ? "同项目只读协查白名单"
                  : "Same-Project Read-Only Consult Whitelist"
              }
              icon={<ShieldCheck className="size-4 text-muted-foreground" />}
              description={
                isZh
                  ? "仅允许 Embed 沙箱向同一项目内已勾选的 Bot 发起只读协查；含外发权限的 Bot（如 @bot-3211）受底层硬红线物理禁止。"
                  : "Embed sandboxes may only issue read-only consults to enabled Bots in the same project. Outbound auto-reply Bots (e.g. @bot-3211) are physically hard-blocked."
              }
              data-testid="team-ops-consult-whitelist"
            >
              {whitelistQuery.isPending && !whitelist ? (
                <div className="flex items-center gap-2 py-3 text-xs text-foreground-muted">
                  <Spinner className="size-4" />
                  <span>
                    {isZh ? "加载白名单配置…" : "Loading whitelist…"}
                  </span>
                </div>
              ) : whitelistQuery.isError ? (
                <NoticeBanner
                  tone="danger"
                  title={errorMessage(
                    whitelistQuery.error,
                    isZh ? "读取白名单失败" : "Failed to load whitelist",
                  )}
                />
              ) : !whitelist?.bots?.length ? (
                <div className="py-4 text-xs text-foreground-muted">
                  {isZh
                    ? "当前项目暂无可配置的协查目标 Bot。"
                    : "No candidate Bots available in this project."}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {whitelist.bots.map((bot) => (
                    <div
                      key={bot.id}
                      data-testid={`whitelist-bot-${bot.handle}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-outline bg-background px-3 py-2.5"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-foreground">
                            {bot.name}
                          </span>
                          <Badge variant="mono" size="sm">
                            @{bot.handle}
                          </Badge>
                          {bot.denylisted ? (
                            <Badge
                              variant="danger"
                              size="sm"
                              data-testid={`whitelist-denylisted-${bot.handle}`}
                            >
                              <ShieldAlert className="mr-0.5 size-3" />
                              {isZh
                                ? "硬红线禁止（外发自动回复物理拦截）"
                                : "Hard-blocked (Outbound auto-reply)"}
                            </Badge>
                          ) : bot.allowed ? (
                            <Badge variant="success" size="sm">
                              {isZh ? "允许只读协查" : "Read-only Allowed"}
                            </Badge>
                          ) : (
                            <Badge variant="neutral" size="sm">
                              {isZh ? "未开启" : "Disabled"}
                            </Badge>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[11.5px] text-foreground-muted">
                          {bot.denylisted
                            ? bot.reason ||
                              (isZh
                                ? "物理红线：任何 Embed 沙箱均不可向该自动外发 Bot 发起协查。"
                                : "Hard red-line: Embed sandboxes cannot consult outbound auto-reply bots.")
                            : bot.role || (isZh ? "同项目协作 Bot" : "Same-Project Bot")}
                        </div>
                      </div>
                      <Switch
                        checked={!bot.denylisted && bot.allowed}
                        disabled={
                          bot.denylisted || savingWhitelistId === bot.id
                        }
                        onCheckedChange={(checked) =>
                          void handleToggleWhitelist(bot, checked)
                        }
                        aria-label={
                          isZh
                            ? `切换 @${bot.handle} 协查权限`
                            : `Toggle consult access for @${bot.handle}`
                        }
                        data-testid={`whitelist-switch-${bot.handle}`}
                      />
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>
        ) : null}

        {/* ── Tab 2: Knowledge Gaps Leaderboard ── */}
        {tab === "gaps" ? (
          <div className="flex flex-col gap-4" data-testid="team-ops-panel-gaps">
            {gapsData?.warnings && gapsData.warnings.length > 0 ? (
              <NoticeBanner
                tone="neutral"
                icon={<AlertCircle className="size-4 text-warning" />}
                title={isZh ? "部分节点扫描提示" : "Scan warnings"}
                description={gapsData.warnings.join("；")}
              />
            ) : null}

            <SectionCard
              title={isZh ? "高频知识缺口榜" : "Knowledge Gaps Leaderboard"}
              icon={<FileWarning className="size-4 text-muted-foreground" />}
              action={
                gapsData ? (
                  <Badge variant="neutral" size="sm">
                    {isZh
                      ? `已扫描 ${gapsData.scannedMembers} 位业务员 · ${gapsData.gaps.length} 条缺口`
                      : `${gapsData.scannedMembers} members scanned · ${gapsData.gaps.length} gaps`}
                  </Badge>
                ) : null
              }
              description={
                isZh
                  ? "自动汇总各业务员沙箱内 `gaps/knowledge-gaps.jsonl`，一键转为工作项或直接反哺到母体规则 / 项目规矩。"
                  : "Aggregated from salesperson sandbox knowledge-gaps.jsonl files. Promote directly to Work Items or feed back into Bot/project rules."
              }
            >
              {gapsQuery.isPending && !gapsData ? (
                <div className="flex items-center gap-2 py-4 text-xs text-foreground-muted">
                  <Spinner className="size-4" />
                  <span>{isZh ? "正在汇总知识缺口…" : "Scanning gaps…"}</span>
                </div>
              ) : gapsQuery.isError ? (
                <NoticeBanner
                  tone="danger"
                  title={errorMessage(
                    gapsQuery.error,
                    isZh ? "加载知识缺口失败" : "Failed to load knowledge gaps",
                  )}
                />
              ) : !gapsData || gapsData.gaps.length === 0 ? (
                <div className="py-8 text-center text-xs text-foreground-muted">
                  {isZh
                    ? "暂无高频知识缺口记录，业务员在对话中遇到资料缺失时会自动沉淀于此。"
                    : "No knowledge gaps recorded yet."}
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {gapsData.gaps.map((gap) => (
                    <div
                      key={gap.fingerprint}
                      data-testid={`team-ops-gap-${gap.fingerprint}`}
                      className="flex flex-col gap-2 rounded-xl border border-border-outline bg-background p-3.5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                          <Badge variant="brand" size="sm">
                            ×{gap.totalCount}
                          </Badge>
                          <span className="text-[13px] font-semibold text-foreground">
                            {gap.topic}
                          </span>
                          {gap.stage ? (
                            <Badge variant="neutral" size="sm">
                              {gap.stage}
                            </Badge>
                          ) : null}
                          {gap.category ? (
                            <Badge variant="outline" size="sm">
                              {gap.category}
                            </Badge>
                          ) : null}
                          {gap.actions.map((act) => (
                            <Badge
                              key={act.id}
                              variant="success"
                              size="sm"
                              title={act.summary}
                              data-testid={`gap-action-badge-${act.id}`}
                            >
                              {formatGapActionBadge(act, isZh)}
                            </Badge>
                          ))}
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => openPromoteWorkItemDialog(gap)}
                            data-testid={`gap-promote-work-item-${gap.fingerprint}`}
                          >
                            {isZh ? "转工作项" : "To Work Item"}
                          </Button>
                          <Button
                            variant="primary"
                            size="xs"
                            onClick={() => openPromoteRuleDialog(gap)}
                            data-testid={`gap-promote-rule-${gap.fingerprint}`}
                          >
                            <Sparkles className="size-3" />
                            <span>{isZh ? "反哺规则" : "Feed Rule"}</span>
                          </Button>
                        </div>
                      </div>

                      <p className="m-0 text-xs leading-relaxed text-foreground-secondary">
                        {gap.question}
                      </p>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-foreground-muted">
                        <span>
                          {isZh
                            ? `反馈人（${gap.memberCount} 人）：${gap.reporters.join("、") || "—"}`
                            : `Reporters (${gap.memberCount}): ${gap.reporters.join(", ") || "—"}`}
                        </span>
                        {gap.lastSeenAt ? (
                          <span>
                            {isZh
                              ? `最近出现：${gap.lastSeenAt}`
                              : `Last seen: ${gap.lastSeenAt}`}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>
        ) : null}

        {/* ── Tab 3: Quality Review ── */}
        {tab === "quality" ? (
          <div
            className="flex min-h-0 flex-1 flex-col gap-3"
            data-testid="team-ops-panel-quality"
          >
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                value={memberFilter}
                onChange={(e) => setMemberFilter(e.target.value)}
                placeholder={
                  isZh ? "按业务员姓名或 ID 筛选…" : "Filter by salesperson…"
                }
                groupClassName="min-w-[180px] flex-1"
                data-testid="team-ops-quality-member-filter"
              />
              <SearchInput
                value={customerFilter}
                onChange={(e) => setCustomerFilter(e.target.value)}
                placeholder={
                  isZh ? "按客户名或客户 ID 筛选…" : "Filter by customer…"
                }
                groupClassName="min-w-[180px] flex-1"
                data-testid="team-ops-quality-customer-filter"
              />
            </div>

            <div className="grid min-h-[420px] grid-cols-1 gap-3 lg:grid-cols-12">
              {/* Session List */}
              <CardFrame className="lg:col-span-5">
                <CardPanel className="flex h-full max-h-[560px] flex-col gap-1.5 overflow-y-auto p-2.5">
                  {sessionsQuery.isPending && sessions.length === 0 ? (
                    <div className="flex items-center gap-2 p-4 text-xs text-foreground-muted">
                      <Spinner className="size-4" />
                      <span>{isZh ? "加载会话列表…" : "Loading sessions…"}</span>
                    </div>
                  ) : sessions.length === 0 ? (
                    <div className="p-6 text-center text-xs text-foreground-muted">
                      {isZh
                        ? "没有匹配的客户对话记录。"
                        : "No matching Embed sessions."}
                    </div>
                  ) : (
                    sessions.map((s) => {
                      const selected = s.sessionId === activeSessionId;
                      return (
                        <UnstyledAction
                          key={s.sessionId}
                          onClick={() => setSelectedSessionId(s.sessionId)}
                          data-testid={`team-ops-session-${s.sessionId}`}
                          className={cn(
                            "flex w-full flex-col gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors",
                            selected
                              ? "border-brand bg-brand/5"
                              : "border-border-outline bg-background hover:bg-background-secondary",
                          )}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-semibold text-foreground">
                              {s.customerName || s.customerId}
                            </span>
                            <span className="shrink-0 text-[11px] text-foreground-muted">
                              {formatOpsRelativeTime(
                                s.lastTurnAt ?? s.updatedAt,
                                nowMs,
                                isZh,
                              )}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-foreground-muted">
                            <span>{s.displayName || s.externalUserId}</span>
                            <span>·</span>
                            <span className="font-mono">@{s.botHandle}</span>
                            <Badge variant="neutral" size="sm">
                              {isZh ? `${s.turnCount} 轮` : `${s.turnCount} turns`}
                            </Badge>
                            {s.consultCount > 0 ? (
                              <Badge variant="brand" size="sm">
                                {isZh
                                  ? `${s.consultCount} 协查`
                                  : `${s.consultCount} consults`}
                              </Badge>
                            ) : null}
                          </div>
                          {s.lastUserPreview ? (
                            <div className="truncate text-[11.5px] text-foreground-secondary">
                              {s.lastUserPreview}
                            </div>
                          ) : null}
                        </UnstyledAction>
                      );
                    })
                  )}
                </CardPanel>
              </CardFrame>

              {/* Transcript + Consultations + Customer Memory v2 Inspector */}
              <CardFrame className="lg:col-span-7">
                <CardPanel className="flex h-full max-h-[560px] flex-col gap-3 overflow-y-auto p-3.5">
                  {!activeSessionId ? (
                    <div className="flex flex-1 items-center justify-center py-10 text-xs text-foreground-muted">
                      {isZh
                        ? "选择左侧一条客户会话以抽检对话、协查记录与客户记忆。"
                        : "Select a session to inspect transcript, consults, and customer memories."}
                    </div>
                  ) : transcriptQuery.isPending ? (
                    <div className="flex items-center gap-2 py-6 text-xs text-foreground-muted">
                      <Spinner className="size-4" />
                      <span>
                        {isZh ? "加载会话详情…" : "Loading transcript…"}
                      </span>
                    </div>
                  ) : transcriptQuery.isError || !transcriptQuery.data ? (
                    <NoticeBanner
                      tone="danger"
                      title={errorMessage(
                        transcriptQuery.error,
                        isZh ? "加载会话详情失败" : "Failed to load transcript",
                      )}
                    />
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-outline pb-2.5">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-foreground">
                            {transcriptQuery.data.session.customerName ||
                              transcriptQuery.data.session.customerId}
                          </div>
                          <div className="text-[11px] text-foreground-muted">
                            {transcriptQuery.data.session.displayName ||
                              transcriptQuery.data.session.externalUserId}{" "}
                            · @{transcriptQuery.data.session.botHandle} ·
                            dossier v
                            {transcriptQuery.data.session.lastDossierVersion}
                          </div>
                        </div>
                        <Badge variant="mono" size="sm">
                          {transcriptQuery.data.customerScopeKey}
                        </Badge>
                      </div>

                      {/* Consultations in this session */}
                      {transcriptQuery.data.consultations.length > 0 ? (
                        <div className="flex flex-col gap-1.5">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground-muted">
                            {isZh
                              ? `跨 Bot 只读协查 (${transcriptQuery.data.consultations.length})`
                              : `Consultations (${transcriptQuery.data.consultations.length})`}
                          </div>
                          {transcriptQuery.data.consultations.map((c) => (
                            <div
                              key={c.id}
                              className="flex flex-col gap-1 rounded-lg border border-border-outline bg-background-secondary/70 p-2.5 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <Badge variant="mono" size="sm">
                                  @{c.targetBotHandle}
                                </Badge>
                                <Badge
                                  variant={
                                    c.status === "replied"
                                      ? "success"
                                      : "warning"
                                  }
                                  size="sm"
                                >
                                  {c.status}
                                </Badge>
                              </div>
                              <div className="text-foreground">
                                Q: {c.questionText}
                              </div>
                              {c.replyText ? (
                                <div className="whitespace-pre-wrap text-foreground-secondary">
                                  A: {c.replyText}
                                </div>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}

                      {/* Customer Memory v2 records */}
                      {transcriptQuery.data.customerMemories.length > 0 ? (
                        <div className="flex flex-col gap-1.5">
                          <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground-muted">
                            {isZh
                              ? `客户长期记忆 (${transcriptQuery.data.customerMemories.length})`
                              : `Customer Memories (${transcriptQuery.data.customerMemories.length})`}
                          </div>
                          <div className="flex flex-col gap-1.5">
                            {transcriptQuery.data.customerMemories.map((mem) => (
                              <div
                                key={mem.id}
                                className="rounded-lg border border-border-outline bg-background px-2.5 py-2 text-xs"
                              >
                                <div className="font-semibold text-foreground">
                                  {mem.topic}
                                </div>
                                <div className="mt-0.5 whitespace-pre-wrap text-foreground-secondary">
                                  {mem.text}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ) : null}

                      {/* Parsed Conversation Turns */}
                      <div className="flex flex-col gap-2">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-foreground-muted">
                          {isZh ? "对话抽检记录" : "Conversation Turns"}
                        </div>
                        {transcriptChatItems.length === 0 ? (
                          <div className="text-xs text-foreground-muted">
                            {isZh ? "暂无对话消息" : "No messages recorded"}
                          </div>
                        ) : (
                          transcriptChatItems.map((item) => {
                            if (item.kind === "user") {
                              return (
                                <div
                                  key={item.id}
                                  className="rounded-lg border border-brand/20 bg-brand/5 px-3 py-2 text-xs text-foreground"
                                >
                                  <div className="mb-0.5 text-[10.5px] font-semibold text-brand">
                                    {isZh ? "业务员" : "Salesperson"}
                                  </div>
                                  <div className="whitespace-pre-wrap">
                                    {item.text}
                                  </div>
                                </div>
                              );
                            }
                            if (item.kind === "assistant") {
                              return (
                                <div
                                  key={item.id}
                                  className="rounded-lg border border-border-outline bg-background px-3 py-2 text-xs text-foreground"
                                >
                                  <div className="mb-0.5 text-[10.5px] font-semibold text-foreground-muted">
                                    {isZh ? "AI 助手" : "Assistant"}
                                  </div>
                                  <div className="whitespace-pre-wrap">
                                    {item.text}
                                  </div>
                                </div>
                              );
                            }
                            if (item.kind === "error") {
                              return (
                                <NoticeBanner
                                  key={item.id}
                                  tone="danger"
                                  title={item.message}
                                />
                              );
                            }
                            return null;
                          })
                        )}
                      </div>
                    </>
                  )}
                </CardPanel>
              </CardFrame>
            </div>
          </div>
        ) : null}

        {/* ── Tab 4: Space-Scoped Team Rules ── */}
        {tab === "rules" ? (
          <div className="flex flex-col gap-4" data-testid="team-ops-panel-rules">
            <SectionCard
              title={
                spaceId
                  ? isZh
                    ? `「${spaceName}」项目团队规矩`
                    : `"${spaceName}" Project Team Rules`
                  : isZh
                    ? "全局默认团队规矩"
                    : "Global Default Team Rules"
              }
              icon={<BookOpen className="size-4 text-muted-foreground" />}
              action={
                <Badge
                  variant={spaceId ? "brand" : "neutral"}
                  size="sm"
                  data-testid="team-ops-rules-scope-badge"
                >
                  {spaceId
                    ? isZh
                      ? `当前项目：${spaceName}`
                      : `Space: ${spaceName}`
                    : isZh
                      ? "全局默认"
                      : "Global Default"}
                </Badge>
              }
              description={
                spaceId
                  ? isZh
                    ? "本规矩严格隔离在当前项目内，仅注入到本项目下的所有 Bot（不会串到其他项目）。保存后自动递增本项目内 Bot 的 dossier_version 并热生效。"
                    : "Strictly isolated to this project. Saving bumps dossier_version only for Bots in this project without affecting sibling projects."
                  : isZh
                    ? "全局默认规矩会作为底稿合并到所有项目的 Bot 中；如需按业务线隔离，请先在顶部切换到具体项目。"
                    : "Global default rules apply across all projects. Switch to a specific project to isolate rules per team."
              }
            >
              {teamRulesQuery.isPending && !teamRulesQuery.data ? (
                <div className="flex items-center gap-2 py-4 text-xs text-foreground-muted">
                  <Spinner className="size-4" />
                  <span>{isZh ? "正在读取规矩…" : "Loading rules…"}</span>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <Textarea
                    rows={10}
                    value={teamRulesDraft}
                    onChange={(e) => setTeamRulesDraft(e.target.value)}
                    placeholder={
                      isZh
                        ? "输入本项目全体 Bot 必须共同遵守的业务口径、报价底线与风控规范…"
                        : "Enter standing rules shared by every Bot in this project…"
                    }
                    aria-label={isZh ? "团队规矩正文" : "Team rules text"}
                    data-testid="team-ops-rules-textarea"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-foreground-muted">
                      {teamRulesDraft !== teamRulesSyncedText
                        ? isZh
                          ? "有未保存的修改"
                          : "Unsaved changes"
                        : isZh
                          ? "已同步到 Hub"
                          : "Synced with Hub"}
                    </span>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={
                        savingTeamRules ||
                        teamRulesDraft === teamRulesSyncedText
                      }
                      onClick={() => void handleSaveTeamRules()}
                      data-testid="team-ops-rules-save-btn"
                    >
                      {savingTeamRules ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : null}
                      <span>{isZh ? "保存并热同步" : "Save & Sync"}</span>
                    </Button>
                  </div>
                </div>
              )}
            </SectionCard>
          </div>
        ) : null}

        {/* ── Tab 5: Ops Debug Console (Read-Only Sandbox) ── */}
        {tab === "debug" ? (
          <div
            className="flex min-h-0 flex-1 flex-col"
            data-testid="team-ops-panel-debug"
          >
            <PrecisionOpsDebugTab
              spaceId={spaceId}
              spaceName={spaceName}
              bots={availableBots}
              isZh={isZh}
              onOpenBotChat={onOpenBotChat}
              onHandoffToBotFather={onHandoffToBotFather}
              initialState={initialData?.debug ?? undefined}
            />
          </div>
        ) : null}

        {/* ── Tab 6: Bot Improvements Registry ── */}
        {tab === "improvements" ? (
          <div
            className="flex flex-col gap-4"
            data-testid="team-ops-panel-improvements"
          >
            <SectionCard
              title={isZh ? "Bot 改进线索库" : "Bot Improvement Registry"}
              icon={<Flag className="size-4 text-muted-foreground" />}
              description={
                spaceId
                  ? isZh
                    ? `汇聚「${spaceName}」项目内 Bot 自省与用户标记的改进线索，支持按状态筛选、展开明细并快速标记解决或忽略。`
                    : `Self-reflection and user-flagged improvements scoped to "${spaceName}".`
                  : isZh
                    ? "汇聚全部项目的 Bot 自省与用户标记改进线索，支持按状态筛选、展开明细并快速标记解决或忽略。"
                    : "Cross-space bot self-reflection and user-flagged improvements."
              }
            >
              <BotImprovementsPanel
                spaceId={spaceId}
                isZh={isZh}
                initialData={initialData?.improvements ?? null}
                onFlashNotice={(msg) =>
                  setActionBanner({ tone: "success", title: msg })
                }
              />
            </SectionCard>
          </div>
        ) : null}
      </div>

      {/* Promote Gap -> Work Item Dialog */}
      <Dialog
        open={Boolean(workItemGap)}
        onOpenChange={(open) => {
          if (!open) setWorkItemGap(null);
        }}
        maxWidth="md"
        data-testid="team-ops-work-item-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh ? "知识缺口转为工作项" : "Promote Gap to Work Item"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? "指定负责补齐资料的 Bot，将此高频缺口落库为可追踪的工作项。"
              : "Assign a Bot to resolve this recurring knowledge gap as a tracked Work Item."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? "指派 Bot" : "Assign Bot"}
            </span>
            <Select
              items={botSelectItems}
              value={workItemBotId}
              onValueChange={(val) => {
                if (val) setWorkItemBotId(val);
              }}
            >
              <SelectTrigger
                size="sm"
                data-testid="team-ops-work-item-bot-select"
              >
                <SelectValue placeholder={isZh ? "选择 Bot" : "Select Bot"}>
                  {botSelectItems[workItemBotId] ??
                    (isZh ? "选择 Bot" : "Select Bot")}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {availableBots.map((b) => (
                  <SelectItem key={b.id} value={b.id}>
                    {botSelectItems[b.id]}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? "工作项标题" : "Title"}
            </span>
            <Input
              size="sm"
              value={workItemTitle}
              onChange={(e) => setWorkItemTitle(e.target.value)}
              data-testid="team-ops-work-item-title"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? "验收标准（Done means）" : "Done means"}
            </span>
            <Textarea
              rows={4}
              value={workItemDoneMeans}
              onChange={(e) => setWorkItemDoneMeans(e.target.value)}
              data-testid="team-ops-work-item-done-means"
            />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setWorkItemGap(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={
              !workItemBotId || !workItemTitle.trim() || submittingWorkItem
            }
            onClick={() => void handleSubmitWorkItem()}
            data-testid="team-ops-work-item-submit"
          >
            {submittingWorkItem ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : null}
            <span>{isZh ? "创建工作项" : "Create Work Item"}</span>
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Promote Gap -> Feed Rule Dialog */}
      <Dialog
        open={Boolean(ruleGap)}
        onOpenChange={(open) => {
          if (!open) setRuleGap(null);
        }}
        maxWidth="md"
        data-testid="team-ops-feed-rule-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh ? "知识缺口反哺规则" : "Feed Gap into Rules"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? "将标准口径直接沉淀为母体 Bot 生效规则或当前项目团队规矩，保存后全员热生效。"
              : "Turn this gap into an active Bot rule or project team rule with automatic dossier bump."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? "反哺目标" : "Target"}
            </span>
            <SegmentedControl size="sm">
              <SegmentedControlItem
                aria-pressed={ruleTarget === "bot_rule"}
                data-checked={ruleTarget === "bot_rule" ? "" : undefined}
                onClick={() => setRuleTarget("bot_rule")}
                data-testid="team-ops-feed-target-bot"
                className="text-xs"
              >
                {isZh ? "母体 Bot 规则" : "Bot Rule"}
              </SegmentedControlItem>
              <SegmentedControlItem
                aria-pressed={ruleTarget === "team_rule"}
                data-checked={ruleTarget === "team_rule" ? "" : undefined}
                onClick={() => setRuleTarget("team_rule")}
                data-testid="team-ops-feed-target-space"
                className="text-xs"
              >
                {isZh
                  ? spaceId
                    ? `项目规矩（${spaceName}）`
                    : "全局团队规矩"
                  : spaceId
                    ? `Project Rules (${spaceName})`
                    : "Global Team Rules"}
              </SegmentedControlItem>
            </SegmentedControl>
          </div>

          {ruleTarget === "bot_rule" ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-foreground-secondary">
                {isZh ? "目标 Bot" : "Target Bot"}
              </span>
              <Select
                items={botSelectItems}
                value={ruleBotId}
                onValueChange={(val) => {
                  if (val) setRuleBotId(val);
                }}
              >
                <SelectTrigger
                  size="sm"
                  data-testid="team-ops-feed-bot-select"
                >
                  <SelectValue placeholder={isZh ? "选择 Bot" : "Select Bot"}>
                    {botSelectItems[ruleBotId] ??
                      (isZh ? "选择 Bot" : "Select Bot")}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {availableBots.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {botSelectItems[b.id]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? "规则正文" : "Rule text"}
            </span>
            <Textarea
              rows={5}
              value={ruleDraft}
              onChange={(e) => setRuleDraft(e.target.value)}
              data-testid="team-ops-feed-rule-textarea"
            />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRuleGap(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={
              !ruleDraft.trim() ||
              (ruleTarget === "bot_rule" && !ruleBotId) ||
              submittingRule
            }
            onClick={() => void handleSubmitRule()}
            data-testid="team-ops-feed-rule-submit"
          >
            {submittingRule ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : null}
            <span>{isZh ? "确认反哺" : "Apply Rule"}</span>
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

export default PrecisionTeamOpsDashboard;
