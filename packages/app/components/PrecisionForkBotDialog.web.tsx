import React, { useState } from "react";
import { GitFork, Info, Loader2 } from "lucide-react";
import type { LocalAgentTaskRecord, SpaceInfo } from "@offdesk/shared";
import {
  MAX_AGENT_HANDLE_LENGTH,
  normalizeCompactAgentHandle,
  suggestCompactAgentHandle,
} from "@/lib/agentHandle";
import { describeBotError, extractBotErrorDetail } from "@/lib/botErrors";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import { useI18n } from "@/lib/i18n";
import type {
  ForkBotFromSessionInput,
  ForkBotFromSessionResult,
} from "@/lib/terminalBotsApi";
import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/odk-ui";
import {
  cleanConversationTitle,
  isRawCliOrPathTitle,
} from "./PrecisionAgentIcon.web";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

const DEFAULT_SPACE_SENTINEL = "__default__";

export interface ForkBotDialogTarget {
  thread: LocalAgentTaskRecord;
  sourceAgent: PrecisionAgentMember;
}

export interface PrecisionForkBotDialogProps {
  target: ForkBotDialogTarget | null;
  spaces?: readonly SpaceInfo[];
  defaultSpaceId?: string | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (
    input: ForkBotFromSessionInput,
  ) => Promise<ForkBotFromSessionResult | void>;
}

/**
 * Modal for forking a Bot's active clone session into a brand-new independent Bot entity.
 * Preserves the source Bot's long-term memory, tasks, and external embed bindings while
 * migrating this conversation context cleanly to the newly created Bot.
 */
export function PrecisionForkBotDialog({
  target,
  spaces = [],
  defaultSpaceId = null,
  onOpenChange,
  onSubmit,
}: PrecisionForkBotDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [role, setRole] = useState("");
  const [group, setGroup] = useState("");
  const [spaceId, setSpaceId] = useState<string | null>(null);
  const [inheritSoul, setInheritSoul] = useState(true);
  const [inheritRules, setInheritRules] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = Boolean(target);
  const initKey = target ? `${target.sourceAgent.id}:${target.thread.id}` : null;

  useDialogOpenInit(open, initKey, () => {
    if (!target) return;
    const rawClean = cleanConversationTitle(target.thread.title, "").trim();
    const usableThreadTitle =
      rawClean &&
      !isRawCliOrPathTitle(rawClean) &&
      rawClean.toLowerCase() !== target.sourceAgent.name.trim().toLowerCase()
        ? rawClean.slice(0, 32)
        : "";
    setName(usableThreadTitle);
    setHandle("");
    setRole(target.sourceAgent.role?.trim() ?? "");
    setGroup(target.sourceAgent.group?.trim() ?? "");
    setSpaceId(target.sourceAgent.spaceId ?? defaultSpaceId ?? null);
    setInheritSoul(true);
    setInheritRules(true);
    setSaving(false);
    setError(null);
  });

  const suggestedHandle = name.trim()
    ? suggestCompactAgentHandle(name.trim())
    : "";
  const selectedSpaceValue = spaceId ?? DEFAULT_SPACE_SENTINEL;
  const selectedSpaceLabel =
    selectedSpaceValue === DEFAULT_SPACE_SENTINEL
      ? isZh
        ? "默认项目"
        : "Default project"
      : (spaces.find((s) => s.id === selectedSpaceValue)?.name ??
        (isZh ? "默认项目" : "Default project"));

  const handleSubmit = async () => {
    if (!target || saving) return;
    const trimmedName = name.trim();
    if (!trimmedName) return;
    setSaving(true);
    setError(null);
    try {
      const cleanedHandle = normalizeCompactAgentHandle(handle);
      await onSubmit({
        terminal_id: target.thread.id,
        name: trimmedName,
        ...(cleanedHandle ? { handle: cleanedHandle } : {}),
        ...(role.trim() ? { role: role.trim() } : {}),
        ...(group.trim() ? { group: group.trim() } : {}),
        space_id: spaceId,
        inherit_soul: inheritSoul,
        inherit_rules: inheritRules,
      });
      onOpenChange(false);
    } catch (err) {
      setError(
        isZh
          ? describeBotError(err, "独立分叉失败").message
          : extractBotErrorDetail(err) || "Failed to fork into a new Agent",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
      data-testid="precision-fork-bot-dialog"
      maxWidth="sm"
    >
      {target ? (
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmit();
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <GitFork size={16} className="text-brand" />
              <span>
                {isZh ? "独立分叉为新智能体" : "Fork into new Agent"}
              </span>
            </DialogTitle>
            <DialogDescription>
              {isZh
                ? "把当前分身对话独立出来，成为一位拥有自己身份、档案与记忆的新智能体。"
                : "Turn this clone conversation into a standalone Agent with its own identity, profile, and memory."}
            </DialogDescription>
          </DialogHeader>

          <DialogBody className="flex flex-col gap-3">
            {/* Source Bot chip */}
            <div
              data-testid="fork-bot-source-chip"
              className="flex items-center gap-2.5 rounded-xl border border-border-outline bg-background-secondary/60 px-3 py-2"
            >
              <AgentAvatarBadge agent={target.sourceAgent} size="xs" />
              <span className="min-w-0 flex-1 truncate text-xs text-foreground-secondary">
                {isZh
                  ? `从 ${target.sourceAgent.handle ? `@${target.sourceAgent.handle} · ` : ""}${target.sourceAgent.name} 的当前分身分叉`
                  : `Forking from ${target.sourceAgent.handle ? `@${target.sourceAgent.handle} · ` : ""}${target.sourceAgent.name}'s current clone`}
              </span>
            </div>

            {/* Name + @handle */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_148px]">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="fork-bot-name-input"
                  className="text-[11.5px] font-medium text-foreground-secondary"
                >
                  {isZh ? "新智能体名称 *" : "New Agent name *"}
                </label>
                <Input
                  id="fork-bot-name-input"
                  size="sm"
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && isImeComposingEvent(e)) {
                      e.preventDefault();
                    }
                  }}
                  placeholder={isZh ? "例如：独立站 SEO 专家" : "e.g. SEO Specialist"}
                  data-testid="fork-bot-name-input"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="fork-bot-handle-input"
                  className="text-[11.5px] font-medium text-foreground-secondary"
                >
                  {isZh ? "@handle（可选）" : "@handle (optional)"}
                </label>
                <div className="relative">
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute top-1/2 left-2.5 z-10 -translate-y-1/2 font-mono text-xs text-foreground-muted"
                  >
                    @
                  </span>
                  <Input
                    id="fork-bot-handle-input"
                    size="sm"
                    maxLength={MAX_AGENT_HANDLE_LENGTH}
                    value={handle}
                    onChange={(e) =>
                      setHandle(normalizeCompactAgentHandle(e.target.value))
                    }
                    placeholder={suggestedHandle || "auto"}
                    className="pl-6 font-mono text-xs"
                    data-testid="fork-bot-handle-input"
                  />
                </div>
              </div>
            </div>

            {/* Role */}
            <div className="flex flex-col gap-1">
              <label
                htmlFor="fork-bot-role-input"
                className="text-[11.5px] font-medium text-foreground-secondary"
              >
                {isZh ? "职责简介（可选）" : "Role summary (optional)"}
              </label>
              <Input
                id="fork-bot-role-input"
                size="sm"
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder={
                  isZh
                    ? "描述新智能体专职负责的方向…"
                    : "Describe what this new Agent owns…"
                }
                data-testid="fork-bot-role-input"
              />
            </div>

            {/* Group + Space */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="fork-bot-group-input"
                  className="text-[11.5px] font-medium text-foreground-secondary"
                >
                  {isZh ? "分组（可选）" : "Group (optional)"}
                </label>
                <Input
                  id="fork-bot-group-input"
                  size="sm"
                  value={group}
                  onChange={(e) => setGroup(e.target.value)}
                  placeholder={isZh ? "例如：核心中台" : "e.g. Core"}
                  data-testid="fork-bot-group-input"
                />
              </div>

              {spaces.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <span className="text-[11.5px] font-medium text-foreground-secondary">
                    {isZh ? "所属项目" : "Project"}
                  </span>
                  <Select
                    value={selectedSpaceValue}
                    onValueChange={(value) => {
                      if (typeof value !== "string") return;
                      setSpaceId(
                        value === DEFAULT_SPACE_SENTINEL ? null : value,
                      );
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      aria-label={isZh ? "所属项目" : "Project"}
                    >
                      <SelectValue>{selectedSpaceLabel}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value={DEFAULT_SPACE_SENTINEL}>
                        {isZh ? "默认项目" : "Default project"}
                      </SelectItem>
                      {spaces.map((space) => (
                        <SelectItem key={space.id} value={space.id}>
                          {space.name}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : null}
            </div>

            {/* Inheritance checkboxes */}
            <div className="flex flex-col gap-2 rounded-xl border border-border-outline bg-background-secondary/40 px-3 py-2.5">
              <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                <Checkbox
                  checked={inheritSoul}
                  onCheckedChange={(checked) => setInheritSoul(checked === true)}
                  data-testid="fork-bot-inherit-soul"
                />
                <span>
                  {isZh
                    ? "继承原智能体的 SOUL（性格与工作方式）"
                    : "Inherit source Agent's SOUL (personality & working style)"}
                </span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                <Checkbox
                  checked={inheritRules}
                  onCheckedChange={(checked) =>
                    setInheritRules(checked === true)
                  }
                  data-testid="fork-bot-inherit-rules"
                />
                <span>
                  {isZh
                    ? "继承原智能体的规则"
                    : "Inherit source Agent's rules"}
                </span>
              </label>
            </div>

            {/* Info callout */}
            <div className="flex items-start gap-2 rounded-xl border border-brand/25 bg-brand/6 px-3 py-2.5 text-[11.5px] leading-relaxed text-foreground-secondary">
              <Info size={14} className="mt-0.5 shrink-0 text-brand" />
              <span>
                {isZh
                  ? "原智能体的长期记忆、任务和外部嵌入绑定将保留在原本体，不会受影响；此对话上下文将无缝迁移到新智能体。"
                  : "The source Agent's long-term memory, tasks, and external embed bindings remain untouched on the original entity; this conversation context moves seamlessly to the new Agent."}
              </span>
            </div>

            {error ? (
              <div
                role="alert"
                data-testid="fork-bot-error"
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
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={saving || !name.trim()}
              data-testid="fork-bot-submit-btn"
            >
              {saving ? <Loader2 size={13} className="animate-spin" /> : null}
              <span>
                {saving
                  ? isZh
                    ? "分叉中…"
                    : "Forking…"
                  : isZh
                    ? "确认分叉"
                    : "Fork into new Agent"}
              </span>
            </Button>
          </DialogFooter>
        </form>
      ) : null}
    </Dialog>
  );
}

export default PrecisionForkBotDialog;
