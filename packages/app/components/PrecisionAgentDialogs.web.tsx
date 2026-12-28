import React, { useRef, useState } from "react";
import { AlertTriangle, ArrowLeftRight, Check, Crown, ImagePlus, Loader2, Shuffle, X } from "lucide-react";
import {
  PrecisionArchiveBotDialog,
  type PrecisionArchiveBotDialogProps,
} from "./PrecisionArchiveBotDialog.web";
import { prepareSquareLogo } from "@/lib/workspaceLogos";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import {
  saveAgentAvatarChoice,
  useAgentAvatarChoices,
} from "@/lib/agentAvatarChoice";
import { AGENT_AVATARS, AGENT_AVATAR_BG_COLORS } from "@/lib/agentAvatars";
import {
  AGENT_AVATAR_SETS,
  BLOUB_COLORS,
  BLOUB_EXPRESSIONS,
  BLOUB_MATERIALS,
  BLOUB_SHAPES,
  GLASS_AVATARS,
  bloubColorSwatch,
  randomBloubAvatarPick,
  resolveBloubAvatar,
  saveAgentAvatarSet,
  saveBloubAvatarPick,
  saveGlassAvatarPick,
  useAgentAvatarSet,
  type AgentAvatarSetId,
  type BloubAvatarPick,
} from "@/lib/agentAvatarSets";
import {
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
import { useTheme } from "@/lib/theme";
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
  FileInput,
  Input,
  NoticeBanner,
  NoticeBannerAction,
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
import { AgentBloub } from "./AgentBloub.web";
import { AgentGlass } from "./AgentGlass.web";
import { AgentPortrait } from "./AgentPortrait.web";
import { BotDueStatusLine } from "./BotDueStatusLine.web";
import {
  BOT_DUE_LABEL_MAX_LEN,
  BOT_STATUS_TEXT_MAX_LEN,
} from "@/lib/botDueStatus";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

const UNASSIGNED_SPACE_VAL = "__unassigned__";

export interface AgentAvatarBadgeProps {
  agent: Pick<PrecisionAgentMember, "id" | "name" | "status"> & { role?: string };
  size?: "xs" | "sm" | "md" | "lg";
  active?: boolean;
  /** Optional preview override (used inside the Edit Agent dialog before saving). */
  previewEmoji?: string | null;
  previewColor?: AgentAvatarColorId | null;
  /** Portrait to preview before saving; `null` previews the automatic one. */
  previewAvatar?: string | null;
  /** Portrait background hex to preview before saving; `null` previews automatic. */
  previewAvatarBg?: string | null;
  /** Custom avatar image data URL to preview before saving; `null` previews without custom image. */
  previewAvatarImageUrl?: string | null;
  /** The set of portraits to preview before saving. */
  previewAvatarSet?: AgentAvatarSetId;
  /** Glass character to preview before saving; `null` previews the automatic one. */
  previewGlass?: string | null;
  /** Bloub character to preview before saving; `null` previews the automatic one. */
  previewBloub?: BloubAvatarPick | null;
  /** Enables live interactive portrait preview (e.g. Bloub gaze follow & click gestures). */
  interactivePreview?: boolean;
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
 * Shared Agent avatar tile: the Agent's portrait, or the emoji someone set for it earlier
 * (reactive across Roster, Workspace, Dossier, and Sidebar).
 */
export function AgentAvatarBadge({
  agent,
  size = "md",
  active = false,
  previewEmoji,
  previewColor,
  previewAvatar,
  previewAvatarBg,
  previewAvatarImageUrl,
  previewAvatarSet,
  previewGlass,
  previewBloub,
  interactivePreview,
  className,
}: AgentAvatarBadgeProps) {
  const saved = useAgentAvatarPref(agent.id);
  const emoji =
    previewEmoji !== undefined ? previewEmoji : (saved?.emoji ?? null);
  const color =
    previewColor !== undefined ? previewColor : (saved?.color ?? null);
  const glyph = emoji?.trim() ?? "";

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

  if (!glyph) {
    return (
      <span
        className={cn(
          "inline-flex shrink-0 overflow-hidden select-none",
          SIZE_CLASSES[size],
          active ? "ring-2 ring-brand/40" : "",
          className,
        )}
      >
        <AgentPortrait
          agent={agent}
          mood={interactivePreview ? "idle" : undefined}
          preview={previewAvatar}
          previewBg={previewAvatarBg}
          previewImageUrl={previewAvatarImageUrl}
          previewSet={previewAvatarSet}
          previewGlass={previewGlass}
          previewBloub={previewBloub}
          interactive={interactivePreview}
        />
      </span>
    );
  }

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
      group?: string | null;
      dueAt?: string | null;
      dueLabel?: string | null;
      statusText?: string | null;
      keepAwake?: boolean;
      injectNotes?: boolean;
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
  const { resolvedTheme } = useTheme();
  const isZh = locale === "zh-CN";
  const bloubTheme = resolvedTheme === "dark" ? "dark" : "light";
  const savedAvatar = useAgentAvatarPref(agent?.id ?? "");
  const avatarChoices = useAgentAvatarChoices();
  const savedAvatarSet = useAgentAvatarSet();

  const [name, setName] = useState("");
  const [handle, setHandle] = useState("");
  const [role, setRole] = useState("");
  const [groupDraft, setGroupDraft] = useState("");
  const [dueAtDraft, setDueAtDraft] = useState("");
  const [dueLabelDraft, setDueLabelDraft] = useState("");
  const [statusTextDraft, setStatusTextDraft] = useState("");
  const [emoji, setEmoji] = useState<string | null>(null);
  const [color, setColor] = useState<AgentAvatarColorId>("default");
  /** The picked portrait; `null` leaves it automatic. */
  const [avatarId, setAvatarId] = useState<string | null>(null);
  /** The picked portrait background hex; `null` leaves it automatic by name. */
  const [avatarBg, setAvatarBg] = useState<string | null>(null);
  const [avatarImageUrl, setAvatarImageUrl] = useState<string | null>(null);
  /** The set every Agent is drawn in; changing it here changes all of them on save. */
  const [avatarSet, setAvatarSet] = useState<AgentAvatarSetId>("standin");
  /** The picked glass character; `null` leaves it automatic. */
  const [glassId, setGlassId] = useState<string | null>(null);
  /** The picked Bloub character fields; `null` leaves it automatic. */
  const [bloubPick, setBloubPick] = useState<BloubAvatarPick | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const avatarFileRef = useRef<HTMLInputElement>(null);
  const [spaceVal, setSpaceVal] = useState<string>(UNASSIGNED_SPACE_VAL);
  const [isManager, setIsManager] = useState(false);
  const [keepAwake, setKeepAwake] = useState(false);
  const [injectNotes, setInjectNotes] = useState(true);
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
    setGroupDraft(agent.group ?? "");
    setDueAtDraft(agent.dueAt ?? "");
    setDueLabelDraft(agent.dueLabel ?? "");
    setStatusTextDraft(agent.statusText ?? "");
    setEmoji(savedAvatar?.emoji ?? null);
    setColor(savedAvatar?.color ?? "default");
    setAvatarId(avatarChoices[agent.id]?.avatarId ?? null);
    setAvatarBg(avatarChoices[agent.id]?.bg ?? null);
    setAvatarImageUrl(avatarChoices[agent.id]?.imageUrl ?? null);
    setAvatarSet(savedAvatarSet.set);
    setGlassId(savedAvatarSet.glass[agent.id] ?? null);
    setBloubPick(savedAvatarSet.bloub[agent.id] ?? null);
    setSpaceVal(agent.spaceId ?? UNASSIGNED_SPACE_VAL);
    setIsManager(Boolean(agent.isManager));
    setKeepAwake(Boolean(agent.keepAwake));
    setInjectNotes(agent.injectNotes !== false);
    setRuntime(normalizeBotRuntimeEngine(agent.engine));
    setCarryContext(true);
    setForceSwitch(false);
    setError(null);
    setCanForceRetry(false);
  });

  if (!agent) return null;

  const unassignedLabel = isZh ? "未分组（默认项目）" : "Unassigned (Default)";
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
      const prevAvatarId = avatarChoices[agent.id]?.avatarId ?? null;
      const prevAvatarBg = avatarChoices[agent.id]?.bg ?? null;
      const prevAvatarImageUrl = avatarChoices[agent.id]?.imageUrl ?? null;
      if (
        prevAvatarId !== avatarId ||
        prevAvatarBg !== avatarBg ||
        prevAvatarImageUrl !== avatarImageUrl
      ) {
        await saveAgentAvatarChoice(agent.id, avatarId, avatarBg, avatarImageUrl);
      }
      if ((savedAvatarSet.glass[agent.id] ?? null) !== glassId) {
        await saveGlassAvatarPick(agent.id, glassId);
      }
      if (
        JSON.stringify(savedAvatarSet.bloub[agent.id] ?? null) !==
        JSON.stringify(bloubPick ?? null)
      ) {
        await saveBloubAvatarPick(agent.id, bloubPick);
      }
      if (savedAvatarSet.set !== avatarSet) await saveAgentAvatarSet(avatarSet);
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
          const normalizedGroup = groupDraft.trim() ? groupDraft.trim() : null;
          const prevGroup = agent.group?.trim() ? agent.group.trim() : null;
          const normalizedDueAt = dueAtDraft.trim() ? dueAtDraft.trim() : null;
          const prevDueAt = agent.dueAt?.trim() ? agent.dueAt.trim() : null;
          const normalizedDueLabel = dueLabelDraft.trim()
            ? dueLabelDraft.trim()
            : null;
          const prevDueLabel = agent.dueLabel?.trim()
            ? agent.dueLabel.trim()
            : null;
          const normalizedStatusText = statusTextDraft.trim()
            ? statusTextDraft.trim()
            : null;
          const prevStatusText = agent.statusText?.trim()
            ? agent.statusText.trim()
            : null;
          await onSaveProfile(agent.id, {
            name: trimmedName,
            role: role.trim(),
            ...(normalizedGroup !== prevGroup ? { group: normalizedGroup } : {}),
            ...(normalizedDueAt !== prevDueAt ? { dueAt: normalizedDueAt } : {}),
            ...(normalizedDueLabel !== prevDueLabel
              ? { dueLabel: normalizedDueLabel }
              : {}),
            ...(normalizedStatusText !== prevStatusText
              ? { statusText: normalizedStatusText }
              : {}),
            keepAwake,
            ...(agent.injectNotes !== undefined && injectNotes !== agent.injectNotes
              ? { injectNotes }
              : {}),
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
            ? "修改姓名、头像样式、职责简介与所属项目。"
            : "Update name, avatar appearance, role summary, and space assignment."}
        </DialogDescription>
      </DialogHeader>

      <DialogBody className="flex flex-col gap-4">
        {/* Live avatar preview + portrait picker */}
        <div className="flex flex-col gap-3 rounded-xl border border-border-outline bg-background-secondary/60 p-3">
          <div className="flex items-center gap-3">
            <AgentAvatarBadge
              agent={{ id: agent.id, name: name || agent.name, status: agent.status, role }}
              size="lg"
              previewEmoji={emoji}
              previewColor={color}
              previewAvatar={avatarId}
              previewAvatarBg={avatarBg}
              previewAvatarImageUrl={avatarImageUrl}
              previewAvatarSet={avatarSet}
              previewGlass={glassId}
              previewBloub={bloubPick}
              interactivePreview={avatarSet === "bloub" && !avatarImageUrl && !emoji}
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
            <div className="flex shrink-0 items-center gap-1">
              <FileInput
                inputRef={avatarFileRef}
                accept="image/png,image/jpeg,image/webp,image/gif"
                data-testid="edit-agent-avatar-file-input"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file || uploadingAvatar) return;
                  setUploadingAvatar(true);
                  setError(null);
                  try {
                    const prepared = await prepareSquareLogo(file);
                    setAvatarImageUrl(prepared.dataUrl);
                    setEmoji(null);
                  } catch (err) {
                    setError(
                      err instanceof Error
                        ? err.message
                        : isZh
                          ? "头像图片处理失败"
                          : "Failed to process avatar image",
                    );
                  } finally {
                    setUploadingAvatar(false);
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={uploadingAvatar}
                data-testid="edit-agent-avatar-upload-btn"
                onClick={() => avatarFileRef.current?.click()}
                className="gap-1"
              >
                {uploadingAvatar ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <ImagePlus size={12} />
                )}
                <span>
                  {avatarImageUrl
                    ? isZh
                      ? "更换图片"
                      : "Replace"
                    : isZh
                      ? "上传图片"
                      : "Upload"}
                </span>
              </Button>
              {avatarImageUrl ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-testid="edit-agent-avatar-clear-image-btn"
                  onClick={() => setAvatarImageUrl(null)}
                  title={isZh ? "移除自定义头像" : "Remove custom image"}
                  className="px-1.5 text-foreground-muted hover:text-foreground"
                >
                  <X size={12} />
                </Button>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-tiny font-medium text-foreground-muted">
              {isZh ? "头像风格（所有智能体一起换）" : "Style (changes every agent)"}
            </span>
            <SegmentedControl
              size="sm"
              role="radiogroup"
              aria-label={isZh ? "头像风格" : "Portrait style"}
              className="w-full"
              data-testid="edit-agent-avatar-set"
            >
              {AGENT_AVATAR_SETS.map((option) => (
                <SegmentedControlItem
                  key={option.id}
                  role="radio"
                  aria-checked={avatarSet === option.id}
                  data-checked={avatarSet === option.id ? "" : undefined}
                  data-testid={`edit-agent-avatar-set-${option.id}`}
                  onClick={() => setAvatarSet(option.id)}
                  className="flex-1"
                >
                  {isZh ? option.labelZh : option.labelEn}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          </div>

          {avatarSet === "glass" ? (
            <div className="flex flex-col gap-1.5">
              <span className="text-tiny font-medium text-foreground-muted">
                {isZh ? "形象" : "Character"}
              </span>
              <div className="flex flex-wrap gap-1.5" data-testid="edit-agent-glass-picker">
                <UnstyledAction
                  onClick={() => {
                    setGlassId(null);
                    setAvatarImageUrl(null);
                    setEmoji(null);
                  }}
                  aria-pressed={glassId === null && !avatarImageUrl && !emoji}
                  title={isZh ? "按名字和职责自动选" : "Picked from the name and role"}
                  className={cn(
                    "flex h-9 items-center justify-center rounded-lg border px-2.5 text-xs font-medium transition-colors",
                    glassId === null && !avatarImageUrl && !emoji
                      ? "border-brand bg-card text-foreground ring-1 ring-brand/20 shadow-xs/5"
                      : "border-border-outline bg-surface text-foreground-secondary hover:bg-background-secondary",
                  )}
                >
                  {isZh ? "自动" : "Auto"}
                </UnstyledAction>
                {GLASS_AVATARS.map((item) => {
                  const selected = glassId === item.id && !avatarImageUrl && !emoji;
                  return (
                    <UnstyledAction
                      key={item.id}
                      onClick={() => {
                        setGlassId(item.id);
                        setAvatarImageUrl(null);
                        setEmoji(null);
                      }}
                      aria-label={isZh ? item.labelZh : item.labelEn}
                      aria-pressed={selected}
                      title={isZh ? item.labelZh : item.labelEn}
                      data-testid={`edit-agent-glass-${item.id}`}
                      className={cn(
                        "size-9 overflow-hidden rounded-lg transition-transform",
                        selected
                          ? "ring-2 ring-brand ring-offset-2 ring-offset-background-secondary"
                          : "opacity-90 hover:scale-105 hover:opacity-100",
                      )}
                    >
                      <AgentGlass def={item} />
                    </UnstyledAction>
                  );
                })}
              </div>
            </div>
          ) : null}

          {avatarSet === "bloub" ? (() => {
            const effectiveBloub = resolveBloubAvatar(
              savedAvatarSet,
              { id: agent.id, name: name || agent.name, role },
              bloubPick,
            );
            const isAutoBloub = bloubPick === null && !avatarImageUrl && !emoji;
            const updateBloub = (patch: Partial<BloubAvatarPick>) => {
              setBloubPick((prev) => ({ ...(prev ?? {}), ...patch }));
              setAvatarImageUrl(null);
              setEmoji(null);
            };
            return (
              <div className="flex flex-col gap-2.5" data-testid="edit-agent-bloub-picker">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-tiny font-medium text-foreground-muted">
                    {isZh ? "灵动团子形象（点击上方预览可互动）" : "Bloub look (click preview to interact)"}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant={isAutoBloub ? "secondary" : "outline"}
                      size="xs"
                      data-testid="edit-agent-bloub-auto"
                      onClick={() => {
                        setBloubPick(null);
                        setAvatarImageUrl(null);
                        setEmoji(null);
                      }}
                    >
                      {isZh ? "自动" : "Auto"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      data-testid="edit-agent-bloub-shuffle"
                      onClick={() => {
                        setBloubPick(randomBloubAvatarPick());
                        setAvatarImageUrl(null);
                        setEmoji(null);
                      }}
                      className="gap-1"
                    >
                      <Shuffle size={12} />
                      <span>{isZh ? "随机" : "Shuffle"}</span>
                    </Button>
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-tiny font-medium text-foreground-muted">
                    {isZh ? "材质" : "Material"}
                  </span>
                  <SegmentedControl
                    size="sm"
                    role="radiogroup"
                    aria-label={isZh ? "材质" : "Material"}
                    className="w-full"
                    data-testid="edit-agent-bloub-material"
                  >
                    {BLOUB_MATERIALS.map((item) => {
                      const selected =
                        effectiveBloub.material === item.id && !avatarImageUrl && !emoji;
                      return (
                        <SegmentedControlItem
                          key={item.id}
                          role="radio"
                          aria-checked={selected}
                          data-checked={selected ? "" : undefined}
                          data-testid={`edit-agent-bloub-material-${item.id}`}
                          onClick={() => updateBloub({ material: item.id })}
                          className="flex-1"
                        >
                          {isZh ? item.labelZh : item.labelEn}
                        </SegmentedControlItem>
                      );
                    })}
                  </SegmentedControl>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-tiny font-medium text-foreground-muted">
                    {isZh ? "造型" : "Shape"}
                  </span>
                  <div className="flex flex-wrap gap-1.5" data-testid="edit-agent-bloub-shapes">
                    {BLOUB_SHAPES.map((item) => {
                      const selected =
                        effectiveBloub.shape === item.id && !avatarImageUrl && !emoji;
                      return (
                        <UnstyledAction
                          key={item.id}
                          onClick={() => updateBloub({ shape: item.id })}
                          aria-label={isZh ? item.labelZh : item.labelEn}
                          aria-pressed={selected}
                          title={isZh ? item.labelZh : item.labelEn}
                          data-testid={`edit-agent-bloub-shape-${item.id}`}
                          className={cn(
                            "size-9 overflow-hidden rounded-lg transition-transform",
                            selected
                              ? "ring-2 ring-brand ring-offset-2 ring-offset-background-secondary"
                              : "opacity-90 hover:scale-105 hover:opacity-100",
                          )}
                        >
                          <AgentBloub
                            def={{
                              shape: item.id,
                              material: effectiveBloub.material,
                              color: bloubPick?.color ?? item.defaultColor,
                              expression: effectiveBloub.expression,
                            }}
                            state="static"
                          />
                        </UnstyledAction>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-tiny font-medium text-foreground-muted">
                    {isZh ? "配色" : "Color"}
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5" data-testid="edit-agent-bloub-colors">
                    {BLOUB_COLORS.map((item) => {
                      const selected =
                        effectiveBloub.color === item.id && !avatarImageUrl && !emoji;
                      return (
                        <UnstyledAction
                          key={item.id}
                          onClick={() => updateBloub({ color: item.id })}
                          aria-label={isZh ? item.labelZh : item.labelEn}
                          aria-pressed={selected}
                          title={isZh ? item.labelZh : item.labelEn}
                          data-testid={`edit-agent-bloub-color-${item.id}`}
                          style={{ backgroundColor: bloubColorSwatch(item.id, bloubTheme) }}
                          className={cn(
                            "size-6 rounded-full border border-border-outline transition-transform",
                            selected
                              ? "scale-110 ring-2 ring-brand ring-offset-2 ring-offset-background-secondary"
                              : "hover:scale-110",
                          )}
                        />
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-tiny font-medium text-foreground-muted">
                    {isZh ? "表情" : "Expression"}
                  </span>
                  <div className="flex flex-wrap gap-1.5" data-testid="edit-agent-bloub-expressions">
                    {BLOUB_EXPRESSIONS.map((item) => {
                      const selected =
                        effectiveBloub.expression === item.id && !avatarImageUrl && !emoji;
                      return (
                        <UnstyledAction
                          key={item.id}
                          onClick={() => updateBloub({ expression: item.id })}
                          aria-pressed={selected}
                          data-testid={`edit-agent-bloub-expression-${item.id}`}
                          className={cn(
                            "flex h-7 items-center justify-center rounded-lg border px-2 text-tiny font-medium transition-colors",
                            selected
                              ? "border-brand bg-card text-foreground ring-1 ring-brand/20"
                              : "border-border-outline bg-surface text-foreground-secondary hover:bg-background-secondary",
                          )}
                        >
                          {isZh ? item.labelZh : item.labelEn}
                        </UnstyledAction>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })() : null}

          <div className={cn("flex-col gap-1.5", avatarSet !== "standin" ? "hidden" : "flex")}>
            <span className="text-[11px] font-medium text-foreground-muted">
              {isZh ? "头像" : "Avatar"}
            </span>
            <div className="flex flex-wrap gap-1.5" data-testid="edit-agent-avatar-picker">
              <UnstyledAction
                onClick={() => {
                  setAvatarId(null);
                  setAvatarImageUrl(null);
                  setEmoji(null);
                }}
                aria-pressed={avatarId === null && !avatarImageUrl && !emoji}
                title={isZh ? "按名字和职责自动选" : "Picked from the name and role"}
                className={cn(
                  "flex h-9 items-center justify-center rounded-lg border px-2.5 text-xs font-medium transition-colors",
                  avatarId === null && !avatarImageUrl && !emoji
                    ? "border-brand bg-card text-foreground ring-1 ring-brand/20 shadow-xs/5"
                    : "border-border-outline bg-surface text-foreground-secondary hover:bg-background-secondary",
                )}
              >
                {isZh ? "自动" : "Auto"}
              </UnstyledAction>
              {AGENT_AVATARS.map((item) => {
                const selected = avatarId === item.id && !avatarImageUrl && !emoji;
                return (
                  <UnstyledAction
                    key={item.id}
                    onClick={() => {
                      setAvatarId(item.id);
                      setAvatarImageUrl(null);
                      setEmoji(null);
                    }}
                    aria-label={isZh ? item.labelZh : item.labelEn}
                    aria-pressed={selected}
                    title={isZh ? item.labelZh : item.labelEn}
                    data-testid={`edit-agent-avatar-${item.id}`}
                    className={cn(
                      "size-9 overflow-hidden rounded-lg transition-transform",
                      selected
                        ? "ring-2 ring-brand ring-offset-2 ring-offset-background-secondary"
                        : "opacity-90 hover:scale-105 hover:opacity-100",
                    )}
                  >
                    <img src={item.src} alt="" draggable={false} className="block size-full" />
                  </UnstyledAction>
                );
              })}
            </div>
          </div>

          <div className={cn("flex-col gap-1.5", avatarSet !== "standin" ? "hidden" : "flex")}>
            <span className="text-[11px] font-medium text-foreground-muted">
              {isZh ? "底色" : "Background"}
            </span>
            <div className="flex flex-wrap items-center gap-1.5" data-testid="edit-agent-avatar-bg-picker">
              <UnstyledAction
                onClick={() => {
                  setAvatarBg(null);
                  setEmoji(null);
                }}
                aria-pressed={avatarBg === null && !emoji}
                title={isZh ? "按名字自动分配底色" : "Picked automatically from name"}
                className={cn(
                  "flex h-7 items-center justify-center rounded-lg border px-2 text-[11px] font-medium transition-colors",
                  avatarBg === null && !emoji
                    ? "border-brand bg-card text-foreground ring-1 ring-brand/20 shadow-xs/5"
                    : "border-border-outline bg-surface text-foreground-secondary hover:bg-background-secondary",
                )}
              >
                {isZh ? "自动" : "Auto"}
              </UnstyledAction>
              {AGENT_AVATAR_BG_COLORS.map((hex) => {
                const selected = avatarBg === hex && !emoji;
                return (
                  <UnstyledAction
                    key={hex}
                    onClick={() => {
                      setAvatarBg(hex);
                      setEmoji(null);
                    }}
                    aria-label={hex}
                    aria-pressed={selected}
                    title={hex}
                    data-testid={`edit-agent-avatar-bg-${hex.slice(1).toLowerCase()}`}
                    style={{ backgroundColor: hex }}
                    className={cn(
                      "size-6 rounded-full border border-black/15 transition-transform",
                      selected
                        ? "scale-110 ring-2 ring-brand ring-offset-2 ring-offset-background-secondary"
                        : "hover:scale-110",
                    )}
                  />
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

        {/* Group within Space */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="edit-agent-group-input"
            className="text-xs font-medium text-foreground-secondary"
          >
            {isZh ? "侧栏分组（可选）" : "Sidebar Group (optional)"}
          </label>
          <Input
            id="edit-agent-group-input"
            size="sm"
            value={groupDraft}
            onChange={(e) => setGroupDraft(e.target.value)}
            placeholder={
              isZh
                ? "例如：核心中台 / 已上线运营（留空为未分组）"
                : "e.g. Core Team / Live Ops (leave blank for ungrouped)"
            }
            data-testid="edit-agent-group-input"
          />
          {(() => {
            const sameSpaceGroups = Array.from(
              new Set(
                agents
                  .filter(
                    (a) =>
                      (a.spaceId ?? null) === (canonicalTargetSpaceId ?? null) &&
                      a.group?.trim(),
                  )
                  .map((a) => a.group!.trim()),
              ),
            );
            if (sameSpaceGroups.length === 0) return null;
            return (
              <div className="flex flex-wrap items-center gap-1">
                {sameSpaceGroups.map((g) => (
                  <Button
                    key={g}
                    type="button"
                    size="xs"
                    variant={groupDraft.trim() === g ? "default" : "outline"}
                    onClick={() => setGroupDraft(g)}
                    className="h-6 px-2 text-[11px]"
                  >
                    {g}
                  </Button>
                ))}
                {groupDraft.trim() ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setGroupDraft("")}
                    className="h-6 px-2 text-[11px] text-foreground-muted"
                  >
                    {isZh ? "清空" : "Clear"}
                  </Button>
                ) : null}
              </div>
            );
          })()}
        </div>

        {/* Countdown Due Date + Label + One-line Status Note */}
        <div
          className="flex flex-col gap-2.5 rounded-lg border border-border-outline/80 bg-background-secondary/35 p-3"
          data-testid="edit-agent-due-status-section"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh
                ? "截止倒计时与状态短句（可选）"
                : "Due Countdown & Status Note (optional)"}
            </span>
            {dueAtDraft.trim() || dueLabelDraft.trim() || statusTextDraft.trim() ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() => {
                  setDueAtDraft("");
                  setDueLabelDraft("");
                  setStatusTextDraft("");
                }}
                data-testid="edit-agent-due-status-clear-all"
                className="h-6 px-2 text-[11px] text-foreground-muted"
              >
                {isZh ? "全部清空" : "Clear all"}
              </Button>
            ) : null}
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="edit-agent-due-input"
                  className="text-[11px] font-medium text-foreground-muted"
                >
                  {isZh ? "截止日期" : "Due Date"}
                </label>
                {dueAtDraft.trim() ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setDueAtDraft("")}
                    data-testid="edit-agent-due-clear"
                    className="h-5 px-1.5 text-[10.5px] text-foreground-muted"
                  >
                    {isZh ? "清空" : "Clear"}
                  </Button>
                ) : null}
              </div>
              <Input
                id="edit-agent-due-input"
                type="date"
                size="sm"
                value={dueAtDraft}
                onChange={(e) => setDueAtDraft(e.target.value)}
                data-testid="edit-agent-due-input"
              />
            </div>

            <div className="flex flex-col gap-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="edit-agent-due-label-input"
                  className="text-[11px] font-medium text-foreground-muted"
                >
                  {isZh
                    ? `倒计时标签（≤${BOT_DUE_LABEL_MAX_LEN}字）`
                    : `Label (≤${BOT_DUE_LABEL_MAX_LEN} chars)`}
                </label>
                {dueLabelDraft.trim() ? (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    onClick={() => setDueLabelDraft("")}
                    data-testid="edit-agent-due-label-clear"
                    className="h-5 px-1.5 text-[10.5px] text-foreground-muted"
                  >
                    {isZh ? "清空" : "Clear"}
                  </Button>
                ) : null}
              </div>
              <Input
                id="edit-agent-due-label-input"
                size="sm"
                maxLength={BOT_DUE_LABEL_MAX_LEN}
                value={dueLabelDraft}
                onChange={(e) => setDueLabelDraft(e.target.value)}
                placeholder={isZh ? "默认：截止" : "Default: Due"}
                data-testid="edit-agent-due-label-input"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {(isZh
              ? ["交期", "上线", "发版", "复测"]
              : ["Due", "Launch", "Ship", "Review"]
            ).map((preset) => (
              <Button
                key={preset}
                type="button"
                size="xs"
                variant={dueLabelDraft.trim() === preset ? "default" : "outline"}
                onClick={() => setDueLabelDraft(preset)}
                className="h-6 px-2 text-[11px]"
              >
                {preset}
              </Button>
            ))}
          </div>

          <div className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <label
                htmlFor="edit-agent-status-text-input"
                className="text-[11px] font-medium text-foreground-muted"
              >
                {isZh
                  ? `当前状态/卡点短句（≤${BOT_STATUS_TEXT_MAX_LEN}字）`
                  : `Status / Blocker Note (≤${BOT_STATUS_TEXT_MAX_LEN} chars)`}
              </label>
              {statusTextDraft.trim() ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setStatusTextDraft("")}
                  data-testid="edit-agent-status-text-clear"
                  className="h-5 px-1.5 text-[10.5px] text-foreground-muted"
                >
                  {isZh ? "清空" : "Clear"}
                </Button>
              ) : null}
            </div>
            <Input
              id="edit-agent-status-text-input"
              size="sm"
              maxLength={BOT_STATUS_TEXT_MAX_LEN}
              value={statusTextDraft}
              onChange={(e) => setStatusTextDraft(e.target.value)}
              placeholder={
                isZh
                  ? "例如：等客户补素材 / 等待确认方案"
                  : "e.g. Waiting for client assets"
              }
              data-testid="edit-agent-status-text-input"
            />
          </div>

          {dueAtDraft.trim() || statusTextDraft.trim() ? (
            <div className="flex items-center gap-2 rounded-md border border-border-outline/60 bg-surface px-2.5 py-1.5">
              <span className="shrink-0 text-[10.5px] text-foreground-muted">
                {isZh ? "侧栏预览：" : "Preview:"}
              </span>
              <BotDueStatusLine
                bot={{
                  role: role.trim(),
                  dueAt: dueAtDraft.trim() || null,
                  dueLabel: dueLabelDraft.trim() || null,
                  statusText: statusTextDraft.trim() || null,
                }}
                isZh={isZh}
              />
            </div>
          ) : null}
        </div>

        {/* Space selector */}
        {onMoveAgentToSpace && spaces.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? "所属项目" : "Project"}
            </span>
            <Select
              items={spaceItems}
              value={spaceVal}
              onValueChange={(v) => {
                if (v) setSpaceVal(v);
              }}
            >
              <SelectTrigger size="sm" data-testid="edit-agent-space-select">
                <SelectValue placeholder={isZh ? "选择项目" : "Select project"}>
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
                {isZh ? "设为项目管理者（Manager）" : "Project Manager"}
              </span>
            </span>
            <span className="text-[11px] text-foreground-muted">
              {isManager && existingSpaceManager
                ? isZh
                  ? `保存后将接替「${existingSpaceManager.name}」成为该项目的唯一 Manager，拥有创建和调度下属智能体的权限。`
                  : `Will replace "${existingSpaceManager.name}" as this project's sole Manager, with permission to spawn and coordinate worker Bots.`
                : isZh
                  ? "每个项目最多一位 Manager，可创建并调度同项目下属智能体（offdesk bot spawn / handoff）。"
                  : "One Manager per project. Can spawn and coordinate worker Bots in the same project."}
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

        {/* Which notes go into conversations; hidden on Hubs that can't turn it off */}
        {agent.injectNotes !== undefined ? (
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-outline bg-background-secondary/40 px-3 py-2.5 text-xs">
            <Checkbox
              checked={injectNotes}
              onCheckedChange={(checked) => setInjectNotes(checked === true)}
              className="mt-0.5"
              data-testid="edit-agent-inject-notes-checkbox"
            />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium text-foreground">
                {isZh ? "对话自动带入记忆" : "Add memories to conversations"}
              </span>
              <span className="text-[11px] text-foreground-muted">
                {isZh
                  ? "只带入置顶的，以及和当前任务或标题相关的摘要。关闭后不带入，智能体仍可自己查。下次开始或恢复对话时生效。"
                  : "Adds one-line summaries of pinned memories and those related to the task or title. When off, the agent can still look them up. Applies the next time a conversation starts or resumes."}
              </span>
            </span>
          </label>
        ) : null}
      </DialogBody>

      {error ? (
        <NoticeBanner
          role="alert"
          data-testid="edit-agent-error"
          className="mx-6 mb-2 max-sm:mx-4"
          tone="danger"
          icon={<AlertTriangle size={14} className="text-danger" />}
          title={<span className="break-words">{error}</span>}
          actions={
            canForceRetry && !saving ? (
              <NoticeBannerAction
                actionKey={`agent-edit:force-switch:${agent.id}`}
                disableWhenDone={false}
                runningLabel={isZh ? "切换中…" : "Switching…"}
                onAction={() => handleSave(true)}
                data-testid="edit-agent-force-switch-btn"
              >
                {isZh ? "强制立即切换" : "Force switch"}
              </NoticeBannerAction>
            ) : undefined
          }
        />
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

export type PrecisionAgentArchiveDialogProps = PrecisionArchiveBotDialogProps;

/**
 * Shared safe Bot Archive confirmation dialog (re-exported for existing callers).
 */
export const PrecisionAgentArchiveDialog = PrecisionArchiveBotDialog;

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
        <NoticeBanner
          role="alert"
          data-testid="thread-runtime-switch-error"
          className="mx-6 mb-2 max-sm:mx-4"
          tone="danger"
          icon={<AlertTriangle size={14} className="text-danger" />}
          title={<span className="break-words">{error}</span>}
          actions={
            canForceRetry && !switching ? (
              <NoticeBannerAction
                actionKey={`thread-runtime:force-switch:${threadId}`}
                disableWhenDone={false}
                runningLabel={isZh ? "切换中…" : "Switching…"}
                onAction={() => handleConfirm(true)}
                data-testid="thread-runtime-force-switch-btn"
              >
                {isZh ? "强制立即切换" : "Force switch"}
              </NoticeBannerAction>
            ) : undefined
          }
        />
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
