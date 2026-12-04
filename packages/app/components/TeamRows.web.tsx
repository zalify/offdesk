// The body of the Team list, shared by the desktop popover (TeamList) and the phone sheet
// (MobileTeamPanel): manager pinned, members below, status chip, open-asks badge, row menu.
// Only the chrome around it and the touch target size differ.

import { useEffect, useMemo, useState, type CSSProperties } from "react";
import type { SpaceInfo } from "@offdesk/shared";
import { MoreHorizontal } from "lucide-react";

import { colors } from "@/lib/colors";
import { describeBotError } from "@/lib/botErrors";
import { botStatus, scopeFor, splitTeam, type BotStatusKey } from "@/lib/botsModel";
import { openBotDialog, refreshBots, useTerminalBots } from "@/lib/botsStore";
import { patchTerminalBot, type TerminalBot } from "@/lib/terminalBotsApi";
import { rem } from "@/lib/rem";
import { BotAvatar } from "./BotAvatar.web";
import "./Primitives.css";

const POLL_MS = 5_000;
const TOUCH_MIN = 44;

const STATUS_COLOR: Record<BotStatusKey, string> = {
  disconnected: colors.danger,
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
  compactEmpty = false,
  onOpenBot,
  onNewBot,
}: {
  activeSpaceId: string | null;
  /** 44px touch targets (the phone sheet). */
  touch?: boolean;
  /** One-line empty state (the sidebar section) instead of the longer explanation. */
  compactEmpty?: boolean;
  /** A Bot row was chosen; the host closes itself and goes to the terminal. */
  onOpenBot: (bot: TerminalBot) => void;
  /** 新建经理 / 新建 Bot was chosen; the host decides what to close first. */
  onNewBot: (isManager: boolean) => void;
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
      setError(describeBotError(err, "设为经理失败").message);
    }
  };

  const openDossier = (bot: TerminalBot) => {
    setMenuFor(null);
    openBotDialog({ kind: "dossier", bot });
  };

  const cancelBot = (bot: TerminalBot) => {
    setMenuFor(null);
    openBotDialog({ kind: "archive", bot });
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
      onCancel={() => cancelBot(bot)}
    />
  );

  const empty = loaded && scoped.length === 0;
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
      ) : empty ? (
        <div data-testid="team-empty" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ fontSize: rem(touch ? 13 : 12), color: colors.fg2 }}>
            {compactEmpty
              ? "这个 Space 还没有 Bot"
              : "这个 Space 里还没有 Bot。先建一个经理：一个常驻的终端，由它统筹其他 Bot。"}
          </div>
          <div>
            <button
              type="button"
              data-testid="team-new-manager"
              className="odk-btn odk-btn--primary odk-btn--sm"
              style={{ textTransform: "none", ...(touch ? { minHeight: TOUCH_MIN } : null) }}
              onClick={() => onNewBot(true)}
            >
              新建经理
            </button>
          </div>
        </div>
      ) : (
        <>
          {!manager ? (
            <div
              data-testid="team-no-manager"
              style={{
                margin: `10px ${padX}px 0`,
                padding: "8px 10px",
                borderRadius: 8,
                background: colors.bg2,
                fontSize: rem(touch ? 13 : 12),
                color: colors.fg2,
                display: "flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <span style={{ flex: 1 }}>这个 Space 还没有经理。</span>
              <button
                type="button"
                data-testid="team-new-manager"
                className="odk-btn odk-btn--secondary odk-btn--sm"
                style={{ textTransform: "none", ...(touch ? { minHeight: TOUCH_MIN } : null) }}
                onClick={() => onNewBot(true)}
              >
                新建经理
              </button>
            </div>
          ) : (
            <section data-testid="team-manager">
              <SectionLabel padX={padX}>经理</SectionLabel>
              {row(manager, true)}
            </section>
          )}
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

/** The 「新建 Bot」 button the host puts in its footer. */
export function TeamNewBotButton({ touch = false, onClick }: { touch?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      data-testid="team-new-bot"
      className="odk-btn odk-btn--secondary odk-btn--sm"
      style={{ textTransform: "none", ...(touch ? { minHeight: TOUCH_MIN } : null) }}
      onClick={onClick}
    >
      新建 Bot
    </button>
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

function TeamRow({
  bot,
  isManager,
  touch,
  menuOpen,
  onToggleMenu,
  onOpen,
  onMakeManager,
  onDossier,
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
  onCancel: () => void;
}) {
  const status = botStatus(bot);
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
              {isManager && bot.enforced === false ? (
                <span
                  data-testid="team-manager-unenforced"
                  title="这个经理没有由 Offdesk 限制：只靠档案里的分工说明，不能保证它不改文件、不跑命令"
                  style={{ marginLeft: 6, fontSize: rem(10), fontWeight: 400, color: colors.fg3 }}
                >
                  未强制
                </span>
              ) : null}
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
              设为经理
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
