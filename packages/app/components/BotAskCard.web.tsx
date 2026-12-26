import React, { useEffect, useState } from "react";
import {
  ClipboardPaste,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  Send,
  ShieldCheck,
} from "lucide-react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { cn } from "@/lib/cn";
import type { BotAskInfo, FulfillBotAskSecretPayload } from "@/lib/botAsksApi";
import { isSafeHttpUrl } from "@/lib/secretPasteGuard";
import {
  Badge,
  Button,
  Input,
  Radio,
  RadioGroup,
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";

export interface BotAskCardProps {
  ask: BotAskInfo;
  isZh: boolean;
  /** An answer, secret submission, or skip for this ask is in flight. */
  busy?: boolean;
  error?: string | null;
  /** Name shown when the ask carries no Bot name. */
  fallbackName?: string | null;
  testId?: string;
  onAnswer?: (ask: BotAskInfo, payload: { option_id?: string; text?: string }) => void;
  onFulfillSecret?: (
    ask: BotAskInfo,
    payload: FulfillBotAskSecretPayload,
  ) => Promise<void> | void;
  onSkip?: (ask: BotAskInfo) => void;
}

/**
 * A Bot's `offdesk ask` question card: either a standard decision card (options,
 * recommended choice, optional free text) or an inline encrypted Vault secret
 * request card when `ask.secret_spec` is present.
 */
export function BotAskCard({
  ask,
  isZh,
  busy = false,
  error = null,
  fallbackName,
  testId,
  onAnswer,
  onFulfillSecret,
  onSkip,
}: BotAskCardProps) {
  const spec = ask.secret_spec ?? null;

  // Standard decision ask state
  const [draft, setDraft] = useState("");
  const [choice, setChoice] = useState<string | null>(null);

  // Encrypted secret ask state (never persisted; wiped on resolution & ask change)
  const [secretValue, setSecretValue] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [username, setUsername] = useState(spec?.username ?? "");
  const [canClipboardPaste, setCanClipboardPaste] = useState(false);

  useEffect(() => {
    setSecretValue("");
    setShowSecret(false);
    setUsername(ask.secret_spec?.username ?? "");
  }, [ask.id, ask.secret_spec?.username]);

  useEffect(() => {
    if (
      typeof navigator !== "undefined" &&
      typeof navigator.clipboard?.readText === "function"
    ) {
      setCanClipboardPaste(true);
    }
  }, []);

  if (spec) {
    const needsUsername = Boolean(spec.require_username || spec.username);
    const trimmedSecret = secretValue.trim();
    const trimmedUsername = username.trim();
    const canSubmitSecret =
      !busy &&
      Boolean(onFulfillSecret) &&
      trimmedSecret.length > 0 &&
      (!spec.require_username || trimmedUsername.length > 0);
    const safeUrl = isSafeHttpUrl(spec.url) ? spec.url!.trim() : null;

    const submitSecret = async () => {
      if (!canSubmitSecret || !onFulfillSecret) return;
      const payload: FulfillBotAskSecretPayload = {
        secret_value: trimmedSecret,
        name: spec.name || undefined,
        category: spec.category || undefined,
        env_var: spec.env_var || undefined,
        project_group: spec.project_group || undefined,
        username: trimmedUsername || undefined,
      };
      try {
        await onFulfillSecret(ask, payload);
        setSecretValue("");
        setShowSecret(false);
      } catch {
        // Parent surfaces error via the `error` prop
      }
    };

    const handleClipboardPaste = async () => {
      if (busy || typeof navigator === "undefined" || !navigator.clipboard?.readText) {
        return;
      }
      try {
        const clip = await navigator.clipboard.readText();
        if (clip) setSecretValue(clip.trim());
      } catch {
        // Clipboard permission denied or unavailable; user can paste directly into Input
      }
    };

    return (
      <div
        className="flex flex-col gap-3 rounded-xl border border-brand/35 bg-surface px-3.5 py-3 shadow-2xs"
        data-testid={testId}
        data-secret-ask="true"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <StatusDot tone="run" size="xs" />
            <span className="truncate text-xs font-semibold text-foreground">
              {ask.bot_name || fallbackName || (isZh ? "智能体" : "Agent")}
            </span>
            <Badge variant="brand" size="sm" className="gap-1">
              <Lock size={10} strokeWidth={2.2} />
              <span>{isZh ? "需要加密密钥" : "Encrypted secret"}</span>
            </Badge>
          </div>
          {onSkip ? (
            <Button variant="ghost" size="xs" disabled={busy} onClick={() => onSkip(ask)}>
              {busy ? (isZh ? "跳过中…" : "Skipping…") : isZh ? "跳过" : "Skip"}
            </Button>
          ) : null}
        </div>

        <div className="break-words text-[13.5px] font-medium leading-snug text-foreground">
          {ask.question}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {spec.category ? (
            <Badge variant="secondary" size="sm">
              {spec.category}
            </Badge>
          ) : null}
          {spec.name ? (
            <Badge variant="outline" size="sm">
              {spec.name}
            </Badge>
          ) : null}
          {spec.env_var ? (
            <Badge variant="mono" size="sm" data-testid="bot-ask-secret-env-var">
              ${spec.env_var}
            </Badge>
          ) : null}
          {safeUrl ? (
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="bot-ask-secret-link"
              className="inline-flex items-center gap-1 rounded-full border border-border-outline bg-background px-2 py-0.5 text-[11px] font-medium text-brand transition-colors hover:bg-surface-hover"
            >
              <span>{isZh ? "去获取" : "Open link"}</span>
              <ExternalLink size={10} strokeWidth={2} />
            </a>
          ) : null}
        </div>

        {spec.hint ? (
          <p className="text-xs leading-relaxed text-foreground-muted">
            {spec.hint}
          </p>
        ) : null}

        <div className="flex flex-col gap-2">
          {needsUsername ? (
            <Input
              size="sm"
              value={username}
              disabled={busy}
              autoComplete="off"
              spellCheck={false}
              data-testid="bot-ask-secret-username"
              onChange={(e) => setUsername(e.target.value)}
              placeholder={
                isZh
                  ? spec.require_username
                    ? "用户名 / 账号（必填）"
                    : "用户名 / 账号（可选）"
                  : spec.require_username
                    ? "Username / account (required)"
                    : "Username / account (optional)"
              }
            />
          ) : null}

          <div className="flex items-center gap-1.5">
            <div className="relative min-w-0 flex-1">
              <Input
                size="sm"
                type={showSecret ? "text" : "password"}
                value={secretValue}
                disabled={busy}
                autoComplete="off"
                spellCheck={false}
                data-testid="bot-ask-secret-input"
                onChange={(e) => setSecretValue(e.target.value)}
                onKeyDown={(e) => {
                  if (isImeComposingEvent(e)) return;
                  if (e.key === "Enter" && !e.shiftKey && canSubmitSecret) {
                    e.preventDefault();
                    void submitSecret();
                  }
                }}
                placeholder={
                  isZh
                    ? `粘贴 ${spec.name || "密钥"}（加密输入，不进入对话）`
                    : `Paste ${spec.name || "secret"} (encrypted, never sent to chat)`
                }
                className="w-full pr-8 font-mono"
              />
              <UnstyledAction
                onClick={() => setShowSecret((prev) => !prev)}
                disabled={busy}
                aria-label={
                  showSecret
                    ? isZh
                      ? "隐藏明文"
                      : "Hide secret"
                    : isZh
                      ? "显示明文"
                      : "Show secret"
                }
                title={
                  showSecret
                    ? isZh
                      ? "隐藏明文"
                      : "Hide secret"
                    : isZh
                      ? "显示明文"
                      : "Show secret"
                }
                data-testid="bot-ask-secret-toggle-visibility"
                className="absolute top-1/2 right-2 inline-flex -translate-y-1/2 items-center justify-center rounded p-0.5 text-foreground-muted transition-colors hover:text-foreground"
              >
                {showSecret ? <EyeOff size={14} /> : <Eye size={14} />}
              </UnstyledAction>
            </div>

            {canClipboardPaste ? (
              <Button
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => void handleClipboardPaste()}
                aria-label={isZh ? "从剪贴板粘贴" : "Paste from clipboard"}
                title={isZh ? "从剪贴板粘贴" : "Paste from clipboard"}
                data-testid="bot-ask-secret-paste-btn"
                className="shrink-0"
              >
                <ClipboardPaste size={12} />
                <span className="hidden sm:inline">{isZh ? "粘贴" : "Paste"}</span>
              </Button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] text-foreground-muted">
              <ShieldCheck size={12} className="shrink-0 text-success" />
              <span className="truncate">
                {isZh
                  ? "直连加密 Vault，明文不进入聊天记录或模型上下文"
                  : "Encrypted directly to Vault — never enters chat history or LLM context"}
              </span>
            </span>

            <Button
              variant="default"
              size="xs"
              disabled={!canSubmitSecret}
              onClick={() => void submitSecret()}
              data-testid="bot-ask-secret-submit"
              className="shrink-0"
            >
              <Lock size={11} />
              <span>
                {busy
                  ? isZh
                    ? "加密存入中…"
                    : "Saving…"
                  : isZh
                    ? "加密存入并继续"
                    : "Save to Vault & continue"}
              </span>
            </Button>
          </div>
        </div>

        {error ? (
          <span className="text-xs text-danger" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    );
  }

  const trimmedDraft = draft.trim();
  const selectedOptId = choice ?? ask.recommended ?? "";
  const canSubmit = !busy && (Boolean(trimmedDraft) || Boolean(selectedOptId));

  const submit = () => {
    if (!canSubmit || !onAnswer) return;
    if (trimmedDraft) {
      onAnswer(ask, { text: trimmedDraft });
      setDraft("");
    } else if (selectedOptId) {
      onAnswer(ask, { option_id: selectedOptId });
    }
  };

  return (
    <div
      className="flex flex-col gap-3 rounded-xl border border-border-outline bg-surface px-3.5 py-3 shadow-2xs"
      data-testid={testId}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <StatusDot tone="wa" size="xs" />
          <span className="truncate text-xs font-semibold text-foreground">
            {ask.bot_name || fallbackName || (isZh ? "智能体" : "Agent")}
          </span>
          <Badge variant="warning" size="sm">
            {isZh ? "待你拍板" : "Decision needed"}
          </Badge>
        </div>
        {onSkip ? (
          <Button variant="ghost" size="xs" disabled={busy} onClick={() => onSkip(ask)}>
            {busy ? (isZh ? "跳过中…" : "Skipping…") : isZh ? "跳过" : "Skip"}
          </Button>
        ) : null}
      </div>

      <div className="break-words text-[13.5px] font-medium leading-snug text-foreground">
        {ask.question}
      </div>

      {ask.options.length > 0 ? (
        <RadioGroup
          value={trimmedDraft ? "" : selectedOptId}
          disabled={busy}
          onValueChange={(val) => {
            if (busy || typeof val !== "string") return;
            setChoice(val);
            if (draft) setDraft("");
          }}
          className="flex min-w-0 flex-col gap-1.5"
        >
          {ask.options.map((opt) => {
            const isRec = ask.recommended === opt.id;
            const checked = !trimmedDraft && selectedOptId === opt.id;
            return (
              <label
                key={opt.id}
                className={cn(
                  "flex w-full min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors",
                  busy ? "cursor-default opacity-80" : "cursor-pointer hover:bg-surface-hover/50",
                  checked
                    ? "border-brand bg-card ring-1 ring-brand/20"
                    : "border-border-outline bg-background/60",
                )}
              >
                <Radio value={opt.id} disabled={busy} className="mt-0.5 shrink-0" />
                <span className="flex min-w-0 flex-1 items-start justify-between gap-2">
                  <span className="min-w-0 flex-1 whitespace-normal break-words text-[13px] leading-snug text-foreground">
                    {opt.label}
                  </span>
                  {isRec ? (
                    <Badge variant="info" size="sm" className="shrink-0">
                      {isZh ? "推荐" : "Recommended"}
                    </Badge>
                  ) : null}
                </span>
              </label>
            );
          })}
        </RadioGroup>
      ) : null}

      {onAnswer ? (
        <div className="flex items-center justify-end gap-2 pt-0.5">
          {ask.allow_free_text ? (
            <Input
              size="sm"
              value={draft}
              disabled={busy}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (isImeComposingEvent(e)) return;
                if (e.key === "Enter" && !e.shiftKey && trimmedDraft) {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={isZh ? "或输入自定义答复…" : "Or type a custom answer…"}
              className="min-w-0 flex-1"
            />
          ) : null}
          <Button variant="default" size="xs" disabled={!canSubmit} onClick={submit}>
            <Send size={11} />
            <span>
              {busy
                ? isZh
                  ? "提交中…"
                  : "Submitting…"
                : trimmedDraft
                  ? isZh
                    ? "发送"
                    : "Reply"
                  : isZh
                    ? "确认选择"
                    : "Submit"}
            </span>
          </Button>
        </div>
      ) : null}

      {error ? (
        <span className="text-xs text-danger" role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export default BotAskCard;
