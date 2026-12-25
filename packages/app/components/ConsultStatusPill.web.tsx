import React, { useEffect, useState } from "react";
import { AlertCircle, Check, ChevronRight, X } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  formatConsultDuration,
  formatConsultEffortLabel,
  formatConsultEngineLabel,
  type ConsultProgressEvent,
} from "@/lib/consultApi";
import {
  dismissConsultProgress,
  useConsultProgress,
} from "@/lib/consultProgressStore";
import {
  Badge,
  IconButton,
  Spinner,
  UnstyledAction,
} from "@/components/odk-ui";

export interface ConsultStatusPillProps {
  terminalId?: string | null;
  botId?: string | null;
  isZh: boolean;
  className?: string;
  /** Optional explicit event override (useful for previews and static tests). */
  eventOverride?: ConsultProgressEvent | null;
}

export function shouldRenderConsultStatusPill(
  event: ConsultProgressEvent | null,
): event is ConsultProgressEvent {
  if (!event) return false;
  // Skipped consults stay 100% quiet in auto mode.
  return event.phase !== "skipped";
}

export function formatConsultPillHeadline(
  event: ConsultProgressEvent,
  isZh: boolean,
): string {
  const engineLabel = formatConsultEngineLabel(event.engine);
  const effortLabel = formatConsultEffortLabel(event.effort);

  if (event.phase === "started") {
    const effortSegment = effortLabel ? ` · ${effortLabel}` : "";
    return isZh
      ? `正在邀请 ${engineLabel}${effortSegment} 一起思考…`
      : `Consulting ${engineLabel}${effortSegment}…`;
  }

  if (event.phase === "completed") {
    const durationSegment =
      event.duration_ms > 0 ? ` · ${formatConsultDuration(event.duration_ms)}` : "";
    const blindSpotsSegment =
      event.blind_spots_count > 0
        ? isZh
          ? ` · ${event.blind_spots_count} 个盲点`
          : ` · ${event.blind_spots_count} blind spot${event.blind_spots_count === 1 ? "" : "s"}`
        : isZh
          ? " · 0 个盲点"
          : " · 0 blind spots";
    return isZh
      ? `已与 ${engineLabel} 联合思考${durationSegment}${blindSpotsSegment}`
      : `Consulted ${engineLabel}${durationSegment}${blindSpotsSegment}`;
  }

  if (event.phase === "failed") {
    const err = event.error?.trim();
    if (err) {
      return isZh ? `联合思考未完成：${err}` : `Consult failed: ${err}`;
    }
    return isZh ? "联合思考未能完成" : "Second-brain consult failed";
  }

  return "";
}

export function ConsultStatusPill({
  terminalId,
  botId,
  isZh,
  className,
  eventOverride,
}: ConsultStatusPillProps) {
  const subscribedEvent = useConsultProgress(terminalId, botId);
  const event = eventOverride !== undefined ? eventOverride : subscribedEvent;
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [event?.request_id, event?.phase]);

  if (!shouldRenderConsultStatusPill(event)) {
    return null;
  }

  const headline = formatConsultPillHeadline(event, isZh);
  const effortLabel = formatConsultEffortLabel(event.effort);
  const engineAndModel = formatConsultEngineLabel(event.engine, event.model);
  const durationLabel = formatConsultDuration(event.duration_ms);

  if (event.phase === "started") {
    return (
      <div
        data-testid="consult-status-pill"
        data-phase="started"
        role="status"
        aria-live="polite"
        className={cn(
          "mx-auto mb-1.5 flex w-full max-w-[780px] items-center gap-2 px-3",
          className,
        )}
      >
        <div className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-full border border-border-outline bg-background-secondary/80 px-3 py-1 text-xs text-foreground-secondary">
          <Spinner className="size-3 shrink-0 text-brand" />
          <span className="truncate font-medium">{headline}</span>
        </div>
      </div>
    );
  }

  if (event.phase === "failed") {
    return (
      <div
        data-testid="consult-status-pill"
        data-phase="failed"
        role="status"
        aria-live="polite"
        className={cn(
          "mx-auto mb-1.5 flex w-full max-w-[780px] items-center px-3",
          className,
        )}
      >
        <div className="inline-flex min-w-0 max-w-full items-center gap-2 rounded-full border border-border-outline bg-background-secondary/75 py-0.5 pr-1 pl-3 text-xs text-foreground-muted">
          <AlertCircle
            size={13}
            strokeWidth={1.8}
            aria-hidden="true"
            className="shrink-0 text-foreground-muted"
          />
          <span className="min-w-0 truncate">{headline}</span>
          <IconButton
            variant="ghost"
            size="icon-xs"
            aria-label={isZh ? "关闭提示" : "Dismiss consult error"}
            data-testid="consult-status-dismiss"
            onClick={() => dismissConsultProgress(event.request_id)}
            className="size-5 shrink-0 rounded-full text-foreground-muted hover:text-foreground"
          >
            <X size={12} strokeWidth={2} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    );
  }

  // phase === "completed"
  return (
    <div
      data-testid="consult-status-pill"
      data-phase="completed"
      className={cn(
        "mx-auto mb-1.5 flex w-full max-w-[780px] flex-col items-start gap-1.5 px-3",
        className,
      )}
    >
      <div className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full border border-border-outline bg-background-secondary/80 py-0.5 pr-1 pl-2.5 text-xs text-foreground-secondary">
        <UnstyledAction
          aria-expanded={expanded}
          data-testid="consult-status-toggle"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 items-center gap-1.5 py-0.5 text-left text-xs text-foreground-secondary transition-colors hover:text-foreground"
        >
          <Check
            size={13}
            strokeWidth={2.2}
            aria-hidden="true"
            className="shrink-0 text-success"
          />
          <span className="min-w-0 truncate font-medium">{headline}</span>
          <ChevronRight
            size={13}
            strokeWidth={1.9}
            aria-hidden="true"
            className={cn(
              "shrink-0 text-foreground-muted transition-transform duration-150",
              expanded && "rotate-90",
            )}
          />
        </UnstyledAction>
        <IconButton
          variant="ghost"
          size="icon-xs"
          aria-label={isZh ? "收起联合思考记录" : "Dismiss consult summary"}
          data-testid="consult-status-dismiss"
          onClick={() => dismissConsultProgress(event.request_id)}
          className="size-5 shrink-0 rounded-full text-foreground-muted hover:text-foreground"
        >
          <X size={12} strokeWidth={2} aria-hidden="true" />
        </IconButton>
      </div>

      {expanded ? (
        <div
          data-testid="consult-status-details"
          className="flex w-full flex-col gap-2 rounded-xl border border-border-outline bg-background px-3.5 py-2.5 text-xs text-foreground-secondary shadow-2xs"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="mono" size="sm">
              {engineAndModel}
            </Badge>
            {effortLabel ? (
              <Badge variant="outline" size="sm">
                {effortLabel}
              </Badge>
            ) : null}
            <Badge variant="outline" size="sm" className="font-mono tabular-nums">
              {durationLabel}
            </Badge>
            {event.reason ? (
              <span className="truncate text-[11.5px] text-foreground-muted">
                {event.reason}
              </span>
            ) : null}
          </div>

          {event.recommendation ? (
            <p className="m-0 whitespace-pre-wrap text-xs leading-relaxed text-foreground">
              {event.recommendation}
            </p>
          ) : (
            <p className="m-0 text-xs text-foreground-muted">
              {isZh
                ? "联合思考已完成，建议已注入当前对话上下文。"
                : "Consult completed and findings have been shared with the active agent."}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}
