import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Check,
  Download,
  Film,
  FileText,
  Globe,
  Layout,
  Loader2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Palette,
  PenTool,
  Presentation,
  Send,
  Sparkles,
  Table2,
  Trash2,
  X,
} from "lucide-react";
import { getBaseUrl } from "@/lib/api";
import {
  deleteOpenArtifact,
  getOpenArtifactTypeMeta,
  hubHasEditors,
  issueOpenArtifactFrameToken,
  sendOpenArtifactToAgent,
  updateOpenArtifact,
  type OpenArtifactFrameSession,
  type OpenArtifactInfo,
  type OpenArtifactType,
} from "@/lib/openArtifactsApi";
import {
  editorFrameAddress,
  OpenArtifactFrameError,
  SHELL_EDITOR_SANDBOX,
  shellEditorOrigin,
} from "@/lib/openArtifactFrame";
import {
  attachOpenArtifactBroker,
  type OpenArtifactChromeReport,
} from "@/lib/openArtifactsBroker";
import { cn } from "@/lib/cn";
import { exportSlideDeck, type DeckExportFormat } from "@/lib/slideDeckExport";
import { showNotice } from "@/lib/workspaceToast";
import {
  Badge,
  Button,
  IconButton,
  Input,
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
  Popover,
  PopoverPopup,
  PopoverTrigger,
} from "@/components/odk-ui";

import { OpenArtifactTypeIcon } from "./OpenArtifactTypeIcon.web";
import { SlideDeckViewer, useSlideDeck } from "./SlideDeckViewer.web";
export { OpenArtifactTypeIcon };

export interface OpenArtifactStageProps {
  artifactId: string;
  isZh: boolean;
  /** Optional switcher dropdown rendered on the left of the top bar. */
  leadingSlot?: React.ReactNode;
  /** Optional override to deliver comments/Ask straight into the active chat composer/session. */
  onSendToAgent?: (text: string) => Promise<void> | void;
  /** Optional close button handler (e.g. side-panel in Chat or Back to Gallery). */
  onClose?: () => void;
  /** Called when the artifact title changes or is deleted. */
  onArtifactUpdated?: (artifact: OpenArtifactInfo) => void;
  onArtifactDeleted?: (id: string) => void;
  /** Optional fullscreen toggle callback managed by parent. */
  expanded?: boolean;
  onToggleExpanded?: () => void;
  className?: string;
}

export function OpenArtifactStage({
  artifactId,
  isZh,
  leadingSlot,
  onSendToAgent,
  onClose,
  onArtifactUpdated,
  onArtifactDeleted,
  expanded = false,
  onToggleExpanded,
  className,
}: OpenArtifactStageProps) {
  const [session, setSession] = useState<OpenArtifactFrameSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Set where the app itself serves the editor (the paired iOS app). */
  const [shellOrigin, setShellOrigin] = useState<string | null>(null);
  const [chrome, setChrome] = useState<OpenArtifactChromeReport>({});
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [askText, setAskText] = useState("");
  const [askOpen, setAskOpen] = useState(false);
  const [askBusy, setAskBusy] = useState(false);
  const [askSent, setAskSent] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const onSendToAgentRef = useRef(onSendToAgent);
  onSendToAgentRef.current = onSendToAgent;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSession(null);
    void issueOpenArtifactFrameToken(artifactId)
      .then(async (res) => {
        // The app shows slides itself, and a page is its own; the rest need their editor
        const type = res.artifact.artifact_type;
        const shell = type === "slides" ? null : await shellEditorOrigin(res);
        if (type !== "slides" && type !== "page" && !shell && !(await hubHasEditors())) {
          throw new Error("no_editor");
        }
        if (cancelled) return;
        setShellOrigin(shell);
        setSession(res);
        setTitleDraft(res.artifact.title);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(
          err instanceof OpenArtifactFrameError
            ? err.problem
            : err instanceof Error
              ? err.message
              : String(err),
        );
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artifactId]);

  const { frameSrc, targetOrigin } = useMemo(() => {
    if (!session) return { frameSrc: "", targetOrigin: "*" };
    const hubBase = getBaseUrl() || (typeof window !== "undefined" ? window.location.origin : "");
    const pageOrigin =
      typeof window !== "undefined"
        ? window.location.origin && window.location.origin !== "null"
          ? window.location.origin
          : window.location.protocol && window.location.host
            ? `${window.location.protocol}//${window.location.host}`
            : hubBase
        : hubBase;
    const address = editorFrameAddress(session, {
      shell: shellOrigin,
      hub: hubBase || "http://localhost",
      page: pageOrigin,
    });
    return { frameSrc: address.src, targetOrigin: address.origin };
  }, [session, shellOrigin]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !session) return;
    return attachOpenArtifactBroker({
      iframe,
      artifact: session.artifact,
      actor: session.actor,
      targetOrigin,
      frameToken: session.token,
      encryptedOnly: shellOrigin !== null,
      onSendToAgent: onSendToAgentRef.current,
      onChromeReport: (report) => setChrome(report),
      onTitleChange: (nextTitle) => {
        setTitleDraft(nextTitle);
        setSession((prev) =>
          prev ? { ...prev, artifact: { ...prev.artifact, title: nextTitle } } : prev,
        );
      },
    });
  }, [session, shellOrigin, targetOrigin]);

  const isDeck = session?.artifact.artifact_type === "slides";
  const deck = useSlideDeck(isDeck ? artifactId : null);
  const [exporting, setExporting] = useState(false);

  const handleExport = async (format: DeckExportFormat) => {
    if (!session || !deck.slides?.length || exporting) return;
    setExporting(true);
    try {
      const { saved, missingImages, webFonts } = await exportSlideDeck(session.artifact.title, deck.slides, format);
      const notes = [
        missingImages > 0
          ? isZh
            ? `${missingImages} 张网络图片没能导出`
            : `${missingImages} web image(s) could not be included`
          : null,
        webFonts ? (isZh ? "网络字体已换成系统字体" : "web fonts were replaced with system fonts") : null,
      ].filter(Boolean);
      const done = isZh
        ? `已导出 ${format.toUpperCase()}（${saved.location}）`
        : `Exported ${format.toUpperCase()} (${saved.location})`;
      showNotice(notes.length > 0 ? `${done}${isZh ? "；" : "; "}${notes.join(isZh ? "，" : ", ")}` : done);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      showNotice(isZh ? `导出失败：${message}` : `Export failed: ${message}`, { tone: "error" });
    } finally {
      setExporting(false);
    }
  };

  const handleSaveTitle = useCallback(async () => {
    if (!session) return;
    const clean = titleDraft.trim();
    setEditingTitle(false);
    if (!clean || clean === session.artifact.title) {
      setTitleDraft(session.artifact.title);
      return;
    }
    try {
      const updated = await updateOpenArtifact(session.artifact.id, { title: clean });
      setSession((prev) => (prev ? { ...prev, artifact: updated } : prev));
      onArtifactUpdated?.(updated);
    } catch {
      setTitleDraft(session.artifact.title);
    }
  }, [session, titleDraft, onArtifactUpdated]);

  const handleAskAgent = useCallback(async () => {
    if (!session || !askText.trim() || askBusy) return;
    setAskBusy(true);
    try {
      const msg = askText.trim();
      if (onSendToAgentRef.current) {
        await onSendToAgentRef.current(
          `[Open Artifact: ${session.artifact.title} (${session.artifact.artifact_type}) odk://open-artifact/${session.artifact.id}] ${msg}`,
        );
      } else {
        await sendOpenArtifactToAgent(
          session.artifact.id,
          msg,
          session.artifact.terminal_id,
        );
      }
      setAskText("");
      setAskSent(true);
      window.setTimeout(() => {
        setAskSent(false);
        setAskOpen(false);
      }, 900);
    } finally {
      setAskBusy(false);
    }
  }, [session, askText, askBusy]);

  const handleDelete = useCallback(async () => {
    if (!session) return;
    await deleteOpenArtifact(session.artifact.id);
    onArtifactDeleted?.(session.artifact.id);
  }, [session, onArtifactDeleted]);

  const typeMeta = session
    ? getOpenArtifactTypeMeta(session.artifact.artifact_type)
    : null;
  const canAskAgent = Boolean(onSendToAgent || session?.artifact.terminal_id);

  return (
    <div
      data-testid="open-artifact-stage"
      className={cn(
        "@container flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-surface",
        className,
      )}
    >
      {/* Top Bar */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {leadingSlot}
          {typeMeta ? (
            <Badge variant="outline" size="sm">
              <OpenArtifactTypeIcon type={typeMeta.id} size={12} />
              <span className="hidden @min-[480px]:inline">
                {isZh ? typeMeta.labelZh : typeMeta.labelEn}
              </span>
            </Badge>
          ) : null}

          {session ? (
            editingTitle ? (
              <div className="w-56 min-w-0 shrink">
                <Input
                  size="sm"
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => void handleSaveTitle()}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSaveTitle();
                    if (e.key === "Escape") {
                      setTitleDraft(session.artifact.title);
                      setEditingTitle(false);
                    }
                  }}
                  autoFocus
                />
              </div>
            ) : (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setEditingTitle(true)}
                title={isZh ? "点击重命名" : "Click to rename"}
                className="min-w-0 max-w-[240px] shrink truncate font-medium text-foreground"
              >
                <span className="truncate">{session.artifact.title}</span>
              </Button>
            )
          ) : null}

          {chrome.saved === "saving" || chrome.saved === "dirty" ? (
            <span className="shrink-0 text-[11px] text-foreground-muted">
              {isZh ? "保存中…" : "Saving…"}
            </span>
          ) : chrome.saved === "saved" ? (
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-foreground-muted">
              <Check size={11} />
              <span className="hidden @min-[480px]:inline">{isZh ? "已保存" : "Saved"}</span>
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {canAskAgent && session ? (
            <Popover open={askOpen} onOpenChange={setAskOpen}>
              <PopoverTrigger
                render={
                  <Button
                    variant="outline"
                    size="xs"
                    aria-label={isZh ? "发给 Agent 修改" : "Ask Agent"}
                  >
                    <Sparkles size={12} />
                    <span className="hidden @min-[480px]:inline">
                      {isZh ? "发给 Agent 修改" : "Ask Agent"}
                    </span>
                    <span className="@min-[480px]:hidden">{isZh ? "修改" : "Ask"}</span>
                  </Button>
                }
              />
              <PopoverPopup align="end" className="w-80 p-3">
                <div className="flex flex-col gap-2">
                  <div className="text-xs font-medium text-foreground">
                    {isZh
                      ? "告诉 Agent 如何修改这个 Artifact"
                      : "Tell the agent how to update this artifact"}
                  </div>
                  <Input
                    size="sm"
                    value={askText}
                    onChange={(e) => setAskText(e.target.value)}
                    placeholder={
                      isZh
                        ? "例如：把第 2 页改成对比图表…"
                        : "e.g. Turn slide 2 into a comparison chart…"
                    }
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void handleAskAgent();
                    }}
                  />
                  <div className="flex justify-end">
                    <Button
                      variant="primary"
                      size="xs"
                      disabled={askBusy || !askText.trim()}
                      onClick={() => void handleAskAgent()}
                    >
                      {askSent ? (
                        <>
                          <Check size={12} />
                          <span>{isZh ? "已发送" : "Sent"}</span>
                        </>
                      ) : (
                        <>
                          <Send size={12} />
                          <span>{isZh ? "发送" : "Send"}</span>
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </PopoverPopup>
            </Popover>
          ) : null}

          {isDeck ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={exporting || !deck.slides?.length}
                    data-testid="slide-deck-export"
                  >
                    {exporting ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                    <span>{exporting ? (isZh ? "导出中…" : "Exporting…") : isZh ? "导出" : "Export"}</span>
                  </Button>
                }
              />
              <MenuPopup align="end">
                <MenuItem onClick={() => void handleExport("pdf")}>
                  <FileText size={14} />
                  <span>PDF</span>
                </MenuItem>
                <MenuItem onClick={() => void handleExport("pptx")}>
                  <Presentation size={14} />
                  <span>{isZh ? "PPTX（每页一张图）" : "PPTX (one picture per slide)"}</span>
                </MenuItem>
              </MenuPopup>
            </Menu>
          ) : null}

          {onArtifactDeleted && session ? (
            <Menu>
              <MenuTrigger
                render={
                  <IconButton
                    variant="ghost"
                    size="icon-sm"
                    aria-label={isZh ? "更多操作" : "More actions"}
                    title={isZh ? "更多操作" : "More actions"}
                    data-testid="open-artifact-stage-more"
                  />
                }
              >
                <MoreHorizontal size={15} />
              </MenuTrigger>
              <MenuPopup align="end">
                <MenuItem variant="destructive" onClick={() => void handleDelete()}>
                  <Trash2 size={14} />
                  <span>{isZh ? "删除产物" : "Delete artifact"}</span>
                </MenuItem>
              </MenuPopup>
            </Menu>
          ) : null}

          {onToggleExpanded ? (
            <IconButton
              variant="ghost"
              size="icon-sm"
              onClick={onToggleExpanded}
              aria-label={
                expanded
                  ? isZh
                    ? "退出全屏"
                    : "Exit fullscreen"
                  : isZh
                    ? "放大编辑"
                    : "Expand"
              }
            >
              {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </IconButton>
          ) : null}

          {onClose ? (
            <IconButton
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label={isZh ? "关闭" : "Close"}
            >
              <X size={14} />
            </IconButton>
          ) : null}
        </div>
      </div>

      {/* Editor Canvas */}
      <div className="relative flex min-h-0 flex-1 flex-col bg-background">
        {loading ? (
          <div className="flex flex-1 items-center justify-center gap-2 text-xs text-foreground-muted">
            <Loader2 size={15} className="animate-spin" />
            <span>{isZh ? "正在加载编辑器…" : "Loading editor…"}</span>
          </div>
        ) : error ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center">
            <div className="text-sm font-medium text-foreground">
              {isZh ? "无法打开此 Artifact" : "Could not open artifact"}
            </div>
            <div className="max-w-md text-xs text-foreground-muted">
              {error === "app_outdated"
                ? isZh
                  ? "把手机上的 Offdesk 更新到最新版，就能在这里打开编辑器。"
                  : "Update the Offdesk app on this phone to open editors here."
                : error === "hub_outdated"
                  ? isZh
                    ? "把电脑上的 Offdesk 更新到最新版，就能在手机上打开编辑器。"
                    : "Update Offdesk on your computer to open editors on this phone."
                  : error === "no_editor"
                    ? isZh
                      ? "电脑上的 Offdesk 还不带这类文件的编辑器，所以暂时打不开。内容没有丢。"
                      : "Offdesk on this computer doesn't include the editor for this type yet, so it can't be opened here. Nothing is lost."
                    : error}
            </div>
          </div>
        ) : isDeck ? (
          <SlideDeckViewer slides={deck.slides} error={deck.error} isZh={isZh} />
        ) : session && frameSrc ? (
          <iframe
            ref={iframeRef}
            name="open-artifacts-shell"
            title={session.artifact.title}
            src={frameSrc}
            className="h-full w-full flex-1 border-0 bg-surface"
            allow="clipboard-read; clipboard-write"
            sandbox={shellOrigin ? SHELL_EDITOR_SANDBOX : undefined}
          />
        ) : null}
      </div>
    </div>
  );
}
