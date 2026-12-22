import React, { useEffect, useId, useMemo, useState } from "react";
import {
  AlertTriangle,
  Code2,
  ExternalLink,
  Eye,
  Maximize2,
  Minimize2,
  Monitor,
  Smartphone,
  Sparkles,
  Tablet,
  X,
} from "lucide-react";
import type { DraftInfo } from "@/lib/api";
import {
  ARTIFACT_VIEWPORTS,
  buildSvgStageHtml,
  extractStageArtifact,
  formatArtifactFeedback,
  injectArtifactBridge,
  isAndroidTauri,
  parseArtifactBridgeMessage,
  type ArtifactViewport,
} from "@/lib/artifactStage";
import { extractWireframeArtboardsFromMarkdown } from "@/lib/canvasArtifacts";
import { cn } from "@/lib/cn";
import { draftDisplayTitle } from "@/lib/draftTags";
import { showNotice } from "@/lib/workspaceToast";
import {
  Badge,
  Button,
  IconButton,
  NoticeBanner,
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/odk-ui";
import { DraftArtifactPreview } from "./DraftArtifactPreview.web";
import { LiveCanvasStage } from "./LiveCanvasStage.web";

export interface DraftArtifactStageProps {
  draft: DraftInfo;
  isZh: boolean;
  expanded: boolean;
  /** On a phone: a page made for a desktop shows on a pan-and-zoom canvas. */
  compact?: boolean;
  activeMachineId?: string | null;
  onToggleExpanded: () => void;
  onClose: () => void;
  /** Opens this draft in the full Artifacts -> Docs workspace for editing/sharing. */
  onOpenInArtifacts?: (draft: DraftInfo) => void;
  /** Forwards interactive prototype clicks (`window.offdesk.sendPrompt`) or runtime errors back to the chat. */
  onSendToAgent?: (text: string) => void;
}

export function HtmlPreviewFrame({
  title,
  srcDoc,
  testId = "precision-file-html-rendered",
  className,
  style,
}: {
  title: string;
  srcDoc: string;
  testId?: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <iframe
      title={title}
      sandbox="allow-scripts allow-forms allow-popups allow-modals"
      srcDoc={srcDoc}
      data-testid={testId}
      className={cn("h-full min-h-[420px] w-full flex-1 border-0 bg-white", className)}
      style={style}
    />
  );
}

/**
 * Side-by-side interactive Artifact Stage for Offdesk Docs & `offdesk artifact push`
 * HTML/SVG/Mermaid prototypes. Supports `window.offdesk.sendPrompt(...)` feedback,
 * responsive viewport switching (Desktop / 768px / 390px), and Preview/Source toggle.
 */
export function DraftArtifactStage({
  draft,
  isZh,
  expanded,
  compact = false,
  activeMachineId,
  onToggleExpanded,
  onClose,
  onOpenInArtifacts,
  onSendToAgent,
}: DraftArtifactStageProps) {
  const instanceId = useId();
  const [view, setView] = useState<"preview" | "source">("preview");
  const [viewport, setViewport] = useState<ArtifactViewport>("desktop");
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  const stage = useMemo(
    () => extractStageArtifact(draft.content),
    [draft.content],
  );
  const title = draftDisplayTitle(draft) || (isZh ? "交互原型" : "Artifact");
  const shortId = draft.id.slice(0, 8);
  const scriptsBlocked = isAndroidTauri();
  // An HTML / SVG artifact is a canvas file: nothing to read as text or edit
  const isCanvasFile = stage.kind === "html" || stage.kind === "svg";
  const showCanvas = isCanvasFile && (compact || scriptsBlocked);

  useEffect(() => {
    setRuntimeError(null);
  }, [draft.id, draft.updated_at]);

  useEffect(() => {
    if (stage.kind !== "html") return;
    const onMessage = (ev: MessageEvent) => {
      const msg = parseArtifactBridgeMessage(ev.data, instanceId);
      if (!msg) return;
      if (msg.type === "prompt" && msg.text?.trim()) {
        const formatted = formatArtifactFeedback(draft, msg.text);
        if (onSendToAgent) {
          onSendToAgent(formatted);
          showNotice(isZh ? "已将选择发给 Agent" : "Sent feedback to agent");
        }
      } else if (msg.type === "notify" && msg.text?.trim()) {
        showNotice(msg.text.trim());
      } else if (msg.type === "error" && msg.message?.trim()) {
        setRuntimeError(msg.message.trim());
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [draft, instanceId, isZh, onSendToAgent, stage.kind]);

  const iframeSrcDoc = useMemo(() => {
    if (stage.kind === "html") {
      return injectArtifactBridge(stage.source, instanceId);
    }
    if (stage.kind === "svg") {
      return buildSvgStageHtml(stage.source);
    }
    return null;
  }, [instanceId, stage.kind, stage.source]);

  const canvasArtboards = useMemo(() => {
    if (!iframeSrcDoc) return [];
    const [board] = extractWireframeArtboardsFromMarkdown(draft.content, title);
    // The bridged document, so `window.offdesk.sendPrompt` works from the canvas too
    return [{ ...(board ?? { id: draft.id, label: title }), srcDoc: iframeSrcDoc }];
  }, [draft.content, draft.id, iframeSrcDoc, title]);

  const viewportWidth = ARTIFACT_VIEWPORTS[viewport].width;

  return (
    <div
      data-testid="draft-artifact-stage"
      data-draft-id={draft.id}
      className="@container flex h-full min-h-0 flex-col bg-surface text-foreground"
    >
      {/* Top bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background-secondary px-3 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <Sparkles size={14} strokeWidth={1.85} className="shrink-0 text-brand" />
          <span className="truncate text-[13px] font-semibold" title={title}>
            {title}
          </span>
          <Badge variant="outline" size="sm" className="hidden shrink-0 font-mono @min-[480px]:inline-flex">
            {shortId}
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {stage.kind === "html" && !showCanvas ? (
            <SegmentedControl size="sm" className="hidden sm:inline-flex">
              <SegmentedControlItem
                aria-pressed={viewport === "desktop"}
                aria-label="Desktop"
                title={ARTIFACT_VIEWPORTS.desktop.label}
                onClick={() => setViewport("desktop")}
                className="px-1.5"
              >
                <Monitor size={12} />
              </SegmentedControlItem>
              <SegmentedControlItem
                aria-pressed={viewport === "tablet"}
                aria-label="Tablet"
                title={ARTIFACT_VIEWPORTS.tablet.label}
                onClick={() => setViewport("tablet")}
                className="px-1.5"
              >
                <Tablet size={12} />
              </SegmentedControlItem>
              <SegmentedControlItem
                aria-pressed={viewport === "mobile"}
                aria-label="Mobile"
                title={ARTIFACT_VIEWPORTS.mobile.label}
                onClick={() => setViewport("mobile")}
                className="px-1.5"
              >
                <Smartphone size={12} />
              </SegmentedControlItem>
            </SegmentedControl>
          ) : null}

          {!isCanvasFile ? (
            <SegmentedControl size="sm">
              <SegmentedControlItem
                aria-pressed={view === "preview"}
                onClick={() => setView("preview")}
                aria-label={isZh ? "预览" : "Preview"}
                title={isZh ? "预览" : "Preview"}
                data-testid="draft-artifact-stage-preview"
                className="gap-1 px-2 text-xs"
              >
                <Eye size={12} />
                <span className="hidden @min-[480px]:inline">{isZh ? "预览" : "Preview"}</span>
              </SegmentedControlItem>
              <SegmentedControlItem
                aria-pressed={view === "source"}
                onClick={() => setView("source")}
                aria-label={isZh ? "源码" : "Source"}
                title={isZh ? "源码" : "Source"}
                data-testid="draft-artifact-stage-source"
                className="gap-1 px-2 text-xs"
              >
                <Code2 size={12} />
                <span className="hidden @min-[480px]:inline">{isZh ? "源码" : "Source"}</span>
              </SegmentedControlItem>
            </SegmentedControl>
          ) : null}

          {onOpenInArtifacts ? (
            <IconButton
              variant="ghost"
              size="icon-xs"
              aria-label={isZh ? "在 Artifacts 中打开" : "Open in Artifacts"}
              title={isZh ? "在 Artifacts 中打开与编辑" : "Open in Artifacts"}
              onClick={() => onOpenInArtifacts(draft)}
              data-testid="draft-artifact-stage-open-full"
            >
              <ExternalLink size={13} />
            </IconButton>
          ) : null}

          <IconButton
            variant="ghost"
            size="icon-xs"
            aria-label={expanded ? (isZh ? "还原宽度" : "Restore width") : (isZh ? "加宽预览" : "Expand")}
            title={expanded ? (isZh ? "还原宽度" : "Restore width") : (isZh ? "加宽预览" : "Expand")}
            onClick={onToggleExpanded}
          >
            {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </IconButton>

          <IconButton
            variant="ghost"
            size="icon-xs"
            aria-label={isZh ? "关闭预览" : "Close preview"}
            onClick={onClose}
            data-testid="draft-artifact-stage-close"
          >
            <X size={14} />
          </IconButton>
        </div>
      </div>

      {runtimeError ? (
        <div className="shrink-0 px-3 pt-2">
          <NoticeBanner
            tone="danger"
            icon={<AlertTriangle size={14} className="text-destructive" />}
            title={isZh ? "原型运行报错" : "Artifact runtime error"}
            description={runtimeError}
            actions={
              onSendToAgent ? (
                <Button
                  size="xs"
                  variant="primary"
                  onClick={() => {
                    onSendToAgent(
                      formatArtifactFeedback(
                        draft,
                        `Runtime error in preview: ${runtimeError}`,
                      ),
                    );
                    setRuntimeError(null);
                  }}
                >
                  {isZh ? "发给 Agent 修复" : "Send error to Agent"}
                </Button>
              ) : null
            }
          />
        </div>
      ) : null}

      {/* Main stage body */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
        {showCanvas ? (
          <LiveCanvasStage
            key={draft.id}
            version={draft.project_group || undefined}
            artboards={canvasArtboards}
            hideFullscreenButton
          />
        ) : view === "source" && !isCanvasFile ? (
          <div className="min-h-0 flex-1 overflow-auto p-3.5">
            <pre className="m-0 whitespace-pre-wrap break-words font-mono text-xs leading-[19px] text-foreground">
              {stage.source}
            </pre>
          </div>
        ) : isCanvasFile ? (
          <div
            className={cn(
              "flex min-h-0 flex-1 overflow-auto bg-background-secondary/50",
              viewportWidth ? "justify-center p-3" : "flex-col",
            )}
          >
            <iframe
              key={`${draft.id}:${draft.updated_at}`}
              title={title}
              sandbox="allow-scripts allow-forms allow-popups allow-modals"
              srcDoc={iframeSrcDoc ?? ""}
              data-testid="draft-artifact-stage-iframe"
              className={cn(
                "border-0 bg-white",
                viewportWidth
                  ? "h-full rounded-xl border border-border-outline shadow-md"
                  : "h-full w-full flex-1",
              )}
              style={viewportWidth ? { width: viewportWidth, maxWidth: "100%" } : undefined}
            />
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            <DraftArtifactPreview
              content={draft.content}
              projectGroup={draft.project_group}
              sourceMachineId={draft.source_machine_id}
              activeMachineId={activeMachineId}
            />
          </div>
        )}
      </div>
    </div>
  );
}
