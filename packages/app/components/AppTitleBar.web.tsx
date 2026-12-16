import { memo, type CSSProperties } from "react";
import { detectOS, isTauri, isTauriMobile } from "@/lib/platform";
import { WindowControls } from "./WindowControls";

const DRAG_REGION = { WebkitAppRegion: "drag" } as CSSProperties;

function AppTitleBarComponent({ isMobile }: { isMobile: boolean }) {
  // Tauri mobile (Android/iOS) and plain browser have no native window chrome.
  if (isMobile || isTauriMobile() || !isTauri()) return null;
  const isMac = detectOS() === "macos";

  return (
    <div
      data-testid="app-title-bar"
      data-tauri-drag-region
      className="flex h-9 shrink-0 select-none items-stretch border-b border-border bg-sidebar"
      style={DRAG_REGION}
    >
      {isMac ? (
        // Native macOS traffic lights overlay this gutter (titleBarStyle: Overlay).
        <div data-tauri-drag-region className="w-[78px] shrink-0" />
      ) : null}
      <div data-tauri-drag-region className="min-w-12 flex-1" />
      <WindowControls />
    </div>
  );
}

export const AppTitleBar = memo(AppTitleBarComponent);
