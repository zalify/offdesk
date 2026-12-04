// The desktop Team list: the Bots of the workbench's current Space, manager pinned on top.
// A popover above the status line (like the Needs-you queue), not a panel of its own: a
// click on a Bot goes to its real terminal tab in chat view. The rows are shared with the
// phone sheet (TeamRows).

import { useEffect, useRef } from "react";
import type { SpaceInfo } from "@offdesk/shared";

import { colors } from "@/lib/colors";
import { closeTeamList, openBotDialog, useTeamListOpen } from "@/lib/botsStore";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import { rem } from "@/lib/rem";
import { TeamNewBotButton, TeamRows, spaceTitle, useTeamPolling } from "./TeamRows.web";
import "./Primitives.css";

/** Buttons that toggle the list; a mousedown on them must not count as an outside click. */
const TOGGLE_SELECTOR = '[data-testid="status-bot-chat"], [data-testid="sessions-sidebar-bots"]';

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
  const ref = useRef<HTMLDivElement | null>(null);
  useTeamPolling();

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

  const newBot = (isManager: boolean) => {
    closeTeamList();
    openBotDialog({ kind: "create", isManager });
  };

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
        <span data-testid="team-list-title">{spaceTitle(spaces, activeSpaceId)} · Bots</span>
      </div>

      <div style={{ overflowY: "auto", flex: 1, minHeight: 0 }}>
        <TeamRows
          activeSpaceId={activeSpaceId}
          onOpenBot={(bot) => {
            closeTeamList();
            onOpenBot(bot);
          }}
          onNewBot={newBot}
        />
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
        <TeamNewBotButton onClick={() => newBot(false)} />
      </div>
    </div>
  );
}
