"use client";

/**
 * Page layouts and the parts they are made of, named for what they are for.
 *
 * A shell says once how its screen is laid out (`PageFrameProvider`); a page fills
 * `ListDetailPage`, `ListHeader`, `ListRow`, `DetailBar`… with its own content and never asks
 * which device it is on. What differs between the phone, the foldable and the desktop (sizes,
 * the way back, opening over the list or beside it) lives here and nowhere else.
 * The catalogue with an example is in docs/STYLEGUIDE.md › Page Layouts.
 */
import * as React from "react";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Search,
  X,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { useVisualViewport } from "@/lib/hooks";
import { useI18n } from "@/lib/i18n";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { nativePadsSafeArea } from "@/lib/usePhoneKeyboardOpen";
import { Button, IconButton, Input, SearchInput, type ButtonProps } from "./controls";
import {
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Menu,
  MenuPopup,
  MenuTrigger,
  Sheet,
  SheetPopup,
} from "./overlays";
import { UnstyledAction } from "./patterns";

// ── What the shell says about its screen ────────────────────────────────────

/** `touch`: phone and foldable. `dense`: the desktop. */
export type Density = "touch" | "dense";

export interface PageFrame {
  density: Density;
  /** What is picked opens beside the list; otherwise over the whole screen. */
  split: boolean;
  /** The avatar in front of the page's name, where the shell has no rail for it. */
  account?: React.ReactNode;
  /** The navigation under the list, where it stands there. */
  navigation?: React.ReactNode;
  /** The list's width beside the detail; the desktop's by default. */
  listWidthClassName?: string;
}

const DESKTOP_FRAME: PageFrame = { density: "dense", split: true };

const PageFrameContext = React.createContext<PageFrame>(DESKTOP_FRAME);

export function PageFrameProvider({
  frame,
  children,
}: {
  frame: PageFrame;
  children?: React.ReactNode;
}) {
  return <PageFrameContext.Provider value={frame}>{children}</PageFrameContext.Provider>;
}

export function usePageFrame(): PageFrame {
  return React.useContext(PageFrameContext);
}

interface DetailFrame {
  density: Density;
  /** In a chat's side panel: a lower bar. */
  panel: boolean;
  onBack?: () => void;
  onClose?: () => void;
  expanded: boolean;
  onToggleExpanded?: () => void;
}

const DetailFrameContext = React.createContext<DetailFrame | null>(null);

/** What the place a detail is shown in gives it; `density` for parts that aren't in odk-ui yet. */
export function useDetailFrame(): DetailFrame {
  const page = usePageFrame();
  return (
    React.useContext(DetailFrameContext) ?? {
      density: page.density,
      panel: false,
      expanded: false,
    }
  );
}

/**
 * Puts a detail (its `DetailBar` and content) in a chat's side panel. The panel says what its
 * bar offers: going back, closing, or taking the whole window.
 */
export function DetailPanel({
  density,
  onBack,
  onClose,
  expanded = false,
  onToggleExpanded,
  children,
}: {
  density: Density;
  onBack?: () => void;
  onClose?: () => void;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  children?: React.ReactNode;
}) {
  return (
    <DetailFrameContext.Provider
      value={{ density, panel: true, onBack, onClose, expanded, onToggleExpanded }}
    >
      {children}
    </DetailFrameContext.Provider>
  );
}

/**
 * Something opened from within a detail (a terminal in the list of terminals, a folder in a
 * folder): the way back leads to where it was opened, on every screen.
 */
export function DetailStep({
  onBack,
  children,
}: {
  onBack: () => void;
  children?: React.ReactNode;
}) {
  const frame = useDetailFrame();
  return (
    <DetailFrameContext.Provider value={{ ...frame, onBack }}>
      {children}
    </DetailFrameContext.Provider>
  );
}

// ── Pages ───────────────────────────────────────────────────────────────────

/**
 * What was picked in a list (a task, a doc) over the whole phone screen, like a chat. It
 * follows the visible part of the screen, so what is at its foot sits right on the keyboard
 * and the bar stays at the top.
 */
export function PhonePage({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}) {
  const viewport = useVisualViewport();
  const padded = nativePadsSafeArea();
  // What it showed stays while it slides away
  const shown = React.useRef(children);
  if (open) shown.current = children;
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <SheetPopup
        side="right"
        showCloseButton={false}
        initialFocus={false}
        aria-label={title}
        style={
          !padded && viewport && viewport.height > 0
            ? { top: viewport.offsetTop, height: viewport.height }
            : undefined
        }
        className={cn(
          "w-screen max-w-none border-0 bg-surface",
          !padded && "pt-[env(safe-area-inset-top)]",
        )}
      >
        {shown.current}
      </SheetPopup>
    </Sheet>
  );
}

/**
 * A list, and what is picked in it: beside the list on the foldable and the desktop, over the
 * whole screen on a phone. The way back and the button that gives the detail the list's room
 * are in the detail's `DetailBar` without the page doing anything.
 */
export function ListDetailPage({
  label,
  testId,
  list,
  detail,
  placeholder,
  onCloseDetail,
  alwaysBack = false,
}: {
  /** The page's name, for screen readers. */
  label: string;
  testId?: string;
  /** `ListHeader`, maybe `FilterChips`, then `ListBody`. */
  list: React.ReactNode;
  /** `null` while nothing is picked. */
  detail: React.ReactNode | null;
  /** What to do next, where the detail will be: 选一个产出，在这里看内容. */
  placeholder: string;
  onCloseDetail: () => void;
  /** The detail was opened from another one: it also needs a way back beside the list. */
  alwaysBack?: boolean;
}) {
  const { density, split, navigation, listWidthClassName } = usePageFrame();
  const [expanded, setExpanded] = React.useState(false);
  const hasDetail = Boolean(detail);
  if (expanded && !hasDetail) setExpanded(false);
  const showBack = !split || alwaysBack;
  const frame: DetailFrame = {
    density,
    panel: false,
    onBack: showBack ? onCloseDetail : undefined,
    expanded,
    onToggleExpanded: split ? () => setExpanded((prev) => !prev) : undefined,
  };
  return (
    <section
      data-testid={testId}
      aria-label={label}
      className="relative flex h-full min-h-0 min-w-0 flex-1 overflow-hidden bg-background-secondary font-sans text-foreground"
    >
      <div
        className={cn(
          "min-h-0 min-w-0 flex-col",
          split && expanded && hasDetail ? "hidden" : "flex",
          split
            ? cn(
                "shrink-0 border-r border-border-outline/80 bg-sidebar/95",
                listWidthClassName ?? "w-[296px]",
              )
            : "flex-1 bg-surface",
        )}
      >
        {list}
        {navigation}
      </div>
      <DetailFrameContext.Provider value={frame}>
        {split ? (
          <div
            data-testid="page-detail"
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface"
          >
            {hasDetail ? (
              detail
            ) : (
              <DetailMessage testId="detail-placeholder">{placeholder}</DetailMessage>
            )}
          </div>
        ) : (
          <PhonePage open={hasDetail} onClose={onCloseDetail} title={label}>
            {detail}
          </PhonePage>
        )}
      </DetailFrameContext.Provider>
    </section>
  );
}

// ── The list ────────────────────────────────────────────────────────────────

/**
 * The one row over every list: the avatar (where the shell has no rail), the page's name,
 * search, then the page's own buttons (`ListHeaderAction`), + last.
 */
export function ListHeader({
  testId,
  title,
  busy = false,
  search,
  children,
}: {
  /** Prefix: `<testId>-list-header`, `-search-toggle`, `-search`. */
  testId: string;
  /** Text, or a menu or segments that say what is listed. */
  title: React.ReactNode;
  busy?: boolean;
  /** The magnifier opens a field under the row; Escape or a second press closes and clears it. */
  search?: { label: string; query: string; onQueryChange: (next: string) => void };
  children?: React.ReactNode;
}) {
  const { density, account } = usePageFrame();
  const { locale } = useI18n();
  const touch = density === "touch";
  const [searchOpen, setSearchOpen] = React.useState(false);
  const closeSearch = () => {
    setSearchOpen(false);
    search?.onQueryChange("");
  };
  return (
    <div data-testid={`${testId}-list-header`} className="shrink-0">
      <div
        data-tauri-drag-region
        className={cn(
          "box-border flex h-[52px] w-full items-center",
          touch ? "gap-1.5 pr-2 pl-3" : "gap-0.5 pr-2 pl-1.5",
        )}
      >
        {account}
        {typeof title === "string" ? (
          <h2
            data-tauri-drag-region
            className={cn(
              "m-0 min-w-0 flex-1 truncate px-2 font-semibold text-foreground",
              touch ? "text-[17px]" : "text-[15px]",
            )}
          >
            {title}
          </h2>
        ) : (
          <div className="min-w-0 flex-1" data-tauri-drag-region>
            {title}
          </div>
        )}
        {busy ? (
          <Loader2
            size={14}
            aria-label={locale === "zh-CN" ? "正在刷新" : "Refreshing"}
            className="mr-1 shrink-0 animate-spin text-muted-foreground"
          />
        ) : null}
        {search ? (
          <ListHeaderAction
            label={search.label}
            active={searchOpen}
            aria-pressed={searchOpen}
            data-testid={`${testId}-search-toggle`}
            onClick={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
          >
            <Search />
          </ListHeaderAction>
        ) : null}
        {children}
      </div>
      {search && searchOpen ? (
        <div className={cn("pb-2", touch ? "px-3.5 pt-0.5" : "px-2.5")}>
          <SearchInput
            size={touch ? undefined : "sm"}
            value={search.query}
            onChange={(e) => search.onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && !isImeComposingEvent(e)) closeSearch();
            }}
            placeholder={search.label}
            aria-label={search.label}
            autoFocus
            data-testid={`${testId}-search`}
          />
        </div>
      ) : null}
    </div>
  );
}

type BarButtonProps = Omit<
  React.ComponentProps<typeof IconButton>,
  "size" | "variant" | "aria-label" | "title"
> & {
  /** What it does: read out, and shown on hover. */
  label: string;
  /** Its keys, shown on hover: ⌘T */
  shortcut?: string;
};

/** A button in a `ListHeader`; pass the icon alone, its size comes with the screen. */
export function ListHeaderAction({ label, shortcut, className, ...props }: BarButtonProps) {
  const touch = usePageFrame().density === "touch";
  return (
    <IconButton
      variant="ghost"
      size={touch ? "icon-lg" : "icon-sm"}
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={cn(
        "shrink-0 [&_svg]:stroke-[1.8]",
        touch ? "[&_svg]:size-5" : "[&_svg]:size-[17px]",
        className,
      )}
      {...props}
    />
  );
}

/** The page's name as a menu, for the `title` of a `ListHeader`: which list, which computer. */
export function ListTitleMenu({
  label,
  title,
  leading,
  testId,
  children,
}: {
  /** What it changes, for screen readers: 切换电脑. */
  label: string;
  title: string;
  /** Before the name: a state. */
  leading?: React.ReactNode;
  testId?: string;
  /** What to choose from; without it the name is only a name. */
  children?: React.ReactNode;
}) {
  const touch = usePageFrame().density === "touch";
  const look = cn(
    "inline-flex max-w-full items-center rounded-lg px-2 text-left font-semibold text-foreground",
    touch ? "h-9 gap-2 text-[17px]" : "h-8 gap-1.5 text-[15px]",
  );
  const name = (
    <>
      {leading}
      <span className="min-w-0 truncate">{title}</span>
    </>
  );
  if (!children) {
    return (
      <h2 data-testid={testId} data-tauri-drag-region className={cn(look, "m-0")}>
        {name}
      </h2>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        data-testid={testId}
        aria-label={`${title} · ${label}`}
        className={cn(
          look,
          "cursor-pointer transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-accent",
        )}
      >
        {name}
        <ChevronDown
          size={touch ? 16 : 14}
          strokeWidth={2}
          aria-hidden="true"
          className="-ml-0.5 shrink-0 text-muted-foreground"
        />
      </MenuTrigger>
      <MenuPopup align="start" className="w-60">
        {children}
      </MenuPopup>
    </Menu>
  );
}

export interface FilterChip<Id extends string> {
  id: Id;
  label: string;
}

/** One row of kinds or states; one of them is on. It scrolls sideways when they don't fit. */
export function FilterChips<Id extends string>({
  label,
  testId,
  items,
  value,
  onChange,
}: {
  /** What they choose between: 类型. */
  label: string;
  /** Prefix: `<testId>-filters`, `<testId>-filter-<id>`. */
  testId: string;
  items: readonly FilterChip<Id>[];
  value: Id;
  onChange: (next: Id) => void;
}) {
  const touch = usePageFrame().density === "touch";
  return (
    <div
      role="group"
      aria-label={label}
      data-testid={`${testId}-filters`}
      className={cn(
        "scrollbar-hidden flex shrink-0 items-center overflow-x-auto",
        // Small phones: closer together, so a row that nearly fits does
        touch ? "gap-1.5 px-4 pt-0.5 pb-2.5 max-[379px]:gap-1" : "gap-1 px-3 pb-2",
      )}
    >
      {items.map((item) => {
        const on = item.id === value;
        return (
          <UnstyledAction
            key={item.id}
            aria-pressed={on}
            data-testid={`${testId}-filter-${item.id}`}
            onClick={() => onChange(item.id)}
            className={cn(
              "inline-flex shrink-0 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              touch ? "h-8 px-3.5 text-[13px] max-[379px]:px-2.5" : "h-[26px] px-2.5 text-xs",
              on
                ? "bg-foreground font-medium text-background"
                : "bg-accent text-muted-foreground hover:text-foreground",
            )}
          >
            {item.label}
          </UnstyledAction>
        );
      })}
    </div>
  );
}

/** The scrolling part of a list. */
export function ListBody({ testId, children }: { testId?: string; children?: React.ReactNode }) {
  return (
    <div
      role="list"
      data-testid={testId}
      className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain pb-2"
    >
      {children}
    </div>
  );
}

/** The line over a group of rows; with `onToggle` it folds them and says how many there are. */
export function ListSectionHeading({
  label,
  count,
  tone = "default",
  collapsed = false,
  onToggle,
  testId,
}: {
  label: string;
  count?: number;
  tone?: "default" | "danger";
  collapsed?: boolean;
  onToggle?: () => void;
  testId?: string;
}) {
  const touch = usePageFrame().density === "touch";
  if (!onToggle) {
    return (
      <h3
        data-testid={testId}
        className={cn(
          "m-0 shrink-0 font-normal",
          tone === "danger" ? "text-danger" : "text-muted-foreground",
          touch ? "px-[18px] pt-3 pb-1 text-xs" : "px-3.5 pt-2.5 pb-1 text-[11.5px]",
        )}
      >
        {label}
      </h3>
    );
  }
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <UnstyledAction
      data-testid={testId}
      aria-expanded={!collapsed}
      onClick={onToggle}
      className={cn(
        "flex shrink-0 items-center text-left text-muted-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        touch
          ? "mx-2 mt-1.5 min-h-11 gap-1.5 rounded-xl px-2.5 text-[13px]"
          : "mx-1.5 mt-1.5 min-h-8 gap-1.5 rounded-[10px] px-2 text-xs",
      )}
    >
      <Chevron size={touch ? 15 : 13} strokeWidth={2} aria-hidden="true" className="shrink-0" />
      <span className="min-w-0 truncate">{label}</span>
      {count === undefined ? null : <span className="tabular-nums">{count}</span>}
    </UnstyledAction>
  );
}

/**
 * One thing in a list: a picture or a control, its name, and a second line about it. Its text
 * is as wide as the row; what is at the end of a line stays while the rest is cut off.
 */
export function ListRow({
  testId,
  icon,
  control,
  title,
  badge,
  meta,
  metaEnd,
  trailing,
  ended = false,
  active = false,
  onOpen,
}: {
  testId?: string;
  /** An icon; it gets a tile of its own. */
  icon?: React.ReactNode;
  /** In place of the icon, something with a press of its own: a `ListRowMenu`. */
  control?: React.ReactNode;
  title: string;
  /** Right after the name: what is being done to it now. */
  badge?: React.ReactNode;
  /** Who and when, or what is happening. */
  meta?: React.ReactNode;
  /** At the end of the second line: when it is due. */
  metaEnd?: { label: string; hint?: string; tone?: "default" | "danger" };
  /** At the end of the row: a count, a state. */
  trailing?: React.ReactNode;
  /** Nothing is left to do about it. */
  ended?: boolean;
  /** It is the one shown beside the list; never marked where it opens over the list. */
  active?: boolean;
  onOpen: () => void;
}) {
  const { density, split } = usePageFrame();
  const touch = density === "touch";
  const on = split && active;
  return (
    <div
      role="listitem"
      data-testid={testId}
      data-active={on ? "" : undefined}
      className={cn(
        "flex shrink-0 items-start transition-colors",
        touch ? "mx-2 rounded-xl" : "mx-1.5 rounded-[10px]",
        on ? "bg-brand/10" : "hover:bg-accent active:bg-accent",
      )}
    >
      {control ? (
        <span className={cn("flex shrink-0 pt-[3px]", touch ? "pl-1" : "pl-0.5")}>{control}</span>
      ) : null}
      <UnstyledAction
        onClick={onOpen}
        aria-current={on ? "true" : undefined}
        className={cn(
          "flex min-w-0 flex-1 items-center rounded-[inherit] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          control
            ? touch
              ? "gap-3 py-[9px] pr-2.5 pl-1"
              : "gap-2.5 py-2 pr-2 pl-0.5"
            : touch
              ? "gap-3 px-2.5 py-2.5"
              : "gap-2.5 px-2 py-[7px]",
        )}
      >
        {icon && !control ? (
          <span
            aria-hidden="true"
            className={cn(
              "flex shrink-0 items-center justify-center [&_svg]:stroke-[1.7]",
              touch
                ? "size-10 rounded-[10px] [&_svg]:size-[18px]"
                : "size-8 rounded-lg [&_svg]:size-[15px]",
              on ? "bg-brand/10 text-brand" : "bg-foreground/5 text-muted-foreground",
            )}
          >
            {icon}
          </span>
        ) : null}
        <span className={cn("flex min-w-0 flex-1 flex-col", touch ? "gap-1" : "gap-[3px]")}>
          <span className="flex min-w-0 items-center gap-1.5">
            <span
              className={cn(
                "min-w-0 truncate font-medium leading-tight",
                touch ? "text-[15px]" : "text-[13.5px]",
                ended ? "text-muted-foreground line-through" : "text-foreground",
              )}
            >
              {title}
            </span>
            {badge}
          </span>
          {meta || metaEnd ? (
            <span
              className={cn(
                "flex min-w-0 items-center gap-2 leading-tight text-muted-foreground",
                touch ? "text-[13px]" : "text-xs",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{meta}</span>
              {metaEnd ? (
                <span
                  title={metaEnd.hint}
                  className={cn(
                    "shrink-0 tabular-nums",
                    metaEnd.tone === "danger" && "text-danger",
                  )}
                >
                  {metaEnd.label}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
        {trailing}
      </UnstyledAction>
    </div>
  );
}

/**
 * The picture in front of a row as a menu of its own, for a `ListRow`'s `control`: the state of
 * a task. Without choices it only shows the state.
 */
export function ListRowMenu({
  label,
  icon,
  children,
}: {
  /** What it says: 状态：进行中. */
  label: string;
  icon: React.ReactNode;
  children?: React.ReactNode;
}) {
  const touch = usePageFrame().density === "touch";
  const look = cn(
    "inline-flex shrink-0 items-center justify-center rounded-lg",
    touch ? "size-9 [&_svg]:size-[18px]" : "size-7 [&_svg]:size-[15px]",
  );
  if (!children) {
    return (
      <span role="img" aria-label={label} title={label} className={look}>
        {icon}
      </span>
    );
  }
  return (
    <Menu>
      <MenuTrigger
        aria-label={label}
        title={label}
        className={cn(
          look,
          "cursor-pointer transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        )}
      >
        {icon}
      </MenuTrigger>
      <MenuPopup align="start">{children}</MenuPopup>
    </Menu>
  );
}

/**
 * A short, fixed set of places to go (the parts of a computer, its folders), where `ListRow` is
 * for things people make: a card of rows under the thumb, plain rows on the desktop.
 */
export function ListLinks({ label, children }: { label: string; children?: React.ReactNode }) {
  const touch = usePageFrame().density === "touch";
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "flex shrink-0 flex-col",
        touch
          ? "mx-3.5 divide-y divide-border overflow-hidden rounded-2xl border border-border-outline bg-surface"
          : "mx-1.5 gap-0.5",
      )}
    >
      {children}
    </div>
  );
}

/** One place in `ListLinks`: its icon, its name, and at the end how it is doing. */
export function ListLink({
  testId,
  icon,
  title,
  value,
  tone = "default",
  active = false,
  hint,
  onOpen,
}: {
  testId?: string;
  icon: React.ReactNode;
  title: string;
  /** 14 个在运行 */
  value?: string;
  /** `danger`: it needs the person. */
  tone?: "default" | "danger";
  active?: boolean;
  /** Shown on hover: a full path. */
  hint?: string;
  onOpen: () => void;
}) {
  const { density, split } = usePageFrame();
  const touch = density === "touch";
  const on = split && active;
  return (
    <UnstyledAction
      data-testid={testId}
      data-active={on ? "" : undefined}
      aria-current={on ? "true" : undefined}
      title={hint}
      onClick={onOpen}
      className={cn(
        "flex w-full min-w-0 shrink-0 items-center text-left text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        touch
          ? "min-h-[50px] gap-3 px-3.5 text-[15px] [&>svg]:size-[19px]"
          : "min-h-9 gap-2.5 rounded-[10px] px-2.5 text-[13.5px] [&>svg]:size-4",
        "[&>svg]:shrink-0 [&>svg]:stroke-[1.7]",
        on
          ? "bg-brand/10 font-medium [&>svg]:text-brand"
          : "hover:bg-accent active:bg-accent [&>svg]:text-muted-foreground",
      )}
    >
      {icon}
      <span className="min-w-0 flex-1 truncate">{title}</span>
      {value ? (
        <span
          className={cn(
            "max-w-[60%] shrink-0 truncate font-normal",
            touch ? "text-[13px]" : "text-xs",
            tone === "danger" ? "text-danger" : "text-muted-foreground",
          )}
        >
          {value}
        </span>
      ) : null}
      {split ? null : <ChevronRight aria-hidden="true" className="-mr-1 size-4! opacity-60" />}
    </UnstyledAction>
  );
}

/** In place of the rows when there are none: still loading, or why, and what to do about it. */
export function ListEmpty({
  testId,
  loading = false,
  tone = "default",
  children,
  action,
}: {
  testId?: string;
  loading?: boolean;
  tone?: "default" | "danger";
  children?: React.ReactNode;
  action?: React.ReactNode;
}) {
  const { locale } = useI18n();
  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 px-4 py-10 text-[13px] text-muted-foreground">
        <Loader2 size={14} className="animate-spin" />
        <span>{locale === "zh-CN" ? "正在加载…" : "Loading…"}</span>
      </div>
    );
  }
  return (
    <div
      data-testid={testId}
      role={tone === "danger" ? "alert" : undefined}
      className={cn(
        "flex flex-col items-center gap-3 px-6 py-10 text-center text-[13px] leading-relaxed",
        tone === "danger" ? "text-danger" : "text-muted-foreground",
      )}
    >
      <span className="max-w-[260px]">{children}</span>
      {action}
    </div>
  );
}

// ── What is picked ──────────────────────────────────────────────────────────

/**
 * The bar over what is open, as tall as the row over the list: the way back, what it is
 * (`children`), its buttons, the button that gives it the list's room, and ⋯.
 */
export function DetailBar({
  children,
  actions,
  menu,
}: {
  /** `DetailTitle`, or segments that switch how it is shown. */
  children?: React.ReactNode;
  /** `DetailBarAction`s and at most one or two buttons with text. */
  actions?: React.ReactNode;
  /** A `DetailBarMenu`: always last. */
  menu?: React.ReactNode;
}) {
  const { density, panel, onBack, onClose, expanded, onToggleExpanded } = useDetailFrame();
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  return (
    <div
      data-tauri-drag-region
      data-testid="detail-bar"
      className={cn(
        "@container/detailbar box-border flex shrink-0 items-center gap-1 border-b border-border bg-surface",
        panel ? "h-11" : "h-[52px]",
        density === "touch" ? "px-2" : "px-3",
      )}
    >
      {onBack ? (
        <DetailBarAction label={isZh ? "返回" : "Back"} data-testid="detail-back" onClick={onBack}>
          <ArrowLeft />
        </DetailBarAction>
      ) : null}
      <div className="flex min-w-0 flex-1 items-center gap-1" data-tauri-drag-region>
        {children}
      </div>
      {actions}
      {onToggleExpanded ? (
        <DetailBarAction
          label={
            expanded
              ? panel
                ? isZh
                  ? "退出全屏"
                  : "Exit full screen"
                : isZh
                  ? "显示列表"
                  : "Show the list"
              : isZh
                ? "展开"
                : "Expand"
          }
          data-testid="detail-expand"
          onClick={onToggleExpanded}
        >
          {expanded ? <Minimize2 /> : <Maximize2 />}
        </DetailBarAction>
      ) : null}
      {menu}
      {onClose ? (
        <DetailBarAction
          label={isZh ? "关闭" : "Close"}
          data-testid="detail-close"
          onClick={onClose}
        >
          <X />
        </DetailBarAction>
      ) : null}
    </div>
  );
}

/** A button in a `DetailBar`; pass the icon alone, its size comes with the screen. */
export function DetailBarAction({ label, shortcut, className, ...props }: BarButtonProps) {
  const touch = useDetailFrame().density === "touch";
  return (
    <IconButton
      variant="ghost"
      size={touch ? "icon-lg" : "icon-sm"}
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={cn(
        "shrink-0 [&_svg]:stroke-[1.8]",
        touch ? "[&_svg]:size-[19px]" : "[&_svg]:size-4",
        className,
      )}
      {...props}
    />
  );
}

/** A button with text in a `DetailBar`; `primary` is the one thing to do next. */
export function DetailBarButton({
  primary = false,
  busy = false,
  children,
  ...props
}: Omit<ButtonProps, "variant" | "size"> & { primary?: boolean; busy?: boolean }) {
  return (
    <Button
      type="button"
      variant={primary ? "default" : "outline"}
      size="sm"
      className="mr-1 shrink-0"
      {...props}
    >
      {busy ? <Loader2 className="animate-spin" /> : null}
      {children}
    </Button>
  );
}

/** ⋯: what is seldom needed, deleting last. */
export function DetailBarMenu({
  testId,
  anchorRef,
  children,
}: {
  testId?: string;
  /** For something that opens where the menu was. */
  anchorRef?: React.Ref<HTMLButtonElement>;
  children: React.ReactNode;
}) {
  const { locale } = useI18n();
  return (
    <Menu>
      <MenuTrigger
        ref={anchorRef}
        render={
          <DetailBarAction
            label={locale === "zh-CN" ? "更多操作" : "More actions"}
            data-testid={testId}
          />
        }
      >
        <MoreHorizontal />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-[190px]">
        {children}
      </MenuPopup>
    </Menu>
  );
}

/** The name of what is open; with `onRename`, pressing it changes it. */
export function DetailTitle({
  value,
  onRename,
  testId,
}: {
  value: string;
  onRename?: (next: string) => void;
  testId?: string;
}) {
  const { density } = useDetailFrame();
  const { locale } = useI18n();
  const [draft, setDraft] = React.useState<string | null>(null);
  const cancelled = React.useRef(false);
  const touch = density === "touch";
  const text = cn(
    "min-w-0 truncate font-semibold text-foreground",
    touch ? "text-base" : "text-sm",
  );
  if (draft !== null && onRename) {
    return (
      <Input
        autoFocus
        size={touch ? undefined : "sm"}
        value={draft}
        aria-label={locale === "zh-CN" ? "名称" : "Name"}
        data-testid={testId ? `${testId}-input` : undefined}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const next = draft.trim();
          if (!cancelled.current && next && next !== value) onRename(next);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (isImeComposingEvent(e)) return;
          if (e.key === "Enter") e.currentTarget.blur();
          else if (e.key === "Escape") {
            e.stopPropagation();
            cancelled.current = true;
            e.currentTarget.blur();
          }
        }}
        className="max-w-[420px] min-w-0 flex-1"
      />
    );
  }
  if (!onRename) {
    return (
      <span data-testid={testId} className={cn(text, "px-1.5")}>
        {value}
      </span>
    );
  }
  return (
    <UnstyledAction
      data-testid={testId}
      title={locale === "zh-CN" ? "点一下改名" : "Click to rename"}
      onClick={() => {
        cancelled.current = false;
        setDraft(value);
      }}
      className={cn(
        text,
        "cursor-text rounded-md px-1.5 text-left leading-8 transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      )}
    >
      {value}
    </UnstyledAction>
  );
}

/** The name as the first line of what is being written, as large as when it is read. */
export function DetailTitleField({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
}) {
  return (
    <Input
      unstyled
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={placeholder}
      className="w-full shrink-0 [&_input]:h-auto [&_input]:w-full [&_input]:bg-transparent [&_input]:p-0 [&_input]:text-xl [&_input]:leading-7 [&_input]:font-semibold [&_input]:text-foreground [&_input]:outline-none [&_input]:placeholder:text-muted-foreground/70"
    />
  );
}

/** Beside the name, for what saves by itself: 保存中…, then 已保存. */
export function DetailSaveState({ state }: { state?: "saving" | "saved" | (string & {}) | null }) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  if (state !== "saving" && state !== "saved") return null;
  return (
    <span
      role="status"
      className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground"
    >
      {state === "saved" ? <Check size={13} className="text-success" /> : null}
      <span className={cn(state === "saved" && "hidden @min-[480px]/detailbar:inline")}>
        {state === "saved" ? (isZh ? "已保存" : "Saved") : isZh ? "保存中…" : "Saving…"}
      </span>
    </span>
  );
}

/** Text to read or write, in a column that stays easy to read on a wide screen. */
export function DetailBody({
  className,
  children,
}: {
  /** For the column: its gaps, or `flex-1` for a field that takes the height. */
  className?: string;
  children?: React.ReactNode;
}) {
  const touch = useDetailFrame().density === "touch";
  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain",
        touch ? "px-5 py-4" : "px-6 py-5",
      )}
    >
      <div className={cn("mx-auto flex w-full max-w-[740px] flex-1 flex-col", className)}>
        {children}
      </div>
    </div>
  );
}

/** `ListRow`s (or `ListEmpty`) as the content of a detail, in the same column as `DetailBody`. */
export function DetailRows({ testId, children }: { testId?: string; children?: React.ReactNode }) {
  const touch = useDetailFrame().density === "touch";
  return (
    <div
      data-testid={testId}
      className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain"
    >
      <div
        role="list"
        className={cn(
          "mx-auto flex w-full max-w-[760px] flex-1 flex-col",
          touch ? "py-1.5" : "px-2 py-2.5",
        )}
      >
        {children}
      </div>
    </div>
  );
}

/** One line in the middle of the detail: nothing picked, still loading, or what went wrong. */
export function DetailMessage({
  loading = false,
  tone = "default",
  testId,
  children,
}: {
  loading?: boolean;
  tone?: "default" | "danger";
  testId?: string;
  children?: React.ReactNode;
}) {
  const { locale } = useI18n();
  return (
    <div
      data-testid={testId}
      role={tone === "danger" ? "alert" : undefined}
      className={cn(
        "flex min-h-0 flex-1 items-center justify-center gap-2 p-6 text-center text-sm",
        tone === "danger" ? "text-danger" : "text-muted-foreground",
      )}
    >
      {loading ? <Loader2 size={14} className="shrink-0 animate-spin" /> : null}
      <span>{children ?? (locale === "zh-CN" ? "正在加载…" : "Loading…")}</span>
    </div>
  );
}

/** Asks once before something that can't be undone. */
export function ConfirmDialog({
  title,
  description,
  action,
  open,
  onClose,
  onConfirm,
  testId = "confirm-action",
}: {
  /** The question, with the name of what it is about: 结束「构建」？ */
  title: string;
  /** What will happen. */
  description: string;
  /** The verb on the button: 结束. */
  action: string;
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<unknown> | unknown;
  /** On the button that does it. */
  testId?: string;
}) {
  const { locale } = useI18n();
  const [busy, setBusy] = React.useState(false);
  // The words stay while the dialog closes
  const shown = React.useRef({ title, description });
  if (open) shown.current = { title, description };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()} className="max-w-sm">
      <DialogHeader>
        <DialogTitle>{shown.current.title}</DialogTitle>
      </DialogHeader>
      <DialogBody>
        <p className="m-0 text-sm text-muted-foreground">{shown.current.description}</p>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
          {locale === "zh-CN" ? "取消" : "Cancel"}
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={busy}
          data-testid={testId}
          onClick={() => {
            setBusy(true);
            void Promise.resolve(onConfirm()).finally(() => {
              setBusy(false);
              onClose();
            });
          }}
        >
          {action}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** Asks once before something that can't be brought back is deleted. */
export function ConfirmDeleteDialog({
  name,
  open,
  onClose,
  onDelete,
}: {
  /** What it is called. */
  name: string;
  open: boolean;
  onClose: () => void;
  onDelete: () => Promise<unknown> | unknown;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  return (
    <ConfirmDialog
      title={isZh ? `删除「${name}」？` : `Delete “${name}”?`}
      description={isZh ? "删除后无法恢复。" : "This can't be undone."}
      action={isZh ? "删除" : "Delete"}
      open={open}
      onClose={onClose}
      onConfirm={onDelete}
      testId="confirm-delete"
    />
  );
}
