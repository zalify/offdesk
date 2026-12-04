import { useCallback, useEffect, useRef, useState } from "react";
import type { TerminalInfo } from "@offdesk/shared";

import {
  buildReplyPayload,
  fetchNeedsYou,
  formatWaitingDuration,
  needsYouKindLabel,
  replyNeedsYou,
  type NeedsYouItem,
} from "@/lib/orchestrationApi";
import { colors } from "@/lib/colors";
import { GoalRoomPanel } from "./GoalRoomPanel.web";
import { BOTS_LEGACY_FEATURES_ENABLED } from "@/lib/botsFeatureFlags";

export function NeedsYouQueue({
  terminals,
  deviceId,
  onOpenTerminal,
}: {
  terminals: TerminalInfo[];
  deviceId: string | null;
  onOpenTerminal: (terminal: TerminalInfo) => void;
}) {
  const [items, setItems] = useState<NeedsYouItem[]>([]);
  const [open, setOpen] = useState(false);
  const [goalRoomOrchId, setGoalRoomOrchId] = useState<string | null | undefined>(undefined);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const next = await fetchNeedsYou(signal);
      setItems(next);
    } catch {
      // Silently ignore transient polling errors or older hubs without /api/needs-you
    }
  }, []);

  // Poll every 5s and refresh whenever terminal attention count changes.
  const attentionSig = terminals
    .filter((t) => t.attention)
    .map((t) => `${t.id}:${t.attention}`)
    .join(",");

  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    const id = setInterval(() => {
      void refresh(controller.signal);
    }, 5_000);
    return () => {
      controller.abort();
      clearInterval(id);
    };
  }, [refresh, attentionSig]);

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

  const sendReply = async (
    item: NeedsYouItem,
    opts: { text?: string; optionId?: string; approve?: boolean },
  ) => {
    setBusyId(item.id);
    setError(null);
    try {
      await replyNeedsYou(buildReplyPayload(item, { ...opts, deviceId }));
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send reply");
    } finally {
      setBusyId(null);
    }
  };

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
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {items.map((item) => {
                const matchedTerminal = item.terminal_id
                  ? terminals.find((t) => t.id === item.terminal_id) ?? null
                  : null;
                const draft = drafts[item.id] ?? "";
                const busy = busyId === item.id;
                return (
                  <div
                    key={item.id}
                    data-testid={`needs-you-item-${item.kind}`}
                    style={{
                      border: `1px solid ${colors.border}`,
                      borderRadius: 6,
                      padding: 10,
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 8,
                        fontSize: 12,
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                        <span
                          style={{
                            fontSize: 10,
                            textTransform: "uppercase",
                            padding: "1px 5px",
                            borderRadius: 4,
                            background: "rgba(255,255,255,0.08)",
                            flexShrink: 0,
                          }}
                        >
                          {needsYouKindLabel(item.kind)}
                        </span>
                        <span
                          style={{
                            fontWeight: 600,
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {item.title}
                        </span>
                      </div>
                      <span style={{ fontSize: 11, opacity: 0.6, flexShrink: 0 }}>
                        {formatWaitingDuration(item.waiting_since_ms)}
                      </span>
                    </div>

                    {item.prompt ? (
                      <div style={{ fontSize: 12, opacity: 0.88, whiteSpace: "pre-wrap" }}>
                        {item.prompt}
                      </div>
                    ) : null}

                    {item.options && item.options.length > 0 ? (
                      <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                        {item.options.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className="odk-status-btn"
                            disabled={busy}
                            onClick={() => void sendReply(item, { optionId: opt.id })}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    ) : null}

                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <input
                        type="text"
                        value={draft}
                        disabled={busy}
                        placeholder={
                          item.kind === "terminal_confirmation"
                            ? "Optional text or press Enter..."
                            : "Type a reply..."
                        }
                        onChange={(e) =>
                          setDrafts((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            if (draft.trim() || item.kind === "terminal_confirmation") {
                              void sendReply(item, { text: draft.trim() || undefined });
                            }
                          }
                        }}
                        style={{
                          flex: 1,
                          fontSize: 12,
                          padding: "4px 8px",
                          borderRadius: 4,
                          border: `1px solid ${colors.border}`,
                          background: "rgba(0,0,0,0.2)",
                          color: "inherit",
                        }}
                      />
                      <button
                        type="button"
                        className="odk-status-btn"
                        disabled={
                          busy || (item.kind !== "terminal_confirmation" && !draft.trim())
                        }
                        onClick={() =>
                          void sendReply(item, { text: draft.trim() || undefined })
                        }
                      >
                        {busy
                          ? "…"
                          : item.kind === "terminal_confirmation" && !draft.trim()
                            ? "enter"
                            : "reply"}
                      </button>
                      {BOTS_LEGACY_FEATURES_ENABLED && item.orchestration_id ? (
                        <button
                          type="button"
                          className="odk-status-btn odk-status-btn--quiet"
                          onClick={() => {
                            setOpen(false);
                            setGoalRoomOrchId(item.orchestration_id!);
                          }}
                        >
                          spec
                        </button>
                      ) : null}
                      {matchedTerminal ? (
                        <button
                          type="button"
                          className="odk-status-btn odk-status-btn--quiet"
                          onClick={() => {
                            setOpen(false);
                            onOpenTerminal(matchedTerminal);
                          }}
                        >
                          open ↵
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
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
