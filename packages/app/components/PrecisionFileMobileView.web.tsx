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
  Laptop,
  Loader2,
  MoreHorizontal,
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
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  NavRow,
  SearchInput,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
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

      {/* Machine Select switcher + streamlined toolbar */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background-secondary px-3">
        {machines.length > 0 ? (
          <div className="min-w-0 shrink-0">
            <Select
              value={machineId}
              items={Object.fromEntries(machines.map((m) => [m.id, m.label]))}
              onValueChange={(val) => {
                if (typeof val === "string" && val && val !== machineId) {
                  onNavigateDir("~", val);
                }
              }}
            >
              <SelectTrigger
                size="sm"
                data-testid="files-mobile-machine-select"
                aria-label={isZh ? "切换设备" : "Switch machine"}
                className="h-8 w-auto min-w-0 max-w-[180px] gap-1.5 bg-surface px-2.5 text-xs font-medium"
              >
                <Laptop
                  size={12.5}
                  strokeWidth={1.85}
                  className="shrink-0 text-foreground-muted"
                />
                <StatusDot
                  tone={
                    machines.find((m) => m.id === machineId)?.online
                      ? "online"
                      : "offline"
                  }
                  size="xs"
                />
                <span className="min-w-0 truncate">
                  <SelectValue>
                    {machines.find((m) => m.id === machineId)?.label ??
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
        ) : (
          <div />
        )}
        <div className="flex shrink-0 items-center gap-1">
          {liveMode ? (
            <IconButton
              variant="outline"
              size="icon-sm"
              disabled={busyAction}
              onClick={onTriggerUpload}
              aria-label={isZh ? "上传文件" : "Upload file"}
              title={isZh ? "上传文件" : "Upload file"}
            >
              <Upload size={14} />
            </IconButton>
          ) : null}
          <Menu>
            <MenuTrigger
              aria-label={isZh ? "更多文件操作" : "More file actions"}
              className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-foreground-muted transition-colors hover:bg-surface hover:text-foreground"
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

      {/* Pinned project shortcuts */}
      {pinnedFolders.length > 0 ? (
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden border-b border-border-outline bg-background px-3 py-1.5">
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
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto overflow-y-hidden border-b border-border-outline bg-background px-3 py-1.5 font-mono text-[11.5px] text-foreground-muted">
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
