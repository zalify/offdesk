import React, { useMemo, useState } from "react";
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  FileText,
  ListChecks,
  Loader2,
  Plus,
  Sparkles,
  Table2,
} from "lucide-react";
import type { DraftInfo } from "@/lib/api";
import {
  chatArtifactKey,
  filterChatArtifacts,
  type ChatArtifactItem,
  type ChatArtifactKindFilter,
} from "@/lib/chatArtifacts";
import { hydrateDraft } from "@/lib/usePrecisionHubState";
import {
  CREATABLE_OPEN_ARTIFACT_TYPES,
  getOpenArtifactTypeMeta,
  type OpenArtifactType,
} from "@/lib/openArtifactsApi";
import type { TerminalPlanStep } from "@/lib/terminalTranscriptApi";
import type { ThreadRecap } from "@/lib/threadTitleAndRecap";
import { cn } from "@/lib/cn";
import {
  Badge,
  Button,
  IconButton,
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  SearchInput,
  UnstyledAction,
} from "@/components/odk-ui";
import { OpenArtifactTypeIcon } from "./OpenArtifactTypeIcon.web";
import { ArtifactExportMenu } from "./ArtifactExportMenu.web";

export interface PrecisionChatStepsPanelProps {
  steps: readonly TerminalPlanStep[];
  recap?: ThreadRecap | null;
  /** Unified thread/agent/space Artifacts (Open Artifacts + Docs/HTML Drafts + Tables). */
  artifacts?: readonly ChatArtifactItem[];
  /** Legacy drafts prop (still supported when `artifacts` is omitted). */
  drafts?: readonly DraftInfo[];
  /** Highlight key (`${kind}:${id}`) for the currently open artifact. */
  activeArtifactKey?: string | null;
  onOpenArtifact?: (item: ChatArtifactItem) => void;
  onOpenDraft?: (draft: DraftInfo) => void;
  onCreateDoc?: () => void;
  onCreateOpenArtifact?: (type: OpenArtifactType) => void;
  onCreateDatabase?: () => void;
  creatingArtifact?: boolean;
  isZh: boolean;
  /** Desktop right-rail card vs compact mobile/narrow top bar. */
  variant: "rail" | "bar";
}

const DEFAULT_VISIBLE_ARTIFACTS = 8;

function ArtifactRowIcon({ item }: { item: ChatArtifactItem }) {
  if (item.kind === "open-artifact") {
    return (
      <OpenArtifactTypeIcon
        type={item.artifactType}
        size={13}
        className="mt-0.5 shrink-0 text-brand"
      />
    );
  }
  if (item.kind === "database") {
    return (
      <Table2
        size={13}
        strokeWidth={1.8}
        className="mt-0.5 shrink-0 text-brand"
      />
    );
  }
  if (item.isInteractive) {
    return (
      <Sparkles
        size={13}
        strokeWidth={1.8}
        className="mt-0.5 shrink-0 text-brand"
      />
    );
  }
  return (
    <FileText
      size={13}
      strokeWidth={1.8}
      className="mt-0.5 shrink-0 text-brand"
    />
  );
}

function artifactSubtitle(item: ChatArtifactItem, isZh: boolean): string {
  if (item.kind === "open-artifact") {
    const meta = getOpenArtifactTypeMeta(item.artifactType);
    return isZh ? meta.labelZh : meta.labelEn;
  }
  if (item.kind === "database") {
    return isZh ? "多维表" : "Database";
  }
  const shortId = item.id.slice(0, 8);
  return item.isInteractive
    ? `${isZh ? "交互原型" : "Interactive"} · ${shortId}`
    : shortId;
}

function ArtifactsBlock({
  items,
  activeArtifactKey,
  onOpenArtifact,
  onCreateDoc,
  onCreateOpenArtifact,
  onCreateDatabase,
  creatingArtifact = false,
  isZh,
  showLabel,
}: {
  items: readonly ChatArtifactItem[];
  activeArtifactKey?: string | null;
  onOpenArtifact?: (item: ChatArtifactItem) => void;
  onCreateDoc?: () => void;
  onCreateOpenArtifact?: (type: OpenArtifactType) => void;
  onCreateDatabase?: () => void;
  creatingArtifact?: boolean;
  isZh: boolean;
  showLabel: boolean;
}) {
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState<ChatArtifactKindFilter>("all");
  const [showAll, setShowAll] = useState(false);

  const kindCounts = useMemo(() => {
    let oa = 0;
    let draft = 0;
    let db = 0;
    for (const it of items) {
      if (it.kind === "open-artifact") oa += 1;
      else if (it.kind === "draft") draft += 1;
      else db += 1;
    }
    return { oa, draft, db, distinctKinds: [oa > 0, draft > 0, db > 0].filter(Boolean).length };
  }, [items]);

  const filtered = useMemo(
    () => filterChatArtifacts(items, search, kindFilter),
    [items, kindFilter, search],
  );

  const isFiltering = Boolean(search.trim()) || kindFilter !== "all";
  const visible =
    isFiltering || showAll
      ? filtered
      : filtered.slice(0, DEFAULT_VISIBLE_ARTIFACTS);
  const hiddenCount = Math.max(0, filtered.length - visible.length);
  const canCreate = Boolean(onCreateDoc || onCreateOpenArtifact || onCreateDatabase);

  return (
    <div
      className="flex flex-col gap-2"
      data-testid="precision-chat-artifacts-block"
    >
      {showLabel || canCreate ? (
        <div className="flex items-center justify-between gap-1.5">
          <span className="text-[11px] font-semibold tracking-[0.04em] text-foreground-muted uppercase">
            {isZh ? `产物 (${items.length})` : `Artifacts (${items.length})`}
          </span>
          {canCreate ? (
            <Menu>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="icon-xs"
                    disabled={creatingArtifact}
                    aria-label={isZh ? "新建产物" : "New artifact"}
                    title={isZh ? "新建文档、PPT、表格或白板" : "New Doc, Slides, Sheet, or Board"}
                    data-testid="precision-chat-artifacts-create"
                  >
                    {creatingArtifact ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Plus size={13} strokeWidth={2} />
                    )}
                  </IconButton>
                }
              />
              <MenuPopup align="end" className="min-w-[180px]">
                {onCreateDoc ? (
                  <MenuItem onClick={onCreateDoc}>
                    <FileText size={13} className="text-brand" />
                    <span>{isZh ? "文档" : "Doc"}</span>
                  </MenuItem>
                ) : null}
                {onCreateDatabase ? (
                  <MenuItem onClick={onCreateDatabase}>
                    <Table2 size={13} className="text-brand" />
                    <span>{isZh ? "多维表" : "Database"}</span>
                  </MenuItem>
                ) : null}
                {onCreateOpenArtifact && (onCreateDoc || onCreateDatabase) ? (
                  <MenuSeparator />
                ) : null}
                {onCreateOpenArtifact
                  ? CREATABLE_OPEN_ARTIFACT_TYPES.filter(
                      (t) =>
                        t.id === "slides" ||
                        t.id === "sheets" ||
                        t.id === "whiteboard" ||
                        t.id === "design" ||
                        t.id === "data" ||
                        t.id === "page",
                    ).map((meta) => (
                      <MenuItem
                        key={meta.id}
                        onClick={() => onCreateOpenArtifact(meta.id)}
                      >
                        <OpenArtifactTypeIcon
                          type={meta.id}
                          size={13}
                          className="text-brand"
                        />
                        <span>{isZh ? meta.labelZh : meta.labelEn}</span>
                      </MenuItem>
                    ))
                  : null}
              </MenuPopup>
            </Menu>
          ) : null}
        </div>
      ) : null}

      {/* Inline filter/search when list grows */}
      {items.length > 5 ? (
        <div className="flex flex-col gap-1.5">
          <SearchInput
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isZh ? "搜索产物…" : "Filter artifacts…"}
            className="h-7 text-xs"
          />
          {kindCounts.distinctKinds > 1 ? (
            <div className="flex flex-wrap items-center gap-1">
              <Button
                variant={kindFilter === "all" ? "secondary" : "ghost"}
                size="xs"
                onClick={() => setKindFilter("all")}
                className="h-6 px-2 text-[11px]"
              >
                {isZh ? `全部 ${items.length}` : `All ${items.length}`}
              </Button>
              {kindCounts.oa > 0 ? (
                <Button
                  variant={kindFilter === "open-artifact" ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => setKindFilter("open-artifact")}
                  className="h-6 px-2 text-[11px]"
                >
                  {isZh ? `PPT/画布 ${kindCounts.oa}` : `Studio ${kindCounts.oa}`}
                </Button>
              ) : null}
              {kindCounts.draft > 0 ? (
                <Button
                  variant={kindFilter === "draft" ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => setKindFilter("draft")}
                  className="h-6 px-2 text-[11px]"
                >
                  {isZh ? `文档 ${kindCounts.draft}` : `Docs ${kindCounts.draft}`}
                </Button>
              ) : null}
              {kindCounts.db > 0 ? (
                <Button
                  variant={kindFilter === "database" ? "secondary" : "ghost"}
                  size="xs"
                  onClick={() => setKindFilter("database")}
                  className="h-6 px-2 text-[11px]"
                >
                  {isZh ? `多维表 ${kindCounts.db}` : `Databases ${kindCounts.db}`}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border-outline/80 px-2.5 py-2.5 text-[11.5px] leading-relaxed text-foreground-muted">
          {isZh
            ? "暂无产物。点右上角「+」新建文档、PPT、表格或白板，或让 Agent 直接产出。"
            : "No artifacts yet. Click + to create a Doc, Slides, Sheet, or Whiteboard."}
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-2 text-center text-[11.5px] text-foreground-muted">
          {isZh ? "没有匹配的产物" : "No matching artifacts"}
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          {visible.map((item) => {
            const key = chatArtifactKey(item);
            const isActive = activeArtifactKey === key;
            const canExport = item.kind === "draft" || item.kind === "database";
            return (
              <div
                key={key}
                className={cn(
                  "group flex w-full items-start gap-1 rounded-lg border transition-colors",
                  isActive
                    ? "border-brand/60 bg-brand-soft/40"
                    : "border-border-outline/70 bg-surface hover:border-brand/50 hover:bg-surface-hover/50",
                )}
              >
                <UnstyledAction
                  data-testid={
                    item.kind === "draft"
                      ? `precision-chat-artifact-${item.id}`
                      : `precision-chat-${item.kind}-${item.id}`
                  }
                  onClick={() => onOpenArtifact?.(item)}
                  className="flex min-w-0 flex-1 items-start gap-2 py-2 pl-2.5 pr-1 text-left"
                >
                  <ArtifactRowIcon item={item} />
                  <div className="min-w-0 flex-1">
                    <div className="line-clamp-2 text-[12px] font-medium leading-snug text-foreground">
                      {item.title}
                    </div>
                    <div className="mt-0.5 font-mono text-[10.5px] text-foreground-muted">
                      {artifactSubtitle(item, isZh)}
                    </div>
                  </div>
                </UnstyledAction>
                <div className="flex shrink-0 items-center gap-0.5 pt-1.5 pr-1.5">
                  {canExport ? (
                    item.kind === "draft" ? (
                      <ArtifactExportMenu
                        kind="doc"
                        title={item.title}
                        getContent={async () => (await hydrateDraft(item.draft)).content}
                        isZh={isZh}
                        stopPropagation
                        testId={`precision-chat-artifact-export-${item.id}`}
                        className="h-6 w-6 text-foreground-muted opacity-65 transition-opacity hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                      />
                    ) : (
                      <ArtifactExportMenu
                        kind="table"
                        dbId={item.id}
                        title={item.title}
                        isZh={isZh}
                        stopPropagation
                        testId={`precision-chat-database-export-${item.id}`}
                        className="h-6 w-6 text-foreground-muted opacity-65 transition-opacity hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                      />
                    )
                  ) : null}
                  <UnstyledAction
                    onClick={() => onOpenArtifact?.(item)}
                    aria-label={isZh ? `打开 ${item.title}` : `Open ${item.title}`}
                    className="inline-flex h-6 w-5 items-center justify-center text-foreground-muted opacity-60 transition-opacity group-hover:opacity-100"
                  >
                    <ArrowUpRight size={12} strokeWidth={1.8} />
                  </UnstyledAction>
                </div>
              </div>
            );
          })}

          {hiddenCount > 0 ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setShowAll(true)}
              data-testid="precision-chat-artifacts-show-all"
              className="mt-0.5 h-7 w-full justify-center text-[11.5px] text-foreground-secondary"
            >
              {isZh
                ? `展开全部 ${filtered.length} 个产物`
                : `Show all ${filtered.length} artifacts`}
            </Button>
          ) : showAll && filtered.length > DEFAULT_VISIBLE_ARTIFACTS && !isFiltering ? (
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setShowAll(false)}
              className="mt-0.5 h-7 w-full justify-center text-[11.5px] text-foreground-muted"
            >
              {isZh ? "收起列表" : "Show less"}
            </Button>
          ) : null}
        </div>
      )}
    </div>
  );
}

function StepRow({ step }: { step: TerminalPlanStep }) {
  const isCompleted = step.status === "completed";
  const isActive = step.status === "in_progress";
  return (
    <div
      className={cn(
        "flex items-start gap-2.5 text-[12.5px] leading-[1.45]",
        isCompleted
          ? "text-foreground-muted line-through"
          : isActive
            ? "font-medium text-foreground"
            : "text-foreground-secondary",
      )}
    >
      <span
        className={cn(
          "mt-[5px] inline-block h-1.5 w-1.5 shrink-0 rounded-full",
          isCompleted
            ? "bg-success"
            : isActive
              ? "bg-brand animate-pulse"
              : "bg-foreground-muted/50",
        )}
        aria-hidden="true"
      />
      <span className="min-w-0 break-words">{step.title}</span>
    </div>
  );
}

function RecapBlock({
  recap,
  isZh,
  showLabel,
}: {
  recap: ThreadRecap;
  isZh: boolean;
  showLabel: boolean;
}) {
  return (
    <div
      className="odk-selectable flex flex-col gap-1.5"
      data-testid="precision-chat-recap-block"
    >
      {showLabel ? (
        <span className="text-[11px] font-semibold tracking-[0.04em] text-foreground-muted uppercase">
          {isZh ? "进展摘要" : "Recap"}
        </span>
      ) : null}
      <p className="m-0 text-[12.5px] leading-[1.5] text-foreground break-words">
        {recap.summary}
      </p>
      {recap.highlights.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {recap.highlights.map((item, idx) => (
            <li
              key={`${idx}-${item}`}
              className="flex items-start gap-2 text-[12px] leading-[1.45] text-foreground-secondary"
            >
              <span
                className="mt-[6px] inline-block h-1 w-1 shrink-0 rounded-full bg-foreground-muted/70"
                aria-hidden="true"
              />
              <span className="min-w-0 break-words">{item}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function PrecisionChatStepsPanel({
  steps,
  recap = null,
  artifacts,
  drafts = [],
  activeArtifactKey = null,
  onOpenArtifact,
  onOpenDraft,
  onCreateDoc,
  onCreateOpenArtifact,
  onCreateDatabase,
  creatingArtifact = false,
  isZh,
  variant,
}: PrecisionChatStepsPanelProps) {
  const [expanded, setExpanded] = useState(variant === "rail");

  const resolvedArtifacts = useMemo<readonly ChatArtifactItem[]>(() => {
    if (artifacts) return artifacts;
    return drafts.map((d) => ({
      kind: "draft" as const,
      id: d.id,
      title:
        d.title?.trim() ||
        (isZh ? `未命名文档 · ${d.id.slice(0, 8)}` : `Untitled · ${d.id.slice(0, 8)}`),
      updatedAt: d.updated_at || d.created_at || 0,
      isInteractive: false,
      draft: d,
    }));
  }, [artifacts, drafts, isZh]);

  const handleOpen = (item: ChatArtifactItem) => {
    if (onOpenArtifact) {
      onOpenArtifact(item);
      return;
    }
    if (item.kind === "draft" && onOpenDraft) {
      onOpenDraft(item.draft);
    }
  };

  const hasSteps = steps.length > 0;
  const hasRecap = Boolean(recap?.summary);
  const hasArtifacts = resolvedArtifacts.length > 0;
  const canCreate = Boolean(onCreateDoc || onCreateOpenArtifact || onCreateDatabase);
  const showArtifactsSection = hasArtifacts || (variant === "rail" && canCreate);

  if (!hasSteps && !hasRecap && !showArtifactsSection) return null;

  const completedCount = steps.filter((s) => s.status === "completed").length;
  const activeStep =
    steps.find((s) => s.status === "in_progress") ??
    steps.find((s) => s.status !== "completed") ??
    steps[steps.length - 1];
  const progressPct = hasSteps
    ? Math.round((completedCount / steps.length) * 100)
    : 100;
  const allDone = hasSteps && completedCount === steps.length;

  if (variant === "bar") {
    const barHeadline =
      hasSteps && !allDone
        ? activeStep?.title
        : hasArtifacts
          ? resolvedArtifacts[0]?.title || (isZh ? "产物" : "Artifacts")
          : hasRecap
            ? recap!.summary
            : isZh
              ? "所有步骤已完成"
              : "All steps completed";

    return (
      <div
        className={cn(
          "flex shrink-0 flex-col border-b border-border-outline bg-background/85 px-3.5 py-2 @[900px]:hidden",
          // A long list scrolls in here, so the composer stays on screen
          expanded && "max-h-[70%]",
        )}
        data-testid="precision-chat-steps-bar"
      >
        <UnstyledAction
          className="flex w-full shrink-0 items-center justify-between gap-2 text-left"
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span className="inline-flex min-w-0 items-center gap-2 text-xs font-medium text-foreground">
            {hasSteps ? (
              <ListChecks
                size={14}
                strokeWidth={1.8}
                className={cn(
                  "shrink-0",
                  allDone ? "text-success" : "text-brand",
                )}
              />
            ) : (
              <Sparkles
                size={14}
                strokeWidth={1.8}
                className="shrink-0 text-foreground-muted"
              />
            )}
            <span className="truncate">{barHeadline}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5">
            {hasSteps ? (
              <Badge
                variant={allDone ? "success" : "outline"}
                size="sm"
                className="font-mono"
              >
                {completedCount}/{steps.length}
              </Badge>
            ) : hasArtifacts ? (
              <Badge variant="outline" size="sm" className="font-mono">
                {resolvedArtifacts.length}
              </Badge>
            ) : (
              <Badge variant="outline" size="sm">
                {isZh ? "摘要" : "Recap"}
              </Badge>
            )}
            {expanded ? (
              <ChevronDown
                size={14}
                strokeWidth={1.75}
                className="text-foreground-muted"
              />
            ) : (
              <ChevronRight
                size={14}
                strokeWidth={1.75}
                className="text-foreground-muted"
              />
            )}
          </span>
        </UnstyledAction>

        {expanded ? (
          <div
            data-testid="precision-chat-steps-bar-body"
            className="-mx-3.5 mt-2.5 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain border-t border-border-outline px-3.5 pt-2.5 pb-1 [&>*]:shrink-0"
          >
            {hasArtifacts || canCreate ? (
              <ArtifactsBlock
                items={resolvedArtifacts}
                activeArtifactKey={activeArtifactKey}
                onOpenArtifact={handleOpen}
                onCreateDoc={onCreateDoc}
                onCreateOpenArtifact={onCreateOpenArtifact}
                onCreateDatabase={onCreateDatabase}
                creatingArtifact={creatingArtifact}
                isZh={isZh}
                showLabel
              />
            ) : null}
            {hasRecap && recap ? (
              <div className={cn((hasArtifacts || canCreate) && "border-t border-border-outline pt-2.5")}>
                <RecapBlock
                  recap={recap}
                  isZh={isZh}
                  showLabel={hasSteps || hasArtifacts || canCreate}
                />
              </div>
            ) : null}
            {hasSteps ? (
              <div
                className={cn(
                  "flex flex-col gap-2",
                  (hasRecap || hasArtifacts || canCreate) &&
                    "border-t border-border-outline pt-2.5",
                )}
              >
                {hasRecap || hasArtifacts || canCreate ? (
                  <span className="text-[11px] font-semibold tracking-[0.04em] text-foreground-muted uppercase">
                    {isZh ? "执行步骤" : "Steps"}
                  </span>
                ) : null}
                {steps.map((step, idx) => (
                  <StepRow key={`${idx}-${step.title}`} step={step} />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  const railTitle = hasArtifacts
    ? isZh
      ? "产物与进展"
      : "Artifacts & Recap"
    : hasSteps && hasRecap
      ? isZh
        ? "进展与步骤"
        : "Recap & Steps"
      : hasSteps
        ? isZh
          ? "执行步骤"
          : "Steps"
        : hasRecap
          ? isZh
            ? "进展摘要"
            : "Recap"
          : isZh
            ? "产物"
            : "Artifacts";

  return (
    <aside
      className="hidden w-[290px] shrink-0 flex-col border-l border-border-outline bg-surface px-4 py-5 @[900px]:flex"
      data-testid="precision-chat-steps-rail"
    >
      <div className="flex max-h-full flex-col overflow-hidden rounded-xl border border-border-outline bg-background">
        <UnstyledAction
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-surface-hover/40"
          onClick={() => setExpanded((prev) => !prev)}
        >
          <span className="inline-flex min-w-0 items-center gap-2 text-xs font-semibold tracking-tight text-foreground">
            {hasSteps ? (
              <ListChecks
                size={14}
                strokeWidth={1.8}
                className={cn(
                  "shrink-0",
                  allDone ? "text-success" : "text-brand",
                )}
              />
            ) : (
              <Sparkles
                size={14}
                strokeWidth={1.8}
                className="shrink-0 text-brand"
              />
            )}
            <span className="truncate">{railTitle}</span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5">
            {hasSteps ? (
              <Badge
                variant={allDone ? "success" : "outline"}
                size="sm"
                className="font-mono"
              >
                {completedCount}/{steps.length}
              </Badge>
            ) : hasArtifacts ? (
              <Badge variant="outline" size="sm" className="font-mono">
                {resolvedArtifacts.length}
              </Badge>
            ) : recap && recap.turns > 0 ? (
              <Badge variant="outline" size="sm" className="font-mono">
                {isZh ? `${recap.turns} 轮` : `${recap.turns}t`}
              </Badge>
            ) : null}
            {expanded ? (
              <ChevronDown
                size={13}
                strokeWidth={1.75}
                className="text-foreground-muted"
              />
            ) : (
              <ChevronRight
                size={13}
                strokeWidth={1.75}
                className="text-foreground-muted"
              />
            )}
          </span>
        </UnstyledAction>

        {/* Subtle progress track when steps exist */}
        {hasSteps ? (
          <div className="h-[2px] w-full bg-border-outline/70">
            <div
              className={cn(
                "h-full transition-all duration-300",
                allDone ? "bg-success" : "bg-brand",
              )}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        ) : (
          <div className="h-px w-full bg-border-outline/70" />
        )}

        {expanded ? (
          <div
            data-testid="precision-chat-steps-rail-body"
            className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 py-3"
          >
            {showArtifactsSection ? (
              <ArtifactsBlock
                items={resolvedArtifacts}
                activeArtifactKey={activeArtifactKey}
                onOpenArtifact={handleOpen}
                onCreateDoc={onCreateDoc}
                onCreateOpenArtifact={onCreateOpenArtifact}
                onCreateDatabase={onCreateDatabase}
                creatingArtifact={creatingArtifact}
                isZh={isZh}
                showLabel
              />
            ) : null}
            {hasRecap && recap ? (
              <div
                className={cn(
                  showArtifactsSection && "border-t border-border-outline pt-3",
                )}
              >
                <RecapBlock
                  recap={recap}
                  isZh={isZh}
                  showLabel={hasSteps || showArtifactsSection}
                />
              </div>
            ) : null}
            {hasSteps ? (
              <div
                className={cn(
                  "flex flex-col gap-2.5",
                  (hasRecap || showArtifactsSection) &&
                    "border-t border-border-outline pt-3",
                )}
              >
                {hasRecap || showArtifactsSection ? (
                  <span className="text-[11px] font-semibold tracking-[0.04em] text-foreground-muted uppercase">
                    {isZh ? "执行步骤" : "Steps"}
                  </span>
                ) : null}
                {steps.map((step, idx) => (
                  <StepRow key={`${idx}-${step.title}`} step={step} />
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
