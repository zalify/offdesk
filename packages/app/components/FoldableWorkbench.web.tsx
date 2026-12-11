import React, { useEffect, useMemo, useState } from "react";
import type {
  CloudCanvasSummary,
  CloudDocSummary,
  CloudTaskItem,
  CloudTaskList,
  CloudTaskStatus,
} from "@offdesk/shared";
import {
  Check,
  CheckSquare,
  ChevronDown,
  FileText,
  Layers,
  MessageSquare,
  Radio,
  Server,
  Terminal,
  X,
  ZoomIn,
  ZoomOut,
  Send,
  ArrowUpRight,
} from "lucide-react";
import {
  MOCK_CLOUD_CANVASES,
  MOCK_CLOUD_DOCS,
  MOCK_CLOUD_TASK_LISTS,
  MOCK_CLOUD_TASKS,
} from "../lib/cloudMockData";
import { useI18n } from "../lib/i18n";
import { PrecisionFilesView } from "./PrecisionFilesView.web";
import "./Primitives.css";

// ── Layout Breakpoints & Hinge-Safe Split Math ──────────────────────────

export type MobileFormFactor = "phone" | "foldable" | "desktop";

export const PHONE_MAX_WIDTH = 679;
export const FOLDABLE_MIN_WIDTH = 680;
export const FOLDABLE_MAX_WIDTH = 1024;

export const FOLDABLE_RAIL_WIDTH = 56;
export const FOLDABLE_HINGE_WIDTH = 10;

/**
 * Classify viewport into phone (<680px), foldable (680px–1024px), or desktop (>1024px).
 */
export function resolveMobileFormFactor(
  width: number,
  _height: number,
): MobileFormFactor {
  if (!Number.isFinite(width) || width < FOLDABLE_MIN_WIDTH) {
    return "phone";
  }
  if (width <= FOLDABLE_MAX_WIDTH) {
    return "foldable";
  }
  return "desktop";
}

export interface HingeSafeSplitOptions {
  railWidth?: number;
  hingeWidth?: number;
  leftRatio?: number;
  minPaneWidth?: number;
}

export interface HingeSafeSplitLayout {
  railWidth: number;
  hingeWidth: number;
  leftPaneWidth: number;
  rightPaneWidth: number;
  totalContentWidth: number;
  hingeOffsetX: number;
}

/**
 * Compute hinge-safe dual-pane dimensions for unfolded foldable displays.
 * When `leftRatio` is omitted, aligns the 10px center spine directly over the
 * physical fold at `viewportWidth / 2` (clamped by `minPaneWidth`).
 */
export function calculateHingeSafeSplit(
  viewportWidth: number,
  options: HingeSafeSplitOptions = {},
): HingeSafeSplitLayout {
  const railWidth = Math.max(0, Math.floor(options.railWidth ?? FOLDABLE_RAIL_WIDTH));
  const hingeWidth = Math.max(0, Math.floor(options.hingeWidth ?? FOLDABLE_HINGE_WIDTH));
  const minPaneWidth = Math.max(0, Math.floor(options.minPaneWidth ?? 220));
  const safeViewport = Number.isFinite(viewportWidth) ? Math.max(0, Math.floor(viewportWidth)) : 0;
  const usableWidth = Math.max(0, safeViewport - railWidth - hingeWidth);

  if (usableWidth === 0) {
    return {
      railWidth,
      hingeWidth,
      leftPaneWidth: 0,
      rightPaneWidth: 0,
      totalContentWidth: 0,
      hingeOffsetX: railWidth,
    };
  }

  let rawLeft: number;
  if (typeof options.leftRatio === "number" && Number.isFinite(options.leftRatio)) {
    const clampedRatio = Math.min(0.85, Math.max(0.15, options.leftRatio));
    rawLeft = Math.round(usableWidth * clampedRatio);
  } else {
    // Center the hinge spine on the physical fold (viewportWidth / 2)
    const physicalHingeLeft = Math.floor((safeViewport - hingeWidth) / 2);
    rawLeft = physicalHingeLeft - railWidth;
  }

  const effectiveMin = usableWidth >= minPaneWidth * 2 ? minPaneWidth : Math.floor(usableWidth / 2);
  const leftPaneWidth = Math.min(usableWidth - effectiveMin, Math.max(effectiveMin, rawLeft));
  const rightPaneWidth = usableWidth - leftPaneWidth;

  return {
    railWidth,
    hingeWidth,
    leftPaneWidth,
    rightPaneWidth,
    totalContentWidth: usableWidth,
    hingeOffsetX: railWidth + leftPaneWidth,
  };
}

// ── Multi-Task-List Filtering Helpers (M6 Bottom Sheet) ────────────────

export type TaskListFilterKey = "ALL" | string;

export interface TaskListSheetOption {
  key: TaskListFilterKey;
  label: string;
  sublabel: string;
  kind: "all" | "personal" | "team";
  count: number;
}

export function filterTasksByList(
  tasks: readonly CloudTaskItem[],
  listKey: TaskListFilterKey,
  query = "",
): CloudTaskItem[] {
  const normalizedQuery = query.trim().toLowerCase();
  return tasks.filter((task) => {
    if (listKey !== "ALL" && task.listKey !== listKey) {
      return false;
    }
    if (!normalizedQuery) return true;
    return (
      task.ref.toLowerCase().includes(normalizedQuery) ||
      task.title.toLowerCase().includes(normalizedQuery) ||
      task.listKey.toLowerCase().includes(normalizedQuery) ||
      (task.agentName?.toLowerCase().includes(normalizedQuery) ?? false)
    );
  });
}

export function buildTaskListSheetOptions(
  lists: readonly CloudTaskList[],
  tasks: readonly CloudTaskItem[],
  labels: { all: string; personalLocal: string } = {
    all: "All Tasks",
    personalLocal: "Personal (Local)",
  },
): TaskListSheetOption[] {
  const options: TaskListSheetOption[] = [
    {
      key: "ALL",
      label: labels.all,
      sublabel: "Personal + Cloud",
      kind: "all",
      count: tasks.length,
    },
  ];

  for (const list of lists) {
    const count = tasks.filter((t) => t.listKey === list.key).length;
    options.push({
      key: list.key,
      label: list.kind === "personal" ? labels.personalLocal : list.name,
      sublabel: list.kind === "personal" ? list.key : `${list.orgSlug} · ${list.key}`,
      kind: list.kind,
      count,
    });
  }

  return options;
}

// ── Shared Visual Helpers ──────────────────────────────────────────────

type PhoneTabId = "chat" | "tasks" | "docs-canvas" | "relay";
type FoldableRailId = "chat" | "tasks" | "canvas" | "nodes";
type FoldableRightTabId = "canvas" | "task-doc" | "terminal";

const TOUCH_KEYBAR_KEYS = [
  { id: "esc", label: "Esc", sequence: "\u001b" },
  { id: "tab", label: "Tab", sequence: "\t" },
  { id: "ctrl-c", label: "^C", sequence: "\u0003" },
  { id: "up", label: "↑", sequence: "\u001b[A" },
  { id: "down", label: "↓", sequence: "\u001b[B" },
  { id: "cmd-k", label: "⌘K", sequence: "CMD_K" },
] as const;

function statusDotClass(status: CloudTaskStatus): string {
  switch (status) {
    case "in-progress":
      return "odk-dot run";
    case "in-review":
      return "odk-dot wa";
    case "done":
      return "odk-dot ok";
    default:
      return "odk-dot";
  }
}

function OffsetOMark({ size = 24 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-label="OffDesk"
      style={{ display: "block", flexShrink: 0 }}
    >
      <rect
        x="2"
        y="2"
        width="20"
        height="20"
        rx="5"
        stroke="var(--color-brand, #4F46E5)"
        strokeWidth="2"
      />
      <circle
        cx="13.5"
        cy="12"
        r="4.5"
        stroke="rgb(var(--color-fg-0))"
        strokeWidth="2"
      />
    </svg>
  );
}

// ── Component Props ────────────────────────────────────────────────────

export interface FoldableWorkbenchProps {
  /** Optional explicit viewport width (useful for previews & deterministic tests). */
  viewportWidth?: number;
  /** Optional explicit viewport height. */
  viewportHeight?: number;
  tasks?: CloudTaskItem[];
  lists?: CloudTaskList[];
  docs?: CloudDocSummary[];
  canvases?: CloudCanvasSummary[];
  pendingCommand?: string;
  onApproveCommand?: (command: string) => void;
  onDeclineCommand?: (command: string) => void;
  onSendTerminalKey?: (keyLabel: string, sequence: string) => void;
  onMoveToCloud?: (task: CloudTaskItem) => void;
  className?: string;
}

export function FoldableWorkbench({
  viewportWidth,
  viewportHeight,
  tasks = MOCK_CLOUD_TASKS,
  lists = MOCK_CLOUD_TASK_LISTS,
  docs = MOCK_CLOUD_DOCS,
  canvases = MOCK_CLOUD_CANVASES,
  pendingCommand = "pnpm --filter @offdesk/app exec tsc --noEmit",
  onApproveCommand,
  onDeclineCommand,
  onSendTerminalKey,
  onMoveToCloud,
  className,
}: FoldableWorkbenchProps) {
  const { t } = useI18n();

  const [measuredViewport, setMeasuredViewport] = useState<{ w: number; h: number }>(() => {
    if (typeof window !== "undefined") {
      return { w: window.innerWidth, h: window.innerHeight };
    }
    return { w: 390, h: 844 };
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (viewportWidth !== undefined && viewportHeight !== undefined) return;
    const onResize = () => {
      setMeasuredViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [viewportWidth, viewportHeight]);

  const effectiveWidth = viewportWidth ?? measuredViewport.w;
  const effectiveHeight = viewportHeight ?? measuredViewport.h;
  const formFactor = resolveMobileFormFactor(effectiveWidth, effectiveHeight);

  // Shared interactive state
  const [activeListKey, setActiveListKey] = useState<TaskListFilterKey>("ALL");
  const [listSheetOpen, setListSheetOpen] = useState(false);
  const [confirmState, setConfirmState] = useState<"pending" | "approved" | "declined">("pending");

  // Phone-specific state (M1–M6)
  const [phoneTab, setPhoneTab] = useState<PhoneTabId>("chat");
  const [fullScreenCanvas, setFullScreenCanvas] = useState<CloudCanvasSummary | null>(null);
  const [canvasZoom, setCanvasZoom] = useState(100);

  // Foldable-specific state (F1–F3)
  const [foldableRail, setFoldableRail] = useState<FoldableRailId>("chat");
  const [foldableRightTab, setFoldableRightTab] = useState<FoldableRightTabId>("canvas");
  const [selectedTaskId, setSelectedTaskId] = useState<string>(
    () => tasks.find((item) => item.ref === "OFF-159")?.id ?? tasks[0]?.id ?? "",
  );
  const [chatInput, setChatInput] = useState("");
  const [terminalLines, setTerminalLines] = useState<string[]>([
    "$ offdesk relay status",
    "route: direct (mac-studio-m3 · 4ms)",
    "$ pnpm --filter @offdesk/app test FoldableWorkbench.test.ts",
    "PASS  packages/app/components/FoldableWorkbench.test.ts",
  ]);

  const odkThreads = useMemo(
    () => tasks.filter((item) => item.listKey === "ODK" || item.isLocalOnly),
    [tasks],
  );

  const filteredTasks = useMemo(
    () => filterTasksByList(tasks, activeListKey),
    [tasks, activeListKey],
  );

  const sheetOptions = useMemo(
    () =>
      buildTaskListSheetOptions(lists, tasks, {
        all: t("tasks.all"),
        personalLocal: t("tasks.personalLocal"),
      }),
    [lists, tasks, t],
  );

  const activeListOption = useMemo(
    () => sheetOptions.find((opt) => opt.key === activeListKey) ?? sheetOptions[0],
    [sheetOptions, activeListKey],
  );

  const selectedTask = useMemo(
    () => tasks.find((item) => item.id === selectedTaskId) ?? tasks[0],
    [tasks, selectedTaskId],
  );

  const activeCanvas = canvases[0];
  const activeDoc =
    docs.find((d) => d.taskRef === selectedTask?.ref) ?? docs[0];

  const handleConfirmDecision = (decision: "approved" | "declined") => {
    setConfirmState(decision);
    if (decision === "approved") {
      onApproveCommand?.(pendingCommand);
    } else {
      onDeclineCommand?.(pendingCommand);
    }
  };

  const handleTerminalKey = (label: string, sequence: string) => {
    setTerminalLines((prev) => [...prev.slice(-14), `› key [${label}]`]);
    onSendTerminalKey?.(label, sequence);
  };

  // Neutral confirmation card (shared between Phone M1 and Foldable Chat)
  const renderConfirmCard = () => {
    if (confirmState !== "pending") return null;
    return (
      <div className="odk-confirm" data-testid="pinned-confirm-card">
        <div className="odk-confirm-hd">
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span className="odk-dot wa" />
            <span>{t("confirm.approvalRequired")}</span>
          </span>
          <span className="odk-chip">{t("relay.remoteApproval")}</span>
        </div>
        <pre className="odk-confirm-cmd">{pendingCommand}</pre>
        <div className="odk-confirm-ft">
          <button
            type="button"
            className="odk-btn odk-btn--xs odk-btn--ghost"
            onClick={() => handleConfirmDecision("declined")}
          >
            {t("confirm.decline")}
          </button>
          <button
            type="button"
            className="odk-btn odk-btn--xs"
            style={{
              background: "var(--color-brand, #4F46E5)",
              color: "var(--color-on-brand, #FFFFFF)",
              borderColor: "transparent",
              fontWeight: 600,
            }}
            onClick={() => handleConfirmDecision("approved")}
          >
            {t("confirm.approve")}
          </button>
        </div>
      </div>
    );
  };

  // Interactive Canvas Stage Preview (shared by Foldable F1 and Phone Full-Screen M3)
  const renderCanvasSurface = (canvas: CloudCanvasSummary | undefined, compact = false) => {
    if (!canvas) return null;
    return (
      <div
        style={{
          position: "relative",
          flex: 1,
          minHeight: compact ? 132 : 240,
          background: "rgb(var(--color-bg-0))",
          backgroundImage:
            "radial-gradient(rgb(var(--color-line-soft)) 1px, transparent 1px)",
          backgroundSize: "16px 16px",
          borderRadius: compact ? 6 : 0,
          border: compact ? "1px solid rgb(var(--color-line-soft))" : "none",
          padding: 14,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <span className="odk-chip">
            <span className="odk-dot run" />
            {canvas.taskRef ?? "CANVAS"}
          </span>
          <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.6875rem", color: "rgb(var(--color-fg-3))" }}>
            {canvas.nodeCount ?? 0} nodes · {canvasZoom}%
          </span>
        </div>

        {/* Minimal neutral wireframe nodes */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: 10,
            transform: `scale(${Math.min(1.15, Math.max(0.85, canvasZoom / 100))})`,
            transformOrigin: "center",
          }}
        >
          <div
            style={{
              padding: "10px 12px",
              background: "rgb(var(--color-bg-2))",
              border: "1px solid rgb(var(--color-line))",
              borderRadius: 6,
            }}
          >
            <div style={{ fontSize: "0.6875rem", color: "rgb(var(--color-fg-3))" }}>Stage A</div>
            <div style={{ fontSize: "0.75rem", fontWeight: 500, marginTop: 2 }}>Agent Chat</div>
          </div>
          <div
            style={{
              padding: "10px 12px",
              background: "rgb(var(--color-bg-2))",
              border: "1px solid var(--color-brand, #4F46E5)",
              borderRadius: 6,
            }}
          >
            <div style={{ fontSize: "0.6875rem", color: "rgb(var(--color-fg-3))" }}>Stage B</div>
            <div style={{ fontSize: "0.75rem", fontWeight: 500, marginTop: 2 }}>Live Canvas</div>
          </div>
        </div>

        <div
          style={{
            fontSize: "0.75rem",
            fontWeight: 500,
            color: "rgb(var(--color-fg-0))",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span>{canvas.title}</span>
          {compact && <ArrowUpRight size={14} style={{ color: "rgb(var(--color-fg-3))" }} />}
        </div>
      </div>
    );
  };

  // ── PHONE MODE (M1–M6, < 680px) ─────────────────────────────────────
  if (formFactor === "phone") {
    return (
      <div
        data-testid="foldable-workbench"
        data-form-factor="phone"
        className={className}
        style={{
          position: "relative",
          display: "flex",
          flexDirection: "column",
          height: "100%",
          minHeight: 0,
          background: "rgb(var(--color-bg-0))",
          color: "rgb(var(--color-fg-0))",
        }}
      >
        {/* Phone Top Bar */}
        <header
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            height: 48,
            padding: "0 12px",
            background: "rgb(var(--color-bg-2))",
            borderBottom: "1px solid rgb(var(--color-line-soft))",
            flexShrink: 0,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
            <OffsetOMark size={20} />
            <button
              type="button"
              data-testid="phone-list-sheet-trigger"
              onClick={() => setListSheetOpen(true)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                height: 32,
                padding: "0 8px",
                border: "1px solid rgb(var(--color-line-soft))",
                borderRadius: 4,
                background: "rgb(var(--color-bg-1))",
                color: "rgb(var(--color-fg-0))",
                fontFamily: "var(--font-display)",
                fontSize: "0.75rem",
                fontWeight: 500,
                cursor: "pointer",
              }}
            >
              <span>{activeListOption?.label ?? t("tasks.all")}</span>
              <span style={{ color: "rgb(var(--color-fg-3))" }}>{activeListOption?.count ?? 0}</span>
              <ChevronDown size={13} />
            </button>
          </div>
          <span className="odk-chip">
            <span className="odk-dot ok" />
            {t("relay.encrypted")}
          </span>
        </header>

        {/* Phone Body */}
        <main style={{ flex: 1, minHeight: 0, overflowY: "auto" }}>
          {phoneTab === "chat" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 12 }}>
              {/* Pinned neutral confirmation card */}
              {renderConfirmCard()}

              {/* Inline Canvas preview card opening full-screen Canvas review (M3) */}
              {activeCanvas && (
                <button
                  type="button"
                  data-testid="inline-canvas-preview-card"
                  onClick={() => setFullScreenCanvas(activeCanvas)}
                  style={{
                    border: 0,
                    padding: 0,
                    background: "transparent",
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                >
                  {renderCanvasSurface(activeCanvas, true)}
                </button>
              )}

              {/* ODK-* thread list */}
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    fontSize: "0.6875rem",
                    fontWeight: 600,
                    textTransform: "uppercase",
                    letterSpacing: "0.04em",
                    color: "rgb(var(--color-fg-3))",
                    padding: "0 2px",
                  }}
                >
                  <span>{t("tasks.personalLocal")} · ODK</span>
                  <span>{odkThreads.length}</span>
                </div>

                {odkThreads.map((thread) => (
                  <div
                    key={thread.id}
                    data-testid={`odk-thread-${thread.ref}`}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      padding: "10px 12px",
                      background: "rgb(var(--color-bg-1))",
                      border: "1px solid rgb(var(--color-line-soft))",
                      borderRadius: 6,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <span className={statusDotClass(thread.status)} />
                        <span
                          style={{
                            fontFamily: "var(--font-mono)",
                            fontSize: "0.75rem",
                            fontWeight: 600,
                            color: "rgb(var(--color-fg-0))",
                          }}
                        >
                          {thread.ref}
                        </span>
                      </span>
                      {thread.machineName && (
                        <span className="odk-chip">{thread.machineName}</span>
                      )}
                    </div>
                    <div
                      style={{
                        fontFamily: "var(--font-sans)",
                        fontSize: "0.8125rem",
                        color: "rgb(var(--color-fg-1))",
                        lineHeight: 1.4,
                      }}
                    >
                      {thread.title}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {phoneTab === "tasks" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, padding: 12 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: "0.75rem", color: "rgb(var(--color-fg-2))" }}>
                  {t("tasks.count", { count: filteredTasks.length })}
                </span>
                <button
                  type="button"
                  className="odk-btn odk-btn--xs"
                  onClick={() => setListSheetOpen(true)}
                >
                  <span>{activeListOption?.label}</span>
                  <ChevronDown size={12} />
                </button>
              </div>
              {filteredTasks.map((task) => (
                <div
                  key={task.id}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    gap: 6,
                    padding: "10px 12px",
                    background: "rgb(var(--color-bg-1))",
                    border: "1px solid rgb(var(--color-line-soft))",
                    borderRadius: 6,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span className={statusDotClass(task.status)} />
                      <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.75rem", fontWeight: 600 }}>
                        {task.ref}
                      </span>
                    </span>
                    <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                      {task.prLabel && <span className="odk-chip">{task.prLabel}</span>}
                      {task.isLocalOnly && (
                        <button
                          type="button"
                          className="odk-btn odk-btn--xs odk-btn--ghost"
                          onClick={() => onMoveToCloud?.(task)}
                        >
                          {t("tasks.moveToCloud")}
                        </button>
                      )}
                    </div>
                  </div>
                  <div style={{ fontFamily: "var(--font-sans)", fontSize: "0.8125rem", color: "rgb(var(--color-fg-1))" }}>
                    {task.title}
                  </div>
                </div>
              ))}
            </div>
          )}

          {phoneTab === "docs-canvas" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 12, padding: 12 }}>
              <div style={{ fontSize: "0.6875rem", fontWeight: 600, textTransform: "uppercase", color: "rgb(var(--color-fg-3))" }}>
                {t("stage.canvas")}
              </div>
              {canvases.map((canvas) => (
                <button
                  key={canvas.id}
                  type="button"
                  onClick={() => setFullScreenCanvas(canvas)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "12px",
                    background: "rgb(var(--color-bg-1))",
                    border: "1px solid rgb(var(--color-line-soft))",
                    borderRadius: 6,
                    color: "rgb(var(--color-fg-0))",
                    textAlign: "left",
                    cursor: "pointer",
                  }}
                >
                  <div>
                    <div style={{ fontSize: "0.8125rem", fontWeight: 500 }}>{canvas.title}</div>
                    <div style={{ fontSize: "0.6875rem", color: "rgb(var(--color-fg-3))", marginTop: 2 }}>
                      {canvas.taskRef} · {canvas.nodeCount ?? 0} nodes
                    </div>
                  </div>
                  <ArrowUpRight size={14} style={{ color: "rgb(var(--color-fg-3))" }} />
                </button>
              ))}

              <div style={{ fontSize: "0.6875rem", fontWeight: 600, textTransform: "uppercase", color: "rgb(var(--color-fg-3))", marginTop: 4 }}>
                {t("stage.doc")}
              </div>
              {docs.map((doc) => (
                <div
                  key={doc.id}
                  style={{
                    padding: "12px",
                    background: "rgb(var(--color-bg-1))",
                    border: "1px solid rgb(var(--color-line-soft))",
                    borderRadius: 6,
                  }}
                >
                  <div style={{ fontSize: "0.8125rem", fontWeight: 500 }}>{doc.title}</div>
                  {doc.excerpt && (
                    <div style={{ fontFamily: "var(--font-sans)", fontSize: "0.75rem", color: "rgb(var(--color-fg-2))", marginTop: 4 }}>
                      {doc.excerpt}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {phoneTab === "relay" && (
            <div style={{ height: "100%", display: "flex", flexDirection: "column" }}>
              <PrecisionFilesView mode="mobile" />
            </div>
          )}
        </main>

        {/* Bottom 4-Tab Bar (Chat | Tasks | Docs & Canvas | Relay) */}
        <nav
          aria-label="Mobile navigation"
          data-testid="phone-bottom-tab-bar"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
            height: 56,
            background: "rgb(var(--color-bg-2))",
            borderTop: "1px solid rgb(var(--color-line-soft))",
            flexShrink: 0,
          }}
        >
          {(
            [
              { id: "chat", label: t("nav.chat"), Icon: MessageSquare },
              { id: "tasks", label: t("nav.tasks"), Icon: CheckSquare },
              { id: "docs-canvas", label: t("nav.docsCanvas"), Icon: Layers },
              { id: "relay", label: "Relay", Icon: Radio },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = phoneTab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => setPhoneTab(id)}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 3,
                  border: 0,
                  background: "transparent",
                  color: active ? "var(--color-brand, #4F46E5)" : "rgb(var(--color-fg-3))",
                  fontFamily: "var(--font-display)",
                  fontSize: "0.625rem",
                  fontWeight: active ? 600 : 400,
                  cursor: "pointer",
                }}
              >
                <Icon size={17} />
                <span
                  style={{
                    maxWidth: "100%",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    padding: "0 4px",
                  }}
                >
                  {label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Full-Screen Canvas Review Overlay (M3) */}
        {fullScreenCanvas && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={fullScreenCanvas.title}
            data-testid="phone-fullscreen-canvas"
            style={{
              position: "absolute",
              inset: 0,
              zIndex: 40,
              display: "flex",
              flexDirection: "column",
              background: "rgb(var(--color-bg-0))",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                padding: "10px 12px",
                background: "rgb(var(--color-bg-2))",
                borderBottom: "1px solid rgb(var(--color-line-soft))",
              }}
            >
              <button
                type="button"
                className="odk-btn odk-btn--xs odk-btn--ghost"
                onClick={() => setFullScreenCanvas(null)}
              >
                <X size={14} />
                <span>Close</span>
              </button>
              <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <button
                  type="button"
                  className="odk-btn odk-btn--xs odk-btn--ghost"
                  onClick={() => setCanvasZoom((z) => Math.max(75, z - 10))}
                  aria-label="Zoom out"
                >
                  <ZoomOut size={14} />
                </button>
                <button
                  type="button"
                  className="odk-btn odk-btn--xs odk-btn--ghost"
                  onClick={() => setCanvasZoom((z) => Math.min(130, z + 10))}
                  aria-label="Zoom in"
                >
                  <ZoomIn size={14} />
                </button>
              </div>
            </div>
            {renderCanvasSurface(fullScreenCanvas, false)}
          </div>
        )}

        {/* Native Bottom Sheet for Multi-Task-List Switching (M6) */}
        {listSheetOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Switch Task List"
            data-testid="phone-list-bottom-sheet"
            style={{
              position: "absolute",
              inset: 0,
              zIndex: 50,
              display: "flex",
              flexDirection: "column",
              justifyContent: "flex-end",
              background: "rgba(0, 0, 0, 0.45)",
            }}
            onClick={() => setListSheetOpen(false)}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                background: "rgb(var(--color-bg-2))",
                borderTop: "1px solid rgb(var(--color-line))",
                borderTopLeftRadius: 14,
                borderTopRightRadius: 14,
                padding: "10px 14px 18px",
                display: "flex",
                flexDirection: "column",
                gap: 6,
              }}
            >
              <div
                style={{
                  width: 36,
                  height: 4,
                  borderRadius: 9999,
                  background: "rgb(var(--color-line))",
                  margin: "0 auto 8px",
                }}
              />
              {sheetOptions.map((option) => {
                const selected = option.key === activeListKey;
                return (
                  <button
                    key={option.key}
                    type="button"
                    onClick={() => {
                      setActiveListKey(option.key);
                      setListSheetOpen(false);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      minHeight: 46,
                      padding: "8px 10px",
                      border: "1px solid rgb(var(--color-line-soft))",
                      borderRadius: 6,
                      background: selected ? "rgb(var(--color-bg-3))" : "rgb(var(--color-bg-1))",
                      color: "rgb(var(--color-fg-0))",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <div>
                      <div style={{ fontSize: "0.8125rem", fontWeight: 500 }}>{option.label}</div>
                      <div style={{ fontFamily: "var(--font-mono)", fontSize: "0.6875rem", color: "rgb(var(--color-fg-3))" }}>
                        {option.sublabel}
                      </div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className="odk-chip">{option.count}</span>
                      {selected && <Check size={14} style={{ color: "var(--color-brand, #4F46E5)" }} />}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  // ── FOLDABLE UNFOLDED MODE (F1–F3, 680px–1024px) & DESKTOP FALLBACK ──
  const split = calculateHingeSafeSplit(effectiveWidth);

  return (
    <div
      data-testid="foldable-workbench"
      data-form-factor={formFactor}
      className={className}
      style={{
        display: "flex",
        width: "100%",
        height: "100%",
        minHeight: 0,
        background: "rgb(var(--color-bg-0))",
        color: "rgb(var(--color-fg-0))",
        overflow: "hidden",
      }}
    >
      {/* 56px Left Thumb Rail */}
      <nav
        aria-label="Foldable thumb rail"
        data-testid="foldable-thumb-rail"
        style={{
          width: split.railWidth,
          flexShrink: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          padding: "12px 0",
          gap: 12,
          background: "rgb(var(--color-bg-2))",
          borderRight: "1px solid rgb(var(--color-line-soft))",
        }}
      >
        <OffsetOMark size={24} />

        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, marginTop: 4 }}>
          {(
            [
              { id: "chat", label: t("nav.chat"), Icon: MessageSquare },
              { id: "tasks", label: t("nav.tasks"), Icon: CheckSquare },
              { id: "canvas", label: t("stage.canvas"), Icon: Layers },
              { id: "nodes", label: "Nodes", Icon: Server },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = foldableRail === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setFoldableRail(id);
                  if (id === "canvas") setFoldableRightTab("canvas");
                }}
                style={{
                  width: 44,
                  height: 44,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 2,
                  border: 0,
                  borderRadius: 6,
                  background: active ? "rgb(var(--color-bg-3))" : "transparent",
                  color: active ? "var(--color-brand, #4F46E5)" : "rgb(var(--color-fg-3))",
                  fontFamily: "var(--font-display)",
                  fontSize: "0.5625rem",
                  fontWeight: active ? 600 : 400,
                  cursor: "pointer",
                }}
              >
                <Icon size={16} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
          <span className="odk-dot ok" title={t("relay.direct")} />
        </div>
      </nav>

      {/* Left Pane: Agent Chat, Task List, or Nodes */}
      <section
        data-testid="foldable-left-pane"
        style={{
          width: split.leftPaneWidth,
          flexShrink: 0,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
          background: "rgb(var(--color-bg-1))",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            height: 42,
            padding: "0 12px",
            background: "rgb(var(--color-bg-2))",
            borderBottom: "1px solid rgb(var(--color-line-soft))",
          }}
        >
          <span style={{ fontSize: "0.75rem", fontWeight: 600 }}>
            {foldableRail === "tasks"
              ? t("nav.tasks")
              : foldableRail === "nodes"
                ? "Nodes & Files"
                : t("nav.chat")}
          </span>
          {selectedTask && <span className="odk-chip">{selectedTask.ref}</span>}
        </div>

        {foldableRail === "nodes" ? (
          <div style={{ flex: 1, minHeight: 0 }}>
            <PrecisionFilesView mode="mobile" />
          </div>
        ) : foldableRail === "tasks" ? (
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            {/* List filter strip */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                padding: "8px 10px",
                borderBottom: "1px solid rgb(var(--color-line-soft))",
                overflowX: "auto",
              }}
            >
              {sheetOptions.map((opt) => {
                const active = opt.key === activeListKey;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    className="odk-chip"
                    onClick={() => setActiveListKey(opt.key)}
                    style={{
                      cursor: "pointer",
                      background: active ? "rgb(var(--color-bg-3))" : "transparent",
                      color: active ? "rgb(var(--color-fg-0))" : "rgb(var(--color-fg-2))",
                    }}
                  >
                    <span>{opt.key === "ALL" ? "All" : opt.key}</span>
                    <span style={{ color: "rgb(var(--color-fg-3))" }}>{opt.count}</span>
                  </button>
                );
              })}
            </div>

            <div style={{ flex: 1, overflowY: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 6 }}>
              {filteredTasks.map((task) => {
                const selected = task.id === selectedTask?.id;
                return (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => {
                      setSelectedTaskId(task.id);
                      setFoldableRightTab("task-doc");
                    }}
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 4,
                      padding: "9px 10px",
                      border: "1px solid rgb(var(--color-line-soft))",
                      borderRadius: 6,
                      background: selected ? "rgb(var(--color-bg-3))" : "rgb(var(--color-bg-2))",
                      color: "rgb(var(--color-fg-0))",
                      textAlign: "left",
                      cursor: "pointer",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span className={statusDotClass(task.status)} />
                      <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.75rem", fontWeight: 600 }}>
                        {task.ref}
                      </span>
                      {task.prLabel && <span className="odk-chip">{task.prLabel}</span>}
                    </div>
                    <div style={{ fontFamily: "var(--font-sans)", fontSize: "0.78125rem", color: "rgb(var(--color-fg-1))" }}>
                      {task.title}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        ) : (
          /* Agent Chat Left Pane */
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            <div style={{ flex: 1, overflowY: "auto", padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
              {renderConfirmCard()}
              <div
                style={{
                  padding: "10px 12px",
                  background: "rgb(var(--color-bg-2))",
                  border: "1px solid rgb(var(--color-line-soft))",
                  borderRadius: 6,
                  fontFamily: "var(--font-sans)",
                  fontSize: "0.8125rem",
                  lineHeight: 1.5,
                  color: "rgb(var(--color-fg-1))",
                }}
              >
                <div style={{ fontFamily: "var(--font-mono)", fontSize: "0.6875rem", color: "rgb(var(--color-fg-3))", marginBottom: 4 }}>
                  Claude Code · {selectedTask?.ref ?? "ODK-1"}
                </div>
                Updated hinge-safe layout math and verified 10px center spine alignment for 800px unfolded viewports.
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!chatInput.trim()) return;
                setChatInput("");
              }}
              style={{
                display: "flex",
                gap: 6,
                padding: 10,
                borderTop: "1px solid rgb(var(--color-line-soft))",
                background: "rgb(var(--color-bg-2))",
              }}
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={t("tasks.defaultRefHint")}
                className="odk-input"
                style={{ height: 34, fontSize: "0.75rem" }}
              />
              <button
                type="submit"
                className="odk-btn odk-btn--sm"
                style={{
                  background: "var(--color-brand, #4F46E5)",
                  color: "var(--color-on-brand, #FFFFFF)",
                  borderColor: "transparent",
                  padding: "0 10px",
                }}
                aria-label="Send"
              >
                <Send size={13} />
              </button>
            </form>
          </div>
        )}
      </section>

      {/* 10px Hinge-Safe Center Spine */}
      <div
        data-testid="foldable-hinge-spine"
        aria-hidden="true"
        style={{
          width: split.hingeWidth,
          flexShrink: 0,
          background: "rgb(var(--color-bg-0))",
          borderLeft: "1px solid rgb(var(--color-line-soft))",
          borderRight: "1px solid rgb(var(--color-line-soft))",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            width: 2,
            height: 36,
            borderRadius: 9999,
            background: "rgb(var(--color-line))",
          }}
        />
      </div>

      {/* Right Pane: Live Canvas | Task & Doc | Dark Terminal + Touch Keybar */}
      <section
        data-testid="foldable-right-pane"
        style={{
          width: split.rightPaneWidth,
          flexShrink: 0,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
          background: "rgb(var(--color-bg-1))",
        }}
      >
        {/* Right Stage Tabs */}
        <div
          role="tablist"
          aria-label="Right stage"
          style={{
            display: "flex",
            alignItems: "stretch",
            height: 42,
            padding: "0 8px",
            background: "rgb(var(--color-bg-2))",
            borderBottom: "1px solid rgb(var(--color-line-soft))",
            flexShrink: 0,
          }}
        >
          {(
            [
              { id: "canvas", label: t("stage.canvas"), Icon: Layers },
              { id: "task-doc", label: `${t("stage.task")} & ${t("stage.doc")}`, Icon: FileText },
              { id: "terminal", label: t("stage.terminal"), Icon: Terminal },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = foldableRightTab === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                className="odk-tab"
                onClick={() => setFoldableRightTab(id)}
              >
                <Icon size={13} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Right Stage Content */}
        {foldableRightTab === "canvas" && (
          <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            {renderCanvasSurface(activeCanvas, false)}
          </div>
        )}

        {foldableRightTab === "task-doc" && (
          <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
            {selectedTask && (
              <div
                style={{
                  padding: 12,
                  background: "rgb(var(--color-bg-2))",
                  border: "1px solid rgb(var(--color-line-soft))",
                  borderRadius: 6,
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
                  <span className={statusDotClass(selectedTask.status)} />
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: "0.75rem", fontWeight: 600 }}>
                    {selectedTask.ref}
                  </span>
                  {selectedTask.prLabel && <span className="odk-chip">{selectedTask.prLabel}</span>}
                </div>
                <div style={{ fontFamily: "var(--font-sans)", fontSize: "0.875rem", fontWeight: 500 }}>
                  {selectedTask.title}
                </div>
              </div>
            )}

            {activeDoc && (
              <article
                style={{
                  padding: 14,
                  background: "rgb(var(--color-bg-2))",
                  border: "1px solid rgb(var(--color-line-soft))",
                  borderRadius: 6,
                }}
              >
                <div style={{ fontSize: "0.6875rem", color: "rgb(var(--color-fg-3))", marginBottom: 4 }}>
                  {activeDoc.taskRef} · {activeDoc.authorName}
                </div>
                <h3 style={{ margin: "0 0 8px", fontSize: "0.875rem", fontWeight: 600 }}>
                  {activeDoc.title}
                </h3>
                <p style={{ margin: 0, fontFamily: "var(--font-sans)", fontSize: "0.8125rem", lineHeight: 1.6, color: "rgb(var(--color-fg-1))" }}>
                  {activeDoc.excerpt}
                </p>
              </article>
            )}
          </div>
        )}

        {foldableRightTab === "terminal" && (
          <div
            data-testid="foldable-dark-terminal"
            style={{
              flex: 1,
              minHeight: 0,
              display: "flex",
              flexDirection: "column",
              background: "rgb(var(--color-term-bg))",
              color: "rgb(var(--color-term-fg))",
            }}
          >
            <div
              style={{
                flex: 1,
                overflowY: "auto",
                padding: 12,
                fontFamily: "var(--font-mono)",
                fontSize: "0.75rem",
                lineHeight: 1.6,
              }}
            >
              {terminalLines.map((line, i) => (
                <div
                  key={i}
                  style={{
                    color: line.startsWith("$")
                      ? "rgb(var(--color-term-accent))"
                      : "rgb(var(--color-term-fg))",
                  }}
                >
                  {line}
                </div>
              ))}
            </div>

            {/* Touch Keybar: Esc / Tab / ^C / ↑ / ↓ / ⌘K */}
            <div
              data-testid="foldable-touch-keybar"
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                padding: "8px 10px",
                borderTop: "1px solid rgba(255, 255, 255, 0.12)",
                overflowX: "auto",
              }}
            >
              {TOUCH_KEYBAR_KEYS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="odk-key"
                  onClick={() => handleTerminalKey(item.label, item.sequence)}
                  style={{
                    color: "rgb(var(--color-term-fg))",
                    borderColor: "rgba(255, 255, 255, 0.2)",
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
