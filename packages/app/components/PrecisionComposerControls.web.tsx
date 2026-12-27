import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Gauge,
  Minimize2,
  Paperclip,
  Terminal,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import {
  DEFAULT_MODEL_ID,
  formatCompactTokens,
  formatShortModelLabel,
  isDestructiveSlashCommand,
  isModelCompatibleWithEngine,
  resolveEffectiveModelAndEffort,
  type ComposerEngineSpec,
  type SessionUsageSummary,
} from "@/lib/composerEngineControls";
import {
  Badge,
  Button,
  IconButton,
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuTrigger,
  Popover,
  PopoverPopup,
  PopoverTrigger,
  SegmentedControl,
  SegmentedControlItem,
  Sheet,
  SheetPanel,
  SheetPopup,
  SheetTitle,
  UnstyledAction,
} from "@/components/odk-ui";

/** Which tool a conversation that hasn't started will run in. */
export interface ComposerToolChoice {
  value: string;
  options: readonly { id: string; label: string }[];
  onChange: (id: string) => void;
}

export interface PrecisionComposerControlsProps {
  tools?: ComposerToolChoice;
  spec: ComposerEngineSpec;
  isZh: boolean;
  selectedModel?: string;
  selectedEffort?: string;
  pendingModel?: string | null;
  pendingEffort?: string | null;
  queuedNextTurn?: boolean;
  sessionUsage?: SessionUsageSummary | null;
  busy?: boolean;
  disabled?: boolean;
  /** Only the + button: the model is hidden while an empty box takes one row on a phone. */
  compact?: boolean;
  onAttachClick?: () => void;
  onSelectModel: (modelId: string) => void;
  onSelectEffort: (effortId: string) => void;
  onRunSlashCommand: (command: string) => void;
}

export function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(max-width: 639px)").matches
      : false,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 639px)");
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  return isMobile;
}

function UsageRing({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const r = 5.5;
  const c = 2 * Math.PI * r;
  const dashOffset = c * (1 - clamped / 100);
  const strokeClass =
    clamped >= 80
      ? "stroke-danger"
      : clamped >= 60
        ? "stroke-warning"
        : "stroke-foreground-muted";

  return (
    <svg width={15} height={15} viewBox="0 0 16 16" aria-hidden="true">
      <circle
        cx={8}
        cy={8}
        r={r}
        fill="none"
        strokeWidth={1.8}
        className="stroke-border-outline"
      />
      <circle
        cx={8}
        cy={8}
        r={r}
        fill="none"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={dashOffset}
        transform="rotate(-90 8 8)"
        className={strokeClass}
      />
    </svg>
  );
}

function resolveEffectiveContextWindow(
  model: string | null | undefined,
  contextTokens: number | null | undefined,
  reportedWindow: number | null | undefined,
): number | null {
  const tokens =
    typeof contextTokens === "number" && contextTokens > 0 ? contextTokens : 0;
  let window =
    typeof reportedWindow === "number" && reportedWindow > 0
      ? reportedWindow
      : null;

  const lower = (model ?? "").trim().toLowerCase();
  const isKnown1mClaude =
    lower.endsWith("[1m]") ||
    lower.startsWith("claude-opus-5") ||
    lower.startsWith("claude-opus-4-6") ||
    lower.startsWith("claude-opus-4-7") ||
    lower.startsWith("claude-opus-4-8") ||
    lower.startsWith("claude-sonnet-5") ||
    lower.startsWith("claude-sonnet-4-6") ||
    lower.startsWith("claude-fable-5");

  if (isKnown1mClaude && (!window || window < 1_000_000)) {
    window = 1_000_000;
  }
  if (window && tokens > window && lower.startsWith("claude-")) {
    window = 1_000_000;
  }
  return window;
}

function computeUsageMetrics(
  sessionUsage: SessionUsageSummary | null | undefined,
) {
  const effectiveContextTokens =
    typeof sessionUsage?.contextTokens === "number" &&
    Number.isFinite(sessionUsage.contextTokens) &&
    sessionUsage.contextTokens > 0
      ? sessionUsage.contextTokens
      : null;

  const effectiveContextWindow = resolveEffectiveContextWindow(
    sessionUsage?.model,
    effectiveContextTokens,
    sessionUsage?.contextWindow,
  );

  const rawContextPct =
    effectiveContextTokens !== null &&
    effectiveContextWindow !== null &&
    effectiveContextWindow > 0
      ? (effectiveContextTokens / effectiveContextWindow) * 100
      : typeof sessionUsage?.contextPercent === "number" &&
          Number.isFinite(sessionUsage.contextPercent) &&
          effectiveContextTokens !== null
        ? sessionUsage.contextPercent
        : null;

  const contextPct =
    rawContextPct !== null ? Math.max(0, Math.round(rawContextPct)) : null;

  const nonCachedInputTokens = Math.max(0, sessionUsage?.totalInputTokens ?? 0);
  const cacheReadTokens = Math.max(0, sessionUsage?.cacheReadTokens ?? 0);
  const totalInputTokensAll = nonCachedInputTokens + cacheReadTokens;
  const totalOutputTokens = Math.max(0, sessionUsage?.totalOutputTokens ?? 0);
  const hasTokenTotals = totalInputTokensAll > 0 || totalOutputTokens > 0;

  const hasUsageDetails = Boolean(
    contextPct !== null ||
      hasTokenTotals ||
      sessionUsage?.rateLimitPrimaryPercent != null,
  );

  return {
    effectiveContextTokens,
    effectiveContextWindow,
    contextPct,
    cacheReadTokens,
    totalInputTokensAll,
    totalOutputTokens,
    hasTokenTotals,
    hasUsageDetails,
  };
}

function UsageDetailsBody({
  isZh,
  usageModelLabel,
  rawModel,
  sessionUsage,
  metrics,
  supportsCompact,
  onCompact,
}: {
  isZh: boolean;
  usageModelLabel: string;
  rawModel?: string | null;
  sessionUsage?: SessionUsageSummary | null;
  metrics: ReturnType<typeof computeUsageMetrics>;
  supportsCompact: boolean;
  onCompact: () => void;
}) {
  const {
    effectiveContextTokens,
    effectiveContextWindow,
    contextPct,
    cacheReadTokens,
    totalInputTokensAll,
    totalOutputTokens,
    hasTokenTotals,
  } = metrics;

  return (
    <div className="flex flex-col gap-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="shrink-0 whitespace-nowrap text-[13px] font-semibold text-foreground">
          {isZh ? "上下文与用量" : "Context & Usage"}
        </span>
        {usageModelLabel ? (
          <Badge
            variant="secondary"
            size="sm"
            className="max-w-[116px] truncate font-mono text-[11px] font-normal"
            title={rawModel ?? usageModelLabel}
          >
            {usageModelLabel}
          </Badge>
        ) : null}
      </div>

      {contextPct !== null ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 text-[11.5px] text-foreground-secondary">
            <span className="shrink-0">
              {isZh ? "上下文窗口" : "Context window"}
            </span>
            <span className="font-mono tabular-nums text-foreground">
              {formatCompactTokens(effectiveContextTokens)} /{" "}
              {formatCompactTokens(effectiveContextWindow)} ({contextPct}%)
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-hover">
            <div
              className={cn(
                "h-full rounded-full transition-[width]",
                contextPct >= 80
                  ? "bg-danger"
                  : contextPct >= 60
                    ? "bg-warning"
                    : "bg-brand",
              )}
              style={{ width: `${Math.min(contextPct, 100)}%` }}
            />
          </div>
        </div>
      ) : null}

      {hasTokenTotals ? (
        <div className="grid grid-cols-3 divide-x divide-border-outline/70 rounded-lg border border-border-outline/80 bg-surface-subtle/60 py-2">
          <div className="flex flex-col gap-0.5 px-2.5">
            <span className="text-[10.5px] text-foreground-muted">
              {isZh ? "总输入" : "Input"}
            </span>
            <span className="font-mono text-[12px] font-medium tabular-nums text-foreground">
              {formatCompactTokens(totalInputTokensAll)}
            </span>
          </div>
          <div className="flex flex-col gap-0.5 px-2.5">
            <span className="text-[10.5px] text-foreground-muted">
              {isZh ? "缓存" : "Cache"}
            </span>
            <span className="font-mono text-[12px] font-medium tabular-nums text-foreground">
              {formatCompactTokens(cacheReadTokens)}
            </span>
          </div>
          <div className="flex flex-col gap-0.5 px-2.5">
            <span className="text-[10.5px] text-foreground-muted">
              {isZh ? "输出" : "Output"}
            </span>
            <span className="font-mono text-[12px] font-medium tabular-nums text-foreground">
              {formatCompactTokens(totalOutputTokens)}
            </span>
          </div>
        </div>
      ) : null}

      {sessionUsage?.rateLimitPrimaryPercent != null ? (
        <div className="flex flex-col gap-1 border-t border-border-outline/70 pt-2.5 text-[11px] text-foreground-secondary">
          <div className="flex items-center justify-between">
            <span>{isZh ? "5h 额度已用" : "5h quota used"}</span>
            <span className="font-mono tabular-nums text-foreground">
              {Math.round(sessionUsage.rateLimitPrimaryPercent)}%
            </span>
          </div>
          {sessionUsage.rateLimitSecondaryPercent != null ? (
            <div className="flex items-center justify-between">
              <span>{isZh ? "7d 额度已用" : "7d quota used"}</span>
              <span className="font-mono tabular-nums text-foreground">
                {Math.round(sessionUsage.rateLimitSecondaryPercent)}%
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {supportsCompact ? (
        <Button
          variant="outline"
          size="sm"
          className="h-8 w-full justify-center gap-1.5 text-xs"
          onClick={onCompact}
        >
          <Minimize2 size={12} strokeWidth={1.8} />
          <span>
            {isZh ? "一键压缩上下文 (/compact)" : "Compact context (/compact)"}
          </span>
        </Button>
      ) : null}
    </div>
  );
}

export function PrecisionComposerUsageTrigger({
  spec,
  isZh,
  selectedModel,
  pendingModel,
  sessionUsage,
  onRunSlashCommand,
}: {
  spec: ComposerEngineSpec;
  isZh: boolean;
  selectedModel?: string;
  pendingModel?: string | null;
  sessionUsage?: SessionUsageSummary | null;
  onRunSlashCommand: (command: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const metrics = computeUsageMetrics(sessionUsage);
  if (!metrics.hasUsageDetails) return null;

  const resolved = resolveEffectiveModelAndEffort({
    spec,
    liveModel: sessionUsage?.model,
    pendingModel,
    savedModel: selectedModel,
    isZh,
  });
  const usageModelLabel =
    resolved.matchedModel?.shortLabel ||
    formatShortModelLabel(sessionUsage?.model) ||
    resolved.modelDisplay;

  const supportsCompact = spec.slashCommands.some(
    (cmd) => cmd.command === "/compact",
  );
  const pct = metrics.contextPct;
  const isElevated = pct !== null && pct >= 60;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            data-testid="composer-usage-trigger"
            className={cn(
              "h-8 shrink-0 gap-1 px-2 font-mono text-[11.5px] hover:bg-surface-hover/65",
              // On mobile (<sm), keep bar clean when <60% (usage lives inside config Sheet);
              // surface automatically when >=60% as an alert.
              !isElevated && "hidden sm:inline-flex",
              pct !== null && pct >= 80
                ? "text-danger"
                : pct !== null && pct >= 60
                  ? "text-warning"
                  : "text-foreground-muted hover:text-foreground",
            )}
            title={
              pct !== null
                ? isZh
                  ? `上下文已用 ${pct}%（点击查看用量）`
                  : `Context ${pct}% used (click for details)`
                : isZh
                  ? "查看上下文与用量"
                  : "View context & usage"
            }
          />
        }
      >
        {pct !== null ? (
          <>
            <UsageRing percent={Math.min(pct, 100)} />
            {isElevated ? <span className="tabular-nums">{pct}%</span> : null}
          </>
        ) : (
          <Gauge size={14} strokeWidth={1.8} />
        )}
      </PopoverTrigger>
      <PopoverPopup
        side="top"
        align="end"
        sideOffset={8}
        className="w-[276px] p-0 [&_[data-slot=popover-viewport]]:p-3.5 [&_[data-slot=popover-viewport]]:[--viewport-inline-padding:0.875rem]"
      >
        <UsageDetailsBody
          isZh={isZh}
          usageModelLabel={usageModelLabel}
          rawModel={sessionUsage?.model}
          sessionUsage={sessionUsage}
          metrics={metrics}
          supportsCompact={supportsCompact}
          onCompact={() => {
            setOpen(false);
            onRunSlashCommand("/compact");
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

export function PrecisionComposerControls({
  spec,
  isZh,
  selectedModel,
  selectedEffort,
  pendingModel,
  pendingEffort,
  queuedNextTurn = false,
  sessionUsage,
  busy = false,
  disabled,
  compact = false,
  onAttachClick,
  onSelectModel,
  onSelectEffort,
  onRunSlashCommand,
  tools,
}: PrecisionComposerControlsProps) {
  const isMobile = useIsMobileViewport();
  const [configOpen, setConfigOpen] = useState(false);
  const [plusSheetOpen, setPlusSheetOpen] = useState(false);
  const [confirmCommand, setConfirmCommand] = useState<string | null>(null);

  const resolved = resolveEffectiveModelAndEffort({
    spec,
    liveModel: sessionUsage?.model,
    pendingModel,
    savedModel: selectedModel,
    pendingEffort,
    savedEffort: selectedEffort,
    isZh,
  });

  // "Default model" alone: its effort isn't known either
  const showEffort =
    spec.efforts.length > 0 &&
    !(resolved.activeModelId === DEFAULT_MODEL_ID && resolved.effortSource === "none");
  // With a tool to choose, its name says more than "Default model"
  const triggerLabel =
    tools && resolved.activeModelId === DEFAULT_MODEL_ID ? spec.engineLabel : resolved.modelLabel;
  const hasCommands = spec.slashCommands.length > 0;
  const attachLabel = isZh ? "添加图片或文件" : "Attach images or files";
  const commandsLabel = isZh ? "快捷指令" : "Quick commands";

  // What the session runs right now, apart from a switch still waiting for the turn to end
  const current = queuedNextTurn
    ? resolveEffectiveModelAndEffort({
        spec,
        liveModel: sessionUsage?.model,
        savedModel: null,
        isZh,
      })
    : resolved;
  const currentIsLive = current.modelSource === "live";
  const currentEffortKnown = queuedNextTurn
    ? current.effortSource === "live"
    : current.effortSource !== "none";
  const currentSummary = currentEffortKnown
    ? `${current.modelLabel} · ${current.effortDisplay}`
    : current.modelLabel;
  const queuedSummary =
    resolved.effortSource !== "none"
      ? `${resolved.modelLabel} · ${resolved.effortDisplay}`
      : resolved.modelLabel;
  const liveModelId = isModelCompatibleWithEngine(
    spec.engine,
    sessionUsage?.model,
    spec.models,
  )
    ? (sessionUsage?.model ?? "").trim()
    : "";

  const usageMetrics = computeUsageMetrics(sessionUsage);
  const supportsCompact = spec.slashCommands.some(
    (cmd) => cmd.command === "/compact",
  );

  // Reset two-step destructive confirmation whenever menus close
  useEffect(() => {
    if (!plusSheetOpen && !configOpen) {
      setConfirmCommand(null);
    }
  }, [configOpen, plusSheetOpen]);

  const handleSlashTrigger = (command: string, closeAfter: () => void) => {
    if (isDestructiveSlashCommand(command) && confirmCommand !== command) {
      setConfirmCommand(command);
      return;
    }
    setConfirmCommand(null);
    closeAfter();
    onRunSlashCommand(command);
  };

  const configContent = (
    <div className="flex flex-col gap-3.5">
      {/* What this conversation runs right now */}
      {currentIsLive ? (
        <div
          data-testid="composer-current-model"
          className="flex flex-col gap-0.5 rounded-lg border border-border-outline/80 bg-surface-subtle/60 px-2.5 py-2"
        >
          <div className="flex items-baseline justify-between gap-2">
            <span className="shrink-0 text-[10.5px] text-foreground-muted">
              {isZh ? "当前使用" : "In use"}
            </span>
            <span className="truncate text-xs font-semibold text-foreground">
              {currentSummary}
            </span>
          </div>
          {liveModelId ? (
            <span className="truncate text-right font-mono text-[10.5px] text-foreground-muted">
              {liveModelId}
            </span>
          ) : null}
        </div>
      ) : null}

      {tools && tools.options.length > 1 ? (
        <SegmentedControl size="sm" className="w-full" aria-label={isZh ? "工具" : "Tool"}>
          {tools.options.map((tool) => (
            <SegmentedControlItem
              key={tool.id}
              aria-pressed={tool.id === tools.value}
              data-testid={`composer-tool-${tool.id}`}
              onClick={() => tools.onChange(tool.id)}
              className={cn(
                "flex-1 justify-center px-1.5",
                isMobile ? "min-h-[36px] text-xs" : "text-[11.5px]",
              )}
            >
              {tool.label}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      ) : null}

      {/* Model list */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11.5px] font-semibold text-foreground-secondary">
            {tools
              ? isZh
                ? "模型"
                : "Model"
              : isZh
                ? `${spec.engineLabel} · 模型`
                : `${spec.engineLabel} · Model`}
          </span>
          {queuedNextTurn ? (
            <Badge
              variant="secondary"
              size="sm"
              className="border-warning/30 bg-warning/10 text-[10.5px] text-warning"
            >
              {isZh ? "下轮生效" : "Next turn"}
            </Badge>
          ) : resolved.modelSource === "live" ? (
            <span className="text-[10.5px] text-foreground-muted">
              {isZh ? "实时同步" : "Live"}
            </span>
          ) : null}
        </div>
        <div className="flex flex-col gap-0.5">
          {spec.models.map((item) => {
            const isSelected = item.id === resolved.activeModelId;
            return (
              <UnstyledAction
                key={item.id}
                onClick={() => {
                  onSelectModel(item.id);
                  if (!isMobile) setConfigOpen(false);
                }}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
                  isMobile ? "min-h-[38px] text-[13.5px]" : "min-h-[32px] text-xs",
                  isSelected
                    ? "bg-accent/80 font-medium text-foreground"
                    : "text-foreground-secondary hover:bg-surface-hover/70 hover:text-foreground",
                )}
              >
                <span className="truncate">{item.label}</span>
                {isSelected ? (
                  <Check size={14} strokeWidth={2.2} className="shrink-0 text-brand" />
                ) : null}
              </UnstyledAction>
            );
          })}
        </div>
      </div>

      {/* Reasoning effort segmented control */}
      {spec.efforts.length > 0 ? (
        <div className="flex flex-col gap-1.5 border-t border-border-outline/70 pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-semibold text-foreground-secondary">
              {isZh ? "思考强度" : "Reasoning Effort"}
            </span>
            {resolved.effortSource === "default" ? (
              <span className="text-[10.5px] text-foreground-muted">
                {isZh ? "模型默认" : "Default"}
              </span>
            ) : null}
          </div>
          <SegmentedControl size="sm" className="w-full">
            {spec.efforts.map((item) => (
              <SegmentedControlItem
                key={item.id}
                aria-pressed={item.id === resolved.activeEffortId}
                onClick={() => onSelectEffort(item.id)}
                className={cn(
                  "flex-1 justify-center px-1.5",
                  isMobile ? "min-h-[36px] text-xs" : "text-[11.5px]",
                )}
              >
                {item.shortLabel}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>
      ) : null}

      {queuedNextTurn ? (
        <p
          data-testid="composer-queued-switch"
          className="m-0 text-[11px] leading-relaxed text-warning"
        >
          {isZh
            ? `已选 ${queuedSummary}，本轮回复结束后自动切换。${
                currentIsLive ? `这一轮仍在用 ${currentSummary}。` : ""
              }`
            : `${queuedSummary} is selected and applies when this turn ends.${
                currentIsLive ? ` This turn still runs on ${currentSummary}.` : ""
              }`}
        </p>
      ) : busy ? (
        <p className="m-0 text-[11px] leading-relaxed text-foreground-muted">
          {isZh
            ? "正在回复。现在改模型或思考强度，要等本轮结束后才生效。"
            : "The agent is replying. A model or effort change applies when this turn ends."}
        </p>
      ) : null}

      {/* On mobile, include Context & Usage right inside the unified config Sheet */}
      {isMobile && usageMetrics.hasUsageDetails ? (
        <div className="border-t border-border-outline/70 pt-3">
          <UsageDetailsBody
            isZh={isZh}
            usageModelLabel={resolved.modelDisplay}
            rawModel={sessionUsage?.model}
            sessionUsage={sessionUsage}
            metrics={usageMetrics}
            supportsCompact={supportsCompact}
            onCompact={() => {
              setConfigOpen(false);
              onRunSlashCommand("/compact");
            }}
          />
        </div>
      ) : null}
    </div>
  );

  return (
    <div className="inline-flex min-w-0 items-center gap-0.5 sm:gap-1">
      {/* Direct 1-tap attachment button (always visible, including compact mobile pill) */}
      {onAttachClick ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={disabled}
          data-testid="coss-composer-attach-btn"
          className={cn(
            "shrink-0 rounded-full text-foreground-muted hover:bg-surface-hover/70 hover:text-foreground",
            isMobile ? "size-9" : "size-8",
          )}
          onClick={onAttachClick}
          aria-label={attachLabel}
          title={attachLabel}
        >
          <Paperclip size={isMobile ? 18 : 15} strokeWidth={1.8} />
        </Button>
      ) : null}

      {/* Quick slash commands trigger (separate from direct attachment button) */}
      {hasCommands ? (
        isMobile ? (
          <>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              disabled={disabled}
              hidden={compact && Boolean(onAttachClick)}
              data-testid="coss-composer-commands-btn"
              className="size-8 shrink-0 rounded-full text-foreground-muted hover:bg-surface-hover/70 hover:text-foreground"
              onClick={() => setPlusSheetOpen(true)}
              aria-label={commandsLabel}
              title={commandsLabel}
            >
              <Terminal size={16} strokeWidth={1.8} />
            </Button>
            <Sheet open={plusSheetOpen} onOpenChange={setPlusSheetOpen}>
              <SheetPopup
                side="bottom"
                showCloseButton={false}
                initialFocus={false}
                className="rounded-t-2xl bg-background-secondary p-0"
              >
                <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border-outline/90" />
                <div className="flex h-11 shrink-0 items-center justify-between gap-2 px-4">
                  <SheetTitle className="font-sans text-[14px] font-semibold text-foreground">
                    {commandsLabel}
                  </SheetTitle>
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    onClick={() => setPlusSheetOpen(false)}
                    aria-label={isZh ? "关闭" : "Close"}
                  >
                    <X size={15} strokeWidth={1.8} />
                  </IconButton>
                </div>
                <SheetPanel className="flex flex-col gap-3 rounded-t-xl border-t border-border-outline bg-surface px-3.5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                  <div className="flex flex-col gap-1">
                    {spec.slashCommands.map((cmd) => {
                      const isDestructive = isDestructiveSlashCommand(cmd.command);
                      const isConfirming = confirmCommand === cmd.command;
                      return (
                        <UnstyledAction
                          key={cmd.id}
                          onClick={() =>
                            handleSlashTrigger(cmd.command, () =>
                              setPlusSheetOpen(false),
                            )
                          }
                          className={cn(
                            "flex min-h-[48px] w-full items-center justify-between gap-2 rounded-xl px-3 text-left transition-colors",
                            isConfirming
                              ? "border border-danger/40 bg-danger/10"
                              : "hover:bg-surface-hover active:bg-surface-hover",
                          )}
                        >
                          <div className="flex min-w-0 flex-col gap-0.5 py-1.5">
                            <div className="flex items-center gap-2">
                              <span
                                className={cn(
                                  "font-mono text-xs font-semibold",
                                  isDestructive ? "text-danger" : "text-foreground",
                                )}
                              >
                                {cmd.command}
                              </span>
                              <span className="text-xs text-foreground-secondary">
                                {isConfirming
                                  ? isZh
                                    ? "再次点击确认执行"
                                    : "Tap again to confirm"
                                  : isZh
                                    ? cmd.labelZh
                                    : cmd.labelEn}
                              </span>
                            </div>
                            <span className="text-[11px] text-foreground-muted">
                              {isZh ? cmd.descZh : cmd.descEn}
                            </span>
                          </div>
                          {isConfirming ? (
                            <AlertTriangle size={15} className="shrink-0 text-danger" />
                          ) : null}
                        </UnstyledAction>
                      );
                    })}
                  </div>
                </SheetPanel>
              </SheetPopup>
            </Sheet>
          </>
        ) : (
          <Menu onOpenChange={(open) => !open && setConfirmCommand(null)}>
            <MenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={disabled}
                  data-testid="coss-composer-commands-btn"
                  className="size-8 shrink-0 rounded-full text-foreground-muted hover:bg-surface-hover/70 hover:text-foreground"
                  aria-label={commandsLabel}
                  title={
                    isZh
                      ? "快捷指令（也可在输入框输入 /）"
                      : "Quick commands (or type /)"
                  }
                />
              }
            >
              <Terminal size={15} strokeWidth={1.8} />
            </MenuTrigger>
            <MenuPopup align="start" side="top" sideOffset={6} className="min-w-[240px]">
              <MenuGroup>
                <MenuGroupLabel className="flex items-center gap-1.5">
                  <Terminal size={11} />
                  <span>{isZh ? "快捷指令（输入 / 也可呼出）" : "Quick Commands (or type /)"}</span>
                </MenuGroupLabel>
                {spec.slashCommands.map((cmd) => {
                  const isDestructive = isDestructiveSlashCommand(cmd.command);
                  const isConfirming = confirmCommand === cmd.command;
                  return (
                    <MenuItem
                      key={cmd.id}
                      closeOnClick={!isDestructive || isConfirming}
                      onClick={() => handleSlashTrigger(cmd.command, () => {})}
                      className={cn(isConfirming && "bg-danger/10 text-danger")}
                    >
                      <div className="flex min-w-0 flex-col gap-0.5 py-0.5">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              "font-mono text-xs font-semibold",
                              isDestructive ? "text-danger" : "text-foreground",
                            )}
                          >
                            {cmd.command}
                          </span>
                          <span className="text-xs text-foreground-secondary">
                            {isConfirming
                              ? isZh
                                ? "再次点击确认"
                                : "Click again to confirm"
                              : isZh
                                ? cmd.labelZh
                                : cmd.labelEn}
                          </span>
                        </div>
                        <span className="text-[11px] text-foreground-muted">
                          {isZh ? cmd.descZh : cmd.descEn}
                        </span>
                      </div>
                    </MenuItem>
                  );
                })}
              </MenuGroup>
            </MenuPopup>
          </Menu>
        )
      ) : null}

      {/* Unified Model · Effort selector (clean text pill -> Desktop Popover / Mobile Sheet) */}
      {isMobile ? (
        <>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled}
            data-testid="composer-model-trigger"
            hidden={compact}
            className="h-9 min-w-0 shrink max-w-[240px] gap-1 overflow-hidden rounded-full px-2.5 text-[12.5px] hover:bg-surface-hover/70"
            onClick={() => setConfigOpen(true)}
            title={
              isZh
                ? `配置 ${spec.engineLabel} 模型与思考强度`
                : `Configure ${spec.engineLabel} model & effort`
            }
          >
            {queuedNextTurn ? (
              <span className="size-1.5 shrink-0 rounded-full bg-warning" />
            ) : null}
            <span className="truncate font-medium text-foreground">
              {triggerLabel}
            </span>
            {showEffort ? (
              <>
                <span className="text-foreground-muted/60">·</span>
                <span className="shrink-0 font-normal text-foreground-muted">
                  {resolved.effortDisplay}
                </span>
              </>
            ) : null}
            {queuedNextTurn ? (
              <span
                data-testid="composer-queued-chip"
                className="shrink-0 font-normal text-warning"
              >
                {isZh ? "下轮生效" : "next turn"}
              </span>
            ) : null}
            <ChevronDown
              size={12}
              strokeWidth={1.9}
              className="shrink-0 text-foreground-muted/75"
            />
          </Button>
          <Sheet open={configOpen} onOpenChange={setConfigOpen}>
            <SheetPopup
              side="bottom"
              showCloseButton={false}
              initialFocus={false}
              className="rounded-t-2xl bg-background-secondary p-0"
            >
              <div className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-border-outline/90" />
              <div className="flex h-11 shrink-0 items-center justify-between gap-2 px-4">
                <SheetTitle className="font-sans text-[14px] font-semibold text-foreground">
                  {isZh ? "模型与思考强度" : "Model & Reasoning"}
                </SheetTitle>
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setConfigOpen(false)}
                  aria-label={isZh ? "关闭" : "Close"}
                >
                  <X size={15} strokeWidth={1.8} />
                </IconButton>
              </div>
              <SheetPanel className="rounded-t-xl border-t border-border-outline bg-surface px-4 pt-3.5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                {configContent}
              </SheetPanel>
            </SheetPopup>
          </Sheet>
        </>
      ) : (
        <Popover open={configOpen} onOpenChange={setConfigOpen}>
          <PopoverTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={disabled}
                data-testid="composer-model-trigger"
                className="h-8 min-w-0 shrink max-w-[280px] gap-1 overflow-hidden rounded-lg px-2 text-xs sm:text-[length:var(--odk-text-sub)] hover:bg-surface-hover/70"
                title={
                  isZh
                    ? `配置 ${spec.engineLabel} 模型与思考强度`
                    : `Configure ${spec.engineLabel} model & effort`
                }
              />
            }
          >
            {queuedNextTurn ? (
              <span className="size-1.5 shrink-0 rounded-full bg-warning" />
            ) : null}
            <span className="truncate font-medium text-foreground">
              {triggerLabel}
            </span>
            {showEffort ? (
              <>
                <span className="text-foreground-muted/60">·</span>
                <span className="shrink-0 font-normal text-foreground-muted">
                  {resolved.effortDisplay}
                </span>
              </>
            ) : null}
            {queuedNextTurn ? (
              <span
                data-testid="composer-queued-chip"
                className="shrink-0 font-normal text-warning"
              >
                {isZh ? "下轮生效" : "next turn"}
              </span>
            ) : null}
            <ChevronDown
              size={11}
              strokeWidth={1.9}
              className="shrink-0 text-foreground-muted/75"
            />
          </PopoverTrigger>
          <PopoverPopup
            side="top"
            align="start"
            sideOffset={8}
            className="w-[292px] p-0 [&_[data-slot=popover-viewport]]:p-3.5 [&_[data-slot=popover-viewport]]:[--viewport-inline-padding:0.875rem]"
          >
            {configContent}
          </PopoverPopup>
        </Popover>
      )}
    </div>
  );
}
