import React, { type CSSProperties } from "react";
import { colors } from "@/lib/colors";
import { useI18n } from "@/lib/i18n";
import { rem } from "@/lib/rem";
import "./Primitives.css";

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
 * Offdesk Precision v3 anti-boilerplate neutral confirmation sheet.
 * Pure neutral card surface + 1px hairline border + 6px `.odk-dot.wa` indicator,
 * recessed monospace command tray, and clean footer actions.
 * Zero colored left border, zero yellow alert fill.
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

  const rootClassName = className ? `odk-confirm ${className}` : "odk-confirm";

  return (
    <section
      className={rootClassName}
      role="region"
      aria-label={accessiblePrompt}
      aria-live="polite"
      data-testid={testId}
      style={style}
    >
      <header className="odk-confirm-hd">
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            minWidth: 0,
          }}
        >
          <span className="odk-dot wa" aria-hidden="true" />
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {headerTitle}
          </span>
        </span>
        {headerMeta ? (
          <span
            style={{
              flexShrink: 0,
              fontFamily: "var(--font-mono)",
              fontSize: rem(11),
              fontWeight: 400,
              color: colors.fg3,
              maxWidth: "48%",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={headerMeta}
          >
            {headerMeta}
          </span>
        ) : null}
      </header>

      {detail ? (
        <div
          style={{
            padding: "8px 12px 0",
            background: colors.bg1,
            fontFamily: "var(--font-sans)",
            fontSize: rem(12),
            lineHeight: 1.45,
            color: colors.fg2,
          }}
        >
          {detail}
        </div>
      ) : null}

      <pre className="odk-confirm-cmd" data-testid={`${testId}-command`}>
        <code>{command}</code>
      </pre>

      <footer className="odk-confirm-ft">
        {onAllowSession ? (
          <button
            type="button"
            disabled={disabled}
            onClick={onAllowSession}
            data-testid={`${testId}-allow-session`}
            style={{
              marginRight: "auto",
              height: 28,
              padding: "0 8px",
              border: "none",
              borderRadius: 4,
              background: "transparent",
              color: colors.fg2,
              fontFamily: "var(--font-sans)",
              fontSize: rem(12),
              fontWeight: 500,
              cursor: disabled ? "default" : "pointer",
              opacity: disabled ? 0.45 : 1,
              whiteSpace: "nowrap",
            }}
          >
            {t("confirm.allowSession")}
          </button>
        ) : null}

        <button
          type="button"
          disabled={disabled}
          onClick={onDecline}
          data-testid={`${testId}-decline`}
          style={{
            height: 28,
            padding: "0 12px",
            border: `1px solid ${colors.line}`,
            borderRadius: 4,
            background: "transparent",
            color: colors.fg1,
            fontFamily: "var(--font-sans)",
            fontSize: rem(12),
            fontWeight: 500,
            cursor: disabled ? "default" : "pointer",
            opacity: disabled ? 0.45 : 1,
            whiteSpace: "nowrap",
          }}
        >
          {t("confirm.decline")}
        </button>

        <button
          type="button"
          disabled={disabled}
          onClick={onApprove}
          data-testid={`${testId}-approve`}
          style={{
            height: 28,
            padding: "0 12px",
            border: "1px solid transparent",
            borderRadius: 4,
            background: "var(--color-brand, #4F46E5)",
            color: "var(--color-on-brand, #FFFFFF)",
            fontFamily: "var(--font-sans)",
            fontSize: rem(12),
            fontWeight: 600,
            cursor: disabled ? "default" : "pointer",
            opacity: disabled ? 0.45 : 1,
            whiteSpace: "nowrap",
          }}
        >
          {t("confirm.approve")}
        </button>
      </footer>
    </section>
  );
}
