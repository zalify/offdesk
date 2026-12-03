import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { TerminalInfo } from "@offdesk/shared";

import {
  canConfirmPhase,
  confirmOrchestration,
  getOrchestration,
  goalSpecSections,
  listOrchestrations,
  orchestrationPhaseLabel,
  postOrchestrationMail,
  type OrchestrationDetail,
  type OrchestrationInfo,
} from "@/lib/orchestrationApi";

export function GoalRoomPanel({
  initialOrchestrationId,
  terminals,
  onOpenTerminal,
  onClose,
}: {
  initialOrchestrationId?: string | null;
  terminals: TerminalInfo[];
  onOpenTerminal: (terminal: TerminalInfo) => void;
  onClose: () => void;
}) {
  const [orchestrations, setOrchestrations] = useState<OrchestrationInfo[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialOrchestrationId ?? null);
  const [detail, setDetail] = useState<OrchestrationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [replyText, setReplyText] = useState("");
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async (signal?: AbortSignal) => {
    try {
      const list = await listOrchestrations(undefined, signal);
      setOrchestrations(list);
      setSelectedId((prev) => {
        if (prev && list.some((o) => o.id === prev)) return prev;
        if (initialOrchestrationId && list.some((o) => o.id === initialOrchestrationId)) {
          return initialOrchestrationId;
        }
        return list[0]?.id ?? null;
      });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setError(err instanceof Error ? err.message : "Failed to load orchestrations");
      }
    } finally {
      setLoading(false);
    }
  }, [initialOrchestrationId]);

  const loadDetail = useCallback(async (id: string, signal?: AbortSignal) => {
    try {
      const next = await getOrchestration(id, signal);
      setDetail(next);
      setError(null);
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) {
        setError(err instanceof Error ? err.message : "Failed to load orchestration");
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadList(controller.signal);
    return () => controller.abort();
  }, [loadList]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    const controller = new AbortController();
    void loadDetail(selectedId, controller.signal);
    const timer = setInterval(() => {
      void loadDetail(selectedId, controller.signal);
    }, 4_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [selectedId, loadDetail]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const handleSendMail = async () => {
    if (!selectedId || !replyText.trim()) return;
    setSending(true);
    setError(null);
    try {
      const lastThread = detail?.mail[detail.mail.length - 1]?.thread_id;
      await postOrchestrationMail(selectedId, {
        kind: lastThread ? "reply" : "handoff",
        body: replyText.trim(),
        thread_id: lastThread,
        from_label: "human",
        to_run_id: detail?.orchestration.root_run_id ?? undefined,
      });
      setReplyText("");
      await loadDetail(selectedId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  const handleConfirm = async () => {
    if (!selectedId) return;
    setConfirming(true);
    setError(null);
    try {
      await confirmOrchestration(selectedId);
      await Promise.all([loadList(), loadDetail(selectedId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to confirm Goal Spec");
    } finally {
      setConfirming(false);
    }
  };

  const orch = detail?.orchestration ?? null;
  const spec = orch?.spec ?? null;
  const phase = orch?.phase ?? "running";
  const sections = goalSpecSections(spec);
  const confirmable = canConfirmPhase(phase);

  const panel = (
    <div
      data-testid="goal-room-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 120,
        background: "rgba(0, 0, 0, 0.55)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <div
        data-testid="goal-room-panel"
        style={{
          width: "min(1080px, 94vw)",
          height: "min(720px, 86vh)",
          background: "rgb(var(--color-surface, 20 20 24))",
          border: "1px solid rgb(var(--color-border, 60 60 68))",
          borderRadius: 10,
          boxShadow: "0 20px 60px rgba(0, 0, 0, 0.55)",
          color: "rgb(var(--color-fg, 235 235 240))",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Top bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "12px 16px",
            borderBottom: "1px solid rgb(var(--color-border, 60 60 68))",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            <span style={{ fontWeight: 700, fontSize: 13 }}>Goal Room</span>
            {orchestrations.length > 0 ? (
              <select
                aria-label="Select orchestration"
                value={selectedId ?? ""}
                onChange={(e) => setSelectedId(e.target.value || null)}
                style={{
                  fontSize: 12,
                  padding: "3px 8px",
                  borderRadius: 4,
                  background: "rgba(0,0,0,0.25)",
                  color: "inherit",
                  border: "1px solid rgb(var(--color-border, 60 60 68))",
                  maxWidth: 320,
                }}
              >
                {orchestrations.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.title} [{orchestrationPhaseLabel(o.phase)}]
                  </option>
                ))}
              </select>
            ) : null}
            {orch ? (
              <span
                data-testid="goal-room-phase-badge"
                style={{
                  fontSize: 11,
                  textTransform: "uppercase",
                  letterSpacing: 0.4,
                  padding: "2px 7px",
                  borderRadius: 4,
                  background: confirmable
                    ? "rgba(245, 158, 11, 0.2)"
                    : "rgba(34, 197, 94, 0.18)",
                  color: confirmable
                    ? "rgb(251, 191, 36)"
                    : "rgb(134, 239, 172)",
                  fontWeight: 600,
                }}
              >
                {orchestrationPhaseLabel(phase)}
              </span>
            ) : null}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="odk-status-btn odk-status-btn--quiet"
              onClick={() => {
                void loadList();
                if (selectedId) void loadDetail(selectedId);
              }}
            >
              refresh
            </button>
            <button
              type="button"
              className="odk-status-btn odk-status-btn--quiet"
              data-testid="goal-room-close"
              onClick={onClose}
            >
              close [esc]
            </button>
          </div>
        </div>

        {error ? (
          <div
            role="alert"
            style={{
              padding: "8px 16px",
              fontSize: 12,
              color: "rgb(var(--color-err, 239 68 68))",
              borderBottom: "1px solid rgb(var(--color-border, 60 60 68))",
            }}
          >
            {error}
          </div>
        ) : null}

        {/* Dual-Pane Body */}
        {loading ? (
          <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>Loading orchestrations…</div>
        ) : !orch ? (
          <div style={{ padding: 24, fontSize: 13, opacity: 0.7 }}>
            No orchestrations yet. Start one via <code>offdesk orch create</code> or{" "}
            <code>offdesk orch spawn</code>.
          </div>
        ) : (
          <div
            style={{
              flex: 1,
              display: "grid",
              gridTemplateColumns: "minmax(0, 1.15fr) minmax(0, 0.85fr)",
              minHeight: 0,
            }}
          >
            {/* Left Pane: Master conversation & orchestration_mail + child run pills */}
            <div
              data-testid="goal-room-conversation-pane"
              style={{
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
                borderRight: "1px solid rgb(var(--color-border, 60 60 68))",
              }}
            >
              {/* Child runs strip */}
              {detail && detail.runs.length > 0 ? (
                <div
                  style={{
                    padding: "8px 14px",
                    borderBottom: "1px solid rgb(var(--color-border, 60 60 68))",
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 6,
                    alignItems: "center",
                  }}
                >
                  <span style={{ fontSize: 11, opacity: 0.65 }}>Runs:</span>
                  {detail.runs.map((run) => {
                    const matched = run.terminal_id
                      ? terminals.find((t) => t.id === run.terminal_id) ?? null
                      : null;
                    const label = run.role || run.label || run.title || run.agent;
                    return (
                      <button
                        key={run.id}
                        type="button"
                        className="odk-status-btn odk-status-btn--quiet"
                        disabled={!matched}
                        title={
                          matched
                            ? `Jump to terminal (${run.agent} · ${run.status})`
                            : `${run.agent} · ${run.status}`
                        }
                        onClick={() => {
                          if (matched) {
                            onClose();
                            onOpenTerminal(matched);
                          }
                        }}
                        style={{
                          fontSize: 11,
                          padding: "2px 7px",
                          borderRadius: 999,
                          background: "rgba(255,255,255,0.06)",
                        }}
                      >
                        {label} · {run.status}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              {/* Mail stream */}
              <div
                style={{
                  flex: 1,
                  overflowY: "auto",
                  padding: 14,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                {detail && detail.mail.length === 0 ? (
                  <div style={{ fontSize: 12, opacity: 0.65 }}>
                    No orchestration mail yet. Send a message below to align with the coordinator.
                  </div>
                ) : (
                  detail?.mail.map((m) => (
                    <div
                      key={m.id}
                      style={{
                        border: "1px solid rgb(var(--color-border, 60 60 68))",
                        borderRadius: 6,
                        padding: "8px 10px",
                        background:
                          m.from_label === "human"
                            ? "rgba(59, 130, 246, 0.08)"
                            : "rgba(255, 255, 255, 0.02)",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          justifyContent: "space-between",
                          alignItems: "center",
                          fontSize: 11,
                          marginBottom: 4,
                          opacity: 0.75,
                        }}
                      >
                        <span>
                          <strong>{m.from_label}</strong>
                          {m.to_label ? ` → ${m.to_label}` : ""}
                        </span>
                        <span style={{ textTransform: "uppercase", fontSize: 10 }}>
                          {m.kind}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, whiteSpace: "pre-wrap", lineHeight: 1.45 }}>
                        {m.body}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Composer */}
              <div
                style={{
                  padding: "10px 14px",
                  borderTop: "1px solid rgb(var(--color-border, 60 60 68))",
                  display: "flex",
                  gap: 8,
                }}
              >
                <input
                  type="text"
                  value={replyText}
                  disabled={sending}
                  placeholder="Reply to orchestration thread…"
                  onChange={(e) => setReplyText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendMail();
                    }
                  }}
                  style={{
                    flex: 1,
                    fontSize: 12,
                    padding: "6px 10px",
                    borderRadius: 5,
                    border: "1px solid rgb(var(--color-border, 60 60 68))",
                    background: "rgba(0,0,0,0.22)",
                    color: "inherit",
                  }}
                />
                <button
                  type="button"
                  className="odk-status-btn"
                  disabled={sending || !replyText.trim()}
                  onClick={() => void handleSendMail()}
                >
                  {sending ? "…" : "send"}
                </button>
              </div>
            </div>

            {/* Right Pane: Structured Goal Spec + Confirm & Start gate */}
            <div
              data-testid="goal-room-spec-pane"
              style={{
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
              }}
            >
              <div
                style={{
                  flex: 1,
                  overflowY: "auto",
                  padding: 16,
                  display: "flex",
                  flexDirection: "column",
                  gap: 14,
                }}
              >
                <div>
                  <div
                    style={{
                      fontSize: 11,
                      textTransform: "uppercase",
                      letterSpacing: 0.5,
                      opacity: 0.65,
                      marginBottom: 4,
                    }}
                  >
                    Outcome
                  </div>
                  <div style={{ fontSize: 13, lineHeight: 1.5, whiteSpace: "pre-wrap" }}>
                    {spec?.outcome?.trim()
                      ? spec.outcome
                      : "No Goal Spec recorded yet. Populate via `offdesk orch spec <id>`."}
                  </div>
                </div>

                {sections.map((section) =>
                  section.items.length > 0 ? (
                    <div key={section.key}>
                      <div
                        style={{
                          fontSize: 11,
                          textTransform: "uppercase",
                          letterSpacing: 0.5,
                          opacity: 0.65,
                          marginBottom: 4,
                        }}
                      >
                        {section.label}
                      </div>
                      <ul
                        style={{
                          margin: 0,
                          paddingLeft: 18,
                          fontSize: 12,
                          lineHeight: 1.55,
                          display: "flex",
                          flexDirection: "column",
                          gap: 3,
                        }}
                      >
                        {section.items.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null,
                )}
              </div>

              {/* Footer confirmation gate */}
              <div
                style={{
                  padding: "12px 16px",
                  borderTop: "1px solid rgb(var(--color-border, 60 60 68))",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                }}
              >
                <span style={{ fontSize: 11, opacity: 0.7 }}>
                  {confirmable
                    ? "Review spec and confirm to start execution."
                    : `Phase: ${orchestrationPhaseLabel(phase)}`}
                </span>
                <button
                  type="button"
                  data-testid="goal-room-confirm-btn"
                  disabled={!confirmable || confirming}
                  onClick={() => void handleConfirm()}
                  style={{
                    fontSize: 12,
                    fontWeight: 600,
                    padding: "6px 14px",
                    borderRadius: 5,
                    border: "1px solid transparent",
                    cursor: confirmable && !confirming ? "pointer" : "not-allowed",
                    background: confirmable
                      ? "rgb(var(--color-accent, 132 204 22))"
                      : "rgba(255,255,255,0.08)",
                    color: confirmable ? "#111" : "rgba(255,255,255,0.45)",
                  }}
                >
                  {confirming ? "Confirming…" : "Confirm & Start"}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  if (typeof document === "undefined") return panel;
  return createPortal(panel, document.body);
}
