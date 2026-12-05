import { useState } from "react";
import {
  Bot,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Eye,
  Globe,
  Loader2,
  Pencil,
  Search,
  Square,
  SquareTerminal,
  Wrench,
  X,
} from "lucide-react";
import { colors } from "@/lib/colors";
import {
  parseSemanticTool,
  summarizeToolRun,
  type ActivityStep,
  type SemanticToolDisplay,
  type ToolCategory,
} from "./agentActivityModel";

export type { ActivityStep };

const PROSE_FONT =
  'system-ui, -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif';

function formatElapsed(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

function ToolCategoryGlyph({
  category,
  color,
}: {
  category: ToolCategory;
  color: string;
}) {
  const size = 13;
  const props = { size, color, style: { flexShrink: 0 } as const };
  switch (category) {
    case "read":
      return <Eye {...props} />;
    case "command":
      return <SquareTerminal {...props} />;
    case "edit":
      return <Pencil {...props} />;
    case "search":
      return <Search {...props} />;
    case "web":
      return <Globe {...props} />;
    case "agent":
      return <Bot {...props} />;
    case "thought":
      return <Brain {...props} />;
    default:
      return <Wrench {...props} />;
  }
}

/**
 * Orca-inspired quiet, semantic tool-run & reasoning feed.
 * Shared across BotChatWorkspace and TerminalChatOverlay so both siblings read as one product.
 */
export function AgentActivityFeed({
  steps,
  isLive = false,
  elapsedSec,
  onStop,
}: {
  steps: ActivityStep[];
  isLive?: boolean;
  elapsedSec?: number;
  onStop?: () => void;
}) {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const expanded = userExpanded !== null ? userExpanded : isLive;

  const summary = summarizeToolRun(steps, isLive);

  return (
    <div style={{ alignSelf: "flex-start", width: "100%" }}>
      {/* Quiet 1-line summary / live activity header (no heavy card border) */}
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          minHeight: 26,
        }}
      >
        <button
          type="button"
          onClick={() => setUserExpanded(!expanded)}
          style={{
            border: "none",
            background: "transparent",
            padding: "3px 4px",
            borderRadius: 6,
            color: isLive ? colors.fg0 : colors.fg2,
            fontSize: 13,
            fontWeight: isLive ? 500 : 400,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            minWidth: 0,
            flex: 1,
            textAlign: "left",
            fontFamily: PROSE_FONT,
          }}
        >
          {expanded ? (
            <ChevronDown size={13} color={colors.fg3} style={{ flexShrink: 0 }} />
          ) : (
            <ChevronRight size={13} color={colors.fg3} style={{ flexShrink: 0 }} />
          )}
          {isLive ? (
            <Loader2 size={13} color={colors.accent} className="offdesk-bot-spin" style={{ flexShrink: 0 }} />
          ) : (
            <ToolCategoryGlyph category={summary.primaryCategory} color={colors.fg3} />
          )}
          <span
            style={{
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              minWidth: 0,
            }}
          >
            {summary.headline}
          </span>
          {elapsedSec !== undefined && isLive && (
            <span
              style={{
                fontSize: 12,
                color: colors.fg3,
                fontVariantNumeric: "tabular-nums",
                flexShrink: 0,
              }}
            >
              · {formatElapsed(elapsedSec)}
            </span>
          )}
          {summary.failedCount > 0 && (
            <span
              style={{
                fontSize: 12,
                color: colors.err,
                fontVariantNumeric: "tabular-nums",
                flexShrink: 0,
              }}
            >
              · {summary.failedCount} failed
            </span>
          )}
        </button>

        {isLive && onStop && (
          <button
            type="button"
            onClick={onStop}
            style={{
              border: `1px solid ${colors.border}`,
              background: "transparent",
              color: colors.fg2,
              borderRadius: 6,
              padding: "2px 8px",
              fontSize: 12,
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              flexShrink: 0,
              fontFamily: PROSE_FONT,
            }}
          >
            <Square size={10} /> 停止
          </button>
        )}
      </div>

      {expanded && <ActivityStepList steps={steps} isLive={isLive} />}
    </div>
  );
}

/**
 * The calm indented step rows, one line each; click a step to inspect its detail.
 * Shared by the feed above and the 助理 page's 「做了 N 步」 fold.
 */
export function ActivityStepList({
  steps,
  isLive = false,
  verbFor,
}: {
  steps: ActivityStep[];
  isLive?: boolean;
  /** Another word for a step's verb (the 助理 page reads 「读了」 where the workbench reads "Read"). */
  verbFor?: (step: ActivityStep, sem: SemanticToolDisplay) => string;
}) {
  const [openSteps, setOpenSteps] = useState<Record<string, boolean>>({});
  const toggleStep = (key: string) => {
    setOpenSteps((prev) => ({ ...prev, [key]: !prev[key] }));
  };
  return (
    <div
      style={{
        marginTop: 4,
        marginLeft: 9,
        paddingLeft: 12,
        borderLeft: `1px solid ${colors.border}`,
        display: "flex",
        flexDirection: "column",
        gap: 3,
      }}
    >
      {steps.map((step) => {
        if (step.note) {
          return (
            <div
              key={step.key}
              data-testid="assistant-step-note"
              style={{
                padding: "3px 4px 3px 26px",
                color: colors.fg2,
                fontSize: 13,
                lineHeight: 1.5,
                fontFamily: PROSE_FONT,
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
              }}
            >
              {step.note}
            </div>
          );
        }
        const sem = parseSemanticTool(step);
        const isRunning = step.status === "running";
        const isErr = step.status === "error" || step.status === "failed";
        const hasDetail = Boolean(step.text && step.text.trim().length > 0);
        const isDetailOpen = Boolean(openSteps[step.key]) || (isLive && step.kind === "thought" && hasDetail);

        return (
          <div key={step.key} style={{ display: "flex", flexDirection: "column" }}>
            <button
              type="button"
              disabled={!hasDetail}
              onClick={() => hasDetail && toggleStep(step.key)}
              style={{
                border: "none",
                background: "transparent",
                padding: "3px 4px",
                borderRadius: 6,
                display: "flex",
                alignItems: "center",
                gap: 7,
                minHeight: 24,
                width: "100%",
                textAlign: "left",
                cursor: hasDetail ? "pointer" : "default",
                color: isRunning ? colors.fg0 : colors.fg2,
                fontSize: 13,
                fontFamily: PROSE_FONT,
              }}
            >
              <span
                style={{
                  width: 15,
                  height: 15,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                {isRunning ? (
                  <Loader2 size={12} color={colors.accent} className="offdesk-bot-spin" />
                ) : isErr ? (
                  <X size={12} color={colors.err} />
                ) : (
                  <ToolCategoryGlyph category={sem.category} color={colors.fg3} />
                )}
              </span>
              <span style={{ fontWeight: isRunning ? 500 : 400, color: isRunning ? colors.fg0 : colors.fg2, flexShrink: 0 }}>
                {verbFor ? verbFor(step, sem) : sem.verb}
              </span>
              {sem.target && (
                <span
                  style={{
                    color: colors.fg1,
                    fontFamily: sem.isCommand ? "var(--font-mono), ui-monospace, monospace" : PROSE_FONT,
                    fontSize: sem.isCommand ? 12 : 13,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                    minWidth: 0,
                    flex: 1,
                  }}
                >
                  {sem.target}
                </span>
              )}
              {!isRunning && !isErr && step.kind === "tool" && (
                <Check size={11} color={colors.fg3} style={{ flexShrink: 0, opacity: 0.7 }} />
              )}
              {hasDetail && (
                <span style={{ color: colors.fg3, display: "inline-flex", flexShrink: 0 }}>
                  {isDetailOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                </span>
              )}
            </button>

            {hasDetail && isDetailOpen && (
              <pre
                style={{
                  margin: "2px 0 6px 22px",
                  padding: "7px 10px",
                  borderRadius: 8,
                  background: colors.bg1,
                  border: `1px solid ${colors.border}`,
                  color: colors.fg2,
                  fontSize: 12,
                  fontFamily:
                    step.kind === "thought"
                      ? PROSE_FONT
                      : "var(--font-mono), ui-monospace, monospace",
                  lineHeight: 1.5,
                  maxHeight: 180,
                  overflow: "auto",
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                }}
              >
                {step.text}
              </pre>
            )}
          </div>
        );
      })}
    </div>
  );
}
