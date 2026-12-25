import * as React from "react";
import { ArrowUp, Loader2, Square } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button, Textarea, type TextareaProps } from "./controls";

/**
 * ODK Composer — the one message box for talking to an Agent. The chat page and
 * the Agent's thread feed sit side by side, so every part they share (card, text
 * area, action row, send button, key hints) lives here and stays identical.
 */

const COMPOSER_MIN_HEIGHT = 44;
const COMPOSER_MAX_HEIGHT = 180;

/** The strip at the bottom of a conversation that holds the composer. */
export const ComposerDock = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-notice-avoid=""
    className={cn(
      "shrink-0 bg-surface px-3 pt-2 pb-2.5 sm:px-5 sm:pt-2.5 sm:pb-3.5",
      className,
    )}
    {...props}
  />
));
ComposerDock.displayName = "ComposerDock";

export interface ComposerCardProps extends React.HTMLAttributes<HTMLDivElement> {
  ref?: React.Ref<HTMLDivElement>;
  /** Files are being dragged over the card. */
  dragging?: boolean;
  /** One row: text area and actions side by side (an empty box on a phone). */
  compact?: boolean;
}

export function ComposerCard({
  dragging = false,
  compact = false,
  className,
  ...props
}: ComposerCardProps): React.ReactElement {
  return (
    <div
      data-slot="composer-card"
      data-compact={compact ? "" : undefined}
      className={cn(
        "relative flex min-w-0 flex-col border bg-clip-padding shadow-lg/5 transition-all duration-150 focus-within:border-foreground/30 focus-within:ring-[3px] focus-within:ring-foreground/[0.08]",
        compact ? "rounded-[26px] py-[3px]" : "rounded-2xl",
        dragging ? "border-brand bg-brand-soft" : "border-border bg-surface",
        className,
      )}
      {...props}
    />
  );
}

export interface ComposerTextareaProps
  extends Omit<TextareaProps, "size" | "unstyled" | "rows" | "className" | "value"> {
  value: string;
  /** One row, between the buttons that `ComposerActions` puts on both sides. */
  compact?: boolean;
  /** Nothing stands left of the text (no attach button), so it starts at the edge. */
  flushStart?: boolean;
  /** Called when the text makes the box grow or shrink. */
  onHeightChange?: () => void;
}

/** Borderless text area that grows with its text, up to 180px. */
export function ComposerTextarea({
  ref,
  value,
  compact = false,
  flushStart = false,
  onHeightChange,
  ...props
}: ComposerTextareaProps): React.ReactElement {
  const innerRef = React.useRef<HTMLTextAreaElement | null>(null);
  React.useImperativeHandle(ref, () => innerRef.current as HTMLTextAreaElement);
  const onHeightChangeRef = React.useRef(onHeightChange);
  onHeightChangeRef.current = onHeightChange;

  React.useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    const prevHeight = el.style.height;
    el.style.height = "auto";
    const nextHeight = `${Math.min(
      Math.max(el.scrollHeight, COMPOSER_MIN_HEIGHT),
      COMPOSER_MAX_HEIGHT,
    )}px`;
    el.style.height = nextHeight;
    if (nextHeight !== prevHeight) onHeightChangeRef.current?.();
  }, [value, compact]);

  return (
    <Textarea
      ref={innerRef}
      unstyled
      rows={1}
      value={value}
      className={cn(
        "block w-full [&_textarea]:block [&_textarea]:box-border [&_textarea]:max-h-[180px] [&_textarea]:min-h-[44px] [&_textarea]:max-sm:min-h-[44px] [&_textarea]:w-full [&_textarea]:resize-none [&_textarea]:border-0 [&_textarea]:bg-transparent [&_textarea]:px-3.5 [&_textarea]:pt-3 [&_textarea]:pb-1.5 [&_textarea]:font-sans [&_textarea]:text-sm [&_textarea]:leading-normal [&_textarea]:text-foreground [&_textarea]:outline-none [&_textarea]:placeholder:text-foreground-muted [&_textarea]:placeholder:overflow-hidden [&_textarea]:placeholder:text-ellipsis [&_textarea]:placeholder:whitespace-nowrap",
        compact && "[&_textarea]:pr-14",
        compact && (flushStart ? "[&_textarea]:pl-4" : "[&_textarea]:pl-12"),
      )}
      {...props}
    />
  );
}

/**
 * The row under the text: controls on the left, the send button on the right. `compact`
 * puts both sides over the one-row text area; the space between them stays the text's.
 */
export function ComposerActions({
  compact = false,
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { compact?: boolean }): React.ReactElement {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-1.5 px-2",
        compact
          ? "pointer-events-none absolute inset-0 *:flex-none *:pointer-events-auto"
          : "pt-1 pb-2",
        className,
      )}
      {...props}
    />
  );
}

export interface ComposerSendButtonProps {
  isZh: boolean;
  sending?: boolean;
  disabled?: boolean;
  onClick: () => void;
  "data-testid"?: string;
}

export function ComposerSendButton({
  isZh,
  sending = false,
  disabled,
  onClick,
  "data-testid": testId,
}: ComposerSendButtonProps): React.ReactElement {
  const label = sending ? (isZh ? "发送中…" : "Sending…") : isZh ? "发送" : "Send";
  return (
    <Button
      variant="default"
      size="icon-sm"
      className="shrink-0 rounded-full shadow-sm disabled:opacity-40 disabled:shadow-none"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      title={sending ? label : `${label} (Enter)`}
    >
      {sending ? (
        <Loader2 size={15} className="animate-spin" />
      ) : (
        <ArrowUp size={16} strokeWidth={2.2} />
      )}
    </Button>
  );
}

/** Stops the running turn; it stands where the send button is, and looks like it. */
export function ComposerStopButton({
  isZh,
  stopping = false,
  secondary = false,
  onClick,
  "data-testid": testId,
}: {
  isZh: boolean;
  stopping?: boolean;
  /** Beside a send button that is ready to be pressed. */
  secondary?: boolean;
  onClick: () => void;
  "data-testid"?: string;
}): React.ReactElement {
  const label = stopping ? (isZh ? "停止中…" : "Stopping…") : isZh ? "停止" : "Stop";
  return (
    <Button
      variant={secondary ? "outline" : "default"}
      size="icon-sm"
      className="shrink-0 rounded-full"
      data-testid={testId}
      disabled={stopping}
      onClick={onClick}
      aria-label={label}
      title={stopping ? label : `${label} (Esc)`}
    >
      {stopping ? (
        <Loader2 size={14} className="animate-spin" />
      ) : (
        <Square className="size-3 fill-current opacity-100" />
      )}
    </Button>
  );
}

/** Key hints under the card. Hidden where there is no keyboard to press. */
export function ComposerKeyHint({
  isZh,
  className,
}: {
  isZh: boolean;
  className?: string;
}): React.ReactElement {
  return (
    <span
      className={cn(
        "hidden shrink-0 lg:inline [@media(pointer:coarse)]:hidden",
        className,
      )}
    >
      {isZh
        ? "Enter 发送 · Shift + Enter 换行 · ⌘V 粘贴截图"
        : "Enter to send · Shift + Enter for new line · ⌘V paste screenshot"}
    </span>
  );
}
