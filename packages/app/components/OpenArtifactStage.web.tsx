import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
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
import {
  canvasFilesKey,
  listCanvasFiles,
  loadDesignCanvas,
  showsCanvasItself,
  type DesignCanvas,
} from "@/lib/designCanvas";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import { exportSlideDeck, type DeckExportFormat } from "@/lib/slideDeckExport";
import { showExported } from "@/lib/exportedFile";
import { showNotice } from "@/lib/workspaceToast";
import {
  Button,
  ConfirmDeleteDialog,
  DetailBar,
  DetailBarButton,
  DetailBarMenu,
  DetailSaveState,
  DetailTitle,
  Input,
  Menu,
  MenuItem,
  MenuPopup,
  MenuTrigger,
  Popover,
  PopoverPopup,
  PopoverTrigger,
  usePageFrame,
} from "@/components/odk-ui";

import { CanvasBoardsView } from "./CloudCanvasEmbed.web";
import { OpenArtifactTypeIcon } from "./OpenArtifactTypeIcon.web";
import { ShareControl } from "./draftdb/ShareControl.web";
import { OutputChatAction, type OutputMade } from "./PrecisionOutputsParts.web";
import { SlideDeckViewer, useSlideDeck } from "./SlideDeckViewer.web";
export { OpenArtifactTypeIcon };

export interface OpenArtifactStageProps {
  artifactId: string;
  isZh: boolean;
  /** Who made it and when, for the bar, and the way to the chat it came from. */
  made?: (artifact: OpenArtifactInfo) => OutputMade | null;
  /** The chat it came from is right beside it: changes are asked for there, not from a button. */
  besideChat?: boolean;
  /** Optional override to deliver comments/Ask straight into the active chat composer/session. */
  onSendToAgent?: (text: string) => Promise<void> | void;
  /** Called when the artifact title changes or is deleted. */
  onArtifactUpdated?: (artifact: OpenArtifactInfo) => void;
  onArtifactDeleted?: (id: string) => void;
}

/**
 * A design canvas, read again when an agent changes it: whether its artboards are all plain
 * pages (the app's to show, null until its files are known), and those artboards.
 */
function useDesignCanvas(artifactId: string | null) {
  const files = useQuery(
    {
      queryKey: odkQueryKeys.designCanvasFiles(artifactId ?? ""),
      queryFn: () => listCanvasFiles(artifactId!),
      enabled: Boolean(artifactId),
      staleTime: 0,
      refetchInterval: 4_000,
    },
    odkQueryClient,
  );
  const canvas = useQuery<DesignCanvas, Error>(
    {
      queryKey: odkQueryKeys.designCanvas(artifactId ?? "", files.data ? canvasFilesKey(files.data) : ""),
      queryFn: () => loadDesignCanvas(artifactId!, files.data!),
      enabled: Boolean(artifactId && files.data && showsCanvasItself(files.data)),
      staleTime: Infinity,
      gcTime: 60_000,
      // What was read is kept, so going on after a failed read only asks for the rest
      refetchInterval: (query) => (query.state.status === "error" ? 5_000 : false),
      // The old artboards stay up while the changed ones load, but never another canvas's
      placeholderData: (previous, query) =>
        query?.queryKey[2] === artifactId ? keepPreviousData(previous) : undefined,
    },
    odkQueryClient,
  );
  // A read that fails once (a phone between networks) leaves the artboards that were up
  const shown = useRef<{ id: string; boards: DesignCanvas["boards"] } | null>(null);
  if (artifactId && canvas.data) shown.current = { id: artifactId, boards: canvas.data.boards };
  const boards = artifactId && shown.current?.id === artifactId ? shown.current.boards : null;
  return {
    own: files.data ? showsCanvasItself(files.data) : null,
    boards,
    error: boards ? null : (canvas.error ?? (files.data ? null : files.error)),
  };
}

export function OpenArtifactStage({
  artifactId,
  isZh,
  made,
  besideChat = false,
  onSendToAgent,
  onArtifactUpdated,
  onArtifactDeleted,
}: OpenArtifactStageProps) {
  const [session, setSession] = useState<OpenArtifactFrameSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** Set where the app itself serves the editor (the paired iOS app). */
  const [shellOrigin, setShellOrigin] = useState<string | null>(null);
  /** A design canvas of plain artboards: the app shows it, with or without the editor. */
  const [ownCanvas, setOwnCanvas] = useState(false);
  const [isDesign, setIsDesign] = useState(false);
  /** Counts up when a canvas the app was showing gets an artboard only the editor can show. */
  const [reopened, setReopened] = useState(0);
  const [chrome, setChrome] = useState<OpenArtifactChromeReport>({});
  const [askText, setAskText] = useState("");
  const [askOpen, setAskOpen] = useState(false);
  const [askBusy, setAskBusy] = useState(false);
  const [askSent, setAskSent] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const frame = usePageFrame();
  // A phone shows one thing at a time, so the share panel is a sheet there
  const phone = frame.density === "touch" && !frame.split;

  const onSendToAgentRef = useRef(onSendToAgent);
  onSendToAgentRef.current = onSendToAgent;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSession(null);
    setOwnCanvas(false);
    setIsDesign(false);
    void issueOpenArtifactFrameToken(artifactId)
      .then(async (res) => {
        // The app shows slides and a canvas of plain artboards itself, and a page is its
        // own; the rest need their editor
        const type = res.artifact.artifact_type;
        const canvas = type === "design" && showsCanvasItself(await listCanvasFiles(artifactId));
        const own = type === "slides" || canvas;
        const shell = own ? null : await shellEditorOrigin(res);
        const noEditor = !own && type !== "page" && !shell && !(await hubHasEditors());
        // A design stays watched: an empty one opens by itself once an agent fills it
        if (noEditor && type !== "design") throw new Error("no_editor");
        if (cancelled) return;
        if (noEditor) setError("no_editor");
        setIsDesign(type === "design");
        setOwnCanvas(canvas);
        setShellOrigin(shell);
        setSession(res);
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
  }, [artifactId, reopened]);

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
      onNotify: (msg) => showNotice(msg),
      onChromeReport: (report) => setChrome(report),
      onTitleChange: (nextTitle) => {
        setSession((prev) =>
          prev ? { ...prev, artifact: { ...prev.artifact, title: nextTitle } } : prev,
        );
      },
    });
  }, [session, shellOrigin, targetOrigin]);

  const isDeck = session?.artifact.artifact_type === "slides";
  const deck = useSlideDeck(isDeck ? artifactId : null);
  const [exporting, setExporting] = useState(false);
  const canvas = useDesignCanvas(isDesign ? artifactId : null);
  // What the canvas's files say now wins over what they said when it was opened
  const showsCanvas = isDesign && (canvas.own ?? ownCanvas);
  useEffect(() => {
    if (ownCanvas && canvas.own === false) setReopened((n) => n + 1);
  }, [ownCanvas, canvas.own]);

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
      showExported(
        saved,
        `${isZh ? "已导出" : "Exported"} ${format.toUpperCase()}`,
        isZh,
        notes.length > 0 ? notes.join(isZh ? "，" : ", ") : undefined,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      showNotice(isZh ? `导出失败：${message}` : `Export failed: ${message}`, { tone: "error" });
    } finally {
      setExporting(false);
    }
  };

  const handleRename = async (title: string) => {
    if (!session) return;
    try {
      const updated = await updateOpenArtifact(session.artifact.id, { title });
      setSession((prev) => (prev ? { ...prev, artifact: updated } : prev));
      onArtifactUpdated?.(updated);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err), { tone: "error" });
    }
  };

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
    try {
      await deleteOpenArtifact(session.artifact.id);
      onArtifactDeleted?.(session.artifact.id);
    } catch (err) {
      showNotice(err instanceof Error ? err.message : String(err), { tone: "error" });
    }
  }, [session, onArtifactDeleted]);

  const maker = session ? made?.(session.artifact) : null;
  const canAskAgent = !besideChat && Boolean(onSendToAgent || session?.artifact.terminal_id);

  return (
    <div
      data-testid="open-artifact-stage"
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-surface"
    >
      <DetailBar
        actions={
          <>
            <OutputChatAction made={maker} />
            {session ? (
              <ShareControl
                kind="open_artifact"
                artifactType={session.artifact.artifact_type}
                targetId={session.artifact.id}
                compact={phone}
                size="icon-sm"
              />
            ) : null}
            {canAskAgent && session ? (
              <Popover open={askOpen} onOpenChange={setAskOpen}>
                <PopoverTrigger
                  render={
                    <DetailBarButton aria-label={isZh ? "让智能体修改" : "Ask the agent"}>
                      <Sparkles />
                      <span className="hidden @min-[480px]/detailbar:inline">
                        {isZh ? "让智能体修改" : "Ask the agent"}
                      </span>
                      <span className="@min-[480px]/detailbar:hidden">{isZh ? "修改" : "Ask"}</span>
                    </DetailBarButton>
                  }
                />
                <PopoverPopup align="end" className="w-80">
                  <div className="flex flex-col gap-2">
                    <div className="text-xs font-medium text-foreground">
                      {isZh ? "想怎么改？" : "What should change?"}
                    </div>
                    <Input
                      size="sm"
                      value={askText}
                      onChange={(e) => setAskText(e.target.value)}
                      placeholder={
                        isZh
                          ? "例如：把第 2 页改成对比图表"
                          : "e.g. Turn slide 2 into a comparison chart"
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !isImeComposingEvent(e)) void handleAskAgent();
                      }}
                    />
                    <div className="flex justify-end">
                      <Button
                        variant="default"
                        size="sm"
                        disabled={askBusy || !askText.trim()}
                        onClick={() => void handleAskAgent()}
                      >
                        {askSent ? <Check /> : <Send />}
                        <span>
                          {askSent ? (isZh ? "已发送" : "Sent") : isZh ? "发送" : "Send"}
                        </span>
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
                    <DetailBarButton
                      busy={exporting}
                      disabled={exporting || !deck.slides?.length}
                      data-testid="slide-deck-export"
                    >
                      {exporting ? null : <Download />}
                      <span>
                        {exporting ? (isZh ? "导出中…" : "Exporting…") : isZh ? "导出" : "Export"}
                      </span>
                    </DetailBarButton>
                  }
                />
                <MenuPopup align="end">
                  <MenuItem onClick={() => void handleExport("pdf")}>
                    <FileText />
                    <span>PDF</span>
                  </MenuItem>
                  <MenuItem onClick={() => void handleExport("pptx")}>
                    <Presentation />
                    <span>{isZh ? "PPTX（每页一张图）" : "PPTX (one picture per slide)"}</span>
                  </MenuItem>
                </MenuPopup>
              </Menu>
            ) : null}
          </>
        }
        menu={
          onArtifactDeleted && session ? (
            <DetailBarMenu testId="open-artifact-stage-more">
              <MenuItem variant="destructive" onClick={() => setDeleting(true)}>
                <Trash2 />
                <span>{isZh ? "删除" : "Delete"}</span>
              </MenuItem>
            </DetailBarMenu>
          ) : null
        }
      >
        {session ? (
          <DetailTitle
            value={session.artifact.title}
            meta={maker?.meta}
            picture={maker?.picture}
            onRename={(title) => void handleRename(title)}
          />
        ) : null}
        <DetailSaveState state={chrome.saved === "dirty" ? "saving" : chrome.saved} />
      </DetailBar>

      <ConfirmDeleteDialog
        open={deleting}
        name={session?.artifact.title ?? ""}
        onClose={() => setDeleting(false)}
        onDelete={handleDelete}
      />

      {/* Editor Canvas */}
      <div className="relative flex min-h-0 flex-1 flex-col bg-background">
        {loading ? (
          <div className="flex flex-1 items-center justify-center gap-2 text-xs text-foreground-muted">
            <Loader2 size={15} className="animate-spin" />
            <span>{isZh ? "正在打开…" : "Opening…"}</span>
          </div>
        ) : showsCanvas ? (
          canvas.boards ? (
            <div data-testid="design-canvas-viewer" className="flex min-h-0 flex-1 flex-col">
              <CanvasBoardsView boards={canvas.boards} initialBoardIndex={null} isZh={isZh} />
            </div>
          ) : (
            <div className="flex flex-1 items-center justify-center gap-2 text-sub text-foreground-muted">
              {canvas.error ? (
                <span>{canvas.error.message}</span>
              ) : (
                <>
                  <Loader2 size={15} className="animate-spin" />
                  <span>{isZh ? "正在加载画布…" : "Loading the canvas…"}</span>
                </>
              )}
            </div>
          )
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
