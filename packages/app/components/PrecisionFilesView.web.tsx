import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  RemoteFileError,
  fsOp,
  listDirectory as apiListDirectory,
  readFile as apiReadFile,
  uploadAbort,
  uploadBegin,
  uploadChunk,
  uploadEnd,
} from "@/lib/api";
import { pathBasename } from "@/lib/assistantAttach";
import { cn } from "@/lib/cn";
import { uploadToDirectory } from "@/lib/fileManager";
import { useI18n } from "@/lib/i18n";
import {
  DEFAULT_FILES_MACHINES,
  DEFAULT_PINNED_FOLDERS,
  DEFAULT_TREES_BY_MACHINE,
  buildBreadcrumbSegments,
  buildRemotePathCandidates,
  cacheKeyOf,
  createInitialSelectedFile,
  filterFileNodes,
  findNodeByPathInTree,
  getParentRemotePath,
  hasHiddenPathSegment,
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
  ConfirmDialog,
  DetailPanel,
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
  onOpenTerminalHere?: (dirPath: string, machineId: string) => void;
  onStartAgentHere?: (dirPath: string, machineId: string) => void;
  onUpload?: (dirPath: string, machineId: string) => void;
  /** On the 电脑 page, which has the computers and the project folders in its list. */
  inPage?: boolean;
  /** Go there now: a folder, or whatever a person typed as a path. A new `seq` goes again. */
  goTo?: { path: string; typed?: boolean; seq: number } | null;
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
  onOpenInTerminal,
  onOpenTerminalHere,
  onStartAgentHere,
  onUpload,
  inPage = false,
  goTo = null,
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
  /** The folders gone through to get here, for the way back where one is shown at a time. */
  const [trail, setTrail] = useState<string[]>([]);
  const [trashing, setTrashing] = useState<PrecisionFileNode | null>(null);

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
  const [resolvingPath, setResolvingPath] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadedKeysRef = useRef<Set<string>>(new Set());
  const pathLookupSeqRef = useRef(0);
  const resolvingPathRef = useRef(false);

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
        setTrail([]);
      } else if (nextPath !== currentPath) {
        setTrail((prev) => [...prev, currentPath]);
      }
      pathLookupSeqRef.current += 1;
      resolvingPathRef.current = false;
      setResolvingPath(false);
      setCurrentPath(nextPath);
      setFilterQuery("");
      setExpandedDirs({});
      setMobilePreviewOpen(false);
      setErrorMsg(null);
      if (liveMode && targetMachine) {
        void loadDirectory(targetMachine, nextPath);
      }
    },
    [currentPath, liveMode, loadDirectory, machineId],
  );

  const handleStepBack = () => {
    const previous = trail[trail.length - 1];
    if (previous === undefined) return;
    handleNavigateDir(previous);
    setTrail(trail.slice(0, -1));
  };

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

  const handleSubmitPathQuery = useCallback(
    async (rawQuery: string) => {
      const trimmed = rawQuery.trim();
      if (!trimmed || !machineId || resolvingPathRef.current) return;
      const candidates = buildRemotePathCandidates(trimmed, currentPath);
      if (candidates.length === 0) return;

      if (!liveMode) {
        const tree = treesByMachine[machineId] ?? [];
        for (const candidate of candidates) {
          const hit = findNodeByPathInTree(tree, candidate);
          if (hit) {
            if (hit.kind === "dir") {
              handleNavigateDir(hit.path);
            } else {
              handleSelectFileNode(hit);
              setFilterQuery("");
            }
            return;
          }
        }
        setErrorMsg(
          isZh ? `找不到路径：${trimmed}` : `Path not found: ${trimmed}`,
        );
        return;
      }

      const seq = (pathLookupSeqRef.current += 1);
      resolvingPathRef.current = true;
      setResolvingPath(true);
      setErrorMsg(null);

      const openResolvedFile = (
        resolvedPath: string,
        name: string,
        needHidden: boolean,
      ) => {
        const parent = getParentRemotePath(resolvedPath) ?? "/";
        if (needHidden && !showHidden) setShowHidden(true);
        setCurrentPath(parent);
        setExpandedDirs({});
        setFilterQuery("");
        void loadDirectory(machineId, parent, { hidden: needHidden });
        handleSelectFileNode({
          id: `file:${resolvedPath}`,
          name: name || pathBasename(resolvedPath),
          path: resolvedPath,
          kind: "file",
        });
      };

      let lastRealError: string | null = null;
      try {
        for (const candidate of candidates) {
          if (pathLookupSeqRef.current !== seq) return;
          const needHidden = showHidden || hasHiddenPathSegment(candidate);
          try {
            const file = await apiReadFile(machineId, candidate, currentPath);
            if (pathLookupSeqRef.current !== seq) return;
            openResolvedFile(file.path || candidate, file.name, needHidden);
            return;
          } catch (readErr) {
            if (pathLookupSeqRef.current !== seq) return;
            if (readErr instanceof RemoteFileError && readErr.code === "too_large") {
              const resolvedPath = readErr.path || candidate;
              openResolvedFile(resolvedPath, pathBasename(resolvedPath), needHidden);
              return;
            }
            const errCode =
              readErr instanceof RemoteFileError ? readErr.code : null;
            if (errCode !== "not_found") {
              try {
                await apiListDirectory(machineId, candidate, {
                  showHidden: needHidden,
                });
                if (pathLookupSeqRef.current !== seq) return;
                if (needHidden && !showHidden) setShowHidden(true);
                setCurrentPath(candidate);
                setFilterQuery("");
                setExpandedDirs({});
                setMobilePreviewOpen(false);
                setErrorMsg(null);
                void loadDirectory(machineId, candidate, { hidden: needHidden });
                return;
              } catch {
                // Not a directory either; preserve non-not_found error (e.g. permission_denied, timeout)
                if (readErr instanceof Error && readErr.message) {
                  lastRealError = readErr.message;
                }
              }
            }
          }
        }
        if (pathLookupSeqRef.current !== seq) return;
        setErrorMsg(
          lastRealError ??
            (isZh ? `找不到路径：${trimmed}` : `Path not found: ${trimmed}`),
        );
      } finally {
        if (pathLookupSeqRef.current === seq) {
          resolvingPathRef.current = false;
          setResolvingPath(false);
        }
      }
    },
    [
      currentPath,
      handleNavigateDir,
      handleSelectFileNode,
      isZh,
      liveMode,
      loadDirectory,
      machineId,
      showHidden,
      treesByMachine,
    ],
  );

  // From the page's list or its search; the way back from there leaves the files
  const goneTo = useRef(0);
  useEffect(() => {
    if (!goTo || goTo.seq === goneTo.current) return;
    goneTo.current = goTo.seq;
    if (goTo.typed) void handleSubmitPathQuery(goTo.path);
    else handleNavigateDir(goTo.path);
    setTrail([]);
  }, [goTo, handleNavigateDir, handleSubmitPathQuery]);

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
    const view = (
      <PrecisionFileMobileView
        className={className}
        isZh={isZh}
        liveMode={liveMode}
        machines={inPage ? [] : machines}
        machineId={machineId}
        currentPath={currentPath}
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
        onStepBack={trail.length > 0 ? handleStepBack : undefined}
        onNavigateDir={handleNavigateDir}
        onSelectFile={handleSelectFileNode}
        onCloseMobilePreview={() => setMobilePreviewOpen(false)}
        onToggleHidden={() => setShowHidden((v) => !v)}
        onToggleCreateFolder={() => setCreatingFolder((v) => !v)}
        onTriggerUpload={() => fileInputRef.current?.click()}
        onRefresh={handleRefresh}
        onFilterChange={setFilterQuery}
        onSubmitPathQuery={(q) => void handleSubmitPathQuery(q)}
        resolvingPath={resolvingPath}
        onReferenceInChat={onReferenceInChat}
        onStartAgentHere={onStartAgentHere}
        onOpenTerminalHere={onOpenTerminalHere ?? onOpenInTerminal}
      />
    );
    return inPage ? view : <DetailPanel density="touch">{view}</DetailPanel>;
  }

  // ── INLINE (STAGE) & FULL (DESKTOP) MODES ────────────────────────────
  const isInline = mode === "inline";
  const toolbar = (
    <PrecisionFileToolbar
      isZh={isZh}
      liveMode={liveMode}
      machines={inPage ? [] : machines}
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
      onOpenTerminalHere={onOpenTerminalHere ?? onOpenInTerminal}
      onToggleCreateFolder={() => setCreatingFolder((v) => !v)}
      onTriggerUpload={() => fileInputRef.current?.click()}
      onToggleHidden={() => setShowHidden((v) => !v)}
      onRefresh={handleRefresh}
    />
  );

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

      {isInline ? <DetailPanel density="dense">{toolbar}</DetailPanel> : toolbar}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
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
            onSubmitPathQuery={(q) => void handleSubmitPathQuery(q)}
            resolvingPath={resolvingPath}
            pinnedFolders={inPage ? [] : pinnedFolders}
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
            onTrashNode={setTrashing}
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
      </div>
      <ConfirmDialog
        title={isZh ? `把「${trashing?.name}」移到废纸篓？` : `Move “${trashing?.name}” to the trash?`}
        description={
          isZh ? "可以在那台电脑的废纸篓里找回。" : "It can be put back from the trash on that computer."
        }
        action={isZh ? "移到废纸篓" : "Move to trash"}
        open={trashing !== null}
        onClose={() => setTrashing(null)}
        onConfirm={() => (trashing ? handleTrashNode(trashing) : undefined)}
      />
    </section>
  );
}

export default PrecisionFilesView;
