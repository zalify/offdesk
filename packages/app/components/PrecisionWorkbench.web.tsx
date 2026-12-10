import React, { useEffect, useState, type ReactNode } from "react";
import { useTheme } from "@/lib/theme";
import { PrecisionDesktopShell } from "./PrecisionDesktopShell.web";
import { LiveCanvasStage } from "./LiveCanvasStage.web";
import { TaskDocStage } from "./TaskDocStage.web";
import {
  CloudMultiListView,
  LoggedOutCloudCard,
  NoHubDegradedView,
} from "./CloudMultiListView.web";
import { PrecisionFilesView } from "./PrecisionFilesView.web";
import {
  FoldableWorkbench,
  resolveMobileFormFactor,
} from "./FoldableWorkbench.web";
import { PrecisionAppearancePanel } from "./PrecisionAppearancePanel.web";

export interface PrecisionWorkbenchProps {
  /** Whether the user is signed in to offdesk.so (or a self-hosted server). */
  cloudSignedIn?: boolean;
  /** Whether a remote or local Hub node is currently connected. */
  hubConnected?: boolean;
  /** Optional live terminal renderer for the secondary `Terminal` tab. */
  renderTerminal?: () => ReactNode;
  /** Optional command palette trigger (`⌘K`). */
  onOpenCommandPalette?: () => void;
  /** Optional callback to reference a file path in the active Agent chat. */
  onReferenceFileInChat?: (path: string) => void;
  /** Optional callback to start an Agent session in a specific directory. */
  onStartAgentInFolder?: (machineId: string, folderPath: string) => void;
}

const TERMINAL_DARK_KEY = "offdesk:terminal-always-dark";

function readTerminalDark(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(TERMINAL_DARK_KEY);
    return raw === null ? true : raw === "1";
  } catch {
    return true;
  }
}

function useViewportSize(): { width: number; height: number } {
  const [size, setSize] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  }));

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onResize = () =>
      setSize({ width: window.innerWidth, height: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return size;
}

/**
 * Unified Offdesk Precision v3 responsive workbench.
 * - `> 1024px`: Desktop inset sidebar + Chat-first × Live Stage (`PrecisionDesktopShell`)
 * - `680px–1024px`: Foldable unfolded dual-pane with 56px thumb rail + 10px hinge-safe spine (`FoldableWorkbench`)
 * - `< 680px`: Phone Chat-first single column + 4-tab bar + Multi-List bottom sheet (`FoldableWorkbench`)
 */
export function PrecisionWorkbench({
  cloudSignedIn = true,
  hubConnected = true,
  renderTerminal,
  onOpenCommandPalette,
  onReferenceFileInChat,
  onStartAgentInFolder,
}: PrecisionWorkbenchProps) {
  const { width, height } = useViewportSize();
  const formFactor = resolveMobileFormFactor(width, height);
  const { theme, setTheme, accent, setAccent } = useTheme();
  const [terminalDark, setTerminalDark] = useState<boolean>(readTerminalDark);

  const appearance =
    theme === "system" ? "system" : theme === "paper" ? "light" : "dark";

  const handleAppearanceChange = (next: "system" | "light" | "dark") => {
    if (next === "system") setTheme("system");
    else if (next === "light") setTheme("paper");
    else setTheme("graphite");
  };

  const handleTerminalDarkChange = (next: boolean) => {
    setTerminalDark(next);
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(TERMINAL_DARK_KEY, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
    }
  };

  if (formFactor === "phone" || formFactor === "foldable") {
    return <FoldableWorkbench viewportWidth={width} viewportHeight={height} />;
  }

  return (
    <PrecisionDesktopShell
      relay={
        hubConnected
          ? { machineName: "Mac Studio", mode: "direct", latencyMs: 12 }
          : { machineName: "Offline", mode: "offline", latencyMs: null }
      }
      onOpenCommandPalette={onOpenCommandPalette}
      renderCanvas={() => <LiveCanvasStage />}
      renderTaskDoc={() => <TaskDocStage />}
      renderFiles={(opts) =>
        hubConnected ? (
          <PrecisionFilesView
            mode={opts.surface === "stage" ? "inline" : "full"}
            onReferenceInChat={onReferenceFileInChat}
            onStartAgentHere={onStartAgentInFolder}
          />
        ) : (
          <NoHubDegradedView />
        )
      }
      renderTerminal={
        renderTerminal ??
        (() =>
          hubConnected ? (
            <div
              style={{
                height: "100%",
                padding: 16,
                background: terminalDark ? "#0f1117" : "var(--color-bg-0)",
                color: terminalDark ? "#e6edf3" : "var(--color-fg-0)",
                fontFamily: "var(--font-mono)",
                fontSize: 12,
                lineHeight: "19px",
              }}
            >
              <div>$ pnpm --filter hub test</div>
              <div style={{ opacity: 0.72, marginTop: 6 }}>
                ✓ 24 passed · Mac Studio · Relay ready (12ms)
              </div>
            </div>
          ) : (
            <NoHubDegradedView />
          ))
      }
      renderMultiList={() =>
        cloudSignedIn ? <CloudMultiListView /> : <LoggedOutCloudCard />
      }
      renderSettings={() => (
        <div style={{ padding: 24, maxWidth: 820 }}>
          <PrecisionAppearancePanel
            appearance={appearance}
            onAppearanceChange={handleAppearanceChange}
            accent={accent}
            onAccentChange={setAccent}
            terminalDark={terminalDark}
            onTerminalDarkChange={handleTerminalDarkChange}
          />
        </div>
      )}
    />
  );
}

export default PrecisionWorkbench;
