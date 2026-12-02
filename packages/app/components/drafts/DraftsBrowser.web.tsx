import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Calendar, Search, Tag, X } from "lucide-react";

import { MONO, Popover, Sheet, smallBtn } from "../draftdb/ui.web";
import { DraftCard } from "./DraftCard.web";
import { QuickComposer } from "./QuickComposer.web";
import { TagTree, type SmartViewCounts } from "./TagTree.web";
import { chipStyle, ellipsis } from "./chipStyle";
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
  onQuickCreate: (payload: { title: string; content: string; pinned: boolean }) => Promise<void>;
  onOpen: (draft: DraftInfo) => void;
  onCopy: (draft: DraftInfo) => void;
  onPin: (draft: DraftInfo) => void;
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
  onPin,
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
  const [searchFocused, setSearchFocused] = useState(false);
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

  const activeDrafts = useMemo(() => drafts.filter((d) => !d.archived), [drafts]);
  const archivedDrafts = useMemo(() => drafts.filter((d) => d.archived), [drafts]);

  const smartCounts = useMemo<SmartViewCounts>(
    () => ({
      all: activeDrafts.length,
      pinned: activeDrafts.filter((d) => d.pinned).length,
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
        pinnedOnly: smartView === "pinned",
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
            ? "tags"
            : "projects";

  const emptyState = () => {
    if (loading && drafts.length === 0) {
      return <div style={{ color: colors.fg2, fontSize: rem(13), padding: 16 }}>Loading notes…</div>;
    }
    if (scope.length === 0) {
      return (
        <div style={{ color: colors.fg2, fontSize: rem(13), padding: 20, textAlign: "center", lineHeight: 1.6 }}>
          {smartView === "archived"
            ? "No archived notes."
            : "No notes yet. Jot a thought above or push from CLI:"}
          {smartView !== "archived" && (
            <pre
              style={{
                marginTop: 10,
                padding: "8px 10px",
                borderRadius: 6,
                background: colors.bg0,
                color: colors.fg1,
                fontFamily: "var(--font-mono)",
                fontSize: rem(11.5),
                textAlign: "left",
                overflowX: "auto",
              }}
            >
              {`offdesk memo "Quick thought #ideas/product"\noffdesk note write "Report" < report.md`}
            </pre>
          )}
        </div>
      );
    }
    return (
      <div style={{ color: colors.fg2, fontSize: rem(13), padding: 20, textAlign: "center", lineHeight: 1.8 }}>
        No notes match.
        <div>
          <button type="button" data-testid="drafts-clear-filters" onClick={clearAll} style={smallBtn({ compact })}>
            clear filters
          </button>
        </div>
      </div>
    );
  };

  const filterChip = (
    kind: "project" | "tag" | "date" | "view",
    label: string,
    onRemove: () => void,
    icon?: React.ReactNode,
  ) => (
    <span
      key={kind}
      data-testid={`drafts-active-filter-${kind}`}
      style={{ ...chipStyle({ compact, active: true }), cursor: "default", paddingRight: 0 }}
    >
      {icon}
      <span style={ellipsis}>{label}</span>
      <button
        type="button"
        aria-label={`Remove ${kind} filter`}
        onClick={onRemove}
        style={{
          width: compact ? 36 : 20,
          height: compact ? 36 : 20,
          border: "none",
          background: "transparent",
          color: "inherit",
          cursor: "pointer",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          padding: 0,
        }}
      >
        <X size={11} />
      </button>
    </span>
  );

  const hasActiveChips =
    selectedDate !== null || (!wide && (project !== null || tag !== null || smartView !== "all"));

  return (
    <div ref={rootRef} style={{ flex: 1, minHeight: 0, display: "flex", minWidth: 0 }}>
      {wide && (
        <div
          style={{
            width: 224,
            flexShrink: 0,
            overflowY: "auto",
            padding: "4px 6px",
            borderRight: `1px solid ${colors.lineSoft}`,
          }}
        >
          {treeEl()}
        </div>
      )}
      <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column" }}>
        {/* Quiet low-contrast search bar + mobile/narrow sidebar trigger */}
        <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "10px 14px 4px", flexShrink: 0 }}>
          {!wide && (
            <button
              type="button"
              ref={setAnchor}
              data-testid="drafts-tags-button"
              aria-expanded={treeOpen}
              onClick={() => {
                if (!treeOpen && Date.now() - closedAt.current < 250) return;
                setTreeOpen((o) => !o);
              }}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                height: compact ? 36 : 30,
                padding: "0 10px",
                borderRadius: 8,
                border: "none",
                background:
                  tag !== null || project !== null || selectedDate !== null || smartView !== "all"
                    ? "rgb(var(--color-accent) / 0.14)"
                    : "rgb(var(--color-fg-0) / 0.05)",
                color:
                  tag !== null || project !== null || selectedDate !== null || smartView !== "all"
                    ? colors.accent
                    : colors.fg1,
                fontFamily: MONO,
                fontSize: rem(11.5),
                cursor: "pointer",
                maxWidth: "45%",
                minWidth: 0,
              }}
            >
              <Tag size={12} style={{ flexShrink: 0 }} />
              <span style={ellipsis}>{buttonLabel}</span>
            </button>
          )}
          <div style={{ position: "relative", flex: 1, minWidth: 0 }}>
            <Search
              size={13}
              color={searchFocused ? colors.accent : colors.fg2}
              style={{ position: "absolute", left: 10, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }}
            />
            <input
              data-testid="drafts-search-input"
              value={query}
              placeholder="Search notes or #tag…"
              aria-label="Search notes"
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              style={{
                width: "100%",
                height: compact ? 36 : 30,
                paddingLeft: 30,
                paddingRight: query ? 26 : 10,
                borderRadius: 8,
                border: `1px solid ${searchFocused ? "rgb(var(--color-accent) / 0.35)" : "transparent"}`,
                background: searchFocused ? colors.bg2 : "rgb(var(--color-fg-0) / 0.045)",
                color: colors.fg0,
                fontFamily: "var(--font-sans)",
                fontSize: compact ? "16px" : rem(12.5),
                outline: "none",
                boxSizing: "border-box",
                transition: "background 120ms ease, border-color 120ms ease",
              }}
            />
            {query && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setQuery("")}
                style={{
                  position: "absolute",
                  right: 5,
                  top: "50%",
                  transform: "translateY(-50%)",
                  width: 20,
                  height: 20,
                  border: "none",
                  background: "transparent",
                  color: colors.fg2,
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  padding: 0,
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>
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
                  onPin={() => onPin(d)}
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
        <Sheet title={tagsSupported ? "tags & stats" : "projects"} onClose={closeTree} testId="drafts-tag-sheet">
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
