import { useCallback, type CSSProperties } from "react";
import { Minus, Square, X } from "lucide-react";
import { UnstyledAction } from "@/components/odk-ui";
import { isTauri, detectOS } from "@/lib/platform";

const NO_DRAG = { WebkitAppRegion: "no-drag" } as CSSProperties;

function WinLinuxControls() {
  const handleMinimize = useCallback(async () => {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().minimize();
  }, []);

  const handleMaximize = useCallback(async () => {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().toggleMaximize();
  }, []);

  const handleClose = useCallback(async () => {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().close();
  }, []);

  return (
    <div
      className="flex shrink-0 items-stretch border-l border-border"
      style={NO_DRAG}
    >
      <UnstyledAction
        onClick={handleMinimize}
        aria-label="Minimize"
        className="flex h-full w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Minus className="size-3.5" aria-hidden="true" />
      </UnstyledAction>
      <UnstyledAction
        onClick={handleMaximize}
        aria-label="Maximize"
        className="flex h-full w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Square className="size-3" aria-hidden="true" />
      </UnstyledAction>
      <UnstyledAction
        onClick={handleClose}
        aria-label="Close"
        className="flex h-full w-11 items-center justify-center text-muted-foreground transition-colors hover:bg-destructive hover:text-white"
      >
        <X className="size-3.5" aria-hidden="true" />
      </UnstyledAction>
    </div>
  );
}

export function WindowControls() {
  if (!isTauri()) return null;
  // macOS uses native traffic lights via `titleBarStyle: Overlay`.
  if (detectOS() === "macos") return null;
  return <WinLinuxControls />;
}
