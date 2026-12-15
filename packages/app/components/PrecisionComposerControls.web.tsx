import React from "react";
import {
  ChevronDown,
  Gauge,
  Minimize2,
  Slash,
  Sparkles,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/cn";
import {
  formatCompactTokens,
  formatShortModelLabel,
  type ComposerEngineSpec,
  type SessionUsageSummary,
} from "@/lib/composerEngineControls";
import {
  Badge,
  Button,
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from "@/components/odk-ui";

export interface PrecisionComposerControlsProps {
  spec: ComposerEngineSpec;
  isZh: boolean;
  selectedModel?: string;
  selectedEffort?: string;
  sessionUsage?: SessionUsageSummary | null;
  busy?: boolean;
  disabled?: boolean;
  onSelectModel: (modelId: string) => void;
  onSelectEffort: (effortId: string) => void;
  onRunSlashCommand: (command: string) => void;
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
    <svg width={14} height={14} viewBox="0 0 16 16" aria-hidden="true">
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
  const tokens = typeof contextTokens === "number" && contextTokens > 0 ? contextTokens : 0;
  let window =
    typeof reportedWindow === "number" && reportedWindow > 0 ? reportedWindow : null;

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

export function PrecisionComposerControls({
  spec,
  isZh,
  selectedModel,
  selectedEffort,
  sessionUsage,
  busy = false,
  disabled,
  onSelectModel,
  onSelectEffort,
  onRunSlashCommand,
}: PrecisionComposerControlsProps) {
  const inferredLiveModelId = (() => {
    const raw = (sessionUsage?.model ?? "").toLowerCase();
    if (!raw) return "";
    const exact = spec.models.find((m) => m.id.toLowerCase() === raw);
    if (exact) return exact.id;
    const partial = spec.models.find(
      (m) => m.id !== "default" && raw.includes(m.id.toLowerCase()),
    );
    return partial?.id ?? "";
  })();
  const activeModelId = selectedModel || inferredLiveModelId;
  const activeEffortId = selectedEffort || "";
  const switchDisabled = Boolean(disabled || busy);

  const matchedModel = spec.models.find((m) => m.id === activeModelId);
  const modelDisplay =
    matchedModel?.shortLabel ||
    formatShortModelLabel(sessionUsage?.model) ||
    formatShortModelLabel(activeModelId) ||
    (isZh ? "模型" : "Model");

  const matchedEffort = spec.efforts.find((e) => e.id === activeEffortId);
  const effortDisplay =
    matchedEffort?.shortLabel || (isZh ? "强度" : "Effort");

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

  const supportsCompact = spec.slashCommands.some((cmd) => cmd.command === "/compact");

  const nonCachedInputTokens = Math.max(0, sessionUsage?.totalInputTokens ?? 0);
  const cacheReadTokens = Math.max(0, sessionUsage?.cacheReadTokens ?? 0);
  const totalInputTokensAll = nonCachedInputTokens + cacheReadTokens;
  const totalOutputTokens = Math.max(0, sessionUsage?.totalOutputTokens ?? 0);
  const hasTokenTotals = totalInputTokensAll > 0 || totalOutputTokens > 0;
  const usageModelLabel =
    matchedModel?.shortLabel ||
    formatShortModelLabel(sessionUsage?.model) ||
    "";

  const hasUsageDetails = Boolean(
    contextPct !== null ||
      hasTokenTotals ||
      sessionUsage?.rateLimitPrimaryPercent != null,
  );

  return (
    <div className="inline-flex min-w-0 items-center gap-1">
      {/* Model selector */}
      <Menu>
        <MenuTrigger
          render={
            <Button
              variant="ghost"
              size="sm"
              disabled={switchDisabled}
              data-testid="composer-model-trigger"
              className="h-[28px] max-w-[120px] gap-1 px-2 text-xs text-foreground-muted hover:bg-surface-hover/65 hover:text-foreground disabled:opacity-50"
              title={
                busy
                  ? isZh
                    ? "当前正在回复，完成后可切换模型"
                    : "Wait for reply to finish before switching model"
                  : isZh
                    ? `切换 ${spec.engineLabel} 模型`
                    : `Switch ${spec.engineLabel} model`
              }
            />
          }
        >
          <Sparkles size={12} strokeWidth={1.8} className="shrink-0" />
          <span className="truncate">{modelDisplay}</span>
          <ChevronDown size={11} strokeWidth={1.8} className="shrink-0 opacity-65" />
        </MenuTrigger>
        <MenuPopup align="start" side="top" sideOffset={6} className="min-w-[186px]">
          <MenuGroup>
            <MenuGroupLabel>
              {isZh
                ? `${spec.engineLabel} · 切换模型`
                : `${spec.engineLabel} · Model`}
            </MenuGroupLabel>
            <MenuRadioGroup
              value={activeModelId}
              onValueChange={(next) => {
                if (typeof next === "string" && next) {
                  onSelectModel(next);
                }
              }}
            >
              {spec.models.map((item) => (
                <MenuRadioItem key={item.id} value={item.id}>
                  <span className="text-xs font-medium">{item.label}</span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
        </MenuPopup>
      </Menu>

      {/* Effort selector */}
      {spec.efforts.length > 0 ? (
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                disabled={switchDisabled}
                data-testid="composer-effort-trigger"
                className="h-[28px] gap-1 px-2 text-xs text-foreground-muted hover:bg-surface-hover/65 hover:text-foreground disabled:opacity-50"
                title={
                  busy
                    ? isZh
                      ? "当前正在回复，完成后可调整强度"
                      : "Wait for reply to finish before changing effort"
                    : isZh
                      ? `调整 ${spec.engineLabel} 思考强度`
                      : `Adjust ${spec.engineLabel} reasoning effort`
                }
              />
            }
          >
            <Zap size={12} strokeWidth={1.8} className="shrink-0" />
            <span>{effortDisplay}</span>
            <ChevronDown size={11} strokeWidth={1.8} className="shrink-0 opacity-65" />
          </MenuTrigger>
          <MenuPopup align="start" side="top" sideOffset={6} className="min-w-[168px]">
            <MenuGroup>
              <MenuGroupLabel>
                {isZh
                  ? `${spec.engineLabel} · 思考强度`
                  : `${spec.engineLabel} · Effort`}
              </MenuGroupLabel>
              <MenuRadioGroup
                value={activeEffortId}
                onValueChange={(next) => {
                  if (typeof next === "string" && next) {
                    onSelectEffort(next);
                  }
                }}
              >
                {spec.efforts.map((item) => (
                  <MenuRadioItem key={item.id} value={item.id}>
                    <span className="text-xs font-medium">{item.label}</span>
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuGroup>
          </MenuPopup>
        </Menu>
      ) : null}

      {/* Slash commands menu */}
      {spec.slashCommands.length > 0 ? (
        <Menu>
          <MenuTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                disabled={disabled}
                data-testid="composer-slash-trigger"
                className="h-[28px] gap-1 px-2 text-xs text-foreground-muted hover:bg-surface-hover/65 hover:text-foreground"
                title={isZh ? "快捷指令" : "Quick commands"}
              />
            }
          >
            <Slash size={12} strokeWidth={1.9} className="shrink-0" />
            <span className="hidden sm:inline">{isZh ? "指令" : "Cmd"}</span>
          </MenuTrigger>
          <MenuPopup align="start" side="top" sideOffset={6} className="min-w-[230px]">
            <MenuGroup>
              <MenuGroupLabel>
                {isZh ? "快捷指令" : "Quick Commands"}
              </MenuGroupLabel>
              {spec.slashCommands.map((cmd) => (
                <MenuItem
                  key={cmd.id}
                  onClick={() => onRunSlashCommand(cmd.command)}
                >
                  <div className="flex min-w-0 flex-col gap-0.5 py-0.5">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-foreground">
                        {cmd.command}
                      </span>
                      <span className="text-xs text-foreground-secondary">
                        {isZh ? cmd.labelZh : cmd.labelEn}
                      </span>
                    </div>
                    <span className="text-[11px] text-foreground-muted">
                      {isZh ? cmd.descZh : cmd.descEn}
                    </span>
                  </div>
                </MenuItem>
              ))}
            </MenuGroup>
          </MenuPopup>
        </Menu>
      ) : null}

      {/* Live Context & Usage Ring Popover */}
      {hasUsageDetails ? (
        <Popover>
          <PopoverTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                data-testid="composer-usage-trigger"
                className={cn(
                  "h-[28px] gap-1 px-2 font-mono text-[11.5px] hover:bg-surface-hover/65",
                  contextPct !== null && contextPct >= 80
                    ? "text-danger"
                    : contextPct !== null && contextPct >= 60
                      ? "text-warning"
                      : "text-foreground-muted hover:text-foreground",
                )}
                title={isZh ? "查看上下文与用量" : "View context & usage"}
              />
            }
          >
            {contextPct !== null ? (
              <>
                <UsageRing percent={Math.min(contextPct, 100)} />
                <span className="tabular-nums">{contextPct}%</span>
              </>
            ) : (
              <>
                <Gauge size={13} strokeWidth={1.8} />
                <span className="tabular-nums">
                  {formatCompactTokens(totalInputTokensAll)}
                </span>
              </>
            )}
          </PopoverTrigger>
          <PopoverPopup
            side="top"
            align="end"
            sideOffset={8}
            className="w-[276px] p-0 [&_[data-slot=popover-viewport]]:p-3.5 [&_[data-slot=popover-viewport]]:[--viewport-inline-padding:0.875rem]"
          >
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
                    title={sessionUsage?.model ?? usageModelLabel}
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
                  className="h-7 w-full justify-center gap-1.5 text-xs"
                  onClick={() => onRunSlashCommand("/compact")}
                >
                  <Minimize2 size={12} strokeWidth={1.8} />
                  <span>{isZh ? "一键压缩上下文 (/compact)" : "Compact context (/compact)"}</span>
                </Button>
              ) : null}
            </div>
          </PopoverPopup>
        </Popover>
      ) : null}
    </div>
  );
}
