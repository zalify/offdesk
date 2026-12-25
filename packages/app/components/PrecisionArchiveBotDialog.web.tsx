import React, { useState } from "react";
import { AlertTriangle, Loader2, ShieldAlert } from "lucide-react";
import {
  describeBotError,
  extractBotErrorDetail,
  parseBotArchiveEmbedConflict,
  type BotArchiveEmbedConflict,
} from "@/lib/botErrors";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import { useI18n } from "@/lib/i18n";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@/components/odk-ui";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionArchiveBotDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent: PrecisionAgentMember | null;
  onConfirmArchive: (
    agent: PrecisionAgentMember,
    options?: { force?: boolean },
  ) => Promise<unknown> | void;
}

/** Normalize a typed handle or name for force-archive confirmation matching. */
export function matchesArchiveHandleConfirmation(
  typed: string,
  expectedHandle: string,
): boolean {
  const cleanTyped = typed.trim().replace(/^@+/, "").toLowerCase();
  const cleanExpected = expectedHandle.trim().replace(/^@+/, "").toLowerCase();
  return Boolean(cleanExpected) && cleanTyped === cleanExpected;
}

/**
 * Shared safe Bot Archive confirmation dialog:
 * - Shows Bot name + `@handle`.
 * - Warns prominently if active external embed sessions or scheduled routines exist.
 * - Requires typing the Bot's handle (accepting `handle` or `@handle`) before unlocking
 *   force-archive whenever `embedSessionCount > 0` or the Hub returns 409 `bot_has_embed_bindings`.
 * - Reassures users that archived Bots can be restored with one click from Team -> Archived Agents.
 */
export function PrecisionArchiveBotDialog({
  open,
  onOpenChange,
  agent,
  onConfirmArchive,
}: PrecisionArchiveBotDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [archiving, setArchiving] = useState(false);
  const [confirmInput, setConfirmInput] = useState("");
  const [serverConflict, setServerConflict] =
    useState<BotArchiveEmbedConflict | null>(null);
  const [error, setError] = useState<string | null>(null);

  useDialogOpenInit(open, agent?.id ?? null, () => {
    setArchiving(false);
    setConfirmInput("");
    setServerConflict(null);
    setError(null);
  });

  if (!agent) return null;

  const embedCount = Math.max(
    agent.embedSessionCount ?? 0,
    serverConflict?.embed_session_count ?? 0,
  );
  const routineCount = Math.max(
    agent.activeRoutineCount ?? 0,
    serverConflict?.active_routine_count ?? 0,
  );
  const requiresForceConfirm = embedCount > 0 || serverConflict !== null;
  const expectedConfirmToken = (agent.handle?.trim() || agent.name.trim());
  const displayHandle = agent.handle?.trim()
    ? `@${agent.handle.trim()}`
    : agent.name.trim();
  const handleMatches =
    !requiresForceConfirm ||
    matchesArchiveHandleConfirmation(confirmInput, expectedConfirmToken);

  const handleConfirm = async () => {
    if (archiving || !handleMatches) return;
    setArchiving(true);
    setError(null);
    try {
      await onConfirmArchive(
        agent,
        requiresForceConfirm ? { force: true } : undefined,
      );
      onOpenChange(false);
    } catch (err) {
      const conflict = parseBotArchiveEmbedConflict(err);
      if (conflict) {
        setServerConflict(conflict);
        setError(conflict.error);
      } else {
        setError(
          isZh
            ? describeBotError(err, "归档智能体失败").message
            : extractBotErrorDetail(err) || "Failed to archive agent",
        );
      }
    } finally {
      setArchiving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!archiving) onOpenChange(next);
      }}
      data-testid="precision-agent-archive-dialog"
      maxWidth="sm"
    >
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-danger">
          <ShieldAlert size={16} strokeWidth={2} />
          <span>
            {isZh
              ? `归档智能体「${agent.name}」？`
              : `Archive agent "${agent.name}"?`}
          </span>
        </DialogTitle>
        <DialogDescription className="flex flex-wrap items-center gap-1.5">
          {agent.handle ? (
            <span className="rounded bg-background-secondary px-1.5 py-0.5 font-mono text-[11px] text-foreground-secondary">
              @{agent.handle}
            </span>
          ) : null}
          <span>
            {isZh
              ? "归档后将从活跃团队列表中移除（软归档，不销毁底层对话与记忆数据）。"
              : "Soft-archives this agent and removes it from your active team roster without destroying underlying data."}
          </span>
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-3 text-xs">
        {embedCount > 0 || routineCount > 0 ? (
          <div
            data-testid="archive-bot-impact-warning"
            className="flex flex-col gap-1.5 rounded-xl border border-danger/40 bg-danger/10 p-3 text-danger"
          >
            <div className="flex items-start gap-2 font-semibold">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>
                {isZh ? "高风险影响警告" : "High-impact warning"}
              </span>
            </div>
            <ul className="flex list-disc flex-col gap-1 pl-5 text-[11.5px] leading-relaxed">
              {embedCount > 0 ? (
                <li>
                  {isZh
                    ? `⚠️ 该智能体正绑定 ${embedCount} 个外部嵌入助手会话（如 Kitik），归档会导致外部助手直接 404 中断。`
                    : `This agent is bound to ${embedCount} external embed assistant session(s) (e.g. Kitik). Archiving will immediately break them with 404 errors.`}
                </li>
              ) : null}
              {routineCount > 0 ? (
                <li>
                  {isZh
                    ? `正运行 ${routineCount} 个定时任务，归档后这些定时任务将停止触发。`
                    : `${routineCount} active scheduled routine(s) will stop triggering once archived.`}
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}

        <div className="rounded-xl border border-border-outline bg-background-secondary/50 p-3">
          <div className="mb-1.5 font-semibold text-foreground">
            {isZh ? "安全保障与恢复说明" : "Safely preserved & recoverable"}
          </div>
          <ul className="flex list-disc flex-col gap-1 pl-4 text-foreground-secondary">
            <li>
              {isZh
                ? "归档后可在团队底部的「已归档智能体」中一键恢复。"
                : 'Archived agents can be restored with one click from "Archived Agents" at the bottom of Team.'}
            </li>
            <li>
              {isZh
                ? "底层终端进程、聊天记录、关联任务与文档产出均完整保留。"
                : "Terminal processes, transcripts, tasks, and artifacts stay intact."}
            </li>
          </ul>
        </div>

        {requiresForceConfirm ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="archive-bot-force-handle-input"
              className="text-[11.5px] font-medium text-foreground"
            >
              {isZh
                ? `请输入 ${displayHandle} 以确认强制归档：`
                : `Type ${displayHandle} to confirm force archive:`}
            </label>
            <Input
              id="archive-bot-force-handle-input"
              size="sm"
              autoFocus
              value={confirmInput}
              onChange={(e) => setConfirmInput(e.target.value)}
              onKeyDown={(e) => {
                if (isImeComposingEvent(e)) return;
                if (e.key === "Enter" && handleMatches) {
                  e.preventDefault();
                  void handleConfirm();
                }
              }}
              placeholder={expectedConfirmToken}
              data-testid="archive-bot-force-handle-input"
              className="font-mono text-xs"
            />
          </div>
        ) : null}

        {error ? (
          <div
            role="alert"
            data-testid="archive-bot-error"
            className="rounded-lg border border-danger/30 bg-danger/8 px-3 py-2 text-[11.5px] text-danger"
          >
            {error}
          </div>
        ) : null}
      </DialogBody>

      <DialogFooter>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => onOpenChange(false)}
          disabled={archiving}
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          type="button"
          variant="destructive"
          size="sm"
          disabled={archiving || !handleMatches}
          onClick={() => void handleConfirm()}
          data-testid="archive-agent-confirm-btn"
        >
          {archiving ? <Loader2 size={13} className="animate-spin" /> : null}
          <span>
            {requiresForceConfirm
              ? isZh
                ? "确认强制归档"
                : "Force archive"
              : isZh
                ? "确认归档"
                : "Archive agent"}
          </span>
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export default PrecisionArchiveBotDialog;
