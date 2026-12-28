import { memo, type CSSProperties, type ReactNode } from "react";
import { detectOS, isTauri, isTauriMobile } from "@/lib/platform";
import { WindowControls } from "./WindowControls";

const DRAG_REGION = { WebkitAppRegion: "drag" } as CSSProperties;

function AppTitleBarComponent({
  isMobile,
  center,
  onGround = false,
}: {
  isMobile: boolean;
  /** Over panes that have borders of their own: no line under it, and the ground shows through. */
  onGround?: boolean;
  /** Centered in the window, whatever stands at either end. */
  center?: ReactNode;
}) {
  // Tauri mobile (Android/iOS) and plain browser have no native window chrome.
  if (isMobile || isTauriMobile() || !isTauri()) return null;
  const isMac = detectOS() === "macos";

  return (
    <div
      data-testid="app-title-bar"
      data-tauri-drag-region
      className={
        onGround
          ? "relative flex h-9 shrink-0 select-none items-stretch"
          : "relative flex h-9 shrink-0 select-none items-stretch border-b border-border bg-sidebar"
      }
      style={DRAG_REGION}
    >
      {isMac ? (
        // Native macOS traffic lights overlay this gutter (titleBarStyle: Overlay).
        <div data-tauri-drag-region className="w-[78px] shrink-0" />
      ) : null}
      <div data-tauri-drag-region className="min-w-12 flex-1" />
      {center ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-[90px]">
          {center}
        </div>
      ) : null}
      <WindowControls />
    </div>
  );
}

export const AppTitleBar = memo(AppTitleBarComponent);
