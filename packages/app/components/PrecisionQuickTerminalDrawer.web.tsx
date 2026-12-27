import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  FolderSync,
  Plus,
  SquareTerminal,
  X,
} from "lucide-react";
import { Button, IconButton, Spinner } from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import { PrecisionTerminalSlot } from "./PrecisionTerminalSlot.web";

const DEFAULT_DRAWER_HEIGHT = 380;
const MIN_DRAWER_HEIGHT = 220;
const MAX_DRAWER_VH = 0.78;

function compactPathLabel(cwd: string | null | undefined): string {
  if (!cwd) return "~";
  const cleaned = cwd.trim();
  if (!cleaned) return "~";
  const parts = cleaned.split("/").filter(Boolean);
  if (parts.length <= 2) return cleaned;
  return `…/${parts.slice(-2).join("/")}`;
}

export interface PrecisionQuickTerminalDrawerProps {
  open: boolean;
  creating: boolean;
  error: string | null;
  machineId: string | null;
  terminalId: string | null;
  wsUrl: string | null;
  cols: number;
  rows: number;
  cwd: string | null;
  targetCwd: string | null;
  isZh: boolean;
  isMobile: boolean;
  onMinimize: () => void;
  onCloseTerminal: () => void;
  onRespawnHere: () => void;
}

/**
 * Floating/docked Quick Shell Terminal drawer (`⌘J` / `Ctrl+\``): opens an
 * interactive plain shell in the active conversation's directory WITHOUT leaving
 * the current chat. Stays warm when minimized (`onMinimize`) and destroys the
 * temporary PTY cleanly when closed (`onCloseTerminal`).
 */
export function PrecisionQuickTerminalDrawer({
  open,
  creating,
  error,
  machineId,
  terminalId,
  wsUrl,
  cols,
  rows,
  cwd,
  targetCwd,
  isZh,
  isMobile,
  onMinimize,
  onCloseTerminal,
  onRespawnHere,
}: PrecisionQuickTerminalDrawerProps) {
  const [height, setHeight] = useState(DEFAULT_DRAWER_HEIGHT);
  const draggingRef = useRef(false);
  const startYRef = useRef(0);
  const startHeightRef = useRef(DEFAULT_DRAWER_HEIGHT);

  const handleResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isMobile) return;
      e.preventDefault();
      draggingRef.current = true;
      startYRef.current = e.clientY;
      startHeightRef.current = height;
    },
    [height, isMobile],
  );

  useEffect(() => {
    if (isMobile) return;
    const onMove = (e: PointerEvent) => {
      if (!draggingRef.current) return;
      const delta = startYRef.current - e.clientY;
      const maxHeight = Math.max(
        MIN_DRAWER_HEIGHT + 80,
        Math.floor(window.innerHeight * MAX_DRAWER_VH),
      );
      const next = Math.min(
        maxHeight,
        Math.max(MIN_DRAWER_HEIGHT, startHeightRef.current + delta),
      );
      setHeight(next);
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, [isMobile]);

  // Mount nothing until opened or a warm shell exists.
  if (!open && !terminalId) return null;

  const canSwitchCwd = Boolean(
    terminalId &&
      targetCwd &&
      cwd &&
      targetCwd.trim() &&
      targetCwd.trim() !== cwd.trim(),
  );

  return (
    <div
      data-testid="precision-quick-terminal-drawer"
      data-state={open ? "open" : "minimized"}
      style={!isMobile && open ? { height } : undefined}
      className={cn(
        "flex flex-col overflow-hidden bg-[#111214] text-white shadow-2xl",
        isMobile
          ? "fixed inset-x-0 bottom-0 z-50 h-dvh pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
          : "fixed inset-x-0 bottom-0 z-40 border-t border-white/15",
        !open && "hidden",
      )}
    >
      {!isMobile ? (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={isZh ? "拖拽调整终端高度" : "Resize quick terminal height"}
          onPointerDown={handleResizePointerDown}
          className="h-1.5 w-full shrink-0 cursor-ns-resize bg-transparent transition-colors hover:bg-brand/40"
        />
      ) : null}

      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#16181c] px-3">
        <div className="flex min-w-0 items-center gap-2">
          <SquareTerminal size={15} className="shrink-0 text-brand" />
          <span className="shrink-0 text-[12.5px] font-medium text-white/90">
            {isZh ? "随手终端" : "Quick Terminal"}
          </span>
          <span
            className="min-w-0 truncate rounded bg-white/8 px-1.5 py-0.5 font-mono text-[11px] text-white/60"
            title={cwd ?? targetCwd ?? "~"}
          >
            {compactPathLabel(cwd ?? targetCwd)}
          </span>
          {!isMobile ? (
            <span className="shrink-0 rounded border border-white/15 px-1 py-0.5 font-mono text-[10px] text-white/45">
              ⌘J
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {canSwitchCwd ? (
            <Button
              size="xs"
              variant="ghost"
              data-testid="precision-quick-terminal-switch-cwd"
              disabled={creating}
              className="h-6 gap-1 px-2 text-[11px] text-white/75 hover:bg-white/10 hover:text-white"
              title={
                isZh
                  ? `在当前对话目录 (${targetCwd}) 重开终端`
                  : `Open a fresh shell in current chat folder (${targetCwd})`
              }
              onClick={onRespawnHere}
            >
              <FolderSync size={12} />
              <span>{isZh ? "切到此目录" : "Open here"}</span>
            </Button>
          ) : null}
          <IconButton
            size="icon-xs"
            variant="ghost"
            data-testid="precision-quick-terminal-new"
            disabled={creating}
            aria-label={isZh ? "重开新终端" : "Start fresh shell"}
            title={isZh ? "在当前目录重开新终端" : "Start fresh shell here"}
            className="size-7 text-white/70 hover:bg-white/10 hover:text-white"
            onClick={onRespawnHere}
          >
            <Plus size={14} />
          </IconButton>
          <IconButton
            size="icon-xs"
            variant="ghost"
            data-testid="precision-quick-terminal-minimize"
            aria-label={isZh ? "收起终端" : "Hide terminal"}
            title={
              isZh
                ? "收起终端（保持后台运行，按 ⌘J 随时呼出）"
                : "Hide terminal (keeps running; press ⌘J to reopen)"
            }
            className="size-7 text-white/70 hover:bg-white/10 hover:text-white"
            onClick={onMinimize}
          >
            <ChevronDown size={15} />
          </IconButton>
          <IconButton
            size="icon-xs"
            variant="ghost"
            data-testid="precision-quick-terminal-close"
            aria-label={isZh ? "关闭并结束终端" : "Close and terminate shell"}
            title={isZh ? "关闭并结束此终端进程" : "Close and kill this shell"}
            className="size-7 text-white/70 hover:bg-destructive/20 hover:text-destructive"
            onClick={onCloseTerminal}
          >
            <X size={14} />
          </IconButton>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-hidden">
        {creating && !terminalId ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-white/65">
            <Spinner className="size-4" />
            <span>{isZh ? "正在启动 Shell 终端…" : "Starting shell terminal…"}</span>
          </div>
        ) : error && !terminalId ? (
          <div className="flex h-full flex-col items-center justify-center gap-2.5 p-6 text-center text-xs text-white/75">
            <span>{error}</span>
            <Button
              size="xs"
              variant="outline"
              className="border-white/20 bg-white/5 text-white hover:bg-white/10"
              onClick={onRespawnHere}
            >
              {isZh ? "重试" : "Retry"}
            </Button>
          </div>
        ) : machineId && terminalId && wsUrl ? (
          <PrecisionTerminalSlot
            machineId={machineId}
            terminalId={terminalId}
            wsUrl={wsUrl}
            cols={cols}
            rows={rows}
            cwd={cwd ?? undefined}
            isZh={isZh}
            autoFocus={open}
          />
        ) : null}
      </div>
    </div>
  );
}
