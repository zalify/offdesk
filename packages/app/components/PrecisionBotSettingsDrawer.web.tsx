import React, { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Bell,
  BellOff,
  BookOpen,
  Bot,
  Brain,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Cpu,
  Eraser,
  FlaskConical,
  Laptop,
  Moon,
  Plus,
  RotateCcw,
  Share2,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  UserRound,
  Zap,
} from "lucide-react";
import {
  getSoul,
  listBotMemoryScopes,
  listMemories,
  listRules,
  type BotMemoryScope,
  type MemoryRow,
  type RuleRow,
  type SoulRow,
} from "@/lib/botDossierApi";
import {
  createRoutine,
  deleteRoutine,
  formatSchedule,
  listRoutines,
  updateRoutine,
  type BotRoutine,
  type RoutineKind,
  type RoutineScheduleKind,
} from "@/lib/botRoutinesApi";
import { resolveBotNotificationPrefs } from "@/lib/botNotifications";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { lazyComponent } from "@/lib/lazyWithReload";
import {
  odkQueryClient,
  odkQueryKeys,
  setSharedQueryData,
} from "@/lib/queryClient";
import {
  normalizeBotRuntimeMode,
  patchTerminalBot,
  restartBot,
  switchBotRuntimeMode,
  type RestartBotOptions,
  type SwitchBotRuntimeModeResponse,
  type TerminalBot,
  type TerminalBotRuntimeMode,
} from "@/lib/terminalBotsApi";
import { showNotice } from "@/lib/workspaceToast";
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
  NavRow,
  NoticeBanner,
  PaneLoading,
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
  useConfirmDelete,
  type StatusDotTone,
} from "@/components/odk-ui";
import {
  AgentAvatarBadge,
  normalizeBotRuntimeEngine,
  PrecisionAgentArchiveDialog,
  resolveRuntimeSwitchForce,
  type BotRuntimeEngine,
} from "./PrecisionAgentDialogs.web";
import {
  fetchBotLearningSnapshot,
  type BotLearningCache,
} from "./PrecisionBotLearningTab.web";
import { PrecisionBotSharesSection } from "./PrecisionBotShareDialog.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

const PrecisionAgentDossierPanel = lazyComponent(() =>
  import("./PrecisionAgentDossierPanel.web").then((m) => ({
    default: m.PrecisionAgentDossierPanel,
  })),
);

const PrecisionOpsDebugTab = lazyComponent(() =>
  import("./PrecisionOpsDebugTab.web").then((m) => ({
    default: m.PrecisionOpsDebugTab,
  })),
);

export type AgentSettingsSection =
  | "profile"
  | "instructions"
  | "skills"
  | "memory"
  | "routines"
  | "channels"
  | "notifications"
  | "runtime"
  | "debug";

export interface AgentSettingsNavGroup {
  id: "brain" | "automation" | "runtime";
  labelZh: string;
  labelEn: string;
  sections: readonly AgentSettingsSection[];
}

export const AGENT_SETTINGS_NAV_GROUPS: readonly AgentSettingsNavGroup[] = [
  {
    id: "brain",
    labelZh: "本体与能力",
    labelEn: "Identity & Brain",
    sections: ["profile", "instructions", "skills", "memory"],
  },
  {
    id: "automation",
    labelZh: "自动化与外联",
    labelEn: "Automation & Channels",
    sections: ["routines", "channels", "notifications"],
  },
  {
    id: "runtime",
    labelZh: "运行与调试",
    labelEn: "Runtime & Debug",
    sections: ["runtime", "debug"],
  },
];

interface AgentDossierSummary {
  soul: SoulRow | null;
  rules: RuleRow[];
  memories: MemoryRow[];
  scopes: BotMemoryScope[];
}

export interface PrecisionBotSettingsDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agent: PrecisionAgentMember | null;
  machineName?: string | null;
  /** Optional initial section to focus (e.g. `"debug"` when opened from the chat `⋯` menu). */
  initialSection?: AgentSettingsSection;
  /** Optional currently active terminal/thread id for session-scoped memory binding. */
  activeTerminalId?: string | null;
  activeThreadTitle?: string | null;
  spaceName?: string | null;
  /** Optional callback to prompt this Bot directly from embedded Soul/Rules views. */
  onPromptBot?: (prompt: string) => void;
  /** Optional callback to open this Bot's chat from the embedded Debug view. */
  onOpenBotChat?: (botId: string) => void;
  /** Optional callback to hand off to @botfather Studio from Instructions or Debug tab. */
  onOpenBotFather?: (opts: {
    botId: string;
    mode?: "debug" | "tidy";
    handoffContext?: string[];
  }) => void;
  /** Optional slot for Per-Bot Skills widget. */
  skillsSection?: React.ReactNode;
  /** Quick jump to the Manage Agents view. */
  onOpenManageAgents?: () => void;
  /** Switches the Bot's underlying engine (Claude Code / Codex / Antigravity). */
  onSwitchRuntime?: (
    agentId: string,
    options: {
      agent: BotRuntimeEngine;
      carryContext: boolean;
      force?: boolean;
    },
  ) => Promise<void> | void;
  /** Switches the Bot's execution channel (`pty` <-> `structured`) and rebinds the active chat thread. */
  onSwitchRuntimeMode?: (
    agentId: string,
    options: {
      mode: TerminalBotRuntimeMode;
      carryContext: boolean;
      force?: boolean;
    },
  ) => Promise<SwitchBotRuntimeModeResponse | void> | void;
  /** Optional custom callback when clicking "Switch Engine" (falls back to built-in dialog when `onSwitchRuntime` is set). */
  onSwitchEngine?: () => void;
  /** Opens the Dossier panel focused on Soul, Memory v2, or Self-Learning. */
  onOpenDossier?: (section: "soul" | "memory" | "learning") => void;
  /** Opens the Edit Agent dialog for full profile/avatar editing. */
  onEditProfile?: () => void;
  /** Archives/deletes the Bot after user confirmation. */
  onArchiveAgent?: (
    agent: PrecisionAgentMember,
    options?: { force?: boolean },
  ) => Promise<unknown> | void;
  /** Called after a successful Bot patch so parent state stays synchronized immediately. */
  onBotPatched?: (updated: TerminalBot) => void;
  /** Optional custom handler for in-place Bot restart (falls back directly to `restartBot` API). */
  onRestartBot?: (
    agentId: string,
    opts?: RestartBotOptions,
  ) => Promise<TerminalBot | void> | void;
}

function formatEngineLabel(engine?: string | null): string {
  const raw = (engine ?? "").trim().toLowerCase();
  if (raw.includes("codex")) return "Codex";
  if (raw.includes("antigravity") || raw === "agy") return "Antigravity";
  if (raw.includes("claude")) return "Claude Code";
  return engine?.trim() || "Claude Code";
}

function resolveBotStatusBadge(
  agent: PrecisionAgentMember,
  isZh: boolean,
): { label: string; tone: StatusDotTone; variant: "success" | "warning" | "secondary" | "outline" } {
  if (agent.sleepState === "hibernated" || agent.sleepState === "hibernating") {
    return {
      label: isZh ? "已休眠" : "Hibernated",
      tone: "idle",
      variant: "secondary",
    };
  }
  if (agent.sleepState === "waking") {
    return {
      label: isZh ? "唤醒中" : "Waking",
      tone: "run",
      variant: "outline",
    };
  }
  if (agent.status === "offline" || agent.machineOnline === false) {
    return {
      label: isZh ? "离线" : "Offline",
      tone: "offline",
      variant: "secondary",
    };
  }
  if (agent.status === "waiting") {
    return {
      label: isZh ? "待确认" : "Needs you",
      tone: "wa",
      variant: "warning",
    };
  }
  if (agent.status === "working") {
    return {
      label: isZh ? "工作中" : "Working",
      tone: "run",
      variant: "success",
    };
  }
  return {
    label: isZh ? "在线" : "Online",
    tone: "ok",
    variant: "success",
  };
}

function routineKindLabel(kind: RoutineKind, isZh: boolean): string {
  switch (kind) {
    case "patrol":
      return isZh ? "巡检" : "Patrol";
    case "tidy":
      return isZh ? "整理" : "Tidy";
    case "remind":
      return isZh ? "提醒" : "Remind";
    case "study":
      return isZh ? "自主学习" : "Study";
  }
}

function DrawerGroup({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between px-1">
        <h3 className="text-[11.5px] font-medium tracking-wide text-foreground-muted">
          {title}
        </h3>
        {action}
      </div>
      <div className="divide-y divide-border-outline/70 overflow-hidden rounded-xl border border-border-outline bg-background">
        {children}
      </div>
    </section>
  );
}

function DrawerRow({
  icon,
  title,
  subtitle,
  value,
  end,
  disabled = false,
  onClick,
  testId,
}: {
  icon?: React.ReactNode;
  title: string;
  subtitle?: string;
  value?: React.ReactNode;
  end?: React.ReactNode;
  disabled?: boolean;
  onClick?: () => void;
  testId?: string;
}) {
  const inner = (
    <div
      data-testid={testId}
      className={cn(
        "flex min-h-[42px] w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors",
        onClick && !disabled && "hover:bg-surface-hover/50",
        disabled && "opacity-55",
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        {icon ? (
          <span className="mt-0.5 shrink-0 text-foreground-muted">{icon}</span>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[13px] font-medium leading-snug text-foreground">
            {title}
          </span>
          {subtitle ? (
            <span className="text-[11.5px] leading-snug text-foreground-muted">
              {subtitle}
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {value ? (
          <span className="max-w-[140px] truncate text-[12px] text-foreground-secondary">
            {value}
          </span>
        ) : null}
        {end}
        {onClick && !end ? (
          <ChevronRight size={14} className="text-foreground-muted" />
        ) : null}
      </div>
    </div>
  );

  if (onClick) {
    return (
      <UnstyledAction
        disabled={disabled}
        onClick={onClick}
        className="block w-full"
      >
        {inner}
      </UnstyledAction>
    );
  }
  return inner;
}

export interface BotRuntimeModeSwitchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentName: string;
  targetMode: TerminalBotRuntimeMode;
  carryContext: boolean;
  onCarryContextChange: (next: boolean) => void;
  switching?: boolean;
  error?: string | null;
  isZh: boolean;
  onConfirm: () => void;
}

/**
 * Confirmation dialog for switching a Bot's execution channel between
 * Terminal PTY (`pty`) and Native Structured (`structured`).
 */
export function BotRuntimeModeSwitchDialog({
  open,
  onOpenChange,
  agentName,
  targetMode,
  carryContext,
  onCarryContextChange,
  switching = false,
  error = null,
  isZh,
  onConfirm,
}: BotRuntimeModeSwitchDialogProps) {
  const toStructured = targetMode === "structured";
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && switching) return;
        onOpenChange(next);
      }}
      maxWidth="sm"
      data-testid="bot-drawer-switch-runtime-mode-dialog"
    >
      <DialogHeader>
        <DialogTitle>
          {toStructured
            ? isZh
              ? "切到原生结构化模式？"
              : "Switch to Native Structured mode?"
            : isZh
              ? "切回终端 PTY 模式？"
              : "Switch back to Terminal PTY mode?"}
        </DialogTitle>
        <DialogDescription>
          {toStructured
            ? isZh
              ? `将优雅停止 ${agentName} 当前的终端运行通道，并在原生结构化通道（免终端、秒切模型）中无缝恢复对话。切换完全可逆，随时可切回终端 PTY。`
              : `Gracefully stops ${agentName}'s current PTY terminal and seamlessly resumes the conversation in Native Structured mode (terminal-free, instant model switching). Fully reversible anytime.`
            : isZh
              ? `将优雅停止 ${agentName} 当前的原生结构化会话，并在目标电脑的 PTY 终端中无缝恢复对话。切换完全可逆，随时可再次切回原生结构化模式。`
              : `Gracefully stops ${agentName}'s current Native Structured session and seamlessly resumes the conversation in a PTY terminal on the host machine. Fully reversible anytime.`}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground-secondary">
          <Checkbox
            checked={carryContext}
            disabled={switching}
            data-testid="bot-drawer-runtime-mode-carry-context"
            onCheckedChange={(checked) => onCarryContextChange(Boolean(checked))}
          />
          <span>
            {isZh ? "携带当前对话上下文" : "Carry current conversation context"}
          </span>
        </label>
        {error ? (
          <NoticeBanner
            tone="danger"
            data-testid="bot-drawer-runtime-mode-error-banner"
            title={error}
          />
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button
          variant="outline"
          size="sm"
          disabled={switching}
          data-testid="bot-drawer-switch-runtime-mode-cancel"
          onClick={() => onOpenChange(false)}
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="primary"
          size="sm"
          disabled={switching}
          data-testid="bot-drawer-switch-runtime-mode-confirm"
          onClick={onConfirm}
        >
          {switching ? <Spinner className="size-3.5" /> : null}
          <span>
            {switching
              ? isZh
                ? "切换中…"
                : "Switching…"
              : toStructured
                ? isZh
                  ? "确认切到原生结构化模式"
                  : "Switch to Native Structured"
                : isZh
                  ? "确认切回终端 PTY"
                  : "Switch to Terminal PTY"}
          </span>
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/**
 * Orca-inspired Right-Side Bot Quick-Settings Drawer.
 * Backed 100% by `@/components/odk-ui` (`Sheet`, `Switch`, `Dialog`, `Button`, etc.).
 */
export function PrecisionBotSettingsDrawer({
  open,
  onOpenChange,
  agent,
  machineName,
  initialSection = "profile",
  activeTerminalId,
  activeThreadTitle,
  spaceName,
  onPromptBot,
  onOpenBotChat,
  onOpenBotFather,
  skillsSection,
  onOpenManageAgents,
  onSwitchRuntime,
  onSwitchRuntimeMode,
  onSwitchEngine,
  onOpenDossier,
  onEditProfile,
  onArchiveAgent,
  onBotPatched,
  onRestartBot,
}: PrecisionBotSettingsDrawerProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [section, setSection] = useState<AgentSettingsSection>(initialSection);
  const [phoneInDetail, setPhoneInDetail] = useState<boolean>(
    initialSection !== "profile",
  );
  const [narrow, setNarrow] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 639px)").matches
      : false,
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 639px)");
    const sync = () => setNarrow(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    if (open) {
      setSection(initialSection);
      setPhoneInDetail(initialSection !== "profile");
    }
  }, [open, initialSection, agent?.id]);

  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [restartingMode, setRestartingMode] = useState<
    "normal" | "fresh" | "force" | null
  >(null);
  const [freshRestartConfirmOpen, setFreshRestartConfirmOpen] = useState(false);

  // Switch Engine dialog state
  const [switchEngineOpen, setSwitchEngineOpen] = useState(false);
  const [targetEngine, setTargetEngine] = useState<BotRuntimeEngine>("claude");
  const [carryContext, setCarryContext] = useState(true);
  const [switchingEngine, setSwitchingEngine] = useState(false);

  // Switch Runtime Mode (PTY <-> Native Structured) dialog state
  const [switchRuntimeModeOpen, setSwitchRuntimeModeOpen] = useState(false);
  const [targetRuntimeMode, setTargetRuntimeMode] =
    useState<TerminalBotRuntimeMode>("structured");
  const [runtimeModeCarryContext, setRuntimeModeCarryContext] = useState(true);
  const [switchingRuntimeMode, setSwitchingRuntimeMode] = useState(false);
  const [runtimeModeError, setRuntimeModeError] = useState<string | null>(null);

  // Add/Edit Routine dialog state
  const [routineDialogOpen, setRoutineDialogOpen] = useState(false);
  const [editingRoutine, setEditingRoutine] = useState<BotRoutine | null>(null);
  const [routineName, setRoutineName] = useState("");
  const [routineKind, setRoutineKind] = useState<RoutineKind>("patrol");
  const [routineScheduleKind, setRoutineScheduleKind] =
    useState<RoutineScheduleKind>("daily");
  const [routineAt, setRoutineAt] = useState("09:00");
  const [routineEveryHours, setRoutineEveryHours] = useState("4");
  const [routineEveryMinutes, setRoutineEveryMinutes] = useState("5");
  const [routinePrompt, setRoutinePrompt] = useState("");
  const [routineBusy, setRoutineBusy] = useState(false);

  const agentId = agent?.id ?? "";

  const routinesQuery = useQuery<BotRoutine[]>(
    {
      queryKey: odkQueryKeys.botRoutines(agentId),
      enabled: open && Boolean(agentId),
      staleTime: 20_000,
      queryFn: ({ signal }) => listRoutines(agentId, signal).catch(() => []),
    },
    odkQueryClient,
  );

  const dossierQuery = useQuery<AgentDossierSummary>(
    {
      queryKey: odkQueryKeys.agentDossier(agentId),
      enabled: open && Boolean(agentId),
      staleTime: 30_000,
      queryFn: async () => {
        const [soulRes, rulesRes, memRes, scopesRes] = await Promise.all([
          getSoul(agentId).catch(() => null),
          listRules(agentId).catch(() => [] as RuleRow[]),
          listMemories(agentId, true).catch(() => [] as MemoryRow[]),
          listBotMemoryScopes(agentId).catch(() => [] as BotMemoryScope[]),
        ]);
        return {
          soul: soulRes,
          rules: rulesRes.filter(
            (r) => r.status === "active" || r.status === "proposed",
          ),
          memories: memRes,
          scopes: scopesRes,
        };
      },
    },
    odkQueryClient,
  );

  const learningQuery = useQuery<BotLearningCache>(
    {
      queryKey: odkQueryKeys.botLearning(agentId),
      enabled: open && Boolean(agentId),
      staleTime: 20_000,
      queryFn: ({ signal }) => fetchBotLearningSnapshot(agentId, signal),
    },
    odkQueryClient,
  );

  const routines = routinesQuery.data ?? [];
  const activeLessonCount = learningQuery.data?.supported
    ? learningQuery.data.counts.active
    : null;
  const activeMemoryCount = useMemo(
    () =>
      (dossierQuery.data?.memories ?? []).filter((m) => !m.forgotten_at).length,
    [dossierQuery.data?.memories],
  );
  const activeRuleCount = useMemo(
    () =>
      (dossierQuery.data?.rules ?? []).filter((r) => r.status === "active")
        .length,
    [dossierQuery.data?.rules],
  );
  const hasSoul = Boolean(dossierQuery.data?.soul?.text?.trim());

  const patchBotField = useCallback(
    async (
      key: string,
      patch: Partial<
        Pick<
          TerminalBot,
          | "keep_awake"
          | "notify_muted"
          | "notify_on_permission"
          | "notify_on_done"
          | "notify_on_error"
        >
      >,
    ) => {
      if (!agent || savingKey) return;
      setSavingKey(key);
      // Optimistic cache update
      setSharedQueryData<TerminalBot[]>(
        odkQueryKeys.hubBots(),
        (prev) =>
          prev.map((b) => (b.id === agent.id ? { ...b, ...patch } : b)),
        [],
      );
      try {
        const updated = await patchTerminalBot(agent.id, patch);
        setSharedQueryData<TerminalBot[]>(
          odkQueryKeys.hubBots(),
          (prev) => prev.map((b) => (b.id === updated.id ? updated : b)),
          [],
        );
        onBotPatched?.(updated);
      } catch (err) {
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.hubBots(),
        });
        showNotice(
          err instanceof Error
            ? err.message
            : isZh
              ? "保存设置失败，请重试"
              : "Failed to save setting",
        );
      } finally {
        setSavingKey(null);
      }
    },
    [agent, isZh, onBotPatched, savingKey],
  );

  const handleToggleRoutine = useCallback(
    async (routine: BotRoutine, enabled: boolean) => {
      if (!agent) return;
      setSharedQueryData<BotRoutine[]>(
        odkQueryKeys.botRoutines(agent.id),
        (prev) =>
          prev.map((r) => (r.id === routine.id ? { ...r, enabled } : r)),
        [],
      );
      try {
        const updated = await updateRoutine(routine.id, { enabled });
        setSharedQueryData<BotRoutine[]>(
          odkQueryKeys.botRoutines(agent.id),
          (prev) => prev.map((r) => (r.id === updated.id ? updated : r)),
          [],
        );
      } catch (err) {
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.botRoutines(agent.id),
        });
        showNotice(
          err instanceof Error
            ? err.message
            : isZh
              ? "更新定时任务失败"
              : "Failed to update schedule",
        );
      }
    },
    [agent, isZh],
  );

  const openCreateRoutineDialog = useCallback(() => {
    setEditingRoutine(null);
    setRoutineName("");
    setRoutineKind("patrol");
    setRoutineScheduleKind("daily");
    setRoutineAt("09:00");
    setRoutineEveryHours("4");
    setRoutineEveryMinutes("5");
    setRoutinePrompt("");
    setRoutineDialogOpen(true);
  }, []);

  const openEditRoutineDialog = useCallback((routine: BotRoutine) => {
    setEditingRoutine(routine);
    setRoutineName(routine.name);
    setRoutineKind(routine.kind);
    setRoutineScheduleKind(routine.schedule_kind);
    const hh = String(Math.floor(routine.at_minute / 60)).padStart(2, "0");
    const mm = String(routine.at_minute % 60).padStart(2, "0");
    setRoutineAt(`${hh}:${mm}`);
    setRoutineEveryHours(String(routine.every_hours || 4));
    setRoutineEveryMinutes(String(routine.every_minutes || 5));
    setRoutinePrompt(routine.prompt);
    setRoutineDialogOpen(true);
  }, []);

  const handleSaveRoutine = useCallback(async () => {
    if (!agent || routineBusy) return;
    const trimmedName = routineName.trim();
    if (!trimmedName) return;
    const trimmedPrompt = routinePrompt.trim();
    if (routineKind === "study" && !trimmedPrompt) {
      showNotice(
        isZh
          ? "请填写想让它自主研究的内容。"
          : "Please enter what this Bot should research.",
      );
      return;
    }
    setRoutineBusy(true);
    try {
      const payload = {
        name: trimmedName,
        kind: routineKind,
        schedule_kind: routineScheduleKind,
        ...(routineScheduleKind === "daily"
          ? { at: routineAt.trim() || "09:00" }
          : routineScheduleKind === "every_minutes"
            ? {
                every_minutes: Math.max(
                  1,
                  Math.min(1440, Number.parseInt(routineEveryMinutes, 10) || 5),
                ),
              }
            : {
                every_hours: Math.max(
                  1,
                  Math.min(24, Number.parseInt(routineEveryHours, 10) || 4),
                ),
              }),
        prompt: trimmedPrompt,
      };
      if (editingRoutine) {
        await updateRoutine(editingRoutine.id, payload);
      } else {
        await createRoutine(agent.id, payload);
      }
      await odkQueryClient.invalidateQueries({
        queryKey: odkQueryKeys.botRoutines(agent.id),
      });
      setRoutineDialogOpen(false);
    } catch (err) {
      showNotice(
        err instanceof Error
          ? err.message
          : isZh
            ? "保存定时任务失败"
            : "Failed to save schedule",
      );
    } finally {
      setRoutineBusy(false);
    }
  }, [
    agent,
    editingRoutine,
    isZh,
    routineAt,
    routineBusy,
    routineEveryHours,
    routineEveryMinutes,
    routineKind,
    routineName,
    routinePrompt,
    routineScheduleKind,
  ]);

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const handleDeleteRoutine = useCallback(async () => {
    if (!agent || !editingRoutine || routineBusy) return;
    setRoutineBusy(true);
    try {
      await deleteRoutine(editingRoutine.id);
      await odkQueryClient.invalidateQueries({
        queryKey: odkQueryKeys.botRoutines(agent.id),
      });
      setRoutineDialogOpen(false);
    } catch (err) {
      showNotice(
        err instanceof Error
          ? err.message
          : isZh
            ? "删除定时任务失败"
            : "Failed to delete schedule",
      );
    } finally {
      setRoutineBusy(false);
    }
  }, [agent, editingRoutine, isZh, routineBusy]);

  const handleOpenSwitchEngine = useCallback(() => {
    if (!agent) return;
    if (onSwitchRuntime) {
      setTargetEngine(normalizeBotRuntimeEngine(agent.engine));
      setCarryContext(true);
      setSwitchEngineOpen(true);
    } else if (onSwitchEngine) {
      onOpenChange(false);
      onSwitchEngine();
    }
  }, [agent, onOpenChange, onSwitchEngine, onSwitchRuntime]);

  const handleConfirmSwitchEngine = useCallback(async () => {
    if (!agent || !onSwitchRuntime || switchingEngine) return;
    setSwitchingEngine(true);
    try {
      const shouldForce = resolveRuntimeSwitchForce(agent.status, false);
      await onSwitchRuntime(agent.id, {
        agent: targetEngine,
        carryContext,
        ...(shouldForce ? { force: true } : {}),
      });
      setSwitchEngineOpen(false);
    } catch (err) {
      showNotice(
        err instanceof Error
          ? err.message
          : isZh
            ? "切换引擎失败，请重试"
            : "Failed to switch engine",
      );
    } finally {
      setSwitchingEngine(false);
    }
  }, [agent, carryContext, isZh, onSwitchRuntime, switchingEngine, targetEngine]);

  const handleOpenSwitchRuntimeMode = useCallback(() => {
    if (!agent) return;
    const currentMode = normalizeBotRuntimeMode(agent.runtimeMode);
    setTargetRuntimeMode(currentMode === "structured" ? "pty" : "structured");
    setRuntimeModeCarryContext(true);
    setRuntimeModeError(null);
    setSwitchRuntimeModeOpen(true);
  }, [agent]);

  const handleConfirmSwitchRuntimeMode = useCallback(async () => {
    if (!agent || switchingRuntimeMode) return;
    setSwitchingRuntimeMode(true);
    setRuntimeModeError(null);
    try {
      const shouldForce = resolveRuntimeSwitchForce(agent.status, false);
      if (onSwitchRuntimeMode) {
        const res = await onSwitchRuntimeMode(agent.id, {
          mode: targetRuntimeMode,
          carryContext: runtimeModeCarryContext,
          ...(shouldForce ? { force: true } : {}),
        });
        if (res?.bot) {
          setSharedQueryData<TerminalBot[]>(
            odkQueryKeys.hubBots(),
            (prev) => prev.map((b) => (b.id === res.bot.id ? res.bot : b)),
            [],
          );
          onBotPatched?.(res.bot);
        }
      } else {
        const res = await switchBotRuntimeMode(agent.id, {
          mode: targetRuntimeMode,
          carry_context: runtimeModeCarryContext,
          ...(shouldForce ? { force: true } : {}),
        });
        if (res?.bot) {
          setSharedQueryData<TerminalBot[]>(
            odkQueryKeys.hubBots(),
            (prev) => prev.map((b) => (b.id === res.bot.id ? res.bot : b)),
            [],
          );
          onBotPatched?.(res.bot);
        }
        showNotice(
          isZh
            ? targetRuntimeMode === "structured"
              ? "已切到原生结构化模式（免终端）"
              : "已切回终端 PTY 模式"
            : targetRuntimeMode === "structured"
              ? "Switched to Native Structured mode"
              : "Switched back to Terminal PTY mode",
        );
      }
      setSwitchRuntimeModeOpen(false);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isZh
            ? "切换运行通道失败，请重试"
            : "Failed to switch runtime mode";
      setRuntimeModeError(msg);
      showNotice(msg, { tone: "error" });
    } finally {
      setSwitchingRuntimeMode(false);
    }
  }, [
    agent,
    isZh,
    onBotPatched,
    onSwitchRuntimeMode,
    runtimeModeCarryContext,
    switchingRuntimeMode,
    targetRuntimeMode,
  ]);

  const handleRestartBot = useCallback(
    async (opts: { force: boolean; fresh: boolean }) => {
      if (!agent || restartingMode) return;
      const mode: "normal" | "fresh" | "force" = opts.fresh
        ? "fresh"
        : opts.force
          ? "force"
          : "normal";
      setRestartingMode(mode);
      try {
        if (onRestartBot) {
          const updated = await onRestartBot(agent.id, opts);
          if (updated) {
            setSharedQueryData<TerminalBot[]>(
              odkQueryKeys.hubBots(),
              (prev) => prev.map((b) => (b.id === updated.id ? updated : b)),
              [],
            );
            onBotPatched?.(updated);
          }
        } else {
          const updated = await restartBot(agent.id, opts);
          setSharedQueryData<TerminalBot[]>(
            odkQueryKeys.hubBots(),
            (prev) => prev.map((b) => (b.id === updated.id ? updated : b)),
            [],
          );
          onBotPatched?.(updated);
          showNotice(
            isZh
              ? opts.fresh
                ? "已清空上下文并在原地重启智能体"
                : opts.force
                  ? "已强制原地重启智能体"
                  : "已发起原地重启，上下文与配置将保留"
              : opts.fresh
                ? "Restarted agent in place with a fresh conversation"
                : opts.force
                  ? "Force-restarted agent in place"
                  : "Restarting agent in place with context preserved",
          );
        }
        if (opts.fresh) {
          setFreshRestartConfirmOpen(false);
        }
      } catch (err) {
        showNotice(
          err instanceof Error
            ? err.message
            : isZh
              ? "原地重启失败，请重试"
              : "Failed to restart agent",
        );
      } finally {
        setRestartingMode(null);
      }
    },
    [agent, isZh, onBotPatched, onRestartBot, restartingMode],
  );

  if (!agent) return null;

  const statusBadge = resolveBotStatusBadge(agent, isZh);
  const notifPrefs = resolveBotNotificationPrefs(agent);
  const autoHibernateEnabled = !agent.keepAwake;
  const currentRuntimeMode = normalizeBotRuntimeMode(agent.runtimeMode);
  const isStructuredMode = currentRuntimeMode === "structured";

  const routineKindOptions: Record<RoutineKind, string> = {
    patrol: isZh ? "巡检 (patrol)" : "Patrol",
    tidy: isZh ? "记忆整理 (tidy)" : "Memory tidy",
    remind: isZh ? "定时提醒 (remind)" : "Reminder",
    study: isZh ? "自主学习 (study)" : "Autonomous study",
  };
  const scheduleKindOptions: Record<RoutineScheduleKind, string> = {
    daily: isZh ? "每天定时" : "Daily",
    every_hours: isZh ? "每隔 N 小时" : "Every N hours",
    every_minutes: isZh ? "每隔 N 分钟" : "Every N minutes",
  };

  const sectionMeta: Record<
    AgentSettingsSection,
    { label: string; icon: React.ReactNode; count?: number | null }
  > = {
    profile: {
      label: isZh ? "基本信息" : "Profile",
      icon: <UserRound size={15} strokeWidth={1.8} />,
    },
    instructions: {
      label: isZh ? "人设与规则" : "Soul & Rules",
      icon: <ShieldCheck size={15} strokeWidth={1.8} />,
      count: activeRuleCount > 0 ? activeRuleCount : null,
    },
    skills: {
      label: isZh ? "技能" : "Skills",
      icon: <BookOpen size={15} strokeWidth={1.8} />,
    },
    memory: {
      label: isZh ? "记忆与学习" : "Memory & Learning",
      icon: <Brain size={15} strokeWidth={1.8} />,
      count:
        activeMemoryCount + (activeLessonCount ?? 0) > 0
          ? activeMemoryCount + (activeLessonCount ?? 0)
          : null,
    },
    routines: {
      label: isZh ? "定时任务" : "Schedules",
      icon: <CalendarClock size={15} strokeWidth={1.8} />,
      count: routines.filter((r) => r.enabled).length || null,
    },
    channels: {
      label: isZh ? "渠道与分享" : "Channels & Shares",
      icon: <Share2 size={15} strokeWidth={1.8} />,
    },
    notifications: {
      label: isZh ? "通知" : "Notifications",
      icon: notifPrefs.notifyMuted ? (
        <BellOff size={15} strokeWidth={1.8} />
      ) : (
        <Bell size={15} strokeWidth={1.8} />
      ),
    },
    runtime: {
      label: isZh ? "运行环境" : "Runtime",
      icon: <Cpu size={15} strokeWidth={1.8} />,
    },
    debug: {
      label: isZh ? "调试与试考" : "Debug & Eval",
      icon: <FlaskConical size={15} strokeWidth={1.8} />,
    },
  };

  const debugBots = [
    {
      id: agent.id,
      name: agent.name,
      handle: agent.handle,
      role: agent.role,
      machineId: agent.machineId,
      spaceId: agent.spaceId,
      engine: agent.engine,
      status: agent.status,
    },
  ];

  const selectSection = (next: AgentSettingsSection) => {
    setSection(next);
    if (narrow) setPhoneInDetail(true);
  };

  const renderSectionContent = () => {
    if (section === "profile") {
      return (
        <div className="flex flex-col gap-4">
          <SectionCard
            icon={<UserRound size={15} className="shrink-0 text-foreground-secondary" />}
            title={isZh ? "基本信息" : "Basic Info"}
            description={
              isZh
                ? "管理智能体头像、名称、代号、职责与所属项目。"
                : "Manage avatar, display name, handle, role, and space membership."
            }
            action={
              onEditProfile ? (
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="bot-drawer-edit-profile"
                  onClick={() => {
                    onOpenChange(false);
                    onEditProfile();
                  }}
                >
                  {isZh ? "编辑资料" : "Edit profile"}
                </Button>
              ) : undefined
            }
          >
            <div className="flex items-start gap-3">
              <AgentAvatarBadge agent={agent} size="md" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-row font-semibold text-foreground">
                    {agent.name}
                  </span>
                  <Badge variant={statusBadge.variant} size="sm" className="gap-1">
                    <StatusDot tone={statusBadge.tone} size="xs" />
                    <span>{statusBadge.label}</span>
                  </Badge>
                  {isStructuredMode ? (
                    <Badge
                      variant="outline"
                      size="sm"
                      data-testid="bot-drawer-header-runtime-badge"
                      className="gap-1"
                    >
                      <Sparkles size={10} />
                      <span>{isZh ? "原生结构化" : "Structured"}</span>
                    </Badge>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-foreground-muted">
                  {agent.handle ? <span className="font-mono">@{agent.handle}</span> : null}
                  {spaceName ? <span>{spaceName}</span> : null}
                  <span>{formatEngineLabel(agent.engine)}</span>
                  <span>{machineName || agent.machineId}</span>
                </div>
                <p className="m-0 pt-1 text-sub leading-relaxed text-foreground-secondary">
                  {agent.role?.trim()
                    ? agent.role
                    : isZh
                      ? "暂未设置职责简介，点击右上角「编辑资料」补充。"
                      : "No role summary yet — use Edit profile to add one."}
                </p>
              </div>
            </div>
            {onOpenManageAgents ? (
              <div className="flex justify-end border-t border-border-outline pt-2.5">
                <Button
                  variant="ghost"
                  size="xs"
                  data-testid="bot-drawer-manage-agents"
                  className="gap-1 text-foreground-secondary"
                  onClick={() => {
                    onOpenChange(false);
                    onOpenManageAgents();
                  }}
                >
                  <span>{isZh ? "管理全部智能体" : "Manage all Agents"}</span>
                  <ArrowUpRight size={12} />
                </Button>
              </div>
            ) : null}
          </SectionCard>

          {onArchiveAgent ? (
            <SectionCard
              icon={<Trash2 size={15} className="shrink-0 text-danger" />}
              title={isZh ? "危险操作" : "Danger Zone"}
              description={
                isZh
                  ? "归档会从侧边栏移除该智能体并停止定时调度，底层历史记录保留。"
                  : "Archiving removes this Bot from the sidebar and stops routines while keeping history intact."
              }
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-body font-medium text-foreground">
                    {isZh ? "归档 / 删除智能体" : "Archive / Delete Bot"}
                  </span>
                  <span className="text-xs text-foreground-muted">
                    {isZh
                      ? "从侧边栏移除该智能体（底层终端不会被关闭）"
                      : "Remove this Bot from the sidebar (its terminal stays intact)"}
                  </span>
                </div>
                <Button
                  variant="destructive-outline"
                  size="sm"
                  data-testid="bot-drawer-archive-btn"
                  className="shrink-0 gap-1"
                  onClick={() => setArchiveConfirmOpen(true)}
                >
                  <Trash2 size={12} />
                  <span>{isZh ? "归档" : "Archive"}</span>
                </Button>
              </div>
            </SectionCard>
          ) : null}
        </div>
      );
    }

    if (section === "instructions") {
      return (
        <Suspense fallback={<PaneLoading />}>
          <PrecisionAgentDossierPanel
            agent={agent}
            section="instructions"
            activeTerminalId={activeTerminalId}
            activeThreadTitle={activeThreadTitle}
            onPromptBot={onPromptBot}
            onEditProfile={onEditProfile}
            onOpenBotFather={
              onOpenBotFather
                ? (opts) => {
                    onOpenChange(false);
                    onOpenBotFather(opts);
                  }
                : undefined
            }
          />
        </Suspense>
      );
    }

    if (section === "skills") {
      return (
        <div data-testid="bot-drawer-skills-slot">
          {skillsSection ?? (
            <SectionCard
              icon={<BookOpen size={15} className="shrink-0 text-foreground-secondary" />}
              title={isZh ? "专属技能" : "Bot Skills"}
              description={
                isZh
                  ? "为该智能体绑定工作流与领域技能（全站唯一技能入口）。"
                  : "Attach workflow and domain skills to this Bot."
              }
            >
              <span className="text-sub text-foreground-muted">
                {isZh ? "暂无已挂载技能" : "No skills attached yet"}
              </span>
            </SectionCard>
          )}
        </div>
      );
    }

    if (section === "memory") {
      return (
        <Suspense fallback={<PaneLoading />}>
          <PrecisionAgentDossierPanel
            agent={agent}
            section="memory"
            activeTerminalId={activeTerminalId}
            activeThreadTitle={activeThreadTitle}
            onPromptBot={onPromptBot}
            onEditProfile={onEditProfile}
          />
        </Suspense>
      );
    }

    if (section === "routines") {
      return (
        <SectionCard
          icon={<CalendarClock size={15} className="shrink-0 text-foreground-secondary" />}
          title={isZh ? "持久化定时任务" : "Schedules"}
          description={
            isZh
              ? "由 Hub 持久调度，节点重启或休眠不丢失，到点自动唤醒执行。"
              : "Persisted by Hub — wakes this agent automatically on schedule."
          }
          action={
            <Button
              variant="outline"
              size="sm"
              data-testid="bot-drawer-add-routine"
              className="gap-1"
              onClick={openCreateRoutineDialog}
            >
              <Plus size={12} />
              <span>{isZh ? "添加" : "Add"}</span>
            </Button>
          }
        >
          <div className="divide-y divide-border-outline/60 overflow-hidden rounded-xl border border-border-outline/70 bg-background">
            {routinesQuery.isPending && !routinesQuery.data ? (
              <div className="flex items-center gap-2 px-3 py-3 text-xs text-foreground-muted">
                <Spinner className="size-3.5" />
                <span>{isZh ? "加载定时任务…" : "Loading schedules…"}</span>
              </div>
            ) : routines.length === 0 ? (
              <DrawerRow
                icon={<CalendarClock size={14} />}
                title={isZh ? "暂无定时任务" : "No schedules yet"}
                subtitle={
                  isZh
                    ? "可配置巡检、记忆整理、定时提醒或自主学习"
                    : "Set up patrols, memory upkeep, reminders, or study"
                }
                onClick={openCreateRoutineDialog}
              />
            ) : (
              routines.map((routine) => (
                <DrawerRow
                  key={routine.id}
                  testId={`bot-drawer-routine-${routine.id}`}
                  icon={<CalendarClock size={14} />}
                  title={routine.name}
                  subtitle={`${routineKindLabel(routine.kind, isZh)} · ${formatSchedule(routine)}`}
                  end={
                    <div className="flex items-center gap-2">
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => openEditRoutineDialog(routine)}
                      >
                        {isZh ? "编辑" : "Edit"}
                      </Button>
                      <Switch
                        checked={routine.enabled}
                        aria-label={routine.name}
                        data-testid={`bot-drawer-routine-switch-${routine.id}`}
                        onCheckedChange={(checked) =>
                          void handleToggleRoutine(routine, Boolean(checked))
                        }
                      />
                    </div>
                  }
                />
              ))
            )}
          </div>
        </SectionCard>
      );
    }

    if (section === "channels") {
      return (
        <div className="flex flex-col gap-4">
          <SectionCard
            icon={<Share2 size={15} className="shrink-0 text-foreground-secondary" />}
            title={isZh ? "渠道与分享" : "Channels & Shares"}
            description={
              isZh
                ? "管理该智能体的项目共享成员与外部接入渠道；修改人设/规则后对外在线实例下一轮自动热更新。"
                : "Manage shared access and external channels; active embed sessions hot-inject updated instructions on the next turn."
            }
          >
            <PrecisionBotSharesSection agent={agent} />
          </SectionCard>
        </div>
      );
    }

    if (section === "notifications") {
      return (
        <SectionCard
          icon={
            notifPrefs.notifyMuted ? (
              <BellOff size={15} className="shrink-0 text-foreground-secondary" />
            ) : (
              <Bell size={15} className="shrink-0 text-foreground-secondary" />
            )
          }
          title={isZh ? "通知偏好" : "Notifications"}
          description={
            isZh
              ? "区分静音开关与各事件级别的实时提醒。"
              : "Control mute preference and per-event alerts."
          }
        >
          <div className="divide-y divide-border-outline/60 overflow-hidden rounded-xl border border-border-outline/70 bg-background">
            <DrawerRow
              icon={
                notifPrefs.notifyMuted ? (
                  <BellOff size={14} />
                ) : (
                  <Bell size={14} />
                )
              }
              title={isZh ? "静音通知" : "Mute notifications"}
              subtitle={
                isZh
                  ? "不再发送系统通知，未读圆点仍会显示"
                  : "Stop sending system notifications. Unread dots still appear."
              }
              end={
                <Switch
                  checked={notifPrefs.notifyMuted}
                  disabled={savingKey === "notify_muted"}
                  aria-label={isZh ? "静音通知" : "Mute notifications"}
                  data-testid="bot-drawer-notify-muted-switch"
                  onCheckedChange={(checked) =>
                    void patchBotField("notify_muted", {
                      notify_muted: Boolean(checked),
                    })
                  }
                />
              }
            />
            <DrawerRow
              title={isZh ? "需要权限" : "Permission needed"}
              disabled={notifPrefs.notifyMuted}
              end={
                <Switch
                  checked={notifPrefs.notifyOnPermission}
                  disabled={
                    notifPrefs.notifyMuted ||
                    savingKey === "notify_on_permission"
                  }
                  aria-label={isZh ? "需要权限" : "Permission needed"}
                  data-testid="bot-drawer-notify-permission-switch"
                  onCheckedChange={(checked) =>
                    void patchBotField("notify_on_permission", {
                      notify_on_permission: Boolean(checked),
                    })
                  }
                />
              }
            />
            <DrawerRow
              title={isZh ? "任务完成" : "Task completed"}
              disabled={notifPrefs.notifyMuted}
              end={
                <Switch
                  checked={notifPrefs.notifyOnDone}
                  disabled={
                    notifPrefs.notifyMuted || savingKey === "notify_on_done"
                  }
                  aria-label={isZh ? "任务完成" : "Task completed"}
                  data-testid="bot-drawer-notify-done-switch"
                  onCheckedChange={(checked) =>
                    void patchBotField("notify_on_done", {
                      notify_on_done: Boolean(checked),
                    })
                  }
                />
              }
            />
            <DrawerRow
              title={isZh ? "无法完成 / 异常" : "Cannot complete / Error"}
              disabled={notifPrefs.notifyMuted}
              end={
                <Switch
                  checked={notifPrefs.notifyOnError}
                  disabled={
                    notifPrefs.notifyMuted ||
                    savingKey === "notify_on_error"
                  }
                  aria-label={
                    isZh ? "无法完成 / 异常" : "Cannot complete / Error"
                  }
                  data-testid="bot-drawer-notify-error-switch"
                  onCheckedChange={(checked) =>
                    void patchBotField("notify_on_error", {
                      notify_on_error: Boolean(checked),
                    })
                  }
                />
              }
            />
          </div>
        </SectionCard>
      );
    }

    if (section === "runtime") {
      return (
        <SectionCard
          icon={<Cpu size={15} className="shrink-0 text-foreground-secondary" />}
          title={isZh ? "运行环境与生命周期" : "Runtime & Lifecycle"}
          description={
            isZh
              ? "配置驱动引擎、运行通道、自动休眠与实例重启（唯一运行配置入口）。"
              : "Configure engine, execution channel, auto-hibernate, and in-place restart."
          }
        >
          <div className="divide-y divide-border-outline/60 overflow-hidden rounded-xl border border-border-outline/70 bg-background">
            <DrawerRow
              icon={<Bot size={14} />}
              title={isZh ? "运行引擎" : "Engine"}
              value={formatEngineLabel(agent.engine)}
              end={
                onSwitchRuntime || onSwitchEngine ? (
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid="bot-drawer-switch-engine"
                    className="gap-1"
                    onClick={handleOpenSwitchEngine}
                  >
                    <ArrowLeftRight size={11} />
                    <span>{isZh ? "切换引擎" : "Switch"}</span>
                  </Button>
                ) : undefined
              }
            />
            <div
              data-testid="bot-drawer-runtime-mode-row"
              className="flex flex-col gap-2 px-3 py-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="shrink-0 text-foreground-muted">
                    {isStructuredMode ? (
                      <Sparkles size={14} />
                    ) : (
                      <Terminal size={14} />
                    )}
                  </span>
                  <span className="truncate text-body font-medium leading-snug text-foreground">
                    {isZh ? "运行通道" : "Runtime Mode"}
                  </span>
                </div>
                <Badge
                  variant={isStructuredMode ? "success" : "secondary"}
                  size="sm"
                  data-testid="bot-drawer-runtime-mode-badge"
                  className="shrink-0"
                >
                  {isStructuredMode
                    ? isZh
                      ? "原生结构化（免终端）"
                      : "Native Structured (No PTY)"
                    : isZh
                      ? "终端 PTY"
                      : "Terminal PTY"}
                </Badge>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pl-6">
                <span className="min-w-0 flex-1 text-xs leading-snug text-foreground-muted">
                  {isStructuredMode
                    ? isZh
                      ? "免终端直连，秒切模型，可随时切回终端"
                      : "Terminal-free chat with instant model switching"
                    : isZh
                      ? "运行在传统 PTY 终端，可随时切为原生结构化"
                      : "Runs in a PTY terminal; switch anytime"}
                </span>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={
                    switchingRuntimeMode || agent.machineOnline === false
                  }
                  data-testid="bot-drawer-switch-runtime-mode"
                  className="shrink-0 gap-1"
                  onClick={handleOpenSwitchRuntimeMode}
                >
                  <ArrowLeftRight size={11} />
                  <span>
                    {isStructuredMode
                      ? isZh
                        ? "切回终端 PTY"
                        : "Switch to Terminal PTY"
                      : isZh
                        ? "切到原生结构化模式"
                        : "Switch to Native Structured"}
                  </span>
                </Button>
              </div>
            </div>
            <DrawerRow
              icon={<Laptop size={14} />}
              title={isZh ? "所属电脑" : "Machine"}
              value={
                <span className="inline-flex items-center gap-1.5">
                  <StatusDot
                    tone={agent.machineOnline === false ? "offline" : "online"}
                    size="xs"
                  />
                  <span>{machineName || agent.machineId}</span>
                </span>
              }
            />
            <DrawerRow
              icon={<Moon size={14} />}
              title={isZh ? "自动休眠" : "Auto-hibernate"}
              subtitle={
                isZh
                  ? "空闲后自动休眠以释放电脑资源"
                  : "Sleep when idle to free machine resources"
              }
              end={
                <Switch
                  checked={autoHibernateEnabled}
                  disabled={savingKey === "keep_awake"}
                  aria-label={isZh ? "自动休眠" : "Auto-hibernate"}
                  data-testid="bot-drawer-auto-hibernate-switch"
                  onCheckedChange={(checked) =>
                    void patchBotField("keep_awake", {
                      keep_awake: !Boolean(checked),
                    })
                  }
                />
              }
            />
            <DrawerRow
              icon={<RotateCcw size={14} />}
              title={isZh ? "原地重启" : "Restart in place"}
              subtitle={
                agent.sleepState === "hibernated" ||
                agent.sleepState === "wake_failed"
                  ? isZh
                    ? "原地唤醒并刷新进程、钩子、技能与 MCP"
                    : "Wake in place and refresh process, hooks, skills & MCP"
                  : isZh
                    ? "保留上下文，刷新进程、钩子、技能与 MCP"
                    : "Keep context while refreshing process, hooks, skills & MCP"
              }
              testId="bot-drawer-restart-row"
              end={
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={
                      restartingMode !== null ||
                      agent.machineOnline === false
                    }
                    data-testid="bot-drawer-restart-btn"
                    className="gap-1"
                    onClick={() =>
                      void handleRestartBot({ force: false, fresh: false })
                    }
                  >
                    {restartingMode !== null ? (
                      <Spinner className="size-3" />
                    ) : (
                      <RotateCcw size={11} />
                    )}
                    <span>
                      {restartingMode !== null
                        ? isZh
                          ? "重启中…"
                          : "Restarting…"
                        : isZh
                          ? "原地重启"
                          : "Restart"}
                    </span>
                  </Button>
                  <Menu>
                    <MenuTrigger
                      render={
                        <IconButton
                          variant="outline"
                          size="icon-xs"
                          disabled={
                            restartingMode !== null ||
                            agent.machineOnline === false
                          }
                          aria-label={
                            isZh ? "更多重启选项" : "More restart options"
                          }
                          title={
                            isZh ? "更多重启选项" : "More restart options"
                          }
                          data-testid="bot-drawer-restart-more"
                        >
                          <ChevronDown size={12} />
                        </IconButton>
                      }
                    />
                    <MenuPopup align="end" className="min-w-[188px]">
                      <MenuItem
                        data-testid="bot-drawer-restart-fresh"
                        onClick={() => setFreshRestartConfirmOpen(true)}
                      >
                        <Eraser size={14} />
                        <span>
                          {isZh
                            ? "清空上下文重开"
                            : "Restart fresh (clear context)"}
                        </span>
                      </MenuItem>
                      <MenuItem
                        data-testid="bot-drawer-restart-force"
                        onClick={() =>
                          void handleRestartBot({
                            force: true,
                            fresh: false,
                          })
                        }
                      >
                        <Zap size={14} />
                        <span>
                          {isZh ? "强制重启" : "Force restart"}
                        </span>
                      </MenuItem>
                    </MenuPopup>
                  </Menu>
                </div>
              }
            />
          </div>
        </SectionCard>
      );
    }

    return (
      <Suspense fallback={<PaneLoading />}>
        <PrecisionOpsDebugTab
          spaceId={agent.spaceId ?? null}
          spaceName={spaceName || agent.name}
          bots={debugBots}
          isZh={isZh}
          lockedBot
          onHandoffToBotFather={
            onOpenBotFather
              ? ({ botId, handoffContext }) => {
                  onOpenChange(false);
                  onOpenBotFather({
                    botId,
                    mode: "debug",
                    handoffContext,
                  });
                }
              : undefined
          }
          onOpenBotChat={
            onOpenBotChat
              ? (botId) => {
                  onOpenChange(false);
                  onOpenBotChat(botId);
                }
              : undefined
          }
        />
      </Suspense>
    );
  };

  const showNavPane = !narrow || !phoneInDetail;
  const showDetailPane = !narrow || phoneInDetail;

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={onOpenChange}
        maxWidth="xl"
        fullscreen={narrow}
        data-testid="precision-bot-settings-drawer"
        aria-label={isZh ? `${agent.name} 智能体设置` : `${agent.name} settings`}
        className={cn(
          "flex flex-col overflow-hidden p-0",
          !narrow && "h-[min(86dvh,740px)] max-w-[min(1040px,95vw)]",
        )}
      >
        {/* Unified Top Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border-outline bg-surface px-4 py-3 pr-11">
          <div className="flex min-w-0 items-center gap-2.5">
            {narrow && phoneInDetail ? (
              <Button
                variant="ghost"
                size="xs"
                data-testid="agent-settings-back-btn"
                onClick={() => setPhoneInDetail(false)}
                className="shrink-0 gap-1 px-1.5"
              >
                <ArrowLeft size={14} />
                <span>{isZh ? "设置" : "Settings"}</span>
              </Button>
            ) : (
              <AgentAvatarBadge agent={agent} size="sm" />
            )}
            <div className="flex min-w-0 flex-col">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-row font-semibold text-foreground">
                  {narrow && phoneInDetail
                    ? sectionMeta[section].label
                    : isZh
                      ? `${agent.name} · 智能体设置`
                      : `${agent.name} · Settings`}
                </span>
                {!narrow ? (
                  <Badge variant={statusBadge.variant} size="sm" className="gap-1">
                    <StatusDot tone={statusBadge.tone} size="xs" />
                    <span>{statusBadge.label}</span>
                  </Badge>
                ) : null}
              </div>
              {!narrow && agent.handle ? (
                <span className="truncate font-mono text-xs text-foreground-muted">
                  @{agent.handle}
                  {agent.role ? ` · ${agent.role}` : ""}
                </span>
              ) : null}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {section !== "debug" ? (
              <Button
                variant="outline"
                size="xs"
                data-testid="agent-settings-quick-debug"
                onClick={() => selectSection("debug")}
                className="gap-1"
              >
                <FlaskConical size={12} />
                <span>{isZh ? "调试" : "Debug"}</span>
              </Button>
            ) : null}
          </div>
        </div>

        {/* 2-Column Responsive Settings Workspace (List -> Detail on phone) */}
        <div className="flex min-h-0 flex-1 bg-background-secondary">
          {showNavPane ? (
            <nav
              aria-label={isZh ? "智能体设置导航" : "Agent settings navigation"}
              data-testid="agent-settings-nav"
              className={cn(
                "flex min-h-0 shrink-0 flex-col gap-4 overflow-y-auto p-3",
                narrow ? "w-full" : "w-52 border-r border-border-outline",
              )}
            >
              {/* On phone, show quick identity & Edit Profile card at top of menu (iOS Settings pattern) */}
              {narrow && onEditProfile ? (
                <div className="flex items-center justify-between gap-2.5 rounded-xl border border-border-outline bg-surface p-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AgentAvatarBadge agent={agent} size="sm" />
                    <div className="min-w-0">
                      <div className="truncate text-row font-semibold text-foreground">
                        {agent.name}
                      </div>
                      <div className="truncate text-xs text-foreground-muted">
                        {agent.handle ? `@${agent.handle}` : formatEngineLabel(agent.engine)}
                      </div>
                    </div>
                  </div>
                  <Button
                    variant="outline"
                    size="xs"
                    data-testid="bot-drawer-edit-profile"
                    onClick={() => {
                      onOpenChange(false);
                      onEditProfile();
                    }}
                  >
                    {isZh ? "编辑资料" : "Edit profile"}
                  </Button>
                </div>
              ) : null}

              {AGENT_SETTINGS_NAV_GROUPS.map((group) => (
                <div key={group.id} className="flex flex-col gap-0.5">
                  <div className="px-2.5 pb-1 text-tiny font-medium text-foreground-muted">
                    {isZh ? group.labelZh : group.labelEn}
                  </div>
                  {group.sections.map((key) => {
                    const meta = sectionMeta[key];
                    const active = !narrow && section === key;
                    return (
                      <NavRow
                        key={key}
                        active={active}
                        leading={meta.icon}
                        trailing={
                          <span className="flex items-center gap-1.5">
                            {meta.count ? (
                              <Badge variant="secondary" size="sm">
                                {meta.count}
                              </Badge>
                            ) : null}
                            {narrow ? (
                              <ChevronRight className="size-3.5 text-foreground-muted" />
                            ) : null}
                          </span>
                        }
                        onClick={() => selectSection(key)}
                        data-testid={`agent-settings-nav-${key}`}
                      >
                        <span className="min-w-0 flex-1 truncate">{meta.label}</span>
                      </NavRow>
                    );
                  })}
                </div>
              ))}
            </nav>
          ) : null}

          {showDetailPane ? (
            <div
              data-testid={`agent-settings-section-${section}`}
              className="min-h-0 min-w-0 flex-1 overflow-y-auto"
            >
              <div
                className={cn(
                  "mx-auto flex w-full flex-col gap-4 p-4",
                  section === "debug" ? "max-w-none" : "max-w-[700px]",
                )}
              >
                {renderSectionContent()}
              </div>
            </div>
          ) : null}
        </div>
      </Dialog>

      {/* Add / Edit Routine Dialog */}
      <Dialog
        open={routineDialogOpen}
        onOpenChange={setRoutineDialogOpen}
        maxWidth="sm"
        data-testid="bot-drawer-routine-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {editingRoutine
              ? isZh
                ? "编辑定时任务"
                : "Edit Schedule"
              : isZh
                ? "添加定时任务"
                : "Add Schedule"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? "按计划自动触发智能体执行巡检、记忆整理、定时提醒或自主学习。"
              : "Automatically trigger this Bot on a recurring schedule."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-foreground">
              {isZh ? "名称" : "Name"}
            </label>
            <Input
              size="sm"
              value={routineName}
              onChange={(e) => setRoutineName(e.target.value)}
              placeholder={isZh ? "例如：每日早报巡检" : "e.g. Morning patrol"}
              data-testid="bot-drawer-routine-name-input"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-foreground">
                {isZh ? "类型" : "Kind"}
              </label>
              <Select
                value={routineKind}
                onValueChange={(val) => {
                  if (
                    val === "patrol" ||
                    val === "tidy" ||
                    val === "remind" ||
                    val === "study"
                  ) {
                    setRoutineKind(val);
                  }
                }}
              >
                <SelectTrigger size="sm">
                  <SelectValue>{routineKindOptions[routineKind]}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {(["patrol", "tidy", "remind", "study"] as const).map((k) => (
                    <SelectItem key={k} value={k}>
                      {routineKindOptions[k]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-foreground">
                {isZh ? "频率" : "Cadence"}
              </label>
              <Select
                value={routineScheduleKind}
                onValueChange={(val) => {
                  if (val === "daily" || val === "every_hours" || val === "every_minutes") {
                    setRoutineScheduleKind(val);
                  }
                }}
              >
                <SelectTrigger size="sm">
                  <SelectValue>
                    {scheduleKindOptions[routineScheduleKind]}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {(["daily", "every_hours", "every_minutes"] as const).map((k) => (
                    <SelectItem key={k} value={k}>
                      {scheduleKindOptions[k]}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
          </div>

          {routineScheduleKind === "daily" ? (
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-foreground">
                {isZh ? "触发时间 (HH:MM)" : "Time (HH:MM)"}
              </label>
              <Input
                size="sm"
                value={routineAt}
                onChange={(e) => setRoutineAt(e.target.value)}
                placeholder="09:00"
              />
            </div>
          ) : routineScheduleKind === "every_minutes" ? (
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-foreground">
                {isZh ? "间隔分钟数 (1-1440)" : "Every N minutes (1-1440)"}
              </label>
              <Input
                size="sm"
                value={routineEveryMinutes}
                onChange={(e) => setRoutineEveryMinutes(e.target.value)}
                placeholder="5"
              />
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-foreground">
                {isZh ? "间隔小时数 (1-24)" : "Every N hours (1-24)"}
              </label>
              <Input
                size="sm"
                value={routineEveryHours}
                onChange={(e) => setRoutineEveryHours(e.target.value)}
                placeholder="4"
              />
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-foreground">
              {routineKind === "study"
                ? isZh
                  ? "研究主题（必填）"
                  : "Research topic (required)"
                : isZh
                  ? "执行提示词（可选）"
                  : "Prompt (optional)"}
            </label>
            <Textarea
              size="sm"
              rows={3}
              value={routinePrompt}
              onChange={(e) => setRoutinePrompt(e.target.value)}
              placeholder={
                routineKind === "study"
                  ? isZh
                    ? "例如：每天调研 B2B 外贸独立站 SEO 案例与高转化落地页写法，沉淀实操经验"
                    : "e.g. Research B2B SEO case studies and high-converting landing page patterns, then distill practical lessons"
                  : isZh
                    ? "告诉智能体每次触发时要检查或整理什么…"
                    : "Tell the Bot what to check or summarize on each run…"
              }
            />
            {routineKind === "study" ? (
              <p className="text-[11px] leading-relaxed text-foreground-muted">
                {isZh
                  ? "到点让 Bot 在后台自主联网调研并沉淀经验到「学习」经验库，全程只读不改文件或规矩。"
                  : "Runs read-only background research on schedule and distills reusable lessons into the Learning knowledge base without editing files or rules."}
              </p>
            ) : null}
          </div>
        </DialogBody>
        <DialogFooter>
          {editingRoutine ? (
            <Button
              variant="destructive-outline"
              size="sm"
              disabled={routineBusy}
              onClick={() =>
                confirmDelete({
                  title: isZh
                    ? `删除定时任务「${editingRoutine.name}」？`
                    : `Delete the schedule “${editingRoutine.name}”?`,
                  onDelete: handleDeleteRoutine,
                })
              }
              className="mr-auto"
            >
              {isZh ? "删除" : "Delete"}
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setRoutineDialogOpen(false)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={
              routineBusy ||
              !routineName.trim() ||
              (routineKind === "study" && !routinePrompt.trim())
            }
            onClick={() => void handleSaveRoutine()}
          >
            {routineBusy ? <Spinner className="size-3.5" /> : null}
            <span>{isZh ? "保存" : "Save"}</span>
          </Button>
          {confirmDeleteDialog}
        </DialogFooter>
      </Dialog>

      {/* Switch Engine Dialog */}
      {onSwitchRuntime ? (
        <Dialog
          open={switchEngineOpen}
          onOpenChange={setSwitchEngineOpen}
          maxWidth="sm"
          data-testid="bot-drawer-switch-engine-dialog"
        >
          <DialogHeader>
            <DialogTitle>
              {isZh ? "切换运行引擎" : "Switch Engine"}
            </DialogTitle>
            <DialogDescription>
              {isZh
                ? `为 ${agent.name} 选择新的默认编码代理引擎。`
                : `Choose the default coding agent engine for ${agent.name}.`}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <SegmentedControl size="sm" className="w-full">
              {(
                [
                  { id: "claude", label: "Claude Code" },
                  { id: "codex", label: "Codex" },
                  { id: "antigravity", label: "Antigravity" },
                ] as const
              ).map((opt) => (
                <SegmentedControlItem
                  key={opt.id}
                  aria-pressed={targetEngine === opt.id}
                  onClick={() => setTargetEngine(opt.id)}
                  className="flex-1"
                  data-testid={`bot-drawer-engine-option-${opt.id}`}
                >
                  {opt.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground-secondary">
              <Checkbox
                checked={carryContext}
                onCheckedChange={(checked) => setCarryContext(Boolean(checked))}
              />
              <span>
                {isZh
                  ? "延续最近对话上下文"
                  : "Carry recent conversation context"}
              </span>
            </label>
          </DialogBody>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSwitchEngineOpen(false)}
            >
              {isZh ? "取消" : "Cancel"}
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={
                switchingEngine ||
                targetEngine === normalizeBotRuntimeEngine(agent.engine)
              }
              data-testid="bot-drawer-switch-engine-confirm"
              onClick={() => void handleConfirmSwitchEngine()}
            >
              {switchingEngine ? <Spinner className="size-3.5" /> : null}
              <span>{isZh ? "确认切换" : "Switch"}</span>
            </Button>
          </DialogFooter>
        </Dialog>
      ) : null}

      {/* Switch Runtime Mode (PTY <-> Native Structured) Dialog */}
      <BotRuntimeModeSwitchDialog
        open={switchRuntimeModeOpen}
        onOpenChange={(next) => {
          setSwitchRuntimeModeOpen(next);
          if (!next) setRuntimeModeError(null);
        }}
        agentName={agent.name}
        targetMode={targetRuntimeMode}
        carryContext={runtimeModeCarryContext}
        onCarryContextChange={setRuntimeModeCarryContext}
        switching={switchingRuntimeMode}
        error={runtimeModeError}
        isZh={isZh}
        onConfirm={() => void handleConfirmSwitchRuntimeMode()}
      />

      {/* Fresh Restart (Clear Context) Confirmation Dialog */}
      <Dialog
        open={freshRestartConfirmOpen}
        onOpenChange={setFreshRestartConfirmOpen}
        maxWidth="sm"
        data-testid="bot-drawer-restart-fresh-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh ? "清空上下文并在原地重开？" : "Restart fresh and clear context?"}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? `将在同一终端（保留工作目录、运行引擎、人设、记忆、规则与群组身份）下清空 ${agent.name} 的当前会话记录，开启一段全新对话。`
              : `Clears ${agent.name}'s saved conversation session ID and starts a clean conversation in place while keeping its directory, engine, SOUL, memory, rules, and group memberships.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            variant="outline"
            size="sm"
            disabled={restartingMode === "fresh"}
            onClick={() => setFreshRestartConfirmOpen(false)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={restartingMode === "fresh"}
            data-testid="bot-drawer-restart-fresh-confirm"
            onClick={() =>
              void handleRestartBot({ force: false, fresh: true })
            }
          >
            {restartingMode === "fresh" ? <Spinner className="size-3.5" /> : null}
            <span>{isZh ? "确认清空重开" : "Clear & Restart"}</span>
          </Button>
        </DialogFooter>
      </Dialog>

      {/* Archive confirmation dialog */}
      {onArchiveAgent ? (
        <PrecisionAgentArchiveDialog
          open={archiveConfirmOpen}
          onOpenChange={setArchiveConfirmOpen}
          agent={agent}
          onConfirmArchive={async (target, options) => {
            await onArchiveAgent(target, options);
            setArchiveConfirmOpen(false);
            onOpenChange(false);
          }}
        />
      ) : null}
    </>
  );
}
