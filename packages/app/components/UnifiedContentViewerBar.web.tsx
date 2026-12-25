import React from "react";
import {
  FileCode2,
  FileSpreadsheet,
  FileText,
  Film,
  Image,
  Maximize2,
  Minimize2,
  Music,
  Sparkles,
  Table2,
  X,
} from "lucide-react";
import { IconButton, UnstyledAction } from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import {
  classifyRemoteFileKind,
  type UnifiedViewerTab,
} from "@/lib/unifiedContentTabs";

export type UnifiedViewerTabIconKind =
  | "image"
  | "video"
  | "audio"
  | "spreadsheet"
  | "document"
  | "code"
  | "table"
  | "sparkles";

export function resolveUnifiedViewerTabIconKind(
  tab: Pick<UnifiedViewerTab, "kind" | "filePath">,
): UnifiedViewerTabIconKind {
  if (tab.kind === "database") return "table";
  if (tab.kind === "open-artifact") return "sparkles";
  if (tab.kind === "draft") return "document";
  const fileKind = classifyRemoteFileKind(tab.filePath ?? "");
  switch (fileKind) {
    case "image":
      return "image";
    case "video":
      return "video";
    case "audio":
      return "audio";
    case "csv":
    case "xlsx":
      return "spreadsheet";
    case "pdf":
    case "docx":
    case "markdown":
      return "document";
    case "html":
    case "code":
    case "binary":
    default:
      return "code";
  }
}

function UnifiedViewerTabIcon({
  kind,
  active,
}: {
  kind: UnifiedViewerTabIconKind;
  active: boolean;
}) {
  const cls = cn(
    "shrink-0",
    active ? "text-brand" : "text-foreground-muted",
  );
  switch (kind) {
    case "image":
      return <Image size={13} strokeWidth={1.8} className={cls} />;
    case "video":
      return <Film size={13} strokeWidth={1.8} className={cls} />;
    case "audio":
      return <Music size={13} strokeWidth={1.8} className={cls} />;
    case "spreadsheet":
      return <FileSpreadsheet size={13} strokeWidth={1.8} className={cls} />;
    case "document":
      return <FileText size={13} strokeWidth={1.8} className={cls} />;
    case "table":
      return <Table2 size={13} strokeWidth={1.8} className={cls} />;
    case "sparkles":
      return <Sparkles size={13} strokeWidth={1.8} className={cls} />;
    case "code":
    default:
      return <FileCode2 size={13} strokeWidth={1.8} className={cls} />;
  }
}

export interface UnifiedContentViewerBarProps {
  tabs: readonly UnifiedViewerTab[];
  activeKey: string | null;
  expanded: boolean;
  isZh: boolean;
  leadingSlot?: React.ReactNode;
  onSelectTab: (key: string) => void;
  onCloseTab: (key: string) => void;
  onToggleExpanded: () => void;
  onCloseAll: () => void;
}

export function UnifiedContentViewerBar({
  tabs,
  activeKey,
  expanded,
  isZh,
  leadingSlot,
  onSelectTab,
  onCloseTab,
  onToggleExpanded,
  onCloseAll,
}: UnifiedContentViewerBarProps) {
  return (
    <div
      data-testid="unified-content-viewer-bar"
      role="tablist"
      aria-label={isZh ? "内容预览标签页" : "Content viewer tabs"}
      className="flex h-9 shrink-0 items-center justify-between gap-1.5 border-b border-border-outline bg-background-secondary/90 px-2"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {leadingSlot}
        {tabs.map((tab) => {
          const isActive = tab.key === activeKey;
          const iconKind = resolveUnifiedViewerTabIconKind(tab);
          return (
            <div
              key={tab.key}
              data-active={isActive ? "true" : undefined}
              data-tab-icon={iconKind}
              className={cn(
                "group flex h-7 shrink-0 items-center gap-0.5 rounded-md border pl-2 pr-1 text-xs transition-colors",
                isActive
                  ? "border-border-outline bg-surface font-medium text-foreground shadow-2xs"
                  : "border-transparent bg-transparent text-foreground-muted hover:bg-surface-hover/70 hover:text-foreground",
              )}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                }
              }}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  e.stopPropagation();
                  onCloseTab(tab.key);
                }
              }}
            >
              <UnstyledAction
                role="tab"
                aria-selected={isActive}
                data-testid={`unified-viewer-tab-${tab.key}`}
                title={tab.filePath || tab.title}
                className="flex min-w-0 items-center gap-1.5 py-0.5 text-left"
                onClick={() => onSelectTab(tab.key)}
              >
                <UnifiedViewerTabIcon kind={iconKind} active={isActive} />
                <span className="max-w-[160px] truncate leading-none">
                  {tab.title}
                </span>
              </UnstyledAction>
              <IconButton
                variant="ghost"
                size="icon-xs"
                data-testid={`unified-viewer-tab-close-${tab.key}`}
                aria-label={isZh ? `关闭 ${tab.title}` : `Close ${tab.title}`}
                title={isZh ? `关闭 ${tab.title}` : `Close ${tab.title}`}
                className={cn(
                  "size-5 shrink-0 rounded text-foreground-muted hover:bg-surface-hover hover:text-foreground",
                  isActive
                    ? "opacity-80 hover:opacity-100"
                    : "opacity-0 group-hover:opacity-80 group-focus-within:opacity-80 hover:opacity-100",
                )}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseTab(tab.key);
                }}
              >
                <X size={12} strokeWidth={1.8} />
              </IconButton>
            </div>
          );
        })}
      </div>

      <div className="flex shrink-0 items-center gap-0.5 pl-1">
        <IconButton
          variant="ghost"
          size="icon-xs"
          data-testid="unified-viewer-expand-toggle"
          aria-label={
            expanded
              ? isZh
                ? "还原宽度"
                : "Restore width"
              : isZh
                ? "加宽预览"
                : "Widen preview"
          }
          title={
            expanded
              ? isZh
                ? "还原宽度"
                : "Restore width"
              : isZh
                ? "加宽预览"
                : "Widen preview"
          }
          onClick={onToggleExpanded}
        >
          {expanded ? (
            <Minimize2 size={13} strokeWidth={1.8} />
          ) : (
            <Maximize2 size={13} strokeWidth={1.8} />
          )}
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-xs"
          data-testid="unified-viewer-close-all"
          aria-label={isZh ? "关闭全部预览" : "Close all previews"}
          title={isZh ? "关闭全部预览" : "Close all previews"}
          onClick={onCloseAll}
        >
          <X size={14} strokeWidth={1.8} />
        </IconButton>
      </div>
    </div>
  );
}
