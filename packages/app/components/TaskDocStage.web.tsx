import React, { useMemo, useState } from "react";
import {
  CheckSquare,
  FileText,
  GitPullRequest,
  MessageSquare,
  Send,
  Square,
} from "lucide-react";
import type { CloudTaskStatus } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  Badge,
  Button,
  CardFrame,
  CardFrameHeader,
  CardPanel,
  Input,
  StatusDot,
  UnstyledAction,
  type StatusDotTone,
} from "@/components/odk-ui";

export interface TaskDocChecklistItem {
  id: string;
  label: string;
  checked: boolean;
}

export interface TaskDocComment {
  id: string;
  author: string;
  timestamp: string;
  body: string;
}

export interface TaskDocData {
  ref: string;
  title: string;
  status: CloudTaskStatus;
  assignee?: string;
  agentName?: string;
  machineName?: string;
  prLabel?: string;
  prUrl?: string;
  specMarkdown: string;
  checklist: TaskDocChecklistItem[];
  comments: TaskDocComment[];
}

export interface TaskDocStageProps {
  task?: TaskDocData;
  /** Controlled callback when an acceptance checklist item is toggled. */
  onToggleChecklistItem?: (itemId: string, nextChecked: boolean) => void;
  /** Optional callback when a new comment is submitted from the footer. */
  onAddComment?: (body: string) => void;
  className?: string;
}

const DEFAULT_TASK_DOC: TaskDocData = {
  ref: "OFF-159",
  title: "OffDesk workspace shell redesign & unified multi-list task rail",
  status: "in-progress",
  assignee: "Renyuan",
  agentName: "Claude Code",
  machineName: "mac-studio-m3",
  prLabel: "PR #412",
  specMarkdown: [
    "## Scope",
    "Unify local `ODK-*` agent sessions and Cloud team task lists (`OFF`, `ZAL`, `MKT`) under one calm Precision v3 shell.",
    "",
    "### Design constraints",
    "- Neutral surfaces with 1px hairlines; zero colored left borders or rainbow pastel badges.",
    "- Status communicates via 6px `.odk-dot` indicators paired with concise text.",
    "- Local `ODK-*` sessions work fully offline and can promote to any Cloud list in one step.",
  ].join("\n"),
  checklist: [
    {
      id: "ac-1",
      label: "Render Live Canvas stage with version pill, zoom controls, and artboard switcher",
      checked: true,
    },
    {
      id: "ac-2",
      label: "Display Task & Doc metadata grid (Assignee, Agent & Node, PR) and Markdown spec",
      checked: true,
    },
    {
      id: "ac-3",
      label: "Support interactive acceptance checklist toggles and comment thread footer",
      checked: false,
    },
    {
      id: "ac-4",
      label: "Keep local Agents, Files, and Terminal operational when Cloud is logged out",
      checked: false,
    },
  ],
  comments: [
    {
      id: "c-1",
      author: "Renyuan",
      timestamp: "12m ago",
      body: "Keep the right-hand stage crisp — monospace refs and 6px status dots only.",
    },
    {
      id: "c-2",
      author: "Claude Code",
      timestamp: "4m ago",
      body: "Updated stage headers and verified zero-border-stripe styling across light/dark.",
    },
  ],
};

function getStatusMeta(status: CloudTaskStatus, isZh: boolean): { dotTone: StatusDotTone; label: string } {
  switch (status) {
    case "in-progress":
      return { dotTone: "run", label: isZh ? "进行中" : "In Progress" };
    case "in-review":
      return { dotTone: "wa", label: isZh ? "待审核" : "In Review" };
    case "done":
      return { dotTone: "ok", label: isZh ? "已完成" : "Done" };
    case "canceled":
      return { dotTone: "idle", label: isZh ? "已取消" : "Canceled" };
    case "not-started":
    default:
      return { dotTone: "idle", label: isZh ? "未开始" : "Not Started" };
  }
}

function renderInlineCode(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          className="rounded border border-border-outline bg-background-secondary px-1.5 py-px font-mono text-[0.9em] text-foreground"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

interface MarkdownBlock {
  type: "h2" | "h3" | "p" | "ul" | "code";
  lines: string[];
}

function parseSimpleMarkdown(markdown: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const rawLines = markdown.split(/\r?\n/);
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i] ?? "";
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith("```")) {
      const codeLines: string[] = [];
      i += 1;
      while (i < rawLines.length && !(rawLines[i] ?? "").trim().startsWith("```")) {
        codeLines.push(rawLines[i] ?? "");
        i += 1;
      }
      i += 1;
      blocks.push({ type: "code", lines: codeLines });
      continue;
    }

    if (trimmed.startsWith("### ")) {
      blocks.push({ type: "h3", lines: [trimmed.slice(4)] });
      i += 1;
      continue;
    }

    if (trimmed.startsWith("## ")) {
      blocks.push({ type: "h2", lines: [trimmed.slice(3)] });
      i += 1;
      continue;
    }

    if (trimmed.startsWith("- ") || trimmed.startsWith("* ")) {
      const items: string[] = [];
      while (i < rawLines.length) {
        const current = (rawLines[i] ?? "").trim();
        if (current.startsWith("- ") || current.startsWith("* ")) {
          items.push(current.slice(2));
          i += 1;
        } else {
          break;
        }
      }
      blocks.push({ type: "ul", lines: items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < rawLines.length) {
      const current = (rawLines[i] ?? "").trim();
      if (
        !current ||
        current.startsWith("## ") ||
        current.startsWith("### ") ||
        current.startsWith("- ") ||
        current.startsWith("* ") ||
        current.startsWith("```")
      ) {
        break;
      }
      paraLines.push(current);
      i += 1;
    }
    blocks.push({ type: "p", lines: [paraLines.join(" ")] });
  }

  return blocks;
}

export function TaskDocStage({
  task = DEFAULT_TASK_DOC,
  onToggleChecklistItem,
  onAddComment,
  className,
}: TaskDocStageProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [localCheckedOverrides, setLocalCheckedOverrides] = useState<Record<string, boolean>>({});
  const [localComments, setLocalComments] = useState<TaskDocComment[]>([]);
  const [draftComment, setDraftComment] = useState("");

  const statusMeta = getStatusMeta(task.status, isZh);

  const checklist = useMemo(
    () =>
      task.checklist.map((item) => ({
        ...item,
        checked:
          onToggleChecklistItem !== undefined
            ? item.checked
            : (localCheckedOverrides[item.id] ?? item.checked),
      })),
    [task.checklist, localCheckedOverrides, onToggleChecklistItem],
  );

  const completedCount = checklist.filter((item) => item.checked).length;
  const allComments = useMemo(
    () => [...task.comments, ...localComments],
    [task.comments, localComments],
  );
  const markdownBlocks = useMemo(
    () => parseSimpleMarkdown(task.specMarkdown),
    [task.specMarkdown],
  );

  const handleToggle = (item: TaskDocChecklistItem) => {
    const next = !item.checked;
    if (onToggleChecklistItem) {
      onToggleChecklistItem(item.id, next);
    } else {
      setLocalCheckedOverrides((prev) => ({ ...prev, [item.id]: next }));
    }
  };

  const handleSubmitComment = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = draftComment.trim();
    if (!trimmed) return;
    if (onAddComment) {
      onAddComment(trimmed);
    } else {
      setLocalComments((prev) => [
        ...prev,
        {
          id: `local-comment-${prev.length + 1}`,
          author: task.assignee ?? (isZh ? "你" : "You"),
          timestamp: isZh ? "刚刚" : "Just now",
          body: trimmed,
        },
      ]);
    }
    setDraftComment("");
  };

  return (
    <section
      data-testid="task-doc-stage"
      aria-label={`${t("stage.task")} & ${t("stage.doc")}`}
      className={cn(
        "flex h-full min-h-0 flex-col overflow-hidden bg-background-secondary text-foreground",
        className,
      )}
    >
      {/* Header: Ref + 6px status dot + title */}
      <header className="flex flex-col gap-2 border-b border-border-outline bg-surface px-3.5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileText size={14} strokeWidth={1.75} className="text-foreground-muted" />
            <Badge
              variant="mono"
              data-testid="task-doc-ref"
              className="font-semibold text-foreground"
            >
              {task.ref}
            </Badge>
          </div>

          <span
            data-testid="task-doc-status"
            className="inline-flex items-center gap-1.5 font-sans text-xs text-foreground-secondary"
          >
            <StatusDot tone={statusMeta.dotTone} size="xs" />
            <span>{statusMeta.label}</span>
          </span>
        </div>

        <h2 className="m-0 font-sans text-[14.5px] font-semibold leading-snug text-foreground">
          {task.title}
        </h2>
      </header>

      {/* Scrollable body: Metadata grid + Markdown spec + Interactive checklist */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3.5">
        {/* Metadata grid */}
        <dl
          data-testid="task-doc-metadata"
          className="m-0 grid grid-cols-3 divide-x divide-border-outline overflow-hidden rounded-xl border border-border-outline bg-surface"
        >
          <div className="min-w-0 px-2.5 py-2">
            <dt className="mb-1 font-sans text-[11px] text-foreground-muted">
              {isZh ? "负责人" : "Assignee"}
            </dt>
            <dd className="m-0 truncate font-sans text-xs font-medium text-foreground">
              {task.assignee ?? (isZh ? "未指派" : "Unassigned")}
            </dd>
          </div>

          <div className="min-w-0 px-2.5 py-2">
            <dt className="mb-1 font-sans text-[11px] text-foreground-muted">
              {isZh ? "Agent 与节点" : "Agent & Node"}
            </dt>
            <dd className="m-0 flex min-w-0 items-center gap-1.5 font-mono text-[11.5px] text-foreground-secondary">
              <StatusDot tone={task.agentName ? "run" : "idle"} size="xs" />
              <span className="truncate">
                {task.agentName
                  ? task.machineName
                    ? `${task.agentName} · ${task.machineName}`
                    : task.agentName
                  : (task.machineName ?? "—")}
              </span>
            </dd>
          </div>

          <div className="min-w-0 px-2.5 py-2">
            <dt className="mb-1 font-sans text-[11px] text-foreground-muted">
              PR
            </dt>
            <dd className="m-0 flex items-center gap-1.5 truncate font-mono text-[11.5px] text-foreground-secondary">
              {task.prLabel ? (
                <>
                  <GitPullRequest
                    size={12}
                    strokeWidth={1.75}
                    className="shrink-0 text-foreground-muted"
                  />
                  {task.prUrl ? (
                    <a
                      href={task.prUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="truncate text-brand no-underline hover:underline"
                    >
                      {task.prLabel}
                    </a>
                  ) : (
                    <span className="truncate">{task.prLabel}</span>
                  )}
                </>
              ) : (
                <span className="text-foreground-muted">—</span>
              )}
            </dd>
          </div>
        </dl>

        {/* Markdown spec body */}
        <article
          data-testid="task-doc-spec"
          className="odk-selectable flex flex-col gap-2.5 rounded-xl border border-border-outline bg-surface px-3.5 py-3 font-sans text-[13px] leading-relaxed text-foreground-secondary"
        >
          {markdownBlocks.map((block, index) => {
            if (block.type === "h2") {
              return (
                <h3
                  key={index}
                  className="m-0 mt-0.5 font-sans text-[12.5px] font-semibold text-foreground"
                >
                  {renderInlineCode(block.lines[0] ?? "")}
                </h3>
              );
            }
            if (block.type === "h3") {
              return (
                <h4
                  key={index}
                  className="m-0 mt-0.5 font-sans text-[11.5px] font-semibold text-foreground-muted"
                >
                  {renderInlineCode(block.lines[0] ?? "")}
                </h4>
              );
            }
            if (block.type === "ul") {
              return (
                <ul
                  key={index}
                  className="m-0 flex list-disc flex-col gap-1 pl-4"
                >
                  {block.lines.map((line, li) => (
                    <li key={li}>{renderInlineCode(line)}</li>
                  ))}
                </ul>
              );
            }
            if (block.type === "code") {
              return (
                <pre
                  key={index}
                  className="m-0 overflow-x-auto rounded-lg bg-background-secondary px-3 py-2.5 font-mono text-[11.5px] leading-normal text-foreground-secondary"
                >
                  <code>{block.lines.join("\n")}</code>
                </pre>
              );
            }
            return (
              <p key={index} className="m-0">
                {renderInlineCode(block.lines[0] ?? "")}
              </p>
            );
          })}
        </article>

        {/* Interactive acceptance checklist */}
        <section
          data-testid="task-doc-checklist"
          aria-label={isZh ? "验收清单" : "Acceptance Checklist"}
        >
          <CardFrame>
            <CardFrameHeader className="flex-row items-center justify-between px-3 py-2">
              <span className="font-sans text-xs font-semibold text-foreground-secondary">
                {isZh ? "验收清单" : "Acceptance Checklist"}
              </span>
              <Badge variant="mono">
                {completedCount} / {checklist.length}
              </Badge>
            </CardFrameHeader>

            <CardPanel className="flex flex-col divide-y divide-border-outline overflow-hidden p-0">
              {checklist.map((item) => (
                <UnstyledAction
                  key={item.id}
                  role="checkbox"
                  aria-checked={item.checked}
                  data-testid={`task-doc-check-${item.id}`}
                  onClick={() => handleToggle(item)}
                  className={cn(
                    "flex w-full items-start gap-2.5 px-3 py-2.5 text-left text-[12.5px] leading-snug transition-colors hover:bg-surface-hover/50",
                    item.checked
                      ? "text-foreground-muted line-through"
                      : "text-foreground",
                  )}
                >
                  {item.checked ? (
                    <CheckSquare
                      size={15}
                      strokeWidth={1.8}
                      className="mt-0.5 shrink-0 text-brand"
                    />
                  ) : (
                    <Square
                      size={15}
                      strokeWidth={1.75}
                      className="mt-0.5 shrink-0 text-foreground-muted"
                    />
                  )}
                  <span>{item.label}</span>
                </UnstyledAction>
              ))}
            </CardPanel>
          </CardFrame>
        </section>
      </div>

      {/* Comments footer */}
      <footer
        data-testid="task-doc-comments"
        className="flex flex-col gap-2.5 border-t border-border-outline bg-surface px-3.5 py-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 font-sans text-[11.5px] font-semibold text-foreground-muted">
            <MessageSquare size={13} strokeWidth={1.75} />
            <span>{isZh ? "评论" : "Comments"}</span>
          </span>
          <span className="font-mono text-[11px] text-foreground-muted">
            {allComments.length}
          </span>
        </div>

        {allComments.length > 0 ? (
          <div className="flex max-h-36 flex-col gap-2 overflow-y-auto">
            {allComments.map((comment) => (
              <div
                key={comment.id}
                className="rounded-lg bg-background-secondary px-2.5 py-2"
              >
                <div className="mb-0.5 flex items-center justify-between gap-2">
                  <span className="font-sans text-[11px] font-semibold text-foreground">
                    {comment.author}
                  </span>
                  <span className="font-mono text-[10.5px] text-foreground-muted">
                    {comment.timestamp}
                  </span>
                </div>
                <p className="m-0 font-sans text-xs leading-snug text-foreground-secondary">
                  {comment.body}
                </p>
              </div>
            ))}
          </div>
        ) : null}

        <form
          onSubmit={handleSubmitComment}
          className="flex items-center gap-1.5"
        >
          <Input
            type="text"
            size="sm"
            value={draftComment}
            onChange={(e) => setDraftComment(e.target.value)}
            placeholder={isZh ? "添加评论或上下文备注…" : "Add a comment or context note…"}
            className="text-xs"
          />
          <Button
            type="submit"
            variant="secondary"
            size="sm"
            disabled={!draftComment.trim()}
            aria-label={isZh ? "发送评论" : "Post comment"}
          >
            <Send size={12} strokeWidth={1.75} />
            <span>{isZh ? "发送" : "Post"}</span>
          </Button>
        </form>
      </footer>
    </section>
  );
}

export default TaskDocStage;
