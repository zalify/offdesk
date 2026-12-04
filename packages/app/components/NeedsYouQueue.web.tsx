import { useCallback, useEffect, useRef, useState } from "react";
import type { TerminalInfo } from "@offdesk/shared";

import { ApiError } from "@/lib/api";
import { describeBotError } from "@/lib/botErrors";
import { deliveryStatusCopy, needsYouSpaceArg, scopeFor, staleLabel } from "@/lib/botsModel";
import { openLedger } from "@/lib/botsStore";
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
import { BotAvatar } from "./BotAvatar.web";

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
  const [allSpaces, setAllSpaces] = useState(false);
  const scope = scopeFor(activeSpaceId, allSpaces);
  const spaceArg = needsYouSpaceArg(scope);
  const [items, setItems] = useState<NeedsYouItem[]>([]);
  const [open, setOpen] = useState(false);
  const [goalRoomOrchId, setGoalRoomOrchId] = useState<string | null | undefined>(undefined);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const next = await fetchNeedsYou(signal, spaceArg);
        setItems(next);
      } catch {
        // Silently ignore transient polling errors or older hubs without /api/needs-you
      }
    },
    [spaceArg],
  );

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
    opts: { text?: string; optionId?: string; approve?: boolean; skip?: boolean },
  ) => {
    setBusyId(item.id);
    setError(null);
    const isAsk = item.kind === "bot_ask";
    // A Bot's question leaves the list the moment it is answered; the refresh below puts
    // it back (with a delivery status) only if the answer has not reached the terminal.
    if (isAsk) setItems((prev) => prev.filter((i) => i.id !== item.id));
    try {
      await replyNeedsYou(buildReplyPayload(item, { ...opts, deviceId }));
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[item.id];
        return next;
      });
      await refresh();
    } catch (err) {
      if (isAsk) {
        setError(
          err instanceof ApiError && err.status === 409
            ? "已经回答过了"
            : describeBotError(err, "回答失败").message,
        );
        await refresh();
      } else {
        setError(err instanceof Error ? err.message : "Failed to send reply");
      }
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
              <button
                type="button"
                className="odk-status-btn odk-status-btn--quiet"
                data-testid="needs-you-space-toggle"
                aria-pressed={allSpaces}
                title={allSpaces ? "现在显示所有 Space，点击只看当前 Space" : "现在只显示当前 Space，点击显示全部"}
                onClick={() => setAllSpaces((v) => !v)}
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
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {items.map((item) => {
                const matchedTerminal = item.terminal_id
                  ? terminals.find((t) => t.id === item.terminal_id) ?? null
                  : null;
                const draft = drafts[item.id] ?? "";
                const busy = busyId === item.id;
                if (item.kind === "bot_ask") {
                  return (
                    <BotAskCard
                      key={item.id}
                      item={item}
                      busy={busy}
                      draft={draft}
                      onDraft={(text) => setDrafts((prev) => ({ ...prev, [item.id]: text }))}
                      onReply={(opts) => void sendReply(item, opts)}
                      onOpenItem={() => {
                        setOpen(false);
                        openLedger({ botId: item.bot_id, itemId: item.item_id });
                      }}
                    />
                  );
                }
                if (item.kind === "bot_item") {
                  return (
                    <BotItemCard
                      key={item.id}
                      item={item}
                      onOpen={() => {
                        setOpen(false);
                        openLedger({ botId: item.bot_id, itemId: item.item_id });
                      }}
                    />
                  );
                }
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
                          <OptionButton
                            key={opt.id}
                            option={opt}
                            recommended={item.recommended === opt.id}
                            disabled={busy}
                            onClick={() => void sendReply(item, { optionId: opt.id })}
                          />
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

function OptionButton({
  option,
  recommended,
  disabled,
  onClick,
}: {
  option: { id: string; label: string; detail?: string | null };
  recommended: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="odk-status-btn"
      data-testid={`needs-you-option-${option.id}`}
      data-recommended={recommended ? "true" : undefined}
      disabled={disabled}
      title={option.detail ?? undefined}
      onClick={onClick}
      style={recommended ? { borderColor: colors.accent, color: colors.accent, fontWeight: 600 } : undefined}
    >
      {option.label}
      {recommended ? <span style={{ marginLeft: 4, fontSize: 10, opacity: 0.85 }}>推荐</span> : null}
    </button>
  );
}

const cardStyle = {
  border: `1px solid ${colors.border}`,
  borderRadius: 6,
  padding: 10,
  display: "flex",
  flexDirection: "column",
  gap: 6,
} as const;

function BotHeader({ item, right }: { item: NeedsYouItem; right?: string }) {
  const name = item.bot_name ?? item.title;
  return (
    <div
      style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, fontSize: 12 }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
        <BotAvatar name={name} size={16} />
        <span style={{ fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {name}
        </span>
      </div>
      {right ? <span style={{ fontSize: 11, opacity: 0.6, flexShrink: 0 }}>{right}</span> : null}
    </div>
  );
}

function ItemLink({ item, onOpen }: { item: NeedsYouItem; onOpen: () => void }) {
  if (item.item_number == null) return null;
  return (
    <button
      type="button"
      className="odk-status-btn odk-status-btn--quiet"
      data-testid="needs-you-item-link"
      onClick={onOpen}
      title="在账本中打开"
      style={{ alignSelf: "flex-start", padding: "0 4px" }}
    >
      #{item.item_number}
    </button>
  );
}

function BotAskCard({
  item,
  busy,
  draft,
  onDraft,
  onReply,
  onOpenItem,
}: {
  item: NeedsYouItem;
  busy: boolean;
  draft: string;
  onDraft: (text: string) => void;
  onReply: (opts: { text?: string; optionId?: string; skip?: boolean }) => void;
  onOpenItem: () => void;
}) {
  const delivery = deliveryStatusCopy(item.delivery_status);
  const answered = item.delivery_status != null;
  return (
    <div data-testid="needs-you-bot-ask" data-answered={answered ? "true" : undefined} style={cardStyle}>
      <>
        <BotHeader item={item} right={answered ? undefined : formatWaitingDuration(item.waiting_since_ms)} />
        <ItemLink item={item} onOpen={onOpenItem} />
        <div style={{ fontSize: 12, opacity: 0.92, whiteSpace: "pre-wrap" }}>{item.prompt}</div>
        {answered ? (
          <>
            {item.answer_text ? (
              <div style={{ fontSize: 12, opacity: 0.75, whiteSpace: "pre-wrap" }}>你的回答：{item.answer_text}</div>
            ) : null}
            {delivery ? (
              <div
                data-testid="needs-you-delivery-status"
                data-delivery={item.delivery_status ?? undefined}
                style={{ fontSize: 11, color: item.delivery_status === "failed" ? colors.err : colors.warn }}
              >
                {delivery}
              </div>
            ) : null}
          </>
        ) : (
          <>
            {item.options && item.options.length > 0 ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {item.options.map((opt) => (
                  <OptionButton
                    key={opt.id}
                    option={opt}
                    recommended={item.recommended === opt.id}
                    disabled={busy}
                    onClick={() => onReply({ optionId: opt.id })}
                  />
                ))}
              </div>
            ) : null}
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              {item.allow_free_text ? (
                <>
                  <input
                    type="text"
                    data-testid="needs-you-free-text"
                    value={draft}
                    disabled={busy}
                    placeholder="或者直接写回答…"
                    onChange={(e) => onDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        if (draft.trim()) onReply({ text: draft.trim() });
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
                    data-testid="needs-you-free-text-send"
                    disabled={busy || !draft.trim()}
                    onClick={() => onReply({ text: draft.trim() })}
                  >
                    回答
                  </button>
                </>
              ) : (
                <span style={{ flex: 1 }} />
              )}
              <button
                type="button"
                className="odk-status-btn odk-status-btn--quiet"
                data-testid="needs-you-skip"
                disabled={busy}
                onClick={() => onReply({ skip: true })}
              >
                跳过
              </button>
            </div>
          </>
        )}
      </>
    </div>
  );
}

function BotItemCard({ item, onOpen }: { item: NeedsYouItem; onOpen: () => void }) {
  return (
    <div data-testid="needs-you-bot-item" style={cardStyle}>
      <>
        <BotHeader item={item} right={formatWaitingDuration(item.waiting_since_ms)} />
        <div style={{ fontSize: 12, fontWeight: 600 }}>
          {item.item_number != null ? `#${item.item_number} ` : ""}
          {item.title}
        </div>
        {item.prompt ? <div style={{ fontSize: 12, opacity: 0.85 }}>在等：{item.prompt}</div> : null}
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {item.stale ? (
            <span data-testid="needs-you-stale-badge" style={{ fontSize: 11, color: colors.warn }}>
              {staleLabel(item.waited_days)}
            </span>
          ) : null}
          <button
            type="button"
            className="odk-status-btn odk-status-btn--quiet"
            data-testid="needs-you-open-ledger-item"
            onClick={onOpen}
            style={{ marginLeft: "auto" }}
          >
            在账本中打开
          </button>
        </div>
      </>
    </div>
  );
}
