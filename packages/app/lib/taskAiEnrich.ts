import { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { create } from "zustand";
import {
  ApiError,
  draftTaskWithLocalAi,
  getHubVersion,
  getSettings,
  getTaskAiDraftJob,
  startTaskAiDraftJob,
  updateSettings,
  uploadAbort,
  uploadBegin,
  uploadChunk,
  uploadEnd,
  type TaskAiCloudWriteBackRequest,
  type TaskAiCloudWriteBackState,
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
  /**
   * "save": the local AI finished, but writing its draft back to the task failed
   * (usually the phone could not reach Cloud for a while). The draft is kept in
   * `retrySave`, so trying again only re-sends it instead of running the AI again.
   */
  kind?: "analysis" | "save";
  /** The title the AI wrote, shown while the draft waits to be saved. */
  draftTitle?: string;
  retrySave?: () => Promise<void>;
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
  /** Videos and files staged beside the screenshots (the AI doesn't read them); the first one's name */
  firstFileName?: string | null;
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
  const fileName = input.firstFileName?.trim() ?? "";
  const canSubmit = hasTitle || hasNotes || hasImages || fileName.length > 0;

  const autoAiForBlankTitle =
    !hasTitle &&
    ((hasImages && !hasNotes) ||
      ((hasImages || hasNotes) && !input.aiEnrichTouched));
  const effectiveAiEnrich = input.aiEnrich || autoAiForBlankTitle;

  let resolvedTitle = trimmedTitle;
  if (!hasTitle) {
    if (!hasNotes && !hasImages) {
      // Only a video or a file: nothing for the AI to read, so the task is named after it
      resolvedTitle = fileName;
    } else if (effectiveAiEnrich) {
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
  recordError: (
    taskId: string,
    message: string,
    extra?: Pick<TaskAiErrorRecord, "kind" | "draftTitle" | "retrySave">,
  ) => void;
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
  recordError: (taskId, message, extra) =>
    set((state) => ({
      errorMap: {
        ...state.errorMap,
        [taskId]: { taskId, message, at: Date.now(), ...extra },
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

export function recordTaskAiError(
  taskId: string,
  message: string,
  extra?: Pick<TaskAiErrorRecord, "kind" | "draftTitle" | "retrySave">,
): void {
  useTaskAiEnrichStore.getState().recordError(taskId, message, extra);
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
  /** Writes the draft to the task from this device: the path on older Hubs, and the
   *  fallback when the Hub couldn't save it (and behind "Retry save"). */
  onApplyEnriched: (result: TaskAiDraftOutput, mergedDescription: string) => Promise<void>;
  /** For a Cloud task: let a Hub that can (`task-ai-cloud-write-back`) save the draft to
   *  Cloud itself, so it lands even if this device can't reach Cloud or goes away. */
  cloudWriteBack?: TaskAiCloudWriteBackParams;
}

export interface TaskAiCloudWriteBackParams {
  /** The task's description version when the draft was asked for. */
  baseVersion?: number | null;
  /** What the person set themselves; the draft only adds to these. */
  baseTags?: readonly string[];
  baseStartDate?: string | null;
  baseDueDate?: string | null;
  /** This person's Cloud address and access token, handed to the Hub for this one write
   *  (so it writes as them, never as whoever else is signed in on the Hub). */
  getAccess: () => Promise<{ baseUrl: string; token: string } | null>;
  /** After the Hub saved it: bring the task's new title and text into view. */
  onSaved?: () => void | Promise<void>;
}

/** In the Hub's `GET /api/version` `capabilities`: it saves AI drafts to Cloud itself. */
export const HUB_TASK_AI_CLOUD_WRITE_BACK = "task-ai-cloud-write-back";

/** Whether the connected Hub saves local AI drafts to Cloud itself (Hub 0.57+). */
export async function hubSavesTaskAiDraftsToCloud(): Promise<boolean> {
  try {
    const info = await odkQueryClient.fetchQuery({
      queryKey: odkQueryKeys.hubVersion(),
      queryFn: () => getHubVersion(),
      staleTime: 60_000,
    });
    return (
      Array.isArray(info?.capabilities) &&
      info.capabilities.includes(HUB_TASK_AI_CLOUD_WRITE_BACK)
    );
  } catch {
    return false;
  }
}

/**
 * The task description the AI draft becomes: its text, its related files when it doesn't
 * mention any, and the person's own words when it left them out. The Hub writes the same
 * (`draft_description` in crates/hub/src/task_ai_writeback.rs): keep the two in step.
 */
export function composeTaskAiDraftDescription(
  draft: Pick<TaskAiDraftOutput, "description" | "related_files">,
  originalNote: string,
  locale: string,
): string {
  const isZh = locale.toLowerCase().startsWith("zh");
  let text = draft.description.trim();
  const files = draft.related_files ?? [];
  if (files.length > 0 && !files.some((f) => text.includes(f))) {
    text += (isZh ? "\n\n### 涉及文件\n" : "\n\n### Related Files\n") + files.map((f) => `- \`${f}\``).join("\n");
  }
  const note = originalNote.trim();
  if (note && !text.includes(note)) {
    const label = isZh ? "原始输入" : "Original note";
    text += `\n\n---\n> **${label}**：${note.replace(/\n+/g, " ")}`;
  }
  return text;
}

/**
 * The fields besides title and text the draft sets: the person's tags plus the draft's
 * (at most 6), their own dates over the draft's, and the draft's repeat rule. The Hub
 * merges the same way (`build_patch` in crates/hub/src/task_ai_writeback.rs).
 */
export function mergeTaskAiDraftFields(
  draft: Pick<TaskAiDraftOutput, "tags" | "start_date" | "due_date" | "recurrence">,
  base: { tags?: readonly string[]; startDate?: string | null; dueDate?: string | null },
): { tags: string[]; startDate: string | null; dueDate: string | null; recurrence: string | null } {
  return {
    tags: Array.from(new Set([...(base.tags ?? []), ...(draft.tags ?? [])])).slice(0, 6),
    startDate: base.startDate || draft.start_date || null,
    dueDate: base.dueDate || draft.due_date || null,
    recurrence: draft.recurrence?.trim() || null,
  };
}

/**
 * Whether a failed write is worth sending again: the request never got an answer
 * (timeout, dropped connection) or the server was briefly unavailable. A refusal
 * (403, 404, 409…) is final.
 */
export function isRetryableWriteError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const e = err as { isNetworkError?: unknown; status?: unknown; name?: unknown; message?: unknown };
  if (e.isNetworkError === true) return true;
  if (typeof e.status === "number" && e.status > 0) {
    return e.status === 408 || e.status === 429 || e.status >= 500;
  }
  if (e.name === "TypeError" || e.name === "AbortError") return true;
  const message = typeof e.message === "string" ? e.message.toLowerCase() : "";
  return /timed out|timeout|network|failed to fetch|load failed/.test(message);
}

/**
 * Waits between write-back attempts. With each try's own 20 s timeout, a write keeps
 * trying for up to about 2 minutes before the draft is handed to the Retry button.
 */
export const TASK_AI_SAVE_RETRY_DELAYS_MS: readonly number[] = [1_500, 4_000, 10_000, 20_000];

/**
 * Sends `write` until it lands, retrying only errors worth retrying. The write must be
 * idempotent: the task's fields are set to the draft's values, so sending it twice
 * leaves the task as sending it once.
 */
export async function writeWithRetry(
  write: () => Promise<void>,
  options: {
    delaysMs?: readonly number[];
    sleep?: (ms: number) => Promise<void>;
    onRetry?: (attempt: number, err: unknown) => void;
  } = {},
): Promise<void> {
  const delays = options.delaysMs ?? TASK_AI_SAVE_RETRY_DELAYS_MS;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt += 1) {
    try {
      await write();
      return;
    } catch (err) {
      if (attempt >= delays.length || !isRetryableWriteError(err)) throw err;
      options.onRetry?.(attempt + 1, err);
      await sleep(delays[attempt]);
    }
  }
}

// Poll often: the answer is ready as soon as the model is, and every poll is a small
// request to the Hub. A few failed polls in a row (about 8 s) give up.
const DRAFT_POLL_INTERVAL_MS = 1_000;
const DRAFT_POLL_MAX_FAILURES = 8;

/** How the Hub's own save of the draft to Cloud ended, as far as this device saw. */
type HubWriteBackResult =
  | { kind: "settled"; state: TaskAiCloudWriteBackState }
  /** The Hub took it on, but this device lost track of it (the Hub may still save it). */
  | { kind: "lost" };

const WRITE_BACK_DONE = new Set<TaskAiCloudWriteBackState["status"]>([
  "saved",
  "conflict",
  "failed",
  "skipped",
]);
// The Hub keeps trying for about 4 minutes; watch a little longer, less often.
const WRITE_BACK_WATCH_MS = 5 * 60_000;
const WRITE_BACK_POLL_INTERVAL_MS = 2_000;

async function executeDraftWithPolling(
  body: TaskAiDraftRequest,
  options: { onDraftReady?: () => void } = {},
): Promise<TaskAiDraftResponse & { hubWriteBack?: HubWriteBackResult }> {
  let jobId: string | null = null;
  let hubSaves = false;
  try {
    const started = await startTaskAiDraftJob(body);
    jobId = started.job_id;
    hubSaves = !!body.cloud_write_back && started.cloud_write_back?.accepted === true;
  } catch (err) {
    // Backwards compatibility for Hubs before /api/tasks/ai-draft/jobs
    if (err instanceof ApiError && (err.status === 404 || err.status === 405)) {
      const { cloud_write_back: _token, ...plain } = body;
      return draftTaskWithLocalAi(plain);
    }
    throw err;
  }

  let deadline = Date.now() + 72_000;
  let transientFailures = 0;
  // Once the draft is in and the Hub is saving it: the draft, kept in case the Hub is lost.
  let drafted: TaskAiDraftResponse | null = null;
  while (Date.now() < deadline) {
    await new Promise((r) =>
      setTimeout(r, drafted ? WRITE_BACK_POLL_INTERVAL_MS : DRAFT_POLL_INTERVAL_MS),
    );
    try {
      const poll = await getTaskAiDraftJob(jobId);
      transientFailures = 0;
      if (poll.status === "running") continue;
      if (!hubSaves || poll.status !== "done" || !poll.ok || !poll.cloud_write_back) {
        return poll;
      }
      if (WRITE_BACK_DONE.has(poll.cloud_write_back.status)) {
        return { ...poll, hubWriteBack: { kind: "settled", state: poll.cloud_write_back } };
      }
      if (!drafted) {
        drafted = poll;
        deadline = Date.now() + WRITE_BACK_WATCH_MS;
        options.onDraftReady?.();
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        if (drafted) return { ...drafted, hubWriteBack: { kind: "lost" } };
        return { ok: false, error: "AI draft job expired on Hub" };
      }
      transientFailures += 1;
      if (transientFailures >= DRAFT_POLL_MAX_FAILURES) {
        if (drafted) return { ...drafted, hubWriteBack: { kind: "lost" } };
        throw err;
      }
    }
  }
  if (drafted) return { ...drafted, hubWriteBack: { kind: "lost" } };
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
    cloudWriteBack,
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

    // 1. Attach the screenshots to the task in the background: the analysis reads the
    // copies on the machine, so it never waits on (or hangs with) the Cloud upload.
    if (attachments.length > 0 && onUploadTaskAttachment) {
      for (const file of attachments) {
        void onUploadTaskAttachment(file).catch(() => {});
      }
    }

    // 2. Upload the screenshots to the machine, for the local AI to read.
    if (attachments.length > 0 && machineId) {
      const saved = await Promise.all(
        attachments.map(async (file) => {
          try {
            const result = await uploadToDirectory({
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
            return result?.path ?? null;
          } catch {
            // Best-effort machine upload
            return null;
          }
        }),
      );
      for (const path of saved) {
        if (path) uploadedPaths.push(path);
      }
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
    const rawNoteCombined = promptParts.join("\n").trim();

    // On a Hub that can, the Hub saves the draft to Cloud itself, as this person.
    let writeBackRequest: TaskAiCloudWriteBackRequest | undefined;
    if (cloudWriteBack && (await hubSavesTaskAiDraftsToCloud())) {
      const access = await cloudWriteBack.getAccess().catch(() => null);
      if (access) {
        writeBackRequest = {
          task_id: taskId,
          base_version: cloudWriteBack.baseVersion ?? null,
          base_url: access.baseUrl,
          token: access.token,
          base_tags: [...(cloudWriteBack.baseTags ?? [])],
          base_start_date: cloudWriteBack.baseStartDate ?? null,
          base_due_date: cloudWriteBack.baseDueDate ?? null,
          original_note: rawNoteCombined,
          locale,
        };
      }
    }

    const res = await executeDraftWithPolling(
      {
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
        ...(writeBackRequest ? { cloud_write_back: writeBackRequest } : {}),
      },
      {
        onDraftReady: () =>
          setTaskEnrichingState(taskId, {
            taskId,
            startedAt: Date.now(),
            originalTitle,
            phase: "saving",
            hasImages,
          }),
      },
    );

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
    const finalDescription = composeTaskAiDraftDescription(draft, rawNoteCombined, locale);

    const recordSaved = () => {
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
    };
    const saveDraft = async (): Promise<void> => {
      await writeWithRetry(() => onApplyEnriched(draft, finalDescription));
      recordSaved();
    };
    const recordSaveError = (err: unknown) => {
      recordTaskAiError(
        taskId,
        err instanceof Error ? err.message : "Saving the AI draft failed",
        {
          kind: "save",
          draftTitle: draft.title,
          retrySave: async () => {
            clearTaskAiError(taskId);
            setTaskEnrichingState(taskId, {
              taskId,
              startedAt: Date.now(),
              originalTitle,
              phase: "saving",
              hasImages,
            });
            try {
              await saveDraft();
            } catch (retryErr) {
              recordSaveError(retryErr);
            } finally {
              setTaskEnrichingState(taskId, null);
            }
          },
        },
      );
    };

    const hubWriteBack = res.hubWriteBack;
    if (hubWriteBack?.kind === "settled" && hubWriteBack.state.status === "saved") {
      recordSaved();
      try {
        await cloudWriteBack?.onSaved?.();
      } catch {
        // the next sync brings it in
      }
      return;
    }
    if (hubWriteBack?.kind === "settled" && hubWriteBack.state.status === "conflict") {
      // Someone changed the task's text while the AI drafted: not written over. "Retry
      // save" writes the draft anyway, from this device.
      recordSaveError(
        new Error(
          isZh
            ? "分析期间任务内容被改过，草稿没有覆盖它；点「重试保存」会用草稿覆盖。"
            : "The task's text was changed while the AI drafted, so the draft didn't overwrite it. Retry save writes it anyway.",
        ),
      );
      return;
    }
    // An older Hub, a Hub that couldn't save it (or this device lost track of it): save it
    // from here. The same values either way, so a save the Hub also made changes nothing.
    try {
      await saveDraft();
    } catch (err) {
      recordSaveError(err);
    }
  } catch (err) {
    recordTaskAiError(
      taskId,
      err instanceof Error ? err.message : "Local AI analysis failed",
    );
  } finally {
    setTaskEnrichingState(taskId, null);
  }
}
