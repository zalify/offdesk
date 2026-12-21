import React, { lazy, Suspense, useCallback, useEffect, useRef } from "react";
import { Expand } from "lucide-react";
import { BootScreen } from "@/components/BootScreen.web";
import { Button } from "@/components/odk-ui";
import { getDeviceId, requestControl } from "@/lib/api";
import { lazyWithReload } from "@/lib/lazyWithReload";
import { useOdkUiStore } from "@/lib/odkUiStore";
import type { TerminalViewRef } from "./TerminalView.types";

const LazyTerminalView = lazy(() =>
  lazyWithReload(() =>
    import("./TerminalView.web").then((module) => ({
      default: module.TerminalView,
    })),
  ),
);

export interface PrecisionTerminalSlotProps {
  machineId: string;
  terminalId: string;
  wsUrl: string;
  cols: number;
  rows: number;
  cwd?: string;
  isZh: boolean;
  /** Move keyboard focus into the terminal once it has painted (main view). */
  autoFocus?: boolean;
}

/**
 * A live terminal with a toolbar above it that always shows "Fit to Window"
 * (OFF-194). The toolbar sits outside the terminal's grid, so the button never
 * scrolls with the output or covers a line of it. Each slot fits only its own
 * terminal.
 */
export function PrecisionTerminalSlot({
  machineId,
  terminalId,
  wsUrl,
  cols,
  rows,
  cwd,
  isZh,
  autoFocus = false,
}: PrecisionTerminalSlotProps) {
  const terminalRef = useRef<TerminalViewRef>(null);
  const readyRef = useRef(false);

  useEffect(() => {
    readyRef.current = false;
  }, [machineId, terminalId]);

  const handleReady = useCallback(() => {
    readyRef.current = true;
    if (useOdkUiStore.getState().takeFitOnOpen(terminalId)) {
      terminalRef.current?.fitToContainer();
    }
    if (autoFocus) terminalRef.current?.focus();
  }, [autoFocus, terminalId]);

  // Switching back to an already painted terminal (e.g. chat → terminal) focuses it too
  useEffect(() => {
    if (autoFocus && readyRef.current) terminalRef.current?.focus();
  }, [autoFocus, terminalId]);

  // The Hub drops resizes from a device that is not the machine's controller
  // (e.g. the phone typed last), and a resize does not take control the way
  // typing does. Take it first, so the click always resizes.
  const fitToWindow = useCallback(async () => {
    try {
      await requestControl(machineId, getDeviceId());
    } catch {
      // Still try: this device may already be the controller
    }
    terminalRef.current?.fitToWindow();
    terminalRef.current?.focus();
  }, [machineId]);

  const label = isZh ? "适配窗口" : "Fit to Window";

  return (
    <div
      data-testid="precision-live-terminal-slot"
      className="box-border flex h-full min-h-0 w-full flex-col overflow-hidden bg-[#111214]"
    >
      <div
        data-testid="precision-terminal-toolbar"
        className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-white/10 px-2"
      >
        <span className="min-w-0 truncate font-mono text-[11px] text-white/45">
          {cwd ?? ""}
        </span>
        <Button
          size="xs"
          variant="outline"
          data-testid="precision-terminal-fit"
          className="shrink-0 gap-1 border-white/15 bg-white/5 text-white/80 hover:bg-white/10 hover:text-white"
          title={
            isZh
              ? "按当前窗口重新计算终端行列；显示错乱时也可以点"
              : "Resize the terminal to this window; also repaints a garbled screen"
          }
          onClick={() => {
            void fitToWindow();
          }}
        >
          <Expand size={12} strokeWidth={2} />
          <span>{label}</span>
        </Button>
      </div>
      <div className="min-h-0 flex-1 p-2">
        <Suspense fallback={<BootScreen step="hub" />}>
          <LazyTerminalView
            ref={terminalRef}
            key={`${machineId}:${terminalId}`}
            machineId={machineId}
            terminalId={terminalId}
            wsUrl={wsUrl}
            cols={cols}
            rows={rows}
            displayMode="immersive"
            isController
            isActive
            canType
            canResizeTerminal
            cwd={cwd}
            onReady={handleReady}
            style={{ width: "100%", height: "100%" }}
          />
        </Suspense>
      </div>
    </div>
  );
}
