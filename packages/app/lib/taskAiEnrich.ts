import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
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
  return (
    t.includes("正在分析截图") ||
    t.toLowerCase().includes("analyzing screenshot")
  );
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
      contextMode: parsed.contextMode === "codebase" ? "codebase" : "light",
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

let enrichingMap: Record<string, EnrichingTaskEntry> = {};
let rewriteMap: Record<string, TaskAiRewriteRecord> = {};
let errorMap: Record<string, TaskAiErrorRecord> = {};
const listeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setTaskEnrichingState(
  taskId: string,
  entry: EnrichingTaskEntry | null,
): void {
  if (!entry) {
    if (!(taskId in enrichingMap)) return;
    const next = { ...enrichingMap };
    delete next[taskId];
    enrichingMap = next;
  } else {
    enrichingMap = { ...enrichingMap, [taskId]: entry };
  }
  notify();
}

export function recordTaskAiRewrite(record: TaskAiRewriteRecord): void {
  rewriteMap = { ...rewriteMap, [record.taskId]: record };
  notify();
}

export function clearTaskAiRewrite(taskId: string): void {
  if (!(taskId in rewriteMap)) return;
  const next = { ...rewriteMap };
  delete next[taskId];
  rewriteMap = next;
  notify();
}

export function recordTaskAiError(taskId: string, message: string): void {
  errorMap = {
    ...errorMap,
    [taskId]: { taskId, message, at: Date.now() },
  };
  notify();
}

export function clearTaskAiError(taskId: string): void {
  if (!(taskId in errorMap)) return;
  const next = { ...errorMap };
  delete next[taskId];
  errorMap = next;
  notify();
}

export function useEnrichingTaskMap(): Readonly<Record<string, EnrichingTaskEntry>> {
  return useSyncExternalStore(subscribe, () => enrichingMap, () => enrichingMap);
}

export function useTaskAiRewriteMap(): Readonly<Record<string, TaskAiRewriteRecord>> {
  return useSyncExternalStore(subscribe, () => rewriteMap, () => rewriteMap);
}

export function useTaskAiErrorMap(): Readonly<Record<string, TaskAiErrorRecord>> {
  return useSyncExternalStore(subscribe, () => errorMap, () => errorMap);
}

export function useTaskAiSettings(enabled = true) {
  const [settings, setSettings] = useState<TaskAiSettings>(readCachedSettings);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void getSettings()
      .then((res) => {
        if (cancelled) return;
        const map = res.settings ?? {};
        const pmBotId = map["tasks.ai_pm_bot_id"]?.trim() || null;
        const contextMode: TaskAiContextMode =
          map["tasks.ai_context_mode"] === "codebase" ? "codebase" : "light";
        const next: TaskAiSettings = { pmBotId, contextMode };
        setSettings(next);
        writeCachedSettings(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const update = useCallback(async (patch: Partial<TaskAiSettings>) => {
    setSaving(true);
    try {
      const merged: TaskAiSettings = { ...readCachedSettings(), ...patch };
      setSettings(merged);
      writeCachedSettings(merged);
      await updateSettings({
        "tasks.ai_pm_bot_id": merged.pmBotId ?? "",
        "tasks.ai_context_mode": merged.contextMode,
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

  const deadline = Date.now() + 105_000;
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
  clearTaskAiError(taskId);
  setTaskEnrichingState(taskId, {
    taskId,
    startedAt: Date.now(),
    originalTitle,
    phase: attachments.length > 0 ? "uploading" : "analyzing",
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
      context_mode: settings.contextMode,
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
