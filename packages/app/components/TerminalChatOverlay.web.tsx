import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TerminalInfo } from "@offdesk/shared";
import {
  ArrowUp,
  Check,
  ListPlus,
  MessageSquare,
  Navigation,
  Terminal as TerminalIcon,
  X,
} from "lucide-react";
import { requestControl } from "@/lib/api";
import { colors } from "@/lib/colors";
import { rem } from "@/lib/rem";
import { enqueueTerminalPrompt, steerTerminalPrompt } from "@/lib/promptQueueApi";
import { AgentActivityFeed, type ActivityStep } from "./AgentActivityFeed.web";
import { DraftArtifactPreview } from "./DraftArtifactPreview.web";
import { PromptQueueBar } from "./PromptQueueBar.web";
import {
  getTerminalTranscript,
  mergeTranscriptMessages,
  type TerminalTranscriptMessage,
  type TerminalTranscriptQuestion,
} from "@/lib/terminalTranscriptApi";

const POLL_INTERVAL_MS = 1500;
const INITIAL_LIMIT = 120;

interface TerminalChatOverlayProps {
  terminal: TerminalInfo;
  deviceId: string;
  isActive: boolean;
  isVisible: boolean;
  isController: boolean;
  canType: boolean;
  onSendInput: (data: string) => void;
  onRequestControl?: (machineId: string) => void;
  onSwitchToTerminal: () => void;
}

function formatTime(atMs?: number): string | null {
  if (!atMs) return null;
  try {
    return new Date(atMs).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return null;
  }
}

export function TerminalChatOverlay({
  terminal,
  deviceId,
  isActive,
  isVisible,
  isController,
  canType,
  onSendInput,
  onRequestControl,
  onSwitchToTerminal,
}: TerminalChatOverlayProps) {
  const [messages, setMessages] = useState<TerminalTranscriptMessage[]>([]);
  const [pendingSends, setPendingSends] = useState<
    Array<{ id: string; text: string; at_ms: number; mode: "send" | "steer" }>
  >([]);
  const [found, setFound] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [queueRefreshTick, setQueueRefreshTick] = useState(0);
  const [pollTrigger, setPollTrigger] = useState(0);
  const [answeredQuestionIds, setAnsweredQuestionIds] = useState<Record<string, string>>({});

  const lastIdRef = useRef<string | undefined>(undefined);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const lastScrollTopRef = useRef(0);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  // Reset state when switching to a different terminal
  useEffect(() => {
    setMessages([]);
    setPendingSends([]);
    setFound(null);
    setError(null);
    setDraft("");
    setAnsweredQuestionIds({});
    lastIdRef.current = undefined;
    stickToBottomRef.current = true;
  }, [terminal.id, terminal.machine_id]);

  // Poll incremental transcript from Hub -> Machine -> Agent JSONL
  useEffect(() => {
    if (!isVisible || !terminal.reachable) return;
    let cancelled = false;
    let inFlight = false;
    let controller: AbortController | null = null;

    const poll = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      controller = new AbortController();
      try {
        const res = await getTerminalTranscript(terminal.machine_id, terminal.id, {
          after: lastIdRef.current,
          limit: INITIAL_LIMIT,
          signal: controller.signal,
        });
        if (cancelled) return;
        setFound(res.found);
        setError(null);
        if (res.messages.length > 0) {
          setMessages((prev) => {
            const next = mergeTranscriptMessages(prev, res.messages);
            if (next.length > 0) {
              lastIdRef.current = next[next.length - 1].id;
            }
            return next;
          });
          setPendingSends((prev) => {
            if (prev.length === 0) return prev;
            const incoming = res.messages;
            return prev.filter((pending) => {
              const matched = incoming.some(
                (m) =>
                  (m.role === "user" && m.text.trim() === pending.text.trim()) ||
                  (typeof m.at_ms === "number" && m.at_ms >= pending.at_ms - 2000 && m.role !== "user"),
              );
              return !matched && Date.now() - pending.at_ms < 120_000;
            });
          });
        }
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === "AbortError")) return;
        setError(err instanceof Error ? err.message : "Failed to load transcript");
      } finally {
        inFlight = false;
      }
    };

    void poll();
    const interval = window.setInterval(poll, isActive ? POLL_INTERVAL_MS : POLL_INTERVAL_MS * 3);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      controller?.abort();
    };
  }, [terminal.id, terminal.machine_id, terminal.reachable, isActive, isVisible, pollTrigger]);

  const pinToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    lastScrollTopRef.current = el.scrollTop;
  }, []);

  // Auto-scroll to bottom when new messages or optimistic sends arrive
  useLayoutEffect(() => {
    if (stickToBottomRef.current) pinToBottom();
  }, [messages.length, pendingSends.length, terminal.attention, pinToBottom]);

  // Content keeps growing after commit (markdown/code layout, tool rows, images, fonts) and the
  // scroller can be resized or revealed later, none of which changes messages.length. Re-pin on
  // any size change of the scroller or its content while the user has not scrolled up.
  useEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (stickToBottomRef.current) pinToBottom();
    });
    observer.observe(scroller);
    if (content) observer.observe(content);
    return () => observer.disconnect();
  }, [pinToBottom]);

  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const scrolledUp = el.scrollTop < lastScrollTopRef.current;
    lastScrollTopRef.current = el.scrollTop;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceFromBottom < 64) {
      stickToBottomRef.current = true;
    } else if (scrolledUp) {
      // Only an upward scroll releases the pin; content growth under a programmatic
      // scroll also leaves us far from the bottom but must not unpin.
      stickToBottomRef.current = false;
    }
  }, []);

  const sendToPty = useCallback(
    (payload: string) => {
      if (!canType) return;
      if (!isController) {
        onRequestControl?.(terminal.machine_id);
      }
      onSendInput(payload);
    },
    [canType, isController, onRequestControl, onSendInput, terminal.machine_id],
  );

  const scheduleFastPoll = useCallback(() => {
    window.setTimeout(() => setPollTrigger((t) => t + 1), 350);
    window.setTimeout(() => setPollTrigger((t) => t + 1), 1200);
  }, []);

  const handleSubmit = useCallback(() => {
    const trimmed = draft.trim();
    if (!trimmed || !canType) return;
    const now = Date.now();
    sendToPty(`${trimmed}\r`);
    setPendingSends((prev) => [
      ...prev,
      { id: `pending-${now}`, text: trimmed, at_ms: now, mode: "send" },
    ]);
    setDraft("");
    stickToBottomRef.current = true;
    scheduleFastPoll();
  }, [canType, draft, scheduleFastPoll, sendToPty]);

  const handleEnqueue = useCallback(async () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    try {
      await enqueueTerminalPrompt(terminal.id, trimmed);
      setDraft("");
      setQueueRefreshTick((t) => t + 1);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to queue prompt");
    }
  }, [draft, terminal.id]);

  const handleSteer = useCallback(async () => {
    const trimmed = draft.trim();
    if (!trimmed || !canType) return;
    try {
      const now = Date.now();
      if (deviceId) {
        await requestControl(terminal.machine_id, deviceId).catch(() => {});
      }
      await steerTerminalPrompt(terminal.id, trimmed, deviceId);
      setPendingSends((prev) => [
        ...prev,
        { id: `pending-steer-${now}`, text: trimmed, at_ms: now, mode: "steer" },
      ]);
      setDraft("");
      stickToBottomRef.current = true;
      setQueueRefreshTick((t) => t + 1);
      setError(null);
      scheduleFastPoll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to steer terminal");
    }
  }, [canType, deviceId, draft, scheduleFastPoll, terminal.id]);

  const handleAnswerQuestion = useCallback(
    (messageId: string, qIndex: number, answerLabel: string) => {
      if (!canType) return;
      sendToPty(`${answerLabel}\r`);
      setAnsweredQuestionIds((prev) => ({ ...prev, [`${messageId}:${qIndex}`]: answerLabel }));
    },
    [canType, sendToPty],
  );

  const groupedItems = useMemo(() => {
    const out: Array<
      | { kind: "message"; msg: TerminalTranscriptMessage }
      | { kind: "tools"; key: string; steps: ActivityStep[] }
    > = [];
    for (const msg of messages) {
      const isPlainTool = msg.role === "tool" && (!msg.questions || msg.questions.length === 0);
      if (isPlainTool) {
        const step: ActivityStep = {
          key: msg.id,
          kind: "tool",
          title: msg.text,
          status: "completed",
          text: "",
        };
        const prev = out[out.length - 1];
        if (prev && prev.kind === "tools") {
          prev.steps.push(step);
        } else {
          out.push({ kind: "tools", key: `tools-${msg.id}`, steps: [step] });
        }
      } else {
        out.push({ kind: "message", msg });
      }
    }
    return out;
  }, [messages]);

  return (
    <div
      data-testid="terminal-chat-overlay"
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        background: colors.bg0,
        color: colors.fg0,
        fontFamily:
          'system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif',
        zIndex: 5,
        overflow: "hidden",
      }}
    >
      {/* Transcript stream */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "20px 18px 20px 18px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
        }}
      >
        <div
          ref={contentRef}
          style={{
            width: "100%",
            maxWidth: 740,
            display: "flex",
            flexDirection: "column",
            gap: 14,
          }}
        >
        {error && (
          <div
            data-testid="terminal-chat-error"
            style={{
              padding: "8px 12px",
              borderRadius: 6,
              background: colors.bg2,
              border: `1px solid ${colors.danger}`,
              color: colors.danger,
              fontSize: rem(12),
            }}
          >
            {error}
          </div>
        )}

        {messages.length === 0 && !error && (
          <div
            data-testid="terminal-chat-empty"
            style={{
              margin: "auto",
              maxWidth: 420,
              textAlign: "center",
              padding: "24px 16px",
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              gap: 10,
              color: colors.fg2,
            }}
          >
            <MessageSquare size={22} style={{ color: colors.accent, opacity: 0.85 }} />
            <div style={{ fontSize: rem(13), fontWeight: 500, color: colors.fg0 }}>
              {found === false
                ? "No active coding agent detected in this terminal"
                : found === null
                  ? "Connecting to agent transcript…"
                  : "Waiting for conversation messages…"}
            </div>
            <div style={{ fontSize: rem(12), lineHeight: 1.45 }}>
              Start Claude Code, Codex, or Antigravity in this terminal to stream structured
              messages, tool calls, and questions here.
            </div>
            <button
              type="button"
              onClick={onSwitchToTerminal}
              style={{
                marginTop: 4,
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                padding: "6px 12px",
                borderRadius: 6,
                border: `1px solid ${colors.line}`,
                background: colors.bg1,
                color: colors.fg0,
                fontSize: rem(12),
                cursor: "pointer",
              }}
            >
              <TerminalIcon size={13} />
              Switch to Raw Terminal
            </button>
          </div>
        )}

        {groupedItems.map((entry) => {
          if (entry.kind === "tools") {
            return (
              <div key={entry.key} data-testid="chat-item-tool" style={{ width: "100%" }}>
                <AgentActivityFeed steps={entry.steps} />
              </div>
            );
          }

          const msg = entry.msg;
          const time = formatTime(msg.at_ms);

          if (msg.role === "user") {
            return (
              <div
                key={msg.id}
                data-testid="chat-item-user"
                style={{
                  alignSelf: "flex-end",
                  maxWidth: "78%",
                  padding: "10px 15px",
                  borderRadius: 16,
                  background: colors.bg2,
                  color: colors.fg0,
                  fontSize: rem(14),
                  lineHeight: 1.55,
                  whiteSpace: "pre-wrap",
                  overflowWrap: "anywhere",
                }}
              >
                <div>{msg.text}</div>
                {time && (
                  <div
                    style={{
                      marginTop: 4,
                      fontSize: rem(11),
                      color: colors.fg3,
                      textAlign: "right",
                    }}
                  >
                    {time}
                  </div>
                )}
              </div>
            );
          }

          if (msg.role === "tool" && msg.questions && msg.questions.length > 0) {
            return (
              <div
                key={msg.id}
                data-testid="chat-item-question"
                style={{
                  alignSelf: "flex-start",
                  width: "100%",
                  maxWidth: 680,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                {msg.questions.map((q, idx) => (
                  <QuestionCard
                    key={`${msg.id}:q:${idx}`}
                    question={q}
                    selectedAnswer={answeredQuestionIds[`${msg.id}:${idx}`]}
                    canType={canType}
                    onSelect={(label) => handleAnswerQuestion(msg.id, idx, label)}
                  />
                ))}
              </div>
            );
          }

          return (
            <div
              key={msg.id}
              data-testid="chat-item-agent"
              style={{
                alignSelf: "flex-start",
                width: "100%",
                color: colors.fg0,
                fontSize: rem(14),
                lineHeight: 1.65,
                overflowWrap: "anywhere",
              }}
            >
              <DraftArtifactPreview content={msg.text} compact />
              {time && (
                <div style={{ marginTop: 4, fontSize: rem(11), color: colors.fg3 }}>{time}</div>
              )}
            </div>
          );
        })}

        {pendingSends.map((p) => (
          <div
            key={p.id}
            data-testid="chat-item-pending-user"
            style={{
              alignSelf: "flex-end",
              maxWidth: "82%",
              padding: "8px 12px",
              borderRadius: 10,
              background: colors.bg2,
              border: `1px solid ${colors.line}`,
              color: colors.fg0,
              fontSize: rem(13),
              lineHeight: 1.5,
              whiteSpace: "pre-wrap",
              overflowWrap: "anywhere",
              opacity: 0.9,
            }}
          >
            <div>{p.text}</div>
            <div
              style={{
                marginTop: 4,
                fontSize: rem(10),
                color: colors.fg2,
                textAlign: "right",
              }}
            >
              {p.mode === "steer" ? "Steered · sent to terminal" : "Sent · waiting for reply…"}
            </div>
          </div>
        ))}

        {pendingSends.length > 0 && (
          <div
            data-testid="chat-pending-indicator"
            style={{
              alignSelf: "flex-start",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              padding: "5px 10px",
              borderRadius: 999,
              background: colors.bg1,
              border: `1px solid ${colors.border}`,
              color: colors.fg2,
              fontSize: rem(11.5),
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: 99,
                background: colors.accent,
                display: "inline-block",
              }}
            />
            Agent is responding…
          </div>
        )}
        </div>
      </div>

      {/* Confirmation quick-action bar when terminal needs interactive approval */}
      {terminal.attention === "confirmation" && (
        <div
          data-testid="terminal-chat-confirmation-bar"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            padding: "8px 14px",
            borderTop: `1px solid ${colors.border}`,
            background: colors.bg1,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontSize: rem(12), color: colors.fg0, fontWeight: 500 }}>
            Agent is waiting for confirmation
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              disabled={!canType}
              onClick={() => sendToPty("\r")}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "4px 10px",
                borderRadius: 5,
                border: `1px solid ${colors.accent}`,
                background: colors.accent,
                color: "#fff",
                fontSize: rem(11.5),
                cursor: canType ? "pointer" : "not-allowed",
                opacity: canType ? 1 : 0.5,
              }}
            >
              <Check size={12} />
              Approve (Enter)
            </button>
            <button
              type="button"
              disabled={!canType}
              onClick={() => sendToPty("y\r")}
              style={{
                padding: "4px 10px",
                borderRadius: 5,
                border: `1px solid ${colors.line}`,
                background: colors.bg2,
                color: colors.fg0,
                fontSize: rem(11.5),
                cursor: canType ? "pointer" : "not-allowed",
                opacity: canType ? 1 : 0.5,
              }}
            >
              Yes
            </button>
            <button
              type="button"
              disabled={!canType}
              onClick={() => sendToPty("\x1b")}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "4px 10px",
                borderRadius: 5,
                border: `1px solid ${colors.line}`,
                background: colors.bg2,
                color: colors.fg1,
                fontSize: rem(11.5),
                cursor: canType ? "pointer" : "not-allowed",
                opacity: canType ? 1 : 0.5,
              }}
            >
              <X size={12} />
              Esc
            </button>
          </div>
        </div>
      )}

      {/* Per-terminal prompt queue bar (mounted inside Chat view so raw terminal layout is untouched) */}
      <PromptQueueBar
        machineId={terminal.machine_id}
        terminalId={terminal.id}
        deviceId={deviceId}
        isActive={isActive}
        isVisible={isVisible}
        reachable={terminal.reachable}
        canType={canType}
        refreshSignal={queueRefreshTick}
      />

      {/* Composer sending directly into the underlying PTY, queueing, or steering */}
      <div
        style={{
          padding: "10px 14px",
          borderTop: `1px solid ${colors.border}`,
          background: colors.bg1,
          display: "flex",
          alignItems: "flex-end",
          gap: 6,
        }}
      >
        <textarea
          ref={composerRef}
          data-testid="terminal-chat-composer"
          value={draft}
          disabled={!canType}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              handleSubmit();
            }
          }}
          placeholder={
            canType
              ? "Message agent…"
              : "View only — take control to send"
          }
          rows={1}
          style={{
            flex: 1,
            resize: "none",
            minHeight: 38,
            maxHeight: 120,
            padding: "8px 11px",
            boxSizing: "border-box",
            borderRadius: 8,
            border: `1px solid ${colors.line}`,
            background: colors.bg0,
            color: colors.fg0,
            fontSize: rem(13),
            lineHeight: 1.4,
            fontFamily: "inherit",
            outline: "none",
            overflowY: "auto",
          }}
        />
        <button
          type="button"
          data-testid="terminal-chat-queue"
          disabled={!draft.trim()}
          onClick={() => void handleEnqueue()}
          title="Queue prompt to run after current turn finishes"
          style={{
            height: 36,
            padding: "0 9px",
            borderRadius: 8,
            border: `1px solid ${colors.line}`,
            background: colors.bg2,
            color: draft.trim() ? colors.fg0 : colors.fg2,
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            fontSize: rem(11.5),
            cursor: draft.trim() ? "pointer" : "not-allowed",
            flexShrink: 0,
          }}
        >
          <ListPlus size={14} />
          Queue
        </button>
        <button
          type="button"
          data-testid="terminal-chat-steer"
          disabled={!canType || !draft.trim()}
          onClick={() => void handleSteer()}
          title="Inject steering prompt immediately without changing queue"
          style={{
            height: 36,
            padding: "0 9px",
            borderRadius: 8,
            border: `1px solid ${colors.line}`,
            background: colors.bg2,
            color: canType && draft.trim() ? colors.fg0 : colors.fg2,
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            fontSize: rem(11.5),
            cursor: canType && draft.trim() ? "pointer" : "not-allowed",
            flexShrink: 0,
          }}
        >
          <Navigation size={13} />
          Steer
        </button>
        <button
          type="button"
          data-testid="terminal-chat-send"
          disabled={!canType || !draft.trim()}
          onClick={handleSubmit}
          aria-label="Send message"
          style={{
            height: 36,
            width: 36,
            borderRadius: 8,
            border: "none",
            background: canType && draft.trim() ? colors.accent : colors.bg2,
            color: canType && draft.trim() ? "#fff" : colors.fg2,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: canType && draft.trim() ? "pointer" : "not-allowed",
            flexShrink: 0,
          }}
        >
          <ArrowUp size={16} />
        </button>
      </div>
    </div>
  );
}

function QuestionCard({
  question,
  selectedAnswer,
  canType,
  onSelect,
}: {
  question: TerminalTranscriptQuestion;
  selectedAnswer?: string;
  canType: boolean;
  onSelect: (label: string) => void;
}) {
  return (
    <div
      style={{
        padding: "10px 12px",
        borderRadius: 8,
        background: colors.bg1,
        border: `1px solid ${colors.accent}`,
        display: "flex",
        flexDirection: "column",
        gap: 8,
      }}
    >
      {question.header && (
        <div
          style={{
            fontSize: rem(10.5),
            textTransform: "uppercase",
            letterSpacing: 0.5,
            color: colors.accent,
            fontWeight: 600,
          }}
        >
          {question.header}
        </div>
      )}
      <div style={{ fontSize: rem(13), color: colors.fg0, fontWeight: 500 }}>
        {question.question}
      </div>
      {question.options.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {question.options.map((opt) => {
            const isSelected = selectedAnswer === opt.label;
            return (
              <button
                key={opt.label}
                type="button"
                disabled={!canType}
                onClick={() => onSelect(opt.label)}
                title={opt.description}
                style={{
                  padding: "5px 10px",
                  borderRadius: 6,
                  border: `1px solid ${isSelected ? colors.accent : colors.line}`,
                  background: isSelected ? colors.accent : colors.bg2,
                  color: isSelected ? "#fff" : colors.fg0,
                  fontSize: rem(12),
                  cursor: canType ? "pointer" : "not-allowed",
                  opacity: canType ? 1 : 0.6,
                  textAlign: "left",
                }}
              >
                <div style={{ fontWeight: 500 }}>{opt.label}</div>
                {opt.description && (
                  <div
                    style={{
                      fontSize: rem(10.5),
                      opacity: isSelected ? 0.9 : 0.72,
                      marginTop: 2,
                    }}
                  >
                    {opt.description}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
