import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { Calendar, Search, Tag, X } from "lucide-react";

import {
  Badge,
  Button,
  IconButton,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  UnstyledAction,
} from "@/components/odk-ui";
import { MONO, Popover, Sheet } from "../draftdb/ui.web";
import { DraftCard } from "./DraftCard.web";
import { QuickComposer } from "./QuickComposer.web";
import { TagTree, type SmartViewCounts } from "./TagTree.web";
import {
  buildTagTree,
  filterDrafts,
  flattenTagPaths,
  hubSupportsTags,
  projectCounts,
  type DraftSmartView,
} from "@/lib/draftTags";
import type { DraftInfo } from "@/lib/api";
import { colors } from "@/lib/colors";
import { rem } from "@/lib/rem";

/** Drawer content width from which the flomo sidebar becomes a persistent left column. */
const WIDE_LAYOUT_MIN = 640;

interface DraftsBrowserProps {
  drafts: DraftInfo[];
  loading: boolean;
  smartView: DraftSmartView;
  compact: boolean;
  activeMachineId?: string | null;
  dbAvailable?: boolean;
  dbCount?: number;
  project: string | null;
  tag: string | null;
  selectedDate: string | null;
  composerFocusNonce?: number;
  onOpenTables?: () => void;
  onSmartViewChange: (view: DraftSmartView) => void;
  onProjectChange: (project: string | null) => void;
  onTagChange: (tag: string | null) => void;
  onDateChange: (date: string | null) => void;
  copiedId: string | null;
  onQuickCreate: (payload: { title: string; content: string }) => Promise<void>;
  onOpen: (draft: DraftInfo) => void;
  onCopy: (draft: DraftInfo) => void;
  onArchive: (draft: DraftInfo) => void;
  onDelete: (draft: DraftInfo) => Promise<void>;
  onInlineEdit: (draft: DraftInfo, patch: { title: string; content: string }) => Promise<void>;
  onAppend: (draft: DraftInfo, content: string) => Promise<void>;
  onShareCreated?: () => void;
  onTurnIntoTodo?: (draft: DraftInfo) => void;
  onOpenStage?: (draft: DraftInfo) => void;
  onSend?: (draft: DraftInfo) => void;
}

/** The flomo-style drafts workspace: stats/heatmap/tag sidebar + top Quick Composer + hybrid card stream. */
export function DraftsBrowser({
  drafts,
  loading,
  smartView,
  compact,
  activeMachineId = null,
  dbAvailable = false,
  dbCount = 0,
  project,
  tag,
  selectedDate,
  composerFocusNonce = 0,
  onOpenTables,
  onSmartViewChange,
  onProjectChange,
  onTagChange,
  onDateChange,
  copiedId,
  onQuickCreate,
  onOpen,
  onCopy,
  onArchive,
  onDelete,
  onInlineEdit,
  onAppend,
  onShareCreated,
  onTurnIntoTodo,
  onOpenStage,
  onSend,
}: DraftsBrowserProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [query, setQuery] = useState("");
  const [treeOpen, setTreeOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const closedAt = useRef(0);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    setWidth(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w !== undefined) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const wide = !compact && width >= WIDE_LAYOUT_MIN;
  const tagsSupported = hubSupportsTags(drafts);

  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const activeDrafts = useMemo(() => drafts.filter((d) => !d.archived), [drafts]);
  const archivedDrafts = useMemo(() => drafts.filter((d) => d.archived), [drafts]);

  const smartCounts = useMemo<SmartViewCounts>(
    () => ({
      all: activeDrafts.length,
      untagged: activeDrafts.filter((d) => (d.tags ?? []).length === 0).length,
      archived: archivedDrafts.length,
    }),
    [activeDrafts, archivedDrafts],
  );

  // Scope for tag tree / projects / stream based on active vs archived view.
  const scope = smartView === "archived" ? archivedDrafts : activeDrafts;
  const tree = useMemo(() => buildTagTree(scope), [scope]);
  const allTagPaths = useMemo(() => flattenTagPaths(buildTagTree(drafts)), [drafts]);
  const activeTagCount = useMemo(() => flattenTagPaths(buildTagTree(activeDrafts)).length, [activeDrafts]);
  const projects = useMemo(() => projectCounts(scope), [scope]);

  const visible = useMemo(
    () =>
      filterDrafts(scope, {
        project,
        tag,
        query,
        untaggedOnly: smartView === "untagged",
        date: selectedDate,
      }),
    [scope, project, tag, query, smartView, selectedDate],
  );

  // Close the narrow tree when the layout switches to the wide column.
  useEffect(() => {
    if (wide) setTreeOpen(false);
  }, [wide]);

  const clearAll = () => {
    onSmartViewChange("all");
    onProjectChange(null);
    onTagChange(null);
    onDateChange(null);
    setQuery("");
  };

  const treeEl = (afterSelect?: () => void) => (
    <TagTree
      tree={tree}
      projects={projects}
      totalCount={scope.length}
      tagCount={activeTagCount}
      smartView={smartView}
      smartCounts={smartCounts}
      heatmapDrafts={activeDrafts}
      selectedDate={selectedDate}
      tagsSupported={tagsSupported}
      project={project}
      tag={tag}
      compact={compact}
      dbAvailable={dbAvailable}
      dbCount={dbCount}
      onOpenTables={
        onOpenTables
          ? () => {
              onOpenTables();
              afterSelect?.();
            }
          : undefined
      }
      onSelectSmartView={(v) => {
        onSmartViewChange(v);
        afterSelect?.();
      }}
      onSelectDate={(d) => {
        onDateChange(d);
        afterSelect?.();
      }}
      onSelectProject={(p) => {
        onProjectChange(p);
        afterSelect?.();
      }}
      onSelectTag={(t) => {
        onTagChange(t);
        afterSelect?.();
      }}
      onClear={() => {
        onSmartViewChange("all");
        onProjectChange(null);
        onTagChange(null);
        onDateChange(null);
        afterSelect?.();
      }}
    />
  );

  const closeTree = () => {
    closedAt.current = Date.now();
    setTreeOpen(false);
  };

  const buttonLabel =
    tag !== null
      ? `#${tag}`
      : selectedDate !== null
        ? selectedDate
        : smartView !== "all"
          ? smartView
          : tagsSupported
            ? isZh
              ? "标签"
              : "Tags"
            : isZh
              ? "项目"
              : "Projects";

  const emptyState = () => {
    if (loading && drafts.length === 0) {
      return (
        <div className="px-4 py-10 text-center text-xs text-foreground-muted">
          {isZh ? "正在加载笔记…" : "Loading notes…"}
        </div>
      );
    }
    if (scope.length === 0) {
      return (
        <div className="px-5 py-10 text-center text-xs leading-relaxed text-foreground-muted">
          {smartView === "archived"
            ? isZh
              ? "暂无已归档笔记"
              : "No archived notes."
            : isZh
              ? "还没有笔记。在上方随手记一条，或通过命令行写入："
              : "No notes yet. Jot a thought above or push from CLI:"}
          {smartView !== "archived" && (
            <pre className="mx-auto mt-3 max-w-md overflow-x-auto rounded-lg border border-border/70 bg-background-secondary px-3 py-2 text-left font-mono text-[11.5px] text-foreground-secondary">
              {`offdesk memo "Quick thought #ideas/product"\noffdesk note write "Report" < report.md`}
            </pre>
          )}
        </div>
      );
    }
    return (
      <div className="flex flex-col items-center gap-2 px-5 py-10 text-center text-xs text-foreground-muted">
        <span>{isZh ? "没有匹配的笔记" : "No notes match."}</span>
        <Button variant="outline" size={compact ? "sm" : "xs"} data-testid="drafts-clear-filters" onClick={clearAll}>
          {isZh ? "清除筛选" : "Clear filters"}
        </Button>
      </div>
    );
  };

  const filterChip = (
    kind: "project" | "tag" | "date" | "view",
    label: string,
    onRemove: () => void,
    icon?: React.ReactNode,
  ) => (
    <Badge
      key={kind}
      variant="brand"
      size={compact ? "lg" : "default"}
      data-testid={`drafts-active-filter-${kind}`}
      className="max-w-full gap-1 pr-1 font-mono font-normal"
    >
      {icon}
      <span className="truncate">{label}</span>
      <UnstyledAction
        aria-label={`Remove ${kind} filter`}
        onClick={onRemove}
        className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-accent"
      >
        <X className="size-3" />
      </UnstyledAction>
    </Badge>
  );

  const hasActiveChips =
    selectedDate !== null || (!wide && (project !== null || tag !== null || smartView !== "all"));

  return (
    <div ref={rootRef} className="flex min-h-0 min-w-0 flex-1 bg-surface">
      {wide && (
        <div className="w-[232px] shrink-0 overflow-y-auto border-r border-border bg-background-secondary/40 px-2 py-1.5">
          {treeEl()}
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        {/* Quiet low-contrast search bar + mobile/narrow sidebar trigger */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 14px 4px", flexShrink: 0 }}>
          {!wide && (
            <Button
              ref={setAnchor}
              variant={
                tag !== null || project !== null || selectedDate !== null || smartView !== "all"
                  ? "secondary"
                  : "outline"
              }
              size={compact ? "sm" : "xs"}
              data-testid="drafts-tags-button"
              aria-expanded={treeOpen}
              onClick={() => {
                if (!treeOpen && Date.now() - closedAt.current < 250) return;
                setTreeOpen((o) => !o);
              }}
              className="max-w-[45%] min-w-0"
            >
              <Tag className="size-3 shrink-0" />
              <span className="truncate">{buttonLabel}</span>
            </Button>
          )}
          <InputGroup className="min-w-0 flex-1">
            <InputGroupAddon align="inline-start" className="text-muted-foreground">
              <Search className="size-3.5" strokeWidth={1.8} />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              size={compact ? "default" : "sm"}
              data-testid="drafts-search-input"
              value={query}
              placeholder={isZh ? "搜索笔记或 #标签…" : "Search notes or #tag…"}
              aria-label={isZh ? "搜索笔记" : "Search notes"}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <InputGroupAddon align="inline-end">
                <IconButton
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Clear search"
                  onClick={() => setQuery("")}
                >
                  <X className="size-3" />
                </IconButton>
              </InputGroupAddon>
            )}
          </InputGroup>
          <span style={{ fontFamily: MONO, fontSize: rem(11), color: colors.fg3, flexShrink: 0, paddingRight: 2 }}>
            {visible.length}
          </span>
        </div>

        {/* Active filter chips */}
        {hasActiveChips && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: "4px 12px 2px", flexShrink: 0 }}>
            {!wide && smartView !== "all" && filterChip("view", smartView, () => onSmartViewChange("all"))}
            {selectedDate !== null &&
              filterChip("date", selectedDate, () => onDateChange(null), <Calendar size={11} />)}
            {!wide && project !== null && filterChip("project", project, () => onProjectChange(null))}
            {!wide && tag !== null && filterChip("tag", `#${tag}`, () => onTagChange(null))}
          </div>
        )}

        {/* Always-on top flomo Quick Composer */}
        {smartView !== "archived" && (
          <QuickComposer
            allTagPaths={allTagPaths}
            activeTag={tag}
            compact={compact}
            focusNonce={composerFocusNonce}
            onSubmit={onQuickCreate}
          />
        )}

        {/* Card stream */}
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            padding: "8px 12px 14px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            minHeight: 0,
          }}
        >
          {visible.length === 0
            ? emptyState()
            : visible.map((d) => (
                <DraftCard
                  key={d.id}
                  draft={d}
                  activeMachineId={activeMachineId}
                  compact={compact}
                  copied={copiedId === d.id}
                  selectedTag={tag}
                  onOpen={() => onOpen(d)}
                  onSelectTag={(t) => onTagChange(t)}
                  onCopy={() => onCopy(d)}
                  onArchive={() => onArchive(d)}
                  onDelete={() => onDelete(d)}
                  onInlineEdit={(patch) => onInlineEdit(d, patch)}
                  onAppend={(content) => onAppend(d, content)}
                  onShareCreated={onShareCreated}
                  onTurnIntoTodo={onTurnIntoTodo ? () => onTurnIntoTodo(d) : undefined}
                  onOpenStage={onOpenStage ? () => onOpenStage(d) : undefined}
                  onSend={onSend ? () => onSend(d) : undefined}
                />
              ))}
        </div>
      </div>

      {treeOpen && !wide && compact && (
        <Sheet
          title={
            tagsSupported
              ? isZh
                ? "标签与统计"
                : "Tags & stats"
              : isZh
                ? "项目"
                : "Projects"
          }
          onClose={closeTree}
          testId="drafts-tag-sheet"
        >
          {treeEl(closeTree)}
        </Sheet>
      )}
      {treeOpen && !wide && !compact && (
        <Popover anchor={anchor} onClose={closeTree} width={268} testId="drafts-tag-popover">
          {treeEl(closeTree)}
        </Popover>
      )}
    </div>
  );
}
