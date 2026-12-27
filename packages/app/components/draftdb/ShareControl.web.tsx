// "share" action: create / list / revoke public links for a draft, a database
// row (a row is a draft) or the open database view.
//
// A draft's link is made on Offdesk Cloud (share/DraftPublicShare), where anyone can open it.
// The Hub's own links are used for databases, and for a Hub at a public address without Cloud.
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Share2 } from "lucide-react";

import { createDraftShare, listDraftShares, revokeDraftShare } from "@/lib/api";
import type { DraftShare } from "@/lib/api";
import { hubErrorMessage } from "@/lib/draftDatabases";
import { EXPIRY_OPTIONS, expiryLabel, relativeAgo, summarizeAssets, truncateMiddle } from "@/lib/draftShares";
import {
  Button,
  IconButton,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  UnstyledAction,
} from "@/components/odk-ui";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";
import { useI18n } from "@/lib/i18n";
import {
  DraftPublicSharePanel,
  isLive,
  useDraftShareCloud,
  useSharedPage,
} from "../share/DraftPublicShare.web";
import { MONO, Popover, Sheet, openExternalLink } from "./ui.web";

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export interface DraftSharesState {
  /** False when the hub has no sharing for this draft. */
  available: boolean | null;
  shares: DraftShare[] | null;
  load: () => Promise<void>;
}

export function useDraftShares(targetId: string): DraftSharesState {
  const [shares, setShares] = useState<DraftShare[] | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await listDraftShares(targetId);
      setAvailable(list !== null);
      setShares(list);
    } catch {
      // Transient failure: keep whatever we had and leave the button usable.
      setAvailable((a) => a ?? true);
    }
  }, [targetId]);

  useEffect(() => {
    setShares(null);
    void load();
  }, [load]);

  return { available, shares, load };
}

/** Whether a draft has a link that works now, on Cloud or on the Hub. */
export function useDraftShareActive(targetId: string, hub: DraftSharesState): boolean {
  const page = useSharedPage(useDraftShareCloud(), targetId).data;
  return isLive(page) || (hub.shares?.length ?? 0) > 0;
}

/** The draft's share panel, with the links the Hub still has for it below. */
function DraftSharePanel(props: React.ComponentProps<typeof SharePanel> & { onClose: () => void }) {
  const { onClose, ...hub } = props;
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const cloud = useDraftShareCloud();
  if (!cloud) return <SharePanel {...hub} />;
  return (
    <div className={`flex flex-col gap-3 font-sans ${hub.compact ? "" : "p-1.5"}`}>
      <DraftPublicSharePanel cloud={cloud} draftId={hub.targetId} isZh={isZh} onClose={onClose} />
      {hub.shares.length > 0 ? (
        <div className="flex flex-col gap-2 border-t border-border-outline pt-3">
          <span className="text-xs text-foreground-muted">
            {isZh ? "以前的本机链接，别的地方打不开" : "Older links from this computer; they don't open elsewhere"}
          </span>
          <SharePanel {...hub} listOnly />
        </div>
      ) : null}
    </div>
  );
}

/** The share panel: a bottom sheet on a phone, a popover under `anchor` elsewhere. */
export function ShareOverlay({
  kind,
  targetId,
  viewId,
  compact,
  state,
  anchor,
  onClose,
  onCreated,
}: {
  kind: "draft" | "database" | "open_artifact";
  targetId: string;
  viewId?: string;
  compact: boolean;
  state: DraftSharesState;
  anchor: HTMLElement | null;
  onClose: () => void;
  onCreated?: () => void;
}) {
  const { locale } = useI18n();
  const Panel = kind === "draft" ? DraftSharePanel : SharePanel;
  const panel = (
    <Panel
      kind={kind}
      targetId={targetId}
      viewId={viewId}
      compact={compact}
      shares={state.shares ?? []}
      reload={state.load}
      onCreated={onCreated}
      onClose={onClose}
    />
  );
  return compact ? (
    <Sheet title={locale === "zh-CN" ? "分享链接" : "Share"} onClose={onClose} testId="draft-share-panel">
      {panel}
    </Sheet>
  ) : (
    <Popover anchor={anchor} onClose={onClose} width={380} testId="draft-share-panel">
      {panel}
    </Popover>
  );
}

export function ShareControl({
  kind,
  targetId,
  viewId,
  compact,
  size,
  onCreated,
}: {
  kind: "draft" | "database" | "open_artifact";
  targetId: string;
  /** Database shares: the currently open view. */
  viewId?: string;
  compact: boolean;
  /** As an icon button of a bar. */
  size?: "icon-sm" | "icon-lg";
  /** Called after a share is created (sharing pins a draft, so callers refresh it). */
  onCreated?: () => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const state = useDraftShares(targetId);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [targetId]);

  const draftActive = useDraftShareActive(targetId, state);
  const active = kind === "draft" ? draftActive : (state.shares?.length ?? 0) > 0;
  if (state.available === false) return null;

  const toggle = () => {
    setAnchor(btnRef.current);
    setOpen((o) => !o);
  };
  const label = active
    ? isZh
      ? "分享（链接有效）"
      : "Share (link active)"
    : isZh
      ? "分享"
      : "Share";

  return (
    <>
      {size ? (
        <IconButton
          ref={btnRef}
          variant="ghost"
          size={size}
          active={open}
          data-testid="draft-share-button"
          title={label}
          aria-label={label}
          onClick={toggle}
          className={active ? "text-brand" : undefined}
        >
          <Share2 size={size === "icon-lg" ? 18 : 15} strokeWidth={1.8} />
        </IconButton>
      ) : (
        <Button
          ref={btnRef}
          type="button"
          size={compact ? "sm" : "xs"}
          variant={open ? "secondary" : "outline"}
          data-testid="draft-share-button"
          title={label}
          aria-label={label}
          onClick={toggle}
        >
          {isZh ? "分享" : "Share"}
          {active && (
            <span
              data-testid="draft-share-marker"
              style={{ width: 6, height: 6, borderRadius: 999, background: colors.accent, display: "inline-block" }}
            />
          )}
        </Button>
      )}
      {open ? (
        <ShareOverlay
          kind={kind}
          targetId={targetId}
          viewId={viewId}
          compact={compact}
          state={state}
          anchor={anchor}
          onClose={() => setOpen(false)}
          onCreated={onCreated}
        />
      ) : null}
    </>
  );
}

/**
 * Lightweight share trigger for cards in a list: fetches shares lazily only
 * when opened, avoiding N+1 requests and test-id collisions with detail view.
 */
export function LazyShareButton({
  targetId,
  compact,
  testId,
  buttonStyle,
  size,
  children,
  onCreated,
}: {
  targetId: string;
  compact: boolean;
  testId?: string;
  buttonStyle?: CSSProperties;
  /** As an icon button of a bar, in place of `buttonStyle`. */
  size?: "icon-sm" | "icon-lg";
  children: React.ReactNode;
  onCreated?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [shares, setShares] = useState<DraftShare[]>([]);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  const load = useCallback(async () => {
    try {
      const list = await listDraftShares(targetId);
      setShares(list ?? []);
    } catch {
      // Keep previous list on transient failure.
    }
  }, [targetId]);

  const handleToggle = () => {
    const next = !open;
    setAnchor(btnRef.current);
    setOpen(next);
    if (next) void load();
  };

  const { locale } = useI18n();
  const label = locale === "zh-CN" ? "分享" : "Share";
  const panel = (
    <DraftSharePanel
      kind="draft"
      targetId={targetId}
      compact={compact}
      shares={shares}
      reload={load}
      onCreated={onCreated}
      onClose={() => setOpen(false)}
    />
  );

  return (
    <>
      {size ? (
        <IconButton
          ref={btnRef}
          variant="ghost"
          size={size}
          active={open}
          data-testid={testId}
          title={label}
          aria-label={label}
          onClick={handleToggle}
        >
          {children}
        </IconButton>
      ) : (
        <UnstyledAction
          ref={btnRef}
          data-testid={testId}
          title={label}
          aria-label={label}
          onClick={handleToggle}
          style={buttonStyle}
        >
          {children}
        </UnstyledAction>
      )}
      {open &&
        (compact ? (
          <Sheet title={locale === "zh-CN" ? "分享链接" : "Share"} onClose={() => setOpen(false)} testId="draft-share-panel">
            {panel}
          </Sheet>
        ) : (
          <Popover anchor={anchor} onClose={() => setOpen(false)} width={380} testId="draft-share-panel">
            {panel}
          </Popover>
        ))}
    </>
  );
}

function SharePanel({
  kind,
  targetId,
  viewId,
  compact,
  shares,
  reload,
  onCreated,
  listOnly = false,
}: {
  kind: "draft" | "database" | "open_artifact";
  targetId: string;
  viewId?: string;
  compact: boolean;
  shares: DraftShare[];
  reload: () => Promise<void>;
  onCreated?: () => void;
  onClose?: () => void;
  /** Only the links there are, to copy or revoke. */
  listOnly?: boolean;
}) {
  const [mode, setMode] = useState<"snapshot" | "live">(kind === "database" ? "live" : "snapshot");
  const [expiryIdx, setExpiryIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<DraftShare | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [revokeConfirm, setRevokeConfirm] = useState<string | null>(null);

  const flashCopied = (id: string) => {
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1600);
  };

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const days = EXPIRY_OPTIONS[expiryIdx].days;
      const share = await createDraftShare({
        kind,
        target_id: targetId,
        ...(kind === "database"
          ? { mode: "live" as const, ...(viewId ? { view_id: viewId } : {}) }
          : { mode }),
        ...(days !== null ? { expires_in_days: days } : {}),
      });
      setCreated(share);
      if (await copyToClipboard(share.url)) flashCopied(share.id);
      await reload();
      onCreated?.();
    } catch (err) {
      setError(hubErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      await revokeDraftShare(id);
      setRevokeConfirm(null);
      if (created?.id === id) setCreated(null);
      await reload();
    } catch (err) {
      setError(hubErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const muted: CSSProperties = { color: colors.fg2, fontSize: rem(11.5), lineHeight: 1.45 };
  const expiryItems: Record<string, string> = Object.fromEntries(
    EXPIRY_OPTIONS.map((o, i) => [String(i), o.label]),
  );

  // The just-created share may not be in the list yet; keep it visible at the top.
  const rows = created && !shares.some((s) => s.id === created.id) ? [created, ...shares] : shares;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, fontFamily: MONO, minWidth: 0 }}>
      {error && (
        <div role="alert" data-testid="draft-share-error" style={{ padding: "6px 10px", background: colorAlpha.dangerSoft, fontSize: rem(12), borderRadius: 4, overflowWrap: "anywhere" }}>
          {error}
        </div>
      )}

      {rows.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {rows.map((s) => {
            const fresh = created?.id === s.id;
            const summary = fresh ? summarizeAssets(created.assets) : null;
            return (
              <div
                key={s.id}
                data-testid={`draft-share-item-${s.id}`}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  padding: 8,
                  borderRadius: 6,
                  border: `1px solid ${fresh ? colorAlpha.accentLine : colors.lineSoft}`,
                  background: fresh ? colorAlpha.accentSoft : colors.bg0,
                  minWidth: 0,
                }}
              >
                <div style={{ ...muted, display: "flex", flexWrap: "wrap", gap: "2px 8px" }}>
                  <span style={{ color: colors.fg0 }}>{s.mode}</span>
                  <span>created {relativeAgo(s.created_at)}</span>
                  <span>{expiryLabel(s.expires_at)}</span>
                  {kind === "database" && viewId && s.view_id && s.view_id !== viewId && <span>other view</span>}
                </div>
                <div
                  data-testid={`draft-share-url-${s.id}`}
                  data-url={s.url}
                  title={s.url}
                  onCopy={(e) => {
                    // The visible text is truncated; copy the full URL.
                    e.clipboardData.setData("text/plain", s.url);
                    e.preventDefault();
                  }}
                  style={{ fontSize: rem(12), color: colors.fg0, userSelect: "all", overflow: "hidden", whiteSpace: "nowrap", minWidth: 0 }}
                >
                  {truncateMiddle(s.url, compact ? 38 : 46)}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <Button
                    type="button"
                    size={compact ? "sm" : "xs"}
                    variant="outline"
                    data-testid={`draft-share-copy-${s.id}`}
                    onClick={async () => {
                      if (await copyToClipboard(s.url)) flashCopied(s.id);
                    }}
                  >
                    {copiedId === s.id ? "copied" : "copy link"}
                  </Button>
                  <Button
                    type="button"
                    size={compact ? "sm" : "xs"}
                    variant="outline"
                    data-testid={`draft-share-open-${s.id}`}
                    onClick={() => openExternalLink(s.url)}
                  >
                    open
                  </Button>
                  {revokeConfirm === s.id ? (
                    <>
                      <Button
                        type="button"
                        size={compact ? "sm" : "xs"}
                        variant="destructive"
                        data-testid={`draft-share-revoke-confirm-${s.id}`}
                        disabled={busy}
                        onClick={() => void revoke(s.id)}
                      >
                        confirm revoke
                      </Button>
                      <Button
                        type="button"
                        size={compact ? "sm" : "xs"}
                        variant="outline"
                        onClick={() => setRevokeConfirm(null)}
                      >
                        cancel
                      </Button>
                    </>
                  ) : (
                    <Button
                      type="button"
                      size={compact ? "sm" : "xs"}
                      variant="destructive-outline"
                      data-testid={`draft-share-revoke-${s.id}`}
                      onClick={() => setRevokeConfirm(s.id)}
                    >
                      revoke
                    </Button>
                  )}
                </div>
                {summary && summary.total > 0 && (
                  <div data-testid="draft-share-assets" style={{ ...muted, display: "flex", flexDirection: "column", gap: 3 }}>
                    <span style={{ color: colors.fg1 }}>{summary.headline}</span>
                    {summary.failed.length > 0 && (
                      <>
                        <span style={{ color: colors.err }}>
                          {summary.failed.length} failed. These images will show as placeholders in the shared page.
                        </span>
                        {summary.failed.map((f, i) => (
                          <span key={`${f.source}-${i}`} style={{ overflowWrap: "anywhere" }}>
                            {f.source}: {f.reason}
                          </span>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {listOnly ? null : <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: rows.length > 0 ? 8 : 0, borderTop: rows.length > 0 ? `1px solid ${colors.lineSoft}` : "none" }}>
        {kind === "draft" || kind === "open_artifact" ? (
          <>
            <div style={{ display: "flex", gap: 6 }}>
              <Button
                type="button"
                size={compact ? "sm" : "xs"}
                variant={mode === "snapshot" ? "primary" : "outline"}
                data-testid="draft-share-mode-snapshot"
                onClick={() => setMode("snapshot")}
                className="flex-1"
              >
                snapshot
              </Button>
              <Button
                type="button"
                size={compact ? "sm" : "xs"}
                variant={mode === "live" ? "primary" : "outline"}
                data-testid="draft-share-mode-live"
                onClick={() => setMode("live")}
                className="flex-1"
              >
                live
              </Button>
            </div>
            <div style={muted}>
              {mode === "snapshot"
                ? "Snapshot: a frozen copy of what is here now. Later edits do not show up."
                : "Live: always shows the latest version."}
            </div>
          </>
        ) : (
          <div style={muted}>
            The link is live and read-only, and limited to this view&apos;s filters and visible columns.
          </div>
        )}
        <label style={{ ...muted, display: "flex", alignItems: "center", gap: 8 }}>
          expires
          <Select
            value={String(expiryIdx)}
            items={expiryItems}
            onValueChange={(v) => {
              if (v !== null) setExpiryIdx(Number(v));
            }}
          >
            <SelectTrigger
              size={compact ? "default" : "sm"}
              data-testid="draft-share-expiry"
              className="min-w-0 flex-1"
            >
              <SelectValue>{EXPIRY_OPTIONS[expiryIdx]?.label ?? ""}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {EXPIRY_OPTIONS.map((o, i) => (
                <SelectItem key={o.label} value={String(i)}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </label>
        <div style={{ ...muted, color: colors.warn }}>
          Anyone with the link can view this without signing in.
        </div>
        <Button
          type="button"
          size={compact ? "sm" : "xs"}
          variant="primary"
          data-testid="draft-share-create"
          disabled={busy}
          onClick={() => void create()}
        >
          {busy ? "working…" : "create link"}
        </Button>
      </div>}
    </div>
  );
}
