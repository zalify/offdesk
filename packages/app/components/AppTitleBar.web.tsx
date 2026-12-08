import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { TerminalInfo } from "@offdesk/shared";
import { Code2, Columns2, FileText, GitBranch, LayoutTemplate, MessageCircle, Pin, Shapes, SquareTerminal, X } from "lucide-react";
import { colors } from "@/lib/colors";
import { botForTerminal, useTerminalBots } from "@/lib/botsStore";
import { displayTerminalTitle } from "@/lib/displayTerminalTitle";
import type { PinnedTerminal } from "@/lib/pinnedTerminals";
import { sessionState } from "@/lib/sessionList";
import {
  HOVER_SWITCH_DELAY_MS,
  isFineMousePointer,
  useSidebarHoverPreferences,
} from "@/lib/sidebarHoverPreferences";
import { isTauri, isTauriMobile, detectOS } from "@/lib/platform";
import type { StageArtifactKind } from "@/lib/artifactStage";
import type { PageId } from "@/lib/titleTabs";
import { BotAvatar } from "./BotAvatar.web";
import { ContextMenu } from "./ContextMenu";
import { WindowControls } from "./WindowControls";
import "./Primitives.css";
import "./AppTitleBar.css";

export interface TitleTabArtifact {
  id: string;
  title: string;
  kind: StageArtifactKind;
  /** Docked beside the workbench: the tab stays, marked, and re-opens it as a page. */
  docked: boolean;
}

export interface TitlePinsProps {
  /** In pin order; `terminal` is null while its machine is not loaded. */
  items: Array<{ pin: PinnedTerminal; terminal: TerminalInfo | null }>;
  /** The terminal the workbench has focused. */
  focusedId: string | null;
  onJump: (terminalId: string) => void;
  /** Removes the pin only; the terminal keeps running. */
  onUnpin: (terminalId: string) => void;
}

export interface TitleTabsProps {
  pins?: TitlePinsProps;
  page: PageId;
  artifacts: TitleTabArtifact[];
  onSelectPage: (page: "assistant" | "workbench") => void;
  onSelectArtifact: (id: string) => void;
  onCloseArtifact: (id: string) => void;
}

function ArtifactKindIcon({ kind }: { kind: StageArtifactKind }) {
  const props = { size: 14, "aria-hidden": true, className: "odk-titletab-icon" } as const;
  if (kind === "html") return <LayoutTemplate {...props} />;
  if (kind === "svg") return <Shapes {...props} />;
  if (kind === "mermaid") return <GitBranch {...props} />;
  if (kind === "markdown") return <FileText {...props} />;
  return <Code2 {...props} />;
}

const NO_DRAG = { WebkitAppRegion: "no-drag" } as React.CSSProperties;

// Its own component so the "working" timer re-renders the pins and nothing else.
function TitlePins({ pins, showingWorkbench }: { pins: TitlePinsProps; showingWorkbench: boolean }) {
  const { bots } = useTerminalBots();
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  // "Working" lasts a minute; refresh like the sidebar does.
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setTick((n) => n + 1), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const now = Date.now();

  // Hover switches like a sidebar row. A pending dwell reads the latest props when it fires, so
  // re-renders never have to cancel or restart it.
  const { hoverSwitchTerminal } = useSidebarHoverPreferences();
  const pinsRef = useRef(pins);
  pinsRef.current = pins;
  const groupRef = useRef<HTMLDivElement>(null);
  const hoverTimerRef = useRef<number | null>(null);
  // Set when something disappears from under a still mouse (a pin, the menu): the mouseenter that
  // follows is not the user's. Cleared once the pointer leaves the pin group.
  const hoverHeldRef = useRef(false);
  const clearHover = useCallback(() => {
    if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = null;
  }, []);
  const holdHover = useCallback(() => {
    clearHover();
    hoverHeldRef.current = true;
  }, [clearHover]);
  const scheduleHover = (id: string) => {
    clearHover();
    if (!isFineMousePointer()) return;
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      const latest = pinsRef.current;
      if (latest.items.some((item) => item.pin.id === id && item.terminal)) latest.onJump(id);
    }, HOVER_SWITCH_DELAY_MS);
  };
  useEffect(() => clearHover, [clearHover]);
  // The group's own mouseleave is not enough: the group can vanish, or the pointer never entered it.
  useEffect(() => {
    const release = (event: PointerEvent) => {
      if (!groupRef.current?.contains(event.target as Node)) hoverHeldRef.current = false;
    };
    window.addEventListener("pointermove", release, true);
    return () => window.removeEventListener("pointermove", release, true);
  }, []);
  // Every way of removing a pin (×, middle-click, menu, keyboard) ends here, before the browser
  // reports the neighbour that slid under the mouse.
  const previousItemsRef = useRef(pins.items);
  useLayoutEffect(() => {
    const removed = previousItemsRef.current.some(
      ({ pin }) => !pins.items.some((item) => item.pin.id === pin.id),
    );
    previousItemsRef.current = pins.items;
    if (removed) holdHover();
  }, [pins.items, holdHover]);
  const closeMenu = useCallback(() => {
    holdHover();
    setMenu(null);
  }, [holdHover]);

  if (pins.items.length === 0) return null;
  return (
    <div
      ref={groupRef}
      className="odk-titlepins"
      role="group"
      aria-label="固定的终端"
      onMouseLeave={() => {
        hoverHeldRef.current = false;
      }}
    >
      {pins.items.map(({ pin, terminal }) => {
        const bot = botForTerminal(bots, pin.id);
        const botName = bot && !bot.archived_at ? bot.name : null;
        const title = botName ?? (terminal ? displayTerminalTitle(terminal) : pin.title);
        const state = terminal ? sessionState(terminal, now) : "offline";
        const current = showingWorkbench && pins.focusedId === pin.id;
        const tooltip = terminal
          ? `${title}\n${terminal.cwd}${state === "offline" ? "\n离线" : ""}`
          : `${title}\n机器未连接`;
        return (
          <span
            key={pin.id}
            className="odk-titletab-wrap"
            style={NO_DRAG}
            onMouseEnter={(event) => {
              if (!hoverSwitchTerminal || current || !terminal || menu !== null) return;
              // A held button is a drag (e.g. a text selection) passing over the bar.
              if (event.buttons !== 0 || hoverHeldRef.current) return;
              scheduleHover(pin.id);
            }}
            onMouseLeave={clearHover}
            onContextMenu={(event) => {
              event.preventDefault();
              clearHover();
              setMenu({ id: pin.id, x: event.clientX, y: event.clientY });
            }}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                pins.onUnpin(pin.id);
              }
            }}
            onMouseDown={(event) => {
              clearHover();
              if (event.button === 1) event.preventDefault();
            }}
          >
            <button
              type="button"
              data-testid={`title-pin-${pin.id}`}
              data-pin-id={pin.id}
              data-state={state}
              aria-current={current ? "true" : undefined}
              title={tooltip}
              className="odk-titletab odk-titletab--pin"
              style={NO_DRAG}
              onClick={() => pins.onJump(pin.id)}
            >
              {botName ? (
                <BotAvatar name={botName} size={14} />
              ) : (
                <Pin size={14} aria-hidden className="odk-titletab-icon" />
              )}
              <span className="odk-titletab-label">{title}</span>
              {state === "waiting" && <span className="odk-titlepin-waiting">等你</span>}
              {state === "working" && <span role="img" aria-label="运行中" className="odk-titlepin-working" />}
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label={`取消固定 ${title}`}
              title="取消固定"
              data-testid={`title-pin-close-${pin.id}`}
              className="odk-titletab-close"
              style={{ position: "absolute", right: 4, top: 4, color: colors.fg2, ...NO_DRAG }}
              onClick={() => pins.onUnpin(pin.id)}
            >
              <X size={12} aria-hidden />
            </button>
          </span>
        );
      })}
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          items={[{ label: "取消固定", onClick: () => pins.onUnpin(menu.id) }]}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}

function TitleTabs({ tabs }: { tabs: TitleTabsProps }) {
  const { bots } = useTerminalBots();
  const unread = useMemo(() => bots.filter((b) => b.unread && !b.archived_at).length, [bots]);
  const { page } = tabs;
  const artifactId = typeof page === "object" ? page.artifact : null;

  // Arrow keys move between tabs and pins (the tabs are one tab stop each, so the strip stays quick to cross).
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Delete" || event.key === "Backspace") {
      const focused = (document.activeElement as HTMLElement | null)?.dataset;
      if (focused?.artifactId) {
        event.preventDefault();
        tabs.onCloseArtifact(focused.artifactId);
      } else if (focused?.pinId) {
        event.preventDefault();
        tabs.pins?.onUnpin(focused.pinId);
      }
      return;
    }
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"], [data-pin-id]'));
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    const next = buttons[(at + (event.key === "ArrowRight" ? 1 : buttons.length - 1)) % buttons.length];
    next?.focus();
  };

  return (
    <div className="odk-titletabs" role="tablist" aria-label="Pages" data-testid="title-tabs" onKeyDown={onKeyDown}>
      <button
        type="button"
        role="tab"
        aria-selected={page === "assistant"}
        data-testid="title-tab-assistant"
        className="odk-titletab odk-titletab--page"
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        onClick={() => tabs.onSelectPage("assistant")}
      >
        <MessageCircle size={14} aria-hidden className="odk-titletab-icon" />
        <span className="odk-titletab-label">助理</span>
        {unread > 0 && page !== "assistant" && (
          <span aria-label={`${unread} 个未读`} data-testid="title-tab-assistant-unread" className="odk-titletab-count">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={page === "workbench"}
        data-testid="title-tab-workbench"
        className="odk-titletab odk-titletab--page"
        style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
        onClick={() => tabs.onSelectPage("workbench")}
      >
        <SquareTerminal size={14} aria-hidden className="odk-titletab-icon" />
        <span className="odk-titletab-label">终端</span>
      </button>
      {tabs.pins && <TitlePins pins={tabs.pins} showingWorkbench={page === "workbench"} />}
      {tabs.artifacts.map((art) => {
        const active = artifactId === art.id;
        return (
          <span
            key={art.id}
            className="odk-titletab-wrap"
            data-active={active ? "true" : undefined}
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
            onAuxClick={(event) => {
              if (event.button === 1) {
                event.preventDefault();
                tabs.onCloseArtifact(art.id);
              }
            }}
            onMouseDown={(event) => {
              // Middle-click would start autoscroll before auxclick fires.
              if (event.button === 1) event.preventDefault();
            }}
          >
            <button
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`title-tab-artifact-${art.id}`}
              data-artifact-id={art.id}
              data-docked={art.docked ? "true" : undefined}
              title={art.title}
              className="odk-titletab odk-titletab--artifact"
              onClick={() => tabs.onSelectArtifact(art.id)}
            >
              <ArtifactKindIcon kind={art.kind} />
              <span className="odk-titletab-label">{art.title}</span>
              {art.docked && <Columns2 size={12} aria-label="并排中" className="odk-titletab-icon" />}
            </button>
            <button
              type="button"
              tabIndex={-1}
              aria-label={`关闭 ${art.title}`}
              title="关闭"
              data-testid={`title-tab-artifact-close-${art.id}`}
              className="odk-titletab-close"
              style={{ position: "absolute", right: 4, top: 4, color: active ? colors.fg1 : colors.fg2 }}
              onClick={() => tabs.onCloseArtifact(art.id)}
            >
              <X size={12} aria-hidden />
            </button>
          </span>
        );
      })}
    </div>
  );
}

function AppTitleBarComponent({
  isMobile,
  onOpenSettings,
  tabs,
}: {
  isMobile: boolean;
  onOpenSettings?: () => void;
  /** Desktop only: the page tab strip. Absent while there is no workbench to switch pages on. */
  tabs?: TitleTabsProps;
}) {
  // Tauri mobile (Android/iOS) has no window to manage and no tab strip.
  if (isTauriMobile()) return null;
  const tauriDesktop = isTauri();
  const showTabs = Boolean(tabs) && !isMobile;
  // Desktop web has no window chrome, so the bar exists only to host the tabs.
  if (!tauriDesktop && !showTabs) return null;
  const isMac = tauriDesktop && detectOS() === "macos";

  return (
    <div
      data-testid="app-title-bar"
      data-tauri-drag-region={tauriDesktop ? true : undefined}
      style={{
        display: "flex",
        alignItems: "stretch",
        borderBottom: `1px solid ${colors.lineSoft}`,
        background: colors.bg1,
        flexShrink: 0,
        minHeight: isMobile ? 44 : 36,
        userSelect: "none",
        ...(tauriDesktop ? { WebkitAppRegion: "drag" } : null),
      } as React.CSSProperties}
    >
      {isMac && (
        // Native macOS traffic lights overlay this gutter (titleBarStyle: Overlay).
        <div data-tauri-drag-region style={{ width: 78, flexShrink: 0 }} />
      )}
      {showTabs && tabs && (
        <div style={{ display: "flex", alignItems: "center", minWidth: 0, flex: "0 1 auto", paddingLeft: isMac ? 0 : 8 }}>
          <TitleTabs tabs={tabs} />
        </div>
      )}
      {/* Stays draggable when the strip is full. */}
      <div data-tauri-drag-region={tauriDesktop ? true : undefined} style={{ flex: 1, minWidth: 48 }} />
      {tauriDesktop && onOpenSettings && (
        <button type="button" aria-label="Settings" title="Settings" onClick={onOpenSettings}
          className="odk-text-btn" style={{ alignSelf: "center", marginRight: 8, WebkitAppRegion: "no-drag" } as React.CSSProperties}>
          settings
        </button>
      )}
      {tauriDesktop && <WindowControls position="right" />}
    </div>
  );
}

export const AppTitleBar = memo(AppTitleBarComponent);
