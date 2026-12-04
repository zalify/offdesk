import { useCallback, useEffect, useState } from "react";
import { ArrowDown, ArrowUp, Pause, Play, Trash2, X, Zap } from "lucide-react";
import { requestControl } from "@/lib/api";
import { colors } from "@/lib/colors";
import { rem } from "@/lib/rem";
import {
  discardTerminalPromptQueue,
  getTerminalPromptQueue,
  jumpQueuedTerminalPrompt,
  moveQueueItem,
  removeQueuedTerminalPrompt,
  reorderTerminalPromptQueue,
  resumeTerminalPromptQueue,
  type TerminalQueueSnapshot,
} from "@/lib/promptQueueApi";

const QUEUE_POLL_MS = 2500;

interface PromptQueueBarProps {
  machineId: string;
  terminalId: string;
  deviceId: string;
  isActive: boolean;
  isVisible: boolean;
  reachable: boolean;
  canType: boolean;
  refreshSignal?: number;
}

export function PromptQueueBar({
  machineId,
  terminalId,
  deviceId,
  isActive,
  isVisible,
  reachable,
  canType,
  refreshSignal = 0,
}: PromptQueueBarProps) {
  const [snapshot, setSnapshot] = useState<TerminalQueueSnapshot | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const fetchQueue = useCallback(
    async (signal?: AbortSignal) => {
      if (!reachable) return;
      try {
        const next = await getTerminalPromptQueue(terminalId, signal);
        setSnapshot(next);
        setError(null);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        // Silently ignore 404 if terminal was just closed
      }
    },
    [reachable, terminalId],
  );

  useEffect(() => {
    setSnapshot(null);
    setError(null);
  }, [terminalId]);

  useEffect(() => {
    if (!isVisible || !reachable) return;
    const controller = new AbortController();
    void fetchQueue(controller.signal);
    const interval = window.setInterval(
      () => void fetchQueue(),
      isActive ? QUEUE_POLL_MS : QUEUE_POLL_MS * 3,
    );
    return () => {
      controller.abort();
      window.clearInterval(interval);
    };
  }, [fetchQueue, isActive, isVisible, reachable, refreshSignal]);

  const runAction = useCallback(
    async (key: string, action: () => Promise<TerminalQueueSnapshot>) => {
      if (busyId) return;
      setBusyId(key);
      try {
        const next = await action();
        setSnapshot(next);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Queue action failed");
      } finally {
        setBusyId(null);
      }
    },
    [busyId],
  );

  if (!snapshot || (!snapshot.paused && snapshot.items.length === 0)) {
    return null;
  }

  return (
    <div
      data-testid="prompt-queue-bar"
      style={{
        borderTop: `1px solid ${colors.border}`,
        background: colors.bg1,
        padding: "8px 14px",
        display: "flex",
        flexDirection: "column",
        gap: 6,
        maxHeight: 200,
        overflowY: "auto",
      }}
    >
      {/* Header row */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: rem(11.5) }}>
          {snapshot.paused ? (
            <span
              data-testid="prompt-queue-paused-badge"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "2px 7px",
                borderRadius: 999,
                background: colors.bg2,
                border: `1px solid ${colors.danger}`,
                color: colors.danger,
                fontWeight: 600,
              }}
            >
              <Pause size={10} />
              Paused{snapshot.pause_reason ? `: ${snapshot.pause_reason}` : ""}
            </span>
          ) : (
            <span style={{ color: colors.fg1, fontWeight: 600 }}>
              Queued ({snapshot.items.length})
            </span>
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          {snapshot.paused && (
            <button
              type="button"
              data-testid="prompt-queue-resume"
              disabled={!canType || busyId !== null}
              onClick={() =>
                void runAction("resume", () => resumeTerminalPromptQueue(terminalId, deviceId))
              }
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "2px 8px",
                borderRadius: 5,
                border: `1px solid ${colors.accent}`,
                background: colors.accent,
                color: "#fff",
                fontSize: rem(11),
                cursor: canType && !busyId ? "pointer" : "not-allowed",
                opacity: canType && !busyId ? 1 : 0.5,
              }}
            >
              <Play size={10} />
              Resume
            </button>
          )}
          {(snapshot.paused || snapshot.items.length > 0) && (
            <button
              type="button"
              data-testid="prompt-queue-discard"
              disabled={busyId !== null}
              onClick={() =>
                void runAction("discard", () => discardTerminalPromptQueue(terminalId))
              }
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "2px 8px",
                borderRadius: 5,
                border: `1px solid ${colors.line}`,
                background: colors.bg2,
                color: colors.fg1,
                fontSize: rem(11),
                cursor: !busyId ? "pointer" : "not-allowed",
                opacity: !busyId ? 1 : 0.5,
              }}
            >
              <Trash2 size={10} />
              Discard
            </button>
          )}
        </div>
      </div>

      {error && (
        <div style={{ fontSize: rem(11), color: colors.danger }}>{error}</div>
      )}

      {/* Queued items */}
      {snapshot.items.map((item, idx) => (
        <div
          key={item.id}
          data-testid={`prompt-queue-item-${item.id}`}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            padding: "5px 8px",
            borderRadius: 6,
            background: colors.bg0,
            border: `1px solid ${colors.border}`,
            fontSize: rem(12),
          }}
        >
          <span
            style={{
              color: colors.fg2,
              fontSize: rem(10.5),
              fontFamily: "var(--font-mono, monospace)",
              flexShrink: 0,
            }}
          >
            {idx + 1}.
          </span>
          <span
            style={{
              flex: 1,
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              color: colors.fg0,
            }}
            title={item.body}
          >
            {item.body}
          </span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 3, flexShrink: 0 }}>
            <button
              type="button"
              aria-label="Move up"
              disabled={idx === 0 || busyId !== null}
              onClick={() => {
                const nextOrder = moveQueueItem(snapshot.items, item.id, "up");
                void runAction(`up-${item.id}`, () =>
                  reorderTerminalPromptQueue(terminalId, nextOrder),
                );
              }}
              style={{
                padding: "2px 4px",
                borderRadius: 4,
                border: `1px solid ${colors.line}`,
                background: colors.bg2,
                color: colors.fg1,
                cursor: idx > 0 && !busyId ? "pointer" : "not-allowed",
                opacity: idx > 0 && !busyId ? 1 : 0.35,
              }}
            >
              <ArrowUp size={11} />
            </button>
            <button
              type="button"
              aria-label="Move down"
              disabled={idx === snapshot.items.length - 1 || busyId !== null}
              onClick={() => {
                const nextOrder = moveQueueItem(snapshot.items, item.id, "down");
                void runAction(`down-${item.id}`, () =>
                  reorderTerminalPromptQueue(terminalId, nextOrder),
                );
              }}
              style={{
                padding: "2px 4px",
                borderRadius: 4,
                border: `1px solid ${colors.line}`,
                background: colors.bg2,
                color: colors.fg1,
                cursor:
                  idx < snapshot.items.length - 1 && !busyId ? "pointer" : "not-allowed",
                opacity: idx < snapshot.items.length - 1 && !busyId ? 1 : 0.35,
              }}
            >
              <ArrowDown size={11} />
            </button>
            <button
              type="button"
              title="Stop current turn (Ctrl+C) and run this prompt now"
              disabled={!canType || busyId !== null}
              onClick={() =>
                void runAction(`jump-${item.id}`, async () => {
                  if (deviceId) {
                    await requestControl(machineId, deviceId).catch(() => {});
                  }
                  return jumpQueuedTerminalPrompt(terminalId, item.id, deviceId);
                })
              }
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                padding: "2px 6px",
                borderRadius: 4,
                border: `1px solid ${colors.line}`,
                background: colors.bg2,
                color: colors.fg0,
                fontSize: rem(10.5),
                cursor: canType && !busyId ? "pointer" : "not-allowed",
                opacity: canType && !busyId ? 1 : 0.4,
              }}
            >
              <Zap size={10} />
              Stop &amp; run
            </button>
            <button
              type="button"
              aria-label="Remove queued prompt"
              disabled={busyId !== null}
              onClick={() =>
                void runAction(`rm-${item.id}`, () =>
                  removeQueuedTerminalPrompt(terminalId, item.id),
                )
              }
              style={{
                padding: "2px 4px",
                borderRadius: 4,
                border: "none",
                background: "transparent",
                color: colors.fg2,
                cursor: !busyId ? "pointer" : "not-allowed",
              }}
            >
              <X size={12} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
