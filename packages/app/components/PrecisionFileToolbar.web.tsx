import React from "react";
import {
  ArrowUp,
  Eye,
  EyeOff,
  FolderPlus,
  Home,
  Laptop,
  RefreshCw,
  Sparkles,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/cn";
import type {
  BreadcrumbSegment,
  FilesMachineOption,
} from "@/lib/precisionFilesHelpers";
import {
  ActionChip,
  Button,
  IconButton,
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
  onToggleCreateFolder,
  onTriggerUpload,
  onToggleHidden,
  onRefresh,
}: PrecisionFileToolbarProps) {
  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background px-3">
      <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
        {/* Machine selector */}
        <div className="flex shrink-0 items-center gap-1">
          {machines.map((m) => {
            const active = m.id === machineId;
            return (
              <ActionChip
                key={m.id}
                active={active}
                onClick={() => onNavigateDir("~", m.id)}
                className={cn(
                  "h-7 rounded-md px-2",
                  !active &&
                    "border-transparent bg-transparent text-foreground-muted hover:bg-surface-hover/50",
                )}
              >
                <Laptop size={12} strokeWidth={1.8} />
                <span className="max-w-[120px] truncate">{m.label}</span>
                <StatusDot tone={m.online ? "online" : "offline"} size="xs" />
              </ActionChip>
            );
          })}
        </div>

        <span className="h-4 w-px shrink-0 bg-border-outline" />

        {/* Up + Breadcrumbs */}
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto font-mono text-[11.5px] text-foreground-muted [scrollbar-width:none]">
          <IconButton
            variant="ghost"
            size="icon-xs"
            onClick={() => onNavigateDir("~")}
            aria-label={isZh ? "主目录 (~)" : "Home (~)"}
            title={isZh ? "主目录 (~)" : "Home (~)"}
            className="h-6 w-6 shrink-0 text-foreground-muted hover:bg-surface hover:text-foreground"
          >
            <Home size={12} />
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
              <ArrowUp size={12} />
            </IconButton>
          ) : null}
          {breadcrumbs.map((seg, idx) => (
            <React.Fragment key={seg.path}>
              {idx > 0 && seg.label !== "/" ? (
                <span className="px-0.5 opacity-45">/</span>
              ) : null}
              <UnstyledAction
                onClick={() => onNavigateDir(seg.path)}
                className={cn(
                  "shrink-0 rounded px-1 py-0.5 font-mono text-[11.5px] transition-colors hover:bg-surface hover:text-foreground",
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

      {/* Right toolbar actions */}
      <div className="flex shrink-0 items-center gap-1">
        {onStartAgentHere && activeMachine ? (
          <Button
            variant="outline"
            size="xs"
            onClick={() => onStartAgentHere(currentPath, activeMachine.id)}
            title={isZh ? "在此目录发起新对话" : "New chat in this folder"}
          >
            <Sparkles size={12} strokeWidth={1.8} />
            {!isInline ? (
              <span>{isZh ? "在此对话" : "Chat here"}</span>
            ) : null}
          </Button>
        ) : null}
        {liveMode ? (
          <>
            <Button
              variant="outline"
              size="xs"
              onClick={onToggleCreateFolder}
              title={isZh ? "新建文件夹" : "New folder"}
            >
              <FolderPlus size={12} strokeWidth={1.8} />
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={busyAction}
              onClick={onTriggerUpload}
              title={isZh ? "上传文件到当前目录" : "Upload file"}
            >
              <Upload size={12} strokeWidth={1.8} />
              {!isInline ? <span>{isZh ? "上传" : "Upload"}</span> : null}
            </Button>
          </>
        ) : null}
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={onToggleHidden}
          title={
            showHidden
              ? isZh
                ? "隐藏点文件"
                : "Hide dotfiles"
              : isZh
                ? "显示隐藏文件"
                : "Show dotfiles"
          }
        >
          {showHidden ? <Eye size={13} /> : <EyeOff size={13} />}
        </Button>
        <Button
          variant="ghost"
          size="icon-xs"
          onClick={onRefresh}
          title={isZh ? "刷新目录" : "Refresh"}
        >
          <RefreshCw
            size={13}
            className={isRootLoading ? "animate-spin" : undefined}
          />
        </Button>
      </div>
    </div>
  );
}
