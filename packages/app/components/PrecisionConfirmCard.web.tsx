import React, { type CSSProperties } from "react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { Button, StatusDot } from "@/components/odk-ui";

export interface PrecisionConfirmCardProps {
  /** Shell command or tool invocation awaiting approval. */
  command: string;
  /** Optional header override; defaults to localized `confirm.approvalRequired`. */
  title?: string;
  /** Optional muted right-aligned metadata (e.g. cwd or agent label). Defaults to `confirm.runCommand`. */
  meta?: string;
  /** Optional short neutral context note shown above the command tray. */
  detail?: string;
  /** Disable action buttons while an approval request is in flight. */
  disabled?: boolean;
  /** Called when the user approves this single action. */
  onApprove: () => void;
  /** Called when the user declines this action. */
  onDecline: () => void;
  /** Optional callback to allow matching commands for the current session. */
  onAllowSession?: () => void;
  className?: string;
  style?: CSSProperties;
  testId?: string;
}

/**
 * Coss UI neutral confirmation card for shell / tool approval.
 * Built strictly with Coss UI surface tokens + `StatusDot` + `Button`.
 */
export function PrecisionConfirmCard({
  command,
  title,
  meta,
  detail,
  disabled = false,
  onApprove,
  onDecline,
  onAllowSession,
  className,
  style,
  testId = "precision-confirm-card",
}: PrecisionConfirmCardProps) {
  const { t } = useI18n();

  const headerTitle = title ?? t("confirm.approvalRequired");
  const headerMeta = meta ?? t("confirm.runCommand");
  const accessiblePrompt = t("confirm.runCommandPrompt", { command });

  return (
    <section
      className={cn(
        "flex flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-xs/5",
        className,
      )}
      role="region"
      aria-label={accessiblePrompt}
      aria-live="polite"
      data-testid={testId}
      style={style}
    >
      <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5 text-xs font-medium text-foreground">
        <span className="inline-flex min-w-0 items-center gap-2">
          <StatusDot tone="wa" size="xs" />
          <span className="truncate">{headerTitle}</span>
        </span>
        {headerMeta ? (
          <span
            className="max-w-[48%] shrink-0 truncate font-mono text-[11px] font-normal text-muted-foreground"
            title={headerMeta}
          >
            {headerMeta}
          </span>
        ) : null}
      </header>

      {detail ? (
        <div className="bg-muted/50 px-3 pt-2 text-xs leading-relaxed text-muted-foreground">
          {detail}
        </div>
      ) : null}

      <pre
        className="m-0 overflow-x-auto whitespace-pre-wrap break-words bg-muted/50 px-3 py-2.5 font-mono text-xs leading-relaxed text-foreground"
        data-testid={`${testId}-command`}
      >
        <code>{command}</code>
      </pre>

      <footer className="flex items-center justify-end gap-2 border-t border-border bg-card px-3 py-2">
        {onAllowSession ? (
          <Button
            variant="ghost"
            size="xs"
            disabled={disabled}
            onClick={onAllowSession}
            data-testid={`${testId}-allow-session`}
            className="mr-auto text-muted-foreground"
          >
            {t("confirm.allowSession")}
          </Button>
        ) : null}

        <Button
          variant="outline"
          size="xs"
          disabled={disabled}
          onClick={onDecline}
          data-testid={`${testId}-decline`}
        >
          {t("confirm.decline")}
        </Button>

        <Button
          variant="primary"
          size="xs"
          disabled={disabled}
          onClick={onApprove}
          data-testid={`${testId}-approve`}
        >
          {t("confirm.approve")}
        </Button>
      </footer>
    </section>
  );
}
