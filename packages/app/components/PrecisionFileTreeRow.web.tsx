import React from "react";
import {
  AtSign,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  Loader2,
  Trash2,
} from "lucide-react";
import { cn } from "@/lib/cn";
import {
  cacheKeyOf,
  gitBadgeClass,
  isMarkdownNode,
  type PrecisionFileNode,
} from "@/lib/precisionFilesHelpers";
import { IconButton, UnstyledAction } from "@/components/odk-ui";

export interface PrecisionFileTreeListProps {
  nodes: readonly PrecisionFileNode[];
  depth?: number;
  machineId: string;
  showHidden: boolean;
  liveMode: boolean;
  isZh: boolean;
  expandedDirs: Record<string, boolean>;
  selectedFilePath?: string | null;
  dirCache: Record<string, PrecisionFileNode[]>;
  loadingDirs: Record<string, boolean>;
  onToggleDir: (node: PrecisionFileNode) => void;
  onNavigateDir: (path: string) => void;
  onSelectFile: (node: PrecisionFileNode) => void;
  onReferenceInChat?: (filePath: string, machineId: string) => void;
  onTrashNode: (node: PrecisionFileNode) => void;
}

export function PrecisionFileTreeList({
  nodes,
  depth = 0,
  machineId,
  showHidden,
  liveMode,
  isZh,
  expandedDirs,
  selectedFilePath,
  dirCache,
  loadingDirs,
  onToggleDir,
  onNavigateDir,
  onSelectFile,
  onReferenceInChat,
  onTrashNode,
}: PrecisionFileTreeListProps) {
  return (
    <>
      {nodes.map((node) => {
        const isDir = node.kind === "dir";
        const isExpanded = Boolean(expandedDirs[node.path]);
        const isSelected = !isDir && selectedFilePath === node.path;
        const childKey = cacheKeyOf(machineId, showHidden, node.path);
        const children = liveMode
          ? (dirCache[childKey] ?? [])
          : (node.children ?? []);
        const isChildLoading = liveMode && Boolean(loadingDirs[childKey]);

        return (
          <div key={node.id}>
            <div
              className={cn(
                "group/row flex items-center gap-1 rounded-md pr-1 transition-colors",
                isSelected
                  ? "bg-surface text-foreground shadow-xs ring-1 ring-border-outline"
                  : "text-foreground-secondary hover:bg-surface-hover/60 hover:text-foreground",
              )}
            >
              <UnstyledAction
                onClick={() =>
                  isDir ? onToggleDir(node) : onSelectFile(node)
                }
                onDoubleClick={() => {
                  if (isDir) onNavigateDir(node.path);
                }}
                style={{ paddingLeft: 8 + depth * 14 }}
                className={cn(
                  "flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pr-1 text-left text-[12.5px]",
                  isSelected ? "font-medium text-foreground" : "text-inherit",
                )}
                title={node.path}
              >
                {isDir ? (
                  <>
                    {isChildLoading ? (
                      <Loader2
                        size={12}
                        className="shrink-0 animate-spin text-foreground-muted"
                      />
                    ) : isExpanded ? (
                      <ChevronDown
                        size={12}
                        className="shrink-0 text-foreground-muted"
                      />
                    ) : (
                      <ChevronRight
                        size={12}
                        className="shrink-0 text-foreground-muted"
                      />
                    )}
                    {isExpanded ? (
                      <FolderOpen
                        size={14}
                        strokeWidth={1.75}
                        className="shrink-0 text-brand"
                      />
                    ) : (
                      <Folder
                        size={14}
                        strokeWidth={1.75}
                        className="shrink-0 text-foreground-muted"
                      />
                    )}
                  </>
                ) : (
                  <>
                    <span className="w-3 shrink-0" />
                    {isMarkdownNode(node) ? (
                      <FileText
                        size={14}
                        strokeWidth={1.75}
                        className="shrink-0 text-foreground-muted"
                      />
                    ) : (
                      <FileCode2
                        size={14}
                        strokeWidth={1.75}
                        className="shrink-0 text-foreground-muted"
                      />
                    )}
                  </>
                )}

                <span className="min-w-0 flex-1 truncate">{node.name}</span>

                {node.sizeLabel && !isDir ? (
                  <span className="hidden shrink-0 font-mono text-[10.5px] text-foreground-muted sm:inline">
                    {node.sizeLabel}
                  </span>
                ) : null}

                {node.gitStatus ? (
                  <span
                    title={`Git ${node.gitStatus}`}
                    className={cn(
                      "shrink-0 font-mono text-[10.5px] font-semibold",
                      gitBadgeClass(node.gitStatus),
                    )}
                  >
                    {node.gitStatus}
                  </span>
                ) : null}
              </UnstyledAction>

              {/* Hover quick actions */}
              <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100">
                {!isDir && onReferenceInChat ? (
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    aria-label={isZh ? "在对话中引用" : "Cite in chat"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onReferenceInChat(node.path, machineId);
                    }}
                    title={isZh ? "在对话中引用" : "Cite in chat"}
                    className="h-5 w-5 text-foreground-muted hover:bg-surface hover:text-foreground"
                  >
                    <AtSign size={12} />
                  </IconButton>
                ) : null}
                {liveMode ? (
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    aria-label={isZh ? "移至废纸篓" : "Move to trash"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onTrashNode(node);
                    }}
                    title={isZh ? "移至废纸篓" : "Move to trash"}
                    className="h-5 w-5 text-foreground-muted hover:bg-surface hover:text-danger"
                  >
                    <Trash2 size={12} />
                  </IconButton>
                ) : null}
              </div>
            </div>

            {isDir && isExpanded ? (
              children.length > 0 ? (
                <div>
                  <PrecisionFileTreeList
                    nodes={children}
                    depth={depth + 1}
                    machineId={machineId}
                    showHidden={showHidden}
                    liveMode={liveMode}
                    isZh={isZh}
                    expandedDirs={expandedDirs}
                    selectedFilePath={selectedFilePath}
                    dirCache={dirCache}
                    loadingDirs={loadingDirs}
                    onToggleDir={onToggleDir}
                    onNavigateDir={onNavigateDir}
                    onSelectFile={onSelectFile}
                    onReferenceInChat={onReferenceInChat}
                    onTrashNode={onTrashNode}
                  />
                </div>
              ) : !isChildLoading ? (
                <div
                  style={{ paddingLeft: 24 + (depth + 1) * 14 }}
                  className="py-1 font-sans text-[11px] text-foreground-muted"
                >
                  {isZh ? "空文件夹" : "Empty folder"}
                </div>
              ) : null
            ) : null}
          </div>
        );
      })}
    </>
  );
}
