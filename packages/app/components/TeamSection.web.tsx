// The Team section at the top of the desktop sidebar: the Bots of the workbench's active Space
// (manager pinned, status chip, badges, row menu — the shared TeamRows), a Space switcher that
// drives the same activeSpaceId as the rail, and the 新建 Bot button. Collapsible; the choice is
// kept per Space, and a Space without an explicit choice opens expanded only when it has Bots.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { SpaceInfo } from "@offdesk/shared";
import { ChevronDown, ChevronRight } from "lucide-react";

import { colors } from "@/lib/colors";
import { scopeFor } from "@/lib/botsModel";
import {
  consumeTeamReveal,
  openBotDialog,
  subscribeTeamReveal,
  useTerminalBots,
} from "@/lib/botsStore";
import { readTeamCollapsed, resolveTeamCollapsed, writeTeamCollapsed } from "@/lib/teamHome";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import { rem } from "@/lib/rem";
import { TeamNewBotButton, TeamRows, useTeamPolling } from "./TeamRows.web";
import "./Primitives.css";

const DEFAULT_VALUE = "__default__";

export function TeamSection({
  spaces,
  activeSpaceId,
  onSelectSpace,
  onOpenBot,
}: {
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  onSelectSpace?: (spaceId: string | null) => void;
  onOpenBot: (bot: TerminalBot) => void;
}) {
  useTeamPolling();
  const { bots, loaded } = useTerminalBots();
  const rootRef = useRef<HTMLElement | null>(null);

  const hasBots = useMemo(() => {
    const scope = scopeFor(activeSpaceId, false);
    return bots.some((b) =>
      scope.kind === "space" ? b.space_id === scope.id : (b.space_id ?? null) === null,
    );
  }, [bots, activeSpaceId]);

  // The stored choice follows the Space: re-read it when the Space changes (during render, so
  // the section never paints the previous Space's state).
  const [choice, setChoice] = useState<{ spaceId: string | null; stored: boolean | null }>(() => ({
    spaceId: activeSpaceId,
    stored: readTeamCollapsed(activeSpaceId),
  }));
  let stored = choice.stored;
  if (choice.spaceId !== activeSpaceId) {
    stored = readTeamCollapsed(activeSpaceId);
    setChoice({ spaceId: activeSpaceId, stored });
  }
  // Until the first Bot fetch lands, don't guess "empty" and flash a collapse.
  const collapsed = loaded ? resolveTeamCollapsed(stored, hasBots) : (stored ?? false);

  const setCollapsed = useCallback(
    (next: boolean) => {
      writeTeamCollapsed(activeSpaceId, next);
      setChoice({ spaceId: activeSpaceId, stored: next });
    },
    [activeSpaceId],
  );

  // 「Bots」 in the status line: expand and scroll here (also when the sidebar was just opened).
  useEffect(() => {
    const reveal = () => {
      if (!consumeTeamReveal()) return;
      setCollapsed(false);
      requestAnimationFrame(() => rootRef.current?.scrollIntoView({ block: "nearest" }));
    };
    reveal();
    return subscribeTeamReveal(reveal);
  }, [setCollapsed]);

  const newBot = (isManager: boolean) => openBotDialog({ kind: "create", isManager });

  return (
    <section
      ref={rootRef}
      data-testid="team-list"
      data-collapsed={collapsed ? "true" : "false"}
      style={{
        flexShrink: 0,
        borderBottom: `1px solid ${colors.lineSoft}`,
        color: colors.fg0,
        fontFamily: "var(--font-sans)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 8px 6px 6px" }}>
        <button
          type="button"
          data-testid="team-section-toggle"
          aria-expanded={!collapsed}
          aria-label={collapsed ? "展开 Team" : "收起 Team"}
          onClick={() => setCollapsed(!collapsed)}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 2,
            padding: "2px 4px",
            border: "none",
            background: "transparent",
            color: colors.fg1,
            font: "inherit",
            fontSize: rem(12),
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {collapsed ? <ChevronRight size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
          <span data-testid="team-section-title">Team</span>
        </button>
        {onSelectSpace ? (
          <select
            data-testid="team-space-select"
            aria-label="Team 的 Space"
            value={activeSpaceId ?? DEFAULT_VALUE}
            onChange={(e) => onSelectSpace(e.target.value === DEFAULT_VALUE ? null : e.target.value)}
            style={{
              flex: 1,
              minWidth: 0,
              height: 24,
              padding: "0 4px",
              border: `1px solid ${colors.lineSoft}`,
              borderRadius: 6,
              background: colors.bg2,
              color: colors.fg1,
              font: "inherit",
              fontSize: rem(11),
              textOverflow: "ellipsis",
            }}
          >
            <option value={DEFAULT_VALUE}>Default</option>
            {spaces.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : (
          <span style={{ flex: 1 }} />
        )}
        <TeamNewBotButton onClick={() => newBot(false)} />
      </div>
      {collapsed ? null : (
        <div style={{ maxHeight: "40vh", overflowY: "auto", paddingBottom: 4 }}>
          <TeamRows
            activeSpaceId={activeSpaceId}
            compactEmpty
            onOpenBot={onOpenBot}
            onNewBot={newBot}
          />
        </div>
      )}
    </section>
  );
}
