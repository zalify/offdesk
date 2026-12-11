import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import {
  DEFAULT_FILES_MACHINES,
  DEFAULT_PINNED_FOLDERS,
  DEFAULT_TREES_BY_MACHINE,
  buildBreadcrumbSegments,
  cacheKeyOf,
  createInitialSelectedFile,
  filterFileNodes,
  getParentRemotePath,
  joinRemotePath,
  type FilesMachineOption,
  type GitFileMarker,
  type PinnedFolderItem,
  type PrecisionFileNode,
  type PrecisionFilesMode,
} from "@/lib/precisionFilesHelpers";
import { fetchPrecisionRemoteEntries } from "@/lib/usePrecisionRemoteFiles";
import {
  Button,
  FileInput,
  Input,
  UnstyledAction,
} from "@/components/odk-ui";
import { PrecisionFileMobileView } from "./PrecisionFileMobileView.web";
import { PrecisionFilePreviewPanel } from "./PrecisionFilePreviewPanel.web";
import { PrecisionFileSidebar } from "./PrecisionFileSidebar.web";
import { PrecisionFileToolbar } from "./PrecisionFileToolbar.web";

export {
  DEFAULT_FILES_MACHINES,
  DEFAULT_PINNED_FOLDERS,
  DEFAULT_TREES_BY_MACHINE,
  buildBreadcrumbSegments,
  getParentRemotePath,
  joinRemotePath,
  type FilesMachineOption,
  type GitFileMarker,
  type PinnedFolderItem,
  type PrecisionFileNode,
  type PrecisionFilesMode,
};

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
    () => createInitialSelectedFile(initialSelectedPath),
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

  const filteredRootEntries = useMemo(
    () => filterFileNodes(rootEntries, filterQuery),
    [rootEntries, filterQuery],
  );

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

  const hiddenUploadInput = (
    <FileInput
      inputRef={fileInputRef}
      multiple
      onChange={(e) => void handleUploadFiles(e.target.files)}
    />
  );

  const createFolderBar = creatingFolder ? (
    <form
      onSubmit={(e) => void handleCreateFolder(e)}
      className="flex items-center gap-1.5 border-b border-border-outline bg-background px-2.5 py-2"
    >
      <Input
        size="sm"
        value={newFolderName}
        onChange={(e) => setNewFolderName(e.target.value)}
        placeholder={isZh ? "输入新文件夹名称…" : "New folder name…"}
        autoFocus
        className="flex-1 text-xs"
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
          <UnstyledAction
            onClick={() => setErrorMsg(null)}
            className="shrink-0 text-[11px] font-medium text-danger underline"
          >
            {isZh ? "关闭" : "Dismiss"}
          </UnstyledAction>
        </div>
      ) : null}
      {noticeMsg && !errorMsg ? (
        <div className="flex items-center justify-between gap-2 border-b border-border-outline bg-background-secondary/60 px-3 py-1.5 text-xs text-foreground-secondary">
          <span className="truncate">{noticeMsg}</span>
          <UnstyledAction
            aria-label={isZh ? "关闭" : "Dismiss"}
            onClick={() => setNoticeMsg(null)}
            className="shrink-0 text-[11px] text-foreground-muted hover:text-foreground"
          >
            ✕
          </UnstyledAction>
        </div>
      ) : null}
    </>
  );

  // ── MOBILE MODE ───────────────────────────────────────────────────────
  if (mode === "mobile") {
    return (
      <PrecisionFileMobileView
        className={className}
        isZh={isZh}
        liveMode={liveMode}
        machines={machines}
        machineId={machineId}
        currentPath={currentPath}
        pinnedFolders={pinnedFolders}
        parentPath={parentPath}
        breadcrumbs={breadcrumbs}
        filterQuery={filterQuery}
        filterPlaceholder={t("files.filterPlaceholder")}
        showHidden={showHidden}
        busyAction={busyAction}
        isRootLoading={isRootLoading}
        filteredRootEntries={filteredRootEntries}
        selectedFile={selectedFile}
        mobilePreviewOpen={mobilePreviewOpen}
        hiddenUploadInput={hiddenUploadInput}
        createFolderBar={createFolderBar}
        statusBanners={statusBanners}
        onNavigateDir={handleNavigateDir}
        onSelectFile={handleSelectFileNode}
        onCloseMobilePreview={() => setMobilePreviewOpen(false)}
        onToggleHidden={() => setShowHidden((v) => !v)}
        onToggleCreateFolder={() => setCreatingFolder((v) => !v)}
        onTriggerUpload={() => fileInputRef.current?.click()}
        onRefresh={handleRefresh}
        onFilterChange={setFilterQuery}
        onReferenceInChat={onReferenceInChat}
      />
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

      <PrecisionFileToolbar
        isInline={isInline}
        isZh={isZh}
        liveMode={liveMode}
        machines={machines}
        machineId={machineId}
        activeMachine={activeMachine}
        currentPath={currentPath}
        parentPath={parentPath}
        breadcrumbs={breadcrumbs}
        showHidden={showHidden}
        busyAction={busyAction}
        isRootLoading={isRootLoading}
        onNavigateDir={handleNavigateDir}
        onStartAgentHere={onStartAgentHere}
        onToggleCreateFolder={() => setCreatingFolder((v) => !v)}
        onTriggerUpload={() => fileInputRef.current?.click()}
        onToggleHidden={() => setShowHidden((v) => !v)}
        onRefresh={handleRefresh}
      />

      {createFolderBar}
      {statusBanners}

      {/* Main split body: Left directory tree + Right live file preview */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <PrecisionFileSidebar
          isInline={isInline}
          isZh={isZh}
          filterQuery={filterQuery}
          filterPlaceholder={t("files.filterPlaceholder")}
          onFilterChange={setFilterQuery}
          pinnedFolders={pinnedFolders}
          machineId={machineId}
          currentPath={currentPath}
          showHidden={showHidden}
          liveMode={liveMode}
          isRootLoading={isRootLoading}
          filteredRootEntries={filteredRootEntries}
          expandedDirs={expandedDirs}
          selectedFilePath={selectedFile?.path}
          dirCache={dirCache}
          loadingDirs={loadingDirs}
          onNavigateDir={handleNavigateDir}
          onToggleDir={handleToggleDirNode}
          onSelectFile={handleSelectFileNode}
          onReferenceInChat={onReferenceInChat}
          onTrashNode={(node) => void handleTrashNode(node)}
        />

        {/* Right pane: Live file preview */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface">
          <PrecisionFilePreviewPanel
            selectedFile={selectedFile}
            liveMode={liveMode}
            machineId={machineId}
            currentPath={currentPath}
            isZh={isZh}
            onReferenceInChat={onReferenceInChat}
          />
        </div>
      </div>
    </section>
  );
}

export default PrecisionFilesView;
