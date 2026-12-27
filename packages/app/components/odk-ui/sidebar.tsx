import * as React from "react";
import { ChevronDown, PanelLeftClose, PanelLeftOpen, Plus, Settings } from "lucide-react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { ListCount } from "./layout";
import {
  Menu,
  MenuPopup,
  MenuTrigger,
  Tooltip,
  TooltipPopup,
  TooltipProvider,
  TooltipTrigger,
} from "./overlays";
import { PANE_GAP, PANE_LOOK, PANE_RESIZER, PaneGroupContext, usePaneGroup } from "./panes";
import { UnstyledAction } from "./patterns";
import { StatusDot } from "./surfaces";

/**
 * ODK Sidebar: the desktop's way around the app. Folded it is a column of icons; open it says
 * their names and holds the chats. The page stands beside it as one `AppSheet`.
 */

const SidebarFoldedContext = React.createContext(true);

const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** Its name beside it while the sidebar is folded. */
function Named({
  label,
  shortcut,
  children,
}: {
  label: string;
  shortcut?: string;
  children: React.ReactElement;
}) {
  if (!React.useContext(SidebarFoldedContext)) return children;
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipPopup side="right" sideOffset={8}>
        {label}
        {shortcut ? <span className="ml-2 text-muted-foreground">{shortcut}</span> : null}
      </TooltipPopup>
    </Tooltip>
  );
}

function IconAction({
  label,
  testId,
  current,
  onClick,
  children,
}: {
  label: string;
  testId?: string;
  current?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const folded = React.useContext(SidebarFoldedContext);
  return (
    <Named label={label}>
      <UnstyledAction
        data-testid={testId}
        aria-label={label}
        title={folded ? undefined : label}
        aria-current={current ? "page" : undefined}
        onClick={onClick}
        className={cn(
          "flex shrink-0 items-center justify-center rounded-[10px] transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-[18px] [&_svg]:stroke-[1.8]",
          folded ? "size-10" : "size-8",
          current ? "bg-accent text-foreground" : "text-muted-foreground",
          focusRing,
        )}
      >
        {children}
      </UnstyledAction>
    </Named>
  );
}

export interface SidebarItem<T extends string = string> {
  id: T;
  label: string;
  icon: React.ReactNode;
  count?: number;
  countLabel?: string;
  testId?: string;
}

export function AppSidebar<T extends string>({
  testId,
  label,
  folded,
  onFoldedChange,
  account,
  search,
  create,
  items,
  value,
  onSelect,
  glances,
  computer,
  settings,
  dragStyle,
  noDragStyle,
  children,
}: {
  testId?: string;
  /** For screen readers: 主导航栏 */
  label: string;
  folded: boolean;
  onFoldedChange: (folded: boolean) => void;
  /** Who and where: the avatar, with the space's name while open. */
  account: React.ReactNode;
  /** Beside `account` while open; folded, the lists have their own. */
  search?: { label: string; shortcut: string; testId?: string; onOpen: () => void };
  /** The one thing to start here. */
  create?: {
    label: string;
    shortcut?: string;
    testId?: string;
    onCreate: () => void;
    /** `MenuItem`s: what else can be made, behind the arrow while open. */
    more?: React.ReactNode;
    moreLabel?: string;
  };
  items: readonly SidebarItem<T>[];
  /** The page that shows; `null` for one that isn't among `items`. */
  value: T | null;
  onSelect: (id: T) => void;
  /** Folded: `SidebarGlance`s, who works or waits while the chats are out of sight. */
  glances?: React.ReactNode;
  /** At the foot while open. */
  computer?: { name: string; online: boolean; onOpen?: () => void } | null;
  settings: { label: string; current: boolean; testId?: string; onOpen: () => void };
  /** The desktop app moves its window by the empty parts. */
  dragStyle?: React.CSSProperties;
  noDragStyle?: React.CSSProperties;
  /** The chats, while open. */
  children?: React.ReactNode;
}): React.ReactElement {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const foldLabel = folded
    ? isZh ? "展开侧栏" : "Open the sidebar"
    : isZh ? "收起侧栏" : "Fold the sidebar";
  const fold = (
    <IconAction
      label={foldLabel}
      testId="sidebar-fold"
      onClick={() => onFoldedChange(!folded)}
    >
      {folded ? <PanelLeftOpen /> : <PanelLeftClose />}
    </IconAction>
  );
  const openSettings = (
    <IconAction
      label={settings.label}
      testId={settings.testId}
      current={settings.current}
      onClick={settings.onOpen}
    >
      <Settings />
    </IconAction>
  );
  const nav = (
    <nav
      aria-label={isZh ? "页面" : "Pages"}
      style={noDragStyle}
      className={cn("flex shrink-0 flex-col", folded ? "items-center gap-1" : "gap-0.5 px-2.5")}
    >
      {items.map((item) => {
        const active = item.id === value;
        const count = (
          <ListCount
            small={folded}
            count={item.count ?? 0}
            testId={item.testId ? `${item.testId}-badge` : undefined}
            label={item.countLabel}
          />
        );
        return (
          <Named key={item.id} label={item.label}>
            <UnstyledAction
              data-testid={item.testId}
              data-active={active ? "true" : "false"}
              aria-current={active ? "page" : undefined}
              aria-label={folded ? item.label : undefined}
              onClick={() => onSelect(item.id)}
              className={cn(
                "relative flex shrink-0 items-center rounded-[10px] border transition-colors [&_svg]:size-[18px] [&_svg]:shrink-0 [&_svg]:stroke-[1.8]",
                folded ? "size-10 justify-center" : "h-[34px] gap-2.5 px-2.5 text-left text-[13.5px]",
                active
                  ? "border-border bg-surface font-medium text-foreground shadow-xs/5"
                  : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground",
                focusRing,
              )}
            >
              {item.icon}
              {folded ? (
                <span className="absolute -top-1 left-[calc(100%-15px)] flex">{count}</span>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {count}
                </>
              )}
            </UnstyledAction>
          </Named>
        );
      })}
    </nav>
  );

  return (
    <SidebarFoldedContext.Provider value={folded}>
      <TooltipProvider delay={150}>
        <aside
          data-testid={testId}
          data-folded={folded ? "true" : "false"}
          data-tauri-drag-region={dragStyle ? true : undefined}
          aria-label={label}
          style={dragStyle}
          className={cn(
            "box-border flex h-full shrink-0 flex-col bg-canvas select-none",
            folded ? "w-[60px] items-center gap-1 pt-2.5 pb-3" : "w-[296px] pt-2.5",
          )}
        >
          {folded ? (
            <>
              <div style={noDragStyle}>{account}</div>
              {create ? (
                <Named label={create.label} shortcut={create.shortcut}>
                  <UnstyledAction
                    data-testid={create.testId}
                    aria-label={create.label}
                    style={noDragStyle}
                    onClick={create.onCreate}
                    className={cn(
                      "my-1 flex size-10 shrink-0 items-center justify-center rounded-[10px] bg-primary text-primary-foreground transition-opacity hover:opacity-90",
                      focusRing,
                    )}
                  >
                    <Plus size={18} strokeWidth={1.9} />
                  </UnstyledAction>
                </Named>
              ) : null}
              {nav}
              <div
                style={noDragStyle}
                className="flex min-h-0 w-full flex-col items-center gap-[7px] overflow-y-auto overscroll-contain [scrollbar-width:none] empty:hidden"
              >
                {glances}
              </div>
              <div className="min-h-0 flex-1" data-tauri-drag-region={dragStyle ? true : undefined} />
              <div style={noDragStyle} className="flex shrink-0 flex-col items-center gap-1">
                {openSettings}
                {fold}
              </div>
            </>
          ) : (
            <>
              <div style={noDragStyle} className="mb-2 flex shrink-0 items-center gap-2 px-2.5">
                <div className="min-w-0 flex-1">{account}</div>
                {search ? (
                  <UnstyledAction
                    data-testid={search.testId}
                    aria-label={search.label}
                    title={search.label}
                    onClick={search.onOpen}
                    className={cn(
                      "flex h-8 shrink-0 items-center rounded-[10px] border border-border bg-surface px-2.5 text-xs text-muted-foreground shadow-xs/5 transition-colors hover:text-foreground",
                      focusRing,
                    )}
                  >
                    {search.shortcut}
                  </UnstyledAction>
                ) : null}
              </div>
              {create ? (
                <div style={noDragStyle} className="mx-2.5 mb-2 flex h-9 shrink-0 overflow-hidden rounded-[10px] bg-primary text-primary-foreground">
                  <UnstyledAction
                    data-testid={create.testId}
                    title={create.shortcut ? `${create.label} (${create.shortcut})` : create.label}
                    onClick={create.onCreate}
                    className={cn(
                      "flex min-w-0 flex-1 items-center justify-center gap-2 text-[13.5px] font-medium transition-opacity hover:opacity-85 focus-visible:ring-inset",
                      create.more && "pl-9",
                      focusRing,
                    )}
                  >
                    <Plus size={16} strokeWidth={1.9} />
                    {create.label}
                  </UnstyledAction>
                  {create.more ? (
                    <Menu>
                      <MenuTrigger
                        render={
                          <UnstyledAction
                            data-testid={create.testId ? `${create.testId}-more` : undefined}
                            aria-label={create.moreLabel}
                            title={create.moreLabel}
                            className={cn(
                              "flex w-9 shrink-0 items-center justify-center border-l border-primary-foreground/15 transition-opacity hover:opacity-85 focus-visible:ring-inset",
                              focusRing,
                            )}
                          />
                        }
                      >
                        <ChevronDown size={15} strokeWidth={1.9} />
                      </MenuTrigger>
                      <MenuPopup align="end" className="w-48">
                        {create.more}
                      </MenuPopup>
                    </Menu>
                  ) : null}
                </div>
              ) : null}
              {nav}
              <div
                style={noDragStyle}
                className="mt-2.5 flex min-h-0 flex-1 flex-col border-t border-border pt-1"
              >
                {children}
              </div>
              <div
                style={noDragStyle}
                className="flex h-11 shrink-0 items-center gap-0.5 border-t border-border pr-2 pl-2.5"
              >
                {computer ? (
                  <UnstyledAction
                    data-testid="sidebar-computer"
                    onClick={computer.onOpen}
                    className={cn(
                      "mr-auto flex h-8 min-w-0 items-center gap-2 rounded-[10px] px-2 text-[12.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
                      focusRing,
                    )}
                  >
                    <StatusDot tone={computer.online ? "ok" : "err"} size="sm" />
                    <span className="truncate">{computer.name}</span>
                    {computer.online ? null : (
                      <span className="shrink-0">{isZh ? "未连接" : "Not connected"}</span>
                    )}
                  </UnstyledAction>
                ) : (
                  <span className="flex-1" />
                )}
                {openSettings}
                {fold}
              </div>
            </>
          )}
        </aside>
      </TooltipProvider>
    </SidebarFoldedContext.Provider>
  );
}

/** One chat in sight of the folded sidebar: an `AgentFigure`, and a dot while it waits. */
export function SidebarGlance({
  testId,
  label,
  picture,
  asking = false,
  onOpen,
}: {
  testId?: string;
  /** Who, and what about: 首页改版，正在改导航 */
  label: string;
  picture: React.ReactNode;
  asking?: boolean;
  onOpen: () => void;
}): React.ReactElement {
  return (
    <Named label={label}>
      <UnstyledAction
        data-testid={testId}
        data-asking={asking ? "true" : undefined}
        aria-label={label}
        onClick={onOpen}
        className={cn(
          "relative h-9 w-10 shrink-0 rounded-[10px] transition-opacity hover:opacity-85",
          focusRing,
        )}
      >
        {picture}
        {asking ? (
          <span
            aria-hidden="true"
            className="absolute -top-[3px] -right-[3px] size-2.5 rounded-full bg-danger ring-2 ring-sidebar"
          />
        ) : null}
      </UnstyledAction>
    </Named>
  );
}

/** What a desktop app stands on: the canvas, under its `AppSidebar` and `AppSheet`. */
export function AppGround({
  className,
  ...props
}: React.ComponentProps<"div">): React.ReactElement {
  return (
    <div
      className={cn(
        "relative box-border flex h-full min-h-0 w-full overflow-hidden bg-canvas font-sans text-foreground",
        className,
      )}
      {...props}
    />
  );
}

/** Something in the `AppSheet` brings panes of its own. */
const PanesClaimedContext = React.createContext(false);

/**
 * The page beside an `AppSidebar`: its panes, side by side on the ground and a little apart.
 * A `ListPane` and an `AppMain` in it are panes by themselves.
 */
export function AppSheet({
  underTitleBar = false,
  children,
}: {
  /** The window's own bar is right above. */
  underTitleBar?: boolean;
  children?: React.ReactNode;
}): React.ReactElement {
  const [claims, setClaims] = React.useState(0);
  const claim = React.useCallback(() => {
    setClaims((n) => n + 1);
    return () => setClaims((n) => n - 1);
  }, []);
  return (
    <PaneGroupContext.Provider value={claim}>
      <PanesClaimedContext.Provider value={claims > 0}>
        <div
          data-testid="app-sheet"
          className={cn(
            "mr-2 mb-2 box-border flex min-h-0 min-w-0 flex-1",
            PANE_GAP,
            !underTitleBar && "mt-2",
          )}
        >
          {children}
        </div>
      </PanesClaimedContext.Provider>
    </PaneGroupContext.Provider>
  );
}

/**
 * What is open, in an `AppSheet`: one pane. When what it holds brings panes of its own (a
 * `ListDetailPage`, `AppPanes`), it only gives them their place.
 */
export function AppMain({
  className,
  ...props
}: React.ComponentProps<"main">): React.ReactElement {
  const claimed = React.useContext(PanesClaimedContext);
  return (
    <main
      className={cn(
        "@container/main box-border flex min-h-0 min-w-0 flex-1 flex-col",
        claimed ? PANE_GAP : cn("overflow-hidden", PANE_LOOK),
        className,
      )}
      {...props}
    />
  );
}

/** Panes side by side in an `AppMain`: each child is an `AppPane`, with an `AppPaneResizer` between two. */
export function AppPanes({
  className,
  ...props
}: React.ComponentProps<"div">): React.ReactElement {
  usePaneGroup(true);
  return <div className={cn("flex min-h-0 min-w-0 flex-1", PANE_GAP, className)} {...props} />;
}

/** One pane among `AppPanes`: a chat, the side panel beside it. */
export function AppPane({
  className,
  ...props
}: React.ComponentProps<"section">): React.ReactElement {
  return (
    <section
      className={cn("box-border flex min-h-0 flex-col overflow-hidden", PANE_LOOK, className)}
      {...props}
    />
  );
}

/** The handle between two `AppPane`s. It stands in the gap between them and shows while it is used. */
export function AppPaneResizer({
  resizing = false,
  className,
  ...props
}: React.ComponentProps<"div"> & { resizing?: boolean }): React.ReactElement {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      tabIndex={0}
      className={cn(
        "group relative z-10 flex shrink-0 cursor-col-resize touch-none select-none items-center justify-center focus:outline-none",
        PANE_RESIZER,
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-full w-0.5 rounded-full transition-colors",
          resizing
            ? "bg-brand"
            : "bg-transparent group-hover:bg-brand/60 group-focus-visible:bg-brand",
        )}
      />
    </div>
  );
}
