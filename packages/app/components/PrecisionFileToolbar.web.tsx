import React from "react";
import {
  ArrowUp,
  Eye,
  EyeOff,
  FolderPlus,
  Home,
  Laptop,
  MoreHorizontal,
  RefreshCw,
  Sparkles,
  SquareTerminal,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/cn";
import type {
  BreadcrumbSegment,
  FilesMachineOption,
} from "@/lib/precisionFilesHelpers";
import {
  Button,
  IconButton,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";

export interface PrecisionFileToolbarProps {
  isInline: boolean;
  isZh: boolean;
  liveMode: boolean;
  machines: readonly FilesMachineOption[];
  machineId: string;
  activeMachine: FilesMachineOption | null;
  currentPath: string;
  parentPath: string | null;
  breadcrumbs: readonly BreadcrumbSegment[];
  showHidden: boolean;
  busyAction: boolean;
  isRootLoading: boolean;
  onNavigateDir: (nextPath: string, nextMachineId?: string) => void;
  onStartAgentHere?: (dirPath: string, machineId: string) => void;
  onOpenTerminalHere?: (dirPath: string, machineId: string) => void;
  onToggleCreateFolder: () => void;
  onTriggerUpload: () => void;
  onToggleHidden: () => void;
  onRefresh: () => void;
}

export function PrecisionFileToolbar({
  isInline,
  isZh,
  liveMode,
  machines,
  machineId,
  activeMachine,
  currentPath,
  parentPath,
  breadcrumbs,
  showHidden,
  busyAction,
  isRootLoading,
  onNavigateDir,
  onStartAgentHere,
  onOpenTerminalHere,
  onToggleCreateFolder,
  onTriggerUpload,
  onToggleHidden,
  onRefresh,
}: PrecisionFileToolbarProps) {
  const machineItems: Record<string, string> = {};
  for (const m of machines) {
    machineItems[m.id] = m.label;
  }

  return (
    <div
      data-testid="files-toolbar"
      className={cn(
        "flex shrink-0 items-center justify-between gap-2.5",
        isInline
          ? "h-11 border-b border-border-outline bg-background px-3"
          : "h-12 bg-background-secondary px-3 sm:px-4",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
        {/* Compact Select machine switcher */}
        {machines.length > 0 ? (
          <div className="shrink-0">
            <Select
              value={machineId}
              items={machineItems}
              onValueChange={(val) => {
                if (typeof val === "string" && val && val !== machineId) {
                  onNavigateDir("~", val);
                }
              }}
            >
              <SelectTrigger
                size="sm"
                data-testid="files-machine-select"
                aria-label={isZh ? "切换设备" : "Switch machine"}
                className="h-8 w-auto min-w-0 max-w-[168px] gap-1.5 bg-surface px-2.5 text-xs font-medium"
              >
                <Laptop
                  size={12.5}
                  strokeWidth={1.85}
                  className="shrink-0 text-foreground-muted"
                />
                <StatusDot
                  tone={activeMachine?.online ? "online" : "offline"}
                  size="xs"
                />
                <span className="min-w-0 truncate">
                  <SelectValue>
                    {activeMachine?.label ??
                      (isZh ? "选择设备" : "Select machine")}
                  </SelectValue>
                </span>
              </SelectTrigger>
              <SelectPopup>
                {machines.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    <span className="inline-flex min-w-0 items-center gap-2">
                      <StatusDot
                        tone={m.online ? "online" : "offline"}
                        size="xs"
                      />
                      <span className="truncate">{m.label}</span>
                    </span>
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </div>
        ) : null}

        <span
          aria-hidden="true"
          className="h-4 w-px shrink-0 bg-border-outline/80"
        />

        {/* Spacious Up + Breadcrumbs */}
        <div
          data-testid="files-breadcrumbs"
          className="scrollbar-hidden flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto overflow-y-hidden font-mono text-[12px] text-foreground-muted"
        >
          <IconButton
            variant="ghost"
            size="icon-xs"
            onClick={() => onNavigateDir("~")}
            aria-label={isZh ? "主目录 (~)" : "Home (~)"}
            title={isZh ? "主目录 (~)" : "Home (~)"}
            className="h-6 w-6 shrink-0 text-foreground-muted hover:bg-surface hover:text-foreground"
          >
            <Home size={13} />
          </IconButton>
          {parentPath ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              onClick={() => onNavigateDir(parentPath)}
              aria-label={isZh ? "返回上一级" : "Up one level"}
              title={isZh ? "返回上一级" : "Up one level"}
              className="h-6 w-6 shrink-0 text-foreground-muted hover:bg-surface hover:text-foreground"
            >
              <ArrowUp size={13} />
            </IconButton>
          ) : null}
          {breadcrumbs.map((seg, idx) => (
            <React.Fragment key={seg.path}>
              {idx > 0 && seg.label !== "/" ? (
                <span className="shrink-0 px-0.5 opacity-45">/</span>
              ) : null}
              <UnstyledAction
                onClick={() => onNavigateDir(seg.path)}
                className={cn(
                  "shrink-0 rounded px-1.5 py-0.5 font-mono text-[12px] transition-colors hover:bg-surface hover:text-foreground",
                  idx === breadcrumbs.length - 1
                    ? "font-semibold text-foreground"
                    : "text-foreground-muted",
                )}
              >
                {seg.label}
              </UnstyledAction>
            </React.Fragment>
          ))}
        </div>
      </div>

      {/* Streamlined right actions: primary CTA + quick upload + clean overflow menu */}
      <div className="flex shrink-0 items-center gap-1.5">
        {onOpenTerminalHere && activeMachine ? (
          <Button
            variant="outline"
            size="xs"
            onClick={() => onOpenTerminalHere(currentPath, activeMachine.id)}
            title={isZh ? "在此目录直接打开终端" : "Open a terminal in this folder"}
            data-testid="files-terminal-here-btn"
            className="h-8 shrink-0 gap-1 px-2.5"
          >
            <SquareTerminal size={12.5} strokeWidth={1.85} />
            {!isInline ? (
              <span>{isZh ? "在此开终端" : "Terminal"}</span>
            ) : null}
          </Button>
        ) : null}

        {onStartAgentHere && activeMachine ? (
          <Button
            variant="outline"
            size="xs"
            onClick={() => onStartAgentHere(currentPath, activeMachine.id)}
            title={isZh ? "在此目录发起新对话" : "New chat in this folder"}
            data-testid="files-chat-here-btn"
            className="h-8 shrink-0 gap-1 px-2.5"
          >
            <Sparkles size={12.5} strokeWidth={1.85} />
            {!isInline ? (
              <span>{isZh ? "在此对话" : "Chat here"}</span>
            ) : null}
          </Button>
        ) : null}

        {liveMode ? (
          <IconButton
            variant="outline"
            size="icon-sm"
            disabled={busyAction}
            onClick={onTriggerUpload}
            aria-label={isZh ? "上传文件到当前目录" : "Upload file"}
            title={isZh ? "上传文件到当前目录" : "Upload file"}
            data-testid="files-toolbar-upload-btn"
          >
            <Upload size={14} strokeWidth={1.8} />
          </IconButton>
        ) : null}

        <Menu>
          <MenuTrigger
            aria-label={isZh ? "更多文件操作" : "More file actions"}
            data-testid="files-toolbar-more-menu"
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-transparent text-foreground-muted transition-colors hover:bg-surface hover:text-foreground"
          >
            <MoreHorizontal size={16} strokeWidth={1.85} />
          </MenuTrigger>
          <MenuPopup align="end">
            {liveMode ? (
              <MenuItem onClick={onToggleCreateFolder}>
                <FolderPlus size={13.5} />
                <span>{isZh ? "新建文件夹" : "New folder"}</span>
              </MenuItem>
            ) : null}
            <MenuItem onClick={onToggleHidden}>
              {showHidden ? <EyeOff size={13.5} /> : <Eye size={13.5} />}
              <span>
                {showHidden
                  ? isZh
                    ? "隐藏以 . 开头的文件"
                    : "Hide dotfiles"
                  : isZh
                    ? "显示隐藏文件"
                    : "Show hidden files"}
              </span>
            </MenuItem>
            <MenuSeparator />
            <MenuItem onClick={onRefresh}>
              <RefreshCw
                size={13.5}
                className={isRootLoading ? "animate-spin" : undefined}
              />
              <span>{isZh ? "刷新目录" : "Refresh"}</span>
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
    </div>
  );
}
