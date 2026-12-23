// Version history for a draft (or a database row, which is a draft): a
// `history` button with a version list, plus the banner shown while one
// earlier version is being viewed.
import { useCallback, useEffect, useRef, useState } from "react";
import { History } from "lucide-react";

import { getDraftVersion, listDraftVersions, restoreDraftVersion } from "@/lib/api";
import type { DraftInfo, DraftVersion, DraftVersionInfo } from "@/lib/api";
import { hubErrorMessage } from "@/lib/draftDatabases";
import { formatBytes, relativeAgo } from "@/lib/draftShares";
import { Button, IconButton, NavRow, NoticeBanner } from "@/components/odk-ui";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";
import { MONO, Popover, Sheet } from "./ui.web";

export interface DraftVersionsState {
  /** False when the hub has no version history for this draft. */
  available: boolean | null;
  versions: DraftVersionInfo[] | null;
  error: string | null;
  load: () => Promise<void>;
}

export function useDraftVersions(draftId: string, refreshKey?: number | string): DraftVersionsState {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [versions, setVersions] = useState<DraftVersionInfo[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const list = await listDraftVersions(draftId);
      setAvailable(list !== null);
      setVersions(list);
      setError(null);
    } catch (err) {
      setAvailable((a) => a ?? true);
      setError(hubErrorMessage(err));
    }
  }, [draftId]);

  useEffect(() => {
    setVersions(null);
  }, [draftId]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  return { available, versions, error, load };
}

/** The version list: a bottom sheet on a phone, a popover under `anchor` elsewhere. */
export function HistoryOverlay({
  draftId,
  currentTitle,
  compact,
  state,
  anchor,
  onClose,
  onView,
}: {
  draftId: string;
  currentTitle: string;
  compact: boolean;
  state: DraftVersionsState;
  anchor: HTMLElement | null;
  onClose: () => void;
  onView: (version: DraftVersion) => void;
}) {
  const { versions } = state;
  const [viewError, setViewError] = useState<string | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const error = viewError ?? state.error;

  const select = async (id: string) => {
    setLoadingId(id);
    try {
      const v = await getDraftVersion(draftId, id);
      onClose();
      onView(v);
    } catch (err) {
      setViewError(hubErrorMessage(err));
    } finally {
      setLoadingId(null);
    }
  };

  const list = (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, fontFamily: MONO }}>
      {error && (
        <div role="alert" style={{ padding: "6px 10px", background: colorAlpha.dangerSoft, fontSize: rem(12), borderRadius: 4 }}>
          {error}
        </div>
      )}
      {versions && versions.length === 0 && (
        <div style={{ color: colors.fg2, fontSize: rem(12), padding: 6, lineHeight: 1.45 }}>
          No earlier versions yet — a version is saved each time this draft changes.
        </div>
      )}
      {(versions ?? []).map((v) => (
        <NavRow
          key={v.id}
          density={compact ? "comfortable" : "compact"}
          data-testid={`draft-history-item-${v.id}`}
          disabled={loadingId !== null}
          onClick={() => void select(v.id)}
          className="border-border/70 bg-background"
          style={{ fontFamily: MONO, fontSize: rem(12) }}
        >
          <span className="flex min-w-0 flex-col items-start gap-0.5">
            <span>
              {relativeAgo(v.created_at)} <span style={{ color: colors.fg2 }}>· {formatBytes(v.size)}</span>
            </span>
            {v.title !== currentTitle && (
              <span style={{ color: colors.fg2, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {v.title || "(untitled)"}
              </span>
            )}
          </span>
        </NavRow>
      ))}
    </div>
  );

  return compact ? (
    <Sheet title="Version history" onClose={onClose} testId="draft-history-panel">
      {list}
    </Sheet>
  ) : (
    <Popover anchor={anchor} onClose={onClose} width={300} testId="draft-history-panel">
      {list}
    </Popover>
  );
}

export function HistoryButton({
  draftId,
  currentTitle,
  compact,
  iconOnly = false,
  refreshKey,
  onView,
}: {
  draftId: string;
  currentTitle: string;
  compact: boolean;
  /** Render as a compact borderless ghost icon button (used in Notes header). */
  iconOnly?: boolean;
  /** Changes whenever the draft is saved, so the list is re-read on next open. */
  refreshKey?: number | string;
  onView: (version: DraftVersion) => void;
}) {
  const state = useDraftVersions(draftId, refreshKey);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [draftId]);

  if (state.available === false) return null;

  const toggle = () => {
    setAnchor(btnRef.current);
    setOpen((o) => !o);
    void state.load();
  };

  return (
    <>
      {iconOnly ? (
        <IconButton
          ref={btnRef}
          type="button"
          size="icon-xs"
          variant="ghost"
          active={open}
          data-testid="draft-history-button"
          title="Version history"
          aria-label="Version history"
          onClick={toggle}
        >
          <History size={14} />
        </IconButton>
      ) : (
        <Button
          ref={btnRef}
          type="button"
          size={compact ? "sm" : "xs"}
          variant={open ? "secondary" : "outline"}
          data-testid="draft-history-button"
          title="Version history"
          aria-label="Version history"
          onClick={toggle}
        >
          history
        </Button>
      )}
      {open ? (
        <HistoryOverlay
          draftId={draftId}
          currentTitle={currentTitle}
          compact={compact}
          state={state}
          anchor={anchor}
          onClose={() => setOpen(false)}
          onView={onView}
        />
      ) : null}
    </>
  );
}

export function VersionBanner({
  draftId,
  version,
  currentTitle,
  compact,
  onBack,
  onRestored,
}: {
  draftId: string;
  version: DraftVersion;
  currentTitle: string;
  compact: boolean;
  onBack: () => void;
  onRestored: (draft: DraftInfo) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const restore = async () => {
    setBusy(true);
    setError(null);
    try {
      const draft = await restoreDraftVersion(draftId, version.id);
      onRestored(draft);
    } catch (err) {
      setError(hubErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <NoticeBanner
      data-testid="draft-history-banner"
      tone={error ? "danger" : "brand"}
      icon={<History size={14} className={error ? "text-danger" : "text-brand"} />}
      title={
        <>
          viewing version from {relativeAgo(version.created_at)}
          {version.title !== currentTitle && (
            <span className="text-foreground-muted"> · titled “{version.title || "(untitled)"}”</span>
          )}
        </>
      }
      description={
        error ? (
          <span role="alert" className="text-danger">
            {error}
          </span>
        ) : undefined
      }
      actions={
        <>
          <Button
            type="button"
            size={compact ? "sm" : "xs"}
            variant="primary"
            data-testid="draft-history-restore"
            disabled={busy}
            onClick={() => void restore()}
          >
            {busy ? "restoring…" : "restore this version"}
          </Button>
          <Button
            type="button"
            size={compact ? "sm" : "xs"}
            variant="outline"
            data-testid="draft-history-back"
            onClick={onBack}
          >
            back to current
          </Button>
        </>
      }
    />
  );
}
