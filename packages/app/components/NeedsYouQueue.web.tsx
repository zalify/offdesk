import { useEffect, useRef, useState } from "react";
import type { TerminalInfo } from "@offdesk/shared";

import { openLedger } from "@/lib/botsStore";
import { useNeedsYou } from "@/lib/useNeedsYou";
import { colors } from "@/lib/colors";
import { GoalRoomPanel } from "./GoalRoomPanel.web";
import { BOTS_LEGACY_FEATURES_ENABLED } from "@/lib/botsFeatureFlags";
import { NeedsYouCardList } from "./NeedsYouCards.web";

export function NeedsYouQueue({
  terminals,
  deviceId,
  activeSpaceId = null,
  onOpenTerminal,
}: {
  terminals: TerminalInfo[];
  deviceId: string | null;
  /** The current Space (null = Default); the queue shows only its items unless widened. */
  activeSpaceId?: string | null;
  onOpenTerminal: (terminal: TerminalInfo) => void;
}) {
  const { items, allSpaces, setAllSpaces, drafts, setDraft, busyId, error, refresh, sendReply } =
    useNeedsYou({ terminals, deviceId, activeSpaceId });
  const [open, setOpen] = useState(false);
  const [goalRoomOrchId, setGoalRoomOrchId] = useState<string | null | undefined>(undefined);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Close popover on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    const onPointer = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [open]);

  const count = items.length;

  return (
    <div ref={containerRef} style={{ position: "relative", display: "inline-flex", alignItems: "center" }}>
      <button
        type="button"
        className={count > 0 ? "odk-status-btn" : "odk-status-btn odk-status-btn--quiet"}
        data-testid="status-needs-you"
        style={
          count > 0
            ? { color: colors.warn, fontWeight: 600 }
            : undefined
        }
        onClick={() => {
          setOpen((v) => !v);
          if (!open) void refresh();
        }}
        title="Unified queue of runs, terminals, bots, and orchestrations waiting on you"
        aria-label={count > 0 ? `Needs you (${count})` : "Needs you"}
      >
        {count > 0 ? `needs you (${count})` : "needs you"}
      </button>

      {open ? (
        <div
          data-testid="needs-you-popover"
          style={{
            position: "absolute",
            bottom: "calc(100% + 8px)",
            right: 0,
            width: 380,
            maxWidth: "90vw",
            maxHeight: 420,
            overflowY: "auto",
            background: colors.bg1,
            border: `1px solid ${colors.border}`,
            borderRadius: 12,
            boxShadow: "0 12px 32px rgba(0, 0, 0, 0.18)",
            padding: 12,
            zIndex: 80,
            color: colors.fg0,
            fontFamily:
              'system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", sans-serif',
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              marginBottom: 8,
              fontSize: 12,
              fontWeight: 600,
            }}
          >
            <span>Needs you ({count})</span>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <button
                type="button"
                className="odk-status-btn odk-status-btn--quiet"
                data-testid="needs-you-space-toggle"
                aria-pressed={allSpaces}
                title={allSpaces ? "现在显示所有 Space，点击只看当前 Space" : "现在只显示当前 Space，点击显示全部"}
                onClick={() => setAllSpaces((v) => !v)}
                style={{ textTransform: "none" }}
              >
                {allSpaces ? "全部 Space" : "当前 Space"}
              </button>
              {BOTS_LEGACY_FEATURES_ENABLED && (
                <button
                  type="button"
                  className="odk-status-btn odk-status-btn--quiet"
                  data-testid="needs-you-open-goal-room"
                  onClick={() => {
                    setOpen(false);
                    setGoalRoomOrchId(null);
                  }}
                >
                  goal room
                </button>
              )}
              <button
                type="button"
                className="odk-status-btn odk-status-btn--quiet"
                onClick={() => void refresh()}
              >
                refresh
              </button>
            </div>
          </div>

          {error ? (
            <div
              role="alert"
              style={{
                fontSize: 11,
                color: colors.err,
                marginBottom: 8,
              }}
            >
              {error}
            </div>
          ) : null}

          {count === 0 ? (
            <div style={{ fontSize: 12, opacity: 0.7, padding: "8px 0" }}>
              Nothing waiting on you right now.
            </div>
          ) : (
            <NeedsYouCardList
              items={items}
              terminals={terminals}
              drafts={drafts}
              busyId={busyId}
              onDraft={setDraft}
              onReply={(item, opts) => void sendReply(item, opts)}
              onOpenLedgerItem={(item) => {
                setOpen(false);
                openLedger({ botId: item.bot_id, itemId: item.item_id });
              }}
              onOpenTerminal={(terminal) => {
                setOpen(false);
                onOpenTerminal(terminal);
              }}
              onOpenGoalRoom={(id) => {
                setOpen(false);
                setGoalRoomOrchId(id);
              }}
            />
          )}
        </div>
      ) : null}
      {goalRoomOrchId !== undefined ? (
        <GoalRoomPanel
          initialOrchestrationId={goalRoomOrchId}
          terminals={terminals}
          onOpenTerminal={onOpenTerminal}
          onClose={() => setGoalRoomOrchId(undefined)}
        />
      ) : null}
    </div>
  );
}
