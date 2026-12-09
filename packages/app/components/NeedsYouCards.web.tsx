// The Needs-you cards, shared by the desktop popover (NeedsYouQueue) and the phone's
// full-screen panel (MobileNeedsYouPanel). One card renderer per kind, so both surfaces
// answer the same way. `touch` bumps hit areas and input size for phones.

import { useState } from "react";
import type { TerminalInfo } from "@offdesk/shared";

import { deliveryStatusCopy, staleLabel } from "@/lib/botsModel";
import { colors } from "@/lib/colors";
import {
  formatWaitingDuration,
  needsYouKindLabel,
  type NeedsYouItem,
} from "@/lib/orchestrationApi";
import { BOTS_LEGACY_FEATURES_ENABLED } from "@/lib/botsFeatureFlags";
import { BotAvatar } from "./BotAvatar.web";

export interface NeedsYouReplyOptions {
  text?: string;
  optionId?: string;
  approve?: boolean;
  skip?: boolean;
}

const TOUCH_HEIGHT = 44;

export function NeedsYouCardList({
  items,
  terminals,
  drafts,
  busyId,
  touch = false,
  onDraft,
  onReply,
  onOpenLedgerItem,
  onOpenTerminal,
  onOpenGoalRoom,
}: {
  items: NeedsYouItem[];
  terminals: TerminalInfo[];
  drafts: Record<string, string>;
  busyId: string | null;
  touch?: boolean;
  onDraft: (itemId: string, text: string) => void;
  onReply: (item: NeedsYouItem, opts: NeedsYouReplyOptions) => void;
  onOpenLedgerItem: (item: NeedsYouItem) => void;
  onOpenTerminal: (terminal: TerminalInfo) => void;
  onOpenGoalRoom?: (orchestrationId: string) => void;
}) {
  return (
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
              touch={touch}
              onDraft={(text) => onDraft(item.id, text)}
              onReply={(opts) => onReply(item, opts)}
              onOpenItem={() => onOpenLedgerItem(item)}
            />
          );
        }
        if (item.kind === "bot_rule" || item.kind === "bot_soul") {
          return (
            <BotProposalCard
              key={item.id}
              item={item}
              busy={busy}
              touch={touch}
              onReply={(opts) => onReply(item, opts)}
            />
          );
        }
        if (item.kind === "bot_item") {
          return (
            <BotItemCard key={item.id} item={item} touch={touch} onOpen={() => onOpenLedgerItem(item)} />
          );
        }
        return (
          <GenericCard
            key={item.id}
            item={item}
            busy={busy}
            draft={draft}
            touch={touch}
            matchedTerminal={matchedTerminal}
            onDraft={(text) => onDraft(item.id, text)}
            onReply={(opts) => onReply(item, opts)}
            onOpenTerminal={onOpenTerminal}
            onOpenGoalRoom={onOpenGoalRoom}
          />
        );
      })}
    </div>
  );
}

function inputStyle(touch: boolean) {
  return {
    flex: 1,
    minWidth: 0,
    fontSize: touch ? 16 : 12,
    minHeight: touch ? TOUCH_HEIGHT : undefined,
    padding: touch ? "6px 10px" : "4px 8px",
    borderRadius: 4,
    border: `1px solid ${colors.border}`,
    background: "rgba(0,0,0,0.2)",
    color: "inherit",
  } as const;
}

function buttonStyle(touch: boolean) {
  return touch ? ({ minHeight: TOUCH_HEIGHT, padding: "6px 14px", fontSize: 14 } as const) : undefined;
}

function GenericCard({
  item,
  busy,
  draft,
  touch,
  matchedTerminal,
  onDraft,
  onReply,
  onOpenTerminal,
  onOpenGoalRoom,
}: {
  item: NeedsYouItem;
  busy: boolean;
  draft: string;
  touch: boolean;
  matchedTerminal: TerminalInfo | null;
  onDraft: (text: string) => void;
  onReply: (opts: NeedsYouReplyOptions) => void;
  onOpenTerminal: (terminal: TerminalInfo) => void;
  onOpenGoalRoom?: (orchestrationId: string) => void;
}) {
  return (
    <div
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
          fontSize: touch ? 13 : 12,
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
        <div style={{ fontSize: touch ? 13 : 12, opacity: 0.88, whiteSpace: "pre-wrap" }}>{item.prompt}</div>
      ) : null}

      {item.options && item.options.length > 0 ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {item.options.map((opt) => (
            <OptionButton
              key={opt.id}
              option={opt}
              recommended={item.recommended === opt.id}
              disabled={busy}
              touch={touch}
              onClick={() => onReply({ optionId: opt.id })}
            />
          ))}
        </div>
      ) : null}

      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: touch ? "wrap" : undefined }}>
        <input
          type="text"
          value={draft}
          disabled={busy}
          placeholder={
            item.kind === "terminal_confirmation" ? "Optional text or press Enter..." : "Type a reply..."
          }
          onChange={(e) => onDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (draft.trim() || item.kind === "terminal_confirmation") {
                onReply({ text: draft.trim() || undefined });
              }
            }
          }}
          style={inputStyle(touch)}
        />
        <button
          type="button"
          className="odk-status-btn"
          style={buttonStyle(touch)}
          disabled={busy || (item.kind !== "terminal_confirmation" && !draft.trim())}
          onClick={() => onReply({ text: draft.trim() || undefined })}
        >
          {busy ? "…" : item.kind === "terminal_confirmation" && !draft.trim() ? "enter" : "reply"}
        </button>
        {BOTS_LEGACY_FEATURES_ENABLED && item.orchestration_id && onOpenGoalRoom ? (
          <button
            type="button"
            className="odk-status-btn odk-status-btn--quiet"
            style={buttonStyle(touch)}
            onClick={() => onOpenGoalRoom(item.orchestration_id!)}
          >
            spec
          </button>
        ) : null}
        {matchedTerminal ? (
          <button
            type="button"
            className="odk-status-btn odk-status-btn--quiet"
            style={buttonStyle(touch)}
            onClick={() => onOpenTerminal(matchedTerminal)}
          >
            open ↵
          </button>
        ) : null}
      </div>
    </div>
  );
}

function OptionButton({
  option,
  recommended,
  disabled,
  touch,
  onClick,
}: {
  option: { id: string; label: string; detail?: string | null };
  recommended: boolean;
  disabled: boolean;
  touch: boolean;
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
      style={{
        ...buttonStyle(touch),
        textTransform: "none",
        ...(recommended ? { borderColor: colors.accent, color: colors.accent, fontWeight: 600 } : null),
      }}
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

function ItemLink({ item, touch, onOpen }: { item: NeedsYouItem; touch: boolean; onOpen: () => void }) {
  if (item.item_number == null) return null;
  return (
    <button
      type="button"
      className="odk-status-btn odk-status-btn--quiet"
      data-testid="needs-you-item-link"
      onClick={onOpen}
      title="在账本中打开"
      style={{ alignSelf: "flex-start", padding: "0 4px", ...(touch ? { minHeight: 36, padding: "0 8px" } : null) }}
    >
      #{item.item_number}
    </button>
  );
}

function BotAskCard({
  item,
  busy,
  draft,
  touch,
  onDraft,
  onReply,
  onOpenItem,
}: {
  item: NeedsYouItem;
  busy: boolean;
  draft: string;
  touch: boolean;
  onDraft: (text: string) => void;
  onReply: (opts: { text?: string; optionId?: string; skip?: boolean }) => void;
  onOpenItem: () => void;
}) {
  const delivery = deliveryStatusCopy(item.delivery_status);
  const answered = item.delivery_status != null;
  const fontSize = touch ? 14 : 12;
  return (
    <div data-testid="needs-you-bot-ask" data-answered={answered ? "true" : undefined} style={cardStyle}>
      <BotHeader item={item} right={answered ? undefined : formatWaitingDuration(item.waiting_since_ms)} />
      <ItemLink item={item} touch={touch} onOpen={onOpenItem} />
      <div style={{ fontSize, opacity: 0.92, whiteSpace: "pre-wrap" }}>{item.prompt}</div>
      {answered ? (
        <>
          {item.answer_text ? (
            <div style={{ fontSize, opacity: 0.75, whiteSpace: "pre-wrap" }}>你的回答：{item.answer_text}</div>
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
                  touch={touch}
                  onClick={() => onReply({ optionId: opt.id })}
                />
              ))}
            </div>
          ) : null}
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: touch ? "wrap" : undefined }}>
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
                  style={inputStyle(touch)}
                />
                <button
                  type="button"
                  className="odk-status-btn"
                  data-testid="needs-you-free-text-send"
                  style={buttonStyle(touch)}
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
              style={buttonStyle(touch)}
              disabled={busy}
              onClick={() => onReply({ skip: true })}
            >
              跳过
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function BotItemCard({ item, touch, onOpen }: { item: NeedsYouItem; touch: boolean; onOpen: () => void }) {
  const fontSize = touch ? 14 : 12;
  return (
    <div data-testid="needs-you-bot-item" style={cardStyle}>
      <BotHeader item={item} right={formatWaitingDuration(item.waiting_since_ms)} />
      <div style={{ fontSize, fontWeight: 600 }}>
        {item.item_number != null ? `#${item.item_number} ` : ""}
        {item.title}
      </div>
      {item.prompt ? <div style={{ fontSize, opacity: 0.85 }}>在等：{item.prompt}</div> : null}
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
          style={{ marginLeft: "auto", ...buttonStyle(touch) }}
        >
          在账本中打开
        </button>
      </div>
    </div>
  );
}

const LONG_PROPOSAL_CHARS = 200;

export function isLongProposal(text: string): boolean {
  return text.length > LONG_PROPOSAL_CHARS || text.split("\n").length > 6;
}

export function proposalTitle(item: NeedsYouItem): string {
  const name = item.bot_name ?? item.title;
  return item.kind === "bot_rule" ? `${name} 想加一条规矩` : `${name} 起草了自己的身份（SOUL）`;
}

/** A Bot's proposed rule (确认 / 不要) or drafted SOUL (采纳 / 不要); the text is the card's prompt. */
function BotProposalCard({
  item,
  busy,
  touch,
  onReply,
}: {
  item: NeedsYouItem;
  busy: boolean;
  touch: boolean;
  onReply: (opts: NeedsYouReplyOptions) => void;
}) {
  const isRule = item.kind === "bot_rule";
  const text = item.prompt ?? "";
  const long = isLongProposal(text);
  const [expanded, setExpanded] = useState(false);
  const fontSize = touch ? 14 : 12;
  const collapsed = long && !expanded;
  return (
    <div data-testid={isRule ? "needs-you-bot-rule" : "needs-you-bot-soul"} style={cardStyle}>
      <BotHeader item={item} right={formatWaitingDuration(item.waiting_since_ms)} />
      <div data-testid="needs-you-proposal-title" style={{ fontSize, fontWeight: 600 }}>
        {proposalTitle(item)}
      </div>
      <div
        data-testid="needs-you-proposal-text"
        style={{
          fontSize,
          opacity: 0.92,
          whiteSpace: "pre-wrap",
          overflowWrap: "anywhere",
          ...(collapsed
            ? { maxHeight: "6.5em", overflow: "hidden", WebkitMaskImage: "linear-gradient(#000 60%, transparent)" }
            : null),
        }}
      >
        {text}
      </div>
      {long ? (
        <button
          type="button"
          className="odk-status-btn odk-status-btn--quiet"
          data-testid="needs-you-proposal-toggle"
          onClick={() => setExpanded((v) => !v)}
          style={{ alignSelf: "flex-start", textTransform: "none", ...buttonStyle(touch) }}
        >
          {expanded ? "收起" : "展开全文"}
        </button>
      ) : null}
      {item.options && item.options.length > 0 ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {item.options.map((opt) => (
            <OptionButton
              key={opt.id}
              option={opt}
              recommended={false}
              disabled={busy}
              touch={touch}
              onClick={() => onReply({ optionId: opt.id })}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}
