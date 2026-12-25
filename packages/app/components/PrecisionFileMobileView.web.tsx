import React, { useEffect, useRef, useState } from "react";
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
  MessageSquarePlus,
  RefreshCw,
  Search,
  SquareTerminal,
  Upload,
} from "lucide-react";
import { cn } from "@/lib/cn";
import {
  gitBadgeClass,
  isMarkdownNode,
  looksLikeRemotePathQuery,
  type BreadcrumbSegment,
  type FilesMachineOption,
  type PrecisionFileNode,
} from "@/lib/precisionFilesHelpers";
import {
  DetailBar,
  DetailBarAction,
  DetailBarMenu,
  DetailMessage,
  DetailStep,
  DetailTitle,
  IconButton,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  NavRow,
  SearchInput,
  UnstyledAction,
} from "@/components/odk-ui";
import { PrecisionFilePreviewPanel } from "./PrecisionFilePreviewPanel.web";

export interface PrecisionFileMobileViewProps {
  className?: string;
  isZh: boolean;
  liveMode: boolean;
  /** More than one: which computer it shows can be changed in ⋯. */
  machines: readonly FilesMachineOption[];
  machineId: string;
  currentPath: string;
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
  /** Back to the folder this one was opened from; without it, back leaves the files. */
  onStepBack?: () => void;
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
  onStartAgentHere?: (dirPath: string, machineId: string) => void;
  onOpenTerminalHere?: (dirPath: string, machineId: string) => void;
}

/** One folder at a time, and a file over it, where there is no room for a tree beside the file. */
export function PrecisionFileMobileView({
  className,
  isZh,
  liveMode,
  machines,
  machineId,
  currentPath,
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
  onStepBack,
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
  onStartAgentHere,
  onOpenTerminalHere,
}: PrecisionFileMobileViewProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  // The end of the path is what says where you are
  const crumbsRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = crumbsRef.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [currentPath, mobilePreviewOpen]);

  if (mobilePreviewOpen && selectedFile) {
    return (
      <section
        data-testid="precision-files-mobile"
        className={cn("flex h-full min-h-0 flex-col bg-surface text-foreground", className)}
      >
        {hiddenUploadInput}
        <PrecisionFilePreviewPanel
          selectedFile={selectedFile}
          liveMode={liveMode}
          machineId={machineId}
          currentPath={currentPath}
          isZh={isZh}
          asPage
          onBackToTree={onCloseMobilePreview}
          onReferenceInChat={onReferenceInChat}
        />
      </section>
    );
  }

  const here = breadcrumbs[breadcrumbs.length - 1]?.label ?? currentPath;
  const bar = (
    <DetailBar
      actions={
        <>
          <DetailBarAction
            label={filterPlaceholder}
            active={searchOpen}
            aria-pressed={searchOpen}
            data-testid="files-mobile-search-toggle"
            onClick={() => {
              if (searchOpen) onFilterChange("");
              setSearchOpen((v) => !v);
            }}
          >
            <Search />
          </DetailBarAction>
          {liveMode ? (
            <DetailBarAction
              label={isZh ? "上传文件到这个文件夹" : "Upload to this folder"}
              disabled={busyAction}
              onClick={onTriggerUpload}
            >
              <Upload />
            </DetailBarAction>
          ) : null}
        </>
      }
      menu={
        <DetailBarMenu testId="files-mobile-more">
          {onOpenTerminalHere ? (
            <MenuItem
              data-testid="files-mobile-terminal-here"
              onClick={() => onOpenTerminalHere(currentPath, machineId)}
            >
              <SquareTerminal />
              <span>{isZh ? "在此开终端" : "Terminal here"}</span>
            </MenuItem>
          ) : null}
          {onStartAgentHere ? (
            <MenuItem onClick={() => onStartAgentHere(currentPath, machineId)}>
              <MessageSquarePlus />
              <span>{isZh ? "在此对话" : "Chat here"}</span>
            </MenuItem>
          ) : null}
          {liveMode ? (
            <MenuItem onClick={onToggleCreateFolder}>
              <FolderPlus />
              <span>{isZh ? "新建文件夹" : "New folder"}</span>
            </MenuItem>
          ) : null}
          <MenuItem onClick={onToggleHidden}>
            {showHidden ? <EyeOff /> : <Eye />}
            <span>
              {showHidden
                ? isZh
                  ? "不显示隐藏文件"
                  : "Hide hidden files"
                : isZh
                  ? "显示隐藏文件"
                  : "Show hidden files"}
            </span>
          </MenuItem>
          <MenuItem onClick={onRefresh}>
            <RefreshCw className={isRootLoading ? "animate-spin" : undefined} />
            <span>{isZh ? "刷新" : "Refresh"}</span>
          </MenuItem>
          {machines.length > 1 ? (
            <>
              <MenuSeparator />
              <MenuGroup>
                <MenuGroupLabel>{isZh ? "电脑" : "Computer"}</MenuGroupLabel>
                <MenuRadioGroup
                  value={machineId}
                  onValueChange={(id) => {
                    if (id !== machineId) onNavigateDir("~", String(id));
                  }}
                >
                  {machines.map((m) => (
                    <MenuRadioItem key={m.id} value={m.id} closeOnClick>
                      {m.label}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
              </MenuGroup>
            </>
          ) : null}
        </DetailBarMenu>
      }
    >
      <DetailTitle value={here === "~" ? (isZh ? "主目录" : "Home") : here} testId="files-here" />
    </DetailBar>
  );

  return (
    <section
      data-testid="precision-files-mobile"
      className={cn("flex h-full min-h-0 flex-col bg-surface text-foreground", className)}
    >
      {hiddenUploadInput}
      {onStepBack ? <DetailStep onBack={onStepBack}>{bar}</DetailStep> : bar}

      {/* Where this folder is; every part of the path opens */}
      <div className="flex shrink-0 items-center gap-1 border-b border-border px-2 py-1">
        <IconButton
          variant="ghost"
          size="icon-sm"
          disabled={!parentPath}
          onClick={() => parentPath && onNavigateDir(parentPath)}
          className="shrink-0"
          aria-label={isZh ? "上一级文件夹" : "Parent folder"}
        >
          <ArrowUp />
        </IconButton>
        <div
          ref={crumbsRef}
          data-testid="files-mobile-breadcrumbs"
          className="scrollbar-hidden flex min-w-0 flex-1 items-center overflow-x-auto overflow-y-hidden font-mono text-xs text-muted-foreground"
        >
          {breadcrumbs.map((seg, idx) => (
            <React.Fragment key={seg.path}>
              {idx > 0 && breadcrumbs[idx - 1]?.label !== "/" ? (
                <span className="shrink-0 opacity-50">/</span>
              ) : null}
              <UnstyledAction
                onClick={() => onNavigateDir(seg.path)}
                className={cn(
                  "shrink-0 rounded-md px-1 py-2",
                  idx === breadcrumbs.length - 1 && "font-semibold text-foreground",
                )}
              >
                {seg.label}
              </UnstyledAction>
            </React.Fragment>
          ))}
        </div>
      </div>

      {searchOpen ? (
        <div className="shrink-0 border-b border-border px-3.5 py-2">
          <SearchInput
            autoFocus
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
                    ? "正在找这个路径…"
                    : "Locating path…"
                  : isZh
                    ? `打开 ${filterQuery.trim()}`
                    : `Open ${filterQuery.trim()}`}
              </span>
            </NavRow>
          ) : null}
        </div>
      ) : null}

      {createFolderBar}
      {statusBanners}

      {isRootLoading && filteredRootEntries.length === 0 ? (
        <DetailMessage loading />
      ) : filteredRootEntries.length === 0 ? (
        <DetailMessage>
          {filterQuery.trim()
            ? isZh
              ? "没有找到匹配的文件"
              : "No matching files"
            : isZh
              ? "这个文件夹是空的"
              : "This folder is empty"}
        </DetailMessage>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-contain py-1">
          {filteredRootEntries.map((node) => {
            const isDir = node.kind === "dir";
            const Icon = isDir ? Folder : isMarkdownNode(node) ? FileText : FileCode2;
            return (
              <NavRow
                key={node.id}
                density="comfortable"
                data-testid={`files-entry-${node.name}`}
                onClick={() => (isDir ? onNavigateDir(node.path) : onSelectFile(node))}
                className="min-h-12 shrink-0 gap-3 rounded-none border-0 px-4 py-2 text-[15px] text-foreground"
              >
                <Icon
                  size={19}
                  strokeWidth={1.7}
                  className={cn("shrink-0", isDir ? "text-brand" : "text-muted-foreground")}
                />
                <span className="min-w-0 flex-1 truncate">{node.name}</span>
                {node.sizeLabel && !isDir ? (
                  <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
                    {node.sizeLabel}
                  </span>
                ) : null}
                {node.gitStatus ? (
                  <span
                    className={cn(
                      "shrink-0 font-mono text-xs font-semibold",
                      gitBadgeClass(node.gitStatus),
                    )}
                  >
                    {node.gitStatus}
                  </span>
                ) : null}
                {isDir ? (
                  <ChevronRight
                    size={16}
                    className="-mr-1 shrink-0 text-muted-foreground opacity-60"
                  />
                ) : null}
              </NavRow>
            );
          })}
        </div>
      )}
    </section>
  );
}
