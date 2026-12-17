import React, { useMemo, useState } from "react";
import { useDialogOpenSeed } from "@/lib/useDialogOpenSeed";
import { Check, UserCheck, UserPlus } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Switch,
  UnstyledAction,
} from "@/components/odk-ui";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import { cleanConversationTitle } from "./PrecisionAgentIcon.web";

export interface PrecisionHandoffAgentDialogProps {
  thread: LocalAgentTaskRecord | null;
  agents: readonly PrecisionAgentMember[];
  currentAgentId?: string | null;
  onClose: () => void;
  onConfirm: (
    thread: LocalAgentTaskRecord,
    agent: PrecisionAgentMember,
    options: { injectContext: boolean },
  ) => Promise<void>;
  onPromoteNewAgent?: (thread: LocalAgentTaskRecord) => void;
}

export function PrecisionHandoffAgentDialog({
  thread,
  agents,
  currentAgentId = null,
  onClose,
  onConfirm,
  onPromoteNewAgent,
}: PrecisionHandoffAgentDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const selectableAgents = useMemo(
    () => agents.filter((a) => a.id !== currentAgentId),
    [agents, currentAgentId],
  );

  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
  const [injectContext, setInjectContext] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useDialogOpenSeed(Boolean(thread), thread?.id ?? null, () => {
    if (!thread) return;
    setSelectedAgentId(selectableAgents[0]?.id ?? null);
    setInjectContext(true);
    setSaving(false);
    setError(null);
  });

  const selectedAgent = useMemo(
    () => selectableAgents.find((a) => a.id === selectedAgentId) ?? null,
    [selectableAgents, selectedAgentId],
  );

  const handleSubmit = async () => {
    if (!thread || !selectedAgent || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onConfirm(thread, selectedAgent, { injectContext });
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "交接失败，请稍后重试"
            : "Failed to hand off conversation",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={Boolean(thread)}
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
      data-testid="precision-handoff-agent-dialog"
      className="max-w-[440px]"
    >
      {thread ? (
        <>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <UserCheck size={16} strokeWidth={1.9} className="text-brand" />
              <span>
                {currentAgentId
                  ? isZh
                    ? "转交给其他智能体"
                    : "Transfer to another Agent"
                  : isZh
                    ? "交给智能体接管"
                    : "Hand off to Agent"}
              </span>
            </DialogTitle>
            <DialogDescription>
              {isZh
                ? `将「${cleanConversationTitle(thread.title, thread.ref)}」归属给所选智能体，保留当前全部对话上下文。`
                : `Assign "${cleanConversationTitle(thread.title, thread.ref)}" to an Agent while keeping all conversation history.`}
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="gap-3">
            {selectableAgents.length === 0 ? (
              <div className="flex flex-col items-center gap-3 rounded-xl border border-border-outline bg-background px-4 py-6 text-center">
                <p className="text-xs leading-relaxed text-foreground-muted">
                  {isZh
                    ? "当前还没有可接管的智能体，你可以直接将此对话升格为一个新的智能体。"
                    : "No other Agents available yet. You can promote this chat into a new Agent."}
                </p>
                {onPromoteNewAgent ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const target = thread;
                      onClose();
                      onPromoteNewAgent(target);
                    }}
                  >
                    <UserPlus size={14} strokeWidth={1.8} />
                    <span>{isZh ? "升格为新智能体" : "Promote to new Agent"}</span>
                  </Button>
                ) : null}
              </div>
            ) : (
              <>
                <div
                  className="flex max-h-[260px] flex-col gap-1.5 overflow-y-auto pr-0.5"
                  role="listbox"
                  aria-label={isZh ? "选择接管智能体" : "Choose an Agent"}
                >
                  {selectableAgents.map((agent) => {
                    const isSelected = agent.id === selectedAgentId;
                    return (
                      <UnstyledAction
                        key={agent.id}
                        role="option"
                        aria-selected={isSelected}
                        data-testid={`precision-handoff-agent-option-${agent.id}`}
                        onClick={() => setSelectedAgentId(agent.id)}
                        className={cn(
                          "flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors",
                          isSelected
                            ? "border-brand bg-brand-soft/45 text-foreground"
                            : "border-border-outline bg-background hover:bg-surface-hover/60",
                        )}
                      >
                        <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-xs font-semibold text-brand">
                          {(agent.name.trim()[0] ?? "A").toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13px] font-semibold text-foreground">
                              {agent.name}
                            </span>
                            {agent.engine ? (
                              <Badge variant="outline" size="sm">
                                {agent.engine}
                              </Badge>
                            ) : null}
                          </div>
                          {agent.role ? (
                            <p className="mt-0.5 truncate text-xs text-foreground-muted">
                              {agent.role}
                            </p>
                          ) : null}
                        </div>
                        {isSelected ? (
                          <Check
                            size={15}
                            strokeWidth={2.2}
                            className="shrink-0 text-brand"
                          />
                        ) : null}
                      </UnstyledAction>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between gap-3 rounded-xl border border-border-outline bg-background px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-foreground">
                      {isZh
                        ? "注入该智能体的人设、规则与记忆"
                        : "Inject Agent Soul, Rules & Memory"}
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-foreground-muted">
                      {isZh
                        ? "向当前对话发送一条交接指令，让 AI 立刻以该智能体身份继续"
                        : "Send a brief handoff prompt so the session adopts this Agent's profile"}
                    </div>
                  </div>
                  <Switch
                    checked={injectContext}
                    onCheckedChange={setInjectContext}
                    aria-label={
                      isZh
                        ? "注入该智能体的人设、规则与记忆"
                        : "Inject Agent Soul, Rules & Memory"
                    }
                    data-testid="precision-handoff-inject-switch"
                  />
                </div>
              </>
            )}

            {error ? (
              <div className="text-xs text-danger" role="alert">
                {error}
              </div>
            ) : null}
          </DialogBody>

          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={onClose}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            {selectableAgents.length > 0 ? (
              <Button
                variant="primary"
                size="sm"
                disabled={saving || !selectedAgent}
                onClick={() => void handleSubmit()}
                data-testid="precision-handoff-confirm-btn"
              >
                {saving
                  ? isZh
                    ? "交接中…"
                    : "Handing off…"
                  : isZh
                    ? "确认接管"
                    : "Hand off"}
              </Button>
            ) : null}
          </DialogFooter>
        </>
      ) : null}
    </Dialog>
  );
}
