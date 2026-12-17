import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import {
  ApiError,
  draftTaskWithLocalAi,
  getSettings,
  getTaskAiDraftJob,
  startTaskAiDraftJob,
  updateSettings,
  uploadAbort,
  uploadBegin,
  uploadChunk,
  uploadEnd,
  type TaskAiDraftBotHint,
  type TaskAiDraftOutput,
  type TaskAiDraftRequest,
  type TaskAiDraftResponse,
} from "./api";
import { ASSISTANT_UPLOAD_DIR } from "./assistantAttach";
import { uploadToDirectory } from "./fileManager";
import { odkQueryClient, odkQueryKeys, setSharedQueryData } from "./queryClient";

export type TaskAiContextMode = "light" | "codebase";

export interface TaskAiSettings {
  pmBotId: string | null;
  contextMode: TaskAiContextMode;
}

export interface EnrichingTaskEntry {
  taskId: string;
  startedAt: number;
  originalTitle: string;
  phase: "uploading" | "analyzing" | "saving";
  hasImages?: boolean;
}

export interface TaskAiRewriteRecord {
  taskId: string;
  originalTitle: string;
  originalNotes: string;
  suggestedBotId?: string | null;
  suggestedBotReason?: string | null;
  engine?: string | null;
  at: number;
}

export interface TaskAiErrorRecord {
  taskId: string;
  message: string;
  at: number;
}

export function isPlaceholderAiTitle(title: string | null | undefined): boolean {
  const t = (title ?? "").trim();
  const lower = t.toLowerCase();
  return (
    t.includes("正在分析截图") ||
    t.includes("正在整理任务") ||
    lower.includes("analyzing screenshot") ||
    lower.includes("drafting task with ai")
  );
}

export interface NewTaskDraftPlanInput {
  parsedTitle: string;
  rawNotes: string;
  imageCount: number;
  aiEnrich: boolean;
  aiEnrichTouched: boolean;
  isZh: boolean;
}

export interface NewTaskDraftPlan {
  hasTitle: boolean;
  hasNotes: boolean;
  hasImages: boolean;
  canSubmit: boolean;
  effectiveAiEnrich: boolean;
  resolvedTitle: string;
}

export function deriveFallbackTitleFromNotes(rawNotes: string): string {
  const firstLine =
    rawNotes
      .split(/\r?\n/)
      .map((line) => line.trim().replace(/^[-*#>\d.\s]+/, "").trim())
      .find(Boolean) ?? rawNotes.trim();
  if (firstLine.length <= 60) return firstLine;
  return `${firstLine.slice(0, 59).trimEnd()}…`;
}

export function resolveNewTaskDraftPlan(
  input: NewTaskDraftPlanInput,
): NewTaskDraftPlan {
  const trimmedTitle = input.parsedTitle.trim();
  const trimmedNotes = input.rawNotes.trim();
  const hasTitle = trimmedTitle.length > 0;
  const hasNotes = trimmedNotes.length > 0;
  const hasImages = input.imageCount > 0;
  const canSubmit = hasTitle || hasNotes || hasImages;

  const autoAiForBlankTitle =
    !hasTitle &&
    ((hasImages && !hasNotes) ||
      ((hasImages || hasNotes) && !input.aiEnrichTouched));
  const effectiveAiEnrich = input.aiEnrich || autoAiForBlankTitle;

  let resolvedTitle = trimmedTitle;
  if (!hasTitle) {
    if (effectiveAiEnrich) {
      resolvedTitle = hasImages
        ? input.isZh
          ? "✨ 正在分析截图…"
          : "✨ Analyzing screenshot…"
        : input.isZh
          ? "✨ AI 正在整理任务…"
          : "✨ Drafting task with AI…";
    } else if (hasNotes) {
      resolvedTitle = deriveFallbackTitleFromNotes(trimmedNotes);
    } else if (hasImages) {
      resolvedTitle = input.isZh
        ? "✨ 正在分析截图…"
        : "✨ Analyzing screenshot…";
    }
  }

  return {
    hasTitle,
    hasNotes,
    hasImages,
    canSubmit,
    effectiveAiEnrich,
    resolvedTitle,
  };
}

export function resolveTaskAiTargetMachineId(params: {
  pmBotMachineId?: string | null;
  primaryMachine?: { id: string; online: boolean } | null;
  machines: readonly { id: string; online: boolean }[];
}): string | null {
  if (params.pmBotMachineId) {
    const pmMachine = params.machines.find(
      (m) => m.id === params.pmBotMachineId && m.online,
    );
    if (pmMachine) return pmMachine.id;
  }
  if (params.primaryMachine?.online) {
    return params.primaryMachine.id;
  }
  return params.machines.find((m) => m.online)?.id ?? null;
}

export function getCachedTaskAiSettings(): TaskAiSettings {
  return readCachedSettings();
}

const SETTINGS_STORAGE_KEY = "odk:task-ai-settings:v1";

function readCachedSettings(): TaskAiSettings {
  if (typeof window === "undefined") {
    return { pmBotId: null, contextMode: "light" };
  }
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { pmBotId: null, contextMode: "light" };
    const parsed = JSON.parse(raw) as Partial<TaskAiSettings>;
    return {
      pmBotId: typeof parsed.pmBotId === "string" && parsed.pmBotId.trim() ? parsed.pmBotId.trim() : null,
      contextMode: "light",
    };
  } catch {
    return { pmBotId: null, contextMode: "light" };
  }
}

function writeCachedSettings(next: TaskAiSettings): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage errors
  }
}

interface TaskAiEnrichStoreState {
  enrichingMap: Record<string, EnrichingTaskEntry>;
  rewriteMap: Record<string, TaskAiRewriteRecord>;
  errorMap: Record<string, TaskAiErrorRecord>;
  setEnriching: (taskId: string, entry: EnrichingTaskEntry | null) => void;
  recordRewrite: (record: TaskAiRewriteRecord) => void;
  clearRewrite: (taskId: string) => void;
  recordError: (taskId: string, message: string) => void;
  clearError: (taskId: string) => void;
}

export const useTaskAiEnrichStore = create<TaskAiEnrichStoreState>((set) => ({
  enrichingMap: {},
  rewriteMap: {},
  errorMap: {},
  setEnriching: (taskId, entry) =>
    set((state) => {
      if (!entry) {
        if (!(taskId in state.enrichingMap)) return state;
        const next = { ...state.enrichingMap };
        delete next[taskId];
        return { enrichingMap: next };
      }
      return { enrichingMap: { ...state.enrichingMap, [taskId]: entry } };
    }),
  recordRewrite: (record) =>
    set((state) => ({
      rewriteMap: { ...state.rewriteMap, [record.taskId]: record },
    })),
  clearRewrite: (taskId) =>
    set((state) => {
      if (!(taskId in state.rewriteMap)) return state;
      const next = { ...state.rewriteMap };
      delete next[taskId];
      return { rewriteMap: next };
    }),
  recordError: (taskId, message) =>
    set((state) => ({
      errorMap: {
        ...state.errorMap,
        [taskId]: { taskId, message, at: Date.now() },
      },
    })),
  clearError: (taskId) =>
    set((state) => {
      if (!(taskId in state.errorMap)) return state;
      const next = { ...state.errorMap };
      delete next[taskId];
      return { errorMap: next };
    }),
}));

export function setTaskEnrichingState(
  taskId: string,
  entry: EnrichingTaskEntry | null,
): void {
  useTaskAiEnrichStore.getState().setEnriching(taskId, entry);
}

export function recordTaskAiRewrite(record: TaskAiRewriteRecord): void {
  useTaskAiEnrichStore.getState().recordRewrite(record);
}

export function clearTaskAiRewrite(taskId: string): void {
  useTaskAiEnrichStore.getState().clearRewrite(taskId);
}

export function recordTaskAiError(taskId: string, message: string): void {
  useTaskAiEnrichStore.getState().recordError(taskId, message);
}

export function clearTaskAiError(taskId: string): void {
  useTaskAiEnrichStore.getState().clearError(taskId);
}

export function useEnrichingTaskMap(): Readonly<Record<string, EnrichingTaskEntry>> {
  return useTaskAiEnrichStore((state) => state.enrichingMap);
}

export function useTaskAiRewriteMap(): Readonly<Record<string, TaskAiRewriteRecord>> {
  return useTaskAiEnrichStore((state) => state.rewriteMap);
}

export function useTaskAiErrorMap(): Readonly<Record<string, TaskAiErrorRecord>> {
  return useTaskAiEnrichStore((state) => state.errorMap);
}

export function useTaskAiSettings(enabled = true) {
  const [saving, setSaving] = useState(false);

  const settingsQuery = useQuery<TaskAiSettings>(
    {
      queryKey: odkQueryKeys.taskAiSettings(),
      enabled,
      initialData: readCachedSettings,
      staleTime: 60_000,
      queryFn: async () => {
        const res = await getSettings();
        const map = res.settings ?? {};
        const pmBotId = map["tasks.ai_pm_bot_id"]?.trim() || null;
        const next: TaskAiSettings = { pmBotId, contextMode: "light" };
        writeCachedSettings(next);
        return next;
      },
    },
    odkQueryClient,
  );

  const settings = settingsQuery.data ?? readCachedSettings();

  const update = useCallback(async (patch: Partial<TaskAiSettings>) => {
    setSaving(true);
    try {
      const merged: TaskAiSettings = { ...readCachedSettings(), ...patch };
      setSharedQueryData(
        odkQueryKeys.taskAiSettings(),
        merged,
        merged,
      );
      writeCachedSettings(merged);
      await updateSettings({
        "tasks.ai_pm_bot_id": merged.pmBotId ?? "",
        "tasks.ai_context_mode": "light",
      }).catch(() => {});
    } finally {
      setSaving(false);
    }
  }, []);

  return { settings, saving, update };
}

/**
 * Eagerly read a File into memory so drag-and-drop / paste files remain intact
 * even after dialog close.
 */
export async function cloneFileToMemory(file: File): Promise<File> {
  try {
    const buf = await file.arrayBuffer();
    return new File([buf], file.name || `screenshot-${Date.now()}.png`, {
      type: file.type || "image/png",
      lastModified: file.lastModified || Date.now(),
    });
  } catch {
    return file;
  }
}

export interface RunBackgroundTaskEnrichParams {
  taskId: string;
  originalTitle: string;
  originalNotes: string;
  attachments?: readonly File[];
  machineId?: string | null;
  cwd?: string;
  spaceName?: string;
  recentTaskTitles?: string[];
  availableBots?: TaskAiDraftBotHint[];
  locale: string;
  onUploadTaskAttachment?: (file: File) => Promise<void>;
  onApplyEnriched: (result: TaskAiDraftOutput, mergedDescription: string) => Promise<void>;
}

async function executeDraftWithPolling(
  body: TaskAiDraftRequest,
): Promise<TaskAiDraftResponse> {
  let jobId: string | null = null;
  try {
    const started = await startTaskAiDraftJob(body);
    jobId = started.job_id;
  } catch (err) {
    // Backwards compatibility for Hubs before /api/tasks/ai-draft/jobs
    if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
      return draftTaskWithLocalAi(body);
    }
    throw err;
  }

  const deadline = Date.now() + 72_000;
  let transientFailures = 0;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1800));
    try {
      const poll = await getTaskAiDraftJob(jobId);
      transientFailures = 0;
      if (poll.status !== "running") {
        return poll;
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        return { ok: false, error: "AI draft job expired on Hub" };
      }
      transientFailures += 1;
      if (transientFailures >= 5) {
        throw err;
      }
    }
  }
  return { ok: false, error: "Local AI task analysis timed out" };
}

/**
 * Background orchestrator for Mode A (instant placeholder -> local AI enrichment).
 * Uses async Hub job polling so mobile encrypted tunnels never hit the 40s HTTP cap.
 */
export async function runBackgroundTaskAiEnrich(
  params: RunBackgroundTaskEnrichParams,
): Promise<void> {
  const {
    taskId,
    originalTitle,
    originalNotes,
    attachments = [],
    machineId,
    cwd,
    spaceName,
    recentTaskTitles = [],
    availableBots = [],
    locale,
    onUploadTaskAttachment,
    onApplyEnriched,
  } = params;

  const settings = readCachedSettings();
  const hasImages = attachments.length > 0;
  clearTaskAiError(taskId);
  setTaskEnrichingState(taskId, {
    taskId,
    startedAt: Date.now(),
    originalTitle,
    phase: hasImages ? "uploading" : "analyzing",
    hasImages,
  });

  try {
    const uploadedPaths: string[] = [];

    // 1. Upload screenshots to the machine (for local AI Read / -i) AND attach
    // them to the newly created task in parallel.
    if (attachments.length > 0) {
      await Promise.all(
        attachments.map(async (file) => {
          if (machineId) {
            try {
              const saved = await uploadToDirectory({
                machineId,
                destDir: ASSISTANT_UPLOAD_DIR,
                file,
                onConflict: "keep_both",
                api: {
                  uploadBegin,
                  uploadChunk,
                  uploadEnd,
                  uploadAbort,
                },
              });
              if (saved?.path) {
                uploadedPaths.push(saved.path);
              }
            } catch {
              // Best-effort machine upload
            }
          }
          if (onUploadTaskAttachment) {
            await onUploadTaskAttachment(file).catch(() => {});
          }
        }),
      );
    }

    setTaskEnrichingState(taskId, {
      taskId,
      startedAt: Date.now(),
      originalTitle,
      phase: "analyzing",
      hasImages,
    });

    const cleanTitle = isPlaceholderAiTitle(originalTitle)
      ? ""
      : originalTitle.trim();
    const promptParts = [cleanTitle, originalNotes.trim()].filter(Boolean);
    const res = await executeDraftWithPolling({
      machine_id: machineId || undefined,
      cwd: cwd || undefined,
      prompt: promptParts.join("\n\n"),
      image_paths: uploadedPaths,
      context_mode: "light",
      pm_bot_id: settings.pmBotId,
      space_name: spaceName,
      recent_task_titles: recentTaskTitles.slice(0, 15),
      available_bots: availableBots.slice(0, 12),
      locale,
    });

    if (!res.ok || !res.result || !res.result.title?.trim()) {
      recordTaskAiError(
        taskId,
        res.error?.trim() || "Local AI did not return a structured task draft",
      );
      return;
    }

    setTaskEnrichingState(taskId, {
      taskId,
      startedAt: Date.now(),
      originalTitle,
      phase: "saving",
      hasImages,
    });

    const isZh = locale.toLowerCase().startsWith("zh");
    const draft = res.result;
    let finalDescription = draft.description.trim();
    if (draft.related_files && draft.related_files.length > 0) {
      const hasFilesMentioned = draft.related_files.some((f) =>
        finalDescription.includes(f),
      );
      if (!hasFilesMentioned) {
        const filesHeading = isZh ? "\n\n### 涉及文件\n" : "\n\n### Related Files\n";
        finalDescription +=
          filesHeading + draft.related_files.map((f) => `- \`${f}\``).join("\n");
      }
    }
    const rawNoteCombined = promptParts.join("\n").trim();
    if (rawNoteCombined && !finalDescription.includes(rawNoteCombined)) {
      const origLabel = isZh ? "原始输入" : "Original note";
      finalDescription += `\n\n---\n> **${origLabel}**：${rawNoteCombined.replace(/\n+/g, " ")}`;
    }

    await onApplyEnriched(draft, finalDescription);
    clearTaskAiError(taskId);
    recordTaskAiRewrite({
      taskId,
      originalTitle,
      originalNotes,
      suggestedBotId: draft.suggested_bot_id,
      suggestedBotReason: draft.suggested_bot_reason,
      engine: res.engine,
      at: Date.now(),
    });
  } catch (err) {
    recordTaskAiError(
      taskId,
      err instanceof Error ? err.message : "Local AI analysis failed",
    );
  } finally {
    setTaskEnrichingState(taskId, null);
  }
}
