import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  AtSign,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  FileCode2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Home,
  Laptop,
  Loader2,
  Pin,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import {
  fsOp,
  uploadAbort,
  uploadBegin,
  uploadChunk,
  uploadEnd,
} from "@/lib/api";
import { cn } from "@/lib/cn";
import { uploadToDirectory } from "@/lib/fileManager";
import { useI18n } from "@/lib/i18n";
import { fetchPrecisionRemoteEntries } from "@/lib/usePrecisionRemoteFiles";
import { PrecisionRemoteFilePreview } from "./PrecisionRemoteFilePreview.web";
import { Button, Input } from "./ui";

export type PrecisionFilesMode = "full" | "inline" | "mobile";

export type GitFileMarker = "M" | "A" | "D" | "U";

export interface FilesMachineOption {
  id: string;
  label: string;
  host: string;
  online: boolean;
  relayMode: "direct" | "encrypted";
}

export interface PinnedFolderItem {
  id: string;
  label: string;
  path: string;
  machineId: string;
}

export interface PrecisionFileNode {
  id: string;
  name: string;
  path: string;
  kind: "dir" | "file";
  gitStatus?: GitFileMarker;
  sizeLabel?: string;
  updatedLabel?: string;
  language?: string;
  content?: string;
  children?: PrecisionFileNode[];
}

export interface PrecisionFilesViewProps {
  mode: PrecisionFilesMode;
  /** When true, fetches real directories, file previews, uploads, and fsOps from the Hub. */
  liveMode?: boolean;
  machines?: FilesMachineOption[];
  initialMachineId?: string;
  initialRootPath?: string;
  pinnedFolders?: PinnedFolderItem[];
  treesByMachine?: Record<string, PrecisionFileNode[]>;
  initialSelectedPath?: string;
  onSelectFile?: (file: PrecisionFileNode) => void;
  onReferenceInChat?: (filePath: string, machineId: string) => void;
  onOpenInTerminal?: (dirPath: string, machineId: string) => void;
  onStartAgentHere?: (dirPath: string, machineId: string) => void;
  onUpload?: (dirPath: string, machineId: string) => void;
  className?: string;
}

export const DEFAULT_FILES_MACHINES: FilesMachineOption[] = [
  {
    id: "mac-studio-m3",
    label: "Mac Studio",
    host: "mac-studio-m3.local",
    online: true,
    relayMode: "direct",
  },
];

export const DEFAULT_PINNED_FOLDERS: PinnedFolderItem[] = [];

export const DEFAULT_TREES_BY_MACHINE: Record<string, PrecisionFileNode[]> = {};

export function joinRemotePath(dir: string, name: string): string {
  const cleanName = name.replace(/^[/\\]+/, "");
  if (!dir || dir === "/") return `/${cleanName}`;
  return `${dir.replace(/[/\\]+$/, "")}/${cleanName}`;
}

export function getParentRemotePath(path: string): string | null {
  const trimmed = path.trim();
  if (!trimmed || trimmed === "/" || trimmed === "~") return null;
  const normalized = trimmed.replace(/[/\\]+$/, "");
  const idx = normalized.lastIndexOf("/");
  if (idx < 0) return "~";
  if (idx === 0) return "/";
  return normalized.slice(0, idx);
}

export function buildBreadcrumbSegments(
  rawPath: string,
): { label: string; path: string }[] {
  const trimmed = rawPath.trim() || "~";
  if (trimmed === "~") return [{ label: "~", path: "~" }];
  if (trimmed === "/") return [{ label: "/", path: "/" }];

  const isAbs = trimmed.startsWith("/");
  const isTilde = trimmed.startsWith("~/");
  const stripped = isAbs
    ? trimmed.slice(1)
    : isTilde
      ? trimmed.slice(2)
      : trimmed;
  const parts = stripped.split("/").filter(Boolean);

  const segs: { label: string; path: string }[] = [];
  if (isTilde) {
    segs.push({ label: "~", path: "~" });
  } else if (isAbs) {
    segs.push({ label: "/", path: "/" });
  }
  let acc = isTilde ? "~" : isAbs ? "" : "";
  for (const part of parts) {
    acc = acc === "" ? (isAbs ? `/${part}` : part) : `${acc}/${part}`;
    segs.push({ label: part, path: acc });
  }
  return segs;
}

function gitBadgeClass(status: GitFileMarker): string {
  switch (status) {
    case "M":
      return "text-amber-600 dark:text-amber-400";
    case "A":
      return "text-emerald-600 dark:text-emerald-400";
    case "D":
      return "text-danger";
    case "U":
    default:
      return "text-foreground-muted";
  }
}

function isMarkdownNode(node: PrecisionFileNode): boolean {
  return (
    node.language === "markdown" || node.name.toLowerCase().endsWith(".md")
  );
}

function cacheKeyOf(machineId: string, showHidden: boolean, path: string): string {
  return `${machineId}::${showHidden ? "1" : "0"}::${path}`;
}

export function PrecisionFilesView({
  mode,
  liveMode = false,
  machines = DEFAULT_FILES_MACHINES,
  initialMachineId,
  initialRootPath,
  pinnedFolders = DEFAULT_PINNED_FOLDERS,
  treesByMachine = DEFAULT_TREES_BY_MACHINE,
  initialSelectedPath,
  onSelectFile,
  onReferenceInChat,
  onStartAgentHere,
  onUpload,
  className,
}: PrecisionFilesViewProps) {
  const { locale, t } = useI18n();
  const isZh = locale === "zh-CN";

  const [machineId, setMachineId] = useState<string>(
    () => initialMachineId ?? machines[0]?.id ?? "",
  );
  const [currentPath, setCurrentPath] = useState<string>(
    () => (initialRootPath?.trim() ? initialRootPath.trim() : "~"),
  );
  const [showHidden, setShowHidden] = useState(false);
  const [filterQuery, setFilterQuery] = useState("");
  const [selectedFile, setSelectedFile] = useState<PrecisionFileNode | null>(
    () =>
      initialSelectedPath
        ? {
            id: `file:${initialSelectedPath}`,
            name: initialSelectedPath.split("/").pop() ?? initialSelectedPath,
            path: initialSelectedPath,
            kind: "file",
          }
        : null,
  );
  const [mobilePreviewOpen, setMobilePreviewOpen] = useState(false);

  // Live directory cache keyed by `${machineId}::${showHidden}::${dirPath}`
  const [dirCache, setDirCache] = useState<Record<string, PrecisionFileNode[]>>(
    {},
  );
  const [loadingDirs, setLoadingDirs] = useState<Record<string, boolean>>({});
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  // New folder inline form state
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [busyAction, setBusyAction] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadedKeysRef = useRef<Set<string>>(new Set());

  // Sync machineId when real machines arrive asynchronously
  useEffect(() => {
    if (machines.length === 0) return;
    if (!machineId || !machines.some((m) => m.id === machineId)) {
      setMachineId(machines[0].id);
    }
  }, [machines, machineId]);

  const activeMachine = useMemo(
    () => machines.find((m) => m.id === machineId) ?? machines[0] ?? null,
    [machines, machineId],
  );

  const loadDirectory = useCallback(
    async (
      targetMachineId: string,
      dirPath: string,
      opts?: { force?: boolean; hidden?: boolean },
    ) => {
      if (!liveMode || !targetMachineId) return;
      const hidden = opts?.hidden ?? showHidden;
      const key = cacheKeyOf(targetMachineId, hidden, dirPath);
      if (!opts?.force && loadedKeysRef.current.has(key)) return;

      setLoadingDirs((prev) => ({ ...prev, [key]: true }));
      setErrorMsg(null);
      const res = await fetchPrecisionRemoteEntries({
        machineId: targetMachineId,
        path: dirPath,
        enabled: true,
        showHidden: hidden,
      });

      setLoadingDirs((prev) => ({ ...prev, [key]: false }));
      if (res.error) {
        setErrorMsg(res.error);
        return;
      }
      loadedKeysRef.current.add(key);
      setDirCache((prev) => ({ ...prev, [key]: res.entries }));
    },
    [liveMode, showHidden],
  );

  // Load currentPath whenever machineId, currentPath, showHidden, or liveMode changes
  useEffect(() => {
    if (!liveMode || !machineId) return;
    void loadDirectory(machineId, currentPath);
  }, [liveMode, machineId, currentPath, showHidden, loadDirectory]);

  const rootEntries: PrecisionFileNode[] = useMemo(() => {
    if (liveMode) {
      const key = cacheKeyOf(machineId, showHidden, currentPath);
      return dirCache[key] ?? [];
    }
    return treesByMachine[machineId] ?? [];
  }, [liveMode, machineId, showHidden, currentPath, dirCache, treesByMachine]);

  const isRootLoading = liveMode
    ? Boolean(loadingDirs[cacheKeyOf(machineId, showHidden, currentPath)])
    : false;

  const filteredRootEntries = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    if (!q) return rootEntries;
    return rootEntries.filter(
      (n) =>
        n.name.toLowerCase().includes(q) || n.path.toLowerCase().includes(q),
    );
  }, [rootEntries, filterQuery]);

  const breadcrumbs = useMemo(
    () => buildBreadcrumbSegments(currentPath),
    [currentPath],
  );

  const parentPath = useMemo(
    () => getParentRemotePath(currentPath),
    [currentPath],
  );

  const handleNavigateDir = useCallback(
    (nextPath: string, nextMachineId?: string) => {
      const targetMachine = nextMachineId ?? machineId;
      if (nextMachineId && nextMachineId !== machineId) {
        setMachineId(nextMachineId);
      }
      setCurrentPath(nextPath);
      setFilterQuery("");
      setExpandedDirs({});
      setMobilePreviewOpen(false);
      setErrorMsg(null);
      if (liveMode && targetMachine) {
        void loadDirectory(targetMachine, nextPath);
      }
    },
    [liveMode, loadDirectory, machineId],
  );

  const handleRefresh = useCallback(() => {
    if (!liveMode || !machineId) return;
    // Clear cached entries for this machine so expanded folders refresh cleanly too
    const prefix = `${machineId}::`;
    for (const k of Array.from(loadedKeysRef.current)) {
      if (k.startsWith(prefix)) loadedKeysRef.current.delete(k);
    }
    void loadDirectory(machineId, currentPath, { force: true });
    for (const [dirPath, open] of Object.entries(expandedDirs)) {
      if (open) {
        void loadDirectory(machineId, dirPath, { force: true });
      }
    }
  }, [liveMode, machineId, currentPath, expandedDirs, loadDirectory]);

  const handleToggleDirNode = useCallback(
    (node: PrecisionFileNode) => {
      if (mode === "mobile") {
        handleNavigateDir(node.path);
        return;
      }
      const nextOpen = !expandedDirs[node.path];
      setExpandedDirs((prev) => ({ ...prev, [node.path]: nextOpen }));
      if (nextOpen && liveMode && machineId) {
        void loadDirectory(machineId, node.path);
      }
    },
    [mode, expandedDirs, handleNavigateDir, liveMode, machineId, loadDirectory],
  );

  const handleSelectFileNode = useCallback(
    (node: PrecisionFileNode) => {
      setSelectedFile(node);
      if (mode === "mobile") {
        setMobilePreviewOpen(true);
      }
      onSelectFile?.(node);
    },
    [mode, onSelectFile],
  );

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newFolderName.trim();
    if (!name || !machineId || !liveMode) return;
    setBusyAction(true);
    setErrorMsg(null);
    try {
      await fsOp(machineId, {
        op: "mkdir",
        path: joinRemotePath(currentPath, name),
      });
      setNewFolderName("");
      setCreatingFolder(false);
      setNoticeMsg(isZh ? `已创建文件夹 ${name}` : `Created folder ${name}`);
      await loadDirectory(machineId, currentPath, { force: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleTrashNode = async (node: PrecisionFileNode) => {
    if (!machineId || !liveMode) return;
    const confirmed =
      typeof window === "undefined"
        ? true
        : window.confirm(
            isZh
              ? `确定将「${node.name}」移至废纸篓吗？`
              : `Move "${node.name}" to trash?`,
          );
    if (!confirmed) return;
    setBusyAction(true);
    setErrorMsg(null);
    try {
      await fsOp(machineId, { op: "trash", paths: [node.path] });
      if (selectedFile?.path === node.path) {
        setSelectedFile(null);
        setMobilePreviewOpen(false);
      }
      setNoticeMsg(isZh ? `已移至废纸篓：${node.name}` : `Trashed ${node.name}`);
      await loadDirectory(machineId, currentPath, { force: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyAction(false);
    }
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0 || !machineId) return;
    if (!liveMode) {
      onUpload?.(currentPath, machineId);
      return;
    }
    setBusyAction(true);
    setErrorMsg(null);
    let uploadedCount = 0;
    try {
      for (const file of Array.from(files)) {
        setNoticeMsg(
          isZh ? `正在上传 ${file.name}…` : `Uploading ${file.name}…`,
        );
        await uploadToDirectory({
          machineId,
          destDir: currentPath,
          file,
          onConflict: "keep_both",
          api: { uploadBegin, uploadChunk, uploadEnd, uploadAbort },
        });
        uploadedCount += 1;
      }
      setNoticeMsg(
        isZh
          ? `已上传 ${uploadedCount} 个文件到当前目录`
          : `Uploaded ${uploadedCount} file(s)`,
      );
      await loadDirectory(machineId, currentPath, { force: true });
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : String(err || "Upload failed"),
      );
    } finally {
      setBusyAction(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  // Recursive tree renderer for desktop & inline modes
  const renderTreeNodes = (
    nodes: readonly PrecisionFileNode[],
    depth = 0,
  ): React.ReactNode => {
    return nodes.map((node) => {
      const isDir = node.kind === "dir";
      const isExpanded = Boolean(expandedDirs[node.path]);
      const isSelected = !isDir && selectedFile?.path === node.path;
      const childKey = cacheKeyOf(machineId, showHidden, node.path);
      const children = liveMode ? (dirCache[childKey] ?? []) : (node.children ?? []);
      const isChildLoading = liveMode && Boolean(loadingDirs[childKey]);

      return (
        <div key={node.id}>
          <div
            className={cn(
              "group/row flex items-center gap-1 rounded-md pr-1 transition-colors",
              isSelected
                ? "bg-surface text-foreground shadow-xs ring-1 ring-border-outline"
                : "text-foreground-secondary hover:bg-surface-hover/60 hover:text-foreground",
            )}
          >
            <button
              type="button"
              onClick={() =>
                isDir ? handleToggleDirNode(node) : handleSelectFileNode(node)
              }
              onDoubleClick={() => {
                if (isDir) handleNavigateDir(node.path);
              }}
              style={{ paddingLeft: 8 + depth * 14 }}
              className={cn(
                "flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 border-0 bg-transparent py-1.5 pr-1 text-left font-sans text-[12.5px]",
                isSelected ? "font-medium text-foreground" : "text-inherit",
              )}
              title={node.path}
            >
              {isDir ? (
                <>
                  {isChildLoading ? (
                    <Loader2
                      size={12}
                      className="shrink-0 animate-spin text-foreground-muted"
                    />
                  ) : isExpanded ? (
                    <ChevronDown
                      size={12}
                      className="shrink-0 text-foreground-muted"
                    />
                  ) : (
                    <ChevronRight
                      size={12}
                      className="shrink-0 text-foreground-muted"
                    />
                  )}
                  {isExpanded ? (
                    <FolderOpen
                      size={14}
                      strokeWidth={1.75}
                      className="shrink-0 text-brand"
                    />
                  ) : (
                    <Folder
                      size={14}
                      strokeWidth={1.75}
                      className="shrink-0 text-foreground-muted"
                    />
                  )}
                </>
              ) : (
                <>
                  <span className="w-3 shrink-0" />
                  {isMarkdownNode(node) ? (
                    <FileText
                      size={14}
                      strokeWidth={1.75}
                      className="shrink-0 text-foreground-muted"
                    />
                  ) : (
                    <FileCode2
                      size={14}
                      strokeWidth={1.75}
                      className="shrink-0 text-foreground-muted"
                    />
                  )}
                </>
              )}

              <span className="min-w-0 flex-1 truncate">{node.name}</span>

              {node.sizeLabel && !isDir ? (
                <span className="hidden shrink-0 font-mono text-[10.5px] text-foreground-muted sm:inline">
                  {node.sizeLabel}
                </span>
              ) : null}

              {node.gitStatus ? (
                <span
                  title={`Git ${node.gitStatus}`}
                  className={cn(
                    "shrink-0 font-mono text-[10.5px] font-semibold",
                    gitBadgeClass(node.gitStatus),
                  )}
                >
                  {node.gitStatus}
                </span>
              ) : null}
            </button>

            {/* Hover quick actions */}
            <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100">
              {!isDir && onReferenceInChat ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onReferenceInChat(node.path, machineId);
                  }}
                  title={isZh ? "在对话中引用" : "Cite in chat"}
                  className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-foreground-muted hover:bg-surface hover:text-foreground"
                >
                  <AtSign size={12} />
                </button>
              ) : null}
              {liveMode ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void handleTrashNode(node);
                  }}
                  title={isZh ? "移至废纸篓" : "Move to trash"}
                  className="inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-foreground-muted hover:bg-surface hover:text-danger"
                >
                  <Trash2 size={12} />
                </button>
              ) : null}
            </div>
          </div>

          {isDir && isExpanded ? (
            children.length > 0 ? (
              <div>{renderTreeNodes(children, depth + 1)}</div>
            ) : !isChildLoading ? (
              <div
                style={{ paddingLeft: 24 + (depth + 1) * 14 }}
                className="py-1 font-sans text-[11px] text-foreground-muted"
              >
                {isZh ? "空文件夹" : "Empty folder"}
              </div>
            ) : null
          ) : null}
        </div>
      );
    });
  };

  const hiddenUploadInput = (
    <input
      ref={fileInputRef}
      type="file"
      multiple
      className="hidden"
      onChange={(e) => void handleUploadFiles(e.target.files)}
    />
  );

  const createFolderBar = creatingFolder ? (
    <form
      onSubmit={(e) => void handleCreateFolder(e)}
      className="flex items-center gap-1.5 border-b border-border-outline bg-background px-2.5 py-2"
    >
      <Input
        value={newFolderName}
        onChange={(e) => setNewFolderName(e.target.value)}
        placeholder={isZh ? "输入新文件夹名称…" : "New folder name…"}
        autoFocus
        className="h-7 flex-1 text-xs"
      />
      <Button
        type="submit"
        variant="default"
        size="xs"
        disabled={busyAction || !newFolderName.trim()}
      >
        {isZh ? "创建" : "Create"}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => {
          setCreatingFolder(false);
          setNewFolderName("");
        }}
      >
        {isZh ? "取消" : "Cancel"}
      </Button>
    </form>
  ) : null;

  const statusBanners = (
    <>
      {errorMsg ? (
        <div className="flex items-center justify-between gap-2 border-b border-danger/25 bg-danger/10 px-3 py-1.5 text-xs text-danger">
          <span className="truncate">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="shrink-0 cursor-pointer border-0 bg-transparent text-[11px] font-medium text-danger underline"
          >
            {isZh ? "关闭" : "Dismiss"}
          </button>
        </div>
      ) : null}
      {noticeMsg && !errorMsg ? (
        <div className="flex items-center justify-between gap-2 border-b border-border-outline bg-background-secondary/60 px-3 py-1.5 text-xs text-foreground-secondary">
          <span className="truncate">{noticeMsg}</span>
          <button
            type="button"
            onClick={() => setNoticeMsg(null)}
            className="shrink-0 cursor-pointer border-0 bg-transparent text-[11px] text-foreground-muted hover:text-foreground"
          >
            ✕
          </button>
        </div>
      ) : null}
    </>
  );

  const renderPreviewPane = (withBackButton = false) => {
    if (!selectedFile) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-foreground-muted">
          <FileCode2 size={28} strokeWidth={1.5} className="opacity-50" />
          <div className="text-[13px] font-medium text-foreground-secondary">
            {isZh ? "选择一个文件预览内容" : "Select a file to preview"}
          </div>
          <div className="max-w-[260px] text-xs">
            {isZh
              ? "支持实时查看代码、Markdown、下载二进制文件，或一键 @ 引用到当前对话。"
              : "Inspect code, Markdown, download binaries, or @ cite directly in chat."}
          </div>
        </div>
      );
    }

    if (liveMode && machineId) {
      return (
        <PrecisionRemoteFilePreview
          machineId={machineId}
          path={selectedFile.path}
          cwd={currentPath}
          onBackToTree={
            withBackButton ? () => setMobilePreviewOpen(false) : undefined
          }
          onReferenceInChat={
            onReferenceInChat
              ? (p) => onReferenceInChat(p, machineId)
              : undefined
          }
        />
      );
    }

    // Static fallback (unit tests / non-live preview)
    return (
      <div className="flex flex-1 flex-col overflow-auto p-4 font-mono text-xs text-foreground">
        <div className="mb-2 font-sans text-sm font-semibold">
          {selectedFile.name}
        </div>
        <pre className="m-0 whitespace-pre-wrap">
          {selectedFile.content ?? ""}
        </pre>
      </div>
    );
  };

  // ── MOBILE MODE ───────────────────────────────────────────────────────
  if (mode === "mobile") {
    if (mobilePreviewOpen && selectedFile) {
      return (
        <section
          data-testid="precision-files-mobile"
          className={cn(
            "flex h-full min-h-0 flex-col bg-surface text-foreground",
            className,
          )}
        >
          {hiddenUploadInput}
          {renderPreviewPane(true)}
        </section>
      );
    }

    return (
      <section
        data-testid="precision-files-mobile"
        className={cn(
          "flex h-full min-h-0 flex-col bg-background text-foreground",
          className,
        )}
      >
        {hiddenUploadInput}

        {/* Machine chips + toolbar */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-surface px-3 py-2">
          <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto">
            {machines.map((m) => {
              const active = m.id === machineId;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleNavigateDir("~", m.id)}
                  className={cn(
                    "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors",
                    active
                      ? "border-border-outline bg-background text-foreground shadow-xs"
                      : "border-transparent bg-transparent text-foreground-muted",
                  )}
                >
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      m.online ? "bg-success" : "bg-foreground-muted",
                    )}
                  />
                  <span>{m.label}</span>
                </button>
              );
            })}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={() => setShowHidden((v) => !v)}
              title={isZh ? "显示/隐藏点文件" : "Toggle hidden files"}
            >
              {showHidden ? <Eye size={14} /> : <EyeOff size={14} />}
            </Button>
            {liveMode ? (
              <>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  onClick={() => setCreatingFolder((v) => !v)}
                  title={isZh ? "新建文件夹" : "New folder"}
                >
                  <FolderPlus size={14} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  disabled={busyAction}
                  onClick={() => fileInputRef.current?.click()}
                  title={isZh ? "上传文件" : "Upload file"}
                >
                  <Upload size={14} />
                </Button>
              </>
            ) : null}
            <Button
              variant="ghost"
              size="icon-xs"
              onClick={handleRefresh}
              title={isZh ? "刷新" : "Refresh"}
            >
              <RefreshCw
                size={14}
                className={isRootLoading ? "animate-spin" : undefined}
              />
            </Button>
          </div>
        </div>

        {/* Pinned project shortcuts */}
        {pinnedFolders.length > 0 ? (
          <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-border-outline bg-background px-3 py-1.5">
            {pinnedFolders.map((pin) => {
              const active =
                pin.machineId === machineId && currentPath === pin.path;
              return (
                <button
                  key={pin.id}
                  type="button"
                  onClick={() => handleNavigateDir(pin.path, pin.machineId)}
                  className={cn(
                    "inline-flex h-6 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium",
                    active
                      ? "border-border-outline bg-surface text-foreground shadow-xs"
                      : "border-transparent bg-surface/50 text-foreground-muted",
                  )}
                >
                  <Pin size={10} />
                  <span>{pin.label}</span>
                </button>
              );
            })}
          </div>
        ) : null}

        {/* Breadcrumb bar */}
        <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border-outline bg-background px-3 py-1.5 font-mono text-[11.5px] text-foreground-muted">
          {parentPath ? (
            <button
              type="button"
              onClick={() => handleNavigateDir(parentPath)}
              className="mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-border-outline bg-surface text-foreground"
              aria-label={isZh ? "上一级目录" : "Parent folder"}
            >
              <ArrowUp size={12} />
            </button>
          ) : null}
          {breadcrumbs.map((seg, idx) => (
            <React.Fragment key={seg.path}>
              {idx > 0 && seg.label !== "/" ? (
                <span className="opacity-50">/</span>
              ) : null}
              <button
                type="button"
                onClick={() => handleNavigateDir(seg.path)}
                className={cn(
                  "shrink-0 rounded border-0 bg-transparent px-1 py-0.5 font-mono text-[11.5px]",
                  idx === breadcrumbs.length - 1
                    ? "font-semibold text-foreground"
                    : "text-foreground-muted",
                )}
              >
                {seg.label}
              </button>
            </React.Fragment>
          ))}
        </div>

        {/* Search input */}
        <div className="shrink-0 border-b border-border-outline bg-background px-3 py-2">
          <div className="relative flex items-center">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 text-foreground-muted"
            />
            <Input
              type="search"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder={t("files.filterPlaceholder")}
              className="h-9 pl-8 text-xs"
            />
          </div>
        </div>

        {createFolderBar}
        {statusBanners}

        {/* Entries list */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-surface">
          {isRootLoading && filteredRootEntries.length === 0 ? (
            <div className="flex items-center justify-center gap-2 p-8 text-xs text-foreground-muted">
              <Loader2 size={15} className="animate-spin" />
              <span>{isZh ? "正在读取目录…" : "Loading directory…"}</span>
            </div>
          ) : filteredRootEntries.length === 0 ? (
            <div className="p-8 text-center text-xs text-foreground-muted">
              {isZh ? "当前目录为空" : "Directory is empty"}
            </div>
          ) : (
            filteredRootEntries.map((node) => {
              const isDir = node.kind === "dir";
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() =>
                    isDir
                      ? handleNavigateDir(node.path)
                      : handleSelectFileNode(node)
                  }
                  className="flex min-h-[44px] w-full items-center gap-2.5 border-0 border-b border-border-outline/60 bg-transparent px-3.5 py-2 text-left text-[13.5px] text-foreground active:bg-surface-hover/60"
                >
                  {isDir ? (
                    <Folder
                      size={16}
                      strokeWidth={1.75}
                      className="shrink-0 text-brand"
                    />
                  ) : isMarkdownNode(node) ? (
                    <FileText
                      size={16}
                      strokeWidth={1.75}
                      className="shrink-0 text-foreground-muted"
                    />
                  ) : (
                    <FileCode2
                      size={16}
                      strokeWidth={1.75}
                      className="shrink-0 text-foreground-muted"
                    />
                  )}
                  <span className="min-w-0 flex-1 truncate">{node.name}</span>
                  {node.sizeLabel && !isDir ? (
                    <span className="shrink-0 font-mono text-[11px] text-foreground-muted">
                      {node.sizeLabel}
                    </span>
                  ) : null}
                  {node.gitStatus ? (
                    <span
                      className={cn(
                        "shrink-0 font-mono text-[11px] font-semibold",
                        gitBadgeClass(node.gitStatus),
                      )}
                    >
                      {node.gitStatus}
                    </span>
                  ) : null}
                  {isDir ? (
                    <ChevronRight
                      size={14}
                      className="shrink-0 text-foreground-muted"
                    />
                  ) : null}
                </button>
              );
            })
          )}
        </div>
      </section>
    );
  }

  // ── INLINE (STAGE) & FULL (DESKTOP) MODES ────────────────────────────
  const isInline = mode === "inline";

  return (
    <section
      data-testid={
        isInline ? "precision-files-inline" : "precision-files-full"
      }
      className={cn(
        "flex h-full min-h-0 w-full flex-col overflow-hidden bg-surface text-foreground",
        className,
      )}
    >
      {hiddenUploadInput}

      {/* Top toolbar: Machine pills + Breadcrumbs + Actions */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border-outline bg-background px-3">
        <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
          {/* Machine selector */}
          <div className="flex shrink-0 items-center gap-1">
            {machines.map((m) => {
              const active = m.id === machineId;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleNavigateDir("~", m.id)}
                  className={cn(
                    "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition-colors",
                    active
                      ? "border-border-outline bg-surface text-foreground shadow-xs"
                      : "border-transparent bg-transparent text-foreground-muted hover:bg-surface-hover/50 hover:text-foreground",
                  )}
                >
                  <Laptop size={12} strokeWidth={1.8} />
                  <span className="max-w-[120px] truncate">{m.label}</span>
                  <span
                    className={cn(
                      "h-1.5 w-1.5 rounded-full",
                      m.online ? "bg-success" : "bg-foreground-muted",
                    )}
                  />
                </button>
              );
            })}
          </div>

          <span className="h-4 w-px shrink-0 bg-border-outline" />

          {/* Up + Breadcrumbs */}
          <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto font-mono text-[11.5px] text-foreground-muted [scrollbar-width:none]">
            <button
              type="button"
              onClick={() => handleNavigateDir("~")}
              title={isZh ? "主目录 (~)" : "Home (~)"}
              className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-foreground-muted hover:bg-surface hover:text-foreground"
            >
              <Home size={12} />
            </button>
            {parentPath ? (
              <button
                type="button"
                onClick={() => handleNavigateDir(parentPath)}
                title={isZh ? "返回上一级" : "Up one level"}
                className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded border-0 bg-transparent text-foreground-muted hover:bg-surface hover:text-foreground"
              >
                <ArrowUp size={12} />
              </button>
            ) : null}
            {breadcrumbs.map((seg, idx) => (
              <React.Fragment key={seg.path}>
                {idx > 0 && seg.label !== "/" ? (
                  <span className="px-0.5 opacity-45">/</span>
                ) : null}
                <button
                  type="button"
                  onClick={() => handleNavigateDir(seg.path)}
                  className={cn(
                    "shrink-0 cursor-pointer rounded border-0 bg-transparent px-1 py-0.5 font-mono text-[11.5px] transition-colors hover:bg-surface hover:text-foreground",
                    idx === breadcrumbs.length - 1
                      ? "font-semibold text-foreground"
                      : "text-foreground-muted",
                  )}
                >
                  {seg.label}
                </button>
              </React.Fragment>
            ))}
          </div>
        </div>

        {/* Right toolbar actions */}
        <div className="flex shrink-0 items-center gap-1">
          {onStartAgentHere && activeMachine ? (
            <Button
              variant="outline"
              size="xs"
              onClick={() => onStartAgentHere(currentPath, activeMachine.id)}
              title={isZh ? "在此目录发起新对话" : "New chat in this folder"}
            >
              <Sparkles size={12} strokeWidth={1.8} />
              {!isInline ? (
                <span>{isZh ? "在此对话" : "Chat here"}</span>
              ) : null}
            </Button>
          ) : null}
          {liveMode ? (
            <>
              <Button
                variant="outline"
                size="xs"
                onClick={() => setCreatingFolder((v) => !v)}
                title={isZh ? "新建文件夹" : "New folder"}
              >
                <FolderPlus size={12} strokeWidth={1.8} />
              </Button>
              <Button
                variant="outline"
                size="xs"
                disabled={busyAction}
                onClick={() => fileInputRef.current?.click()}
                title={isZh ? "上传文件到当前目录" : "Upload file"}
              >
                <Upload size={12} strokeWidth={1.8} />
                {!isInline ? <span>{isZh ? "上传" : "Upload"}</span> : null}
              </Button>
            </>
          ) : null}
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={() => setShowHidden((v) => !v)}
            title={
              showHidden
                ? isZh
                  ? "隐藏点文件"
                  : "Hide dotfiles"
                : isZh
                  ? "显示隐藏文件"
                  : "Show dotfiles"
            }
          >
            {showHidden ? <Eye size={13} /> : <EyeOff size={13} />}
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            onClick={handleRefresh}
            title={isZh ? "刷新目录" : "Refresh"}
          >
            <RefreshCw
              size={13}
              className={isRootLoading ? "animate-spin" : undefined}
            />
          </Button>
        </div>
      </div>

      {createFolderBar}
      {statusBanners}

      {/* Main split body: Left directory tree + Right live file preview */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left pane: Pinned folders + Filter + Tree */}
        <div
          data-testid={isInline ? "precision-files-inline-tree" : "precision-files-tree"}
          className={cn(
            "flex min-h-0 shrink-0 flex-col border-r border-border-outline bg-background",
            isInline ? "w-[220px]" : "w-[272px]",
          )}
        >
          {/* Search filter */}
          <div className="shrink-0 border-b border-border-outline p-2">
            <div className="relative flex items-center">
              <Search
                size={13}
                className="pointer-events-none absolute left-2.5 text-foreground-muted"
              />
              <Input
                type="search"
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                placeholder={t("files.filterPlaceholder")}
                className="h-7.5 pl-7.5 text-xs"
              />
            </div>
          </div>

          {/* Real pinned project shortcuts */}
          {pinnedFolders.length > 0 ? (
            <div className="shrink-0 border-b border-border-outline px-2 py-2">
              <div className="mb-1 px-1.5 text-[10.5px] font-medium text-foreground-muted">
                {isZh ? "项目目录" : "Project Folders"}
              </div>
              <div className="flex flex-col gap-0.5">
                {pinnedFolders.map((pin) => {
                  const active =
                    pin.machineId === machineId && currentPath === pin.path;
                  return (
                    <button
                      key={pin.id}
                      type="button"
                      onClick={() => handleNavigateDir(pin.path, pin.machineId)}
                      title={pin.path}
                      className={cn(
                        "flex w-full cursor-pointer items-center gap-1.5 rounded-md border-0 px-2 py-1 text-left text-xs transition-colors",
                        active
                          ? "bg-surface font-medium text-foreground shadow-xs ring-1 ring-border-outline"
                          : "bg-transparent text-foreground-muted hover:bg-surface-hover/50 hover:text-foreground",
                      )}
                    >
                      <Pin size={11} className="shrink-0 opacity-70" />
                      <span className="min-w-0 flex-1 truncate">
                        {pin.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Directory tree */}
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {isRootLoading && filteredRootEntries.length === 0 ? (
              <div className="flex items-center justify-center gap-2 p-6 text-xs text-foreground-muted">
                <Loader2 size={14} className="animate-spin" />
                <span>{isZh ? "读取目录…" : "Loading…"}</span>
              </div>
            ) : filteredRootEntries.length === 0 ? (
              <div className="p-6 text-center text-xs text-foreground-muted">
                {filterQuery.trim()
                  ? isZh
                    ? "无匹配文件"
                    : "No matching files"
                  : isZh
                    ? "当前目录为空"
                    : "Empty directory"}
              </div>
            ) : (
              renderTreeNodes(filteredRootEntries, 0)
            )}
          </div>
        </div>

        {/* Right pane: Live file preview */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface">
          {renderPreviewPane(false)}
        </div>
      </div>
    </section>
  );
}

export default PrecisionFilesView;
