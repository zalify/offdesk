import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Cloud, CheckCircle2, Loader2, UploadCloud } from "lucide-react";
import type { DraftInfo, TodoInfo } from "@/lib/api";
import { listUnmigratedLocalItems } from "@/lib/cloudDataSource";
import {
  fetchCloudTeams,
  migrateLocalDataToCloud,
  type CloudMigrationProgress,
  type CloudMigrationResult,
  type CloudTeamSummary,
} from "@/lib/cloudMigration";
import { useI18n } from "@/lib/i18n";
import {
  Button,
  NoticeBanner,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/odk-ui";

export interface CloudMigrationBannerProps {
  cloudBaseUrl: string;
  cloudToken: string | null | undefined;
  todos: readonly TodoInfo[];
  drafts: readonly DraftInfo[];
  onMigrated?: (result: CloudMigrationResult) => void;
  className?: string;
}

const PERSONAL_TEAM_VALUE = "__personal__";

export function CloudMigrationBanner({
  cloudBaseUrl,
  cloudToken,
  todos,
  drafts,
  onMigrated,
  className,
}: CloudMigrationBannerProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const unmigrated = useMemo(
    () => listUnmigratedLocalItems(todos, drafts),
    [todos, drafts],
  );

  const [teams, setTeams] = useState<CloudTeamSummary[]>([]);
  const [targetTeam, setTargetTeam] = useState<string>(PERSONAL_TEAM_VALUE);
  const [migrating, setMigrating] = useState(false);
  const [progress, setProgress] = useState<CloudMigrationProgress | null>(null);
  const [result, setResult] = useState<CloudMigrationResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!cloudToken || unmigrated.total === 0) return;
    let active = true;
    void fetchCloudTeams({ baseUrl: cloudBaseUrl, token: cloudToken })
      .then((list) => {
        if (active) setTeams(list);
      })
      .catch(() => {
        // Fallback to personal list if /api/teams is unavailable
      });
    return () => {
      active = false;
    };
  }, [cloudBaseUrl, cloudToken, unmigrated.total]);

  const handleMigrate = useCallback(async () => {
    if (!cloudToken || migrating || unmigrated.total === 0) return;
    setMigrating(true);
    setError(null);
    setResult(null);
    try {
      const res = await migrateLocalDataToCloud({
        cloud: {
          baseUrl: cloudBaseUrl,
          token: cloudToken,
          teamId: targetTeam === PERSONAL_TEAM_VALUE ? null : targetTeam,
        },
        todos,
        drafts,
        onProgress: setProgress,
      });
      setResult(res);
      if (res.errors.length > 0) {
        setError(
          isZh
            ? `有 ${res.errors.length} 项迁移失败：${res.errors[0].message}`
            : `${res.errors.length} item(s) failed: ${res.errors[0].message}`,
        );
      }
      onMigrated?.(res);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "迁移到 Cloud 失败"
            : "Failed to migrate to Cloud",
      );
    } finally {
      setMigrating(false);
    }
  }, [
    cloudBaseUrl,
    cloudToken,
    drafts,
    isZh,
    migrating,
    onMigrated,
    targetTeam,
    todos,
    unmigrated.total,
  ]);

  if (!cloudToken) return null;
  if (unmigrated.total === 0 && !result) return null;

  const done = Boolean(result) && unmigrated.total === 0;
  const countLabel = describeCounts(
    unmigrated.todos.length,
    unmigrated.drafts.length,
    isZh,
  );
  const title = done
    ? isZh
      ? `已迁移到 Offdesk Cloud：${describeCounts(result!.migratedTodos, result!.migratedDrafts, true) || "0 项"}`
      : `Migrated to Offdesk Cloud: ${describeCounts(result!.migratedTodos, result!.migratedDrafts, false) || "nothing"}`
    : migrating && progress
      ? isZh
        ? `正在迁移 ${progress.completed}/${progress.total}：${progress.currentTitle ?? ""}`
        : `Migrating ${progress.completed}/${progress.total}: ${progress.currentTitle ?? ""}`
      : isZh
        ? `本地还有 ${countLabel}未迁移到 Cloud`
        : `${countLabel} still local, not in Cloud yet`;
  const tooLargeNote =
    unmigrated.tooLarge.length > 0
      ? isZh
        ? `另有 ${unmigrated.tooLarge.length} 篇产出超过 Cloud 单篇 20 万字上限（多为内嵌截图），先留在本地`
        : `${unmigrated.tooLarge.length} more doc(s) exceed Cloud's 200,000-character limit (usually inline screenshots) and stay local`
      : null;

  const personalLabel = isZh ? "个人清单" : "Personal";
  const teamSelectItems: Record<string, string> = {
    [PERSONAL_TEAM_VALUE]: personalLabel,
  };
  for (const team of teams) {
    teamSelectItems[team.id] = `${team.name} (${team.key})`;
  }

  return (
    <NoticeBanner
      data-testid="cloud-migration-banner"
      className={className}
      tone={error ? "danger" : done ? "success" : "brand"}
      icon={
        done ? (
          <CheckCircle2 size={15} className="text-success" />
        ) : (
          <Cloud size={15} className={error ? "text-danger" : "text-brand"} />
        )
      }
      title={title}
      description={
        error ? (
          <span className="text-danger">{error}</span>
        ) : (
          tooLargeNote
        )
      }
      actions={
        unmigrated.total > 0 ? (
          <>
            {teams.length > 0 ? (
              <Select
                items={teamSelectItems}
                value={targetTeam}
                onValueChange={(value) => {
                  if (typeof value === "string") setTargetTeam(value);
                }}
                disabled={migrating}
              >
                <SelectTrigger size="sm" className="min-w-[120px]">
                  <SelectValue>
                    {teamSelectItems[targetTeam] ?? personalLabel}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={PERSONAL_TEAM_VALUE}>{personalLabel}</SelectItem>
                  {teams.map((team) => (
                    <SelectItem key={team.id} value={team.id}>
                      {teamSelectItems[team.id]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}
            <Button
              size="sm"
              variant="default"
              disabled={migrating}
              onClick={() => void handleMigrate()}
              data-testid="cloud-migrate-now-btn"
            >
              {migrating ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <UploadCloud size={13} />
              )}
              <span>
                {migrating
                  ? isZh
                    ? "迁移中…"
                    : "Migrating…"
                  : error
                    ? isZh
                      ? "重试"
                      : "Retry"
                    : isZh
                      ? "迁移到 Cloud"
                      : "Migrate to Cloud"}
              </span>
            </Button>
          </>
        ) : null
      }
    />
  );
}

/** "3 条任务、2 篇产出" without zero parts. */
function describeCounts(todos: number, drafts: number, isZh: boolean): string {
  const parts: string[] = [];
  if (todos > 0) parts.push(isZh ? `${todos} 条任务` : `${todos} task(s)`);
  if (drafts > 0) parts.push(isZh ? `${drafts} 篇产出` : `${drafts} doc(s)`);
  return parts.join(isZh ? "、" : " and ");
}
