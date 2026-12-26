"use client";

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";
import { useOdkUiStore, type OdkActionState } from "@/lib/odkUiStore";
import { Button, type ButtonProps } from "./controls";
import { Badge, Spinner } from "./surfaces";

export interface NavRowProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  tone?: "default" | "accent";
  density?: "compact" | "default" | "comfortable";
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
}

/**
 * ODK NavRow — unified interactive list/navigation row primitive.
 * Replaces all hand-written `<button>` sidebar items, thread rows, file rows,
 * command palette rows, and task rows across desktop and mobile views.
 */
export const NavRow = React.forwardRef<HTMLButtonElement, NavRowProps>(
  (
    {
      active = false,
      tone = "default",
      density = "default",
      leading,
      trailing,
      className,
      children,
      type = "button",
      ...props
    },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      data-slot="odk-nav-row"
      data-active={active ? "" : undefined}
      className={cn(
        "group relative flex w-full shrink-0 cursor-pointer items-center gap-2 rounded-lg border text-left font-sans outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50",
        density === "compact" && "min-h-7 px-2 py-1 text-[13px]",
        density === "default" && "min-h-8 px-2.5 py-1.5 text-[13.5px]",
        density === "comfortable" && "min-h-10 px-3 py-2 text-sm",
        tone === "accent"
          ? "border-brand/25 bg-brand/5 font-medium text-brand hover:bg-brand/10"
          : active
            ? "border-border bg-card font-medium text-foreground shadow-xs/5"
            : "border-transparent bg-transparent font-normal text-foreground-secondary hover:bg-accent hover:text-foreground",
        className,
      )}
      {...props}
    >
      {leading}
      <span className="flex min-w-0 flex-1 items-center gap-2">{children}</span>
      {trailing}
    </button>
  ),
);
NavRow.displayName = "OdkNavRow";

export interface SelectableCardProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
}

/**
 * ODK SelectableCard — unified radio/option card primitive for settings,
 * accent themes, agent pickers, and provider cards.
 */
export const SelectableCard = React.forwardRef<
  HTMLButtonElement,
  SelectableCardProps
>(({ selected = false, className, type = "button", ...props }, ref) => (
  <button
    ref={ref}
    type={type}
    data-slot="odk-selectable-card"
    data-selected={selected ? "" : undefined}
    className={cn(
      "relative flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left font-sans outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50",
      selected
        ? "border-brand bg-card text-foreground ring-1 ring-brand/20 shadow-xs/5"
        : "border-border-outline bg-background text-foreground-secondary hover:border-border-strong hover:bg-surface-hover/50 hover:text-foreground",
      className,
    )}
    {...props}
  />
));
SelectableCard.displayName = "OdkSelectableCard";

export interface BotAvatarTileProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  avatar: React.ReactNode;
  active?: boolean;
  dashed?: boolean;
  statusIndicator?: React.ReactNode;
}

/**
 * ODK BotAvatarTile — circular Bot avatar button with optional status badge and label.
 */
export const BotAvatarTile = React.forwardRef<
  HTMLButtonElement,
  BotAvatarTileProps
>(
  (
    {
      label,
      avatar,
      active = false,
      dashed = false,
      statusIndicator,
      className,
      type = "button",
      ...props
    },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      data-slot="odk-bot-tile"
      data-active={active ? "" : undefined}
      className={cn(
        "group flex w-[50px] shrink-0 cursor-pointer flex-col items-center gap-1 rounded-lg border-0 bg-transparent p-1 font-sans outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
      {...props}
    >
      <span
        className={cn(
          "relative inline-flex size-10 items-center justify-center rounded-full border text-sm font-semibold transition-all",
          dashed
            ? "border-dashed border-border bg-transparent text-muted-foreground group-hover:border-foreground/40 group-hover:bg-accent group-hover:text-foreground"
            : active
              ? "border-primary bg-card text-foreground ring-2 ring-primary/25 shadow-xs"
              : "border-border bg-card text-foreground shadow-xs/5 group-hover:border-foreground/30",
        )}
      >
        {avatar}
        {statusIndicator}
      </span>
      <span
        className={cn(
          "w-full truncate text-center text-[11px] leading-tight",
          active
            ? "font-semibold text-foreground"
            : "font-medium text-muted-foreground group-hover:text-foreground",
        )}
      >
        {label}
      </span>
    </button>
  ),
);
BotAvatarTile.displayName = "OdkBotAvatarTile";

export interface ActionChipProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  tone?: "default" | "brand" | "danger";
}

/**
 * ODK ActionChip — compact pill/chip trigger (Relay status pill, breadcrumb item,
 * inline disclosure toggle, quick prompt chip, attachment preview tile).
 */
export const ActionChip = React.forwardRef<HTMLButtonElement, ActionChipProps>(
  (
    {
      active = false,
      tone = "default",
      className,
      type = "button",
      ...props
    },
    ref,
  ) => (
    <button
      ref={ref}
      type={type}
      data-slot="odk-action-chip"
      className={cn(
        "inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 font-sans text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50",
        tone === "brand" &&
          "border-brand bg-card text-foreground ring-1 ring-brand/20 shadow-2xs hover:bg-surface-hover/40",
        tone === "danger" &&
          "border-destructive/30 bg-destructive/8 text-destructive-foreground hover:bg-destructive/14",
        tone === "default" &&
          (active
            ? "border-brand bg-card text-foreground ring-1 ring-brand/20 shadow-2xs"
            : "border-border-outline bg-surface text-foreground-secondary hover:border-border-strong hover:bg-surface-hover/50 hover:text-foreground"),
        className,
      )}
      {...props}
    />
  ),
);
ActionChip.displayName = "OdkActionChip";

export interface UnstyledActionProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement> {}

/**
 * ODK UnstyledAction — accessible interactive button wrapper for custom hit targets
 * (e.g. collapsible headers, inline links, file thumbnails, rename triggers) so screen
 * files never emit raw `<button>` tags directly.
 */
export const UnstyledAction = React.forwardRef<
  HTMLButtonElement,
  UnstyledActionProps
>(({ className, type = "button", ...props }, ref) => (
  <button
    ref={ref}
    type={type}
    data-slot="odk-action"
    className={cn(
      "cursor-pointer border-0 bg-transparent p-0 font-sans text-inherit outline-none focus-visible:ring-2 focus-visible:ring-ring",
      className,
    )}
    {...props}
  />
));
UnstyledAction.displayName = "OdkUnstyledAction";

/**
 * ODK ChatEventCard — the outlined card for system events in a conversation
 * (tool calls, context compaction, session hand-offs). One frame, one header
 * layout, so every event card lines up the same way.
 */
export const ChatEventCard = React.forwardRef<
  HTMLDivElement,
  React.HTMLAttributes<HTMLDivElement>
>(({ className, ...props }, ref) => (
  <div
    ref={ref}
    data-slot="odk-chat-event-card"
    className={cn(
      "flex min-w-0 flex-col overflow-hidden rounded-[10px] border border-border-outline bg-background",
      className,
    )}
    {...props}
  />
));
ChatEventCard.displayName = "OdkChatEventCard";

const CHAT_LETTER_TONE = {
  default: "text-foreground-muted",
  info: "text-info-foreground",
  success: "text-success",
  attention: "text-amber-700 dark:text-amber-400",
} as const;
export type ChatLetterTone = keyof typeof CHAT_LETTER_TONE;

/** Longer than this, a letter shows its beginning until it is opened. */
const CHAT_LETTER_FOLD_CHARS = 360;

/**
 * ODK ChatLetter — a message in a chat from somebody else than the two who talk there: another
 * Agent that asks, answers or hands something over. Who it is and what they want on one line,
 * their words in a bubble under it, on the other side from the user's own.
 */
export function ChatLetter({
  picture,
  name,
  onOpenSender,
  openLabel,
  purpose,
  tone = "default",
  reference,
  length = 0,
  isZh,
  children,
  "data-testid": testId,
}: {
  /** Who sent it, 20px. */
  picture: React.ReactNode;
  name: string;
  /** Opens the chat it came from; without it the name is plain text. */
  onOpenSender?: () => void;
  openLabel?: string;
  /** What it is for, in a word: 提问, 回复, 做完了. */
  purpose: string;
  tone?: ChatLetterTone;
  /** The task it is about: ODK-12. */
  reference?: string;
  /** How many characters `children` holds; a long one is folded. */
  length?: number;
  isZh: boolean;
  children: React.ReactNode;
  "data-testid"?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const folds = length > CHAT_LETTER_FOLD_CHARS;
  const who = (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
        {picture}
      </span>
      <span className="min-w-0 truncate text-[13px] font-medium text-foreground">{name}</span>
    </>
  );
  return (
    <div
      data-slot="odk-chat-letter"
      data-testid={testId}
      className="flex w-full max-w-[min(92%,600px)] min-w-0 flex-col items-start gap-1.5"
    >
      <div className="flex max-w-full min-w-0 items-center gap-2 text-xs">
        {onOpenSender ? (
          <UnstyledAction
            title={openLabel}
            aria-label={openLabel}
            onClick={onOpenSender}
            className="-mx-1 -my-0.5 flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-left hover:bg-accent pointer-coarse:-my-3 pointer-coarse:min-h-11"
          >
            {who}
            <ChevronRight size={13} aria-hidden="true" className="shrink-0 text-foreground-muted" />
          </UnstyledAction>
        ) : (
          <span className="flex min-w-0 items-center gap-1.5">{who}</span>
        )}
        <span className={cn("shrink-0", CHAT_LETTER_TONE[tone])}>{purpose}</span>
        {reference ? (
          <Badge variant="mono" size="sm" className="shrink-0">
            {reference}
          </Badge>
        ) : null}
      </div>
      <div className="max-w-full min-w-0 rounded-[5px_16px_16px_16px] border border-border-outline bg-background px-3.5 py-2.5 text-[length:var(--odk-text-body)] leading-[1.55] text-foreground">
        <div
          className={cn(
            "min-w-0",
            folds && !open && "max-h-[8.6rem] overflow-hidden [mask-image:linear-gradient(black_65%,transparent)]",
          )}
        >
          {children}
        </div>
        {folds ? (
          <UnstyledAction
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="mt-1 text-[13px] font-medium text-foreground-secondary hover:text-foreground pointer-coarse:-mb-2.5 pointer-coarse:min-h-11"
          >
            {open ? (isZh ? "收起" : "Show less") : isZh ? "展开全文" : "Show all"}
          </UnstyledAction>
        ) : null}
      </div>
    </div>
  );
}

export interface ChatEventRowProps
  extends Omit<React.HTMLAttributes<HTMLSpanElement>, "title"> {
  /** Short label that never wraps or shrinks (keep it to a few words). */
  label?: React.ReactNode;
  /** Secondary text; takes the remaining width and ends in an ellipsis. */
  detail?: React.ReactNode;
  /** Full text of `detail`, shown as a tooltip when it is cut off. */
  detailTitle?: string;
  /** Monospace row, for tool names and their arguments. */
  mono?: boolean;
  /** Right-aligned time; always one line. */
  time?: React.ReactNode;
  timeTitle?: string;
  /** Right-most slot, e.g. the disclosure chevron. */
  trailing?: React.ReactNode;
}

/**
 * ODK ChatEventRow — dot · label · detail … time · trailing, on a single line.
 * Only `detail` gives way when space runs out: the label, time and trailing
 * slot keep their width, so a narrow screen never folds the time in two.
 */
export function ChatEventRow({
  label,
  detail,
  detailTitle,
  mono = false,
  time,
  timeTitle,
  trailing,
  className,
  ...props
}: ChatEventRowProps) {
  return (
    <span
      data-slot="odk-chat-event-row"
      className={cn(
        "flex min-w-0 items-center gap-2 px-3 text-left text-foreground-muted",
        mono ? "py-1.5 font-mono text-xs" : "py-[7px] text-[13px] font-medium",
        className,
      )}
      {...props}
    >
      <span
        className="inline-block size-1.5 shrink-0 rounded-full bg-foreground-muted/70"
        aria-hidden="true"
      />
      {label ? (
        <span
          className={cn(
            "max-w-[70%] shrink-0 truncate",
            mono && "font-semibold text-foreground-secondary",
          )}
        >
          {label}
        </span>
      ) : null}
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          !mono && "font-normal",
        )}
        title={detailTitle}
      >
        {detail}
      </span>
      {time ? (
        <span
          className="shrink-0 whitespace-nowrap font-mono text-[11px] font-normal tabular-nums"
          title={timeTitle}
        >
          {time}
        </span>
      ) : null}
      {trailing ? (
        <span className="inline-flex shrink-0 items-center">{trailing}</span>
      ) : null}
    </span>
  );
}

export interface ChatEventDisclosureProps {
  /** 15px icon in front of the line. */
  icon?: React.ReactNode;
  /** What happened, in a few words. */
  label: React.ReactNode;
  /** Secondary text after the label; it ends in an ellipsis when space runs out. */
  detail?: React.ReactNode;
  /** Tooltip of the whole line. */
  title?: string;
  open: boolean;
  onToggle: () => void;
  /** Framed body shown under the line while open. */
  children?: React.ReactNode;
  className?: string;
  "data-testid"?: string;
}

/**
 * ODK ChatEventDisclosure — a quiet grey line in a conversation (tool calls,
 * context compaction) that opens its details in a frame below it. On touch
 * screens the hit target is 44px tall and reaches into the gaps around the
 * line, so the line itself doesn't push the messages apart.
 */
export function ChatEventDisclosure({
  icon,
  label,
  detail,
  title,
  open,
  onToggle,
  children,
  className,
  "data-testid": testId,
}: ChatEventDisclosureProps) {
  return (
    <div className={cn("flex min-w-0 flex-col items-start", className)} data-testid={testId}>
      <UnstyledAction
        className="-mx-1.5 -my-1 flex min-h-7 min-w-0 max-w-[calc(100%+12px)] items-center gap-2 rounded-md px-1.5 text-left text-[13px] text-foreground-muted transition-colors hover:text-foreground pointer-coarse:-my-3 pointer-coarse:min-h-11"
        aria-expanded={open}
        title={title}
        onClick={onToggle}
      >
        {icon ? <span className="inline-flex shrink-0">{icon}</span> : null}
        <span className="min-w-0 truncate">{label}</span>
        {detail ? <span className="min-w-0 flex-1 truncate opacity-80">{detail}</span> : null}
        <ChevronRight
          size={14}
          strokeWidth={1.8}
          aria-hidden="true"
          className={cn("shrink-0 transition-transform duration-150", open && "rotate-90")}
        />
      </UnstyledAction>
      {open ? (
        <div className="mt-2.5 w-full min-w-0 overflow-hidden rounded-[10px] border border-border-outline bg-background pointer-coarse:mt-5">
          {children}
        </div>
      ) : null}
    </div>
  );
}

export type NoticeBannerTone = "brand" | "neutral" | "success" | "danger";

export interface NoticeBannerProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "title"> {
  /** 15px icon shown before the title. */
  icon?: React.ReactNode;
  tone?: NoticeBannerTone;
  /** One short sentence: the state, with numbers. */
  title: React.ReactNode;
  /** Optional second line (errors, details). */
  description?: React.ReactNode;
  /** Buttons / selects. On narrow containers they wrap to their own row. */
  actions?: React.ReactNode;
}

const NOTICE_TONE: Record<NoticeBannerTone, string> = {
  brand: "border-brand/25 bg-brand/6",
  neutral: "border-border-outline bg-background-secondary/60",
  success: "border-success/25 bg-success/6",
  danger: "border-danger/30 bg-danger/6",
};

/**
 * Inline notice banner (migration prompts, sync state, warnings).
 *
 * Phone rule: the text always gets the full width. It is a container query, not
 * a viewport one, so the banner also stacks inside a narrow desktop pane:
 * - under 32rem: icon + text on the first row, actions on a second row aligned
 *   with the text (never squeezing the text into a narrow column);
 * - from 32rem: one row, actions on the right.
 */
export const NoticeBanner = React.forwardRef<HTMLDivElement, NoticeBannerProps>(
  (
    { icon, tone = "brand", title, description, actions, className, ...props },
    ref,
  ) => (
    <div ref={ref} className={cn("@container", className)} {...props}>
      <div
        data-slot="odk-notice-banner"
        className={cn(
          "flex flex-col gap-2.5 rounded-xl border px-3.5 py-3 text-xs @lg:flex-row @lg:items-center @lg:py-2.5",
          NOTICE_TONE[tone],
        )}
      >
        <div className="flex min-w-0 flex-1 items-start gap-2 @lg:items-center">
          {icon ? (
            <span className="mt-px flex size-[15px] shrink-0 items-center justify-center @lg:mt-0">
              {icon}
            </span>
          ) : null}
          <div className="odk-selectable min-w-0 flex-1">
            <div className="text-[13px] leading-snug font-medium text-foreground @lg:text-xs">
              {title}
            </div>
            {description ? (
              <div className="mt-0.5 text-[11.5px] leading-snug text-foreground-muted">
                {description}
              </div>
            ) : null}
          </div>
        </div>
        {actions ? (
          <div
            className={cn(
              "flex flex-wrap items-center gap-2 @lg:shrink-0 @lg:flex-nowrap",
              icon ? "pl-[23px] @lg:pl-0" : undefined,
            )}
          >
            {actions}
          </div>
        ) : null}
      </div>
    </div>
  ),
);
NoticeBanner.displayName = "OdkNoticeBanner";

export interface NoticeBannerActionProps
  extends Omit<ButtonProps, "onClick" | "children"> {
  /**
   * Where the tap is recorded in the Zustand UI store (`actionStates`): name the action
   * and its subject, e.g. "task-ai:retry-save:<taskId>". Views showing the same key
   * show the same state.
   */
  actionKey: string;
  onAction: () => unknown;
  /** 11px icon shown before the label (replaced by a spinner while it runs). */
  icon?: React.ReactNode;
  children: React.ReactNode;
  /** The label while it runs, e.g. "重试中…". */
  runningLabel?: React.ReactNode;
  /**
   * Stay disabled once it has run fine (default): the banner is about to go away or
   * change, and a second tap would only repeat it.
   */
  disableWhenDone?: boolean;
}

/**
 * A button in a `NoticeBanner`'s `actions`. A tap is recorded in the Zustand UI store
 * (`runTrackedAction`): while it runs the button shows a spinner and ignores more taps,
 * and the state outlives the banner re-rendering.
 */
export function NoticeBannerAction({
  actionKey,
  onAction,
  ...props
}: NoticeBannerActionProps) {
  const status = useOdkUiStore((s) => s.actionStates[actionKey]?.status);
  const runTrackedAction = useOdkUiStore((s) => s.runTrackedAction);
  return (
    <NoticeBannerActionButton
      status={status ?? "idle"}
      onClick={() => void runTrackedAction(actionKey, onAction)}
      {...props}
    />
  );
}

export interface NoticeBannerActionButtonProps
  extends Omit<NoticeBannerActionProps, "actionKey" | "onAction"> {
  status: OdkActionState["status"] | "idle";
  onClick: () => void;
}

/** What `NoticeBannerAction` shows for a given state (no store; for tests and previews). */
export function NoticeBannerActionButton({
  status,
  onClick,
  icon,
  children,
  runningLabel,
  disableWhenDone = true,
  variant = "outline",
  size = "xs",
  disabled,
  ...props
}: NoticeBannerActionButtonProps) {
  const running = status === "running";
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      data-action-state={status}
      aria-busy={running || undefined}
      disabled={disabled || running || (disableWhenDone && status === "done")}
      onClick={onClick}
      {...props}
    >
      {running ? <Spinner className="size-3" /> : icon}
      <span>{running && runningLabel ? runningLabel : children}</span>
    </Button>
  );
}
