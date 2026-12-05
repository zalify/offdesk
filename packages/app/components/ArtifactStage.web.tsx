// Live Artifact Stage (Claude-style Artifacts & Wireframes).
// Renders live HTML wireframes, SVGs, Mermaid diagrams, and Markdown notes as its own
// title-bar tab page on desktop (the workbench keeps its size underneath), optionally docked as
// a right rail beside the live terminal, or a resizable bottom sheet on mobile, with viewport presets, version switching,
// Preview|Code toggle, runtime error capture, and two-way terminal feedback.

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Columns2,
  Copy,
  Download,
  Eye,
  FileText,
  History,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Send,
  ShieldAlert,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";

import { DraftArtifactPreview } from "./DraftArtifactPreview.web";
import { DrawerResizeHandle, useDrawerWidth } from "./DrawerResizeHandle.web";
import { ShareControl } from "./draftdb/ShareControl.web";
import { MONO, Popover, Sheet } from "./draftdb/ui.web";
import {
  getDraftVersion,
  listDraftVersions,
  restoreDraftVersion,
  type DraftInfo,
  type DraftVersion,
  type DraftVersionInfo,
} from "@/lib/api";
import {
  ARTIFACT_VIEWPORTS,
  buildSvgStageHtml,
  extractStageArtifact,
  formatArtifactFeedback,
  injectArtifactBridge,
  isAndroidTauri,
  parseArtifactBridgeMessage,
  type ArtifactViewport,
} from "@/lib/artifactStage";
import { colors, colorAlpha } from "@/lib/colors";
import { hubErrorMessage } from "@/lib/draftDatabases";
import { formatBytes, relativeAgo } from "@/lib/draftShares";
import { draftDisplayTitle } from "@/lib/draftTags";
import { rem } from "@/lib/rem";
import { useTheme } from "@/lib/theme";
import { useMobileSheetHeight } from "@/lib/useMobileSheetHeight";
import { showNotice } from "@/lib/workspaceToast";

const STORAGE_WIDTH_KEY = "offdesk:artifact-stage-width";
const DEFAULT_MAX_DOCKED_WIDTH = 680;
const MIN_DOCKED_WIDTH = 360;
const MIN_TERMINAL_CLEARANCE = 340;

let lastStageMermaidScheme: "light" | "dark" | null = null;

function ghostIconBtn(active = false, accentColor?: string) {
  return {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 28,
    height: 28,
    borderRadius: 6,
    border: "none",
    background: active ? colorAlpha.accentSoft : "transparent",
    color: accentColor ?? (active ? colors.accent : colors.fg2),
    cursor: "pointer",
    flexShrink: 0,
  } as const;
}

function labelBtn() {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 4,
    height: 28,
    padding: "0 8px",
    borderRadius: 6,
    border: "none",
    background: "transparent",
    color: colors.fg1,
    fontFamily: "var(--font-sans)",
    fontSize: rem(12),
    cursor: "pointer",
    flexShrink: 0,
    whiteSpace: "nowrap",
  } as const;
}

function StageMermaidCanvas({ code }: { code: string }) {
  const { resolvedTheme } = useTheme();
  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const [svg, setSvg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const svgMarkup = useMemo(() => (svg ? { __html: svg } : undefined), [svg]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const mod = await import("mermaid");
        const mermaid = mod.default ?? mod;
        if (lastStageMermaidScheme !== resolvedTheme) {
          mermaid.initialize({
            startOnLoad: false,
            theme: resolvedTheme === "light" ? "default" : "dark",
            securityLevel: "strict",
            fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
          });
          lastStageMermaidScheme = resolvedTheme;
        }
        const rendered = await mermaid.render(`odk_stage_mmd_${rawId}_${Date.now()}`, code);
        if (!cancelled) {
          setSvg(rendered.svg);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
          setSvg(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code, rawId, resolvedTheme]);

  if (error) {
    return (
      <div
        role="alert"
        style={{
          margin: 16,
          padding: 12,
          borderRadius: 8,
          border: `1px solid ${colorAlpha.dangerLine}`,
          background: colorAlpha.dangerSoft,
          color: colors.err,
          fontFamily: MONO,
          fontSize: rem(12),
          whiteSpace: "pre-wrap",
        }}
      >
        Mermaid syntax error: {error}
      </div>
    );
  }

  if (!svgMarkup) {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          color: colors.fg2,
          fontSize: rem(12.5),
        }}
      >
        Rendering diagram…
      </div>
    );
  }

  return (
    <div
      data-testid="artifact-stage-mermaid"
      data-mermaid-theme={resolvedTheme}
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        overflow: "auto",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        boxSizing: "border-box",
        background: colors.bg0,
      }}
      dangerouslySetInnerHTML={svgMarkup}
    />
  );
}

/**
 * How the stage is presented. "page" fills its parent (a title-bar tab's page: no resize handle,
 * no expand toggle, no close button: the tab closes it); "docked" is the desktop right rail beside
 * the workbench; "sheet" is the compact bottom sheet. Omitted: the layout follows `isCompact`.
 */
export type ArtifactStagePresentation = "page" | "docked" | "sheet";

export interface ArtifactStageProps {
  presentation?: ArtifactStagePresentation;
  /** Page mode: dock this Artifact beside the workbench (「并排」). */
  onDock?: () => void;
  /** Docked mode: return this Artifact to its own tab (「单独打开」). */
  onUndock?: () => void;
  open: boolean;
  draft: DraftInfo | null;
  isCompact: boolean;
  activeMachineId?: string | null;
  activeTerminalLabel?: string | null;
  onClose: () => void;
  onOpenInNotes: (draftId: string) => void;
  onSendToTerminal?: (text: string) => void;
  onDraftUpdated?: (draft: DraftInfo) => void;
}

export function ArtifactStage({
  presentation,
  onDock,
  onUndock,
  open,
  draft,
  isCompact,
  activeMachineId = null,
  activeTerminalLabel = null,
  onClose,
  onOpenInNotes,
  onSendToTerminal,
  onDraftUpdated,
}: ArtifactStageProps) {
  const { definition } = useTheme();
  const rawInstanceId = useId();
  const instanceId = useMemo(
    () => `art_${rawInstanceId.replace(/[^a-zA-Z0-9_-]/g, "")}`,
    [rawInstanceId],
  );

  const [mode, setMode] = useState<"preview" | "code">("preview");
  const [viewport, setViewport] = useState<ArtifactViewport>("desktop");
  const [expanded, setExpanded] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [copiedCode, setCopiedCode] = useState(false);

  // Runtime errors captured from the sandboxed HTML bridge.
  const [runtimeErrors, setRuntimeErrors] = useState<string[]>([]);
  // Two-way feedback bar input.
  const [feedback, setFeedback] = useState("");
  // Subtle "Updated" pulse badge when the live artifact changes in-place.
  const [justUpdated, setJustUpdated] = useState(false);
  const lastSeenDraftRef = useRef<{ id: string; updatedAt: number; content: string } | null>(null);

  // Version switcher state.
  const [versions, setVersions] = useState<DraftVersionInfo[] | null>(null);
  const [versionMenuOpen, setVersionMenuOpen] = useState(false);
  const [versionAnchor, setVersionAnchor] = useState<HTMLElement | null>(null);
  const [viewingVersion, setViewingVersion] = useState<{
    version: DraftVersion;
    label: string;
  } | null>(null);
  const [versionLoadingId, setVersionLoadingId] = useState<string | null>(null);
  const [restoringVersion, setRestoringVersion] = useState(false);
  const [versionError, setVersionError] = useState<string | null>(null);
  const versionBtnRef = useRef<HTMLButtonElement>(null);

  // Responsive layout breakpoints.
  const [winWidth, setWinWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1280,
  );
  useEffect(() => {
    const onResize = () => setWinWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const isBottomSheet = isCompact && winWidth < 680;
  // Desktop >= 1024px docks side-by-side next to the live terminal unless Expanded.
  const canDock = !isCompact && winWidth >= 1024;
  const isPage = presentation === "page";
  const effectiveDocked = !isPage && canDock && !expanded;

  const sheet = useMobileSheetHeight({
    storageKey: "offdesk:artifact-sheet-snap",
    open: open && isBottomSheet,
    onClose,
  });

  // Left-edge touch + mouse drag resize for docked desktop stage and foldable/tablet split overlay.
  const panelRef = useRef<HTMLDivElement>(null);
  const {
    customWidth,
    resizing,
    handleProps: resizeHandleProps,
  } = useDrawerWidth({
    storageKey: STORAGE_WIDTH_KEY,
    panelRef,
    minWidth: effectiveDocked ? MIN_DOCKED_WIDTH : 320,
    maxFraction: 0.96,
    maxWidthCap: effectiveDocked ? 1100 : undefined,
    minClearance: effectiveDocked ? MIN_TERMINAL_CLEARANCE : undefined,
  });

  // Load version list whenever the active draft opens or updates.
  const loadVersions = useCallback(async (draftId: string) => {
    try {
      const list = await listDraftVersions(draftId);
      setVersions(list);
      setVersionError(null);
    } catch (err) {
      setVersionError(hubErrorMessage(err));
    }
  }, []);

  // Detect live hot-reload updates vs switching to a different draft.
  useEffect(() => {
    if (!draft) {
      lastSeenDraftRef.current = null;
      setViewingVersion(null);
      setVersions(null);
      setRuntimeErrors([]);
      return;
    }
    const prev = lastSeenDraftRef.current;
    const isSameDraft = prev && prev.id === draft.id;
    const contentChanged =
      !prev || prev.updatedAt !== draft.updated_at || prev.content !== draft.content;

    lastSeenDraftRef.current = {
      id: draft.id,
      updatedAt: draft.updated_at,
      content: draft.content,
    };

    if (!isSameDraft) {
      setViewingVersion(null);
      setVersionMenuOpen(false);
      setRuntimeErrors([]);
      setJustUpdated(false);
      if (open) void loadVersions(draft.id);
      return;
    }

    if (contentChanged) {
      setViewingVersion(null);
      setRuntimeErrors([]);
      if (open) {
        setJustUpdated(true);
        void loadVersions(draft.id);
      }
    }
  }, [draft, open, loadVersions]);

  useEffect(() => {
    if (!justUpdated) return;
    const timer = window.setTimeout(() => setJustUpdated(false), 2200);
    return () => window.clearTimeout(timer);
  }, [justUpdated]);

  useEffect(() => {
    if (open && draft) {
      void loadVersions(draft.id);
    }
  }, [open, draft?.id, loadVersions]);

  // Escape closes overlay/expanded/mobile stage (without hijacking Escape from a docked live terminal).
  useEffect(() => {
    // A tab page is closed by its tab, never by Escape (the workbench under it takes no keys).
    if (!open || isPage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (versionMenuOpen) {
        setVersionMenuOpen(false);
        return;
      }
      if (!effectiveDocked) {
        e.preventDefault();
        if (expanded) setExpanded(false);
        else onClose();
        return;
      }
      if (panelRef.current && panelRef.current.contains(document.activeElement)) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, isPage, effectiveDocked, expanded, versionMenuOpen, onClose]);

  // Deliver prompt/feedback to active terminal (or copy cleanly if no writable terminal is active).
  const sendToTerminal = useCallback(
    (text: string, noticeLabel = "Sent to terminal") => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (onSendToTerminal) {
        onSendToTerminal(trimmed);
        showNotice(noticeLabel);
      } else {
        void navigator.clipboard?.writeText(trimmed).catch(() => undefined);
        showNotice("No active terminal — copied to clipboard");
      }
    },
    [onSendToTerminal],
  );

  // Listen for sandboxed iframe bridge events (window.offdesk.sendPrompt / notify / runtime errors).
  useEffect(() => {
    if (!open || !draft) return;
    const onMessage = (ev: MessageEvent) => {
      const msg = parseArtifactBridgeMessage(ev.data, instanceId);
      if (!msg) return;
      if (msg.type === "prompt" && msg.text) {
        sendToTerminal(msg.text, "Sent to terminal");
      } else if (msg.type === "notify" && msg.text) {
        showNotice(msg.text);
      } else if (msg.type === "error" && msg.message) {
        const text = msg.message;
        setRuntimeErrors((prev) => {
          if (prev[prev.length - 1] === text) return prev;
          return [...prev.slice(-19), text];
        });
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [open, draft, instanceId, sendToTerminal]);

  // Chronologically ordered versions so v1 is the earliest snapshot, v2 next, ...
  const orderedVersions = useMemo(() => {
    if (!versions || versions.length === 0) return [];
    const sorted = [...versions].sort((a, b) => a.created_at - b.created_at);
    return sorted.map((v, idx) => ({
      info: v,
      label: `v${idx + 1}`,
    }));
  }, [versions]);

  const activeContent = viewingVersion ? viewingVersion.version.content : (draft?.content ?? "");
  const activeTitle = viewingVersion
    ? viewingVersion.version.title || draftDisplayTitle({ title: viewingVersion.version.title, content: viewingVersion.version.content })
    : draft
      ? draftDisplayTitle(draft)
      : "";

  const artifact = useMemo(() => extractStageArtifact(activeContent), [activeContent]);

  const htmlSrcDoc = useMemo(() => {
    if (artifact.kind !== "html") return "";
    return injectArtifactBridge(artifact.source, instanceId, {
      bg: definition.ui.bg0,
      fg: definition.ui.fg0,
    });
  }, [artifact.kind, artifact.source, instanceId, definition.ui.bg0, definition.ui.fg0]);

  const svgSrcDoc = useMemo(() => {
    if (artifact.kind !== "svg") return "";
    return buildSvgStageHtml(artifact.source, {
      bg: definition.ui.bg0,
      fg: definition.ui.fg0,
    });
  }, [artifact.kind, artifact.source, definition.ui.bg0, definition.ui.fg0]);

  const androidRestricted = artifact.kind === "html" && isAndroidTauri();

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(artifact.source);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1400);
    } catch {
      showNotice("Copy failed", { tone: "error" });
    }
  };

  const handleDownload = () => {
    if (!draft) return;
    const slug = (activeTitle || "artifact")
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "artifact";
    const filename = `${slug}.${artifact.ext}`;
    try {
      const blob = new Blob([artifact.source], { type: artifact.mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showNotice(`Downloaded ${filename}`);
    } catch {
      showNotice("Download failed", { tone: "error" });
    }
  };

  const handleSelectVersion = async (v: DraftVersionInfo, label: string) => {
    if (!draft) return;
    setVersionLoadingId(v.id);
    setVersionError(null);
    try {
      const full = await getDraftVersion(draft.id, v.id);
      setViewingVersion({ version: full, label });
      setRuntimeErrors([]);
      setVersionMenuOpen(false);
    } catch (err) {
      setVersionError(hubErrorMessage(err));
    } finally {
      setVersionLoadingId(null);
    }
  };

  const handleRestoreVersion = async () => {
    if (!draft || !viewingVersion) return;
    setRestoringVersion(true);
    setVersionError(null);
    try {
      const restored = await restoreDraftVersion(draft.id, viewingVersion.version.id);
      setViewingVersion(null);
      setRuntimeErrors([]);
      onDraftUpdated?.(restored);
      showNotice(`Restored ${viewingVersion.label}`);
      void loadVersions(draft.id);
    } catch (err) {
      setVersionError(hubErrorMessage(err));
    } finally {
      setRestoringVersion(false);
    }
  };

  const handleFeedbackSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft || !feedback.trim()) return;
    sendToTerminal(formatArtifactFeedback(draft, feedback), "Sent feedback to terminal");
    setFeedback("");
  };

  const handleSendErrorToTerminal = () => {
    if (!draft || runtimeErrors.length === 0) return;
    const latest = runtimeErrors[runtimeErrors.length - 1];
    const summary =
      runtimeErrors.length > 1
        ? `Runtime error (${runtimeErrors.length} errors, latest): ${latest}`
        : `Runtime error: ${latest}`;
    sendToTerminal(formatArtifactFeedback(draft, summary), "Sent error to terminal");
  };

  if (!open || !draft) return null;

  const viewportSpec = ARTIFACT_VIEWPORTS[viewport];
  const latestError = runtimeErrors.length > 0 ? runtimeErrors[runtimeErrors.length - 1] : null;
  const currentVersionBadge = viewingVersion
    ? viewingVersion.label
    : orderedVersions.length > 0
      ? `v${orderedVersions.length + 1}`
      : "v1";

  const versionMenuBody = (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, fontFamily: MONO }}>
      {versionError && (
        <div
          role="alert"
          style={{
            padding: "6px 8px",
            borderRadius: 5,
            background: colorAlpha.dangerSoft,
            color: colors.err,
            fontSize: rem(11.5),
          }}
        >
          {versionError}
        </div>
      )}
      <button
        type="button"
        data-testid="artifact-version-current"
        onClick={() => {
          setViewingVersion(null);
          setRuntimeErrors([]);
          setVersionMenuOpen(false);
        }}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          minHeight: isCompact ? 40 : 32,
          padding: "5px 8px",
          borderRadius: 5,
          border: `1px solid ${!viewingVersion ? colorAlpha.accentLine : colors.lineSoft}`,
          background: !viewingVersion ? colorAlpha.accentSoft : colors.bg0,
          color: colors.fg0,
          fontFamily: MONO,
          fontSize: rem(11.5),
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <span style={{ fontWeight: 600 }}>
          Current {orderedVersions.length > 0 ? `(v${orderedVersions.length + 1})` : ""}
        </span>
        <span style={{ color: colors.fg2 }}>{relativeAgo(draft.updated_at)}</span>
      </button>
      {orderedVersions.length === 0 ? (
        <div style={{ color: colors.fg2, fontSize: rem(11.5), padding: "6px 4px", lineHeight: 1.4 }}>
          No earlier versions yet — each update saves a snapshot automatically.
        </div>
      ) : (
        [...orderedVersions].reverse().map(({ info, label }) => {
          const isSelected = viewingVersion?.version.id === info.id;
          return (
            <button
              key={info.id}
              type="button"
              data-testid={`artifact-version-${label}`}
              disabled={versionLoadingId !== null}
              onClick={() => void handleSelectVersion(info, label)}
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                minHeight: isCompact ? 40 : 32,
                padding: "5px 8px",
                borderRadius: 5,
                border: `1px solid ${isSelected ? colorAlpha.accentLine : colors.lineSoft}`,
                background: isSelected ? colorAlpha.accentSoft : colors.bg0,
                color: colors.fg0,
                fontFamily: MONO,
                fontSize: rem(11.5),
                cursor: "pointer",
                textAlign: "left",
              }}
            >
              <span style={{ fontWeight: 600 }}>
                {versionLoadingId === info.id ? `${label}…` : label}
              </span>
              <span style={{ color: colors.fg2 }}>
                {relativeAgo(info.created_at)} · {formatBytes(info.size)}
              </span>
            </button>
          );
        })
      )}
    </div>
  );

  const stagePanel = (
    <div
      ref={panelRef}
      data-testid="artifact-stage"
      data-docked={effectiveDocked ? "true" : "false"}
      data-presentation={isPage ? "page" : effectiveDocked ? "docked" : isBottomSheet ? "sheet" : "overlay"}
      data-expanded={expanded ? "true" : "false"}
      data-viewport={viewport}
      data-kind={artifact.kind}
      data-sheet-snap={isBottomSheet ? sheet.snap : undefined}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "relative",
        width: isPage
          ? "100%"
          : effectiveDocked
          ? customWidth !== null
            ? `min(${customWidth}px, calc(100vw - ${MIN_TERMINAL_CLEARANCE}px))`
            : `min(50vw, ${DEFAULT_MAX_DOCKED_WIDTH}px)`
          : expanded && !isCompact
            ? "min(90vw, 1180px)"
            : isBottomSheet
              ? "100%"
              : customWidth !== null
                ? `min(${customWidth}px, 96vw)`
                : "min(680px, 92vw)",
        height: isPage || effectiveDocked
          ? "100%"
          : isBottomSheet
            ? `${sheet.heightPct}dvh`
            : expanded && !isCompact
              ? "min(92vh, 960px)"
              : "100%",
        maxHeight: isBottomSheet ? "100dvh" : undefined,
        flexShrink: 0,
        transition:
          isPage || resizing || sheet.dragging
            ? "none"
            : isBottomSheet
              ? "height 180ms cubic-bezier(0.2, 0.8, 0.2, 1), border-radius 180ms ease"
              : "width 160ms ease",
        background: colors.bg1,
        borderLeft: isPage || isBottomSheet || expanded ? undefined : `1px solid ${colors.line}`,
        border: expanded && !isCompact ? `1px solid ${colors.line}` : undefined,
        borderTop: isBottomSheet && !sheet.isFull ? `1px solid ${colors.line}` : undefined,
        borderRadius: isBottomSheet
          ? sheet.isFull
            ? 0
            : "14px 14px 0 0"
          : expanded && !isCompact
            ? 12
            : 0,
        boxShadow:
          !isPage && !effectiveDocked && !isBottomSheet
            ? "0 20px 60px rgb(0 0 0 / 0.35)"
            : undefined,
        paddingTop: isBottomSheet && sheet.isFull ? "env(safe-area-inset-top, 0px)" : undefined,
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        color: colors.fg0,
        fontFamily: "var(--font-sans)",
        userSelect: resizing || sheet.dragging ? "none" : undefined,
        boxSizing: "border-box",
      }}
    >
      {/* Mobile top-center drag handle */}
      {isBottomSheet && (
        <div
          role="slider"
          tabIndex={0}
          aria-label="Resize artifact sheet"
          aria-valuemin={52}
          aria-valuemax={100}
          aria-valuenow={Math.round(sheet.heightPct)}
          data-testid="artifact-sheet-handle"
          {...sheet.handleProps}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              sheet.cycleSnap();
            }
          }}
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            minHeight: 24,
            paddingTop: 6,
            paddingBottom: 2,
            cursor: sheet.dragging ? "grabbing" : "grab",
            touchAction: "none",
            flexShrink: 0,
          }}
        >
          <span
            style={{
              width: 36,
              height: 4,
              borderRadius: 999,
              background: sheet.dragging ? colors.accent : colors.line,
              transition: "background 120ms ease",
            }}
          />
        </div>
      )}

      {/* Left-edge touch + mouse drag resize handle (docked desktop & foldable/tablet split overlay) */}
      {!isPage && (effectiveDocked || (!isBottomSheet && !expanded)) && (
        <DrawerResizeHandle
          testId="artifact-stage-resize-handle"
          ariaLabel="Resize artifact stage"
          resizing={resizing}
          handleProps={resizeHandleProps}
        />
      )}

      {/* Calm single-row toolbar */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: isBottomSheet ? "4px 12px 8px" : "8px 12px",
          borderBottom: `1px solid ${colors.lineSoft}`,
          background: colors.bg1,
          flexShrink: 0,
          minHeight: 42,
          flexWrap: "wrap",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            minWidth: 0,
            flex: "1 1 120px",
          }}
        >
          <span
            data-testid="artifact-stage-title"
            title={activeTitle}
            style={{
              fontSize: rem(13),
              fontWeight: 600,
              color: colors.fg0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {activeTitle}
          </span>
          {justUpdated && (
            <span
              data-testid="artifact-updated-badge"
              style={{
                fontSize: rem(10.5),
                fontWeight: 600,
                padding: "1px 6px",
                borderRadius: 999,
                background: colorAlpha.accentSoft,
                color: colors.accent,
                flexShrink: 0,
              }}
            >
              Updated
            </span>
          )}
        </div>

        {/* Version switcher pill */}
        <button
          ref={versionBtnRef}
          type="button"
          data-testid="artifact-version-btn"
          title="Switch artifact version"
          aria-label="Switch artifact version"
          onClick={() => {
            setVersionAnchor(versionBtnRef.current);
            setVersionMenuOpen((o) => !o);
            void loadVersions(draft.id);
          }}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 4,
            height: 26,
            padding: "0 8px",
            borderRadius: 6,
            border: `1px solid ${viewingVersion ? colorAlpha.accentLine : "transparent"}`,
            background: viewingVersion
              ? colorAlpha.accentSoft
              : "rgb(var(--color-fg-0) / 0.055)",
            color: viewingVersion ? colors.accent : colors.fg1,
            fontFamily: MONO,
            fontSize: rem(11),
            fontWeight: 600,
            cursor: "pointer",
            flexShrink: 0,
          }}
        >
          <History size={12} />
          <span>{currentVersionBadge}</span>
        </button>

        {/* Viewport preset switcher (Desktop | Tablet | Mobile) */}
        {mode === "preview" && !isBottomSheet && (
          <div
            role="group"
            aria-label="Preview viewport"
            style={{
              display: "inline-flex",
              padding: 2,
              borderRadius: 7,
              background: "rgb(var(--color-fg-0) / 0.055)",
              flexShrink: 0,
            }}
          >
            {(
              [
                { id: "desktop", Icon: Monitor, title: "Desktop (100%)" },
                { id: "tablet", Icon: Tablet, title: "Tablet (768px)" },
                { id: "mobile", Icon: Smartphone, title: "Mobile (390px)" },
              ] as const
            ).map(({ id, Icon, title }) => {
              const active = viewport === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`artifact-viewport-${id}`}
                  title={title}
                  aria-label={title}
                  aria-pressed={active}
                  onClick={() => setViewport(id)}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: 26,
                    height: 24,
                    border: "none",
                    borderRadius: 5,
                    background: active ? colors.bg2 : "transparent",
                    boxShadow: active ? "0 1px 2px rgb(0 0 0 / 0.06)" : "none",
                    color: active ? colors.fg0 : colors.fg2,
                    cursor: "pointer",
                  }}
                >
                  <Icon size={13} />
                </button>
              );
            })}
          </div>
        )}

        {/* Preview | Code segmented pill */}
        <div
          role="group"
          aria-label="Artifact view mode"
          style={{
            display: "inline-flex",
            padding: 2,
            borderRadius: 7,
            background: "rgb(var(--color-fg-0) / 0.055)",
            flexShrink: 0,
          }}
        >
          <button
            type="button"
            data-testid="artifact-mode-preview"
            aria-pressed={mode === "preview"}
            onClick={() => setMode("preview")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              height: 24,
              padding: "0 8px",
              border: "none",
              borderRadius: 5,
              background: mode === "preview" ? colors.bg2 : "transparent",
              boxShadow: mode === "preview" ? "0 1px 2px rgb(0 0 0 / 0.06)" : "none",
              color: mode === "preview" ? colors.fg0 : colors.fg2,
              fontSize: rem(11.5),
              fontWeight: mode === "preview" ? 600 : 500,
              cursor: "pointer",
            }}
          >
            <Eye size={12} />
            Preview
          </button>
          <button
            type="button"
            data-testid="artifact-mode-code"
            aria-pressed={mode === "code"}
            onClick={() => setMode("code")}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              height: 24,
              padding: "0 8px",
              border: "none",
              borderRadius: 5,
              background: mode === "code" ? colors.bg2 : "transparent",
              boxShadow: mode === "code" ? "0 1px 2px rgb(0 0 0 / 0.06)" : "none",
              color: mode === "code" ? colors.fg0 : colors.fg2,
              fontSize: rem(11.5),
              fontWeight: mode === "code" ? 600 : 500,
              cursor: "pointer",
            }}
          >
            <Code2 size={12} />
            Code
          </button>
        </div>

        {/* Quiet ghost action icons */}
        <div style={{ display: "inline-flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
          {mode === "preview" && (artifact.kind === "html" || artifact.kind === "svg") && (
            <button
              type="button"
              data-testid="artifact-reload-btn"
              title="Reload preview"
              aria-label="Reload preview"
              onClick={() => {
                setRuntimeErrors([]);
                setReloadNonce((n) => n + 1);
              }}
              style={ghostIconBtn()}
            >
              <RefreshCw size={13} />
            </button>
          )}
          <button
            type="button"
            data-testid="artifact-download-btn"
            title={`Download .${artifact.ext}`}
            aria-label={`Download .${artifact.ext}`}
            onClick={handleDownload}
            style={ghostIconBtn()}
          >
            <Download size={13} />
          </button>
          <ShareControl
            kind="draft"
            targetId={draft.id}
            compact={isCompact}
            iconOnly
          />
          <button
            type="button"
            data-testid="artifact-open-notes-btn"
            title="Open in Notes"
            aria-label="Open in Notes"
            onClick={() => onOpenInNotes(draft.id)}
            style={ghostIconBtn()}
          >
            <FileText size={13} />
          </button>
          {isPage && onDock && canDock && (
            <button
              type="button"
              data-testid="artifact-dock-btn"
              title="Dock beside the terminal"
              aria-label="并排"
              onClick={onDock}
              style={labelBtn()}
            >
              <Columns2 size={13} aria-hidden />
              并排
            </button>
          )}
          {presentation === "docked" && onUndock && (
            <button
              type="button"
              data-testid="artifact-undock-btn"
              title="Open in its own tab"
              aria-label="单独打开"
              onClick={onUndock}
              style={labelBtn()}
            >
              <Maximize2 size={13} aria-hidden />
              单独打开
            </button>
          )}
          {/* A docked tab returns to its page via 单独打开, so it needs no expand toggle. */}
          {canDock && !isPage && !(presentation === "docked" && onUndock) && (
            <button
              type="button"
              data-testid="artifact-expand-btn"
              title={expanded ? "Dock beside terminal" : "Expand stage"}
              aria-label={expanded ? "Dock beside terminal" : "Expand stage"}
              onClick={() => setExpanded((v) => !v)}
              style={ghostIconBtn(expanded)}
            >
              {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}
          {isBottomSheet && (
            <button
              type="button"
              data-testid="artifact-sheet-expand"
              title={sheet.isFull ? "Restore height" : "Full screen"}
              aria-label={sheet.isFull ? "Restore height" : "Full screen"}
              onClick={sheet.toggleFullscreen}
              style={ghostIconBtn(sheet.isFull)}
            >
              {sheet.isFull ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
            </button>
          )}
          {!isPage && (
            <button
              type="button"
              data-testid="artifact-close-btn"
              title="Close Artifact Stage"
              aria-label="Close Artifact Stage"
              onClick={onClose}
              style={ghostIconBtn()}
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {/* Historical version preview bar */}
      {viewingVersion && (
        <div
          data-testid="artifact-version-banner"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            padding: "6px 12px",
            borderBottom: `1px solid ${colorAlpha.accentLine}`,
            background: colorAlpha.accentSoft,
            fontFamily: MONO,
            fontSize: rem(11.5),
            color: colors.fg0,
            flexShrink: 0,
            flexWrap: "wrap",
          }}
        >
          <span>
            Viewing <strong>{viewingVersion.label}</strong> · {relativeAgo(viewingVersion.version.created_at)}
          </span>
          <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              data-testid="artifact-version-restore"
              disabled={restoringVersion}
              onClick={() => void handleRestoreVersion()}
              style={{
                height: 24,
                padding: "0 8px",
                borderRadius: 5,
                border: `1px solid ${colorAlpha.accentLine}`,
                background: colors.accent,
                color: colors.bg0,
                fontFamily: MONO,
                fontSize: rem(11),
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {restoringVersion ? "Restoring…" : "Restore"}
            </button>
            <button
              type="button"
              data-testid="artifact-version-back"
              onClick={() => {
                setViewingVersion(null);
                setRuntimeErrors([]);
              }}
              style={{
                height: 24,
                padding: "0 8px",
                borderRadius: 5,
                border: `1px solid ${colors.line}`,
                background: colors.bg1,
                color: colors.fg0,
                fontFamily: MONO,
                fontSize: rem(11),
                cursor: "pointer",
              }}
            >
              Back to Current
            </button>
          </div>
        </div>
      )}

      {/* Main full-height stage canvas */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "stretch",
          background: viewportSpec.width ? colors.bg1 : colors.bg0,
          overflow: "hidden",
          padding: mode === "preview" && viewportSpec.width ? "14px 12px" : 0,
          boxSizing: "border-box",
        }}
      >
        {mode === "code" ? (
          <div
            data-testid="artifact-stage-code"
            style={{
              width: "100%",
              height: "100%",
              display: "flex",
              flexDirection: "column",
              background: colors.bg0,
              minHeight: 0,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                padding: "6px 12px",
                borderBottom: `1px solid ${colors.lineSoft}`,
                background: colors.bg2,
                fontFamily: MONO,
                fontSize: rem(11),
                color: colors.fg2,
                flexShrink: 0,
              }}
            >
              <span>{artifact.kind.toUpperCase()} source</span>
              <button
                type="button"
                data-testid="artifact-code-copy"
                onClick={() => void handleCopyCode()}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 4,
                  height: 24,
                  padding: "0 8px",
                  borderRadius: 5,
                  border: `1px solid ${colors.lineSoft}`,
                  background: colors.bg1,
                  color: copiedCode ? colors.ok : colors.fg1,
                  fontFamily: MONO,
                  fontSize: rem(11),
                  cursor: "pointer",
                }}
              >
                {copiedCode ? <Check size={11} /> : <Copy size={11} />}
                {copiedCode ? "Copied" : "Copy"}
              </button>
            </div>
            <pre
              style={{
                flex: 1,
                margin: 0,
                padding: 14,
                overflow: "auto",
                fontFamily: MONO,
                fontSize: rem(12),
                lineHeight: 1.55,
                color: colors.fg1,
                whiteSpace: "pre",
                tabSize: 2,
              }}
            >
              <code>{artifact.source}</code>
            </pre>
          </div>
        ) : (
          <div
            data-testid="artifact-stage-viewport"
            style={{
              width: viewportSpec.width ? `${viewportSpec.width}px` : "100%",
              maxWidth: "100%",
              height: "100%",
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              background: colors.bg0,
              borderRadius: viewportSpec.width ? 10 : 0,
              border: viewportSpec.width ? `1px solid ${colors.line}` : "none",
              boxShadow: viewportSpec.width ? "0 8px 28px rgb(0 0 0 / 0.14)" : "none",
              overflow: "hidden",
              transition: "width 160ms ease",
            }}
          >
            {artifact.kind === "html" ? (
              androidRestricted ? (
                <div
                  data-testid="artifact-android-isolation"
                  style={{
                    flex: 1,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 12,
                    padding: 24,
                    textAlign: "center",
                  }}
                >
                  <ShieldAlert size={28} color={colors.accent} />
                  <div style={{ fontSize: rem(14), fontWeight: 600, color: colors.fg0 }}>
                    Isolated HTML Preview Required on Android
                  </div>
                  <div
                    style={{
                      fontSize: rem(12.5),
                      color: colors.fg2,
                      maxWidth: 340,
                      lineHeight: 1.5,
                    }}
                  >
                    Interactive HTML artifacts do not mount inline scripts inside Android&apos;s
                    app WebView to protect host isolation. View source, download, or open a public
                    share link in your browser.
                  </div>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                    <button
                      type="button"
                      onClick={() => setMode("code")}
                      style={{
                        height: 32,
                        padding: "0 12px",
                        borderRadius: 6,
                        border: `1px solid ${colors.line}`,
                        background: colors.bg2,
                        color: colors.fg0,
                        fontSize: rem(12),
                        fontWeight: 500,
                        cursor: "pointer",
                      }}
                    >
                      View Code
                    </button>
                    <button
                      type="button"
                      onClick={handleDownload}
                      style={{
                        height: 32,
                        padding: "0 12px",
                        borderRadius: 6,
                        border: "none",
                        background: colors.accent,
                        color: colors.bg0,
                        fontSize: rem(12),
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Download .html
                    </button>
                  </div>
                </div>
              ) : (
                <iframe
                  key={`${draft.id}-${viewingVersion?.version.id ?? "cur"}-${reloadNonce}`}
                  data-testid="artifact-stage-iframe"
                  title={activeTitle}
                  sandbox="allow-scripts allow-forms"
                  srcDoc={htmlSrcDoc}
                  style={{
                    width: "100%",
                    height: "100%",
                    flex: 1,
                    border: "none",
                    display: "block",
                    background: definition.ui.bg0,
                  }}
                />
              )
            ) : artifact.kind === "svg" ? (
              <iframe
                key={`${draft.id}-${viewingVersion?.version.id ?? "cur"}-${reloadNonce}`}
                data-testid="artifact-stage-svg-iframe"
                title={activeTitle}
                sandbox=""
                srcDoc={svgSrcDoc}
                style={{
                  width: "100%",
                  height: "100%",
                  flex: 1,
                  border: "none",
                  display: "block",
                  background: definition.ui.bg0,
                }}
              />
            ) : artifact.kind === "mermaid" ? (
              <StageMermaidCanvas code={artifact.source} />
            ) : (
              <div
                style={{
                  flex: 1,
                  overflowY: "auto",
                  padding: "16px 20px",
                  boxSizing: "border-box",
                  background: colors.bg2,
                }}
              >
                <DraftArtifactPreview
                  content={artifact.source}
                  projectGroup={draft.project_group}
                  sourceMachineId={draft.source_machine_id}
                  activeMachineId={activeMachineId}
                  compact={isCompact}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Runtime error banner (auto-surfaced from sandboxed iframe bridge) */}
      {latestError && (
        <div
          role="alert"
          data-testid="artifact-error-banner"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "7px 12px",
            borderTop: `1px solid ${colorAlpha.dangerLine}`,
            background: colorAlpha.dangerSoft,
            color: colors.err,
            fontSize: rem(11.5),
            flexShrink: 0,
          }}
        >
          <AlertTriangle size={14} style={{ flexShrink: 0 }} />
          <span
            title={latestError}
            style={{
              flex: 1,
              minWidth: 0,
              fontFamily: MONO,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {runtimeErrors.length > 1 ? `(${runtimeErrors.length}) ` : ""}
            {latestError}
          </span>
          <button
            type="button"
            data-testid="artifact-send-error-btn"
            onClick={handleSendErrorToTerminal}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              height: 24,
              padding: "0 8px",
              borderRadius: 5,
              border: `1px solid ${colorAlpha.dangerLine}`,
              background: colors.bg1,
              color: colors.err,
              fontSize: rem(11),
              fontWeight: 600,
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <Send size={11} />
            Send Error to Terminal
          </button>
          <button
            type="button"
            data-testid="artifact-dismiss-error-btn"
            aria-label="Dismiss error"
            onClick={() => setRuntimeErrors([])}
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              width: 22,
              height: 22,
              border: "none",
              borderRadius: 4,
              background: "transparent",
              color: colors.err,
              cursor: "pointer",
              flexShrink: 0,
            }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Quiet two-way terminal feedback bar */}
      <form
        onSubmit={handleFeedbackSubmit}
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          padding: isBottomSheet ? "8px 12px calc(8px + env(safe-area-inset-bottom, 0px))" : "8px 12px",
          borderTop: `1px solid ${colors.lineSoft}`,
          background: colors.bg1,
          flexShrink: 0,
        }}
      >
        <input
          type="text"
          data-testid="artifact-feedback-input"
          value={feedback}
          onChange={(e) => setFeedback(e.target.value)}
          placeholder={
            activeTerminalLabel
              ? `Feedback for ${activeTerminalLabel}… (Enter to send)`
              : "Send feedback to terminal… (Enter to send)"
          }
          aria-label="Send artifact feedback to terminal"
          style={{
            flex: 1,
            minWidth: 0,
            height: 32,
            padding: "0 10px",
            borderRadius: 7,
            border: `1px solid ${colors.lineSoft}`,
            background: colors.bg0,
            color: colors.fg0,
            fontSize: rem(12.5),
            outline: "none",
          }}
        />
        <button
          type="submit"
          data-testid="artifact-feedback-send"
          disabled={!feedback.trim()}
          title="Send feedback to active terminal"
          aria-label="Send feedback to active terminal"
          style={{
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 4,
            height: 32,
            padding: "0 10px",
            borderRadius: 7,
            border: "none",
            background: feedback.trim() ? colors.accent : "rgb(var(--color-fg-0) / 0.06)",
            color: feedback.trim() ? colors.bg0 : colors.fg2,
            fontSize: rem(12),
            fontWeight: 600,
            cursor: feedback.trim() ? "pointer" : "default",
            flexShrink: 0,
          }}
        >
          <Send size={12} />
          Send
        </button>
      </form>

      {/* Version switcher popover / mobile sheet */}
      {versionMenuOpen &&
        (isCompact ? (
          <Sheet
            title="Artifact versions"
            onClose={() => setVersionMenuOpen(false)}
            testId="artifact-version-menu"
          >
            {versionMenuBody}
          </Sheet>
        ) : (
          <Popover
            anchor={versionAnchor}
            onClose={() => setVersionMenuOpen(false)}
            width={280}
            testId="artifact-version-menu"
          >
            {versionMenuBody}
          </Popover>
        ))}
    </div>
  );

  // Desktop docked mode: sits side-by-side right beside <main>, NO backdrop blocking live terminal!
  if (effectiveDocked || isPage) {
    return stagePanel;
  }

  // Expanded overlay, mid-width overlay, or mobile bottom sheet.
  return (
    <div
      data-testid="artifact-stage-backdrop"
      onClick={() => {
        if (expanded && canDock) setExpanded(false);
        else onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 62,
        background: "rgb(0 0 0 / 0.45)",
        display: "flex",
        alignItems: isBottomSheet ? "flex-end" : expanded && !isCompact ? "center" : "stretch",
        justifyContent: isBottomSheet ? "center" : expanded && !isCompact ? "center" : "flex-end",
      }}
    >
      {stagePanel}
    </div>
  );
}
