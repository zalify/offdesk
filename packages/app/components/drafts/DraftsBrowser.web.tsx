import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import {
  Archive,
  Calendar,
  Check,
  CheckSquare,
  Copy,
  FileText,
  Pencil,
  RotateCcw,
  Search,
  Tag,
  Trash2,
  X,
} from "lucide-react";

import {
  Badge,
  Button,
  IconButton,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Sheet as CossSheet,
  SheetFooter,
  SheetHeader,
  SheetPanel,
  SheetPopup,
  SheetTitle,
  Textarea,
  UnstyledAction,
} from "@/components/odk-ui";
import { Popover, Sheet as LegacySheet } from "../draftdb/ui.web";
import { CompactMemoMarkdown } from "../DraftArtifactPreview.web";
import { DraftCard } from "./DraftCard.web";
import { QuickComposer } from "./QuickComposer.web";
import { TagTree, type SmartViewCounts } from "./TagTree.web";
import {
  buildTagTree,
  draftDisplayTitle,
  filterDrafts,
  flattenTagPaths,
  formatFullTimestamp,
  hubSupportsTags,
  projectCounts,
  relativeTime,
  type DraftSmartView,
} from "@/lib/draftTags";
import type { DraftInfo } from "@/lib/api";
import { hydrateDraft } from "@/lib/usePrecisionHubState";

interface DraftsBrowserProps {
  drafts: DraftInfo[];
  loading: boolean;
  smartView: DraftSmartView;
  compact: boolean;
  activeMachineId?: string | null;
  project: string | null;
  tag: string | null;
  selectedDate: string | null;
  /** What the search over the list says. */
  query: string;
  onClearQuery: () => void;
  composerFocusNonce?: number;
  onSmartViewChange: (view: DraftSmartView) => void;
  onProjectChange: (project: string | null) => void;
  onTagChange: (tag: string | null) => void;
  onDateChange: (date: string | null) => void;
  copiedId: string | null;
  onQuickCreate: (payload: { title: string; content: string }) => Promise<void>;
  /** The memo that is open beside the list. */
  activeId?: string | null;
  onOpen: (draft: DraftInfo) => void;
  onCopy: (draft: DraftInfo) => void;
  onArchive: (draft: DraftInfo) => void;
  onDelete: (draft: DraftInfo) => Promise<void>;
  onInlineEdit: (draft: DraftInfo, patch: { title: string; content: string }) => Promise<void>;
  onAppend: (draft: DraftInfo, content: string) => Promise<void>;
  onShareCreated?: () => void;
  onTurnIntoTodo?: (draft: DraftInfo) => void;
  onPromoteToDoc?: (draft: DraftInfo) => Promise<void>;
}

function smartViewLabel(view: DraftSmartView, isZh: boolean): string {
  if (view === "archived") return isZh ? "已归档" : "Archived";
  if (view === "untagged") return isZh ? "没有标签" : "Untagged";
  return isZh ? "全部" : "All";
}

/** The memos: write one at the top, with the ones already written under it as cards. */
export function DraftsBrowser({
  drafts,
  loading,
  smartView,
  compact,
  activeMachineId = null,
  project,
  tag,
  selectedDate,
  query,
  onClearQuery,
  composerFocusNonce = 0,
  onSmartViewChange,
  onProjectChange,
  onTagChange,
  onDateChange,
  copiedId,
  onQuickCreate,
  activeId = null,
  onOpen,
  onCopy,
  onArchive,
  onDelete,
  onInlineEdit,
  onAppend,
  onShareCreated,
  onTurnIntoTodo,
  onPromoteToDoc,
}: DraftsBrowserProps) {
  const [treeOpen, setTreeOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const closedAt = useRef(0);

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

  const clearAll = () => {
    onSmartViewChange("all");
    onProjectChange(null);
    onTagChange(null);
    onDateChange(null);
    onClearQuery();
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
          ? smartViewLabel(smartView, isZh)
          : tagsSupported
            ? isZh
              ? "标签"
              : "Tags"
            : isZh
              ? "项目"
              : "Projects";

  const filtered =
    tag !== null || project !== null || selectedDate !== null || smartView !== "all";

  const emptyState = () => {
    if (loading && drafts.length === 0) {
      return (
        <div className="px-4 py-10 text-center text-xs text-foreground-muted">
          {isZh ? "正在加载闪念…" : "Loading memos…"}
        </div>
      );
    }
    if (scope.length === 0) {
      return (
        <div className="px-5 py-10 text-center text-xs leading-relaxed text-foreground-muted">
          {smartView === "archived"
            ? isZh
              ? "暂无已归档闪念"
              : "No archived memos."
            : isZh
              ? "还没有闪念。在上方随手记一条想法，或通过命令行写入："
              : "No memos yet. Capture a quick thought above or push from CLI:"}
          {smartView !== "archived" && (
            <pre className="mx-auto mt-3 max-w-md overflow-x-auto rounded-lg border border-border/70 bg-background-secondary px-3 py-2 text-left font-mono text-[11.5px] text-foreground-secondary">
              {`offdesk memo "Quick thought #ideas/product"`}
            </pre>
          )}
        </div>
      );
    }
    return (
      <div className="flex flex-col items-center gap-2 px-5 py-10 text-center text-xs text-foreground-muted">
        <span>{isZh ? "没有匹配的闪念" : "No memos match."}</span>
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
      className="max-w-full gap-1 pr-1 font-normal"
    >
      {icon}
      <span className="truncate">{label}</span>
      <UnstyledAction
        aria-label={isZh ? "取消筛选" : `Remove ${kind} filter`}
        onClick={onRemove}
        className="inline-flex size-4 shrink-0 items-center justify-center rounded-sm hover:bg-accent"
      >
        <X className="size-3" />
      </UnstyledAction>
    </Badge>
  );

  return (
    <div data-testid="memos-stream" className="flex min-h-0 min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Tags, dates and the archive */}
          <div className="flex shrink-0 items-center gap-2 px-3.5">
            <Button
              ref={setAnchor}
              variant={filtered ? "secondary" : "outline"}
              size={compact ? "sm" : "xs"}
              data-testid="drafts-tags-button"
              aria-expanded={treeOpen}
              onClick={() => {
                if (!treeOpen && Date.now() - closedAt.current < 250) return;
                setTreeOpen((o) => !o);
              }}
              className="min-w-0 max-w-full"
            >
              <Tag className="size-3 shrink-0" />
              <span className="truncate">{buttonLabel}</span>
            </Button>
            <span className="ml-auto shrink-0 text-xs tabular-nums text-foreground-muted">
              {isZh ? `${visible.length} 条` : visible.length}
            </span>
          </div>

        {/* Active filter chips */}
        {filtered && (
          <div className="flex shrink-0 flex-wrap gap-1.5 px-3.5 pt-1 pb-0.5">
            {smartView !== "all" && filterChip("view", smartViewLabel(smartView, isZh), () => onSmartViewChange("all"))}
            {selectedDate !== null &&
              filterChip("date", selectedDate, () => onDateChange(null), <Calendar size={11} />)}
            {project !== null && filterChip("project", project, () => onProjectChange(null))}
            {tag !== null && filterChip("tag", `#${tag}`, () => onTagChange(null))}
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
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3.5 pt-2 pb-4">
          {visible.length === 0
            ? emptyState()
            : visible.map((d) => (
                <DraftCard
                  key={d.id}
                  draft={d}
                  activeMachineId={activeMachineId}
                  compact={compact}
                  active={d.id === activeId}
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
                  onPromoteToDoc={onPromoteToDoc ? () => onPromoteToDoc(d) : undefined}
                />
              ))}
        </div>
      </div>

      {treeOpen && compact && (
        <LegacySheet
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
        </LegacySheet>
      )}
      {treeOpen && !compact && (
        <Popover anchor={anchor} onClose={closeTree} width={268} testId="drafts-tag-popover">
          {treeEl(closeTree)}
        </Popover>
      )}
    </div>
  );
}
