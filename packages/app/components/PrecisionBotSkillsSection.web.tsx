"use client";

import React, { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  Check,
  Puzzle,
  RefreshCw,
  WifiOff,
} from "lucide-react";
import {
  botSkillsErrorText,
  buildBotSkillSavePayload,
  filterBotSkills,
  getBotSkills,
  isUnsupportedBotSkillsError,
  mergeBotSkills,
  saveBotSkills,
  type BotSkillInput,
  type BotSkillsResponse,
  type PutBotSkillsResponse,
} from "@/lib/botSkillsApi";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import {
  Badge,
  Button,
  NoticeBanner,
  SearchInput,
  Spinner,
  Switch,
} from "@/components/odk-ui";

export interface PrecisionBotSkillsSectionProps {
  /** Target Bot ID (`terminal_bots.id`). */
  botId: string;
  /** Optional machine ID for context/display. */
  machineId?: string;
  /** Compact layout for embedding inside a narrow right-side Bot drawer. */
  compact?: boolean;
  className?: string;
}

interface SyncFeedback {
  tone: "ok" | "warning" | "error";
  message: string;
}

/**
 * Per-Bot independent skills section: lists machine-discovered skills with search/filter,
 * enabled count badge, and instant Switch toggles that persist to Hub DB and immediately
 * sync symlinks into the Bot's workspace without restarting.
 */
export function PrecisionBotSkillsSection({
  botId,
  compact = false,
  className,
}: PrecisionBotSkillsSectionProps): React.ReactElement | null {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [searchQuery, setSearchQuery] = useState("");
  const [pendingSkillName, setPendingSkillName] = useState<string | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<SyncFeedback | null>(null);

  const query = useQuery<BotSkillsResponse>(
    {
      queryKey: odkQueryKeys.botSkills(botId),
      queryFn: ({ signal }) => getBotSkills(botId, signal),
      enabled: Boolean(botId),
      staleTime: 30_000,
      retry: false,
    },
    odkQueryClient,
  );

  const saveMutation = useMutation<
    PutBotSkillsResponse,
    Error,
    { toggleName: string; payload: BotSkillInput[] }
  >(
    {
      mutationFn: ({ payload }) => saveBotSkills(botId, payload),
      onMutate: ({ toggleName }) => {
        setPendingSkillName(toggleName);
        setSyncFeedback(null);
      },
      onSuccess: (res) => {
        odkQueryClient.setQueryData<BotSkillsResponse>(
          odkQueryKeys.botSkills(botId),
          (prev) =>
            prev
              ? {
                  ...prev,
                  cwd: res.cwd ?? prev.cwd,
                  configured_skills: res.configured_skills,
                }
              : prev,
        );
        if (res.synced) {
          setSyncFeedback({
            tone: "ok",
            message: isZh
              ? `已同步 ${res.synced_count} 个技能到工作区，无需重启`
              : `Synced ${res.synced_count} skill${res.synced_count === 1 ? "" : "s"} to workspace`,
          });
        } else {
          setSyncFeedback({
            tone: "warning",
            message: res.sync_error
              ? isZh
                ? `已保存配置，暂未同步：${res.sync_error}`
                : `Saved, not yet synced: ${res.sync_error}`
              : isZh
                ? "已保存配置，机器在线后可重新同步"
                : "Saved; workspace sync pending while machine is offline",
          });
        }
      },
      onError: (err) => {
        setSyncFeedback({
          tone: "error",
          message: botSkillsErrorText(err, isZh),
        });
      },
      onSettled: () => {
        setPendingSkillName(null);
      },
    },
    odkQueryClient,
  );

  const mergedSkills = useMemo(
    () =>
      query.data
        ? mergeBotSkills(query.data)
        : [],
    [query.data],
  );

  const filteredSkills = useMemo(
    () => filterBotSkills(mergedSkills, searchQuery),
    [mergedSkills, searchQuery],
  );

  const enabledCount = useMemo(
    () => mergedSkills.filter((s) => s.enabled).length,
    [mergedSkills],
  );

  // Gracefully hide on older Hubs that do not expose `/api/bots/{id}/skills` yet.
  if (
    query.data?.unsupported ||
    (query.isError && isUnsupportedBotSkillsError(query.error) && !query.data)
  ) {
    return null;
  }

  const handleToggle = (skillName: string, nextEnabled: boolean) => {
    const payload = buildBotSkillSavePayload(mergedSkills, skillName, nextEnabled);
    saveMutation.mutate({ toggleName: skillName, payload });
  };

  const machineOffline = query.data ? !query.data.machine_online : false;

  return (
    <div
      className={cn(
        "flex flex-col gap-2.5 rounded-xl border border-border-outline bg-background",
        compact ? "p-3" : "p-3.5",
        className,
      )}
      data-testid="bot-skills-section"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Puzzle size={13} strokeWidth={1.9} className="shrink-0 text-foreground-secondary" />
          <span className="truncate text-[13px] font-semibold text-foreground">
            {isZh ? "独立技能 (Skills)" : "Bot Skills"}
          </span>
          <Badge
            variant={enabledCount > 0 ? "brand" : "secondary"}
            size="sm"
            data-testid="bot-skills-enabled-badge"
          >
            {enabledCount}
            {mergedSkills.length > 0 ? ` / ${mergedSkills.length}` : ""}
          </Badge>
        </div>
        <Button
          variant="outline"
          size="xs"
          className="shrink-0 gap-1"
          disabled={query.isFetching || saveMutation.isPending}
          onClick={() => {
            setSyncFeedback(null);
            void query.refetch();
          }}
          data-testid="bot-skills-refresh-btn"
        >
          {query.isFetching ? (
            <Spinner className="size-3" />
          ) : (
            <RefreshCw size={11} strokeWidth={1.9} />
          )}
          <span>{isZh ? "刷新" : "Refresh"}</span>
        </Button>
      </div>

      {/* Query error banner */}
      {query.isError ? (
        <NoticeBanner
          tone="danger"
          icon={<AlertCircle size={14} />}
          title={isZh ? "无法加载技能列表" : "Could not load Bot skills"}
          description={botSkillsErrorText(query.error, isZh)}
          actions={
            <Button variant="outline" size="xs" onClick={() => void query.refetch()}>
              {isZh ? "重试" : "Retry"}
            </Button>
          }
          data-testid="bot-skills-error-banner"
        />
      ) : null}

      {/* Machine offline / capability notice */}
      {!query.isError && query.data && (machineOffline || query.data.machine_error) ? (
        <NoticeBanner
          tone="neutral"
          icon={<WifiOff size={14} />}
          title={
            machineOffline
              ? isZh
                ? "机器当前离线"
                : "Machine is offline"
              : isZh
                ? "无法扫描机器技能"
                : "Could not scan machine skills"
          }
          description={
            query.data.machine_error
              ? query.data.machine_error
              : isZh
                ? "以下展示已保存的配置；开启或关闭后会在机器上线时同步。"
                : "Showing saved configuration; toggles will sync once the machine is online."
          }
          data-testid="bot-skills-offline-banner"
        />
      ) : null}

      {/* Instant save & sync feedback */}
      {syncFeedback ? (
        syncFeedback.tone === "ok" ? (
          <div
            className="flex items-center gap-1.5 text-[11.5px] text-success"
            data-testid="bot-skills-sync-feedback"
          >
            <Check size={12} strokeWidth={2.2} className="shrink-0" />
            <span>{syncFeedback.message}</span>
          </div>
        ) : (
          <NoticeBanner
            tone={syncFeedback.tone === "error" ? "danger" : "neutral"}
            icon={<AlertCircle size={14} />}
            title={syncFeedback.message}
            data-testid="bot-skills-sync-banner"
          />
        )
      ) : null}

      {/* Search filter */}
      {mergedSkills.length > 0 ? (
        <SearchInput
          size="sm"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={isZh ? "搜索技能名称或描述…" : "Filter skills by name or description…"}
          aria-label={isZh ? "搜索技能" : "Filter skills"}
          data-testid="bot-skills-search-input"
        />
      ) : null}

      {/* Skill list / loading / empty state */}
      {query.isLoading ? (
        <div className="flex items-center gap-2 py-3 text-xs text-foreground-muted">
          <Spinner className="size-3.5" />
          <span>{isZh ? "正在扫描机器技能…" : "Scanning installed skills…"}</span>
        </div>
      ) : mergedSkills.length === 0 ? (
        <p className="text-[12px] leading-relaxed text-foreground-muted" data-testid="bot-skills-empty">
          {isZh
            ? "未在机器的 ~/.agents/skills、~/.claude/skills 或 ~/.gemini/skills 中发现可用技能。"
            : "No skills found in ~/.agents/skills, ~/.claude/skills, or ~/.gemini/skills on this machine."}
        </p>
      ) : filteredSkills.length === 0 ? (
        <p className="py-2 text-[12px] text-foreground-muted" data-testid="bot-skills-no-match">
          {isZh
            ? `没有匹配「${searchQuery.trim()}」的技能。`
            : `No skills matching "${searchQuery.trim()}".`}
        </p>
      ) : (
        <div
          className={cn(
            "flex flex-col divide-y divide-border-outline",
            compact ? "max-h-64 overflow-y-auto pr-0.5" : "max-h-80 overflow-y-auto pr-0.5",
          )}
          data-testid="bot-skills-list"
        >
          {filteredSkills.map((skill) => {
            const isToggling =
              saveMutation.isPending && pendingSkillName === skill.name;
            return (
              <div
                key={skill.name}
                className="flex items-start justify-between gap-3 py-2"
                data-testid={`bot-skill-row-${skill.name}`}
              >
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate text-[12.5px] font-medium text-foreground">
                      {skill.name}
                    </span>
                    {skill.scope ? (
                      <Badge variant="mono" size="sm">
                        {skill.scope}
                      </Badge>
                    ) : null}
                    {skill.missingOnMachine ? (
                      <Badge variant="warning" size="sm">
                        {isZh ? "未在机器发现" : "Not on machine"}
                      </Badge>
                    ) : null}
                  </div>
                  {skill.description ? (
                    <p className="line-clamp-2 text-[11.5px] leading-snug text-foreground-muted">
                      {skill.description}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                  {isToggling ? <Spinner className="size-3" /> : null}
                  <Switch
                    checked={skill.enabled}
                    disabled={saveMutation.isPending}
                    onCheckedChange={(checked) => handleToggle(skill.name, Boolean(checked))}
                    aria-label={
                      isZh
                        ? `切换技能 ${skill.name}`
                        : `Toggle skill ${skill.name}`
                    }
                    data-testid={`bot-skill-switch-${skill.name}`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default PrecisionBotSkillsSection;
