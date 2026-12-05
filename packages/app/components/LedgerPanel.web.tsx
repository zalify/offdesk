// The work-item ledger: what every Bot is working on, as an overlay drawer. Items are
// grouped by status; a row opens the item's detail (fields, event log, owner actions).

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { SpaceInfo } from "@offdesk/shared";
import { PanelRightClose, PanelRightOpen, X } from "lucide-react";

import { colors } from "@/lib/colors";
import { describeBotError } from "@/lib/botErrors";
import {
  actorLabel,
  ageLabel,
  buildStatusPatch,
  eventSummary,
  groupLedgerItems,
  latestReviewEvidence,
  ownerStatusTargets,
  requestedByLabel,
  requiredInputFor,
  reviewDecisionNote,
  scopeFor,
  staleLabel,
  statusLabel,
} from "@/lib/botsModel";
import {
  closeLedger,
  setLedgerDocked,
  useLedgerDocked,
  useLedgerRequest,
  useTerminalBots,
} from "@/lib/botsStore";
import {
  acceptWorkItem,
  commentWorkItem,
  getWorkItem,
  listWorkItems,
  patchWorkItem,
  rejectWorkItem,
  type WorkItem,
  type WorkItemDetail,
  type WorkItemStatus,
} from "@/lib/terminalBotsApi";
import { rem } from "@/lib/rem";
import { BotAvatar } from "./BotAvatar.web";
import "./Primitives.css";

const POLL_MS = 10_000;
const NARROW_QUERY = "(max-width: 767px)";

/** Touch sizes for the phone layout: 44px hit areas, 16px inputs (no iOS zoom on focus). */
const touchButton = { height: 44, minWidth: 44 } as const;
const touchInput = { height: 44, fontSize: 16 } as const;

/** The phone layout (below 768px): the ledger fills the screen instead of a side drawer. */
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.matchMedia(NARROW_QUERY).matches,
  );
  useEffect(() => {
    const query = window.matchMedia(NARROW_QUERY);
    const onChange = () => setNarrow(query.matches);
    onChange();
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return narrow;
}

const REQUIRED_PLACEHOLDER = {
  waiting_on: "在等什么？（必填）",
  note: "完成说明（必填）",
  reason: "取消原因（必填）",
} as const;

/** Width of the docked column; the terminal area gives up this much. */
const DOCK_WIDTH = 360;

/**
 * `overlay` is the drawer over the workbench (mounted once, at the root). `dock` is the right-hand
 * column (mounted in the desktop workbench row). Exactly one of them renders, by the persisted
 * docked choice; the phone layout never docks. `onDockedChange` tells the workbench when the
 * column appears or goes so it can re-fit the terminals.
 */
export function LedgerPanel({
  spaces,
  activeSpaceId,
  placement = "overlay",
  onDockedChange,
  forceOverlay = false,
}: {
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  placement?: "overlay" | "dock";
  onDockedChange?: (shown: boolean) => void;
  /** The dock sits in the workbench; while another page covers it the ledger opens as an overlay instead. */
  forceOverlay?: boolean;
}) {
  const request = useLedgerRequest();
  const docked = useLedgerDocked();
  const narrow = useNarrow();
  const asDock = docked && !narrow && !forceOverlay;
  const visible = Boolean(request) && (placement === "dock" ? asDock : !asDock);

  useEffect(() => {
    if (placement !== "dock" || !onDockedChange) return;
    onDockedChange(visible);
    return () => onDockedChange(false);
  }, [placement, visible, onDockedChange]);

  if (!request || !visible) return null;
  return (
    <LedgerPanelBody
      key={request.nonce}
      spaces={spaces}
      activeSpaceId={activeSpaceId}
      initialBotId={request.botId ?? null}
      initialItemId={request.itemId ?? null}
      docked={asDock}
    />
  );
}

function LedgerPanelBody({
  spaces,
  activeSpaceId,
  initialBotId,
  initialItemId,
  docked,
}: {
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  initialBotId: string | null;
  initialItemId: string | null;
  docked: boolean;
}) {
  const { bots } = useTerminalBots();
  const narrow = useNarrow();
  // Opened for one Bot or one item: that may live in another Space, so start wide.
  const [allSpaces, setAllSpaces] = useState(initialBotId !== null || initialItemId !== null);
  const [botFilter, setBotFilter] = useState<string | null>(initialBotId);
  const [items, setItems] = useState<WorkItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(initialItemId);
  const [closedOpen, setClosedOpen] = useState(false);

  const botsById = useMemo(() => new Map(bots.map((b) => [b.id, b])), [bots]);
  const scope = scopeFor(activeSpaceId, allSpaces);
  const scopeKey = scope.kind === "space" ? `space:${scope.id}` : scope.kind;
  const spaceName = (id: string | null) =>
    id ? spaces.find((s) => s.id === id)?.name ?? "Space" : "Default";

  const refresh = useCallback(async () => {
    try {
      const next = await listWorkItems({ scope, botId: botFilter, includeClosed: true });
      setItems(next ?? []);
      setError(null);
    } catch (err) {
      setError(describeBotError(err, "加载账本失败").message);
    } finally {
      setLoaded(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, botFilter]);

  useEffect(() => {
    void refresh();
    const id = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    // Docked, the ledger sits beside the terminals: Escape belongs to them.
    if (docked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (selectedId) setSelectedId(null);
      else closeLedger();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, docked]);

  const groups = useMemo(() => groupLedgerItems(items), [items]);
  const filterBot = botFilter ? botsById.get(botFilter) : null;

  const shell = (children: ReactNode) =>
    docked ? (
      <div
        data-testid="ledger-docked"
        style={{
          width: DOCK_WIDTH,
          flexShrink: 0,
          height: "100%",
          minHeight: 0,
          display: "flex",
        }}
      >
        {children}
      </div>
    ) : (
      <div
        data-testid="ledger-backdrop"
        data-narrow={narrow ? "true" : undefined}
        onClick={narrow ? undefined : closeLedger}
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 90,
          background: "rgba(0, 0, 0, 0.48)",
          display: "flex",
          justifyContent: "flex-end",
        }}
      >
        {children}
      </div>
    );

  return shell(
      <div
        data-testid="ledger-panel"
        data-docked={docked ? "true" : "false"}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: docked ? "100%" : narrow ? "100%" : "min(540px, 94vw)",
          height: "100%",
          background: colors.bg1,
          borderLeft: narrow ? "none" : `1px solid ${colors.line}`,
          paddingTop: narrow ? "env(safe-area-inset-top)" : undefined,
          paddingBottom: narrow ? "env(safe-area-inset-bottom)" : undefined,
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
          color: colors.fg0,
          fontFamily: "var(--font-sans)",
          boxSizing: "border-box",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "12px 14px",
            borderBottom: `1px solid ${colors.lineSoft}`,
            flexShrink: 0,
            flexWrap: "wrap",
          }}
        >
          <span style={{ fontWeight: 600, fontSize: rem(14), flex: 1 }}>账本</span>
          <button
            type="button"
            data-testid="ledger-space-toggle"
            className="odk-btn odk-btn--secondary odk-btn--sm"
            aria-pressed={allSpaces}
            onClick={() => setAllSpaces((v) => !v)}
            // .odk-btn lower-cases its label; a Space name must keep its case.
            style={{ textTransform: "none", ...(narrow ? touchButton : null) }}
          >
            {allSpaces ? "全部 Space" : `当前 Space：${spaceName(activeSpaceId)}`}
          </button>
          {narrow ? null : (
            <button
              type="button"
              data-testid="ledger-dock-toggle"
              className="odk-btn odk-btn--secondary odk-btn--sm"
              aria-pressed={docked}
              title={docked ? "取消固定，回到浮层" : "固定在工作台右侧"}
              onClick={() => setLedgerDocked(!docked)}
              style={{ textTransform: "none", display: "inline-flex", alignItems: "center", gap: 4 }}
            >
              {docked ? <PanelRightClose size={14} aria-hidden /> : <PanelRightOpen size={14} aria-hidden />}
              {docked ? "取消固定" : "固定在右侧"}
            </button>
          )}
          <button
            type="button"
            aria-label="关闭账本"
            data-testid="ledger-close"
            onClick={closeLedger}
            className="odk-btn odk-btn--secondary odk-btn--sm"
            style={narrow ? touchButton : undefined}
          >
            <X size={narrow ? 18 : 14} aria-hidden />
          </button>
        </div>

        {filterBot ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "8px 14px",
              borderBottom: `1px solid ${colors.lineSoft}`,
              fontSize: rem(12),
              color: colors.fg2,
            }}
          >
            <BotAvatar name={filterBot.name} size={16} />
            <span>只看 {filterBot.name}</span>
            <button
              type="button"
              className="odk-btn odk-btn--secondary odk-btn--sm"
              onClick={() => setBotFilter(null)}
              style={{ marginLeft: "auto", ...(narrow ? touchButton : null) }}
            >
              看全部 Bot
            </button>
          </div>
        ) : null}

        {error ? (
          <div role="alert" style={{ padding: "8px 14px", fontSize: rem(12), color: colors.err }}>
            {error}
          </div>
        ) : null}

        <div style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
          {selectedId ? (
            <LedgerDetail
              itemId={selectedId}
              botsById={botsById}
              spaceName={spaceName}
              narrow={narrow}
              onBack={() => setSelectedId(null)}
              onChanged={() => void refresh()}
            />
          ) : !loaded ? (
            <div style={{ padding: 16, fontSize: rem(12), color: colors.fg3 }}>加载中…</div>
          ) : items.length === 0 ? (
            <div data-testid="ledger-empty" style={{ padding: 16, fontSize: rem(12), color: colors.fg3 }}>
              账本里还没有事项。Bot 用 offdesk item add 记录它在做的事。
            </div>
          ) : (
            groups.map((group) => {
              if (group.items.length === 0) return null;
              const collapsible = group.key === "closed";
              const open = !collapsible || closedOpen;
              return (
                <section key={group.key} data-testid={`ledger-section-${group.key}`}>
                  <button
                    type="button"
                    disabled={!collapsible}
                    onClick={() => collapsible && setClosedOpen((v) => !v)}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      width: "100%",
                      padding: "10px 14px 6px",
                      background: "transparent",
                      border: "none",
                      color: colors.fg2,
                      fontSize: rem(11.5),
                      fontWeight: 600,
                      cursor: collapsible ? "pointer" : "default",
                      textAlign: "left",
                    }}
                  >
                    {collapsible ? (open ? "▾" : "▸") : null}
                    <span>{group.label}</span>
                    <span style={{ color: colors.fg3, fontWeight: 400 }}>{group.items.length}</span>
                  </button>
                  {open
                    ? group.items.map((item) => (
                        <LedgerRow
                          key={item.id}
                          item={item}
                          botName={botsById.get(item.bot_id)?.name ?? "Bot"}
                          showSpace={allSpaces}
                          spaceName={spaceName(item.space_id)}
                          narrow={narrow}
                          onOpen={() => setSelectedId(item.id)}
                        />
                      ))
                    : null}
                </section>
              );
            })
          )}
        </div>
      </div>,
  );
}

function LedgerRow({
  item,
  botName,
  showSpace,
  spaceName,
  narrow,
  onOpen,
}: {
  item: WorkItem;
  botName: string;
  showSpace: boolean;
  spaceName: string;
  narrow: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={`ledger-item-${item.number}`}
      data-status={item.status}
      onClick={onOpen}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 3,
        width: "100%",
        padding: narrow ? "12px 14px" : "8px 14px",
        minHeight: narrow ? 56 : undefined,
        background: "transparent",
        border: "none",
        borderTop: `1px solid ${colors.lineSoft}`,
        color: colors.fg0,
        textAlign: "left",
        cursor: "pointer",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <span style={{ fontSize: rem(11.5), color: colors.fg3, flexShrink: 0 }}>#{item.number}</span>
        <span
          style={{
            fontSize: rem(13),
            fontWeight: 500,
            minWidth: 0,
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
            flex: 1,
          }}
        >
          {item.title}
        </span>
        {item.status === "review" ? (
          <span
            data-testid="ledger-review-badge"
            style={{
              fontSize: rem(10.5),
              color: colors.accent,
              border: `1px solid ${colors.accent}`,
              borderRadius: 4,
              padding: "0 4px",
              flexShrink: 0,
            }}
          >
            待验收
          </span>
        ) : null}
        {item.stale ? (
          <span
            data-testid="ledger-stale-badge"
            style={{
              fontSize: rem(10.5),
              color: colors.warn,
              border: `1px solid ${colors.warn}`,
              borderRadius: 4,
              padding: "0 4px",
              flexShrink: 0,
            }}
          >
            {staleLabel(item.waited_days)}
          </span>
        ) : null}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: rem(11.5), color: colors.fg3 }}>
        <BotAvatar name={botName} size={14} />
        <span>{botName}</span>
        {showSpace ? <span>· {spaceName}</span> : null}
        {requestedByLabel(item) ? (
          <span data-testid="ledger-requested-by">· {requestedByLabel(item)}</span>
        ) : null}
        <span>· {ageLabel(item.updated_at)}</span>
        {item.status === "waiting" && item.waiting_on ? (
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            · 等：{item.waiting_on}
          </span>
        ) : null}
      </div>
    </button>
  );
}

function LedgerDetail({
  itemId,
  botsById,
  spaceName,
  narrow,
  onBack,
  onChanged,
}: {
  itemId: string;
  botsById: ReadonlyMap<string, { name: string }>;
  spaceName: (id: string | null) => string;
  narrow: boolean;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [detail, setDetail] = useState<WorkItemDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState<WorkItemStatus | "">("");
  const [input, setInput] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [reviewNote, setReviewNote] = useState("");

  const load = useCallback(async () => {
    try {
      setDetail(await getWorkItem(itemId));
      setError(null);
    } catch (err) {
      setError(describeBotError(err, "加载事项失败").message);
    }
  }, [itemId]);

  useEffect(() => {
    setDetail(null);
    void load();
  }, [load]);

  const run = async (action: () => Promise<unknown>, failure: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      await load();
      onChanged();
      return true;
    } catch (err) {
      setError(describeBotError(err, failure).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const decide = (action: "accept" | "reject") => {
    if (!detail) return;
    const note = reviewDecisionNote(action, reviewNote);
    if (note === null) return;
    const call = action === "accept" ? acceptWorkItem : rejectWorkItem;
    void run(() => call(detail.id, note), action === "accept" ? "验收失败" : "退回失败").then((ok) => {
      if (ok) setReviewNote("");
    });
  };

  const need = target ? requiredInputFor(target) : null;
  const statusPatch = target ? buildStatusPatch(target, input) : null;

  const section = (label: string, text: string) =>
    text ? (
      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
        <span style={{ fontSize: rem(11), color: colors.fg3 }}>{label}</span>
        <span style={{ fontSize: rem(13), whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{text}</span>
      </div>
    ) : null;

  return (
    <div data-testid="ledger-detail" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
      <button
        type="button"
        data-testid="ledger-detail-back"
        onClick={onBack}
        className="odk-btn odk-btn--secondary odk-btn--sm"
        style={{ alignSelf: "flex-start", ...(narrow ? touchButton : null) }}
      >
        ← 返回列表
      </button>
      {error ? (
        <div role="alert" style={{ fontSize: rem(12), color: colors.err }}>
          {error}
        </div>
      ) : null}
      {!detail ? (
        <div style={{ fontSize: rem(12), color: colors.fg3 }}>{error ? "" : "加载中…"}</div>
      ) : (
        <>
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
              <span style={{ fontSize: rem(12), color: colors.fg3 }}>#{detail.number}</span>
              <span style={{ fontSize: rem(15), fontWeight: 600 }}>{detail.title}</span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: rem(12), color: colors.fg2 }}>
              <BotAvatar name={botsById.get(detail.bot_id)?.name ?? "Bot"} size={14} />
              <span>{botsById.get(detail.bot_id)?.name ?? "Bot"}</span>
              <span>· {spaceName(detail.space_id)}</span>
              <span data-testid="ledger-detail-status">· {statusLabel(detail.status)}</span>
              {requestedByLabel(detail) ? (
                <span data-testid="ledger-detail-requested-by">· {requestedByLabel(detail)}</span>
              ) : null}
              {detail.stale ? (
                <span style={{ color: colors.warn }}>· {staleLabel(detail.waited_days)}</span>
              ) : null}
            </div>
          </div>
          {section("做到什么算完成", detail.done_means)}
          {section("说明", detail.body)}
          {detail.status === "waiting" ? section("在等", detail.waiting_on) : null}
          {section(detail.canceled_by_owner ? "取消原因" : "完成说明", detail.close_note)}
          {detail.status === "review" ? (
            <ReviewBlock
              evidence={latestReviewEvidence(detail.events)}
              note={reviewNote}
              busy={busy}
              narrow={narrow}
              onNote={setReviewNote}
              onDecide={decide}
            />
          ) : null}

          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <span style={{ fontSize: rem(11), color: colors.fg3 }}>记录</span>
            <ol
              data-testid="ledger-events"
              style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}
            >
              {detail.events.map((event) => (
                <li
                  key={event.id}
                  data-testid={`ledger-event-${event.kind}`}
                  data-actor={event.actor_kind}
                  style={{ fontSize: rem(12), color: colors.fg1, display: "flex", flexDirection: "column" }}
                >
                  <span style={{ color: colors.fg3 }}>
                    {actorLabel(event, botsById)} · {new Date(event.at).toLocaleString("zh-CN")}
                  </span>
                  <span style={{ whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{eventSummary(event)}</span>
                </li>
              ))}
            </ol>
          </div>

          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              borderTop: `1px solid ${colors.lineSoft}`,
              paddingTop: 12,
            }}
          >
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <select
                data-testid="ledger-status-select"
                value={target}
                disabled={busy}
                onChange={(e) => {
                  setTarget(e.target.value as WorkItemStatus | "");
                  setInput("");
                }}
                className="odk-input"
                style={{ flex: "0 0 auto", width: "auto", ...(narrow ? touchInput : null) }}
              >
                <option value="">改状态…</option>
                {ownerStatusTargets(detail.status).map((s) => (
                  <option key={s} value={s}>
                    {statusLabel(s)}
                  </option>
                ))}
              </select>
              {need ? (
                <input
                  type="text"
                  data-testid="ledger-status-input"
                  value={input}
                  disabled={busy}
                  placeholder={REQUIRED_PLACEHOLDER[need]}
                  onChange={(e) => setInput(e.target.value)}
                  className="odk-input"
                  style={{ flex: 1, minWidth: 0, ...(narrow ? touchInput : null) }}
                />
              ) : (
                <span style={{ flex: 1 }} />
              )}
              <button
                type="button"
                data-testid="ledger-status-submit"
                disabled={busy || !statusPatch}
                onClick={() => {
                  if (!statusPatch) return;
                  void run(() => patchWorkItem(detail.id, statusPatch), "更新状态失败").then((ok) => {
                    if (ok) {
                      setTarget("");
                      setInput("");
                    }
                  });
                }}
                className="odk-btn odk-btn--primary odk-btn--sm"
                style={narrow ? touchButton : undefined}
              >
                更新
              </button>
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                type="text"
                data-testid="ledger-comment-input"
                value={comment}
                disabled={busy}
                placeholder="留言（Bot 会在账本里看到）"
                onChange={(e) => setComment(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing && comment.trim()) {
                    e.preventDefault();
                    void run(() => commentWorkItem(detail.id, comment.trim()), "留言失败").then((ok) => {
                      if (ok) setComment("");
                    });
                  }
                }}
                className="odk-input"
                style={{ flex: 1, minWidth: 0, ...(narrow ? touchInput : null) }}
              />
              <button
                type="button"
                data-testid="ledger-comment-submit"
                disabled={busy || !comment.trim()}
                onClick={() =>
                  void run(() => commentWorkItem(detail.id, comment.trim()), "留言失败").then((ok) => {
                    if (ok) setComment("");
                  })
                }
                className="odk-btn odk-btn--secondary odk-btn--sm"
                style={narrow ? touchButton : undefined}
              >
                留言
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** What the worker handed back (PR link or diff) and the owner's 通过 / 退回. */
function ReviewBlock({
  evidence,
  note,
  busy,
  narrow,
  onNote,
  onDecide,
}: {
  evidence: ReturnType<typeof latestReviewEvidence>;
  note: string;
  busy: boolean;
  narrow: boolean;
  onNote: (value: string) => void;
  onDecide: (action: "accept" | "reject") => void;
}) {
  const canReject = reviewDecisionNote("reject", note) !== null;
  return (
    <div
      data-testid="ledger-review"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 8,
        border: `1px solid ${colors.accent}`,
        borderRadius: 8,
        padding: 10,
      }}
    >
      <span style={{ fontSize: rem(12), fontWeight: 600 }}>待验收</span>
      {evidence?.pr ? (
        <a
          data-testid="ledger-review-pr"
          href={evidence.pr}
          target="_blank"
          rel="noreferrer noopener"
          style={{ fontSize: rem(13), color: colors.accent, wordBreak: "break-all" }}
        >
          {evidence.pr}
        </a>
      ) : null}
      {evidence?.diff ? (
        <pre
          data-testid="ledger-review-diff"
          style={{
            margin: 0,
            maxHeight: 220,
            overflow: "auto",
            fontSize: rem(11.5),
            fontFamily: "var(--font-mono)",
            background: colors.bg0,
            padding: 8,
            borderRadius: 6,
            whiteSpace: "pre-wrap",
            wordBreak: "break-all",
          }}
        >
          {evidence.diff}
        </pre>
      ) : null}
      {evidence?.note ? (
        <span data-testid="ledger-review-note" style={{ fontSize: rem(12), whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
          {evidence.note}
        </span>
      ) : null}
      {!evidence ? <span style={{ fontSize: rem(12), color: colors.fg3 }}>没有附件</span> : null}
      <input
        type="text"
        data-testid="ledger-review-note-input"
        value={note}
        disabled={busy}
        placeholder="备注（退回时必填，工人会看到）"
        onChange={(e) => onNote(e.target.value)}
        className="odk-input"
        style={narrow ? touchInput : undefined}
      />
      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          data-testid="ledger-review-accept"
          disabled={busy}
          onClick={() => onDecide("accept")}
          className="odk-btn odk-btn--primary odk-btn--sm"
          style={{ flex: 1, ...(narrow ? touchButton : null) }}
        >
          通过
        </button>
        <button
          type="button"
          data-testid="ledger-review-reject"
          disabled={busy || !canReject}
          onClick={() => onDecide("reject")}
          className="odk-btn odk-btn--secondary odk-btn--sm"
          style={{ flex: 1, ...(narrow ? touchButton : null) }}
        >
          退回
        </button>
      </div>
    </div>
  );
}
