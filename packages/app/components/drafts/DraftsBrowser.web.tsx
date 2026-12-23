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
  /** Optional external open override. When omitted, cards open in an in-place Coss Sheet. */
  onOpen?: (draft: DraftInfo) => void;
  onCopy: (draft: DraftInfo) => void;
  onArchive: (draft: DraftInfo) => void;
  onDelete: (draft: DraftInfo) => Promise<void>;
  onInlineEdit: (draft: DraftInfo, patch: { title: string; content: string }) => Promise<void>;
  onAppend: (draft: DraftInfo, content: string) => Promise<void>;
  onShareCreated?: () => void;
  onTurnIntoTodo?: (draft: DraftInfo) => void;
  onPromoteToDoc?: (draft: DraftInfo) => Promise<void>;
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
  onPromoteToDoc,
  onOpenStage,
  onSend,
}: DraftsBrowserProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [query, setQuery] = useState("");
  const [treeOpen, setTreeOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const closedAt = useRef(0);

  // In-place 闪念 reader/editor Sheet (keeps users in 闪念 instead of kicking them to 文档)
  const [activeMemoId, setActiveMemoId] = useState<string | null>(null);
  const [sheetEditing, setSheetEditing] = useState(false);
  const [sheetTitle, setSheetTitle] = useState("");
  const [sheetContent, setSheetContent] = useState("");
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetErr, setSheetErr] = useState<string | null>(null);
  const [sheetConfirmDelete, setSheetConfirmDelete] = useState(false);
  const [sheetPromoting, setSheetPromoting] = useState(false);
  const [sheetHydrated, setSheetHydrated] = useState<DraftInfo | null>(null);
  const [sheetHydrating, setSheetHydrating] = useState(false);

  const activeMemo = useMemo(() => {
    if (!activeMemoId) return null;
    if (sheetHydrated && sheetHydrated.id === activeMemoId && !sheetHydrated.summary_only) {
      return sheetHydrated;
    }
    return drafts.find((d) => d.id === activeMemoId) ?? null;
  }, [activeMemoId, drafts, sheetHydrated]);

  const openMemoSheet = (draft: DraftInfo) => {
    setActiveMemoId(draft.id);
    setSheetEditing(false);
    setSheetTitle(draft.title);
    setSheetContent(draft.summary_only ? (draft.content_preview ?? draft.content) : draft.content);
    setSheetErr(null);
    setSheetConfirmDelete(false);
    if (draft.summary_only) {
      setSheetHydrated(null);
      setSheetHydrating(true);
      void hydrateDraft(draft)
        .then((full) => {
          setSheetHydrated(full);
          setSheetTitle(full.title);
          setSheetContent(full.content);
        })
        .catch(() => {})
        .finally(() => {
          setSheetHydrating(false);
        });
    } else {
      setSheetHydrated(draft);
      setSheetHydrating(false);
    }
  };

  const closeMemoSheet = () => {
    setActiveMemoId(null);
    setSheetEditing(false);
    setSheetErr(null);
    setSheetConfirmDelete(false);
    setSheetHydrated(null);
    setSheetHydrating(false);
  };

  const handleSaveMemoSheet = async () => {
    if (!activeMemo || sheetBusy || sheetHydrating) return;
    if (!sheetTitle.trim() && !sheetContent.trim()) {
      setSheetErr(isZh ? "闪念内容不能为空" : "Memo cannot be empty.");
      return;
    }
    setSheetBusy(true);
    setSheetErr(null);
    try {
      await onInlineEdit(activeMemo, { title: sheetTitle.trim(), content: sheetContent });
      setSheetEditing(false);
    } catch (err) {
      setSheetErr(err instanceof Error ? err.message : String(err));
    } finally {
      setSheetBusy(false);
    }
  };

  const handlePromoteFromSheet = async () => {
    if (!activeMemo || !onPromoteToDoc || sheetPromoting) return;
    setSheetPromoting(true);
    setSheetErr(null);
    try {
      await onPromoteToDoc(activeMemo);
      closeMemoSheet();
    } catch (err) {
      setSheetErr(err instanceof Error ? err.message : String(err));
    } finally {
      setSheetPromoting(false);
    }
  };

  const handleDeleteFromSheet = async () => {
    if (!activeMemo || sheetBusy) return;
    setSheetBusy(true);
    try {
      await onDelete(activeMemo);
      closeMemoSheet();
    } finally {
      setSheetBusy(false);
    }
  };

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
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Quiet low-contrast search bar + mobile/narrow sidebar trigger */}
        <div className="flex shrink-0 items-center gap-1.5 px-3.5 pt-2.5 pb-1">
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
              placeholder={isZh ? "搜索闪念或 #标签…" : "Search memos or #tag…"}
              aria-label={isZh ? "搜索闪念" : "Search memos"}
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
          <span className="shrink-0 pr-0.5 font-mono text-[11px] tabular-nums text-foreground-muted">
            {visible.length}
          </span>
        </div>

        {/* Active filter chips */}
        {hasActiveChips && (
          <div className="flex shrink-0 flex-wrap gap-1.5 px-3.5 pt-1 pb-0.5">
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
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3.5 pt-2 pb-4">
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
                  onOpen={() => (onOpen ? onOpen(d) : openMemoSheet(d))}
                  onSelectTag={(t) => onTagChange(t)}
                  onCopy={() => onCopy(d)}
                  onArchive={() => onArchive(d)}
                  onDelete={() => onDelete(d)}
                  onInlineEdit={(patch) => onInlineEdit(d, patch)}
                  onAppend={(content) => onAppend(d, content)}
                  onShareCreated={onShareCreated}
                  onTurnIntoTodo={onTurnIntoTodo ? () => onTurnIntoTodo(d) : undefined}
                  onPromoteToDoc={onPromoteToDoc ? () => onPromoteToDoc(d) : undefined}
                  onOpenStage={onOpenStage ? () => onOpenStage(d) : undefined}
                  onSend={onSend ? () => onSend(d) : undefined}
                />
              ))}
        </div>
      </div>

      {/* In-place Memo Reader & Editor Sheet (never kicks user out of 闪念) */}
      <CossSheet
        open={activeMemo !== null}
        onOpenChange={(next) => {
          if (!next) closeMemoSheet();
        }}
      >
        {activeMemo ? (
          <SheetPopup
            side={compact ? "bottom" : "right"}
            showCloseButton={false}
            data-testid="draft-memo-detail-sheet"
            className={
              compact
                ? "flex max-h-[85dvh] w-full flex-col rounded-t-2xl border-t border-border-outline bg-background pb-[max(8px,env(safe-area-inset-bottom))]"
                : "flex w-full max-w-lg flex-col border-l border-border-outline bg-background"
            }
          >
            <SheetHeader className="flex-row items-start justify-between gap-2 border-b border-border/60 px-4 py-3">
              <div className="min-w-0 flex-1">
                <SheetTitle className="truncate text-[15px] font-semibold text-foreground">
                  {activeMemo.title.trim() || (isZh ? "闪念详情" : "Memo")}
                </SheetTitle>
                <div className="mt-0.5 text-[11.5px] tabular-nums text-foreground-muted">
                  {formatFullTimestamp(activeMemo.created_at)} ·{" "}
                  {isZh ? "更新于 " : "updated "}
                  {relativeTime(activeMemo.updated_at)}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {!sheetEditing && (
                  <IconButton
                    variant="ghost"
                    size="icon-sm"
                    data-testid="draft-memo-sheet-edit"
                    aria-label={isZh ? "编辑闪念" : "Edit memo"}
                    title={isZh ? "编辑" : "Edit"}
                    onClick={() => {
                      setSheetTitle(activeMemo.title);
                      setSheetContent(activeMemo.content);
                      setSheetErr(null);
                      setSheetEditing(true);
                    }}
                  >
                    <Pencil className="size-3.5" />
                  </IconButton>
                )}
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  aria-label={isZh ? "关闭" : "Close"}
                  onClick={closeMemoSheet}
                >
                  <X className="size-4" />
                </IconButton>
              </div>
            </SheetHeader>

            <SheetPanel className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5">
              {sheetEditing ? (
                <div className="flex flex-col gap-2.5">
                  <Input
                    size={compact ? "default" : "sm"}
                    data-testid="draft-memo-sheet-title-input"
                    value={sheetTitle}
                    onChange={(e) => setSheetTitle(e.target.value)}
                    placeholder={isZh ? "标题（可选）" : "Optional title…"}
                    className="font-semibold"
                  />
                  <Textarea
                    size={compact ? "default" : "sm"}
                    data-testid="draft-memo-sheet-content-input"
                    value={sheetContent}
                    onChange={(e) => setSheetContent(e.target.value)}
                    rows={8}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                        e.preventDefault();
                        void handleSaveMemoSheet();
                      }
                    }}
                    className="min-h-[160px]"
                  />
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  <div className="text-[14px] leading-relaxed text-foreground">
                    <CompactMemoMarkdown
                      content={activeMemo.content || draftDisplayTitle(activeMemo)}
                      sourceMachineId={activeMemo.source_machine_id}
                      activeMachineId={activeMachineId}
                      onSelectTag={(selected) => {
                        onTagChange(selected);
                        closeMemoSheet();
                      }}
                    />
                  </div>
                  {(activeMemo.tags ?? []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(activeMemo.tags ?? []).map((t) => (
                        <UnstyledAction
                          key={t}
                          onClick={() => {
                            onTagChange(t);
                            closeMemoSheet();
                          }}
                          className="inline-flex h-5.5 items-center rounded-md bg-secondary px-2 text-xs text-secondary-foreground transition-colors hover:bg-secondary/80"
                        >
                          #{t}
                        </UnstyledAction>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {sheetErr ? (
                <div role="alert" className="mt-2 text-xs text-destructive-foreground">
                  {sheetErr}
                </div>
              ) : null}
            </SheetPanel>

            <SheetFooter className="flex-row flex-wrap items-center justify-between gap-2 border-t border-border/60 px-4 py-2.5">
              {sheetEditing ? (
                <>
                  <span className="hidden font-mono text-[11px] text-foreground-muted sm:inline">
                    {isZh ? "⌘↵ 保存" : "⌘↵ save"}
                  </span>
                  <div className="ml-auto flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setSheetEditing(false);
                        setSheetErr(null);
                      }}
                    >
                      {isZh ? "取消" : "Cancel"}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      data-testid="draft-memo-sheet-save"
                      disabled={sheetBusy}
                      onClick={() => void handleSaveMemoSheet()}
                    >
                      {sheetBusy ? (isZh ? "保存中…" : "Saving…") : isZh ? "保存" : "Save"}
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {onPromoteToDoc ? (
                      <Button
                        variant="outline"
                        size="xs"
                        data-testid="draft-memo-sheet-promote"
                        disabled={sheetPromoting}
                        onClick={() => void handlePromoteFromSheet()}
                        className="gap-1"
                      >
                        <FileText className="size-3.5" />
                        <span>
                          {sheetPromoting
                            ? isZh
                              ? "转换中…"
                              : "Promoting…"
                            : isZh
                              ? "转为文档"
                              : "Promote to doc"}
                        </span>
                      </Button>
                    ) : null}
                    {onTurnIntoTodo ? (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => {
                          onTurnIntoTodo(activeMemo);
                          closeMemoSheet();
                        }}
                        className="gap-1"
                      >
                        <CheckSquare className="size-3.5" />
                        <span>{isZh ? "转为任务" : "To task"}</span>
                      </Button>
                    ) : null}
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      aria-label={isZh ? "复制" : "Copy"}
                      title={isZh ? "复制" : "Copy"}
                      onClick={() => onCopy(activeMemo)}
                    >
                      {copiedId === activeMemo.id ? (
                        <Check className="size-3.5 text-success-foreground" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                    </IconButton>
                    <IconButton
                      variant="ghost"
                      size="icon-xs"
                      aria-label={activeMemo.archived ? (isZh ? "恢复" : "Restore") : isZh ? "归档" : "Archive"}
                      title={activeMemo.archived ? (isZh ? "恢复" : "Restore") : isZh ? "归档" : "Archive"}
                      onClick={() => {
                        onArchive(activeMemo);
                        closeMemoSheet();
                      }}
                    >
                      {activeMemo.archived ? (
                        <RotateCcw className="size-3.5" />
                      ) : (
                        <Archive className="size-3.5" />
                      )}
                    </IconButton>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {sheetConfirmDelete ? (
                      <>
                        <Button
                          variant="destructive"
                          size="xs"
                          disabled={sheetBusy}
                          onClick={() => void handleDeleteFromSheet()}
                        >
                          {sheetBusy ? "…" : isZh ? "确认删除" : "Delete"}
                        </Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setSheetConfirmDelete(false)}
                        >
                          {isZh ? "取消" : "Cancel"}
                        </Button>
                      </>
                    ) : (
                      <IconButton
                        variant="ghost"
                        size="icon-xs"
                        aria-label={isZh ? "删除闪念" : "Delete memo"}
                        title={isZh ? "删除" : "Delete"}
                        onClick={() => setSheetConfirmDelete(true)}
                        className="text-foreground-muted hover:text-destructive-foreground"
                      >
                        <Trash2 className="size-3.5" />
                      </IconButton>
                    )}
                  </div>
                </>
              )}
            </SheetFooter>
          </SheetPopup>
        ) : null}
      </CossSheet>

      {treeOpen && !wide && compact && (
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
      {treeOpen && !wide && !compact && (
        <Popover anchor={anchor} onClose={closeTree} width={268} testId="drafts-tag-popover">
          {treeEl(closeTree)}
        </Popover>
      )}
    </div>
  );
}
