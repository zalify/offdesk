import * as React from "react";
import { ArrowUp, ChevronDown, Loader2, Zap } from "lucide-react";
import { cn } from "@/lib/cn";
import { Button, Textarea, type ButtonProps, type TextareaProps } from "./controls";
import { UnstyledAction } from "./patterns";
import { CardFrame, CardPanel } from "./surfaces";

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

/**
 * One compact interactive row resting at the top of the `ComposerCard` tray — used for live
 * Swarm board updates or idle background work without floating a second card above the composer.
 */
export function ComposerTrayStrip({
  testId,
  withSeat = false,
  onClick,
  "aria-label": ariaLabel,
  className,
  children,
}: {
  testId?: string;
  /** True when a `ComposerSeat` sits directly beneath this strip inside the same tray. */
  withSeat?: boolean;
  onClick: () => void;
  "aria-label": string;
  className?: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <UnstyledAction
      data-testid={testId}
      onClick={onClick}
      aria-label={ariaLabel}
      className={cn(
        "group flex h-8 w-full min-w-0 items-center gap-2 rounded-lg px-2.5 text-left text-xs text-muted-foreground transition-colors hover:bg-foreground/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        withSeat && "rounded-b-none border-b border-border/60",
        className,
      )}
    >
      {children}
    </UnstyledAction>
  );
}

/**
 * Who the chat is with, in the `ComposerCard`'s `seat` while there is something to say: an
 * `AgentFigure` standing on the box, what it is doing, and what can be done about it, in one row
 * on the tray.
 */
export function ComposerSeat({
  testId,
  figure,
  action,
  children,
}: {
  testId?: string;
  figure: React.ReactNode;
  /** One small button at the end: 停下. */
  action?: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div
      data-testid={testId}
      // -mb-1: the figure stands on the panel under it
      className="@container/seat -mb-1 flex h-10 min-w-0 shrink-0 items-end gap-2.5 pr-0.5 pl-2.5"
    >
      <span aria-hidden="true" className="flex h-9 w-12 shrink-0">
        {figure}
      </span>
      <div className="flex h-full min-w-0 flex-1 items-center gap-2 pb-1 text-sub">
        <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
        {action}
      </div>
    </div>
  );
}

/** The question over something that hasn't begun: here, and in `ChatStart`. */
export const START_TITLE =
  "text-[22px] leading-tight font-semibold tracking-tight text-balance text-foreground";

/**
 * Around the composer of something that isn't there yet: what to say, who it goes to (a large
 * `AgentFigure` at the box's edge), the box, and below it other choices. Each of them scrolls into
 * view on a small screen; over the keyboard only the box and what is above it stay.
 */
export function ComposerStart({
  testId,
  title,
  figure,
  composer,
  children,
}: {
  testId?: string;
  title: string;
  figure: React.ReactNode;
  /** A `ComposerDock`. */
  composer: React.ReactNode;
  children?: React.ReactNode;
}): React.ReactElement {
  return (
    // Sized by the room it has (a keyboard, a low window): the plate gets smaller, then the
    // choices go. The box is always in view, over the plate when it grows.
    <div
      data-testid={testId}
      className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain [container:start/size]"
    >
      <div className="mt-auto flex shrink-0 flex-col pt-6 pb-[max(12px,6vh)] sm:mb-auto [@container_start_(max-height:460px)]:pt-4 [@container_start_(max-height:460px)]:pb-0">
        <h2
          className={cn(
            "mb-4 px-4 text-center [@container_start_(max-height:460px)]:mb-3",
            START_TITLE,
          )}
        >
          {title}
        </h2>
        <div
          aria-hidden="true"
          className="mx-auto h-[126px] w-[164px] shrink-0 [@container_start_(max-height:460px)]:h-[84px] [@container_start_(max-height:460px)]:w-[110px]"
        >
          {figure}
        </div>
        <div className="sticky bottom-0 z-1">{composer}</div>
        <div className="[@container_start_(max-height:420px)]:hidden">{children}</div>
      </div>
    </div>
  );
}

/** Pictures with names, one of them chosen: who gets it. */
export function ComposerChoices({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div className="@container mx-auto w-full max-w-[780px]">
      <div
        role="radiogroup"
        aria-label={label}
        className="grid grid-cols-5 gap-x-1 gap-y-1.5 px-3 pt-2 @[480px]:flex @[480px]:flex-wrap @[480px]:justify-center @[480px]:px-5"
      >
        {children}
      </div>
    </div>
  );
}

export function ComposerChoice({
  testId,
  label,
  picture,
  chosen,
  onChoose,
}: {
  testId?: string;
  label: string;
  /** 40px square. */
  picture: React.ReactNode;
  chosen: boolean;
  onChoose: () => void;
}): React.ReactElement {
  return (
    <UnstyledAction
      role="radio"
      aria-checked={chosen}
      data-testid={testId}
      title={label}
      onClick={onChoose}
      className={cn(
        "flex min-w-0 flex-col items-center gap-1 rounded-xl border-[1.5px] px-0.5 pt-1.5 pb-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[480px]:w-[72px]",
        chosen
          ? "border-foreground text-foreground"
          : "border-transparent text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
    >
      <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center">
        {picture}
      </span>
      <span className="w-full truncate text-center leading-[1.4]">{label}</span>
    </UnstyledAction>
  );
}

/** After a few choices, the rest of them. */
export function ComposerChoiceMore({
  label,
  onMore,
}: {
  label: string;
  onMore: () => void;
}): React.ReactElement {
  return (
    <UnstyledAction
      onClick={onMore}
      className="flex min-w-0 flex-col items-center gap-1 rounded-xl border-[1.5px] border-transparent px-0.5 pt-1.5 pb-1 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring @[480px]:w-[72px]"
    >
      <span aria-hidden="true" className="flex size-10 items-center justify-center rounded-[11px] bg-muted">
        <ChevronDown className="size-4" />
      </span>
      <span className="leading-[1.4]">{label}</span>
    </UnstyledAction>
  );
}

/**
 * What waits for the person, over the text in the same `ComposerCard`: it is answered here, or
 * by writing something else. A long one scrolls between its title and `footer`, so the box and the
 * buttons stay in view.
 */
export function ComposerAsk({
  testId,
  title,
  detail,
  footer,
  children,
}: {
  testId?: string;
  title?: React.ReactNode;
  /** More about it, under the title. */
  detail?: React.ReactNode;
  /** The buttons that answer it. */
  footer?: React.ReactNode;
  children?: React.ReactNode;
}): React.ReactElement {
  return (
    <section
      data-testid={testId}
      aria-live="polite"
      className="flex max-h-[45dvh] min-w-0 flex-col gap-2.5 pt-3 pb-1.5"
    >
      {title ? (
        <h3 className="shrink-0 px-3.5 text-body font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">
          {title}
        </h3>
      ) : null}
      {detail ? (
        <p className="shrink-0 px-3.5 text-sub leading-normal text-muted-foreground [overflow-wrap:anywhere]">
          {detail}
        </p>
      ) : null}
      {children ? (
        <div className="flex min-h-0 flex-col gap-2.5 overflow-y-auto overscroll-contain px-3.5">
          {children}
        </div>
      ) : null}
      {footer ? <div className="flex shrink-0 flex-wrap items-center gap-2 px-3.5">{footer}</div> : null}
    </section>
  );
}

/** Answers side by side where they fit; pressing one gives it. */
export function ComposerAskOptions({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div className="grid shrink-0 grid-cols-[repeat(auto-fit,minmax(min(144px,100%),1fr))] gap-2">
      {children}
    </div>
  );
}

export function ComposerAskOption({
  testId,
  label,
  detail,
  disabled,
  onChoose,
}: {
  testId?: string;
  label: string;
  /** What it means. */
  detail?: string;
  disabled?: boolean;
  onChoose: () => void;
}): React.ReactElement {
  return (
    <UnstyledAction
      data-testid={testId}
      disabled={disabled}
      onClick={onChoose}
      className="flex min-h-11 min-w-0 flex-col justify-center rounded-lg border border-input bg-background px-3 py-2 text-left shadow-xs/5 transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent disabled:opacity-60"
    >
      <span className="text-sub font-semibold leading-snug text-foreground [overflow-wrap:anywhere]">
        {label}
      </span>
      {detail ? (
        <span className="mt-0.5 text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">
          {detail}
        </span>
      ) : null}
    </UnstyledAction>
  );
}

export interface ComposerCardProps extends React.HTMLAttributes<HTMLDivElement> {
  ref?: React.Ref<HTMLDivElement>;
  /** Files are being dragged over the card. */
  dragging?: boolean;
  /** Around a `ComposerField` of one row (an empty box on a phone). */
  compact?: boolean;
  /** On the tray, above the seat: a compact `ComposerTrayStrip`. */
  strip?: React.ReactNode;
  /** On the tray, over the box: a `ComposerSeat`. */
  seat?: React.ReactNode;
  /**
   * On the tray, under the box: what holds for the whole chat and not for this message, as
   * `ComposerFootChoice`s (where it runs, which model), and at its end how full the chat is.
   */
  foot?: React.ReactNode;
}

/**
 * The message box: a tray, and on it the panel that is written in. What the Agent is doing
 * (`seat`) stands on the tray over the panel and what holds for the whole chat (`foot`) under
 * it; what it asks, files, the text and the buttons that act on it are `children`, in the panel.
 */
export function ComposerCard({
  dragging = false,
  compact = false,
  strip,
  seat,
  foot,
  className,
  children,
  ...props
}: ComposerCardProps): React.ReactElement {
  return (
    // A container: what stands in the panel's last row and at the foot gives way by the card's
    // own width, not the screen's
    <CardFrame
      data-slot="composer-card"
      data-compact={compact ? "" : undefined}
      className={cn("@container/composer min-w-0 gap-1", className)}
      {...props}
    >
      {strip}
      {seat}
      <CardPanel
        data-slot="composer-panel"
        className={cn(
          "flex min-w-0 flex-col p-0 transition-shadow duration-150 focus-within:border-foreground/30 focus-within:ring-3 focus-within:ring-foreground/8",
          dragging && "border-brand bg-brand-soft",
        )}
      >
        {children}
      </CardPanel>
      {foot ? (
        <div data-slot="composer-foot" className="flex min-w-0 items-center gap-0.5">
          {foot}
        </div>
      ) : null}
    </CardFrame>
  );
}

/**
 * At the `ComposerCard`'s `foot`: one thing chosen for the whole chat, which opens a menu, a
 * popover or a sheet (pass it as their trigger's `render`). Its words shorten before it grows.
 */
export function ComposerFootChoice({
  className,
  children,
  ...props
}: Omit<ButtonProps, "variant" | "size">): React.ReactElement {
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={cn(
        "h-8 min-w-0 shrink gap-1 overflow-hidden px-2 font-normal hover:bg-foreground/6 data-popup-open:bg-foreground/6",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronDown aria-hidden="true" className="size-3 shrink-0 opacity-60" />
    </Button>
  );
}

/** At the end of the `ComposerCard`'s `foot`. */
export function ComposerFootEnd({ children }: { children: React.ReactNode }): React.ReactElement {
  return <span className="ml-auto inline-flex shrink-0 items-center">{children}</span>;
}

/** The text and its buttons, last in the `ComposerCard`; in one row when `compact`. */
export function ComposerField({
  compact = false,
  children,
}: {
  compact?: boolean;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <div
      data-slot="composer-field"
      className="relative min-w-0"
      data-compact={compact ? "" : undefined}
    >
      {children}
    </div>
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
        "block w-full [&_textarea]:block [&_textarea]:box-border [&_textarea]:max-h-[180px] [&_textarea]:min-h-[44px] [&_textarea]:max-sm:min-h-[44px] [&_textarea]:w-full [&_textarea]:resize-none [&_textarea]:border-0 [&_textarea]:bg-transparent [&_textarea]:px-3.5 [&_textarea]:pt-3 [&_textarea]:pb-1.5 [&_textarea]:font-sans [&_textarea]:text-body [&_textarea]:leading-normal [&_textarea]:text-foreground [&_textarea]:outline-none [&_textarea]:placeholder:text-foreground-muted [&_textarea]:placeholder:overflow-hidden [&_textarea]:placeholder:text-ellipsis [&_textarea]:placeholder:whitespace-nowrap",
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

/** Below this width of the box, what is `extra` at its foot gives way to the rest. */
const COMPOSER_NARROW = "@max-[30rem]/composer:hidden";

/**
 * A tool at the foot of the composer: an icon alone, with what it does as `label`. An `extra`
 * one (something that can be done another way) is left out while the box is narrow, so the
 * model's name and the send button keep their room.
 */
export function ComposerTool({
  label,
  extra = false,
  className,
  children,
  ...props
}: Omit<ButtonProps, "variant" | "size" | "aria-label" | "title"> & {
  label: string;
  extra?: boolean;
}): React.ReactElement {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      className={cn(
        "size-8 shrink-0 rounded-full text-foreground-muted hover:bg-surface-hover/65 hover:text-foreground",
        extra && COMPOSER_NARROW,
        className,
      )}
      {...props}
    >
      {children}
    </Button>
  );
}

/** Around something else at the composer's foot that gives way while the box is narrow. */
export function ComposerExtra({ children }: { children: React.ReactNode }): React.ReactElement {
  return <span className={cn("inline-flex shrink-0 items-center", COMPOSER_NARROW)}>{children}</span>;
}

/**
 * While the agent works, before the send button (which then queues the text for the next turn):
 * puts the text into the turn that is running. Its name shortens while the box is narrow.
 */
export function ComposerSteerButton({
  isZh,
  sending = false,
  disabled,
  onClick,
  "data-testid": testId,
}: {
  isZh: boolean;
  sending?: boolean;
  disabled?: boolean;
  onClick: () => void;
  "data-testid"?: string;
}): React.ReactElement {
  const label = isZh
    ? "插队发送：现在就让它看到，不打断正在做的事 (⌘/Ctrl+Enter)"
    : "Steer: seen now, without stopping what runs (⌘/Ctrl+Enter)";
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="shrink-0 gap-1 disabled:opacity-40"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      {sending ? <Loader2 className="animate-spin" /> : <Zap />}
      {isZh ? (
        <>
          <span className={COMPOSER_NARROW}>插队发送</span>
          <span className="hidden @max-[30rem]/composer:inline">插队</span>
        </>
      ) : (
        <span>Steer</span>
      )}
    </Button>
  );
}

export interface ComposerSendButtonProps {
  isZh: boolean;
  sending?: boolean;
  disabled?: boolean;
  /** While the agent works the text waits for the next turn: said on hover and read out. */
  queues?: boolean;
  onClick: () => void;
  "data-testid"?: string;
}

export function ComposerSendButton({
  isZh,
  sending = false,
  disabled,
  queues = false,
  onClick,
  "data-testid": testId,
}: ComposerSendButtonProps): React.ReactElement {
  const label = sending
    ? isZh
      ? "发送中…"
      : "Sending…"
    : queues
      ? isZh
        ? "排队：这一轮做完后发出"
        : "Queue: sent when this turn ends"
      : isZh
        ? "发送"
        : "Send";
  return (
    <Button
      variant="default"
      size="icon-sm"
      className="shrink-0 disabled:opacity-40"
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

/** Stops the running turn, at the end of the `ComposerSeat`. */
export function ComposerStopButton({
  isZh,
  stopping = false,
  onClick,
  "data-testid": testId,
}: {
  isZh: boolean;
  stopping?: boolean;
  onClick: () => void;
  "data-testid"?: string;
}): React.ReactElement {
  return (
    <Button
      variant="outline"
      size="sm"
      className="shrink-0"
      data-testid={testId}
      disabled={stopping}
      onClick={onClick}
    >
      {stopping ? (isZh ? "正在停下…" : "Stopping…") : isZh ? "停下" : "Stop"}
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
