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
import { cn } from "@/lib/cn";
import {
  Button,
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

  return (
    <div
      data-testid="cloud-migration-banner"
      className={cn(
        "flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-brand/25 bg-brand/6 px-3.5 py-2.5 text-xs",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {result && unmigrated.total === 0 ? (
          <CheckCircle2 size={15} className="shrink-0 text-success" />
        ) : (
          <Cloud size={15} className="shrink-0 text-brand" />
        )}
        <div className="min-w-0 flex-1">
          {result && unmigrated.total === 0 ? (
            <span className="font-medium text-foreground">
              {isZh
                ? `已迁移 ${result.migratedTodos} 条任务、${result.migratedDrafts} 篇产出到 Offdesk Cloud`
                : `Migrated ${result.migratedTodos} task(s) and ${result.migratedDrafts} doc(s) to Offdesk Cloud`}
            </span>
          ) : migrating && progress ? (
            <span className="font-medium text-foreground">
              {isZh
                ? `正在迁移 (${progress.completed}/${progress.total})：${progress.currentTitle ?? ""}`
                : `Migrating (${progress.completed}/${progress.total}): ${progress.currentTitle ?? ""}`}
            </span>
          ) : (
            <span className="font-medium text-foreground">
              {isZh
                ? `本地还有 ${unmigrated.todos.length} 条任务、${unmigrated.drafts.length} 篇产出未迁移到 Cloud`
                : `${unmigrated.todos.length} local task(s) and ${unmigrated.drafts.length} doc(s) ready to migrate to Cloud`}
            </span>
          )}
          {error ? (
            <p className="mt-0.5 text-[11px] text-danger">{error}</p>
          ) : null}
        </div>
      </div>

      {unmigrated.total > 0 ? (
        <div className="flex shrink-0 items-center gap-2">
          {teams.length > 0 ? (() => {
            const personalLabel = isZh ? "个人清单" : "Personal";
            const teamSelectItems: Record<string, string> = {
              [PERSONAL_TEAM_VALUE]: personalLabel,
            };
            for (const team of teams) {
              teamSelectItems[team.id] = `${team.name} (${team.key})`;
            }
            const selectedTeamLabel =
              teamSelectItems[targetTeam] ?? personalLabel;
            return (
              <Select
                items={teamSelectItems}
                value={targetTeam}
                onValueChange={(value) => {
                  if (typeof value === "string") setTargetTeam(value);
                }}
                disabled={migrating}
              >
                <SelectTrigger size="sm" className="h-7 min-w-[120px] text-xs">
                  <SelectValue>{selectedTeamLabel}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={PERSONAL_TEAM_VALUE}>
                    {personalLabel}
                  </SelectItem>
                  {teams.map((team) => (
                    <SelectItem key={team.id} value={team.id}>
                      {teamSelectItems[team.id]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            );
          })() : null}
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
            <span>{isZh ? "一键迁移到 Cloud" : "Migrate to Cloud"}</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
