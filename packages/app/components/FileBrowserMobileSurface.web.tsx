import { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { DrawerResizeHandle, useDrawerWidth } from "./DrawerResizeHandle.web";
import { FileBrowser } from "./FileBrowser.web";
import { colors } from "@/lib/colors";
import { rem } from "@/lib/rem";
import { UNSAVED_EDIT_NOTICE } from "@/lib/fileEdit";
import { showNotice } from "@/lib/workspaceToast";

// The phone / foldable / tablet file browser: full-screen on narrow phones,
// resizable right-side split panel with a 1-tap expand toggle on wider screens.
export function FileBrowserMobileSurface({
  machineId,
  machineName,
  homeDir,
  startPath,
  canEdit = false,
  terminalCwds,
  onOpenTerminal,
  onClose: close,
}: {
  machineId: string;
  machineName: string;
  homeDir?: string;
  startPath: string;
  canEdit?: boolean;
  /** Working directories of this machine's open terminals (Places entries). */
  terminalCwds?: string[];
  /** Start a terminal in a folder and leave the surface; omitted when not allowed. */
  onOpenTerminal?: (cwd: string) => void;
  onClose: () => void;
}) {
  // An open editor with unsaved changes keeps the surface open.
  const [dirty, setDirty] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const [isSplitPane, setIsSplitPane] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 680 : false,
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => setIsSplitPane(window.innerWidth >= 680);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const getMaxContainerWidth = useCallback(
    () => panelRef.current?.parentElement?.getBoundingClientRect().width ?? window.innerWidth,
    [],
  );

  const { customWidth, resizing, handleProps } = useDrawerWidth({
    storageKey: "offdesk:files-drawer-width",
    panelRef,
    minWidth: 320,
    maxFraction: 0.96,
    getMaxContainerWidth,
    onDragStart: () => setExpanded(false),
  });

  // Back first closes a sheet or leaves selection mode, then the surface.
  const backHandlerRef = useRef<(() => boolean) | null>(null);
  const onClose = useCallback(() => {
    if (backHandlerRef.current?.()) return;
    if (dirty) showNotice(UNSAVED_EDIT_NOTICE);
    else close();
  }, [dirty, close]);
  const openTerminal = useCallback(
    (cwd: string) => {
      onOpenTerminal?.(cwd);
      close();
    },
    [onOpenTerminal, close],
  );

  const panelWidth = !isSplitPane
    ? "100%"
    : expanded
      ? "100%"
      : customWidth !== null
        ? `min(${customWidth}px, 96%)`
        : "min(440px, 52vw)";

  return (
    <div
      ref={panelRef}
      data-testid="mobile-file-browser-surface"
      data-expanded={isSplitPane && expanded ? "true" : "false"}
      // The surface takes its own touches; edge swipes do not switch terminals.
      data-edge-swipe="off"
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: isSplitPane ? "auto" : 0,
        width: panelWidth,
        borderLeft: isSplitPane && !expanded ? `1px solid ${colors.line}` : undefined,
        boxShadow: isSplitPane && !expanded ? "-8px 0 24px rgba(0, 0, 0, 0.35)" : undefined,
        transition: resizing ? "none" : "width 160ms ease",
        userSelect: resizing ? "none" : undefined,
        zIndex: 5,
        display: "flex",
        flexDirection: "column",
        minWidth: 0,
        minHeight: 0,
        background: colors.bg0,
        color: colors.fg0,
      }}
    >
      {isSplitPane && (
        <DrawerResizeHandle
          testId="files-drawer-resize-handle"
          ariaLabel="Resize files panel"
          resizing={resizing}
          handleProps={handleProps}
        />
      )}
      {/* P08: `← back to terminal` + 1-tap widen/fullscreen on foldables & tablets */}
      <div
        style={{
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          padding: "4px 8px",
        }}
      >
        <button
          type="button"
          data-testid="mobile-file-browser-surface-back"
          aria-label="Back to terminal"
          title="Back to terminal"
          onClick={onClose}
          className="odk-text-btn"
          style={{ height: 44, padding: "0 8px", fontSize: rem(13), color: colors.fg2 }}
        >
          ← back to terminal
        </button>
        {isSplitPane && (
          <button
            type="button"
            data-testid="files-drawer-expand"
            aria-label={expanded ? "Restore files panel width" : "Expand files panel to full width"}
            aria-pressed={expanded}
            title={expanded ? "Restore width" : "Full width"}
            onClick={() => setExpanded((v) => !v)}
            className="odk-text-btn"
            style={{
              height: 40,
              minWidth: 40,
              padding: "0 10px",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              color: expanded ? colors.accent : colors.fg2,
            }}
          >
            {expanded ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}
          </button>
        )}
      </div>
      <div style={{ flexShrink: 0, padding: "0 16px 10px", display: "flex", flexDirection: "column", gap: 6 }}>
        <h1 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: rem(28), lineHeight: rem(34), fontWeight: 600, letterSpacing: "-0.035em" }}>Files</h1>
        <div style={{ fontFamily: "var(--font-display)", fontSize: rem(12), color: colors.fg3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {machineName}
        </div>
      </div>
      <FileBrowser
        machineId={machineId}
        homeDir={homeDir}
        startPath={startPath}
        touch
        canEdit={canEdit}
        terminalCwds={terminalCwds}
        onOpenTerminal={onOpenTerminal ? openTerminal : undefined}
        backHandlerRef={backHandlerRef}
        onDirtyChange={setDirty}
      />
    </div>
  );
}
