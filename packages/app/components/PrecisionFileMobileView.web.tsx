import React from "react";
import {
  ArrowUp,
  ChevronRight,
  CornerDownLeft,
  Eye,
  EyeOff,
  FileCode2,
  FileText,
  Folder,
  FolderPlus,
  Loader2,
  Pin,
  RefreshCw,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/cn";
import {
  gitBadgeClass,
  isMarkdownNode,
  looksLikeRemotePathQuery,
  type BreadcrumbSegment,
  type FilesMachineOption,
  type PinnedFolderItem,
  type PrecisionFileNode,
} from "@/lib/precisionFilesHelpers";
import {
  ActionChip,
  Button,
  IconButton,
  NavRow,
  SearchInput,
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";
import { PrecisionFilePreviewPanel } from "./PrecisionFilePreviewPanel.web";

export interface PrecisionFileMobileViewProps {
  className?: string;
  isZh: boolean;
  liveMode: boolean;
  machines: readonly FilesMachineOption[];
  machineId: string;
  currentPath: string;
  pinnedFolders: readonly PinnedFolderItem[];
  parentPath: string | null;
  breadcrumbs: readonly BreadcrumbSegment[];
  filterQuery: string;
  filterPlaceholder: string;
  showHidden: boolean;
  busyAction: boolean;
  isRootLoading: boolean;
  filteredRootEntries: readonly PrecisionFileNode[];
  selectedFile: PrecisionFileNode | null;
  mobilePreviewOpen: boolean;
  hiddenUploadInput: React.ReactNode;
  createFolderBar: React.ReactNode;
  statusBanners: React.ReactNode;
  onNavigateDir: (nextPath: string, nextMachineId?: string) => void;
  onSelectFile: (node: PrecisionFileNode) => void;
  onCloseMobilePreview: () => void;
  onToggleHidden: () => void;
  onToggleCreateFolder: () => void;
  onTriggerUpload: () => void;
  onRefresh: () => void;
  onFilterChange: (value: string) => void;
  onSubmitPathQuery?: (query: string) => void;
  resolvingPath?: boolean;
  onReferenceInChat?: (filePath: string, machineId: string) => void;
}

export function PrecisionFileMobileView({
  className,
  isZh,
  liveMode,
  machines,
  machineId,
  currentPath,
  pinnedFolders,
  parentPath,
  breadcrumbs,
  filterQuery,
  filterPlaceholder,
  showHidden,
  busyAction,
  isRootLoading,
  filteredRootEntries,
  selectedFile,
  mobilePreviewOpen,
  hiddenUploadInput,
  createFolderBar,
  statusBanners,
  onNavigateDir,
  onSelectFile,
  onCloseMobilePreview,
  onToggleHidden,
  onToggleCreateFolder,
  onTriggerUpload,
  onRefresh,
  onFilterChange,
  onSubmitPathQuery,
  resolvingPath = false,
  onReferenceInChat,
}: PrecisionFileMobileViewProps) {
  if (mobilePreviewOpen && selectedFile) {
    return (
      <section
        data-testid="precision-files-mobile"
        className={cn(
          "flex h-full min-h-0 flex-col bg-surface text-foreground",
          className,
        )}
      >
        {hiddenUploadInput}
        <PrecisionFilePreviewPanel
          selectedFile={selectedFile}
          liveMode={liveMode}
          machineId={machineId}
          currentPath={currentPath}
          isZh={isZh}
          onBackToTree={onCloseMobilePreview}
          onReferenceInChat={onReferenceInChat}
        />
      </section>
    );
  }

  return (
    <section
      data-testid="precision-files-mobile"
      className={cn(
        "flex h-full min-h-0 flex-col bg-background text-foreground",
        className,
      )}
    >
      {hiddenUploadInput}

      {/* Machine chips + toolbar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
          {machines.map((m) => {
            const active = m.id === machineId;
            return (
              <ActionChip
                key={m.id}
                active={active}
                onClick={() => onNavigateDir("~", m.id)}
                className={cn(
                  "h-7 shrink-0 px-2.5",
                  !active &&
                    "border-transparent bg-transparent text-foreground-muted",
                )}
              >
                <StatusDot tone={m.online ? "online" : "offline"} size="xs" />
                <span>{m.label}</span>
              </ActionChip>
            );
          })}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={onToggleHidden}
            title={isZh ? "显示/隐藏点文件" : "Toggle hidden files"}
          >
            {showHidden ? <Eye size={14} /> : <EyeOff size={14} />}
          </Button>
          {liveMode ? (
            <>
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={onToggleCreateFolder}
                title={isZh ? "新建文件夹" : "New folder"}
              >
                <FolderPlus size={14} />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                disabled={busyAction}
                onClick={onTriggerUpload}
                title={isZh ? "上传文件" : "Upload file"}
              >
                <Upload size={14} />
              </Button>
            </>
          ) : null}
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={onRefresh}
            title={isZh ? "刷新" : "Refresh"}
          >
            <RefreshCw
              size={14}
              className={isRootLoading ? "animate-spin" : undefined}
            />
          </Button>
        </div>
      </div>

      {/* Pinned project shortcuts */}
      {pinnedFolders.length > 0 ? (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline bg-background px-3 py-1.5">
          {pinnedFolders.map((pin) => {
            const active =
              pin.machineId === machineId && currentPath === pin.path;
            return (
              <ActionChip
                key={pin.id}
                active={active}
                onClick={() => onNavigateDir(pin.path, pin.machineId)}
                className={cn(
                  "h-6 shrink-0 gap-1 rounded-md px-2 text-[11px]",
                  !active &&
                    "border-transparent bg-surface/50 text-foreground-muted",
                )}
              >
                <Pin size={10} />
                <span>{pin.label}</span>
              </ActionChip>
            );
          })}
        </div>
      ) : null}

      {/* Breadcrumb bar */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border-outline bg-background px-3 py-1.5 font-mono text-[11.5px] text-foreground-muted">
        {parentPath ? (
          <IconButton
            variant="outline"
            size="icon-xs"
            onClick={() => onNavigateDir(parentPath)}
            className="mr-1 h-6 w-6 shrink-0"
            aria-label={isZh ? "上一级目录" : "Parent folder"}
          >
            <ArrowUp size={12} />
          </IconButton>
        ) : null}
        {breadcrumbs.map((seg, idx) => (
          <React.Fragment key={seg.path}>
            {idx > 0 && seg.label !== "/" ? (
              <span className="opacity-50">/</span>
            ) : null}
            <UnstyledAction
              onClick={() => onNavigateDir(seg.path)}
              className={cn(
                "shrink-0 rounded px-1 py-0.5 font-mono text-[11.5px]",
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

      {/* Search input / direct path jump */}
      <div className="shrink-0 border-b border-border-outline bg-sidebar px-3 py-2">
        <SearchInput
          value={filterQuery}
          onChange={(e) => onFilterChange(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.nativeEvent.isComposing &&
              looksLikeRemotePathQuery(filterQuery)
            ) {
              e.preventDefault();
              onSubmitPathQuery?.(filterQuery);
            }
          }}
          placeholder={filterPlaceholder}
          data-testid="precision-files-mobile-search-input"
        />
        {onSubmitPathQuery && looksLikeRemotePathQuery(filterQuery) ? (
          <NavRow
            tone="accent"
            density="compact"
            onClick={() => onSubmitPathQuery(filterQuery)}
            disabled={resolvingPath}
            data-testid="precision-files-mobile-open-path-btn"
            leading={
              resolvingPath ? (
                <Loader2 size={12} className="shrink-0 animate-spin" />
              ) : (
                <CornerDownLeft size={12} className="shrink-0" />
              )
            }
            className="mt-1.5"
          >
            <span className="min-w-0 flex-1 truncate font-mono text-[11px]">
              {resolvingPath
                ? isZh
                  ? "正在定位路径…"
                  : "Locating path…"
                : isZh
                  ? `打开路径：${filterQuery.trim()}`
                  : `Open: ${filterQuery.trim()}`}
            </span>
          </NavRow>
        ) : null}
      </div>

      {createFolderBar}
      {statusBanners}

      {/* Entries list */}
      <div className="min-h-0 flex-1 overflow-y-auto bg-surface">
        {isRootLoading && filteredRootEntries.length === 0 ? (
          <div className="flex items-center justify-center gap-2 p-8 text-xs text-foreground-muted">
            <Loader2 size={15} className="animate-spin" />
            <span>{isZh ? "正在读取目录…" : "Loading directory…"}</span>
          </div>
        ) : filteredRootEntries.length === 0 ? (
          <div className="p-8 text-center text-xs text-foreground-muted">
            {isZh ? "当前目录为空" : "Directory is empty"}
          </div>
        ) : (
          filteredRootEntries.map((node) => {
            const isDir = node.kind === "dir";
            return (
              <NavRow
                key={node.id}
                density="comfortable"
                onClick={() =>
                  isDir ? onNavigateDir(node.path) : onSelectFile(node)
                }
                className="min-h-[44px] gap-2.5 rounded-none border-0 border-b border-border-outline/60 px-3.5 py-2 text-[13.5px] text-foreground active:bg-surface-hover/60"
              >
                {isDir ? (
                  <Folder
                    size={16}
                    strokeWidth={1.75}
                    className="shrink-0 text-brand"
                  />
                ) : isMarkdownNode(node) ? (
                  <FileText
                    size={16}
                    strokeWidth={1.75}
                    className="shrink-0 text-foreground-muted"
                  />
                ) : (
                  <FileCode2
                    size={16}
                    strokeWidth={1.75}
                    className="shrink-0 text-foreground-muted"
                  />
                )}
                <span className="min-w-0 flex-1 truncate">{node.name}</span>
                {node.sizeLabel && !isDir ? (
                  <span className="shrink-0 font-mono text-[11px] text-foreground-muted">
                    {node.sizeLabel}
                  </span>
                ) : null}
                {node.gitStatus ? (
                  <span
                    className={cn(
                      "shrink-0 font-mono text-[11px] font-semibold",
                      gitBadgeClass(node.gitStatus),
                    )}
                  >
                    {node.gitStatus}
                  </span>
                ) : null}
                {isDir ? (
                  <ChevronRight
                    size={14}
                    className="shrink-0 text-foreground-muted"
                  />
                ) : null}
              </NavRow>
            );
          })
        )}
      </div>
    </section>
  );
}
