import * as React from "react";
import { ArrowUp, Loader2 } from "lucide-react";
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
    className={cn(
      "shrink-0 bg-surface px-3 pt-2 pb-2.5 sm:px-5 sm:pt-2.5 sm:pb-3.5",
      className,
    )}
    {...props}
  />
));
ComposerDock.displayName = "ComposerDock";

export interface ComposerCardProps extends React.HTMLAttributes<HTMLDivElement> {
  /** Files are being dragged over the card. */
  dragging?: boolean;
}

export function ComposerCard({
  dragging = false,
  className,
  ...props
}: ComposerCardProps): React.ReactElement {
  return (
    <div
      data-slot="composer-card"
      className={cn(
        "flex min-w-0 flex-col rounded-2xl border bg-clip-padding shadow-lg/5 transition-all duration-150 focus-within:border-foreground/30 focus-within:ring-[3px] focus-within:ring-foreground/[0.08]",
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
  /** Called when the text makes the box grow or shrink. */
  onHeightChange?: () => void;
}

/** Borderless text area that grows with its text, up to 180px. */
export function ComposerTextarea({
  ref,
  value,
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
  }, [value]);

  return (
    <Textarea
      ref={innerRef}
      unstyled
      rows={1}
      value={value}
      className="w-full [&_textarea]:box-border [&_textarea]:max-h-[180px] [&_textarea]:min-h-[44px] [&_textarea]:max-sm:min-h-[44px] [&_textarea]:w-full [&_textarea]:resize-none [&_textarea]:border-0 [&_textarea]:bg-transparent [&_textarea]:px-3.5 [&_textarea]:pt-3 [&_textarea]:pb-1.5 [&_textarea]:font-sans [&_textarea]:text-sm [&_textarea]:leading-normal [&_textarea]:text-foreground [&_textarea]:outline-none [&_textarea]:placeholder:text-foreground-muted"
      {...props}
    />
  );
}

/** The row under the text: controls on the left, the send button on the right. */
export function ComposerActions({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.ReactElement {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-1.5 px-2 pt-1 pb-2",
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

/** Key hints under the card. Hidden where there is no keyboard to press. */
export function ComposerKeyHint({
  isZh,
  pasteImages = false,
}: {
  isZh: boolean;
  /** The composer takes pasted screenshots. */
  pasteImages?: boolean;
}): React.ReactElement {
  return (
    <span className="hidden shrink-0 lg:inline [@media(pointer:coarse)]:hidden">
      {isZh ? "Enter 发送 · Shift + Enter 换行" : "Enter to send · Shift + Enter for new line"}
      {pasteImages ? (isZh ? " · ⌘V 粘贴截图" : " · ⌘V paste screenshot") : null}
    </span>
  );
}
