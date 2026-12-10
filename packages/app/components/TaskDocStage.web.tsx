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
import { colors } from "@/lib/colors";
import { useI18n } from "@/lib/i18n";
import { rem } from "@/lib/rem";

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

function getStatusMeta(status: CloudTaskStatus, isZh: boolean): { dotClass: string; label: string } {
  switch (status) {
    case "in-progress":
      return { dotClass: "odk-dot run", label: isZh ? "进行中" : "In Progress" };
    case "in-review":
      return { dotClass: "odk-dot wa", label: isZh ? "评审中" : "In Review" };
    case "done":
      return { dotClass: "odk-dot ok", label: isZh ? "已完成" : "Done" };
    case "not-started":
    default:
      return { dotClass: "odk-dot", label: isZh ? "未开始" : "Not Started" };
  }
}

function renderInlineCode(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={idx}
          style={{
            fontFamily: "var(--font-mono)",
            fontSize: "0.9em",
            padding: "1px 5px",
            borderRadius: 3,
            background: colors.bg1,
            border: `1px solid ${colors.lineSoft}`,
            color: colors.fg0,
          }}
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
      className={className}
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        background: colors.bg0,
        color: colors.fg0,
        border: `1px solid ${colors.lineSoft}`,
        borderRadius: 6,
        overflow: "hidden",
      }}
    >
      {/* Header: Ref + 6px status dot + title */}
      <header
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          padding: "12px 14px",
          background: colors.bg2,
          borderBottom: `1px solid ${colors.lineSoft}`,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <FileText size={14} strokeWidth={1.75} style={{ color: colors.fg2 }} />
            <span
              data-testid="task-doc-ref"
              className="odk-chip"
              style={{
                fontFamily: "var(--font-mono)",
                fontWeight: 600,
                color: colors.fg0,
              }}
            >
              {task.ref}
            </span>
          </div>

          <span
            data-testid="task-doc-status"
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontFamily: "var(--font-display)",
              fontSize: rem(11.5),
              color: colors.fg1,
            }}
          >
            <span className={statusMeta.dotClass} aria-hidden="true" />
            <span>{statusMeta.label}</span>
          </span>
        </div>

        <h2
          style={{
            margin: 0,
            fontFamily: "var(--font-sans)",
            fontSize: rem(14.5),
            fontWeight: 600,
            lineHeight: 1.35,
            color: colors.fg0,
          }}
        >
          {task.title}
        </h2>
      </header>

      {/* Scrollable body: Metadata grid + Markdown spec + Interactive checklist */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "14px",
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        {/* Metadata grid */}
        <dl
          data-testid="task-doc-metadata"
          style={{
            margin: 0,
            display: "grid",
            gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
            gap: 1,
            background: colors.lineSoft,
            border: `1px solid ${colors.lineSoft}`,
            borderRadius: 6,
            overflow: "hidden",
          }}
        >
          <div style={{ padding: "8px 10px", background: colors.bg2, minWidth: 0 }}>
            <dt
              style={{
                fontFamily: "var(--font-display)",
                fontSize: rem(10.5),
                color: colors.fg3,
                marginBottom: 4,
              }}
            >
              {isZh ? "负责人" : "Assignee"}
            </dt>
            <dd
              style={{
                margin: 0,
                fontFamily: "var(--font-sans)",
                fontSize: rem(12),
                fontWeight: 500,
                color: colors.fg0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {task.assignee ?? (isZh ? "未指派" : "Unassigned")}
            </dd>
          </div>

          <div style={{ padding: "8px 10px", background: colors.bg2, minWidth: 0 }}>
            <dt
              style={{
                fontFamily: "var(--font-display)",
                fontSize: rem(10.5),
                color: colors.fg3,
                marginBottom: 4,
              }}
            >
              {isZh ? "Agent 与节点" : "Agent & Node"}
            </dt>
            <dd
              style={{
                margin: 0,
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontFamily: "var(--font-mono)",
                fontSize: rem(11.5),
                color: colors.fg1,
                minWidth: 0,
              }}
            >
              <span
                className={task.agentName ? "odk-dot run" : "odk-dot"}
                aria-hidden="true"
              />
              <span
                style={{
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                {task.agentName
                  ? task.machineName
                    ? `${task.agentName} · ${task.machineName}`
                    : task.agentName
                  : (task.machineName ?? "—")}
              </span>
            </dd>
          </div>

          <div style={{ padding: "8px 10px", background: colors.bg2, minWidth: 0 }}>
            <dt
              style={{
                fontFamily: "var(--font-display)",
                fontSize: rem(10.5),
                color: colors.fg3,
                marginBottom: 4,
              }}
            >
              PR
            </dt>
            <dd
              style={{
                margin: 0,
                display: "flex",
                alignItems: "center",
                gap: 5,
                fontFamily: "var(--font-mono)",
                fontSize: rem(11.5),
                color: colors.fg1,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              {task.prLabel ? (
                <>
                  <GitPullRequest size={12} strokeWidth={1.75} style={{ color: colors.fg2, flexShrink: 0 }} />
                  {task.prUrl ? (
                    <a
                      href={task.prUrl}
                      target="_blank"
                      rel="noreferrer"
                      style={{ color: "var(--color-brand, #4F46E5)", textDecoration: "none" }}
                    >
                      {task.prLabel}
                    </a>
                  ) : (
                    <span>{task.prLabel}</span>
                  )}
                </>
              ) : (
                <span style={{ color: colors.fg3 }}>—</span>
              )}
            </dd>
          </div>
        </dl>

        {/* Markdown spec body */}
        <article
          data-testid="task-doc-spec"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 10,
            padding: "12px 14px",
            background: colors.bg2,
            border: `1px solid ${colors.lineSoft}`,
            borderRadius: 6,
            fontFamily: "var(--font-sans)",
            fontSize: rem(13),
            lineHeight: 1.6,
            color: colors.fg1,
          }}
        >
          {markdownBlocks.map((block, index) => {
            if (block.type === "h2") {
              return (
                <h3
                  key={index}
                  style={{
                    margin: "2px 0 0",
                    fontFamily: "var(--font-display)",
                    fontSize: rem(12.5),
                    fontWeight: 600,
                    color: colors.fg0,
                  }}
                >
                  {renderInlineCode(block.lines[0] ?? "")}
                </h3>
              );
            }
            if (block.type === "h3") {
              return (
                <h4
                  key={index}
                  style={{
                    margin: "2px 0 0",
                    fontFamily: "var(--font-display)",
                    fontSize: rem(11.5),
                    fontWeight: 600,
                    color: colors.fg2,
                  }}
                >
                  {renderInlineCode(block.lines[0] ?? "")}
                </h4>
              );
            }
            if (block.type === "ul") {
              return (
                <ul
                  key={index}
                  style={{
                    margin: 0,
                    paddingLeft: 18,
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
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
                  style={{
                    margin: 0,
                    padding: "10px 12px",
                    borderRadius: 4,
                    background: colors.bg1,
                    border: `1px solid ${colors.lineSoft}`,
                    fontFamily: "var(--font-mono)",
                    fontSize: rem(11.5),
                    lineHeight: 1.5,
                    color: colors.fg1,
                    overflowX: "auto",
                  }}
                >
                  <code>{block.lines.join("\n")}</code>
                </pre>
              );
            }
            return (
              <p key={index} style={{ margin: 0 }}>
                {renderInlineCode(block.lines[0] ?? "")}
              </p>
            );
          })}
        </article>

        {/* Interactive acceptance checklist */}
        <section
          data-testid="task-doc-checklist"
          aria-label={isZh ? "验收清单" : "Acceptance Checklist"}
          style={{
            display: "flex",
            flexDirection: "column",
            background: colors.bg2,
            border: `1px solid ${colors.lineSoft}`,
            borderRadius: 6,
            overflow: "hidden",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "8px 12px",
              borderBottom: `1px solid ${colors.lineSoft}`,
              background: colors.bg1,
            }}
          >
            <span
              style={{
                fontFamily: "var(--font-display)",
                fontSize: rem(11.5),
                fontWeight: 600,
                color: colors.fg1,
              }}
            >
              {isZh ? "验收清单" : "Acceptance Checklist"}
            </span>
            <span
              className="odk-chip"
              style={{ fontFamily: "var(--font-mono)", color: colors.fg2 }}
            >
              {completedCount} / {checklist.length}
            </span>
          </div>

          <div style={{ display: "flex", flexDirection: "column" }}>
            {checklist.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                role="checkbox"
                aria-checked={item.checked}
                data-testid={`task-doc-check-${item.id}`}
                onClick={() => handleToggle(item)}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: 9,
                  width: "100%",
                  padding: "9px 12px",
                  border: 0,
                  borderTop: idx > 0 ? `1px solid ${colors.lineSoft}` : 0,
                  background: "transparent",
                  textAlign: "left",
                  cursor: "pointer",
                  fontFamily: "var(--font-sans)",
                  fontSize: rem(12.5),
                  lineHeight: 1.45,
                  color: item.checked ? colors.fg3 : colors.fg0,
                  textDecoration: item.checked ? "line-through" : "none",
                }}
              >
                {item.checked ? (
                  <CheckSquare
                    size={15}
                    strokeWidth={1.8}
                    style={{
                      color: "var(--color-brand, #4F46E5)",
                      flexShrink: 0,
                      marginTop: 2,
                    }}
                  />
                ) : (
                  <Square
                    size={15}
                    strokeWidth={1.75}
                    style={{ color: colors.fg3, flexShrink: 0, marginTop: 2 }}
                  />
                )}
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Comments footer */}
      <footer
        data-testid="task-doc-comments"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 10,
          padding: "10px 14px",
          background: colors.bg2,
          borderTop: `1px solid ${colors.lineSoft}`,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontFamily: "var(--font-display)",
              fontSize: rem(11.5),
              fontWeight: 600,
              color: colors.fg2,
            }}
          >
            <MessageSquare size={13} strokeWidth={1.75} />
            <span>{isZh ? "评论" : "Comments"}</span>
          </span>
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: rem(11),
              color: colors.fg3,
            }}
          >
            {allComments.length}
          </span>
        </div>

        {allComments.length > 0 ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, maxHeight: 140, overflowY: "auto" }}>
            {allComments.map((comment) => (
              <div
                key={comment.id}
                style={{
                  padding: "7px 10px",
                  borderRadius: 4,
                  background: colors.bg1,
                  border: `1px solid ${colors.lineSoft}`,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 3,
                  }}
                >
                  <span
                    style={{
                      fontFamily: "var(--font-display)",
                      fontSize: rem(11),
                      fontWeight: 600,
                      color: colors.fg0,
                    }}
                  >
                    {comment.author}
                  </span>
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: rem(10.5),
                      color: colors.fg3,
                    }}
                  >
                    {comment.timestamp}
                  </span>
                </div>
                <p
                  style={{
                    margin: 0,
                    fontFamily: "var(--font-sans)",
                    fontSize: rem(12),
                    lineHeight: 1.45,
                    color: colors.fg1,
                  }}
                >
                  {comment.body}
                </p>
              </div>
            ))}
          </div>
        ) : null}

        <form
          onSubmit={handleSubmitComment}
          style={{ display: "flex", alignItems: "center", gap: 6 }}
        >
          <input
            type="text"
            className="odk-input"
            value={draftComment}
            onChange={(e) => setDraftComment(e.target.value)}
            placeholder={isZh ? "添加评论或上下文备注…" : "Add a comment or context note…"}
            style={{ height: 32, fontSize: rem(12), fontFamily: "var(--font-sans)" }}
          />
          <button
            type="submit"
            className="odk-btn odk-btn--sm odk-btn--secondary"
            disabled={!draftComment.trim()}
            aria-label={isZh ? "发送评论" : "Post comment"}
            style={{ flexShrink: 0, gap: 5 }}
          >
            <Send size={12} strokeWidth={1.75} />
            <span>{isZh ? "发送" : "Post"}</span>
          </button>
        </form>
      </footer>
    </section>
  );
}

export default TaskDocStage;
