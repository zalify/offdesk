// "share" action: create / list / revoke public links for a draft, a database
// row (a row is a draft) or the open database view.
//
// The link of a draft or a page artifact is made on Offdesk Cloud (share/DraftPublicShare),
// where anyone can open it. The Hub's own links are used for databases, for the artifacts that
// have no page of their own, and for a Hub at a public address without Cloud.
import { useCallback, useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { Share2 } from "lucide-react";

import { createDraftShare, listDraftShares, revokeDraftShare } from "@/lib/api";
import type { DraftShare } from "@/lib/api";
import { hubErrorMessage } from "@/lib/draftDatabases";
import { summarizeAssets } from "@/lib/draftShares";
import {
  Button,
  IconButton,
  SegmentedControl,
  SegmentedControlItem,
  UnstyledAction,
} from "@/components/odk-ui";
import { colors } from "@/lib/colors";
import { useI18n } from "@/lib/i18n";
import { loadPublicArtifactPage, sharesAsPublicPage } from "@/lib/openArtifactPublicPage";
import { getOpenArtifact, type OpenArtifactType } from "@/lib/openArtifactsApi";
import {
  DraftPublicSharePanel,
  EndPicker,
  PublicSharePanel,
  hubIsPublic,
  isLive,
  useDraftShareCloud,
  useSharedPage,
  type PublicPageSource,
} from "../share/DraftPublicShare.web";
import { PublicLinkRow, StopSharingButton, copyLink, shareErrorText } from "../share/PublicLink.web";
import { Popover, Sheet } from "./ui.web";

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

const artifactPage = (artifactId: string, isZh: boolean): PublicPageSource => async () => {
  const { artifact } = await getOpenArtifact(artifactId);
  const title = artifact.title.trim() || (isZh ? "未命名" : "Untitled");
  const built = await loadPublicArtifactPage({ ...artifact, title }, isZh).catch((error: unknown) => {
    if (error instanceof Error && error.message === "empty") {
      throw new Error(isZh ? "里面还没有内容" : "There is nothing in it yet");
    }
    throw error;
  });
  return { title, ...built };
};

/**
 * The share panel of a draft or a page artifact: its link on Cloud, with the links the Hub
 * still has for it below.
 */
function DraftSharePanel(props: React.ComponentProps<typeof SharePanel> & { onClose: () => void }) {
  const { onClose, ...hub } = props;
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const cloud = useDraftShareCloud();
  if (!cloud) return <SharePanel {...hub} />;
  return (
    <div className={`flex flex-col gap-3 font-sans ${hub.compact ? "" : "p-1.5"}`}>
      {hub.kind === "open_artifact" ? (
        <PublicSharePanel
          cloud={cloud}
          draftId={hub.targetId}
          isZh={isZh}
          onClose={onClose}
          load={artifactPage(hub.targetId, isZh)}
        />
      ) : (
        <DraftPublicSharePanel cloud={cloud} draftId={hub.targetId} isZh={isZh} onClose={onClose} />
      )}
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

/** Whether its link is a page on Cloud: a draft, and an artifact that is a page. */
const hasCloudPage = (kind: "draft" | "database" | "open_artifact", artifactType?: OpenArtifactType) =>
  kind === "draft" || (kind === "open_artifact" && sharesAsPublicPage(artifactType));

/** The share panel: a bottom sheet on a phone, a popover under `anchor` elsewhere. */
export function ShareOverlay({
  kind,
  artifactType,
  targetId,
  viewId,
  compact,
  state,
  anchor,
  onClose,
  onCreated,
}: {
  kind: "draft" | "database" | "open_artifact";
  artifactType?: OpenArtifactType;
  targetId: string;
  viewId?: string;
  compact: boolean;
  state: DraftSharesState;
  anchor: HTMLElement | null;
  onClose: () => void;
  onCreated?: () => void;
}) {
  const { locale } = useI18n();
  const Panel = hasCloudPage(kind, artifactType) ? DraftSharePanel : SharePanel;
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
  artifactType,
  targetId,
  viewId,
  compact,
  size,
  onCreated,
}: {
  kind: "draft" | "database" | "open_artifact";
  /** Of an Open Artifact: a page is shared on Cloud, the rest by the Hub. */
  artifactType?: OpenArtifactType;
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
  const cloudPage = hasCloudPage(kind, artifactType);
  const hubLinks = state.shares?.length ?? 0;
  const active = cloudPage ? draftActive : hubLinks > 0;
  if (state.available === false) return null;
  // An artifact without a page of its own has only the Hub's link, which opens nowhere else
  // when the Hub is at home. Links made before stay, so they can be turned off.
  if (kind === "open_artifact" && !cloudPage && hubLinks === 0 && !hubIsPublic()) return null;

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
          artifactType={artifactType}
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

const hubShareTime = (ms: number, isZh: boolean) =>
  new Date(ms).toLocaleString(isZh ? "zh-CN" : "en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

/** A link the Hub serves itself: for a database, and for a Hub at a public address. */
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
  /** Only the links there are, to copy or turn off. */
  listOnly?: boolean;
}) {
  const isZh = useI18n().locale === "zh-CN";
  const [mode, setMode] = useState<"snapshot" | "live">(kind === "database" ? "live" : "snapshot");
  const [days, setDays] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<DraftShare | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      const share = await createDraftShare({
        kind,
        target_id: targetId,
        ...(kind === "database"
          ? { mode: "live" as const, ...(viewId ? { view_id: viewId } : {}) }
          : { mode }),
        ...(days !== null ? { expires_in_days: days } : {}),
      });
      setCreated(share);
      setCopiedId((await copyLink(share.url)) ? share.id : null);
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
      if (created?.id === id) setCreated(null);
      await reload();
    } catch (err) {
      setError(hubErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const muted = "text-sub leading-relaxed text-foreground-muted";
  // The share made just now may not be in the list yet
  const rows = created && !shares.some((s) => s.id === created.id) ? [created, ...shares] : shares;
  // A link to this computer or its network: nobody elsewhere can open it
  const local = !listOnly && !hubIsPublic();
  // An artifact gets no new link to this computer: the ones made before can be turned off
  const offer = !listOnly && !(local && kind === "open_artifact");
  const localNote = (
    <p className={muted} data-testid="draft-share-local">
      {isZh
        ? "这个链接指向这台电脑，只有能连到它的设备打得开，别的地方打不开。"
        : "This link points at this computer. It opens only on devices that can reach it, not elsewhere."}
    </p>
  );

  return (
    <div className={`flex min-w-0 flex-col gap-3 font-sans ${compact || listOnly ? "" : "p-1.5"}`}>
      {error ? (
        <p role="alert" data-testid="draft-share-error" className="text-sub text-destructive-foreground [overflow-wrap:anywhere]">
          {shareErrorText(error, isZh)}
        </p>
      ) : null}

      {rows.map((s) => {
        const summary = created?.id === s.id ? summarizeAssets(created.assets) : null;
        const about = [
          kind === "database"
            ? null
            : s.mode === "live"
              ? isZh ? "跟着修改更新" : "Follows edits"
              : isZh ? `${hubShareTime(s.created_at, true)} 的内容` : `As of ${hubShareTime(s.created_at, false)}`,
          s.expires_at === null
            ? isZh ? "一直有效" : "No end"
            : s.expires_at <= Date.now()
              ? isZh ? "已过期" : "Ended"
              : isZh ? `有效期到 ${hubShareTime(s.expires_at, true)}` : `Ends ${hubShareTime(s.expires_at, false)}`,
          kind === "database" && viewId && s.view_id && s.view_id !== viewId
            ? isZh ? "另一个视图" : "Another view"
            : null,
        ].filter(Boolean);
        return (
          <div key={s.id} data-testid={`draft-share-item-${s.id}`} className="flex min-w-0 flex-col gap-2">
            <PublicLinkRow key={`${s.id}-${copiedId === s.id}`} url={s.url} isZh={isZh} copied={copiedId === s.id} />
            <span className={muted}>{about.join(isZh ? "，" : " · ")}</span>
            {summary && summary.failed.length > 0 ? (
              <p className={muted} data-testid="draft-share-assets">
                {isZh
                  ? `${summary.failed.length} 张图片读不到，没有放进去：${summary.failed.map((f) => f.source).join("、")}`
                  : `${summary.failed.length} ${summary.failed.length === 1 ? "image" : "images"} couldn't be read and ${summary.failed.length === 1 ? "is" : "are"} left out: ${summary.failed.map((f) => f.source).join(", ")}`}
              </p>
            ) : null}
            <StopSharingButton busy={busy} isZh={isZh} onStop={() => void revoke(s.id)} />
          </div>
        );
      })}

      {local && !offer ? localNote : null}
      {!offer ? null : (
        <div className={`flex flex-col gap-3 ${rows.length > 0 ? "border-t border-border-outline pt-3" : ""}`}>
          {local ? (
            localNote
          ) : (
            <p className={muted}>
              {kind === "database"
                ? isZh
                  ? "任何拿到链接的人都能看，不用登录。只读，并且只有这个视图筛出来的行和显示的列。"
                  : "Anyone with the link can see it, no sign-in needed. Read-only, and only this view's rows and visible columns."
                : isZh
                  ? "任何拿到链接的人都能看，不用登录。"
                  : "Anyone with the link can see it, no sign-in needed."}
            </p>
          )}
          {kind === "database" ? null : (
            <div className="flex flex-col gap-1.5">
              <span className={muted}>
                {mode === "snapshot"
                  ? isZh ? "链接里是现在的内容，之后的修改不会出现" : "The link shows it as it is now; later edits don't show"
                  : isZh ? "链接里总是最新的内容" : "The link always shows the latest"}
              </span>
              <SegmentedControl size="sm" className="w-full">
                <SegmentedControlItem
                  className="flex-1"
                  aria-pressed={mode === "snapshot"}
                  data-testid="draft-share-mode-snapshot"
                  onClick={() => setMode("snapshot")}
                >
                  {isZh ? "现在的内容" : "As it is now"}
                </SegmentedControlItem>
                <SegmentedControlItem
                  className="flex-1"
                  aria-pressed={mode === "live"}
                  data-testid="draft-share-mode-live"
                  onClick={() => setMode("live")}
                >
                  {isZh ? "跟着修改更新" : "Follows edits"}
                </SegmentedControlItem>
              </SegmentedControl>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <span className={muted}>{isZh ? "有效期" : "Link ends"}</span>
            <EndPicker value={days} disabled={busy} isZh={isZh} onPick={setDays} />
          </div>
          <Button
            variant="primary"
            size="sm"
            data-testid="draft-share-create"
            loading={busy}
            onClick={() => void create()}
          >
            {isZh ? "创建链接" : "Create link"}
          </Button>
        </div>
      )}
    </div>
  );
}
