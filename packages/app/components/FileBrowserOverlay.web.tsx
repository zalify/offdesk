import { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import { DrawerResizeHandle, useDrawerWidth } from "./DrawerResizeHandle.web";
import { FileBrowser } from "./FileBrowser.web";
import { colors, colorAlpha } from "@/lib/colors";
import { rem } from "@/lib/rem";
import { UNSAVED_EDIT_NOTICE } from "@/lib/fileEdit";
import { showNotice } from "@/lib/workspaceToast";

// A floating panel over the workspace listing one machine's files.
// The workspace underneath stays mounted; users can drag the left edge to
// adjust width or toggle full-screen in one tap.
export function FileBrowserOverlay({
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
  /** Working directories of this machine's open terminals (sidebar entries). */
  terminalCwds?: string[];
  /** Start a terminal in a folder and leave the overlay; omitted when not allowed. */
  onOpenTerminal?: (cwd: string) => void;
  onClose: () => void;
}) {
  // An open editor with unsaved changes keeps the overlay open.
  const [dirty, setDirty] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const { customWidth, resizing, handleProps } = useDrawerWidth({
    storageKey: "offdesk:files-drawer-width",
    panelRef,
    minWidth: 360,
    maxFraction: 0.96,
    onDragStart: () => setExpanded(false),
  });
  const onClose = useCallback(() => {
    if (dirty) showNotice(UNSAVED_EDIT_NOTICE);
    else close();
  }, [dirty, close]);
  // Whatever had focus underneath (an xterm); the FileBrowser takes focus on
  // mount, so this must be read before it does.
  const [previous] = useState(() => document.activeElement);

  useEffect(() => {
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [previous]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      data-testid="file-browser-overlay-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 900,
        background: colorAlpha.overlay,
        display: "flex",
        alignItems: "center",
        justifyContent: "flex-end",
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-label={`Files on ${machineName}`}
        data-testid="file-browser-overlay"
        data-expanded={expanded ? "true" : "false"}
        tabIndex={-1}
        style={{
          position: "relative",
          width: expanded
            ? "100vw"
            : customWidth !== null
              ? `min(${customWidth}px, 96vw)`
              : "min(92vw, 1240px)",
          height: expanded ? "100vh" : "100%",
          display: "flex",
          flexDirection: "column",
          background: colors.bg1,
          color: colors.fg0,
          borderLeft: expanded ? undefined : `1px solid ${colors.line}`,
          borderRadius: 0,
          boxShadow: "-16px 0 48px rgb(0 0 0 / 0.42)",
          transition: resizing ? "none" : "width 160ms ease",
          userSelect: resizing ? "none" : undefined,
          overflow: "hidden",
          outline: "none",
        }}
      >
        <DrawerResizeHandle
          testId="files-drawer-resize-handle"
          ariaLabel="Resize files panel"
          resizing={resizing}
          handleProps={handleProps}
        />
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            padding: "12px 18px",
            borderBottom: `1px solid ${colors.lineSoft}`,
            flexShrink: 0,
          }}
        >
          <h2 style={{ margin: 0, flex: 1, minWidth: 0, fontSize: rem(18), lineHeight: rem(24), fontWeight: 600, letterSpacing: "-0.02em", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            files on {machineName}
          </h2>
          <button
            type="button"
            data-testid="files-drawer-expand"
            aria-label={expanded ? "Restore files panel width" : "Expand files panel to full width"}
            aria-pressed={expanded}
            title={expanded ? "Restore width" : "Full width"}
            onClick={() => setExpanded((v) => !v)}
            className="odk-text-btn"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              minWidth: 32,
              height: 32,
              padding: "0 6px",
              color: expanded ? colors.accent : colors.fg2,
            }}
          >
            {expanded ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
          </button>
          <button
            type="button"
            data-testid="file-browser-overlay-close"
            aria-label="Close"
            title="Close (Esc)"
            onClick={onClose}
            className="odk-text-btn"
          >
            [esc]
          </button>
        </div>
        <FileBrowser
          machineId={machineId}
          homeDir={homeDir}
          startPath={startPath}
          touch={false}
          canEdit={canEdit}
          terminalCwds={terminalCwds}
          onDirtyChange={setDirty}
          onOpenTerminal={
            onOpenTerminal
              ? (cwd) => {
                  onOpenTerminal(cwd);
                  close();
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
