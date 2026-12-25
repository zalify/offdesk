import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Brain, Check, RotateCcw, Save } from "lucide-react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  DEFAULT_SECOND_BRAIN_CONFIG,
  formatConsultEngineLabel,
  formatPreferredSpec,
  getConsultConfig,
  isConsultNotSupportedError,
  parsePreferredSpec,
  updateConsultConfig,
  type ConsultEffort,
  type ConsultMode,
  type SecondBrainConfig,
} from "@/lib/consultApi";
import {
  Badge,
  Button,
  Input,
  NoticeBanner,
  SectionCard,
  SegmentedControl,
  SegmentedControlItem,
  Spinner,
  StatusDot,
  Switch,
  type StatusDotTone,
} from "@/components/odk-ui";

export interface SecondBrainSettingsCardProps {
  isZh?: boolean;
  botId?: string | null;
  className?: string;
}

export interface SecondBrainFormState {
  mode: ConsultMode;
  effort: ConsultEffort;
  preferredText: string;
  allowFallback: boolean;
  maxPerTaskText: string;
  dailyLimitText: string;
}

export const CONSULT_MODE_OPTIONS: readonly {
  value: ConsultMode;
  labelZh: string;
  labelEn: string;
}[] = [
  { value: "auto", labelZh: "自动", labelEn: "Auto" },
  { value: "manual", labelZh: "仅手动", labelEn: "Manual" },
  { value: "off", labelZh: "关闭", labelEn: "Off" },
];

export const CONSULT_EFFORT_OPTIONS: readonly {
  value: ConsultEffort;
  labelZh: string;
  labelEn: string;
}[] = [
  { value: "high", labelZh: "High（推荐）", labelEn: "High (Rec.)" },
  { value: "xhigh", labelZh: "XHigh", labelEn: "XHigh" },
  { value: "medium", labelZh: "Medium", labelEn: "Medium" },
];

function clampNonNegativeInt(
  raw: string,
  fallback: number,
  max: number,
): number {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, Math.min(max, Math.floor(parsed)));
}

export function secondBrainConfigToFormState(
  config: SecondBrainConfig,
): SecondBrainFormState {
  return {
    mode: config.mode,
    effort: config.effort,
    preferredText: formatPreferredSpec(config.preferred),
    allowFallback: config.allow_fallback,
    maxPerTaskText: String(config.max_per_task),
    dailyLimitText: String(config.daily_limit),
  };
}

export function buildSecondBrainConfigFromForm(
  form: SecondBrainFormState,
  fallback: SecondBrainConfig = DEFAULT_SECOND_BRAIN_CONFIG,
): SecondBrainConfig {
  return {
    mode: form.mode,
    effort: form.effort,
    preferred: parsePreferredSpec(form.preferredText),
    allow_fallback: form.allowFallback,
    max_per_task: clampNonNegativeInt(
      form.maxPerTaskText,
      fallback.max_per_task,
      20,
    ),
    daily_limit: clampNonNegativeInt(
      form.dailyLimitText,
      fallback.daily_limit,
      500,
    ),
  };
}

export function isSecondBrainFormDirty(
  form: SecondBrainFormState,
  saved: SecondBrainConfig,
): boolean {
  const next = buildSecondBrainConfigFromForm(form, saved);
  if (
    next.mode !== saved.mode ||
    next.effort !== saved.effort ||
    next.allow_fallback !== saved.allow_fallback ||
    next.max_per_task !== saved.max_per_task ||
    next.daily_limit !== saved.daily_limit
  ) {
    return true;
  }
  return (
    formatPreferredSpec(next.preferred) !== formatPreferredSpec(saved.preferred)
  );
}

export function SecondBrainSettingsCard({
  isZh: isZhProp,
  botId = null,
  className,
}: SecondBrainSettingsCardProps) {
  const { locale } = useI18n();
  const isZh = isZhProp ?? locale === "zh-CN";

  const [loading, setLoading] = useState(true);
  const [unsupported, setUnsupported] = useState(false);
  const [savedConfig, setSavedConfig] = useState<SecondBrainConfig>(
    DEFAULT_SECOND_BRAIN_CONFIG,
  );
  const [form, setForm] = useState<SecondBrainFormState>(() =>
    secondBrainConfigToFormState(DEFAULT_SECOND_BRAIN_CONFIG),
  );
  const [todayUsed, setTodayUsed] = useState<number>(0);
  const [dailyLimit, setDailyLimit] = useState<number>(
    DEFAULT_SECOND_BRAIN_CONFIG.daily_limit,
  );
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setUnsupported(false);
    setErrorText(null);
    setSavedNotice(false);

    void getConsultConfig(botId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const nextConfig = res.config ?? DEFAULT_SECOND_BRAIN_CONFIG;
        setSavedConfig(nextConfig);
        setForm(secondBrainConfigToFormState(nextConfig));
        setTodayUsed(
          typeof res.today_used === "number" && Number.isFinite(res.today_used)
            ? res.today_used
            : 0,
        );
        setDailyLimit(
          typeof res.daily_limit === "number" &&
            Number.isFinite(res.daily_limit)
            ? res.daily_limit
            : nextConfig.daily_limit,
        );
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        if (isConsultNotSupportedError(err)) {
          setUnsupported(true);
        } else {
          setErrorText(
            err instanceof Error
              ? err.message
              : isZh
                ? "加载第二大脑配置失败"
                : "Failed to load Second Brain settings",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [botId, isZh]);

  const dirty = useMemo(
    () => isSecondBrainFormDirty(form, savedConfig),
    [form, savedConfig],
  );

  const parsedPreferred = useMemo(
    () => parsePreferredSpec(form.preferredText),
    [form.preferredText],
  );

  const handleSave = useCallback(async () => {
    if (saving || unsupported) return;
    setSaving(true);
    setErrorText(null);
    setSavedNotice(false);
    try {
      const payload = buildSecondBrainConfigFromForm(form, savedConfig);
      const res = await updateConsultConfig(payload, botId);
      const nextConfig = res.config ?? payload;
      setSavedConfig(nextConfig);
      setForm(secondBrainConfigToFormState(nextConfig));
      if (typeof res.today_used === "number") setTodayUsed(res.today_used);
      if (typeof res.daily_limit === "number") setDailyLimit(res.daily_limit);
      else setDailyLimit(nextConfig.daily_limit);
      setSavedNotice(true);
    } catch (err) {
      if (isConsultNotSupportedError(err)) {
        setUnsupported(true);
      } else {
        setErrorText(
          err instanceof Error
            ? err.message
            : isZh
              ? "保存配置失败，请重试"
              : "Failed to save settings",
        );
      }
    } finally {
      setSaving(false);
    }
  }, [botId, form, isZh, savedConfig, saving, unsupported]);

  const handleReset = useCallback(() => {
    setForm(secondBrainConfigToFormState(savedConfig));
    setErrorText(null);
    setSavedNotice(false);
  }, [savedConfig]);

  const usageTone: StatusDotTone =
    form.mode === "off"
      ? "idle"
      : dailyLimit > 0 && todayUsed >= dailyLimit
        ? "wa"
        : "ok";

  const footerNode = unsupported ? null : errorText ? (
    <span role="alert" className="text-xs text-danger">
      {errorText}
    </span>
  ) : savedNotice && !dirty ? (
    <span
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-1 text-xs text-success"
    >
      <Check size={13} strokeWidth={2.2} aria-hidden="true" />
      <span>{isZh ? "配置已保存" : "Settings saved"}</span>
    </span>
  ) : dirty ? (
    <span className="text-xs text-foreground-muted">
      {isZh ? "有未保存的更改" : "Unsaved changes"}
    </span>
  ) : null;

  return (
    <SectionCard
      role="region"
      data-testid="second-brain-settings-card"
      aria-label={isZh ? "第二大脑" : "Second Brain"}
      className={cn("text-foreground", className)}
      title={isZh ? "第二大脑（联合思考）" : "Second Brain"}
      description={
        isZh
          ? "遇到架构取舍、棘手排查或高风险改动时，邀请另一家异构强模型一起审视盲点。"
          : "Consult a second heterogeneous model on complex architecture decisions, tough debugging, or risky changes."
      }
      icon={
        <Brain
          size={15}
          strokeWidth={1.8}
          aria-hidden="true"
          className="shrink-0 text-foreground-secondary"
        />
      }
      action={
        !unsupported ? (
          <Badge
            variant="outline"
            data-testid="second-brain-usage-badge"
            className="h-6 shrink-0 rounded-full px-2.5 text-[11.5px]"
          >
            <StatusDot tone={usageTone} />
            <span className="font-mono tabular-nums">
              {isZh
                ? `今日已用 ${todayUsed} / ${dailyLimit}`
                : `Today ${todayUsed} / ${dailyLimit}`}
            </span>
          </Badge>
        ) : null
      }
      footer={footerNode}
      actions={
        !unsupported ? (
          <>
            {dirty ? (
              <Button
                variant="outline"
                size="sm"
                disabled={saving}
                onClick={handleReset}
                data-testid="second-brain-reset-btn"
              >
                <RotateCcw size={13} strokeWidth={1.8} aria-hidden="true" />
                <span>{isZh ? "撤销" : "Reset"}</span>
              </Button>
            ) : null}
            <Button
              variant="primary"
              size="sm"
              disabled={saving || loading || !dirty}
              onClick={() => void handleSave()}
              data-testid="second-brain-save-btn"
            >
              {saving ? (
                <Spinner className="size-3.5" />
              ) : (
                <Save size={13} strokeWidth={1.8} aria-hidden="true" />
              )}
              <span>
                {saving
                  ? isZh
                    ? "保存中…"
                    : "Saving…"
                  : isZh
                    ? "保存配置"
                    : "Save"}
              </span>
            </Button>
          </>
        ) : null
      }
      panelClassName="gap-4"
    >
      {loading ? (
        <div
          data-testid="second-brain-loading"
          className="flex items-center gap-2 py-2 text-xs text-foreground-muted"
        >
          <Spinner className="size-3.5" />
          <span>{isZh ? "正在读取第二大脑配置…" : "Loading Second Brain config…"}</span>
        </div>
      ) : unsupported ? (
        <NoticeBanner
          tone="neutral"
          data-testid="second-brain-unsupported-banner"
          icon={
            <Brain
              size={15}
              strokeWidth={1.8}
              aria-hidden="true"
              className="text-foreground-muted"
            />
          }
          title={
            isZh
              ? "当前 Hub 版本暂不支持第二大脑"
              : "Second Brain is not available on this Hub yet"
          }
          description={
            isZh
              ? "升级 Hub 到最新版本后即可在此配置联合思考模式与推理强度。"
              : "Upgrade your Hub to the latest version to configure heterogeneous second-brain consults."
          }
        />
      ) : (
        <>
          {/* Mode selector */}
          <div className="flex flex-col gap-2">
            <span
              id="second-brain-mode-label"
              className="font-sans text-xs font-semibold tracking-wide text-foreground-secondary"
            >
              {isZh ? "工作模式" : "Mode"}
            </span>
            <SegmentedControl
              role="radiogroup"
              aria-labelledby="second-brain-mode-label"
              className="grid w-full grid-cols-3"
            >
              {CONSULT_MODE_OPTIONS.map((option) => {
                const selected = form.mode === option.value;
                return (
                  <SegmentedControlItem
                    key={option.value}
                    role="radio"
                    aria-checked={selected}
                    data-checked={selected ? "" : undefined}
                    data-testid={`second-brain-mode-${option.value}`}
                    onClick={() => {
                      setForm((prev) => ({ ...prev, mode: option.value }));
                      setSavedNotice(false);
                    }}
                    className="min-h-[34px] truncate text-[12.5px]"
                  >
                    {isZh ? option.labelZh : option.labelEn}
                  </SegmentedControlItem>
                );
              })}
            </SegmentedControl>
          </div>

          {/* Minimum reasoning effort */}
          <div className="flex flex-col gap-2">
            <span
              id="second-brain-effort-label"
              className="font-sans text-xs font-semibold tracking-wide text-foreground-secondary"
            >
              {isZh ? "最低推理强度" : "Minimum reasoning effort"}
            </span>
            <SegmentedControl
              role="radiogroup"
              aria-labelledby="second-brain-effort-label"
              className="grid w-full grid-cols-3"
            >
              {CONSULT_EFFORT_OPTIONS.map((option) => {
                const selected = form.effort === option.value;
                return (
                  <SegmentedControlItem
                    key={option.value}
                    role="radio"
                    aria-checked={selected}
                    data-checked={selected ? "" : undefined}
                    data-testid={`second-brain-effort-${option.value}`}
                    onClick={() => {
                      setForm((prev) => ({ ...prev, effort: option.value }));
                      setSavedNotice(false);
                    }}
                    className="min-h-[34px] truncate text-[12.5px]"
                  >
                    {isZh ? option.labelZh : option.labelEn}
                  </SegmentedControlItem>
                );
              })}
            </SegmentedControl>
            <p className="m-0 font-sans text-[11.5px] leading-relaxed text-foreground-muted">
              {isZh
                ? "宁可少触发，触发绝不偷偷降档。"
                : "Prefer fewer consults — never silently downgrade reasoning effort."}
            </p>
          </div>

          {/* Preferred models order */}
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="second-brain-preferred-input"
              className="font-sans text-xs font-semibold tracking-wide text-foreground-secondary"
            >
              {isZh ? "首选模型顺序" : "Preferred model order"}
            </label>
            <Input
              id="second-brain-preferred-input"
              size="sm"
              value={form.preferredText}
              onChange={(e) => {
                setForm((prev) => ({ ...prev, preferredText: e.target.value }));
                setSavedNotice(false);
              }}
              placeholder={
                isZh
                  ? "留空=自动选异构，如 codex:gpt-6.3-astra, claude"
                  : "Leave empty to auto-pick; e.g. codex:gpt-6.3-astra, claude"
              }
              data-testid="second-brain-preferred-input"
            />
            <p className="m-0 font-sans text-[11.5px] leading-relaxed text-foreground-muted">
              {isZh
                ? "留空=自动选异构；可填如 codex:gpt-6.3-astra, claude"
                : "Leave blank to auto-pick a heterogeneous model; e.g. codex:gpt-6.3-astra, claude"}
            </p>
            {parsedPreferred.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                {parsedPreferred.map((entry, idx) => (
                  <Badge
                    key={`${entry.engine}:${entry.model ?? ""}`}
                    variant="mono"
                    size="sm"
                  >
                    {idx + 1}. {formatConsultEngineLabel(entry.engine, entry.model)}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>

          {/* Heterogeneous fallback toggle */}
          <div className="flex items-center justify-between gap-3 border-t border-border-outline pt-3.5">
            <div className="flex min-w-0 flex-col gap-0.5">
              <span
                id="second-brain-fallback-label"
                className="font-sans text-[13px] font-medium text-foreground"
              >
                {isZh ? "异构替补" : "Heterogeneous fallback"}
              </span>
              <span className="font-sans text-xs text-foreground-muted">
                {isZh
                  ? "首选不可用时顺位切换其他已登录异构模型"
                  : "Switch to another logged-in heterogeneous model when preferred is unavailable"}
              </span>
            </div>
            <Switch
              checked={form.allowFallback}
              onCheckedChange={(checked) => {
                setForm((prev) => ({ ...prev, allowFallback: checked }));
                setSavedNotice(false);
              }}
              aria-labelledby="second-brain-fallback-label"
              data-testid="second-brain-fallback-toggle"
            />
          </div>

          {/* Auto-trigger quotas */}
          <div className="grid grid-cols-1 gap-3 border-t border-border-outline pt-3.5 @md:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="second-brain-max-per-task"
                className="font-sans text-xs font-medium text-foreground-secondary"
              >
                {isZh ? "每任务上限" : "Per-task limit"}
              </label>
              <Input
                id="second-brain-max-per-task"
                type="number"
                min={0}
                max={20}
                size="sm"
                value={form.maxPerTaskText}
                onChange={(e) => {
                  setForm((prev) => ({
                    ...prev,
                    maxPerTaskText: e.target.value,
                  }));
                  setSavedNotice(false);
                }}
                data-testid="second-brain-max-per-task-input"
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="second-brain-daily-limit"
                className="font-sans text-xs font-medium text-foreground-secondary"
              >
                {isZh ? "每日共享上限" : "Daily shared limit"}
              </label>
              <Input
                id="second-brain-daily-limit"
                type="number"
                min={0}
                max={500}
                size="sm"
                value={form.dailyLimitText}
                onChange={(e) => {
                  setForm((prev) => ({
                    ...prev,
                    dailyLimitText: e.target.value,
                  }));
                  setSavedNotice(false);
                }}
                data-testid="second-brain-daily-limit-input"
              />
            </div>
          </div>
        </>
      )}
    </SectionCard>
  );
}
