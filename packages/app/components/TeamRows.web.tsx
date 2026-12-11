// The body of the Team list, shared by the sidebar section (TeamSection), the desktop popover
// (TeamList) and the phone Team home (MobileTeamPanel): the dispatcher card on top (its row =
// the Space's manager, status chip, open-asks badge, row menu), members below.
// Only the chrome around it and the touch target size differ.

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { SpaceInfo } from "@offdesk/shared";
import { MoreHorizontal } from "lucide-react";

import { colors } from "@/lib/colors";
import { describeBotError } from "@/lib/botErrors";
import { botStatus, scopeFor, splitTeam, type BotStatusKey } from "@/lib/botsModel";
import { openBotDialog, refreshBots, useTerminalBots } from "@/lib/botsStore";
import { hibernateBot, patchTerminalBot, wakeBot, type TerminalBot } from "@/lib/terminalBotsApi";
import { rem } from "@/lib/rem";
import { BotAvatar } from "./BotAvatar.web";
import { DispatcherCard } from "./DispatcherCard.web";
import "./Primitives.css";

const POLL_MS = 5_000;
const TOUCH_MIN = 44;

const STATUS_COLOR: Record<BotStatusKey, string> = {
  disconnected: colors.danger,
  waking: colors.info,
  hibernated: colors.fg3,
  wake_failed: colors.warn,
  stuck: colors.warn,
  offline: colors.fg3,
  waiting: colors.warn,
  working: colors.ok,
  idle: colors.fg2,
  running: colors.info,
  starting: colors.fg2,
  no_agent: colors.fg3,
};

/** Fresh on mount, then every few seconds while visible (the store itself polls slower). */
export function useTeamPolling(): void {
  useEffect(() => {
    void refreshBots();
    const id = setInterval(() => void refreshBots(), POLL_MS);
    return () => clearInterval(id);
  }, []);
}

export function spaceTitle(spaces: SpaceInfo[], activeSpaceId: string | null): string {
  return activeSpaceId ? spaces.find((s) => s.id === activeSpaceId)?.name ?? "Space" : "Default";
}

export function TeamRows({
  activeSpaceId,
  touch = false,
  onOpenBot,
}: {
  activeSpaceId: string | null;
  /** 44px touch targets (the phone sheet). */
  touch?: boolean;
  /** A Bot row was chosen; the host closes itself and goes to the terminal. */
  onOpenBot: (bot: TerminalBot) => void;
}) {
  const { bots, loaded } = useTerminalBots();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const scope = scopeFor(activeSpaceId, false);
  const scoped = useMemo(
    () =>
      bots.filter((b) =>
        scope.kind === "space" ? b.space_id === scope.id : (b.space_id ?? null) === null,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bots, activeSpaceId],
  );
  const { manager, members } = useMemo(() => splitTeam(scoped), [scoped]);

  const makeManager = async (bot: TerminalBot) => {
    setMenuFor(null);
    try {
      await patchTerminalBot(bot.id, { is_manager: true });
      await refreshBots();
      setError(null);
    } catch (err) {
      setError(describeBotError(err, "设为调度失败").message);
    }
  };

  const openDossier = (bot: TerminalBot) => {
    setMenuFor(null);
    openBotDialog({ kind: "dossier", bot });
  };

  const switchRuntime = (bot: TerminalBot) => {
    setMenuFor(null);
    openBotDialog({ kind: "switch_runtime", bot });
  };

  const cancelBot = (bot: TerminalBot) => {
    setMenuFor(null);
    openBotDialog({ kind: "archive", bot });
  };

  const hibernateRowBot = async (bot: TerminalBot) => {
    setMenuFor(null);
    try {
      await hibernateBot(bot.id);
      await refreshBots();
      setError(null);
    } catch (err) {
      setError(describeBotError(err, "休眠失败").message);
    }
  };

  const wakeRowBot = async (bot: TerminalBot) => {
    setMenuFor(null);
    try {
      await wakeBot(bot.id);
      await refreshBots();
      setError(null);
    } catch (err) {
      setError(describeBotError(err, "唤醒失败").message);
    }
  };

  const toggleKeepAwake = async (bot: TerminalBot) => {
    setMenuFor(null);
    try {
      await patchTerminalBot(bot.id, { keep_awake: !bot.keep_awake });
      await refreshBots();
      setError(null);
    } catch (err) {
      setError(describeBotError(err, "设置保持常驻失败").message);
    }
  };

  const row = (bot: TerminalBot, isManager: boolean) => (
    <TeamRow
      key={bot.id}
      bot={bot}
      isManager={isManager}
      touch={touch}
      menuOpen={menuFor === bot.id}
      onToggleMenu={() => setMenuFor((cur) => (cur === bot.id ? null : bot.id))}
      onOpen={() => onOpenBot(bot)}
      onMakeManager={() => void makeManager(bot)}
      onDossier={() => openDossier(bot)}
      onSwitchRuntime={() => switchRuntime(bot)}
      onHibernate={() => void hibernateRowBot(bot)}
      onWake={() => void wakeRowBot(bot)}
      onToggleKeepAwake={() => void toggleKeepAwake(bot)}
      onCancel={() => cancelBot(bot)}
    />
  );

  const padX = touch ? 16 : 14;

  return (
    <>
      {error ? (
        <div role="alert" style={{ padding: `8px ${padX}px`, fontSize: rem(12), color: colors.err }}>
          {error}
        </div>
      ) : null}

      {!loaded ? (
        <div style={{ padding: 16, fontSize: rem(12), color: colors.fg3 }}>加载中…</div>
      ) : (
        <>
          <DispatcherCard
            activeSpaceId={activeSpaceId}
            touch={touch}
            hasDispatcher={Boolean(manager)}
          >
            {manager ? (
              <section data-testid="team-manager">{row(manager, true)}</section>
            ) : null}
          </DispatcherCard>
          {members.length > 0 ? (
            <section data-testid="team-members">
              <SectionLabel padX={padX}>团队</SectionLabel>
              {members.map((bot) => row(bot, false))}
            </section>
          ) : null}
        </>
      )}
    </>
  );
}

/**
 * The 「…」 menu in the Team header: 新建 Bot (manual Bots; the dispatcher is never created by
 * hand). Opens a small panel under the button; a click anywhere else closes it.
 */
export function TeamHeaderMenu({
  touch = false,
  onNewBot,
  onImportTerminal,
}: {
  touch?: boolean;
  onNewBot: () => void;
  onImportTerminal?: () => void;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <span style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        data-testid="team-header-menu"
        aria-label="Team 的更多操作"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="odk-btn odk-btn--secondary odk-btn--sm"
        style={touch ? { minHeight: TOUCH_MIN, minWidth: TOUCH_MIN, padding: 0 } : { padding: "0 6px" }}
      >
        <MoreHorizontal size={14} aria-hidden />
      </button>
      {open ? (
        <>
          <button
            type="button"
            aria-label="关闭菜单"
            onClick={() => setOpen(false)}
            style={{ all: "unset", position: "fixed", inset: 0, zIndex: 70 }}
          />
          <div
            role="menu"
            data-testid="team-header-menu-panel"
            style={{
              position: "absolute",
              top: "100%",
              right: 0,
              marginTop: 4,
              zIndex: 71,
              minWidth: 164,
              padding: 4,
              display: "flex",
              flexDirection: "column",
              gap: 4,
              background: colors.bg1,
              border: `1px solid ${colors.line}`,
              borderRadius: 8,
              boxShadow: "0 8px 24px rgba(0, 0, 0, 0.18)",
            }}
          >
            <button
              type="button"
              role="menuitem"
              data-testid="team-new-bot"
              className="odk-btn odk-btn--secondary odk-btn--sm"
              style={{ width: "100%", justifyContent: "flex-start", textTransform: "none", ...(touch ? { minHeight: TOUCH_MIN } : null) }}
              onClick={() => {
                setOpen(false);
                onNewBot();
              }}
            >
              新建 Bot
            </button>
            {onImportTerminal ? (
              <button
                type="button"
                role="menuitem"
                data-testid="team-import-terminal"
                className="odk-btn odk-btn--secondary odk-btn--sm"
                style={{ width: "100%", justifyContent: "flex-start", textTransform: "none", ...(touch ? { minHeight: TOUCH_MIN } : null) }}
                onClick={() => {
                  setOpen(false);
                  onImportTerminal();
                }}
              >
                从已有终端导入…
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </span>
  );
}

function SectionLabel({ children, padX }: { children: string; padX: number }) {
  return (
    <div
      style={{
        padding: `10px ${padX}px 4px`,
        fontSize: rem(11),
        color: colors.fg3,
        letterSpacing: "0.04em",
      }}
    >
      {children}
    </div>
  );
}

export function TeamRow({
  bot,
  isManager,
  touch,
  menuOpen,
  onToggleMenu,
  onOpen,
  onMakeManager,
  onDossier,
  onSwitchRuntime,
  onHibernate,
  onWake,
  onToggleKeepAwake,
  onCancel,
}: {
  bot: TerminalBot;
  isManager: boolean;
  touch: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onOpen: () => void;
  onMakeManager: () => void;
  onDossier: () => void;
  onSwitchRuntime?: () => void;
  onHibernate: () => void;
  onWake: () => void;
  onToggleKeepAwake: () => void;
  onCancel: () => void;
}) {
  const status = botStatus(bot);
  const sleepState = bot.sleep_state ?? "active";
  const machineOnline = bot.machine_online !== false;
  const canHibernate = machineOnline && sleepState === "active" && bot.reachable !== false;
  const canWake = machineOnline && (sleepState === "hibernated" || sleepState === "wake_failed");
  const canSwitchRuntime = machineOnline && sleepState !== "waking" && sleepState !== "hibernating";
  const asks = bot.open_asks ?? 0;
  const items = bot.open_items ?? 0;
  const reviews = bot.open_reviews ?? 0;
  const menuBtn: CSSProperties = touch
    ? { minHeight: TOUCH_MIN, minWidth: TOUCH_MIN, padding: 0 }
    : { padding: "0 6px" };
  const actionBtn: CSSProperties = { textTransform: "none", ...(touch ? { minHeight: TOUCH_MIN } : null) };
  return (
    <div data-testid={isManager ? undefined : "team-member"} data-bot-id={bot.id}>
      <div style={{ display: "flex", alignItems: "center", gap: 4, padding: "2px 8px 2px 6px" }}>
        <button
          type="button"
          data-testid={`team-row-${bot.name}`}
          data-bot-name={bot.name}
          onClick={onOpen}
          style={{
            all: "unset",
            boxSizing: "border-box",
            flex: 1,
            minWidth: 0,
            minHeight: touch ? TOUCH_MIN : undefined,
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "8px 8px",
            borderRadius: 8,
            cursor: "pointer",
          }}
        >
          <BotAvatar name={bot.name} size={touch ? 32 : 28} />
          <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            <span
              style={{
                fontSize: rem(touch ? 14 : 13),
                fontWeight: 600,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {bot.name}
            </span>
            {bot.role ? (
              <span
                style={{
                  fontSize: rem(11),
                  color: colors.fg2,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {bot.role}
              </span>
            ) : null}
          </span>
          {items > 0 ? (
            <span data-testid="team-open-items" title={`${items} 件进行中`} style={{ fontSize: rem(11), color: colors.fg3 }}>
              {items}
            </span>
          ) : null}
          {reviews > 0 ? (
            <span
              data-testid="team-review-badge"
              title={`${reviews} 件交出去的活等它验收`}
              style={{ fontSize: rem(11), color: colors.accent, whiteSpace: "nowrap" }}
            >
              {reviews} 待验收
            </span>
          ) : null}
          {asks > 0 ? (
            <span
              data-testid="team-ask-badge"
              title={`${asks} 个问题等你回答`}
              style={{
                minWidth: 18,
                height: 18,
                padding: "0 5px",
                borderRadius: 9,
                background: colors.err,
                color: colors.onErr,
                fontSize: rem(11),
                fontWeight: 600,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                boxSizing: "border-box",
              }}
            >
              {asks}
            </span>
          ) : null}
          {status ? (
            <span
              data-testid="team-status"
              data-status={status.key}
              title={status.detail}
              style={{
                fontSize: rem(11),
                color: STATUS_COLOR[status.key],
                border: `1px solid ${colors.lineSoft}`,
                borderRadius: 999,
                padding: "1px 8px",
                whiteSpace: "nowrap",
              }}
            >
              {status.label}
            </span>
          ) : null}
        </button>
        <button
          type="button"
          data-testid="team-row-menu"
          aria-label={`${bot.name} 的更多操作`}
          aria-expanded={menuOpen}
          onClick={onToggleMenu}
          className="odk-btn odk-btn--secondary odk-btn--sm"
          style={menuBtn}
        >
          <MoreHorizontal size={14} aria-hidden />
        </button>
      </div>
      {menuOpen ? (
        <div style={{ display: "flex", gap: 8, padding: touch ? "0 16px 8px 16px" : "0 14px 8px 52px", flexWrap: "wrap" }}>
          {!isManager ? (
            <button
              type="button"
              data-testid="team-make-manager"
              className="odk-btn odk-btn--secondary odk-btn--sm"
              style={actionBtn}
              onClick={onMakeManager}
            >
              设为调度
            </button>
          ) : null}
          <button
            type="button"
            data-testid="team-row-dossier"
            className="odk-btn odk-btn--secondary odk-btn--sm"
            style={actionBtn}
            onClick={onDossier}
          >
            档案
          </button>
          {canSwitchRuntime && onSwitchRuntime ? (
            <button
              type="button"
              data-testid="team-switch-runtime"
              className="odk-btn odk-btn--secondary odk-btn--sm"
              style={actionBtn}
              onClick={onSwitchRuntime}
            >
              切换引擎…
            </button>
          ) : null}
          {canHibernate ? (
            <button
              type="button"
              data-testid="team-hibernate-bot"
              className="odk-btn odk-btn--secondary odk-btn--sm"
              style={actionBtn}
              onClick={onHibernate}
            >
              休眠
            </button>
          ) : null}
          {canWake ? (
            <button
              type="button"
              data-testid="team-wake-bot"
              className="odk-btn odk-btn--secondary odk-btn--sm"
              style={actionBtn}
              onClick={onWake}
            >
              唤醒
            </button>
          ) : null}
          <button
            type="button"
            data-testid="team-keep-awake"
            aria-pressed={Boolean(bot.keep_awake)}
            className="odk-btn odk-btn--secondary odk-btn--sm"
            style={actionBtn}
            onClick={onToggleKeepAwake}
          >
            {bot.keep_awake ? "保持常驻 ✓" : "保持常驻"}
          </button>
          <button
            type="button"
            data-testid="team-cancel-bot"
            className="odk-btn odk-btn--secondary odk-btn--sm"
            style={actionBtn}
            onClick={onCancel}
          >
            取消 Bot
          </button>
        </div>
      ) : null}
    </div>
  );
}
