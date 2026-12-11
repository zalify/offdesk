// The phone's Team home / list: the dispatcher card and the same rows as the desktop (TeamRows),
// with a 「…」 menu for 新建 Bot. Tapping a Bot closes it and goes to that terminal in chat view.

import { useEffect } from "react";
import type { SpaceInfo } from "@offdesk/shared";
import { ArrowLeft } from "lucide-react";

import { colors } from "@/lib/colors";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import { rem } from "@/lib/rem";
import { TeamHeaderMenu, TeamRows, spaceTitle, useTeamPolling } from "./TeamRows.web";
import "./Primitives.css";

const TOUCH = { minHeight: 44, minWidth: 44 } as const;

export function MobileTeamPanel({
  spaces,
  activeSpaceId,
  onOpenBot,
  onNewBot,
  onImportTerminal,
  onClose,
  home = false,
}: {
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  onOpenBot: (bot: TerminalBot) => void;
  onNewBot: () => void;
  onImportTerminal?: () => void;
  onClose: () => void;
  /** Home view: fills the terminal area (title bar stays) instead of covering the screen. */
  home?: boolean;
}) {
  useTeamPolling();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      data-testid="mobile-team-panel"
      data-home={home ? "true" : undefined}
      style={{
        position: home ? "absolute" : "fixed",
        inset: 0,
        zIndex: home ? 40 : 60,
        display: "flex",
        flexDirection: "column",
        background: colors.bg1,
        color: colors.fg0,
        fontFamily: "var(--font-sans)",
        paddingTop: "env(safe-area-inset-top)",
        paddingBottom: "env(safe-area-inset-bottom)",
        boxSizing: "border-box",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: "6px 8px",
          borderBottom: `1px solid ${colors.lineSoft}`,
          flexShrink: 0,
        }}
      >
        <button
          type="button"
          data-testid="mobile-team-back"
          aria-label="返回"
          className="odk-text-btn odk-text-btn--square"
          onClick={onClose}
          style={TOUCH}
        >
          <ArrowLeft size={18} aria-hidden />
        </button>
        <span
          data-testid="team-list-title"
          style={{
            flex: 1,
            minWidth: 0,
            fontWeight: 600,
            fontSize: rem(15),
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {spaceTitle(spaces, activeSpaceId)} · Bots
        </span>
        <TeamHeaderMenu
          touch
          onNewBot={() => {
            onClose();
            onNewBot();
          }}
          onImportTerminal={
            onImportTerminal
              ? () => {
                  onClose();
                  onImportTerminal();
                }
              : undefined
          }
        />
      </div>

      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch" }}>
        <TeamRows
          touch
          activeSpaceId={activeSpaceId}
          onOpenBot={(bot) => {
            onClose();
            onOpenBot(bot);
          }}
        />
      </div>
    </div>
  );
}
