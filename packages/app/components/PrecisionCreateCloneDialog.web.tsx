import React, { useState } from "react";
import { CopyPlus, GitBranch, Loader2, Sparkles } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/cn";
import {
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  UnstyledAction,
} from "@/components/odk-ui";
import {
  cleanConversationTitle,
  isRawCliOrPathTitle,
} from "./PrecisionAgentIcon.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface CreateCloneDialogTarget {
  /** Source conversation to branch from (if any). */
  thread: LocalAgentTaskRecord | null;
  /** Owning Bot / Agent when creating a clone on an Agent conversation. */
  agent: PrecisionAgentMember | null;
}

export interface CreateCloneSubmitPayload {
  /** `true`: carry recent turns from the source conversation; `false`: start blank. */
  carryContext: boolean;
  /** Optional custom short title entered by the user. */
  title: string;
}

export interface PrecisionCreateCloneDialogProps {
  target: CreateCloneDialogTarget | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (
    target: CreateCloneDialogTarget,
    payload: CreateCloneSubmitPayload,
  ) => Promise<void>;
}

/**
 * Unified clone (分身) creation dialog for both Agent (Bot) conversations and
 * standalone conversations. Always creates a native structured session so users
 * have one consistent mental model: blank parallel clone vs context-carrying clone.
 */
export function PrecisionCreateCloneDialog({
  target,
  onOpenChange,
  onSubmit,
}: PrecisionCreateCloneDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [carryContext, setCarryContext] = useState(false);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = Boolean(target);
  const hasSourceThread = Boolean(target?.thread);
  const initKey = target
    ? `${target.agent?.id ?? "standalone"}:${target.thread?.id ?? "none"}`
    : null;

  useDialogOpenInit(open, initKey, () => {
    if (!target) return;
    // Standalone chats default to carrying context; Agent chats default to blank
    // parallel clones so multi-tasking stays fast while context-branching is 1 click away.
    setCarryContext(!target.agent && Boolean(target.thread));
    setTitle("");
    setCreating(false);
    setError(null);
  });

  const sourceLabel = (() => {
    if (!target) return "";
    if (target.agent) {
      return target.agent.handle
        ? `${target.agent.name} (@${target.agent.handle})`
        : target.agent.name;
    }
    const clean = cleanConversationTitle(target.thread?.title ?? "", "").trim();
    if (clean && !isRawCliOrPathTitle(clean)) return clean;
    return isZh ? "当前对话" : "Current chat";
  })();

  const handleSubmit = async () => {
    if (!target || creating) return;
    setCreating(true);
    setError(null);
    try {
      await onSubmit(target, {
        carryContext: hasSourceThread ? carryContext : false,
        title: title.trim(),
      });
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!creating) onOpenChange(next);
      }}
      maxWidth="sm"
      data-testid="precision-create-clone-dialog"
    >
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <CopyPlus size={16} className="shrink-0 text-primary" />
          <span>{isZh ? "新建分身" : "New clone"}</span>
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? `基于「${sourceLabel}」开启一个原生结构化分身会话，主对话不受影响。`
            : `Start a structured clone from "${sourceLabel}" without interrupting the main chat.`}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="space-y-3">
        <div
          role="radiogroup"
          aria-label={isZh ? "分身上下文模式" : "Clone context mode"}
          className="grid gap-2"
        >
          <UnstyledAction
            role="radio"
            aria-checked={!carryContext}
            data-testid="precision-clone-mode-blank"
            disabled={creating}
            onClick={() => setCarryContext(false)}
            className={cn(
              "flex w-full items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors",
              !carryContext
                ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                : "border-border-outline bg-surface hover:bg-surface-hover/60",
            )}
          >
            <Sparkles
              size={15}
              className={cn(
                "mt-0.5 shrink-0",
                !carryContext ? "text-primary" : "text-foreground-muted",
              )}
            />
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-medium text-foreground">
                {isZh ? "全新空白分身" : "Blank clone"}
              </div>
              <div className="mt-0.5 text-[11.5px] leading-snug text-foreground-muted">
                {target?.agent
                  ? isZh
                    ? "全新上下文，共享智能体档案与记忆，适合并行处理新任务。"
                    : "Fresh context sharing the Agent's profile & memory — ideal for parallel tasks."
                  : isZh
                    ? "全新上下文，在同目录开启并行对话，互不干扰。"
                    : "Fresh context in the same working directory for parallel work."}
              </div>
            </div>
          </UnstyledAction>

          {hasSourceThread ? (
            <UnstyledAction
              role="radio"
              aria-checked={carryContext}
              data-testid="precision-clone-mode-context"
              disabled={creating}
              onClick={() => setCarryContext(true)}
              className={cn(
                "flex w-full items-start gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-colors",
                carryContext
                  ? "border-primary bg-primary/5 ring-1 ring-primary/30"
                  : "border-border-outline bg-surface hover:bg-surface-hover/60",
              )}
            >
              <GitBranch
                size={15}
                className={cn(
                  "mt-0.5 shrink-0",
                  carryContext ? "text-primary" : "text-foreground-muted",
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-foreground">
                  {isZh ? "带上下文分身" : "Context-carrying clone"}
                </div>
                <div className="mt-0.5 text-[11.5px] leading-snug text-foreground-muted">
                  {isZh
                    ? "带入当前对话最近上下文，顺手查/改一件事，做完可一键确认收起。"
                    : "Carries recent turns from this chat for a focused side task; fold away when done."}
                </div>
              </div>
            </UnstyledAction>
          ) : null}
        </div>

        <div className="space-y-1">
          <label
            htmlFor="precision-clone-title-input"
            className="block text-[12px] font-medium text-foreground-secondary"
          >
            {isZh ? "分身标题（选填）" : "Clone title (optional)"}
          </label>
          <Input
            id="precision-clone-title-input"
            data-testid="precision-clone-title-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isImeComposingEvent(e)) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={
              isZh
                ? "如：查 OTA 失败原因、重构列表页…"
                : "e.g. Check OTA failure, refactor list view…"
            }
            maxLength={60}
            disabled={creating}
          />
        </div>

        {error ? (
          <div
            role="alert"
            className="rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-[12px] text-destructive"
          >
            {error}
          </div>
        ) : null}
      </DialogBody>

      <DialogFooter>
        <Button
          variant="ghost"
          size="sm"
          disabled={creating}
          onClick={() => onOpenChange(false)}
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="primary"
          size="sm"
          data-testid="precision-create-clone-submit"
          disabled={creating}
          onClick={() => void handleSubmit()}
        >
          {creating ? (
            <>
              <Loader2 size={13} className="animate-spin" />
              <span>{isZh ? "创建中…" : "Creating…"}</span>
            </>
          ) : isZh ? (
            "创建分身"
          ) : (
            "Create clone"
          )}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
