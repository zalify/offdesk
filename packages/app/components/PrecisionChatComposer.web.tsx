import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  clearImeCompositionState,
  isActiveImeComposingEvent,
  isPostCompositionTrailingEnter,
  markImeCompositionEnd,
  markImeCompositionStart,
} from "@/lib/imeGuard";
import {
  AtSign,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  Paperclip,
  RotateCcw,
  ShieldAlert,
  Square,
  Undo2,
  X,
  Zap,
} from "lucide-react";
import type { BotSleepState } from "@offdesk/shared";
import {
  uploadAbort,
  uploadBegin,
  uploadChunk,
  uploadEnd,
} from "@/lib/api";
import {
  ASSISTANT_UPLOAD_DIR,
  extractClipboardImageFiles,
} from "@/lib/assistantAttach";
import { cn } from "@/lib/cn";
import {
  extractInlineSlashQuery,
  filterSlashCommands,
  formatShortModelLabel,
  getComposerEngineSpec,
  resolveComposerEngineBrand,
  isDestructiveSlashCommand,
  newThreadEngineSpec,
  readThreadComposerPrefs,
  subscribeThreadComposerPrefs,
  writeThreadComposerPrefs,
  type SessionUsageSummary,
} from "@/lib/composerEngineControls";
import { useQuery } from "@tanstack/react-query";
import { listMachineAgents } from "@/lib/terminalBotsApi";
import { isAbortError, uploadToDirectory } from "@/lib/fileManager";
import {
  applyAgentMention,
  extractInlineMentionQuery,
  filterMentionAgents,
  parseLeadingAgentDispatch,
  resolveAgentHandle,
  stripLeadingAgentMention,
} from "@/lib/composerAgentMention";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import type { ConversationAgentBrand } from "./PrecisionAgentIcon.web";
import {
  PrecisionComposerControls,
  PrecisionComposerUsageTrigger,
  useIsMobileViewport,
  type ComposerToolChoice,
} from "./PrecisionComposerControls.web";
import {
  chooseChatUploadChunkBytes,
  composeMessageWithAttachments,
  isTooLongForFirstPrompt,
  isTooLongForPrompt,
  longTextAsFile,
  MAX_PROMPT_CHARS,
  formatAttachmentSize,
  getPersistedAttachmentsSnapshot,
  MAX_ATTACHMENTS,
  MAX_IN_MEMORY_SNAPSHOT_BYTES,
  persistedUploadMap,
  sanitizeAttachFilename,
  subscribePersistedAttachments,
  updatePersistedAttachmentsForThread,
  type StagedChatAttachment,
} from "@/lib/precisionChatAttachments";
import { useReloadBlocker } from "@/lib/reloadGuard";
import {
  detectLikelySecret,
  formatVaultSavedNotice,
  stripSecretFromComposerText,
  type DetectedSecretMatch,
} from "@/lib/secretPasteGuard";
import {
  VaultSecretPasteDialog,
  type VaultSecretDialogPrefill,
} from "./VaultSecretPasteDialog.web";
import {
  Badge,
  Button,
  ComposerActions,
  ComposerCard,
  ComposerField,
  ComposerDock,
  ComposerKeyHint,
  ComposerSendButton,
  ComposerStopButton,
  ComposerTextarea,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FileInput,
  NoticeBanner,
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";

export interface ChatAgentActivity {
  busy: boolean;
  phase: "thinking" | "tooling" | "waiting" | "idle";
  startedAtMs?: number | null;
  /** True while a prompt is actively being sent to the Hub (awaiting server ACK). */
  sending?: boolean;
  /** True while a hibernated Bot is waking up on demand before accepting prompts. */
  waking?: boolean;
  /** Error message from the most recent failed send attempt on this thread. */
  sendError?: string | null;
  /** True when the last unconfirmed send can be retried in one click. */
  canRetrySend?: boolean;
  /** True while an interrupt (Esc / cancel) signal is actively being delivered. */
  stopping?: boolean;
  /** Timestamp when the user interrupted the latest turn (cleared on next prompt or reply). */
  interruptedAtMs?: number | null;
  /** Concise live activity summary (e.g. active tool call or progress step) synced with the sidebar. */
  detail?: string | null;
}

export interface ChatQueuedPrompt {
  id: string;
  body: string;
  status: string;
}

export interface QueuedEngineSwitch {
  model?: { id: string; command: string };
  effort?: { id: string; command: string };
}

/**
 * Returns true when it is unsafe to flush a queued model/effort switch
 * (agent is busy, sending, awaiting a question/approval, disconnected,
 * errored, or displaying an active sendError).
 */
export function isQueuedSwitchBlocked(params: {
  busy?: boolean;
  sending?: boolean;
  phase?: ChatAgentActivity["phase"];
  sendError?: string | null;
  structuredSessionStatus?: string | null;
  hasAsk?: boolean;
}): boolean {
  if (params.busy || params.sending) return true;
  if (params.sendError) return true;
  if (params.hasAsk) return true;
  if (params.phase === "waiting") return true;
  if (
    params.structuredSessionStatus === "asked" ||
    params.structuredSessionStatus === "disconnected" ||
    params.structuredSessionStatus === "error"
  ) {
    return true;
  }
  return false;
}

/**
 * Executes pending model and reasoning-effort switches strictly sequentially
 * (`await onSwitchModel` BEFORE `await onSwitchEffort`) so parallel requests
 * never race and overwrite each other.
 */
export async function executeSerializedSwitch(
  pending: QueuedEngineSwitch,
  handlers: {
    onSwitchModel?: (
      modelId: string,
      command: string,
    ) => Promise<boolean> | boolean | void;
    onSwitchEffort?: (
      effortId: string,
      command: string,
    ) => Promise<boolean> | boolean | void;
    onSend: (finalText: string) => Promise<boolean> | boolean | void;
  },
): Promise<{
  modelAttempted: boolean;
  modelResult?: boolean | void;
  effortAttempted: boolean;
  effortResult?: boolean | void;
}> {
  let modelAttempted = false;
  let modelResult: boolean | void = undefined;
  let effortAttempted = false;
  let effortResult: boolean | void = undefined;

  if (pending.model) {
    modelAttempted = true;
    modelResult = await (handlers.onSwitchModel
      ? handlers.onSwitchModel(pending.model.id, pending.model.command)
      : handlers.onSend(pending.model.command));
    if (modelResult === false) {
      return { modelAttempted, modelResult, effortAttempted, effortResult };
    }
  }

  if (pending.effort) {
    effortAttempted = true;
    effortResult = await (handlers.onSwitchEffort
      ? handlers.onSwitchEffort(pending.effort.id, pending.effort.command)
      : handlers.onSend(pending.effort.command));
  }

  return { modelAttempted, modelResult, effortAttempted, effortResult };
}

export interface PrecisionChatComposerProps {
  threadKey: string;
  machineId: string;
  displayRef: string;
  isZh: boolean;
  agentBrand?: ConversationAgentBrand;
  /** Bot hibernation lifecycle state when chatting with a Bot. */
  botSleepState?: BotSleepState | null;
  /** Optional models advertised directly by a structured `agent_session`. */
  sessionModels?: readonly { model_id: string; name: string }[] | null;
  sessionUsage?: SessionUsageSummary | null;
  agentActivity?: ChatAgentActivity;
  /** Current live status for a structured `agent_session` (e.g. `asked`, `disconnected`, `error`). */
  structuredSessionStatus?: string | null;
  queuedPrompts: readonly ChatQueuedPrompt[];
  /** True when the prompt queue is paused (e.g. after the user clicked Stop). */
  queuePaused?: boolean;
  onSteerQueuedPrompt?: (id: string, body: string) => void;
  onRemoveQueuedPrompt?: (id: string) => void;
  onInterrupt?: () => void;
  composerValue: string;
  onComposerChange: (next: string) => void;
  onSend: (finalText: string) => Promise<boolean> | boolean | void;
  /**
   * Optional direct non-destructive steer handler for native-steerable structured
   * sessions (`antigravity`, `claude`, `codex`) while the agent is busy/working.
   * Surfaces zero-friction `插队发送` (`Steer`) + `Cmd/Ctrl+Enter` alongside `排队` (`Queue`).
   */
  onSteerSend?: (finalText: string) => Promise<boolean> | boolean | void;
  onRetrySend?: () => void;
  onSwitchModel?: (
    modelId: string,
    command: string,
  ) => Promise<boolean> | boolean | void;
  onSwitchEffort?: (
    effortId: string,
    command: string,
  ) => Promise<boolean> | boolean | void;
  onRunSlashCommand?: (command: string) => Promise<boolean> | boolean | void;
  /** Available AI Agents for `@agent` mention autocomplete & direct leading-`@` dispatch. */
  agents?: readonly PrecisionAgentMember[];
  /** Current thread's own Agent ID (if any), so `@self` sends normally in the current thread. */
  activeAgentId?: string | null;
  /** Active Space ID used to prioritize same-space agents at the top of the `@` picker. */
  currentSpaceId?: string | null;
  /** Map of spaceId -> display name for compact Space badges in the `@` picker. */
  spaceNameById?: Readonly<Record<string, string>>;
  /** Dispatches a leading-`@agent` message directly to the target Agent with context. */
  onDispatchToAgent?: (
    agent: PrecisionAgentMember,
    body: string,
  ) => Promise<void> | void;
  /**
   * Who is at it, first in the box: a `PrecisionChatSeat`. It gets the button that stops the turn,
   * when there is one to stop.
   */
  renderSeat?: (stop: React.ReactNode) => React.ReactNode;
  /** What waits for the person, over the text: a `ComposerAsk`. */
  ask?: React.ReactNode;
  attachNotice: string | null;
  onAttachNoticeChange: (next: string | null) => void;
  onResize?: () => void;
  /**
   * Each message starts a new thread instead of continuing one: the model choice is
   * kept for that start (read it from the thread prefs under `threadKey`), and there
   * are no session commands.
   */
  newThread?: boolean;
  /** Where the model choice is kept, when not under `threadKey`. */
  prefsKey?: string;
  /** With `newThread`: the tools it can run in, chosen with the model. */
  tools?: ComposerToolChoice;
  /** With `newThread`: where it runs, a button beside the model. */
  place?: React.ReactNode;
  placeholder?: string;
  /** A line under the box saying what sending does, where key hints would crowd it. */
  hint?: React.ReactNode;
  autoFocus?: boolean;
  /** Lines the box up with what is above it. */
  dockClassName?: string;
  contentClassName?: string;
}

async function readBlobWithFileReader(file: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () =>
      reject(reader.error ?? new Error("Failed to read attachment"));
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(reader.result);
      } else {
        reject(new Error("Unexpected file reader result"));
      }
    };
    reader.readAsArrayBuffer(file);
  });
}

/**
 * Eagerly read a picked/dropped/pasted OS `File` into an in-memory `ArrayBuffer`-backed
 * `File`. In WKWebView (Tauri macOS/iOS & Safari), resetting `FileInput.value = ""`
 * or awaiting an async network call (`uploadBegin`) before reading slices invalidates the
 * security-scoped OS file handle and throws `NotReadableError: The I/O read operation failed`.
 */
async function snapshotFileIntoMemory(
  file: File,
  safeName: string,
): Promise<File> {
  const mime = file.type || "application/octet-stream";
  let bytes: ArrayBuffer | null = null;
  let lastErr: unknown = null;

  if (typeof file.arrayBuffer === "function") {
    try {
      bytes = await file.arrayBuffer();
    } catch (err) {
      lastErr = err;
    }
  }
  if (!bytes) {
    try {
      bytes = await readBlobWithFileReader(file);
    } catch (err) {
      lastErr = err;
    }
  }
  if (!bytes && typeof Response === "function") {
    try {
      bytes = await new Response(file).arrayBuffer();
    } catch (err) {
      lastErr = err;
    }
  }
  if (!bytes) {
    throw lastErr instanceof Error
      ? lastErr
      : new Error("Failed to read attachment");
  }

  return new File([bytes], safeName, {
    type: mime,
    lastModified: file.lastModified || Date.now(),
  });
}

export function PrecisionChatComposer({
  threadKey,
  machineId,
  displayRef,
  isZh,
  agentBrand = "terminal",
  botSleepState = null,
  sessionModels = null,
  sessionUsage,
  agentActivity,
  structuredSessionStatus = null,
  queuedPrompts,
  queuePaused = false,
  onSteerQueuedPrompt,
  onRemoveQueuedPrompt,
  onInterrupt,
  renderSeat,
  ask,
  composerValue,
  onComposerChange,
  onSend,
  onSteerSend,
  onRetrySend,
  onSwitchModel,
  onSwitchEffort,
  onRunSlashCommand,
  agents = [],
  activeAgentId = null,
  currentSpaceId = null,
  spaceNameById,
  onDispatchToAgent,
  attachNotice,
  onAttachNoticeChange,
  onResize,
  newThread = false,
  prefsKey = threadKey,
  tools,
  place,
  placeholder,
  hint,
  autoFocus,
  dockClassName,
  contentClassName,
}: PrecisionChatComposerProps) {
  const composerShellRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isComposingRef = useRef<boolean>(false);
  const onResizeRef = useRef(onResize);
  onResizeRef.current = onResize;

  const [isDragging, setIsDragging] = useState(false);
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string | null>(
    null,
  );
  const [stopping, setStopping] = useState(false);
  const [enginePrefs, setEnginePrefs] = useState(() =>
    readThreadComposerPrefs(prefsKey),
  );
  const { data: machineAgents } = useQuery({
    queryKey: ["offdesk", "machine-agents", machineId],
    queryFn: ({ signal }) => listMachineAgents(machineId, signal),
    enabled: Boolean(machineId && agentBrand !== "terminal"),
    staleTime: 120_000,
    retry: 1,
  });

  // The model the session reports decides the engine when the conversation was
  // listed with another one (a Gemini model under "Claude Code", OFF-218)
  const engineBrand = resolveComposerEngineBrand(agentBrand, sessionUsage?.model);

  const dynamicModels = useMemo(() => {
    if (sessionModels && sessionModels.length > 0) {
      return sessionModels.map((m) => ({
        id: m.model_id,
        label: m.name || m.model_id,
      }));
    }
    if (!machineAgents || machineAgents.length === 0) return null;
    const targetAgent = engineBrand === "gemini" ? "antigravity" : engineBrand;
    return machineAgents.find((a) => a.agent === targetAgent)?.models ?? null;
  }, [engineBrand, machineAgents, sessionModels]);

  const engineSpec = useMemo(() => {
    const spec = getComposerEngineSpec(
      engineBrand,
      dynamicModels,
      sessionUsage?.model || enginePrefs.model,
    );
    return spec && newThread ? newThreadEngineSpec(spec, isZh) : spec;
  }, [
    engineBrand,
    dynamicModels,
    enginePrefs.model,
    isZh,
    newThread,
    sessionUsage?.model,
  ]);

  const [pendingModel, setPendingModel] = useState<string | null>(null);
  const [pendingEffort, setPendingEffort] = useState<string | null>(null);
  const [queuedSwitch, setQueuedSwitch] = useState<QueuedEngineSwitch>({});
  const currentPrefsKeyRef = useRef(prefsKey);
  currentPrefsKeyRef.current = prefsKey;
  const currentThreadKeyRef = useRef(threadKey);
  currentThreadKeyRef.current = threadKey;
  const switchInFlightRef = useRef<{
    active: boolean;
    modelId?: string;
    effortId?: string;
  }>({ active: false });
  const switchRunSeqRef = useRef(0);
  const [switchTick, setSwitchTick] = useState(0);
  const submitInFlightRef = useRef(false);
  const submitRunSeqRef = useRef(0);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [cursorPos, setCursorPos] = useState<number>(composerValue.length);
  const [mentionIndex, setMentionIndex] = useState(0);
  const [mentionDismissed, setMentionDismissed] = useState(false);
  const [inlineConfirmCmd, setInlineConfirmCmd] = useState<string | null>(null);
  const [vaultDialogOpen, setVaultDialogOpen] = useState(false);
  const [vaultDialogPrefill, setVaultDialogPrefill] =
    useState<VaultSecretDialogPrefill | null>(null);
  const [pasteGuard, setPasteGuard] = useState<{
    match: DetectedSecretMatch;
    rawPastedText: string;
  } | null>(null);

  // The saved choice comes from the Hub, which can answer after this mounts
  useEffect(
    () => subscribeThreadComposerPrefs(() => setEnginePrefs(readThreadComposerPrefs(prefsKey))),
    [prefsKey],
  );

  useEffect(() => {
    setEnginePrefs(readThreadComposerPrefs(prefsKey));
    setPendingModel(null);
    setPendingEffort(null);
    setQueuedSwitch({});
    switchRunSeqRef.current += 1;
    switchInFlightRef.current = { active: false };
    setInlineConfirmCmd(null);
  }, [agentBrand, prefsKey]);

  // Clear pending model indicator once live sessionUsage catches up
  useEffect(() => {
    if (!pendingModel || !sessionUsage?.model) return;
    const liveLower = sessionUsage.model.toLowerCase();
    if (
      liveLower === pendingModel.toLowerCase() ||
      liveLower.includes(pendingModel.toLowerCase())
    ) {
      setPendingModel(null);
    }
  }, [pendingModel, sessionUsage?.model]);

  const switchBlocked = isQueuedSwitchBlocked({
    busy: agentActivity?.busy,
    sending: agentActivity?.sending,
    phase: agentActivity?.phase,
    sendError: agentActivity?.sendError,
    structuredSessionStatus,
    hasAsk: Boolean(ask),
  });

  // Auto-flush queued model/effort switches sequentially only when safe
  // (never while busy, asked, disconnected/error, or displaying a sendError).
  useEffect(() => {
    if (switchBlocked) return;
    if (switchInFlightRef.current.active) return;
    if (!queuedSwitch.model && !queuedSwitch.effort) return;

    const targetPrefsKey = prefsKey;
    const runSeq = (switchRunSeqRef.current += 1);
    const pending: QueuedEngineSwitch = {
      model: queuedSwitch.model,
      effort: queuedSwitch.effort,
    };
    switchInFlightRef.current = {
      active: true,
      modelId: pending.model?.id,
      effortId: pending.effort?.id,
    };
    setQueuedSwitch({});

    void executeSerializedSwitch(pending, {
      onSwitchModel,
      onSwitchEffort,
      onSend,
    })
      .then((res) => {
        if (
          currentPrefsKeyRef.current !== targetPrefsKey ||
          switchRunSeqRef.current !== runSeq
        ) {
          return;
        }
        if (res.modelAttempted && res.modelResult === false) {
          setPendingModel(null);
        }
        if (
          (res.effortAttempted && res.effortResult === false) ||
          (pending.effort && !res.effortAttempted)
        ) {
          setPendingEffort(null);
        }
      })
      .catch(() => {
        if (
          currentPrefsKeyRef.current !== targetPrefsKey ||
          switchRunSeqRef.current !== runSeq
        ) {
          return;
        }
        if (pending.model) setPendingModel(null);
        if (pending.effort) setPendingEffort(null);
      })
      .finally(() => {
        if (switchRunSeqRef.current === runSeq) {
          switchInFlightRef.current = { active: false };
          setSwitchTick((n) => n + 1);
        }
      });
  }, [
    onSend,
    onSwitchEffort,
    onSwitchModel,
    prefsKey,
    queuedSwitch,
    switchBlocked,
    switchTick,
  ]);

  const handleSelectModel = useCallback(
    (modelId: string) => {
      if (!engineSpec) return;
      if (newThread) {
        // Nothing runs yet: keep it for the start, at the model's own effort
        setEnginePrefs(
          writeThreadComposerPrefs(prefsKey, { model: modelId, effort: undefined }),
        );
        return;
      }
      const command = engineSpec.formatModelCommand(modelId);
      const label =
        engineSpec.models.find((m) => m.id === modelId)?.shortLabel ||
        formatShortModelLabel(modelId) ||
        modelId;
      if (switchBlocked) {
        const next = writeThreadComposerPrefs(prefsKey, { model: modelId });
        setEnginePrefs(next);
        setPendingModel(modelId);
        setQueuedSwitch((prev) => ({ ...prev, model: { id: modelId, command } }));
        onAttachNoticeChange(
          isZh
            ? `已预设模型 ${label}（本轮结束后自动生效）`
            : `Model ${label} queued for next turn`,
        );
        window.setTimeout(() => onAttachNoticeChange(null), 2600);
        return;
      }
      if (switchInFlightRef.current.active) {
        if (switchInFlightRef.current.modelId === modelId) return;
        const next = writeThreadComposerPrefs(prefsKey, { model: modelId });
        setEnginePrefs(next);
        setPendingModel(modelId);
        setQueuedSwitch((prev) => ({ ...prev, model: { id: modelId, command } }));
        return;
      }
      const targetPrefsKey = prefsKey;
      const runSeq = (switchRunSeqRef.current += 1);
      switchInFlightRef.current = { active: true, modelId };
      setPendingModel(modelId);
      onAttachNoticeChange(null);
      void executeSerializedSwitch(
        { model: { id: modelId, command } },
        { onSwitchModel, onSwitchEffort, onSend },
      )
        .then((res) => {
          if (
            currentPrefsKeyRef.current !== targetPrefsKey ||
            switchRunSeqRef.current !== runSeq
          ) {
            return;
          }
          if (res.modelResult === false) {
            setPendingModel(null);
            onAttachNoticeChange(null);
            return;
          }
          const next = writeThreadComposerPrefs(targetPrefsKey, { model: modelId });
          setEnginePrefs(next);
          onAttachNoticeChange(
            isZh ? `已发送切换模型：${label}` : `Switching model: ${label}`,
          );
          window.setTimeout(() => onAttachNoticeChange(null), 2200);
        })
        .catch(() => {
          if (
            currentPrefsKeyRef.current !== targetPrefsKey ||
            switchRunSeqRef.current !== runSeq
          ) {
            return;
          }
          setPendingModel(null);
          onAttachNoticeChange(null);
        })
        .finally(() => {
          if (switchRunSeqRef.current === runSeq) {
            switchInFlightRef.current = { active: false };
            setSwitchTick((n) => n + 1);
          }
        });
    },
    [
      engineSpec,
      isZh,
      newThread,
      onAttachNoticeChange,
      onSend,
      onSwitchEffort,
      onSwitchModel,
      prefsKey,
      switchBlocked,
    ],
  );

  const handleSelectEffort = useCallback(
    (effortId: string) => {
      if (!engineSpec) return;
      if (newThread) {
        setEnginePrefs(writeThreadComposerPrefs(prefsKey, { effort: effortId }));
        return;
      }
      const command = engineSpec.formatEffortCommand(effortId);
      const label =
        engineSpec.efforts.find((e) => e.id === effortId)?.label || effortId;
      if (switchBlocked) {
        const next = writeThreadComposerPrefs(prefsKey, { effort: effortId });
        setEnginePrefs(next);
        setPendingEffort(effortId);
        setQueuedSwitch((prev) => ({
          ...prev,
          effort: { id: effortId, command },
        }));
        onAttachNoticeChange(
          isZh
            ? `已预设思考强度 ${label}（本轮结束后自动生效）`
            : `Effort ${label} queued for next turn`,
        );
        window.setTimeout(() => onAttachNoticeChange(null), 2600);
        return;
      }
      if (switchInFlightRef.current.active) {
        if (switchInFlightRef.current.effortId === effortId) return;
        const next = writeThreadComposerPrefs(prefsKey, { effort: effortId });
        setEnginePrefs(next);
        setPendingEffort(effortId);
        setQueuedSwitch((prev) => ({
          ...prev,
          effort: { id: effortId, command },
        }));
        return;
      }
      const targetPrefsKey = prefsKey;
      const runSeq = (switchRunSeqRef.current += 1);
      switchInFlightRef.current = { active: true, effortId };
      setPendingEffort(effortId);
      onAttachNoticeChange(null);
      void executeSerializedSwitch(
        { effort: { id: effortId, command } },
        { onSwitchModel, onSwitchEffort, onSend },
      )
        .then((res) => {
          if (
            currentPrefsKeyRef.current !== targetPrefsKey ||
            switchRunSeqRef.current !== runSeq
          ) {
            return;
          }
          if (res.effortResult === false) {
            setPendingEffort(null);
            onAttachNoticeChange(null);
            return;
          }
          const next = writeThreadComposerPrefs(targetPrefsKey, { effort: effortId });
          setEnginePrefs(next);
          onAttachNoticeChange(
            isZh ? `已发送思考强度：${label}` : `Setting effort: ${label}`,
          );
          window.setTimeout(() => onAttachNoticeChange(null), 2200);
        })
        .catch(() => {
          if (
            currentPrefsKeyRef.current !== targetPrefsKey ||
            switchRunSeqRef.current !== runSeq
          ) {
            return;
          }
          setPendingEffort(null);
          onAttachNoticeChange(null);
        })
        .finally(() => {
          if (switchRunSeqRef.current === runSeq) {
            switchInFlightRef.current = { active: false };
            setSwitchTick((n) => n + 1);
          }
        });
    },
    [
      engineSpec,
      isZh,
      newThread,
      onAttachNoticeChange,
      onSend,
      onSwitchEffort,
      onSwitchModel,
      prefsKey,
      switchBlocked,
    ],
  );

  const handleSlashCommand = useCallback(
    (command: string) => {
      if (onRunSlashCommand) {
        onRunSlashCommand(command);
      } else {
        onSend(command);
      }
    },
    [onRunSlashCommand, onSend],
  );

  const inlineSlashQuery = useMemo(
    () => extractInlineSlashQuery(composerValue),
    [composerValue],
  );
  const inlineSlashCommands = useMemo(() => {
    if (!engineSpec || inlineSlashQuery === null) return [];
    return filterSlashCommands(engineSpec.slashCommands, inlineSlashQuery);
  }, [engineSpec, inlineSlashQuery]);
  const showInlineSlash =
    inlineSlashQuery !== null &&
    inlineSlashCommands.length > 0 &&
    !slashDismissed;

  useEffect(() => {
    setSlashDismissed(false);
    setSlashIndex(0);
    setInlineConfirmCmd(null);
  }, [inlineSlashQuery]);

  const executeInlineSlash = useCallback(
    (command: string) => {
      if (isDestructiveSlashCommand(command) && inlineConfirmCmd !== command) {
        setInlineConfirmCmd(command);
        return;
      }
      setInlineConfirmCmd(null);
      setSlashDismissed(true);
      onComposerChange("");
      handleSlashCommand(command);
    },
    [handleSlashCommand, inlineConfirmCmd, onComposerChange],
  );

  const isStopping = stopping || Boolean(agentActivity?.stopping);

  useEffect(() => {
    if (!agentActivity?.busy && !agentActivity?.stopping) {
      setStopping(false);
    }
  }, [agentActivity?.busy, agentActivity?.stopping]);

  const handleStopClick = useCallback(() => {
    if (!onInterrupt || isStopping) return;
    setStopping(true);
    onInterrupt();
    window.setTimeout(() => setStopping(false), 4500);
  }, [isStopping, onInterrupt]);

  // Staged attachments scoped per thread and persisted across nav switches
  const attachmentsByThread = useSyncExternalStore(
    subscribePersistedAttachments,
    getPersistedAttachmentsSnapshot,
    getPersistedAttachmentsSnapshot,
  );
  const attachments = attachmentsByThread[threadKey] ?? [];
  const previewAttachment = useMemo(
    () => attachments.find((a) => a.id === previewAttachmentId) ?? null,
    [attachments, previewAttachmentId],
  );
  const updateAttachmentsForThread = useCallback(
    (
      targetKey: string,
      updater:
        | StagedChatAttachment[]
        | ((prev: StagedChatAttachment[]) => StagedChatAttachment[]),
    ) => {
      updatePersistedAttachmentsForThread(targetKey, updater);
    },
    [],
  );
  const uploadMapRef = useRef(persistedUploadMap);

  const patchAttachment = useCallback(
    (
      targetKey: string,
      id: string,
      patch: Partial<StagedChatAttachment>,
    ) => {
      updateAttachmentsForThread(targetKey, (prev) =>
        prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
      );
    },
    [updateAttachmentsForThread],
  );

  const uploadOne = useCallback(
    async (targetKey: string, id: string, targetMachineId: string) => {
      const entry = uploadMapRef.current.get(id);
      if (!entry) return;
      if (!targetMachineId) {
        patchAttachment(targetKey, id, {
          state: "error",
          error: isZh ? "未连接机器" : "No machine connected",
        });
        return;
      }
      entry.abort = new AbortController();
      patchAttachment(targetKey, id, {
        state: "uploading",
        phase: "uploading",
        uploadedBytes: 0,
        progress: 0,
        error: undefined,
      });
      try {
        const res = await uploadToDirectory({
          machineId: targetMachineId,
          destDir: ASSISTANT_UPLOAD_DIR,
          file: entry.file,
          onConflict: "keep_both",
          chunkBytes: chooseChatUploadChunkBytes(entry.file.size),
          signal: entry.abort.signal,
          onProgress: (sent, total) => {
            if (!uploadMapRef.current.has(id)) return;
            const pct =
              total > 0
                ? Math.min(99, Math.max(1, Math.round((sent / total) * 100)))
                : 0;
            patchAttachment(targetKey, id, {
              uploadedBytes: Math.min(sent, total || sent),
              progress: pct,
            });
          },
          api: { uploadBegin, uploadChunk, uploadEnd, uploadAbort },
        });
        if (uploadMapRef.current.has(id)) {
          patchAttachment(targetKey, id, {
            state: "done",
            uploadedBytes: entry.file.size,
            progress: 100,
            remotePath: res.path,
          });
        }
      } catch (err) {
        if (isAbortError(err)) return;
        const detail =
          err instanceof Error && err.message ? err.message : "";
        const msg = detail
          ? isZh
            ? `上传失败：${detail}`
            : `Upload failed: ${detail}`
          : isZh
            ? "上传失败，点击重试"
            : "Upload failed, retry";
        patchAttachment(targetKey, id, {
          state: "error",
          error: msg,
        });
        onAttachNoticeChange(msg);
      }
    },
    [isZh, onAttachNoticeChange, patchAttachment],
  );

  const addFiles = useCallback(
    (picked: File[], onSnapshotDone?: () => void) => {
      if (picked.length === 0) {
        onSnapshotDone?.();
        return;
      }
      if (!machineId) {
        onAttachNoticeChange(
          isZh
            ? "当前会话未连接机器，无法上传附件"
            : "Connect a machine to attach files",
        );
        onSnapshotDone?.();
        return;
      }
      const targetKey = threadKey;
      const room = MAX_ATTACHMENTS - attachments.length;
      if (room <= 0) {
        onAttachNoticeChange(
          isZh
            ? `单次最多附加 ${MAX_ATTACHMENTS} 个文件`
            : `Up to ${MAX_ATTACHMENTS} attachments per message`,
        );
        onSnapshotDone?.();
        return;
      }

      const nextItems: StagedChatAttachment[] = [];
      const pendingSnapshots: Array<{
        id: string;
        safeName: string;
        readPromise: Promise<File>;
      }> = [];
      let warning: string | null = null;

      for (const file of picked.slice(0, room)) {
        if (file.size <= 0) {
          warning = isZh ? "跳过空文件" : "Skipped empty file";
          continue;
        }
        const safeName = sanitizeAttachFilename(
          file.name,
          attachments.length + nextItems.length + 1,
        );
        const isImage = (file.type || "").toLowerCase().startsWith("image/");
        const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        // Synchronously kick off reading smaller/medium files into memory BEFORE
        // `FileInput.value = ""` or `uploadBegin` network RTT can invalidate
        // WKWebView's OS file handle. Larger files (> 100 MB) stream directly in
        // 2 MiB chunks so huge documents/videos upload without spiking browser RAM.
        const readPromise =
          file.size <= MAX_IN_MEMORY_SNAPSHOT_BYTES
            ? snapshotFileIntoMemory(file, safeName)
            : Promise.resolve(file);
        uploadMapRef.current.set(id, {
          file,
          abort: new AbortController(),
        });
        pendingSnapshots.push({ id, safeName, readPromise });
        nextItems.push({
          id,
          name: file.name || safeName,
          size: file.size,
          isImage,
          previewUrl: isImage ? URL.createObjectURL(file) : undefined,
          state: "uploading",
          phase: "preparing",
          uploadedBytes: 0,
          progress: 0,
        });
      }

      onAttachNoticeChange(warning);
      if (nextItems.length === 0) {
        onSnapshotDone?.();
        return;
      }
      updateAttachmentsForThread(targetKey, (prev) => [...prev, ...nextItems]);

      void Promise.allSettled(
        pendingSnapshots.map(async ({ id, readPromise }) => {
          try {
            const bufferedFile = await readPromise;
            const entry = uploadMapRef.current.get(id);
            if (!entry) return;
            entry.file = bufferedFile;
            void uploadOne(targetKey, id, machineId);
          } catch (err) {
            if (!uploadMapRef.current.has(id)) return;
            const detail =
              err instanceof Error && err.message ? err.message : "";
            const isSandboxReadErr =
              /i\/o read|notreadable|permission|could not be read/i.test(detail) ||
              (err instanceof Error && err.name === "NotReadableError");
            const msg = isSandboxReadErr
              ? isZh
                ? "无法直接读取从微信等沙盒 App 拖入的文件，请先存到桌面/访达，或点「Attach」选择。"
                : "Cannot read files dragged directly from sandboxed apps (e.g. WeChat). Save to Finder/Desktop first or use Attach."
              : detail
                ? isZh
                  ? `读取附件失败：${detail}`
                  : `Failed to read attachment: ${detail}`
                : isZh
                  ? "读取附件失败，请重新选择文件"
                  : "Failed to read attachment, please re-select";
            patchAttachment(targetKey, id, { state: "error", error: msg });
            onAttachNoticeChange(msg);
          }
        }),
      ).finally(() => {
        onSnapshotDone?.();
      });
    },
    [
      attachments.length,
      isZh,
      machineId,
      onAttachNoticeChange,
      patchAttachment,
      threadKey,
      updateAttachmentsForThread,
      uploadOne,
    ],
  );

  const isTooLong = newThread ? isTooLongForFirstPrompt : isTooLongForPrompt;

  // Text too long for the agent to take as a message goes as a Markdown attachment
  const attachLongText = useCallback(
    (text: string) => {
      const file = longTextAsFile(text);
      addFiles([file]);
      onAttachNoticeChange(
        newThread
          ? isZh
            ? `内容太长，已转成附件 ${file.name}`
            : `Too long for one message: attached as ${file.name}`
          : isZh
            ? `内容超过 ${MAX_PROMPT_CHARS.toLocaleString()} 字，已转成附件 ${file.name}`
            : `Over ${MAX_PROMPT_CHARS.toLocaleString()} characters: attached as ${file.name}`,
      );
    },
    [addFiles, isZh, newThread, onAttachNoticeChange],
  );


  const removeAttachment = useCallback(
    (id: string) => {
      const entry = uploadMapRef.current.get(id);
      entry?.abort.abort();
      uploadMapRef.current.delete(id);
      updateAttachmentsForThread(threadKey, (prev) => {
        const target = prev.find((a) => a.id === id);
        if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
        return prev.filter((a) => a.id !== id);
      });
    },
    [threadKey, updateAttachmentsForThread],
  );

  // Keep chat stream pinned to bottom whenever composer grows/shrinks (e.g. multiline typing, attachment tray, queue strip)
  useEffect(() => {
    const shell = composerShellRef.current;
    if (!shell || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      onResizeRef.current?.();
    });
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  const uploadingAttachments = attachments.filter((a) => a.state === "uploading");
  const hasUploading = uploadingAttachments.length > 0;
  const uploadProgressSummary = useMemo(() => {
    if (uploadingAttachments.length === 0) return null;
    const totalBytes = uploadingAttachments.reduce((acc, a) => acc + Math.max(0, a.size), 0);
    const sentBytes = uploadingAttachments.reduce(
      (acc, a) => acc + Math.min(Math.max(0, a.uploadedBytes ?? 0), Math.max(0, a.size)),
      0,
    );
    const pct =
      totalBytes > 0
        ? Math.min(99, Math.round((sentBytes / totalBytes) * 100))
        : 0;
    const label = isZh
      ? uploadingAttachments.length === 1
        ? `正在上传附件 · ${pct}% (${formatAttachmentSize(sentBytes)} / ${formatAttachmentSize(totalBytes)})`
        : `正在上传 ${uploadingAttachments.length} 个附件 · ${pct}% (${formatAttachmentSize(sentBytes)} / ${formatAttachmentSize(totalBytes)})`
      : uploadingAttachments.length === 1
        ? `Uploading attachment · ${pct}% (${formatAttachmentSize(sentBytes)} / ${formatAttachmentSize(totalBytes)})`
        : `Uploading ${uploadingAttachments.length} attachments · ${pct}% (${formatAttachmentSize(sentBytes)} / ${formatAttachmentSize(totalBytes)})`;
    return { pct, sentBytes, totalBytes, label };
  }, [isZh, uploadingAttachments]);
  const doneAttachments = attachments.filter((a) => a.state === "done");
  const isSending = Boolean(agentActivity?.sending);
  const canSend =
    !isSending &&
    !hasUploading &&
    (composerValue.trim().length > 0 || doneAttachments.length > 0);

  const inlineMentionMatch = useMemo(() => {
    if (showInlineSlash || agents.length === 0) return null;
    const effectivePos = Math.min(cursorPos, composerValue.length);
    return extractInlineMentionQuery(composerValue, effectivePos);
  }, [agents.length, composerValue, cursorPos, showInlineSlash]);

  const filteredMentionAgents = useMemo(() => {
    if (!inlineMentionMatch) return [];
    return filterMentionAgents(
      agents,
      inlineMentionMatch.query,
      currentSpaceId,
    ).slice(0, 8);
  }, [agents, currentSpaceId, inlineMentionMatch]);

  const showInlineMention =
    Boolean(inlineMentionMatch) &&
    filteredMentionAgents.length > 0 &&
    !mentionDismissed;

  const leadingDispatch = useMemo(() => {
    if (agents.length === 0) return null;
    const parsed = parseLeadingAgentDispatch(composerValue, agents);
    if (!parsed) return null;
    if (activeAgentId && parsed.agent.id === activeAgentId) return null;
    return parsed;
  }, [activeAgentId, agents, composerValue]);

  useEffect(() => {
    setMentionIndex(0);
    setMentionDismissed(false);
  }, [inlineMentionMatch?.query, inlineMentionMatch?.start]);

  const selectMentionAgent = useCallback(
    (agent: PrecisionAgentMember) => {
      if (!inlineMentionMatch) return;
      const handle = resolveAgentHandle(agent);
      const { nextValue, nextCursor } = applyAgentMention(
        composerValue,
        inlineMentionMatch,
        handle,
      );
      onComposerChange(nextValue);
      setCursorPos(nextCursor);
      setMentionDismissed(true);
      window.setTimeout(() => {
        const ta = textareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(nextCursor, nextCursor);
        }
      }, 0);
    },
    [composerValue, inlineMentionMatch, onComposerChange],
  );

  const handleInsertAtTrigger = useCallback(() => {
    const ta = textareaRef.current;
    const pos = ta?.selectionStart ?? composerValue.length;
    const before = composerValue.slice(0, pos);
    const after = composerValue.slice(pos);
    const needsSpace = before.length > 0 && !/\s$/.test(before);
    const insert = needsSpace ? " @" : "@";
    const nextValue = `${before}${insert}${after}`;
    const nextPos = before.length + insert.length;
    onComposerChange(nextValue);
    setCursorPos(nextPos);
    setMentionDismissed(false);
    window.setTimeout(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextPos, nextPos);
      }
    }, 0);
  }, [composerValue, onComposerChange]);

  const handleSubmit = useCallback(
    (mode: "default" | "steer" = "default") => {
      if (!canSend || submitInFlightRef.current) return;
      if (leadingDispatch && onDispatchToAgent) {
        const dispatchBody = composeMessageWithAttachments(
          leadingDispatch.body,
          doneAttachments,
          isZh,
        );
        if (!dispatchBody) return;
        const targetThreadKey = threadKey;
        const runSeq = (submitRunSeqRef.current += 1);
        submitInFlightRef.current = true;
        for (const att of attachments) {
          if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
          uploadMapRef.current.delete(att.id);
        }
        updateAttachmentsForThread(targetThreadKey, []);
        onAttachNoticeChange(null);
        onComposerChange("");
        try {
          void Promise.resolve(
            onDispatchToAgent(leadingDispatch.agent, dispatchBody),
          )
            .catch(() => {})
            .finally(() => {
              if (
                currentThreadKeyRef.current === targetThreadKey &&
                submitRunSeqRef.current === runSeq
              ) {
                submitInFlightRef.current = false;
              }
            });
        } catch {
          if (submitRunSeqRef.current === runSeq) {
            submitInFlightRef.current = false;
          }
        }
        return;
      }
      if (isTooLong(composerValue)) {
        // Typed or edited past the limit: attach it, the person sends once it's uploaded
        attachLongText(composerValue);
        onComposerChange("");
        return;
      }
      const finalText = composeMessageWithAttachments(
        composerValue,
        doneAttachments,
        isZh,
      );
      if (!finalText) return;
      setPasteGuard(null);
      const targetThreadKey = threadKey;
      const runSeq = (submitRunSeqRef.current += 1);
      const submittedAttachmentIds = new Set(attachments.map((att) => att.id));
      onAttachNoticeChange(null);
      submitInFlightRef.current = true;
      try {
        const sendFn = mode === "steer" && onSteerSend ? onSteerSend : onSend;
        const sendResult = sendFn(finalText);
        void Promise.resolve(sendResult)
          .then((res) => {
            if (res === false) return;
            if (submittedAttachmentIds.size === 0) return;
            updateAttachmentsForThread(targetThreadKey, (prev) => {
              const remaining: StagedChatAttachment[] = [];
              for (const att of prev) {
                if (submittedAttachmentIds.has(att.id)) {
                  if (att.previewUrl) URL.revokeObjectURL(att.previewUrl);
                  uploadMapRef.current.delete(att.id);
                } else {
                  remaining.push(att);
                }
              }
              return remaining;
            });
          })
          .catch(() => {})
          .finally(() => {
            if (
              currentThreadKeyRef.current === targetThreadKey &&
              submitRunSeqRef.current === runSeq
            ) {
              submitInFlightRef.current = false;
            }
          });
      } catch {
        if (submitRunSeqRef.current === runSeq) {
          submitInFlightRef.current = false;
        }
      }
    },
    [
      attachLongText,
      attachments,
      canSend,
      composerValue,
      doneAttachments,
      isTooLong,
      isZh,
      leadingDispatch,
      onAttachNoticeChange,
      onComposerChange,
      onDispatchToAgent,
      onSend,
      onSteerSend,
      threadKey,
      updateAttachmentsForThread,
    ],
  );

  useReloadBlocker("precision-chat-composer", composerValue.trim().length > 0);

  useEffect(() => {
    isComposingRef.current = false;
    submitRunSeqRef.current += 1;
    submitInFlightRef.current = false;
    clearImeCompositionState();
    setPasteGuard(null);
    setVaultDialogPrefill(null);
    setVaultDialogOpen(false);
  }, [threadKey]);

  useEffect(() => {
    if (!composerValue.trim()) {
      setPasteGuard(null);
    }
  }, [composerValue]);

  const openVaultSecretDialog = useCallback(
    (prefill: VaultSecretDialogPrefill | null) => {
      setVaultDialogPrefill(
        prefill
          ? { ...prefill, key: `prefill-${Date.now()}` }
          : { key: `manual-${Date.now()}` },
      );
      setVaultDialogOpen(true);
    },
    [],
  );

  const handleMovePastedSecretToVault = useCallback(() => {
    if (!pasteGuard) return;
    const { match, rawPastedText } = pasteGuard;
    const stripped = stripSecretFromComposerText(composerValue, rawPastedText);
    onComposerChange(stripped);
    setPasteGuard(null);

    if (match.isMultiEnv) {
      openVaultSecretDialog({
        mode: "env",
        envText: rawPastedText,
      });
    } else {
      openVaultSecretDialog({
        mode: "single",
        name: match.suggestedName,
        category: match.category,
        envVar: match.suggestedEnvVar ?? "",
        secretValue: match.secretValue,
      });
    }
  }, [composerValue, onComposerChange, openVaultSecretDialog, pasteGuard]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (isActiveImeComposingEvent(e) || isComposingRef.current) {
        return;
      }
      if (e.key === "Enter" && !e.shiftKey && isPostCompositionTrailingEnter(e)) {
        // Swallow WKWebView's synchronous trailing Enter right after
        // `compositionend` without inserting a stray newline.
        e.preventDefault();
        return;
      }
      if (showInlineMention && filteredMentionAgents.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setMentionIndex((prev) => (prev + 1) % filteredMentionAgents.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setMentionIndex(
            (prev) =>
              (prev - 1 + filteredMentionAgents.length) %
              filteredMentionAgents.length,
          );
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setMentionDismissed(true);
          return;
        }
        if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
          const picked =
            filteredMentionAgents[mentionIndex] ?? filteredMentionAgents[0];
          if (picked) {
            e.preventDefault();
            selectMentionAgent(picked);
            return;
          }
        }
      }
      if (showInlineSlash && inlineSlashCommands.length > 0) {
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setSlashIndex((prev) => (prev + 1) % inlineSlashCommands.length);
          return;
        }
        if (e.key === "ArrowUp") {
          e.preventDefault();
          setSlashIndex(
            (prev) =>
              (prev - 1 + inlineSlashCommands.length) %
              inlineSlashCommands.length,
          );
          return;
        }
        if (e.key === "Escape") {
          e.preventDefault();
          setSlashDismissed(true);
          return;
        }
        if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
          const picked =
            inlineSlashCommands[slashIndex] ?? inlineSlashCommands[0];
          if (picked) {
            e.preventDefault();
            executeInlineSlash(picked.command);
            return;
          }
        }
      }
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (
          (e.metaKey || e.ctrlKey) &&
          Boolean(onSteerSend) &&
          Boolean(agentActivity?.busy) &&
          !agentActivity?.waking &&
          !newThread &&
          !leadingDispatch
        ) {
          handleSubmit("steer");
        } else {
          handleSubmit("default");
        }
      }
    },
    [
      agentActivity?.busy,
      agentActivity?.waking,
      executeInlineSlash,
      filteredMentionAgents,
      handleSubmit,
      inlineSlashCommands,
      leadingDispatch,
      mentionIndex,
      newThread,
      onSteerSend,
      selectMentionAgent,
      showInlineMention,
      showInlineSlash,
      slashIndex,
    ],
  );

  const handlePaste = useCallback(
    (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
      const pastedImages = extractClipboardImageFiles(e.clipboardData);
      if (pastedImages.length > 0) {
        e.preventDefault();
        addFiles(pastedImages);
        return;
      }
      const pastedText = e.clipboardData?.getData("text/plain") ?? "";
      if (isTooLong(pastedText)) {
        e.preventDefault();
        attachLongText(pastedText);
        return;
      }
      const detected = detectLikelySecret(pastedText);
      if (detected) {
        setPasteGuard({
          match: detected,
          rawPastedText: pastedText,
        });
      }
    },
    [addFiles, attachLongText, isTooLong],
  );

  const targetLabel = displayRef?.trim() || "";

  // On a phone an empty box takes one row; touching it opens the row with the model
  const isPhone = useIsMobileViewport();
  const cardRef = useRef<HTMLDivElement>(null);
  const [inUse, setInUse] = useState(false);
  useEffect(() => {
    if (!isPhone) return;
    const inCard = (e: Event) => cardRef.current?.contains(e.target as Node) ?? false;
    const onFocusIn = (e: FocusEvent) => {
      if ((e.target as Element).matches("textarea") && inCard(e)) setInUse(true);
    };
    let timer = 0;
    // Not on blur: a tap on the box's own buttons, or a sheet they open, takes the focus too
    const onPointerDown = (e: PointerEvent) => {
      const el = e.target as Element;
      if (inCard(e) || el.closest?.('[role="dialog"], [data-slot$="backdrop"]')) return;
      window.clearTimeout(timer);
      // After the tap has landed: the row's height moves what is above it
      timer = window.setTimeout(() => {
        if (!cardRef.current?.contains(document.activeElement)) setInUse(false);
      }, 250);
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [isPhone]);
  const seat =
    renderSeat?.(
      agentActivity?.busy && !agentActivity.waking && !isSending && onInterrupt ? (
        <ComposerStopButton
          isZh={isZh}
          stopping={isStopping}
          onClick={handleStopClick}
          data-testid="coss-composer-stop-btn"
        />
      ) : null,
    ) ?? null;
  // One row until it is used, also under who is at it and what they ask
  const compact =
    isPhone &&
    !newThread &&
    !inUse &&
    !isDragging &&
    composerValue.length === 0 &&
    attachments.length === 0;
  /** The placeholder says something the agent's name in the title doesn't. */
  const sleepy =
    Boolean(agentActivity?.waking) || Boolean(botSleepState && botSleepState !== "active");

  const busy = Boolean(agentActivity?.busy);
  const canDirectSteerNow =
    Boolean(onSteerSend) &&
    busy &&
    !sleepy &&
    !newThread &&
    !leadingDispatch;
  /** Whom it goes to is said by the figure over it, or by the title. */
  const shortPlaceholder = ask
    ? isZh
      ? "也可以直接写…"
      : "Or write a reply…"
    : canDirectSteerNow
      ? isZh
        ? "插队发送或排队…"
        : "Steer or queue…"
      : busy
        ? isZh
          ? "先写下来，忙完就看…"
          : "Write it now, read next…"
        : isZh
          ? "发消息…"
          : "Message…";

  const composerPlaceholder = placeholder
    ? placeholder
    : newThread
    ? isZh
      ? `给 ${targetLabel} 开新话题…`
      : `New thread with ${targetLabel}…`
    : botSleepState === "waking" || agentActivity?.waking
      ? targetLabel
        ? isZh
          ? `正在唤醒 ${targetLabel}，消息将自动排队发送…`
          : `Waking ${targetLabel} — messages will send once ready…`
        : isZh
          ? "正在唤醒智能体，消息将自动排队发送…"
          : "Waking agent — messages will send once ready…"
      : botSleepState === "hibernated" || botSleepState === "hibernating"
        ? targetLabel
          ? isZh
            ? `给 ${targetLabel} 发消息（将自动唤醒）…`
            : `Message ${targetLabel} (auto-wakes)…`
          : isZh
            ? "输入消息（将自动唤醒）…"
            : "Type a message (auto-wakes)…"
        : botSleepState === "wake_failed"
          ? targetLabel
            ? isZh
              ? `上次唤醒 ${targetLabel} 失败，发消息将重新唤醒…`
              : `Previous wake failed — messaging ${targetLabel} will retry…`
            : isZh
              ? "上次唤醒失败，发消息将重新唤醒…"
              : "Previous wake failed — sending will retry wake…"
          : ask
            ? shortPlaceholder
            : canDirectSteerNow
              ? isZh
                ? "运行中 · ⌘/Ctrl+Enter 插队发送，Enter 排队…"
                : "Working · ⌘/Ctrl+Enter to steer, Enter to queue…"
              : busy
                ? shortPlaceholder
                : targetLabel
                  ? isZh
                    ? `给 ${targetLabel} 发消息…`
                    : `Message ${targetLabel}…`
                  : isZh
                    ? "输入消息…"
                    : "Type a message…";

  return (
    <>
      {/* Coss UI Floating Multi-line Composer with Queued Strip & Attachments */}
      <ComposerDock ref={composerShellRef} className={dockClassName}>
        <div
          className={cn(
            "mx-auto flex w-full max-w-[780px] flex-col gap-1.5",
            contentClassName,
          )}
        >
          {queuedPrompts.length > 0 ? (
            <div
              className="mb-1 flex flex-col overflow-hidden rounded-xl border border-border-outline bg-background"
              data-testid="coss-queue-strip"
            >
              <div className="flex items-center justify-between gap-2 border-b border-border-outline px-3 py-1.5 text-xs font-medium text-foreground-muted">
                <span className="inline-flex items-center gap-[7px]">
                  <span
                    className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-brand"
                    aria-hidden="true"
                  />
                  <span>
                    {agentActivity?.waking ||
                    botSleepState === "waking" ||
                    botSleepState === "hibernated" ||
                    botSleepState === "hibernating"
                      ? isZh
                        ? `队列中 (${queuedPrompts.length}) · 唤醒完成后自动发送`
                        : `Queued (${queuedPrompts.length}) · will send once awake`
                      : queuePaused
                        ? isZh
                          ? `队列已暂停 (${queuedPrompts.length}) · 点击「立即发送」插队继续`
                          : `Queue paused (${queuedPrompts.length}) · click Send now to continue`
                        : isZh
                          ? `队列中 (${queuedPrompts.length}) · 当前步骤完成后自动发送`
                          : `Queued (${queuedPrompts.length}) · will send automatically`}
                  </span>
                </span>
              </div>
              {queuedPrompts.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 border-b border-border-outline bg-surface px-3 py-[7px] text-[13px] text-foreground last:border-b-0"
                >
                  <span className="min-w-0 flex-1 truncate" title={item.body}>
                    {item.body}
                  </span>
                  <div className="inline-flex shrink-0 items-center gap-1">
                    {onSteerQueuedPrompt &&
                    !agentActivity?.waking &&
                    botSleepState !== "waking" &&
                    botSleepState !== "hibernated" &&
                    botSleepState !== "hibernating" ? (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => onSteerQueuedPrompt(item.id, item.body)}
                        title={isZh ? "立即插队发送" : "Send immediately"}
                      >
                        {isZh ? "立即发送" : "Send now"}
                      </Button>
                    ) : null}
                    {onRemoveQueuedPrompt ? (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="h-5 w-5 rounded-full text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                        onClick={() => {
                          onRemoveQueuedPrompt(item.id);
                          onComposerChange(
                            composerValue.trim()
                              ? `${item.body}\n${composerValue}`
                              : item.body,
                          );
                          window.setTimeout(
                            () => textareaRef.current?.focus(),
                            0,
                          );
                        }}
                        aria-label={isZh ? "撤回并重新编辑" : "Recall to edit"}
                        title={isZh ? "撤回并重新编辑" : "Recall to edit"}
                        data-testid="coss-queue-recall-btn"
                      >
                        <Undo2 size={12} />
                      </Button>
                    ) : null}
                    {onRemoveQueuedPrompt ? (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="h-5 w-5 rounded-full text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                        onClick={() => onRemoveQueuedPrompt(item.id)}
                        aria-label={isZh ? "取消排队" : "Cancel queued prompt"}
                        title={isZh ? "取消排队" : "Cancel"}
                      >
                        <X size={13} />
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {pasteGuard ? (
            <NoticeBanner
              tone="brand"
              data-testid="composer-secret-paste-guard"
              icon={<ShieldAlert size={15} className="text-brand" />}
              title={
                isZh
                  ? `检测到疑似密钥（${pasteGuard.match.label}），建议加密存入 Vault，避免明文留在聊天记录中`
                  : `Possible secret detected (${pasteGuard.match.label}). Save encrypted to Vault so plaintext stays out of chat history.`
              }
              actions={
                <>
                  <Button
                    variant="default"
                    size="xs"
                    onClick={handleMovePastedSecretToVault}
                    data-testid="composer-secret-guard-vault-btn"
                  >
                    <Lock size={11} />
                    <span>{isZh ? "转存 Vault 发送" : "Move to Vault"}</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setPasteGuard(null)}
                    data-testid="composer-secret-guard-dismiss-btn"
                  >
                    {isZh ? "仍按明文发送" : "Keep plaintext"}
                  </Button>
                </>
              }
            />
          ) : null}

          <ComposerCard
            ref={cardRef}
            compact={compact}
            seat={seat}
            dragging={isDragging}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const dropped = Array.from(e.dataTransfer.files ?? []);
              if (dropped.length > 0) addFiles(dropped);
            }}
          >
            {ask}

            {/* Staged Attachment Tray — crisp 56×56 squares, click to zoom with filename & size */}
            {attachments.length > 0 ? (
              <div
                className="flex flex-wrap gap-2.5 px-3 pt-3 pb-1"
                data-testid="coss-composer-attachments"
              >
                {attachments.map((att) => {
                  const ext = att.name.includes(".")
                    ? att.name.split(".").pop()?.slice(0, 5).toUpperCase() ??
                      "FILE"
                    : "FILE";
                  return (
                    <div
                      key={att.id}
                      className="group relative h-14 w-14 shrink-0"
                    >
                      <UnstyledAction
                        onClick={() => setPreviewAttachmentId(att.id)}
                        data-testid={`coss-attachment-tile-${att.id}`}
                        title={
                          att.state === "uploading"
                            ? `${att.name} · ${att.progress ?? 0}% (${formatAttachmentSize(att.uploadedBytes ?? 0)} / ${formatAttachmentSize(att.size)})`
                            : isZh
                              ? "点击查看大图与文件信息"
                              : "Click to preview"
                        }
                        aria-label={att.name}
                        className={cn(
                          "relative flex h-14 w-14 flex-col items-center justify-center overflow-hidden rounded-xl border bg-background p-0 transition-all duration-150 hover:border-foreground/30",
                          att.state === "error"
                            ? "border-danger/60"
                            : "border-border-outline",
                        )}
                      >
                        {att.isImage && att.previewUrl ? (
                          <img
                            src={att.previewUrl}
                            alt={att.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center gap-0.5 text-foreground-muted">
                            {att.isImage ? (
                              <ImageIcon size={18} strokeWidth={1.7} />
                            ) : (
                              <FileText size={18} strokeWidth={1.7} />
                            )}
                            <span className="font-mono text-[9.5px] font-semibold tracking-tight text-foreground-secondary">
                              {ext}
                            </span>
                          </div>
                        )}
                        {att.state === "uploading" ? (
                          <span
                            className="absolute inset-0 flex flex-col items-center justify-center bg-background/75 backdrop-blur-[1px]"
                            data-testid={`coss-attachment-progress-${att.id}`}
                          >
                            {(att.progress ?? 0) > 0 ? (
                              <span className="font-mono text-[11px] font-semibold tabular-nums text-foreground">
                                {att.progress}%
                              </span>
                            ) : (
                              <Loader2
                                size={15}
                                className="animate-spin text-foreground"
                              />
                            )}
                            <span className="absolute right-1.5 bottom-1.5 left-1.5 h-1 overflow-hidden rounded-full bg-foreground/20">
                              <span
                                className="block h-full rounded-full bg-brand transition-[width] duration-150 ease-out"
                                style={{
                                  width: `${Math.max(att.progress ?? 0, 8)}%`,
                                }}
                              />
                            </span>
                          </span>
                        ) : att.state === "error" ? (
                          <span className="absolute inset-0 flex items-center justify-center bg-danger/15 text-danger">
                            <RotateCcw size={15} />
                          </span>
                        ) : null}
                      </UnstyledAction>

                      <UnstyledAction
                        onClick={(e) => {
                          e.stopPropagation();
                          if (previewAttachmentId === att.id) {
                            setPreviewAttachmentId(null);
                          }
                          removeAttachment(att.id);
                        }}
                        aria-label={isZh ? "移除附件" : "Remove attachment"}
                        className="absolute -top-1.5 -right-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full border border-border-outline bg-surface text-foreground-muted shadow-xs transition-colors hover:bg-surface-hover hover:text-foreground"
                      >
                        <X size={11} strokeWidth={2.2} />
                      </UnstyledAction>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {/* Hidden file input */}
            <FileInput
              inputRef={fileInputRef}
              multiple
              onChange={(e) => {
                const inputEl = e.currentTarget;
                const picked = Array.from(inputEl.files ?? []);
                if (picked.length > 0) {
                  addFiles(picked, () => {
                    inputEl.value = "";
                  });
                } else {
                  inputEl.value = "";
                }
              }}
            />

            {/* Leading @agent direct dispatch indicator strip */}
            {leadingDispatch && onDispatchToAgent ? (
              <div
                data-testid="composer-leading-dispatch-strip"
                className="mx-2 mt-2 flex items-center justify-between gap-2 rounded-lg border border-brand/35 bg-card px-2.5 py-1.5 text-xs shadow-2xs"
              >
                <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground">
                  <StatusDot
                    tone={
                      leadingDispatch.agent.status === "working"
                        ? "run"
                        : leadingDispatch.agent.status === "waiting"
                          ? "wa"
                          : leadingDispatch.agent.status === "idle"
                            ? "ok"
                            : "idle"
                    }
                    size="xs"
                  />
                  <span className="truncate font-medium">
                    {isZh
                      ? `直接派活给 ${leadingDispatch.agent.name}`
                      : `Dispatch to ${leadingDispatch.agent.name}`}
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-foreground-muted">
                    @{leadingDispatch.handle}
                  </span>
                  {newThread ? null : (
                    <span className="hidden truncate text-[11px] text-foreground-muted sm:inline">
                      {isZh ? "· 自动附带当前对话上下文" : "· includes recent context"}
                    </span>
                  )}
                </span>
                <UnstyledAction
                  onClick={() =>
                    onComposerChange(stripLeadingAgentMention(composerValue))
                  }
                  aria-label={isZh ? "取消派活" : "Cancel dispatch"}
                  className="shrink-0 rounded p-0.5 text-foreground-muted hover:text-foreground"
                >
                  <X size={12} />
                </UnstyledAction>
              </div>
            ) : null}

            {/* Inline `@agent` mention autocomplete */}
            {showInlineMention ? (
              <div
                data-testid="composer-inline-mention-menu"
                className="mx-2 mt-2 flex max-h-[min(240px,45cqh)] flex-col gap-0.5 overflow-y-auto rounded-xl border border-border-outline bg-popover p-1.5 shadow-md"
              >
                <div className="flex items-center justify-between gap-2 px-2 py-1 text-[11px] text-foreground-muted">
                  <span>
                    {inlineMentionMatch?.isLeading
                      ? isZh
                        ? "选择智能体 · 行首 @ 将直接派活"
                        : "Select agent · leading @ dispatches directly"
                      : isZh
                        ? "选择智能体 · 句中 @ 作为协同提及"
                        : "Select agent · inline @ mentions in current chat"}
                  </span>
                  <span className="hidden font-mono text-[10px] sm:inline">
                    ↑↓ · Enter
                  </span>
                </div>
                {filteredMentionAgents.map((agent, idx) => {
                  const isActive = idx === mentionIndex;
                  const handle = resolveAgentHandle(agent);
                  const spaceName = agent.spaceId
                    ? spaceNameById?.[agent.spaceId]
                    : undefined;
                  const inCurrentSpace = Boolean(
                    currentSpaceId && agent.spaceId === currentSpaceId,
                  );
                  const prevInCurrentSpace =
                    idx > 0
                      ? Boolean(
                          currentSpaceId &&
                            filteredMentionAgents[idx - 1]?.spaceId ===
                              currentSpaceId,
                        )
                      : false;
                  const showOtherSpaceDivider =
                    Boolean(currentSpaceId) &&
                    !inCurrentSpace &&
                    (idx === 0 || prevInCurrentSpace);
                  return (
                    <React.Fragment key={agent.id}>
                      {showOtherSpaceDivider ? (
                        <div className="mt-1 border-t border-border-outline/70 px-2 pt-1.5 pb-0.5 text-[10.5px] font-medium text-foreground-muted">
                          {isZh ? "其他空间" : "Other spaces"}
                        </div>
                      ) : null}
                      <UnstyledAction
                        data-testid={`composer-mention-item-${handle}`}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          selectMentionAgent(agent);
                        }}
                        className={cn(
                          "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                          isActive
                            ? "bg-surface-hover text-foreground"
                            : "text-foreground-secondary hover:bg-surface-hover/70",
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <StatusDot
                            tone={
                              agent.status === "working"
                                ? "run"
                                : agent.status === "waiting"
                                  ? "wa"
                                  : agent.status === "idle"
                                    ? "ok"
                                    : "idle"
                            }
                            size="xs"
                            className="shrink-0"
                          />
                          <span className="shrink-0 font-semibold text-foreground">
                            {agent.name}
                          </span>
                          <span className="shrink-0 font-mono text-[11px] text-foreground-muted">
                            @{handle}
                          </span>
                          {spaceName ? (
                            <Badge
                              variant="secondary"
                              size="sm"
                              className="max-w-[84px] shrink-0 truncate text-[10px]"
                            >
                              {spaceName}
                            </Badge>
                          ) : null}
                        </div>
                        {agent.role ? (
                          <span className="hidden max-w-[38%] truncate text-[11px] text-foreground-muted sm:inline">
                            {agent.role}
                          </span>
                        ) : null}
                      </UnstyledAction>
                    </React.Fragment>
                  );
                })}
              </div>
            ) : null}

            {/* Inline `/` command autocomplete */}
            {showInlineSlash ? (
              <div
                data-testid="composer-inline-slash-menu"
                className="mx-2 mt-2 flex flex-col gap-0.5 rounded-xl border border-border-outline bg-popover p-1.5 shadow-md"
              >
                {inlineSlashCommands.map((cmd, idx) => {
                  const isActive = idx === slashIndex;
                  const isDestructive = isDestructiveSlashCommand(cmd.command);
                  const isConfirming = inlineConfirmCmd === cmd.command;
                  return (
                    <UnstyledAction
                      key={cmd.id}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        executeInlineSlash(cmd.command);
                      }}
                      className={cn(
                        "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                        isConfirming
                          ? "bg-danger/10 text-danger"
                          : isActive
                            ? "bg-surface-hover text-foreground"
                            : "text-foreground-secondary hover:bg-surface-hover/70",
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={cn(
                            "shrink-0 font-mono font-semibold",
                            isDestructive ? "text-danger" : "text-foreground",
                          )}
                        >
                          {cmd.command}
                        </span>
                        <span className="truncate text-foreground-secondary">
                          {isConfirming
                            ? isZh
                              ? "再次点击或回车确认执行"
                              : "Press Enter again to confirm"
                            : isZh
                              ? cmd.labelZh
                              : cmd.labelEn}
                        </span>
                      </div>
                      <span className="hidden shrink-0 text-[11px] text-foreground-muted sm:inline">
                        {isZh ? cmd.descZh : cmd.descEn}
                      </span>
                    </UnstyledAction>
                  );
                })}
              </div>
            ) : null}

            <ComposerField compact={compact}>
              {/* Multi-line adaptive textarea */}
              <ComposerTextarea
                ref={textareaRef}
                data-testid={
                  newThread ? "agent-workspace-quick-input" : "precision-chat-composer"
                }
                autoFocus={autoFocus}
                onHeightChange={() => onResizeRef.current?.()}
                value={composerValue}
                onChange={(e) => {
                  onComposerChange(e.target.value);
                  setCursorPos(e.target.selectionStart ?? e.target.value.length);
                }}
                onClick={(e) => {
                  setCursorPos(
                    e.currentTarget.selectionStart ?? composerValue.length,
                  );
                }}
                onKeyUp={(e) => {
                  setCursorPos(
                    e.currentTarget.selectionStart ?? composerValue.length,
                  );
                }}
                onCompositionStart={() => {
                  isComposingRef.current = true;
                  markImeCompositionStart();
                }}
                onCompositionEnd={() => {
                  isComposingRef.current = false;
                  markImeCompositionEnd();
                }}
                onBlur={() => {
                  isComposingRef.current = false;
                  clearImeCompositionState();
                }}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                compact={compact}
                placeholder={compact && !sleepy ? shortPlaceholder : composerPlaceholder}
                aria-label={
                  newThread
                    ? isZh
                      ? "开新话题"
                      : "New thread"
                    : isZh
                      ? "发送消息"
                      : "Send message"
                }
              />

              {/* Bottom action bar (Coss UI ComposerActions) */}
              <ComposerActions compact={compact}>
                <div className="inline-flex min-w-0 flex-1 items-center gap-0.5">
                  {engineSpec ? (
                    <PrecisionComposerControls
                      spec={engineSpec}
                      isZh={isZh}
                      selectedModel={enginePrefs.model}
                      selectedEffort={enginePrefs.effort}
                      pendingModel={pendingModel}
                      pendingEffort={pendingEffort}
                      queuedNextTurn={Boolean(
                        queuedSwitch.model || queuedSwitch.effort,
                      )}
                      sessionUsage={sessionUsage}
                      busy={agentActivity?.busy}
                      compact={compact}
                      onAttachClick={() => fileInputRef.current?.click()}
                      onSelectModel={handleSelectModel}
                      onSelectEffort={handleSelectEffort}
                      onRunSlashCommand={handleSlashCommand}
                      tools={tools}
                    />
                  ) : (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-8 shrink-0 rounded-full text-foreground-muted hover:bg-surface-hover/65 hover:text-foreground"
                      data-testid="coss-composer-attach-btn"
                      onClick={() => fileInputRef.current?.click()}
                      aria-label={
                        isZh
                          ? "添加图片或文件附件"
                          : "Attach images or files"
                      }
                      title={
                        isZh
                          ? "添加图片或文件附件"
                          : "Attach images or files"
                      }
                    >
                      <Paperclip size={15} strokeWidth={1.8} />
                    </Button>
                  )}
                  {!compact ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-8 shrink-0 rounded-full text-foreground-muted hover:bg-surface-hover/65 hover:text-foreground"
                      data-testid="composer-vault-secret-btn"
                      onClick={() => openVaultSecretDialog(null)}
                      aria-label={
                        isZh
                          ? "加密粘贴密钥到 Vault"
                          : "Save encrypted secret to Vault"
                      }
                      title={
                        isZh
                          ? "加密粘贴密钥到 Vault"
                          : "Save encrypted secret to Vault"
                      }
                    >
                      <Lock size={15} strokeWidth={1.8} />
                    </Button>
                  ) : null}
                  {place}
                  {agents.length > 0 && !compact ? (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-8 shrink-0 rounded-full text-foreground-muted hover:bg-surface-hover/65 hover:text-foreground"
                      data-testid="coss-composer-mention-btn"
                      onClick={handleInsertAtTrigger}
                      aria-label={isZh ? "提及或派活给智能体 (@)" : "Mention or dispatch agent (@)"}
                      title={isZh ? "提及或派活给智能体 (@)" : "Mention or dispatch agent (@)"}
                    >
                      <AtSign size={15} strokeWidth={1.8} />
                    </Button>
                  ) : null}
                </div>

                <div className="inline-flex shrink-0 items-center gap-1">
                  {engineSpec && !compact && !newThread ? (
                    <PrecisionComposerUsageTrigger
                      spec={engineSpec}
                      isZh={isZh}
                      selectedModel={enginePrefs.model}
                      pendingModel={pendingModel}
                      sessionUsage={sessionUsage}
                      onRunSlashCommand={handleSlashCommand}
                    />
                  ) : null}
                  {canDirectSteerNow && !compact ? (
                    <>
                      <Button
                        variant="outline"
                        size="xs"
                        className="h-7 shrink-0 rounded-full px-2.5 text-xs"
                        data-testid="coss-composer-queue-btn"
                        disabled={!canSend}
                        onClick={() => handleSubmit("default")}
                        title={
                          isZh
                            ? "加入队列，当前轮次完成后自动发送 (Enter)"
                            : "Queue for after the current turn (Enter)"
                        }
                      >
                        {isZh ? "排队" : "Queue"}
                      </Button>
                      <Button
                        variant="default"
                        size="xs"
                        className="h-7 shrink-0 gap-1 rounded-full px-3 text-xs shadow-sm disabled:opacity-40 disabled:shadow-none"
                        data-testid="coss-composer-steer-btn"
                        disabled={!canSend}
                        onClick={() => handleSubmit("steer")}
                        title={
                          isZh
                            ? "立即插队发送，不中断后台任务 (⌘/Ctrl+Enter)"
                            : "Steer immediately without cancelling background work (⌘/Ctrl+Enter)"
                        }
                      >
                        {isSending ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Zap size={12} strokeWidth={2.2} />
                        )}
                        <span>{isZh ? "插队发送" : "Steer"}</span>
                      </Button>
                    </>
                  ) : (
                    <ComposerSendButton
                      isZh={isZh}
                      sending={isSending}
                      disabled={!canSend}
                      onClick={() => handleSubmit("default")}
                      data-testid={
                        newThread
                          ? "agent-workspace-new-session"
                          : "coss-composer-send-btn"
                      }
                    />
                  )}
                </div>
              </ComposerActions>
            </ComposerField>
          </ComposerCard>

          <div
            className={cn(
              "items-center justify-between gap-2 px-1 text-xs text-foreground-muted",
              attachNotice ||
                agentActivity?.sendError ||
                uploadProgressSummary ||
                hint
                ? "flex"
                : "hidden md:flex",
            )}
          >
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
              <span
                className={cn(
                  agentActivity?.sendError && !attachNotice && "text-danger",
                  uploadProgressSummary &&
                    !attachNotice &&
                    !agentActivity?.sendError &&
                    "font-mono text-[11px] tabular-nums text-foreground-secondary",
                )}
              >
                {attachNotice ??
                  agentActivity?.sendError ??
                  uploadProgressSummary?.label ??
                  // An @agent message goes to that Agent; the line keeps its height
                  (hint && leadingDispatch && onDispatchToAgent ? "\u00a0" : hint) ??
                  ""}
              </span>
              {!attachNotice &&
              agentActivity?.sendError &&
              agentActivity.canRetrySend &&
              onRetrySend ? (
                <Button
                  variant="outline"
                  size="xs"
                  onClick={onRetrySend}
                  data-testid="coss-composer-retry-send"
                  className="shrink-0"
                >
                  {isZh ? "重试发送" : "Retry"}
                </Button>
              ) : null}
            </div>
            {canDirectSteerNow ? (
              <span
                data-testid="coss-composer-steer-hint"
                className={cn(
                  "hidden shrink-0 lg:inline [@media(pointer:coarse)]:hidden",
                  hint ? "lg:hidden @[640px]:inline" : undefined,
                )}
              >
                {isZh
                  ? "⌘/Ctrl + Enter 插队发送 · Enter 排队 · Shift + Enter 换行"
                  : "⌘/Ctrl + Enter to steer · Enter to queue · Shift + Enter for new line"}
              </span>
            ) : (
              <ComposerKeyHint
                isZh={isZh}
                className={hint ? "lg:hidden @[640px]:inline" : undefined}
              />
            )}
          </div>
        </div>
      </ComposerDock>

      <VaultSecretPasteDialog
        open={vaultDialogOpen}
        onOpenChange={(nextOpen) => {
          setVaultDialogOpen(nextOpen);
          if (!nextOpen) {
            setVaultDialogPrefill(null);
          }
        }}
        isZh={isZh}
        prefill={vaultDialogPrefill}
        onSaved={(saved, { notifyBot }) => {
          setVaultDialogPrefill(null);
          if (saved.length === 0) return;
          if (notifyBot) {
            const noticeText = formatVaultSavedNotice(saved, isZh);
            if (noticeText) {
              void onSend(noticeText);
            }
          }
          onAttachNoticeChange(
            isZh
              ? `已加密存入 ${saved.length} 项密钥到 Vault`
              : `Saved ${saved.length} encrypted secret${saved.length > 1 ? "s" : ""} to Vault`,
          );
          window.setTimeout(() => onAttachNoticeChange(null), 2600);
        }}
      />

      {/* Zoomed Attachment Preview Modal (shows full image + filename & file size) */}
      <Dialog
        open={Boolean(previewAttachment)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPreviewAttachmentId(null);
        }}
        className="max-w-xl"
      >
        {previewAttachment ? (
          <>
            <DialogHeader>
              <DialogTitle className="break-all pr-6 text-sm">
                {previewAttachment.name}
              </DialogTitle>
            </DialogHeader>
            <DialogBody className="flex flex-col items-center gap-3">
              {previewAttachment.isImage && previewAttachment.previewUrl ? (
                <img
                  src={previewAttachment.previewUrl}
                  alt={previewAttachment.name}
                  className="max-h-[65vh] w-full rounded-xl border border-border-outline bg-background object-contain"
                />
              ) : (
                <div className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-border-outline bg-background py-10 text-foreground-muted">
                  <FileText size={32} strokeWidth={1.5} />
                  <span className="break-all px-4 text-center text-sm font-medium text-foreground">
                    {previewAttachment.name}
                  </span>
                </div>
              )}
              <div className="flex w-full flex-col gap-1.5">
                <div className="flex w-full items-center justify-between gap-2 text-xs text-foreground-muted">
                  <span className="font-mono tabular-nums">
                    {previewAttachment.state === "uploading"
                      ? `${formatAttachmentSize(previewAttachment.uploadedBytes ?? 0)} / ${formatAttachmentSize(previewAttachment.size)}`
                      : formatAttachmentSize(previewAttachment.size)}
                  </span>
                  <span className="font-mono tabular-nums">
                    {previewAttachment.state === "uploading"
                      ? isZh
                        ? `正在上传 ${previewAttachment.progress ?? 0}%`
                        : `Uploading ${previewAttachment.progress ?? 0}%`
                      : previewAttachment.state === "error"
                        ? previewAttachment.error ??
                          (isZh ? "上传失败" : "Upload failed")
                        : isZh
                          ? "已就绪"
                          : "Ready"}
                  </span>
                </div>
                {previewAttachment.state === "uploading" ? (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-hover">
                    <div
                      className="h-full rounded-full bg-brand transition-[width] duration-150 ease-out"
                      style={{
                        width: `${Math.max(previewAttachment.progress ?? 0, 5)}%`,
                      }}
                    />
                  </div>
                ) : null}
              </div>
            </DialogBody>
            <DialogFooter>
              {previewAttachment.state === "error" ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void uploadOne(threadKey, previewAttachment.id, machineId)
                  }
                >
                  <RotateCcw size={13} />
                  <span>{isZh ? "重试上传" : "Retry"}</span>
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const id = previewAttachment.id;
                  setPreviewAttachmentId(null);
                  removeAttachment(id);
                }}
              >
                {isZh ? "移除附件" : "Remove"}
              </Button>
              <Button
                variant="default"
                size="sm"
                onClick={() => setPreviewAttachmentId(null)}
              >
                {isZh ? "关闭" : "Close"}
              </Button>
            </DialogFooter>
          </>
        ) : null}
      </Dialog>
    </>
  );
}
