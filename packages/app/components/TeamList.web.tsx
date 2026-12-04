// The desktop Team list: the Bots of the workbench's current Space, manager pinned on top.
// A popover above the status line (like the Needs-you queue), not a panel of its own: a
// click on a Bot goes to its real terminal tab in chat view.

import { useEffect, useMemo, useRef, useState } from "react";
import type { SpaceInfo } from "@offdesk/shared";
import { MoreHorizontal } from "lucide-react";

import { colors } from "@/lib/colors";
import { describeBotError } from "@/lib/botErrors";
import { botStatus, scopeFor, splitTeam, type BotStatusKey } from "@/lib/botsModel";
import {
  closeTeamList,
  openBotDialog,
  refreshBots,
  useTeamListOpen,
  useTerminalBots,
} from "@/lib/botsStore";
import { patchTerminalBot, type TerminalBot } from "@/lib/terminalBotsApi";
import { rem } from "@/lib/rem";
import { BotAvatar } from "./BotAvatar.web";
import "./Primitives.css";

const POLL_MS = 5_000;
/** Buttons that toggle the list; a mousedown on them must not count as an outside click. */
const TOGGLE_SELECTOR = '[data-testid="status-bot-chat"], [data-testid="sessions-sidebar-bots"]';

const STATUS_COLOR: Record<BotStatusKey, string> = {
  offline: colors.fg3,
  waiting: colors.warn,
  working: colors.ok,
  idle: colors.fg2,
  running: colors.info,
  starting: colors.fg2,
  no_agent: colors.fg3,
};

export function TeamList({
  spaces,
  activeSpaceId,
  onOpenBot,
}: {
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  onOpenBot: (bot: TerminalBot) => void;
}) {
  const open = useTeamListOpen();
  if (!open) return null;
  return <TeamListPanel spaces={spaces} activeSpaceId={activeSpaceId} onOpenBot={onOpenBot} />;
}

function TeamListPanel({
  spaces,
  activeSpaceId,
  onOpenBot,
}: {
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  onOpenBot: (bot: TerminalBot) => void;
}) {
  const { bots, loaded } = useTerminalBots();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement | null>(null);

  // Fresh on open, then every few seconds while visible (the store itself polls slower).
  useEffect(() => {
    void refreshBots();
    const id = setInterval(() => void refreshBots(), POLL_MS);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeTeamList();
    };
    const onPointer = (e: MouseEvent) => {
      const target = e.target as Element | null;
      if (ref.current?.contains(target as Node)) return;
      if (target?.closest?.(TOGGLE_SELECTOR)) return;
      // Dialogs opened from the list live outside it; leave the list up behind them.
      if (target?.closest?.('[role="dialog"]')) return;
      closeTeamList();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, []);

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
  const spaceName = activeSpaceId
    ? spaces.find((s) => s.id === activeSpaceId)?.name ?? "Space"
    : "Default";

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

  const cancelBot = (bot: TerminalBot) => {
    setMenuFor(null);
    openBotDialog({ kind: "archive", bot });
  };

  const newBot = (isManager: boolean) => {
    closeTeamList();
    openBotDialog({ kind: "create", isManager });
  };

  const row = (bot: TerminalBot, isManager: boolean) => (
    <TeamRow
      key={bot.id}
      bot={bot}
      isManager={isManager}
      menuOpen={menuFor === bot.id}
      onToggleMenu={() => setMenuFor((cur) => (cur === bot.id ? null : bot.id))}
      onOpen={() => {
        closeTeamList();
        onOpenBot(bot);
      }}
      onMakeManager={() => void makeManager(bot)}
      onCancel={() => cancelBot(bot)}
    />
  );

  const empty = loaded && scoped.length === 0;

  return (
    <div
      ref={ref}
      data-testid="team-list"
      style={{
        position: "fixed",
        bottom: 44,
        right: 16,
        width: 380,
        maxWidth: "calc(100vw - 32px)",
        maxHeight: "min(70vh, 560px)",
        display: "flex",
        flexDirection: "column",
        background: colors.bg1,
        border: `1px solid ${colors.line}`,
        borderRadius: 12,
        boxShadow: "0 12px 32px rgba(0, 0, 0, 0.18)",
        zIndex: 80,
        color: colors.fg0,
        fontFamily: "var(--font-sans)",
        overflow: "hidden",
      }}
    >
      <div
        style={{
          padding: "12px 14px",
          borderBottom: `1px solid ${colors.lineSoft}`,
          fontWeight: 600,
          fontSize: rem(13),
          flexShrink: 0,
        }}
      >
        <span data-testid="team-list-title">{spaceName} · Bots</span>
      </div>

      <div style={{ overflowY: "auto", flex: 1, minHeight: 0 }}>
        {error ? (
          <div role="alert" style={{ padding: "8px 14px", fontSize: rem(12), color: colors.err }}>
            {error}
          </div>
        ) : null}

        {!loaded ? (
          <div style={{ padding: 16, fontSize: rem(12), color: colors.fg3 }}>加载中…</div>
        ) : empty ? (
          <div data-testid="team-empty" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ fontSize: rem(12), color: colors.fg2 }}>
              这个 Space 里还没有 Bot。先建一个经理：一个常驻的终端，由它统筹其他 Bot。
            </div>
            <div>
              <button
                type="button"
                data-testid="team-new-manager"
                className="odk-btn odk-btn--primary odk-btn--sm"
                style={{ textTransform: "none" }}
                onClick={() => newBot(true)}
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
                  margin: "10px 14px 0",
                  padding: "8px 10px",
                  borderRadius: 8,
                  background: colors.bg2,
                  fontSize: rem(12),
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
                  style={{ textTransform: "none" }}
                  onClick={() => newBot(true)}
                >
                  新建经理
                </button>
              </div>
            ) : (
              <section data-testid="team-manager">
                <SectionLabel>经理</SectionLabel>
                {row(manager, true)}
              </section>
            )}
            {members.length > 0 ? (
              <section data-testid="team-members">
                <SectionLabel>团队</SectionLabel>
                {members.map((bot) => row(bot, false))}
              </section>
            ) : null}
          </>
        )}
      </div>

      <div
        style={{
          padding: "10px 14px",
          borderTop: `1px solid ${colors.lineSoft}`,
          display: "flex",
          justifyContent: "flex-end",
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          data-testid="team-new-bot"
          className="odk-btn odk-btn--secondary odk-btn--sm"
          style={{ textTransform: "none" }}
          onClick={() => newBot(false)}
        >
          新建 Bot
        </button>
      </div>
    </div>
  );
}

function SectionLabel({ children }: { children: string }) {
  return (
    <div
      style={{
        padding: "10px 14px 4px",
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
  menuOpen,
  onToggleMenu,
  onOpen,
  onMakeManager,
  onCancel,
}: {
  bot: TerminalBot;
  isManager: boolean;
  menuOpen: boolean;
  onToggleMenu: () => void;
  onOpen: () => void;
  onMakeManager: () => void;
  onCancel: () => void;
}) {
  const status = botStatus(bot);
  const asks = bot.open_asks ?? 0;
  const items = bot.open_items ?? 0;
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
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "8px 8px",
            borderRadius: 8,
            cursor: "pointer",
          }}
         
        >
          <BotAvatar name={bot.name} size={28} />
          <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ fontSize: rem(13), fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {bot.name}
            </span>
            {bot.role ? (
              <span style={{ fontSize: rem(11), color: colors.fg2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {bot.role}
              </span>
            ) : null}
          </span>
          {items > 0 ? (
            <span data-testid="team-open-items" title={`${items} 件进行中`} style={{ fontSize: rem(11), color: colors.fg3 }}>
              {items}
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
          style={{ padding: "0 6px" }}
        >
          <MoreHorizontal size={14} aria-hidden />
        </button>
      </div>
      {menuOpen ? (
        <div style={{ display: "flex", gap: 8, padding: "0 14px 8px 52px" }}>
          {!isManager ? (
            <button
              type="button"
              data-testid="team-make-manager"
              className="odk-btn odk-btn--secondary odk-btn--sm"
              style={{ textTransform: "none" }}
              onClick={onMakeManager}
            >
              设为经理
            </button>
          ) : null}
          <button
            type="button"
            data-testid="team-cancel-bot"
            className="odk-btn odk-btn--secondary odk-btn--sm"
            style={{ textTransform: "none" }}
            onClick={onCancel}
          >
            取消 Bot
          </button>
        </div>
      ) : null}
    </div>
  );
}
