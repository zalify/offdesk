import React from "react";
import { CornerDownLeft, Loader2, Pin } from "lucide-react";
import { cn } from "@/lib/cn";
import {
  looksLikeRemotePathQuery,
  type PinnedFolderItem,
  type PrecisionFileNode,
} from "@/lib/precisionFilesHelpers";
import { NavRow, SearchInput } from "@/components/odk-ui";
import { PrecisionFileTreeList } from "./PrecisionFileTreeRow.web";

export interface PrecisionFileSidebarProps {
  isInline: boolean;
  isZh: boolean;
  filterQuery: string;
  filterPlaceholder: string;
  onFilterChange: (value: string) => void;
  onSubmitPathQuery?: (query: string) => void;
  resolvingPath?: boolean;
  pinnedFolders: readonly PinnedFolderItem[];
  machineId: string;
  currentPath: string;
  showHidden: boolean;
  liveMode: boolean;
  isRootLoading: boolean;
  filteredRootEntries: readonly PrecisionFileNode[];
  expandedDirs: Record<string, boolean>;
  selectedFilePath?: string | null;
  dirCache: Record<string, PrecisionFileNode[]>;
  loadingDirs: Record<string, boolean>;
  onNavigateDir: (nextPath: string, nextMachineId?: string) => void;
  onToggleDir: (node: PrecisionFileNode) => void;
  onSelectFile: (node: PrecisionFileNode) => void;
  onReferenceInChat?: (filePath: string, machineId: string) => void;
  onTrashNode: (node: PrecisionFileNode) => void;
}

export function PrecisionFileSidebar({
  isInline,
  isZh,
  filterQuery,
  filterPlaceholder,
  onFilterChange,
  onSubmitPathQuery,
  resolvingPath = false,
  pinnedFolders,
  machineId,
  currentPath,
  showHidden,
  liveMode,
  isRootLoading,
  filteredRootEntries,
  expandedDirs,
  selectedFilePath,
  dirCache,
  loadingDirs,
  onNavigateDir,
  onToggleDir,
  onSelectFile,
  onReferenceInChat,
  onTrashNode,
}: PrecisionFileSidebarProps) {
  return (
    <div
      data-testid={
        isInline ? "precision-files-inline-tree" : "precision-files-tree"
      }
      className={cn(
        "flex min-h-0 shrink-0 flex-col border-r border-border-outline bg-sidebar",
        isInline ? "w-[224px]" : "w-[272px]",
      )}
    >
      {/* Search filter / direct path jump */}
      <div className="shrink-0 border-b border-border-outline p-2">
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
          data-testid="precision-files-search-input"
        />
        {onSubmitPathQuery && looksLikeRemotePathQuery(filterQuery) ? (
          <NavRow
            tone="accent"
            density="compact"
            onClick={() => onSubmitPathQuery(filterQuery)}
            disabled={resolvingPath}
            data-testid="precision-files-open-path-btn"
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

      {/* Real pinned project shortcuts */}
      {pinnedFolders.length > 0 ? (
        <div className="shrink-0 border-b border-border-outline px-2 py-2">
          <div className="mb-1 px-1.5 text-[10.5px] font-medium text-foreground-muted">
            {isZh ? "项目目录" : "Project Folders"}
          </div>
          <div className="flex flex-col gap-0.5">
            {pinnedFolders.map((pin) => {
              const active =
                pin.machineId === machineId && currentPath === pin.path;
              return (
                <NavRow
                  key={pin.id}
                  active={active}
                  density="compact"
                  onClick={() => onNavigateDir(pin.path, pin.machineId)}
                  title={pin.path}
                  leading={<Pin size={11} className="shrink-0 opacity-70" />}
                  className="min-h-0 rounded-md px-2 py-1 text-xs"
                >
                  <span className="min-w-0 flex-1 truncate">{pin.label}</span>
                </NavRow>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Directory tree */}
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        {isRootLoading && filteredRootEntries.length === 0 ? (
          <div className="flex items-center justify-center gap-2 p-6 text-xs text-foreground-muted">
            <Loader2 size={14} className="animate-spin" />
            <span>{isZh ? "读取目录…" : "Loading…"}</span>
          </div>
        ) : filteredRootEntries.length === 0 ? (
          <div className="p-6 text-center text-xs text-foreground-muted">
            {filterQuery.trim()
              ? isZh
                ? "无匹配文件"
                : "No matching files"
              : isZh
                ? "当前目录为空"
                : "Empty directory"}
          </div>
        ) : (
          <PrecisionFileTreeList
            nodes={filteredRootEntries}
            depth={0}
            machineId={machineId}
            showHidden={showHidden}
            liveMode={liveMode}
            isZh={isZh}
            expandedDirs={expandedDirs}
            selectedFilePath={selectedFilePath}
            dirCache={dirCache}
            loadingDirs={loadingDirs}
            onToggleDir={onToggleDir}
            onNavigateDir={(p) => onNavigateDir(p)}
            onSelectFile={onSelectFile}
            onReferenceInChat={onReferenceInChat}
            onTrashNode={onTrashNode}
          />
        )}
      </div>
    </div>
  );
}
