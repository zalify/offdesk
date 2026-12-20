import React, { useState } from "react";
import { AlertTriangle, ArrowLeftRight, Check, Crown, Loader2, ShieldAlert } from "lucide-react";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import {
  AGENT_AVATAR_COLOR_PRESETS,
  AGENT_AVATAR_EMOJI_PRESETS,
  resolveAgentAvatarColorClass,
  setAgentAvatarPref,
  useAgentAvatarPref,
  type AgentAvatarColorId,
} from "@/lib/agentAvatarPrefs";
import {
  formatCompactAgentHandle,
  MAX_AGENT_HANDLE_LENGTH,
  normalizeCompactAgentHandle,
  suggestCompactAgentHandle,
} from "@/lib/agentHandle";
import { cn } from "@/lib/cn";
import {
  describeBotError,
  extractBotErrorDetail,
  isRuntimeSwitchForceableError,
} from "@/lib/botErrors";
import { useI18n } from "@/lib/i18n";
import type { UnifiedSpace } from "@/lib/unifiedSpaces";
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
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Textarea,
  UnstyledAction,
} from "@/components/odk-ui";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

const UNASSIGNED_SPACE_VAL = "__unassigned__";

export interface AgentAvatarBadgeProps {
  agent: Pick<PrecisionAgentMember, "id" | "name" | "status">;
  size?: "xs" | "sm" | "md" | "lg";
  active?: boolean;
  /** Optional preview override (used inside the Edit Agent dialog before saving). */
  previewEmoji?: string | null;
  previewColor?: AgentAvatarColorId | null;
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<AgentAvatarBadgeProps["size"]>, string> =
  {
    xs: "size-6 rounded-lg text-[11px]",
    sm: "size-7 rounded-lg text-[12px]",
    md: "size-9 rounded-xl text-[13.5px]",
    lg: "size-11 rounded-xl text-[18px]",
  };

/**
 * Shared Agent avatar tile supporting custom Emoji + accent color presets
 * (reactive across Roster, Workspace, Dossier, and Sidebar via agentAvatarPrefs).
 */
export function AgentAvatarBadge({
  agent,
  size = "md",
  active = false,
  previewEmoji,
  previewColor,
  className,
}: AgentAvatarBadgeProps) {
  const saved = useAgentAvatarPref(agent.id);
  const emoji =
    previewEmoji !== undefined ? previewEmoji : (saved?.emoji ?? null);
  const color =
    previewColor !== undefined ? previewColor : (saved?.color ?? null);
  const glyph =
    emoji?.trim() || (Array.from(agent.name.trim())[0] || "A").toUpperCase();

  const toneClass =
    color && color !== "default"
      ? resolveAgentAvatarColorClass(color)
      : active
        ? "border-brand/30 bg-brand text-white shadow-2xs"
        : agent.status === "waiting"
          ? "border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          : agent.status === "working"
            ? "border-border-outline bg-background-secondary text-foreground"
            : "border-border-outline/70 bg-background-secondary/60 text-foreground-muted";

  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center justify-center border font-bold select-none transition-colors",
        SIZE_CLASSES[size],
        emoji ? "leading-none" : "",
        toneClass,
        className,
      )}
    >
      {glyph}
    </span>
  );
}

export type BotRuntimeEngine = "claude" | "codex" | "antigravity";

export function normalizeBotRuntimeEngine(
  raw?: string | null,
): BotRuntimeEngine {
  const lower = (raw ?? "").trim().toLowerCase();
  if (lower.includes("codex")) return "codex";
  if (lower.includes("antigravity") || lower === "agy" || lower.includes("gemini")) {
    return "antigravity";
  }
  return "claude";
}

/**
 * Determine whether an explicit runtime switch should pass `force: true`.
 * Idle/offline agents always bypass the background idle-reaper preflight
 * (`active_viewer`, `recent_human_input`, `recent_pty_output`, `no_session_id`),
 * while busy/waiting agents only force when explicitly confirmed by the user.
 */
export function resolveRuntimeSwitchForce(
  status: PrecisionAgentMember["status"] | undefined,
  forceSwitchChecked: boolean,
  overrideForce?: boolean,
): boolean {
  if (overrideForce) return true;
  const isBusy = status === "working" || status === "waiting";
  return !isBusy || forceSwitchChecked;
}

const RUNTIME_ENGINE_OPTIONS: ReadonlyArray<{
  id: BotRuntimeEngine;
  label: string;
}> = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity" },
];

export type AgentEditSaveStep = "profile" | "moveSpace";

/**
 * Determine the safe execution order when saving Agent profile fields and moving Spaces.
 * - Promoting a regular Bot to Manager while changing Space MUST move first, so we never
 *   strip the old Space's manager and we promote cleanly inside the destination Space.
 * - Demoting a Manager while changing Space MUST clear `isManager` first, so moving into a
 *   Space that already has a Manager does not fail with 409 Conflict.
 */
export function resolveAgentEditSaveOrder(options: {
  prevIsManager: boolean;
  nextIsManager: boolean;
  spaceChanged: boolean;
}): AgentEditSaveStep[] {
  if (!options.spaceChanged) return ["profile"];
  if (!options.prevIsManager && options.nextIsManager) {
    return ["moveSpace", "profile"];
  }
  return ["profile", "moveSpace"];
}

export interface PrecisionAgentEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent: PrecisionAgentMember | null;
  agents?: readonly PrecisionAgentMember[];
  spaces?: readonly UnifiedSpace[];
  onSaveProfile?: (
    agentId: string,
    patch: {
      name: string;
      role: string;
      keepAwake?: boolean;
      isManager?: boolean;
    },
  ) => Promise<void> | void;
  onMoveAgentToSpace?: (
    agentId: string,
    spaceId: string | null,
  ) => Promise<void>;
  onSwitchRuntime?: (
    agentId: string,
    options: {
      agent: BotRuntimeEngine;
      carryContext: boolean;
      force?: boolean;
    },
  ) => Promise<void> | void;
}

/**
 * Coss UI dialog to edit an AI Employee's Name, Avatar (Emoji + Color),
 * Role/Bio, Space assignment, Manager role, and Keep-Awake preference.
 */
export function PrecisionAgentEditDialog({
  open,
  onOpenChange,
  agent,
  agents = [],
  spaces = [],
  onSaveProfile,
  onMoveAgentToSpace,
  onSwitchRuntime,
}: PrecisionAgentEditDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const savedAvatar = useAgentAvatarPref(agent?.id ?? "");

  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [role, setRole] = useState("");
  const [emoji, setEmoji] = useState<string | null>(null);
  const [color, setColor] = useState<AgentAvatarColorId>("default");
  const [spaceVal, setSpaceVal] = useState<string>(UNASSIGNED_SPACE_VAL);
  const [isManager, setIsManager] = useState(false);
  const [keepAwake, setKeepAwake] = useState(false);
  const [runtime, setRuntime] = useState<BotRuntimeEngine>("claude");
  const [carryContext, setCarryContext] = useState(true);
  const [forceSwitch, setForceSwitch] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canForceRetry, setCanForceRetry] = useState(false);

  const initialRuntime = normalizeBotRuntimeEngine(agent?.engine);

  useDialogOpenInit(open, agent?.id ?? null, () => {
    if (!agent) return;
    setName(agent.name ?? "");
    setHandle(
      savedAvatar?.handle ??
        suggestCompactAgentHandle(agent.name ?? "", agent.handle),
    );
    setRole(agent.role ?? "");
    setEmoji(savedAvatar?.emoji ?? null);
    setColor(savedAvatar?.color ?? "default");
    setSpaceVal(agent.spaceId ?? UNASSIGNED_SPACE_VAL);
    setIsManager(Boolean(agent.isManager));
    setKeepAwake(Boolean(agent.keepAwake));
    setRuntime(normalizeBotRuntimeEngine(agent.engine));
    setCarryContext(true);
    setForceSwitch(false);
    setError(null);
    setCanForceRetry(false);
  });

  if (!agent) return null;

  const unassignedLabel = isZh ? "未分组（默认空间）" : "Unassigned (Default)";
  const spaceItems: Record<string, string> = {
    [UNASSIGNED_SPACE_VAL]: unassignedLabel,
  };
  for (const s of spaces) {
    spaceItems[s.id] =
      s.kind === "cloud" ? `${s.name} (${isZh ? "云端" : "Cloud"})` : s.name;
  }
  const currentSpaceLabel = spaceItems[spaceVal] ?? unassignedLabel;

  const selectedTargetSpaceId =
    spaceVal === UNASSIGNED_SPACE_VAL ? null : spaceVal;
  const selectedSpaceObj = selectedTargetSpaceId
    ? spaces.find(
        (s) =>
          s.id === selectedTargetSpaceId ||
          s.localSpaceId === selectedTargetSpaceId,
      )
    : null;
  const canonicalTargetSpaceId =
    selectedSpaceObj?.localSpaceId ?? selectedTargetSpaceId;
  const existingSpaceManager =
    agents.find(
      (a) =>
        a.id !== agent.id &&
        Boolean(a.isManager) &&
        (a.spaceId ?? null) === canonicalTargetSpaceId,
    ) ?? null;

  const handleSave = async (overrideForce?: boolean) => {
    const trimmedName = name.trim();
    if (!trimmedName || saving) return;
    setSaving(true);
    setError(null);
    setCanForceRetry(false);
    const normalizedHandle = normalizeCompactAgentHandle(handle);
    let phase: "profile" | "switch" = "profile";
    const shouldForce = resolveRuntimeSwitchForce(
      agent.status,
      forceSwitch,
      overrideForce,
    );
    try {
      setAgentAvatarPref(agent.id, {
        emoji,
        color,
        handle: normalizedHandle || null,
      });
      const prevIsManager = Boolean(agent.isManager);
      const isManagerChanged = isManager !== prevIsManager;
      const nextSpaceId =
        spaceVal === UNASSIGNED_SPACE_VAL ? null : spaceVal;
      const prevSpaceId = agent.spaceId ?? null;
      const spaceChanged =
        Boolean(onMoveAgentToSpace) && nextSpaceId !== prevSpaceId;
      const saveSteps = resolveAgentEditSaveOrder({
        prevIsManager,
        nextIsManager: isManager,
        spaceChanged,
      });

      for (const step of saveSteps) {
        if (step === "profile" && onSaveProfile) {
          await onSaveProfile(agent.id, {
            name: trimmedName,
            role: role.trim(),
            keepAwake,
            ...(isManagerChanged ? { isManager } : {}),
          });
        } else if (step === "moveSpace" && onMoveAgentToSpace && spaceChanged) {
          await onMoveAgentToSpace(agent.id, nextSpaceId);
        }
      }
      if (onSwitchRuntime && runtime !== initialRuntime) {
        phase = "switch";
        await onSwitchRuntime(agent.id, {
          agent: runtime,
          carryContext,
          ...(shouldForce ? { force: true } : {}),
        });
      }
      onOpenChange(false);
    } catch (err) {
      if (isZh) {
        setError(
          describeBotError(
            err,
            phase === "switch" ? "切换引擎失败" : "保存失败",
          ).message,
        );
      } else {
        const detail = extractBotErrorDetail(err);
        setError(
          detail ||
            (phase === "switch"
              ? "Failed to switch runtime"
              : "Failed to save changes"),
        );
      }
      if (
        phase === "switch" &&
        !shouldForce &&
        isRuntimeSwitchForceableError(err)
      ) {
        setCanForceRetry(true);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      data-testid="precision-agent-edit-dialog"
      maxWidth="md"
    >
      <DialogHeader>
        <DialogTitle>{isZh ? "编辑智能体资料" : "Edit Agent"}</DialogTitle>
        <DialogDescription>
          {isZh
            ? "修改姓名、头像样式、职责简介与所属空间。"
            : "Update name, avatar appearance, role summary, and space assignment."}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-4">
        {/* Live Avatar Preview + Emoji & Color pickers */}
        <div className="flex flex-col gap-3 rounded-xl border border-border-outline bg-background-secondary/60 p-3">
          <div className="flex items-center gap-3">
            <AgentAvatarBadge
              agent={{ id: agent.id, name: name || agent.name, status: agent.status }}
              size="lg"
              previewEmoji={emoji}
              previewColor={color}
            />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-foreground">
                {name.trim() || agent.name}
              </div>
              <div className="truncate font-mono text-[11px] text-foreground-muted">
                {formatCompactAgentHandle(
                  { id: agent.id, name: name || agent.name, handle: agent.handle },
                  handle,
                )}
              </div>
            </div>
            {emoji ? (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setEmoji(null)}
              >
                {isZh ? "恢复首字母" : "Use initial"}
              </Button>
            ) : null}
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-foreground-muted">
              {isZh ? "头像图标（可选）" : "Avatar Icon (optional)"}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {AGENT_AVATAR_EMOJI_PRESETS.map((item) => {
                const selected = emoji === item;
                return (
                  <UnstyledAction
                    key={item}
                    onClick={() => setEmoji(selected ? null : item)}
                    aria-label={item}
                    className={cn(
                      "flex size-8 items-center justify-center rounded-lg border text-base transition-colors",
                      selected
                        ? "border-brand bg-card ring-1 ring-brand/20 shadow-xs/5"
                        : "border-border-outline bg-surface hover:bg-background-secondary",
                    )}
                  >
                    {item}
                  </UnstyledAction>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-[11px] font-medium text-foreground-muted">
              {isZh ? "头像配色" : "Avatar Color"}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {AGENT_AVATAR_COLOR_PRESETS.map((preset) => {
                const selected = color === preset.id;
                return (
                  <UnstyledAction
                    key={preset.id}
                    onClick={() => setColor(preset.id)}
                    aria-label={isZh ? preset.labelZh : preset.labelEn}
                    title={isZh ? preset.labelZh : preset.labelEn}
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full border-2 transition-transform",
                      preset.swatchClass,
                      selected
                        ? "scale-110 border-foreground ring-2 ring-brand/30"
                        : "border-transparent opacity-80 hover:opacity-100",
                    )}
                  >
                    {selected ? (
                      <Check size={11} strokeWidth={3} className="text-white" />
                    ) : null}
                  </UnstyledAction>
                );
              })}
            </div>
          </div>
        </div>

        {/* Name + Compact <=6-char Handle */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_156px]">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-agent-name-input"
              className="text-xs font-medium text-foreground-secondary"
            >
              {isZh ? "智能体姓名" : "Agent Name"}
            </label>
            <Input
              id="edit-agent-name-input"
              size="sm"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={isZh ? "例如：ODK开发" : "e.g. Frontend Engineer"}
              data-testid="edit-agent-name-input"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="edit-agent-handle-input"
              className="text-xs font-medium text-foreground-secondary"
            >
              {isZh ? "短代号 (≤6字母)" : "Handle (≤6 chars)"}
            </label>
            <div className="relative">
              <span
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-2.5 z-10 -translate-y-1/2 font-mono text-xs text-foreground-muted"
              >
                @
              </span>
              <Input
                id="edit-agent-handle-input"
                size="sm"
                maxLength={MAX_AGENT_HANDLE_LENGTH}
                value={handle}
                onChange={(e) =>
                  setHandle(normalizeCompactAgentHandle(e.target.value))
                }
                placeholder="odk"
                className="pl-6 font-mono text-xs"
                data-testid="edit-agent-handle-input"
              />
            </div>
          </div>
        </div>

        {/* Role */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="edit-agent-role-input"
            className="text-xs font-medium text-foreground-secondary"
          >
            {isZh ? "职责简介" : "Role Summary"}
          </label>
          <Textarea
            id="edit-agent-role-input"
            rows={2}
            value={role}
            onChange={(e) => setRole(e.target.value)}
            placeholder={
              isZh
                ? "简要描述这个 AI 员工负责的领域与工作边界…"
                : "Brief description of what this AI employee owns…"
            }
            data-testid="edit-agent-role-input"
          />
        </div>

        {/* Space selector */}
        {onMoveAgentToSpace && spaces.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? "所属空间" : "Space"}
            </span>
            <Select
              items={spaceItems}
              value={spaceVal}
              onValueChange={(v) => {
                if (v) setSpaceVal(v);
              }}
            >
              <SelectTrigger size="sm" data-testid="edit-agent-space-select">
                <SelectValue placeholder={isZh ? "选择空间" : "Select space"}>
                  {currentSpaceLabel}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={UNASSIGNED_SPACE_VAL}>
                  {unassignedLabel}
                </SelectItem>
                {spaces.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {spaceItems[s.id]}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}

        {/* Runtime engine switcher */}
        {onSwitchRuntime ? (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-foreground-secondary">
                {isZh ? "运行引擎 (Runtime)" : "Runtime Engine"}
              </span>
              {runtime !== initialRuntime ? (
                <span className="text-[11px] font-medium text-brand">
                  {isZh ? "保存后切换引擎" : "Will switch on save"}
                </span>
              ) : null}
            </div>
            <SegmentedControl size="sm" className="w-full">
              {RUNTIME_ENGINE_OPTIONS.map((opt) => (
                <SegmentedControlItem
                  key={opt.id}
                  aria-pressed={runtime === opt.id}
                  onClick={() => {
                    setRuntime(opt.id);
                    setError(null);
                    setCanForceRetry(false);
                  }}
                  className="flex-1 justify-center"
                  data-testid={`edit-agent-runtime-${opt.id}`}
                >
                  {opt.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
            {runtime !== initialRuntime ? (
              <div className="flex flex-col gap-2 rounded-lg border border-border-outline bg-background-secondary/50 px-3 py-2.5 text-xs">
                <p className="text-[11.5px] leading-relaxed text-foreground-secondary">
                  {isZh
                    ? "将优雅休眠当前引擎并唤醒新引擎，保留原终端 ID、人设（SOUL）、规则、记忆与待办。"
                    : "Gracefully hibernates the current runtime and wakes the new one while keeping terminal ID, SOUL, rules, memory, and work items."}
                </p>
                <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-foreground">
                  <Checkbox
                    checked={carryContext}
                    onCheckedChange={(checked) => setCarryContext(checked === true)}
                  />
                  <span>
                    {isZh ? "延续最近对话上下文" : "Carry recent conversation context"}
                  </span>
                </label>
                {agent.status === "working" || agent.status === "waiting" ? (
                  <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-amber-700 dark:text-amber-300">
                    <Checkbox
                      checked={forceSwitch}
                      onCheckedChange={(checked) => setForceSwitch(checked === true)}
                    />
                    <span>
                      {isZh
                        ? "当前处于运行/等待态，强制立即切换"
                        : "Agent is busy/waiting — force switch now"}
                    </span>
                  </label>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Space Manager toggle */}
        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-outline bg-background-secondary/40 px-3 py-2.5 text-xs">
          <Checkbox
            checked={isManager}
            onCheckedChange={(checked) => setIsManager(checked === true)}
            className="mt-0.5"
            data-testid="edit-agent-manager-checkbox"
          />
          <span className="flex flex-col gap-0.5">
            <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
              <Crown size={12} className="text-amber-500" />
              <span>
                {isZh ? "设为空间管理者（Manager）" : "Space Manager"}
              </span>
            </span>
            <span className="text-[11px] text-foreground-muted">
              {isManager && existingSpaceManager
                ? isZh
                  ? `保存后将接替「${existingSpaceManager.name}」成为该空间的唯一 Manager，拥有创建和调度下属智能体的权限。`
                  : `Will replace "${existingSpaceManager.name}" as this Space's sole Manager, with permission to spawn and coordinate worker Bots.`
                : isZh
                  ? "每个空间最多一位 Manager，可创建并调度同空间下属智能体（offdesk bot spawn / handoff）。"
                  : "One Manager per Space. Can spawn and coordinate worker Bots in the same Space."}
            </span>
          </span>
        </label>

        {/* Keep awake toggle */}
        <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-outline bg-background-secondary/40 px-3 py-2.5 text-xs">
          <Checkbox
            checked={keepAwake}
            onCheckedChange={(checked) => setKeepAwake(checked === true)}
            className="mt-0.5"
          />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium text-foreground">
              {isZh ? "保持常驻不自动休眠" : "Keep awake (disable auto-hibernation)"}
            </span>
            <span className="text-[11px] text-foreground-muted">
              {isZh
                ? "开启后空闲超时也不会回收该智能体的常驻终端会话。"
                : "Prevent the idle reaper from hibernating this agent's active session."}
            </span>
          </span>
        </label>
      </DialogBody>

      {error ? (
        <div
          role="alert"
          data-testid="edit-agent-error"
          className="mx-6 mb-2 flex items-start justify-between gap-2.5 rounded-lg border border-danger/30 bg-danger/8 px-3 py-2 text-xs text-danger max-sm:mx-4"
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span className="break-words leading-relaxed">{error}</span>
          </div>
          {canForceRetry && !saving ? (
            <Button
              variant="outline"
              size="xs"
              className="shrink-0"
              onClick={() => void handleSave(true)}
              data-testid="edit-agent-force-switch-btn"
            >
              {isZh ? "强制立即切换" : "Force switch"}
            </Button>
          ) : null}
        </div>
      ) : null}

      <DialogFooter>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onOpenChange(false)}
          disabled={saving}
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={!name.trim() || saving}
          onClick={() => void handleSave()}
          data-testid="edit-agent-save-btn"
        >
          {saving ? <Loader2 size={13} className="animate-spin" /> : null}
          <span>
            {saving && runtime !== initialRuntime
              ? isZh
                ? "正在切换引擎…"
                : "Switching runtime…"
              : runtime !== initialRuntime
                ? isZh
                  ? "保存并切换引擎"
                  : "Save & switch runtime"
                : isZh
                  ? "保存修改"
                  : "Save changes"}
          </span>
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export interface PrecisionAgentArchiveDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent: PrecisionAgentMember | null;
  onConfirmArchive: (agent: PrecisionAgentMember) => Promise<void> | void;
}

/**
 * Confirmation dialog for archiving/removing an AI Employee with an explicit
 * breakdown of what stays intact (terminals, chats, tasks, artifacts) and what stops.
 */
export function PrecisionAgentArchiveDialog({
  open,
  onOpenChange,
  agent,
  onConfirmArchive,
}: PrecisionAgentArchiveDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [archiving, setArchiving] = useState(false);

  if (!agent) return null;

  const handleConfirm = async () => {
    if (archiving) return;
    setArchiving(true);
    try {
      await onConfirmArchive(agent);
      onOpenChange(false);
    } finally {
      setArchiving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      data-testid="precision-agent-archive-dialog"
      maxWidth="sm"
    >
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2 text-danger">
          <ShieldAlert size={16} strokeWidth={2} />
          <span>
            {isZh
              ? `移除智能体「${agent.name}」？`
              : `Archive agent "${agent.name}"?`}
          </span>
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? "该操作会归档此智能体并从团队列表中移除（软归档，不会销毁底层数据）。"
            : "This soft-archives the agent and removes it from your active team roster."}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-2.5 text-xs">
        <div className="rounded-xl border border-border-outline bg-background-secondary/50 p-3">
          <div className="mb-1.5 font-semibold text-foreground">
            {isZh ? "以下关联资源会安全保留：" : "Safely preserved:"}
          </div>
          <ul className="flex list-disc flex-col gap-1 pl-4 text-foreground-secondary">
            <li>
              {isZh
                ? "底层终端进程与全部聊天记录不删除，原对话会还原为普通对话留在对话列表中。"
                : "Terminal processes and chat transcripts stay intact as regular conversations."}
            </li>
            <li>
              {isZh
                ? "关联的任务、文档产出与 Wireframe 均完整保留。"
                : "All linked tasks, docs, and wireframe artifacts remain untouched."}
            </li>
          </ul>
        </div>

        <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/8 p-3 text-amber-800 dark:text-amber-300">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>
            {isZh
              ? `未回复的待确认提问与通知会被关闭，关联定时任务将停止触发，句柄 ${agent.handle ? `@${agent.handle}` : ""} 会释放。`
              : `Pending asks and notices will be closed, scheduled routines will stop, and ${agent.handle ? `@${agent.handle}` : "its handle"} will be released.`}
          </span>
        </div>
      </DialogBody>

      <DialogFooter>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onOpenChange(false)}
          disabled={archiving}
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="destructive"
          size="sm"
          disabled={archiving}
          onClick={() => void handleConfirm()}
          data-testid="archive-agent-confirm-btn"
        >
          {archiving ? <Loader2 size={13} className="animate-spin" /> : null}
          <span>{isZh ? "确认移除" : "Archive agent"}</span>
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export interface PrecisionThreadRuntimeSwitchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  threadId: string | null;
  threadTitle: string;
  currentEngine?: string | null;
  isBusy?: boolean;
  agentName?: string | null;
  onConfirmSwitch: (options: {
    agent: BotRuntimeEngine;
    carryContext: boolean;
    force?: boolean;
  }) => Promise<void> | void;
}

function defaultAlternateRuntime(current: BotRuntimeEngine): BotRuntimeEngine {
  if (current === "antigravity") return "claude";
  if (current === "claude") return "codex";
  return "claude";
}

/**
 * Conversation-scoped temporary runtime switch dialog.
 * Switches only the active conversation (e.g. when a provider's quota runs low)
 * without modifying any owning Agent's default engine configuration.
 */
export function PrecisionThreadRuntimeSwitchDialog({
  open,
  onOpenChange,
  threadId,
  threadTitle,
  currentEngine,
  isBusy = false,
  agentName,
  onConfirmSwitch,
}: PrecisionThreadRuntimeSwitchDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const hasKnownCurrent = Boolean(
    currentEngine &&
      currentEngine !== "terminal" &&
      /claude|codex|antigravity|agy|gemini/i.test(currentEngine),
  );
  const currentRuntime: BotRuntimeEngine | null = hasKnownCurrent
    ? normalizeBotRuntimeEngine(currentEngine)
    : null;

  const [target, setTarget] = useState<BotRuntimeEngine>("claude");
  const [carryContext, setCarryContext] = useState(true);
  const [forceSwitch, setForceSwitch] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canForceRetry, setCanForceRetry] = useState(false);

  useDialogOpenInit(open, threadId, () => {
    setTarget(
      currentRuntime ? defaultAlternateRuntime(currentRuntime) : "claude",
    );
    setCarryContext(true);
    setForceSwitch(false);
    setSwitching(false);
    setError(null);
    setCanForceRetry(false);
  });

  if (!threadId) return null;

  const isSameEngine = currentRuntime !== null && target === currentRuntime;
  const targetLabel =
    RUNTIME_ENGINE_OPTIONS.find((o) => o.id === target)?.label ?? target;

  const handleConfirm = async (overrideForce?: boolean) => {
    if (switching || isSameEngine) return;
    setSwitching(true);
    setError(null);
    setCanForceRetry(false);
    const shouldForce = Boolean(overrideForce || !isBusy || forceSwitch);
    try {
      await onConfirmSwitch({
        agent: target,
        carryContext,
        ...(shouldForce ? { force: true } : {}),
      });
      onOpenChange(false);
    } catch (err) {
      if (isZh) {
        setError(describeBotError(err, "切换对话引擎失败").message);
      } else {
        setError(extractBotErrorDetail(err) || "Failed to switch chat runtime");
      }
      if (!shouldForce && isRuntimeSwitchForceableError(err)) {
        setCanForceRetry(true);
      }
    } finally {
      setSwitching(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      data-testid="precision-thread-runtime-switch-dialog"
      maxWidth="sm"
    >
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <ArrowLeftRight size={15} className="text-brand" />
          <span>{isZh ? "临时切换当前对话引擎" : "Switch Chat Runtime"}</span>
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? agentName
              ? `仅对「${threadTitle}」生效，不会修改 ${agentName} 的默认引擎配置。`
              : `仅对「${threadTitle}」临时切换引擎，适合额度不足时补救。`
            : agentName
              ? `Applies only to "${threadTitle}" and leaves ${agentName}'s default runtime unchanged.`
              : `Temporarily switch "${threadTitle}" to another runtime (e.g. when quota is low).`}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-3.5">
        <div className="flex flex-col gap-2">
          <span className="text-xs font-medium text-foreground-secondary">
            {isZh ? "选择目标引擎" : "Target runtime"}
          </span>
          <SegmentedControl size="sm" className="w-full">
            {RUNTIME_ENGINE_OPTIONS.map((opt) => {
              const isCurrent = currentRuntime === opt.id;
              return (
                <SegmentedControlItem
                  key={opt.id}
                  aria-pressed={target === opt.id}
                  onClick={() => {
                    setTarget(opt.id);
                    setError(null);
                    setCanForceRetry(false);
                  }}
                  className="flex-1 justify-center gap-1"
                  data-testid={`thread-runtime-option-${opt.id}`}
                >
                  <span>{opt.label}</span>
                  {isCurrent ? (
                    <span className="text-[10px] opacity-65">
                      {isZh ? "当前" : "Now"}
                    </span>
                  ) : null}
                </SegmentedControlItem>
              );
            })}
          </SegmentedControl>
        </div>

        <div className="flex flex-col gap-2.5 rounded-lg border border-border-outline bg-background-secondary/50 px-3 py-2.5 text-xs">
          <p className="text-[11.5px] leading-relaxed text-foreground-secondary">
            {isZh
              ? "将使用新引擎继续当前对话，并自动保留工作目录与智能体归属。"
              : "Continues this conversation on the new runtime while keeping the working directory and agent association."}
          </p>
          <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-foreground">
            <Checkbox
              checked={carryContext}
              onCheckedChange={(checked) => setCarryContext(checked === true)}
            />
            <span>
              {isZh ? "延续最近对话上下文" : "Carry recent conversation context"}
            </span>
          </label>
          {isBusy ? (
            <label className="flex cursor-pointer items-center gap-2 text-[11.5px] text-amber-700 dark:text-amber-300">
              <Checkbox
                checked={forceSwitch}
                onCheckedChange={(checked) => setForceSwitch(checked === true)}
              />
              <span>
                {isZh
                  ? "当前对话正在运行/等待中，强制立即切换"
                  : "Conversation is busy — force switch now"}
              </span>
            </label>
          ) : null}
        </div>
      </DialogBody>

      {error ? (
        <div
          role="alert"
          data-testid="thread-runtime-switch-error"
          className="mx-6 mb-2 flex items-start justify-between gap-2.5 rounded-lg border border-danger/30 bg-danger/8 px-3 py-2 text-xs text-danger max-sm:mx-4"
        >
          <div className="flex min-w-0 items-start gap-2">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" />
            <span className="break-words leading-relaxed">{error}</span>
          </div>
          {canForceRetry && !switching ? (
            <Button
              variant="outline"
              size="xs"
              className="shrink-0"
              onClick={() => void handleConfirm(true)}
              data-testid="thread-runtime-force-switch-btn"
            >
              {isZh ? "强制立即切换" : "Force switch"}
            </Button>
          ) : null}
        </div>
      ) : null}

      <DialogFooter>
        <Button
          variant="outline"
          size="sm"
          onClick={() => onOpenChange(false)}
          disabled={switching}
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={switching || isSameEngine}
          onClick={() => void handleConfirm()}
          data-testid="thread-runtime-switch-confirm-btn"
        >
          {switching ? <Loader2 size={13} className="animate-spin" /> : null}
          <span>
            {switching
              ? isZh
                ? "正在切换引擎…"
                : "Switching runtime…"
              : isSameEngine
                ? isZh
                  ? "已是当前引擎"
                  : "Already active"
                : isZh
                  ? `切换至 ${targetLabel}`
                  : `Switch to ${targetLabel}`}
          </span>
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
