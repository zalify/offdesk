"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  Bookmark,
  BookmarkCheck,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CornerDownLeft,
  ExternalLink,
  FlaskConical,
  Loader2,
  MessageSquareWarning,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  UserCheck,
  Wrench,
} from "lucide-react";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  MenuPopoverPopup,
  NoticeBanner,
  Popover,
  PopoverTrigger,
  SearchInput,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Spinner,
  StatusDot,
  Textarea,
  UnstyledAction,
  useConfirmDelete,
  type StatusDotTone,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import type { EmbedSequencedEvent } from "@/lib/embedChatApi";
import {
  createDebugSession,
  deleteDebugSavedPrompt,
  listDebugCustomers,
  loadDebugSavedPrompts,
  saveDebugPrompt,
  sendDebugCorrection,
  sendDebugMessage,
  streamDebugEvents,
  type CreateDebugSessionInput,
  type DebugCustomerSummary,
  type DebugSavedPrompt,
  type DebugScenario,
  type DebugSessionInfo,
  type DebugSessionMode,
  type SendDebugCorrectionResponse,
} from "@/lib/embedOpsDebugApi";
import { summarizeEmbedToolSteps } from "@/lib/embedToolProgress";
import {
  buildEmbedChatItems,
  type EmbedToolStep,
} from "@/lib/embedTranscript";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";

export interface PrecisionOpsDebugBotOption {
  id: string;
  name: string;
  handle?: string | null;
  role?: string | null;
  spaceId?: string | null;
}

export interface DebugTurn {
  id: string;
  question: string;
  thoughts: string[];
  toolSteps: EmbedToolStep[];
  assistantReply: string;
  errors: string[];
  toolSummary?: string;
}

export interface DebugCorrectionStatus {
  messageId: string;
  botId: string;
  botName: string;
  botHandle: string;
  delivered: boolean;
  correction: string;
  sentAt: number;
}

export interface PrecisionOpsDebugInitialState {
  mode?: DebugSessionMode;
  scenario?: DebugScenario;
  customerId?: string;
  customerName?: string | null;
  threadId?: string | null;
  channel?: string | null;
  customers?: DebugCustomerSummary[];
  session?: DebugSessionInfo | null;
  events?: EmbedSequencedEvent[];
  savedPrompts?: DebugSavedPrompt[];
  correctionByTurnId?: Record<string, DebugCorrectionStatus>;
  savedTurnIds?: string[];
  defaultToolsOpen?: boolean;
}

export interface PrecisionOpsDebugTabProps {
  spaceId: string | null;
  spaceName: string;
  bots: readonly PrecisionOpsDebugBotOption[];
  isZh?: boolean;
  onOpenBotChat?: (botId: string) => void;
  /** Hand off the active bot + recent debug turns to @botfather for structured tuning. */
  onHandoffToBotFather?: (opts: { botId: string; handoffContext: string[] }) => void;
  initialState?: PrecisionOpsDebugInitialState;
  /** When embedded inside an Agent's own Settings page: hide the redundant Bot selector and only show customer-replay mode if customer sessions actually exist. */
  lockedBot?: boolean;
  className?: string;
}

export function pickDefaultDebugBotId(
  bots: readonly PrecisionOpsDebugBotOption[],
): string {
  if (bots.length === 0) return "";
  const preferred = bots.find((bot) => {
    const hay = `${bot.name} ${bot.handle ?? ""} ${bot.role ?? ""}`.toLowerCase();
    return (
      hay.includes("业务回复") ||
      hay.includes("销售") ||
      hay.includes("客服") ||
      hay.includes("跟单") ||
      hay.includes("embed") ||
      hay.includes("sales") ||
      hay.includes("reply")
    );
  });
  return preferred?.id ?? bots[0].id;
}

export function mergeDebugEvents(
  existing: readonly EmbedSequencedEvent[],
  incoming: readonly EmbedSequencedEvent[],
): EmbedSequencedEvent[] {
  if (incoming.length === 0) return [...existing];
  const bySeq = new Map<number, EmbedSequencedEvent>();
  for (const item of existing) {
    bySeq.set(item.seq, item);
  }
  for (const item of incoming) {
    bySeq.set(item.seq, item);
  }
  return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
}

export function formatDebugToolSummary(
  steps: readonly EmbedToolStep[],
): string | undefined {
  if (steps.length === 0) return undefined;
  const lines = steps.map((step) => {
    const snippet = step.content
      ? step.content.replace(/\s+/g, " ").trim().slice(0, 120)
      : "";
    return snippet
      ? `[${step.status}] ${step.title} => ${snippet}`
      : `[${step.status}] ${step.title}`;
  });
  const joined = lines.join("\n");
  return joined.length <= 800 ? joined : `${joined.slice(0, 797)}...`;
}

export function buildDebugTurns(
  events: readonly EmbedSequencedEvent[],
): DebugTurn[] {
  const items = buildEmbedChatItems(events);
  const turns: DebugTurn[] = [];
  let current: DebugTurn | null = null;

  const ensureTurn = (fallbackId: string): DebugTurn => {
    if (!current) {
      current = {
        id: fallbackId,
        question: "",
        thoughts: [],
        toolSteps: [],
        assistantReply: "",
        errors: [],
      };
      turns.push(current);
    }
    return current;
  };

  for (const item of items) {
    if (item.kind === "user") {
      current = {
        id: item.id,
        question: item.text,
        thoughts: [],
        toolSteps: [],
        assistantReply: "",
        errors: [],
      };
      turns.push(current);
      continue;
    }

    const turn = ensureTurn(`turn-${item.id}`);
    if (item.kind === "thought") {
      turn.thoughts.push(item.text);
    } else if (item.kind === "tools") {
      turn.toolSteps.push(...item.steps);
    } else if (item.kind === "assistant") {
      turn.assistantReply = turn.assistantReply
        ? `${turn.assistantReply}\n\n${item.text}`
        : item.text;
    } else if (item.kind === "error") {
      turn.errors.push(item.message);
    }
  }

  for (const turn of turns) {
    turn.toolSummary = formatDebugToolSummary(turn.toolSteps);
  }

  return turns;
}

export function buildDebugContextSignature(input: {
  botId: string;
  mode: DebugSessionMode;
  scenario?: DebugScenario;
  customerId?: string;
  threadId?: string | null;
  channel?: string | null;
}): string {
  if (input.mode === "customer") {
    return JSON.stringify({
      b: input.botId.trim(),
      m: "customer",
      c: (input.customerId ?? "").trim(),
      t: (input.threadId ?? "").trim(),
      ch: (input.channel ?? "").trim(),
    });
  }
  return JSON.stringify({
    b: input.botId.trim(),
    m: "synthetic",
    br: (input.scenario?.brand ?? "").trim(),
    co: (input.scenario?.country ?? "").trim(),
    st: (input.scenario?.stage ?? "").trim(),
    no: (input.scenario?.notes ?? "").trim(),
  });
}

export function formatSavedPromptContextSummary(
  prompt: DebugSavedPrompt,
  isZh: boolean,
): string {
  if (prompt.mode === "customer") {
    const target = prompt.customerName?.trim()
      ? `${prompt.customerName.trim()} (${prompt.customerId ?? ""})`
      : prompt.customerId?.trim() || (isZh ? "真实客户" : "Customer");
    return isZh ? `真实客户 · ${target}` : `Customer · ${target}`;
  }
  const parts = [
    prompt.scenario?.brand,
    prompt.scenario?.country,
    prompt.scenario?.stage,
  ].filter((v): v is string => Boolean(v && v.trim()));
  if (parts.length === 0) {
    return isZh ? "模拟场景 · 默认" : "Synthetic · Default";
  }
  return isZh ? `模拟 · ${parts.join(" / ")}` : `Synthetic · ${parts.join(" / ")}`;
}

function formatShortTime(ts: number | null | undefined, isZh: boolean): string {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return isZh ? "暂无" : "—";
  const ms = ts < 1_000_000_000_000 ? ts * 1000 : ts;
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return isZh ? "刚刚" : "Now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return isZh ? `${diffMin}m前` : `${diffMin}m`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return isZh ? `${diffHour}h前` : `${diffHour}h`;
  const diffDay = Math.floor(diffHour / 24);
  return isZh ? `${diffDay}天前` : `${diffDay}d`;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim() ? err.message : fallback;
}

export interface DebugToolDiagnosticsCardProps {
  steps: readonly EmbedToolStep[];
  isZh: boolean;
  defaultOpen?: boolean;
}

export const DebugToolDiagnosticsCard = React.memo(
  function DebugToolDiagnosticsCard({
    steps,
    isZh,
    defaultOpen = false,
  }: DebugToolDiagnosticsCardProps) {
    const [open, setOpen] = useState(defaultOpen);
    const summary = useMemo(() => summarizeEmbedToolSteps(steps), [steps]);

    if (steps.length === 0) return null;

    return (
      <div
        data-testid="ops-debug-tool-diagnostics"
        data-state={summary.state}
        className="rounded-lg border border-border-outline bg-background-secondary/70"
      >
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => setOpen((prev) => !prev)}
          aria-expanded={open}
          data-testid="ops-debug-tool-diagnostics-toggle"
          className="h-8 w-full justify-start gap-2 rounded-lg px-2.5 text-xs font-medium text-foreground-secondary hover:text-foreground"
        >
          {summary.state === "running" ? (
            <Spinner className="size-3 shrink-0 text-brand" />
          ) : summary.state === "failed" ? (
            <AlertCircle className="size-3.5 shrink-0 text-danger" />
          ) : (
            <Wrench className="size-3.5 shrink-0 text-brand" />
          )}
          <span className="min-w-0 flex-1 truncate text-left">
            {summary.headline}
          </span>
          <Badge variant="neutral" size="sm" className="shrink-0 font-mono">
            {isZh
              ? `诊断 · ${steps.length} 步`
              : `Diag · ${steps.length}`}
          </Badge>
          {open ? (
            <ChevronDown className="size-3.5 shrink-0 text-foreground-muted" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-foreground-muted" />
          )}
        </Button>

        {open ? (
          <div
            data-testid="ops-debug-tool-diagnostics-body"
            className="flex flex-col gap-2 border-t border-border-outline px-3 py-2.5"
          >
            {steps.map((step, idx) => {
              const semantic = summary.steps[idx];
              const tone: StatusDotTone =
                semantic?.state === "failed"
                  ? "err"
                  : semantic?.state === "running"
                    ? "run"
                    : "ok";
              return (
                <div
                  key={`${step.toolCallId}-${idx}`}
                  data-testid="ops-debug-tool-step"
                  className="flex flex-col gap-1 rounded-md border border-border-outline/80 bg-surface px-2.5 py-2"
                >
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <StatusDot tone={tone} size="sm" />
                    <span className="font-medium text-foreground">
                      {semantic?.label ?? step.title}
                    </span>
                    <Badge variant="neutral" size="sm" className="font-mono text-[10px]">
                      {step.status}
                    </Badge>
                    {step.kind ? (
                      <span className="font-mono text-[10.5px] text-foreground-muted">
                        {step.kind}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-start gap-1.5 font-mono text-[11px] break-all text-foreground-secondary">
                    <Terminal className="mt-0.5 size-3 shrink-0 text-foreground-muted" />
                    <span>{step.title}</span>
                  </div>
                  {step.content ? (
                    <pre className="m-0 max-h-44 overflow-auto rounded bg-background-secondary/80 px-2 py-1.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-foreground-muted">
                      {step.content}
                    </pre>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    );
  },
);

function DebugThoughtCard({
  thoughts,
  isZh,
}: {
  thoughts: readonly string[];
  isZh: boolean;
}) {
  const [open, setOpen] = useState(false);
  const text = thoughts.join("").trim();
  if (!text) return null;

  return (
    <div className="rounded-lg border border-border-outline/80 bg-background/60">
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="h-7 w-full justify-start gap-1.5 rounded-lg px-2.5 text-[11.5px] text-foreground-muted hover:text-foreground"
      >
        <Brain className="size-3 shrink-0" />
        <span className="flex-1 text-left">
          {isZh ? "思考过程" : "Reasoning"}
        </span>
        {open ? (
          <ChevronDown className="size-3 shrink-0" />
        ) : (
          <ChevronRight className="size-3 shrink-0" />
        )}
      </Button>
      {open ? (
        <div className="border-t border-border-outline/80 px-3 py-2 font-mono text-[11px] whitespace-pre-wrap break-words text-foreground-muted">
          {text}
        </div>
      ) : null}
    </div>
  );
}

export function PrecisionOpsDebugTab({
  spaceId,
  spaceName,
  bots,
  isZh = true,
  onOpenBotChat,
  onHandoffToBotFather,
  initialState,
  lockedBot = false,
  className,
}: PrecisionOpsDebugTabProps): React.ReactElement {
  const defaultBotId = useMemo(() => pickDefaultDebugBotId(bots), [bots]);
  const [selectedBotId, setSelectedBotId] = useState<string>(
    initialState?.session?.botId ?? defaultBotId,
  );

  useEffect(() => {
    if (!selectedBotId && defaultBotId) {
      setSelectedBotId(defaultBotId);
    } else if (
      selectedBotId &&
      bots.length > 0 &&
      !bots.some((b) => b.id === selectedBotId)
    ) {
      setSelectedBotId(defaultBotId);
    }
  }, [bots, defaultBotId, selectedBotId]);

  const activeBot = useMemo(
    () => bots.find((b) => b.id === selectedBotId) ?? bots[0] ?? null,
    [bots, selectedBotId],
  );

  // Mode & scenario / customer state
  const [mode, setMode] = useState<DebugSessionMode>(
    initialState?.mode ?? "synthetic",
  );
  const [brand, setBrand] = useState<string>(
    initialState?.scenario?.brand ?? "",
  );
  const [country, setCountry] = useState<string>(
    initialState?.scenario?.country ?? "",
  );
  const [stage, setStage] = useState<string>(
    initialState?.scenario?.stage ?? "",
  );
  const [scenarioNotes, setScenarioNotes] = useState<string>(
    initialState?.scenario?.notes ?? "",
  );

  // Real customer (read-only) state
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerId, setCustomerId] = useState(initialState?.customerId ?? "");
  const [customerName, setCustomerName] = useState<string | null>(
    initialState?.customerName ?? null,
  );
  const [threadId, setThreadId] = useState(initialState?.threadId ?? "");
  const [channel, setChannel] = useState<string | null>(
    initialState?.channel ?? null,
  );

  // Sandbox session & streaming events state
  const [session, setSession] = useState<DebugSessionInfo | null>(
    initialState?.session ?? null,
  );
  const [sessionContextSig, setSessionContextSig] = useState<string | null>(
    initialState?.session
      ? buildDebugContextSignature({
          botId: initialState.session.botId,
          mode: initialState.session.mode,
          scenario: initialState.scenario,
          customerId: initialState.session.customerId,
          threadId: initialState.session.threadId,
          channel: initialState.session.channel,
        })
      : null,
  );
  const [events, setEvents] = useState<EmbedSequencedEvent[]>(
    initialState?.events ?? [],
  );
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);
  const [isStreaming, setIsStreaming] = useState(false);
  const [sessionNotice, setSessionNotice] = useState<{
    tone: "brand" | "success" | "danger";
    title: string;
    description?: string;
  } | null>(null);

  // Composer state
  const [composerText, setComposerText] = useState("");
  const [isComposing, setIsComposing] = useState(false);

  // Saved prompts library (persisted in localStorage per spaceId/botId)
  const promptScope = useMemo(
    () => ({ spaceId, botId: activeBot?.id ?? null }),
    [activeBot?.id, spaceId],
  );
  const [savedPrompts, setSavedPrompts] = useState<DebugSavedPrompt[]>(() =>
    initialState?.savedPrompts !== undefined
      ? initialState.savedPrompts
      : loadDebugSavedPrompts({ spaceId, botId: selectedBotId || null }),
  );
  const [savedPromptsOpen, setSavedPromptsOpen] = useState(false);
  const [savedTurnIds, setSavedTurnIds] = useState<Record<string, boolean>>(
    () => {
      const map: Record<string, boolean> = {};
      for (const id of initialState?.savedTurnIds ?? []) {
        map[id] = true;
      }
      return map;
    },
  );

  useEffect(() => {
    if (initialState?.savedPrompts !== undefined) return;
    setSavedPrompts(loadDebugSavedPrompts(promptScope));
  }, [initialState?.savedPrompts, promptScope]);

  // Correction modal state
  const [correctingTurn, setCorrectingTurn] = useState<DebugTurn | null>(null);
  const [correctionDraft, setCorrectionDraft] = useState("");
  const [submittingCorrection, setSubmittingCorrection] = useState(false);
  const [correctionByTurnId, setCorrectionByTurnId] = useState<
    Record<string, DebugCorrectionStatus>
  >(initialState?.correctionByTurnId ?? {});

  // Refs for cleanup and autoscroll
  const stopStreamRef = useRef<(() => void) | null>(null);
  const streamEndRef = useRef<HTMLDivElement | null>(null);
  const isMountedRef = useRef(true);

  const stopActiveStream = useCallback(() => {
    if (stopStreamRef.current) {
      stopStreamRef.current();
      stopStreamRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopActiveStream();
    };
  }, [stopActiveStream]);

  // Customer picker query (only when in real customer mode)
  const customersQuery = useQuery<{ customers: DebugCustomerSummary[] }>(
    {
      queryKey: odkQueryKeys.embedOpsDebugCustomers(
        spaceId,
        activeBot?.id ?? null,
        customerSearch.trim(),
      ),
      enabled: mode === "customer",
      initialData: initialState?.customers
        ? { customers: initialState.customers }
        : undefined,
      queryFn: ({ signal }) =>
        listDebugCustomers(
          {
            spaceId,
            botId: activeBot?.id ?? undefined,
            q: customerSearch.trim() || undefined,
            limit: 20,
          },
          signal,
        ),
    },
    odkQueryClient,
  );

  const currentScenario = useMemo<DebugScenario>(
    () => ({
      brand: brand.trim() || undefined,
      country: country.trim() || undefined,
      stage: stage.trim() || undefined,
      notes: scenarioNotes.trim() || undefined,
    }),
    [brand, country, scenarioNotes, stage],
  );

  const currentContextSig = useMemo(
    () =>
      buildDebugContextSignature({
        botId: activeBot?.id ?? "",
        mode,
        scenario: currentScenario,
        customerId,
        threadId,
        channel,
      }),
    [activeBot?.id, channel, currentScenario, customerId, mode, threadId],
  );

  const turns = useMemo(() => buildDebugTurns(events), [events]);

  useEffect(() => {
    streamEndRef.current?.scrollIntoView?.({ behavior: "smooth" });
  }, [turns.length, pendingUserText, isStreaming]);

  const botSelectItems = useMemo(() => {
    const map: Record<string, string> = {};
    for (const bot of bots) {
      map[bot.id] = bot.handle ? `${bot.name} (@${bot.handle})` : bot.name;
    }
    return map;
  }, [bots]);

  const attachStream = useCallback(
    (targetSessionId: string, afterSeq: number) => {
      stopActiveStream();
      stopStreamRef.current = streamDebugEvents(
        targetSessionId,
        {
          onEvent: (item) => {
            if (!isMountedRef.current) return;
            setEvents((prev) => mergeDebugEvents(prev, [item]));
            if (item.event.type === "user_message") {
              setPendingUserText(null);
            }
            if (
              item.event.type === "turn_ended" ||
              item.event.type === "error"
            ) {
              setIsStreaming(false);
              setPendingUserText(null);
            }
          },
          onStatus: (status) => {
            if (!isMountedRef.current) return;
            const norm = status.toLowerCase();
            if (norm === "idle" || norm === "completed" || norm === "error") {
              setIsStreaming(false);
            }
          },
          onError: (err) => {
            if (!isMountedRef.current) return;
            setSessionNotice({
              tone: "danger",
              title: isZh ? "调试事件流异常" : "Debug event stream error",
              description: err.message,
            });
          },
        },
        { afterSeq, reconnect: true },
      );
    },
    [isZh, stopActiveStream],
  );

  const buildSessionPayload = useCallback(
    (override?: {
      botId?: string;
      mode?: DebugSessionMode;
      scenario?: DebugScenario;
      customerId?: string;
      customerName?: string | null;
      threadId?: string | null;
      channel?: string | null;
    }): CreateDebugSessionInput => {
      const targetBotId = override?.botId ?? activeBot?.id ?? "";
      const targetMode = override?.mode ?? mode;
      if (targetMode === "customer") {
        const cid = (override?.customerId ?? customerId).trim();
        const cname =
          override?.customerName !== undefined
            ? override.customerName
            : customerName;
        const tid = (override?.threadId ?? threadId).trim();
        const ch =
          override?.channel !== undefined ? override.channel : channel;
        return {
          botId: targetBotId,
          mode: "customer",
          customerId: cid,
          ...(cname ? { customerName: cname } : {}),
          ...(tid ? { threadId: tid } : {}),
          ...(ch ? { channel: ch } : {}),
        };
      }
      const scen = override?.scenario ?? currentScenario;
      return {
        botId: targetBotId,
        mode: "synthetic",
        scenario: scen,
      };
    },
    [activeBot?.id, channel, currentScenario, customerId, customerName, mode, threadId],
  );

  const handleResetSandbox = useCallback(() => {
    stopActiveStream();
    setSession(null);
    setSessionContextSig(null);
    setEvents([]);
    setPendingUserText(null);
    setIsStreaming(false);
    setCorrectionByTurnId({});
    setSavedTurnIds({});
    setSessionNotice({
      tone: "brand",
      title: isZh
        ? "已重置为全新干净沙盒，下一条提问将自动创建隔离会话。"
        : "Reset to a fresh sandbox. Next question starts a clean isolated session.",
    });
  }, [isZh, stopActiveStream]);

  const executeQuestion = useCallback(
    async (
      rawQuestion: string,
      opts?: {
        forceFreshSandbox?: boolean;
        overrideContext?: {
          botId?: string;
          mode?: DebugSessionMode;
          scenario?: DebugScenario;
          customerId?: string;
          customerName?: string | null;
          threadId?: string | null;
          channel?: string | null;
        };
      },
    ) => {
      const text = rawQuestion.trim();
      if (!text) return;

      const payload = buildSessionPayload(opts?.overrideContext);
      if (!payload.botId) {
        setSessionNotice({
          tone: "danger",
          title: isZh ? "请先选择目标 Bot" : "Please select a target Bot first",
        });
        return;
      }
      if (payload.mode === "customer" && !payload.customerId?.trim()) {
        setSessionNotice({
          tone: "danger",
          title: isZh
            ? "真实客户模式请先选择客户或填写 customerId"
            : "Select a customer or enter customerId for read-only customer mode",
        });
        return;
      }

      const desiredSig = buildDebugContextSignature({
        botId: payload.botId,
        mode: payload.mode,
        scenario: payload.scenario,
        customerId: payload.customerId,
        threadId: payload.threadId,
        channel: payload.channel,
      });

      const needsNewSession =
        Boolean(opts?.forceFreshSandbox) ||
        !session ||
        sessionContextSig !== desiredSig;

      setSessionNotice(null);
      setIsStreaming(true);
      setPendingUserText(text);

      try {
        let activeSession = session;
        if (needsNewSession || !activeSession) {
          stopActiveStream();
          setEvents([]);
          setCorrectionByTurnId({});
          setSavedTurnIds({});
          activeSession = await createDebugSession(payload);
          if (!isMountedRef.current) return;
          setSession(activeSession);
          setSessionContextSig(desiredSig);
          attachStream(activeSession.sessionId, activeSession.lastSeq ?? 0);
        } else if (!stopStreamRef.current) {
          const maxSeq = events.reduce(
            (max, e) => Math.max(max, e.seq),
            activeSession.lastSeq ?? 0,
          );
          attachStream(activeSession.sessionId, maxSeq);
        }

        await sendDebugMessage(activeSession.sessionId, text);
      } catch (err) {
        if (!isMountedRef.current) return;
        setIsStreaming(false);
        setPendingUserText(null);
        setSessionNotice({
          tone: "danger",
          title: errorMessage(
            err,
            isZh ? "发送调试消息失败" : "Failed to send debug message",
          ),
        });
      }
    },
    [
      attachStream,
      buildSessionPayload,
      events,
      isZh,
      session,
      sessionContextSig,
      stopActiveStream,
    ],
  );

  const handleSendComposer = useCallback(() => {
    const trimmed = composerText.trim();
    if (!trimmed || isStreaming) return;
    setComposerText("");
    void executeQuestion(trimmed);
  }, [composerText, executeQuestion, isStreaming]);

  const handleRerunTurn = useCallback(
    (turn: DebugTurn) => {
      if (!turn.question.trim() || isStreaming) return;
      void executeQuestion(turn.question, { forceFreshSandbox: true });
    },
    [executeQuestion, isStreaming],
  );

  const handleSaveTurnPrompt = useCallback(
    (turn: DebugTurn) => {
      if (!turn.question.trim()) return;
      const { items } = saveDebugPrompt(promptScope, {
        question: turn.question,
        mode,
        scenario: mode === "synthetic" ? currentScenario : undefined,
        customerId: mode === "customer" ? customerId.trim() : undefined,
        customerName: mode === "customer" ? customerName : undefined,
        threadId: mode === "customer" ? threadId.trim() || null : undefined,
        channel: mode === "customer" ? channel : undefined,
      });
      setSavedPrompts(items);
      setSavedTurnIds((prev) => ({ ...prev, [turn.id]: true }));
      setSessionNotice({
        tone: "success",
        title: isZh ? "已存为常用考题" : "Saved to favorite prompts",
      });
    },
    [
      channel,
      currentScenario,
      customerId,
      customerName,
      isZh,
      mode,
      promptScope,
      threadId,
    ],
  );

  const handleApplySavedPrompt = useCallback(
    (prompt: DebugSavedPrompt, autoRun: boolean) => {
      setMode(prompt.mode);
      if (prompt.mode === "synthetic") {
        setBrand(prompt.scenario?.brand ?? "");
        setCountry(prompt.scenario?.country ?? "");
        setStage(prompt.scenario?.stage ?? "");
        setScenarioNotes(prompt.scenario?.notes ?? "");
      } else {
        setCustomerId(prompt.customerId ?? "");
        setCustomerName(prompt.customerName ?? null);
        setThreadId(prompt.threadId ?? "");
        setChannel(prompt.channel ?? null);
      }
      setSavedPromptsOpen(false);
      if (autoRun && !isStreaming) {
        setComposerText("");
        void executeQuestion(prompt.question, {
          forceFreshSandbox: true,
          overrideContext: {
            mode: prompt.mode,
            scenario: prompt.scenario,
            customerId: prompt.customerId,
            customerName: prompt.customerName,
            threadId: prompt.threadId,
            channel: prompt.channel,
          },
        });
      } else {
        setComposerText(prompt.question);
      }
    },
    [executeQuestion, isStreaming],
  );

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const handleDeleteSavedPrompt = useCallback(
    (promptId: string) => {
      const next = deleteDebugSavedPrompt(promptScope, promptId);
      setSavedPrompts(next);
    },
    [promptScope],
  );

  const openCorrectionDialog = useCallback((turn: DebugTurn) => {
    setCorrectingTurn(turn);
    setCorrectionDraft("");
  }, []);

  const handleSubmitCorrection = useCallback(async () => {
    if (!correctingTurn || !correctionDraft.trim() || submittingCorrection) {
      return;
    }
    const targetSessionId = session?.sessionId;
    if (!targetSessionId) {
      setSessionNotice({
        tone: "danger",
        title: isZh
          ? "当前没有活跃的调试会话，无法提交纠偏。"
          : "No active debug session to submit correction.",
      });
      return;
    }

    setSubmittingCorrection(true);
    setSessionNotice(null);
    try {
      const res: SendDebugCorrectionResponse = await sendDebugCorrection(
        targetSessionId,
        {
          question: correctingTurn.question,
          assistantReply: correctingTurn.assistantReply,
          toolSummary: correctingTurn.toolSummary,
          correction: correctionDraft.trim(),
        },
      );
      if (!isMountedRef.current) return;
      setCorrectionByTurnId((prev) => ({
        ...prev,
        [correctingTurn.id]: {
          messageId: res.messageId,
          botId: res.botId,
          botName: res.botName,
          botHandle: res.botHandle,
          delivered: res.delivered,
          correction: correctionDraft.trim(),
          sentAt: Date.now(),
        },
      }));
      setCorrectingTurn(null);
      setCorrectionDraft("");
    } catch (err) {
      if (!isMountedRef.current) return;
      setSessionNotice({
        tone: "danger",
        title: errorMessage(
          err,
          isZh ? "发送纠偏指令失败" : "Failed to send correction",
        ),
      });
    } finally {
      if (isMountedRef.current) setSubmittingCorrection(false);
    }
  }, [correctingTurn, correctionDraft, isZh, session?.sessionId, submittingCorrection]);

  const handleSelectCustomer = (customer: DebugCustomerSummary) => {
    setCustomerId(customer.customerId);
    setCustomerName(customer.customerName ?? null);
    setThreadId(customer.threadId ?? "");
    setChannel(customer.channel ?? null);
  };

  const contextChangedSinceSession =
    Boolean(session) && sessionContextSig !== currentContextSig;
  const customers = customersQuery.data?.customers ?? [];
  const showCustomerModeToggle = !lockedBot || customers.length > 0 || mode === "customer";
  const activeBotLabel = activeBot?.name || session?.botName || (isZh ? "目标 Bot" : "Bot");

  const collectHandoffContext = useCallback(
    (focusTurn?: DebugTurn): string[] => {
      const selectedTurns = focusTurn ? [focusTurn] : turns.slice(-3);
      return selectedTurns
        .map((turn) => {
          const parts: string[] = [];
          if (turn.question.trim()) parts.push(`Q: ${turn.question.trim()}`);
          if (turn.toolSummary?.trim()) parts.push(`Tools: ${turn.toolSummary.trim()}`);
          if (turn.assistantReply.trim()) parts.push(`A: ${turn.assistantReply.trim()}`);
          if (turn.errors.length > 0) parts.push(`Errors: ${turn.errors.join("; ")}`);
          return parts.join("\n");
        })
        .filter(Boolean);
    },
    [turns],
  );

  return (
    <div
      data-testid="ops-debug-console"
      className={cn(
        "flex min-h-0 flex-1 flex-col gap-3",
        className,
      )}
    >
      {/* ── Prominent Read-Only Safety Pill Bar ── */}
      <NoticeBanner
        data-testid="ops-debug-safety-banner"
        role="status"
        tone="success"
        className={cn(
          mode === "customer"
            ? "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-200"
            : "border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
        )}
        icon={<ShieldCheck className="size-4 shrink-0" />}
        title={
          showCustomerModeToggle
            ? isZh
              ? "只读试考 · 仅本人可见 · 不写入客户记忆 · 不外发任何客户消息"
              : "Read-Only Sandbox · Private to You · No Customer Memory Writes · Zero Outbound Messages"
            : isZh
              ? "只读试考沙盒 · 仅本人可见 · 不写入记忆 · 不外发消息"
              : "Read-Only Sandbox · Private to You · No Memory Writes · Zero Outbound Messages"
        }
        actions={
          session ? (
            <Badge
              variant="neutral"
              size="sm"
              className="font-mono text-[10.5px]"
            >
              {isZh ? "沙盒" : "Sandbox"} #{session.sessionId.slice(0, 8)}
            </Badge>
          ) : undefined
        }
      />

      {/* ── Top Control Bar: Bot Picker, Mode Toggle, Saved Prompts, Reset ── */}
      <CardFrame>
        <CardPanel className="flex flex-col gap-3 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Left: Target Bot Picker + Mode Switcher */}
            <div className="flex flex-wrap items-center gap-2">
              {lockedBot ? null : bots.length > 0 ? (
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-medium text-foreground-muted">
                    {isZh ? "试考 Bot" : "Target Bot"}
                  </span>
                  <Select
                    items={botSelectItems}
                    value={activeBot?.id ?? ""}
                    onValueChange={(val) => {
                      if (!val) return;
                      setSelectedBotId(val);
                    }}
                  >
                    <SelectTrigger
                      size="sm"
                      data-testid="ops-debug-bot-select"
                      className="min-w-[160px]"
                    >
                      <SelectValue placeholder={isZh ? "选择 Bot" : "Select Bot"}>
                        {activeBot
                          ? botSelectItems[activeBot.id]
                          : isZh
                            ? "选择 Bot"
                            : "Select Bot"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      {bots.map((bot) => (
                        <SelectItem key={bot.id} value={bot.id}>
                          {botSelectItems[bot.id]}
                        </SelectItem>
                      ))}
                    </SelectPopup>
                  </Select>
                </div>
              ) : (
                <Badge variant="warning" size="sm">
                  {isZh
                    ? `当前 ${spaceName} 暂无可调试 Bot`
                    : `No Bots available in ${spaceName}`}
                </Badge>
              )}

              {showCustomerModeToggle ? (
                <SegmentedControl
                  size="sm"
                  aria-label={isZh ? "调试上下文模式" : "Debug context mode"}
                  data-testid="ops-debug-mode-toggle"
                >
                  <SegmentedControlItem
                    aria-pressed={mode === "synthetic"}
                    data-checked={mode === "synthetic" ? "" : undefined}
                    onClick={() => setMode("synthetic")}
                    data-testid="ops-debug-mode-synthetic"
                    className="text-xs"
                  >
                    <Sparkles className="size-3.5" />
                    <span>{isZh ? "模拟场景" : "Synthetic"}</span>
                  </SegmentedControlItem>
                  <SegmentedControlItem
                    aria-pressed={mode === "customer"}
                    data-checked={mode === "customer" ? "" : undefined}
                    onClick={() => setMode("customer")}
                    data-testid="ops-debug-mode-customer"
                    className="text-xs"
                  >
                    <UserCheck className="size-3.5" />
                    <span>{isZh ? "真实客户（只读）" : "Real Customer (RO)"}</span>
                  </SegmentedControlItem>
                </SegmentedControl>
              ) : null}
            </div>

            {/* Right: 常用考题 Popover + 交给 @botfather 调优 + 新开干净沙盒 */}
            <div className="flex flex-wrap items-center gap-1.5">
              {onHandoffToBotFather && (session?.botId || activeBot?.id) ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  data-testid="ops-debug-handoff-botfather-btn"
                  onClick={() => {
                    const targetBotId = session?.botId || activeBot?.id;
                    if (!targetBotId) return;
                    onHandoffToBotFather({
                      botId: targetBotId,
                      handoffContext: collectHandoffContext(),
                    });
                  }}
                  className="gap-1.5"
                >
                  <Wrench className="size-3.5 text-brand" />
                  <span>{isZh ? "交给 @botfather 调优" : "Tune in @botfather"}</span>
                </Button>
              ) : null}
              <Popover
                open={savedPromptsOpen}
                onOpenChange={setSavedPromptsOpen}
              >
                <PopoverTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      data-testid="ops-debug-saved-prompts-trigger"
                      className="gap-1.5"
                    />
                  }
                >
                  <Bookmark className="size-3.5 text-brand" />
                  <span>
                    {isZh ? "常用考题" : "Saved Prompts"}
                    {savedPrompts.length > 0 ? ` (${savedPrompts.length})` : ""}
                  </span>
                  <ChevronDown className="size-3 opacity-70" />
                </PopoverTrigger>
                <MenuPopoverPopup
                  align="end"
                  className="w-[340px] max-w-[90vw]"
                  data-testid="ops-debug-saved-prompts-popover"
                >
                  <div className="flex items-center justify-between border-b border-border-outline px-2.5 py-2">
                    <span className="text-xs font-semibold text-foreground">
                      {isZh ? "常用考题库" : "Saved Test Prompts"}
                    </span>
                    <span className="text-[11px] text-foreground-muted">
                      {isZh ? "点击即还原上下文并试考" : "Click to restore & run"}
                    </span>
                  </div>
                  {savedPrompts.length === 0 ? (
                    <div className="px-3 py-5 text-center text-xs text-foreground-muted">
                      {isZh
                        ? "暂无收藏考题。在任意 AI 回复下方点击「存为常用考题」即可加入。"
                        : "No saved prompts yet. Click Save Prompt under any reply."}
                    </div>
                  ) : (
                    <div className="flex max-h-72 flex-col gap-1 overflow-y-auto p-1">
                      {savedPrompts.map((prompt) => (
                        <div
                          key={prompt.id}
                          data-testid={`ops-debug-saved-prompt-item-${prompt.id}`}
                          className="group flex items-start gap-1.5 rounded-md p-1.5 hover:bg-accent"
                        >
                          <UnstyledAction
                            onClick={() => handleApplySavedPrompt(prompt, true)}
                            className="flex min-w-0 flex-1 flex-col gap-0.5 text-left"
                          >
                            <span className="truncate text-xs font-medium text-foreground">
                              {prompt.label}
                            </span>
                            <span className="line-clamp-2 text-[11px] text-foreground-secondary">
                              {prompt.question}
                            </span>
                            <span className="text-[10.5px] text-foreground-muted">
                              {formatSavedPromptContextSummary(prompt, isZh)}
                            </span>
                          </UnstyledAction>
                          <IconButton
                            variant="ghost"
                            size="icon-xs"
                            aria-label={isZh ? "删除收藏考题" : "Delete saved prompt"}
                            data-testid={`ops-debug-delete-prompt-${prompt.id}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              confirmDelete({
                                title: isZh ? `删除「${prompt.label}」？` : `Delete “${prompt.label}”?`,
                                onDelete: () => handleDeleteSavedPrompt(prompt.id),
                              });
                            }}
                            className="shrink-0 text-foreground-muted hover:text-danger"
                          >
                            <Trash2 className="size-3.5" />
                          </IconButton>
                        </div>
                      ))}
                    </div>
                  )}
                </MenuPopoverPopup>
              </Popover>

              <Button
                type="button"
                variant="outline"
                size="xs"
                onClick={handleResetSandbox}
                data-testid="ops-debug-reset-btn"
                className="gap-1"
              >
                <RotateCcw className="size-3" />
                <span>{isZh ? "新开干净沙盒" : "New Clean Sandbox"}</span>
              </Button>
            </div>
          </div>

          {/* ── Mode-specific Context Bar ── */}
          {mode === "synthetic" ? (
            <div
              data-testid="ops-debug-synthetic-bar"
              className="flex flex-col gap-2 border-t border-border-outline/70 pt-2.5"
            >
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <Input
                  size="sm"
                  value={brand}
                  onChange={(e) => setBrand(e.target.value)}
                  placeholder={
                    isZh
                      ? "品牌 / 产品线（可选）"
                      : "Brand / Product (optional)"
                  }
                  aria-label={isZh ? "品牌或产品线" : "Brand or product"}
                  data-testid="ops-debug-scenario-brand"
                />
                <Input
                  size="sm"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder={
                    isZh
                      ? "地区 / 语言（可选，如 US / EU）"
                      : "Region / Locale (optional, e.g. US / EU)"
                  }
                  aria-label={isZh ? "地区或语言" : "Region or locale"}
                  data-testid="ops-debug-scenario-country"
                />
                <Input
                  size="sm"
                  value={stage}
                  onChange={(e) => setStage(e.target.value)}
                  placeholder={
                    isZh
                      ? "阶段 / 场景（可选，如 首次咨询）"
                      : "Stage / Scenario (optional, e.g. Onboarding)"
                  }
                  aria-label={isZh ? "阶段或场景" : "Stage or scenario"}
                  data-testid="ops-debug-scenario-stage"
                />
              </div>

              <Input
                size="sm"
                value={scenarioNotes}
                onChange={(e) => setScenarioNotes(e.target.value)}
                placeholder={
                  isZh
                    ? "自定义场景备注（可选），例如：新用户首次咨询、要求给出明确步骤与限制说明…"
                    : "Optional custom scenario notes (e.g., first-time inquiry, strict tone or constraints)…"
                }
                aria-label={isZh ? "场景备注" : "Scenario notes"}
                data-testid="ops-debug-scenario-notes"
              />
            </div>
          ) : (
            <div
              data-testid="ops-debug-customer-bar"
              className="flex flex-col gap-2 border-t border-border-outline/70 pt-2.5"
            >
              <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                <SearchInput
                  value={customerSearch}
                  onChange={(e) => setCustomerSearch(e.target.value)}
                  placeholder={
                    isZh
                      ? "搜索历史客户名 / customerId…"
                      : "Search recent customer name or ID…"
                  }
                  aria-label={isZh ? "搜索客户" : "Search customers"}
                  data-testid="ops-debug-customer-search"
                />
                <Input
                  size="sm"
                  value={customerId}
                  onChange={(e) => {
                    setCustomerId(e.target.value);
                    setCustomerName(null);
                  }}
                  placeholder={
                    isZh
                      ? "手动输入或粘贴 customerId（必填）"
                      : "Enter or paste customerId (required)"
                  }
                  aria-label="customerId"
                  data-testid="ops-debug-customer-id-input"
                />
                <Input
                  size="sm"
                  value={threadId}
                  onChange={(e) => setThreadId(e.target.value)}
                  placeholder={
                    isZh
                      ? "可选：指定 threadId"
                      : "Optional: threadId"
                  }
                  aria-label="threadId"
                  data-testid="ops-debug-thread-id-input"
                />
              </div>

              {/* Recent Customers Quick Pick List */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-foreground-muted">
                  {isZh ? "最近客户：" : "Recent:"}
                </span>
                {customersQuery.isPending && customers.length === 0 ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-foreground-muted">
                    <Spinner className="size-3" />
                    {isZh ? "加载客户列表…" : "Loading customers…"}
                  </span>
                ) : customers.length === 0 ? (
                  <span className="text-[11px] text-foreground-muted">
                    {isZh
                      ? "暂无匹配的历史客户，可直接输入 customerId 试考。"
                      : "No matching recent customers — paste any customerId directly."}
                  </span>
                ) : (
                  customers.slice(0, 8).map((c) => {
                    const selected =
                      customerId.trim() === c.customerId &&
                      (threadId.trim() || "") === (c.threadId ?? "");
                    return (
                      <Button
                        key={`${c.customerId}-${c.threadId ?? ""}`}
                        type="button"
                        size="xs"
                        variant={selected ? "primary" : "outline"}
                        aria-pressed={selected}
                        onClick={() => handleSelectCustomer(c)}
                        data-testid={`ops-debug-customer-pick-${c.customerId}`}
                        className="h-6 max-w-[260px] gap-1 px-2 text-[11.5px]"
                      >
                        <span className="truncate font-medium">
                          {c.customerName?.trim() || c.customerId}
                        </span>
                        {c.customerName?.trim() ? (
                          <span className="truncate font-mono text-[10px] opacity-75">
                            {c.customerId}
                          </span>
                        ) : null}
                        {c.channel ? (
                          <Badge variant="neutral" size="sm" className="h-4 px-1 text-[9.5px]">
                            {c.channel}
                          </Badge>
                        ) : null}
                        <span className="shrink-0 text-[10px] opacity-65">
                          {formatShortTime(c.lastTurnAt, isZh)}
                        </span>
                      </Button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {contextChangedSinceSession ? (
            <div className="text-[11px] text-amber-700 dark:text-amber-300">
              {isZh
                ? "上下文或目标 Bot 已变更：发送下一条消息时将自动新开隔离沙盒。"
                : "Context or Bot changed: next message will start a fresh isolated sandbox automatically."}
            </div>
          ) : null}
        </CardPanel>
      </CardFrame>

      {sessionNotice ? (
        <NoticeBanner
          data-testid="ops-debug-notice-banner"
          tone={sessionNotice.tone}
          icon={
            sessionNotice.tone === "success" ? (
              <CheckCircle2 className="size-4 text-success" />
            ) : sessionNotice.tone === "danger" ? (
              <AlertCircle className="size-4 text-danger" />
            ) : (
              <FlaskConical className="size-4 text-brand" />
            )
          }
          title={sessionNotice.title}
          description={sessionNotice.description}
          actions={
            <Button
              variant="ghost"
              size="xs"
              onClick={() => setSessionNotice(null)}
            >
              {isZh ? "关闭" : "Dismiss"}
            </Button>
          }
        />
      ) : null}

      {/* ── Main Chat & Diagnostic Stream ── */}
      <CardFrame className="flex min-h-[300px] flex-1 flex-col overflow-hidden">
        <CardPanel
          data-testid="ops-debug-chat-stream"
          className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3.5"
        >
          {turns.length === 0 && !pendingUserText ? (
            <div
              data-testid="ops-debug-empty-state"
              className="m-auto flex max-w-md flex-col items-center gap-2 py-8 text-center"
            >
              <div className="flex size-10 items-center justify-center rounded-xl bg-brand/10 text-brand">
                <FlaskConical className="size-5" />
              </div>
              <div className="text-sm font-semibold text-foreground">
                {isZh
                  ? `向「${activeBotLabel}」发一道试考题`
                  : `Test "${activeBotLabel}" in an isolated sandbox`}
              </div>
              <div className="text-xs leading-relaxed text-foreground-muted">
                {isZh
                  ? "支持模拟场景快速试考或只读挂载真实客户上下文。检查回复口径与工具诊断后，可一键「纠偏」发给母体 Bot 改规则，再点「重跑这题」验证。"
                  : "Simulate customer scenarios or mount a real customer read-only. Inspect tool diagnostics, send corrections to the mother Bot, and rerun cleanly."}
              </div>
            </div>
          ) : (
            <>
              {turns.map((turn) => {
                const correctionStatus = correctionByTurnId[turn.id];
                const isSaved = Boolean(savedTurnIds[turn.id]);
                return (
                  <div
                    key={turn.id}
                    data-testid="ops-debug-turn"
                    className="flex flex-col gap-2"
                  >
                    {/* User Question Bubble */}
                    {turn.question ? (
                      <div className="ml-auto max-w-[85%] rounded-xl border border-brand/25 bg-brand/8 px-3.5 py-2.5 text-xs text-foreground">
                        <div className="mb-1 flex items-center gap-1.5 text-[10.5px] font-semibold text-brand">
                          <span>{isZh ? "考题 / 模拟客户提问" : "Test Question"}</span>
                        </div>
                        <div className="whitespace-pre-wrap break-words leading-relaxed">
                          {turn.question}
                        </div>
                      </div>
                    ) : null}

                    {/* Collapsible Thought */}
                    {turn.thoughts.length > 0 ? (
                      <DebugThoughtCard thoughts={turn.thoughts} isZh={isZh} />
                    ) : null}

                    {/* Expandable Tool Diagnostics */}
                    {turn.toolSteps.length > 0 ? (
                      <DebugToolDiagnosticsCard
                        steps={turn.toolSteps}
                        isZh={isZh}
                        defaultOpen={initialState?.defaultToolsOpen ?? false}
                      />
                    ) : null}

                    {/* Errors */}
                    {turn.errors.map((errMsg, idx) => (
                      <NoticeBanner
                        key={`${turn.id}-err-${idx}`}
                        tone="danger"
                        icon={<AlertCircle className="size-4 text-danger" />}
                        title={errMsg}
                      />
                    ))}

                    {/* Assistant Reply + Crisp Action Bar */}
                    {turn.assistantReply ? (
                      <div
                        data-testid="ops-debug-assistant-reply"
                        className="flex flex-col gap-2 rounded-xl border border-border-outline bg-surface px-3.5 py-3 text-xs text-foreground shadow-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground-secondary">
                            <Bot className="size-3.5 text-brand" />
                            <span>{session?.botName || activeBotLabel}</span>
                            {session?.botHandle ? (
                              <span className="font-mono text-[10.5px] font-normal text-foreground-muted">
                                @{session.botHandle}
                              </span>
                            ) : null}
                          </div>
                          <Badge variant="neutral" size="sm" className="text-[10px]">
                            {isZh ? "沙盒试考回复" : "Sandbox Reply"}
                          </Badge>
                        </div>

                        <div className="whitespace-pre-wrap break-words leading-relaxed text-foreground">
                          {turn.assistantReply}
                        </div>

                        {/* Crisp Action Bar under EVERY assistant reply */}
                        <div
                          data-testid="ops-debug-reply-actions"
                          className="flex flex-wrap items-center gap-1.5 border-t border-border-outline/70 pt-2"
                        >
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={isStreaming}
                            onClick={() => openCorrectionDialog(turn)}
                            data-testid="ops-debug-correct-btn"
                            className="gap-1 text-xs"
                          >
                            <MessageSquareWarning className="size-3.5 text-amber-600 dark:text-amber-400" />
                            <span>{isZh ? "纠偏" : "Correct"}</span>
                          </Button>

                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={isStreaming || !turn.question.trim()}
                            onClick={() => handleRerunTurn(turn)}
                            data-testid="ops-debug-rerun-btn"
                            className="gap-1 text-xs"
                          >
                            <RotateCcw className="size-3.5 text-brand" />
                            <span>{isZh ? "重跑这题" : "Rerun Clean"}</span>
                          </Button>

                          {onHandoffToBotFather && (session?.botId || activeBot?.id) ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="xs"
                              disabled={isStreaming}
                              onClick={() => {
                                const targetBotId = session?.botId || activeBot?.id;
                                if (!targetBotId) return;
                                onHandoffToBotFather({
                                  botId: targetBotId,
                                  handoffContext: collectHandoffContext(turn),
                                });
                              }}
                              data-testid="ops-debug-turn-handoff-botfather-btn"
                              className="gap-1 text-xs"
                            >
                              <Wrench className="size-3.5 text-brand" />
                              <span>
                                {isZh ? "交给 @botfather 调优" : "Tune in @botfather"}
                              </span>
                            </Button>
                          ) : null}

                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            disabled={!turn.question.trim()}
                            onClick={() => handleSaveTurnPrompt(turn)}
                            data-testid="ops-debug-save-prompt-btn"
                            className="gap-1 text-xs text-foreground-secondary hover:text-foreground"
                          >
                            {isSaved ? (
                              <BookmarkCheck className="size-3.5 text-success" />
                            ) : (
                              <Bookmark className="size-3.5" />
                            )}
                            <span>
                              {isSaved
                                ? isZh
                                  ? "已存为常用考题"
                                  : "Saved"
                                : isZh
                                  ? "存为常用考题"
                                  : "Save Prompt"}
                            </span>
                          </Button>
                        </div>

                        {/* Inline Delivery Status Badge after Correction */}
                        {correctionStatus ? (
                          <NoticeBanner
                            data-testid="ops-debug-correction-badge"
                            tone="success"
                            icon={<Check className="size-3.5 shrink-0 text-success" />}
                            title={
                              isZh
                                ? correctionStatus.delivered
                                  ? `已发给「${correctionStatus.botName}」更新规则/知识库，落库后点「重跑这题」即可验证`
                                  : `已提交给「${correctionStatus.botName}」（当前离线排队中），待落库后点「重跑这题」验证`
                                : correctionStatus.delivered
                                  ? `Sent to "${correctionStatus.botName}" to update rules/KB. Click "Rerun Clean" once updated to verify.`
                                  : `Queued for "${correctionStatus.botName}". Click "Rerun Clean" once updated to verify.`
                            }
                            actions={
                              onOpenBotChat ? (
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  onClick={() => onOpenBotChat(correctionStatus.botId)}
                                  data-testid="ops-debug-jump-bot-chat-btn"
                                  className="gap-1"
                                >
                                  <span>
                                    {isZh
                                      ? `去「${correctionStatus.botName}」对话`
                                      : `Open "${correctionStatus.botName}" Chat`}
                                  </span>
                                  <ExternalLink className="size-3" />
                                </Button>
                              ) : undefined
                            }
                          />
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}

              {/* Optimistic user question while waiting for SSE echo */}
              {pendingUserText ? (
                <div className="ml-auto max-w-[85%] rounded-xl border border-brand/25 bg-brand/8 px-3.5 py-2.5 text-xs text-foreground">
                  <div className="mb-1 text-[10.5px] font-semibold text-brand">
                    {isZh ? "考题 / 模拟客户提问" : "Test Question"}
                  </div>
                  <div className="whitespace-pre-wrap break-words leading-relaxed">
                    {pendingUserText}
                  </div>
                </div>
              ) : null}

              {isStreaming ? (
                <div
                  data-testid="ops-debug-streaming-indicator"
                  className="flex items-center gap-2 rounded-lg border border-border-outline bg-background/70 px-3 py-2 text-xs text-foreground-muted"
                >
                  <Spinner className="size-3.5 text-brand" />
                  <span>
                    {isZh
                      ? `「${activeBotLabel}」正在沙盒中思考与检索资料…`
                      : `"${activeBotLabel}" is thinking in sandbox…`}
                  </span>
                </div>
              ) : null}
            </>
          )}
          <div ref={streamEndRef} />
        </CardPanel>

        {/* ── Bottom Composer ── */}
        <div className="flex shrink-0 flex-col gap-2 border-t border-border-outline bg-surface p-3">
          <div className="flex items-end gap-2">
            <Textarea
              rows={2}
              value={composerText}
              onChange={(e) => setComposerText(e.target.value)}
              onCompositionStart={() => setIsComposing(true)}
              onCompositionEnd={() => setIsComposing(false)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !isComposing) {
                  e.preventDefault();
                  handleSendComposer();
                }
              }}
              placeholder={
                isZh
                  ? "输入客户考题（Enter 发送，Shift+Enter 换行）…"
                  : "Enter a test question (Enter to send, Shift+Enter for newline)…"
              }
              aria-label={isZh ? "调试考题输入框" : "Debug question composer"}
              data-testid="ops-debug-composer-input"
              className="min-h-[48px] flex-1 resize-none"
            />
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={
                !composerText.trim() ||
                isStreaming ||
                !activeBot ||
                (mode === "customer" && !customerId.trim())
              }
              onClick={handleSendComposer}
              data-testid="ops-debug-send-btn"
              className="h-9 shrink-0 gap-1.5 px-3.5"
            >
              {isStreaming ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Send className="size-3.5" />
              )}
              <span>{isZh ? "发送试考" : "Send"}</span>
            </Button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-foreground-muted">
            <span className="inline-flex items-center gap-1">
              <CornerDownLeft className="size-3" />
              {isZh
                ? "Enter 发送 · Shift+Enter 换行"
                : "Enter to send · Shift+Enter for newline"}
            </span>
            <span>
              {mode === "synthetic"
                ? isZh
                  ? `当前模拟：${[brand, country, stage].filter(Boolean).join(" / ") || "默认场景"}`
                  : `Synthetic: ${[brand, country, stage].filter(Boolean).join(" / ") || "Default"}`
                : customerId.trim()
                  ? isZh
                    ? `当前只读挂载客户：${customerName ? `${customerName} (${customerId.trim()})` : customerId.trim()}`
                    : `Read-only customer: ${customerName ? `${customerName} (${customerId.trim()})` : customerId.trim()}`
                  : isZh
                    ? "请选择或输入 customerId"
                    : "Select or enter customerId"}
            </span>
          </div>
        </div>
      </CardFrame>

      {/* ── 「纠偏」 Correction Modal ── */}
      <Dialog
        open={Boolean(correctingTurn)}
        onOpenChange={(open) => {
          if (!open && !submittingCorrection) setCorrectingTurn(null);
        }}
        maxWidth="md"
        data-testid="ops-debug-correct-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh
              ? `给「${session?.botName || activeBotLabel}」纠偏`
              : `Send Correction to "${session?.botName || activeBotLabel}"`}
          </DialogTitle>
          <DialogDescription>
            {isZh
              ? "直接用自然语言告诉母体 Bot 哪里口径不对、该怎么改，系统会附带本题问答与工具诊断记录发给它更新规则或知识库。"
              : "Explain how this answer should change. The question, reply, and tool diagnostics will be sent directly to the mother Bot."}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          {correctingTurn ? (
            <div className="flex flex-col gap-1.5 rounded-lg border border-border-outline bg-background-secondary/60 p-2.5 text-xs">
              <div className="line-clamp-2 text-foreground-secondary">
                <span className="font-semibold text-foreground">
                  {isZh ? "考题：" : "Q: "}
                </span>
                {correctingTurn.question}
              </div>
              <div className="line-clamp-3 text-foreground-muted">
                <span className="font-semibold text-foreground-secondary">
                  {isZh ? "原回复：" : "A: "}
                </span>
                {correctingTurn.assistantReply}
              </div>
            </div>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-foreground-secondary">
              {isZh ? "纠偏说明" : "Correction instruction"}
            </span>
            <Textarea
              rows={5}
              value={correctionDraft}
              onChange={(e) => setCorrectionDraft(e.target.value)}
              placeholder={
                isZh
                  ? "直接说这里应该怎么改，例如：不要给模糊估算，必须先核对规则文档再回复…"
                  : "Describe what should change (e.g., check the policy doc before quoting numbers)…"
              }
              aria-label={isZh ? "纠偏说明" : "Correction instruction"}
              data-testid="ops-debug-correct-textarea"
            />
          </div>
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={submittingCorrection}
            onClick={() => setCorrectingTurn(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={!correctionDraft.trim() || submittingCorrection}
            onClick={() => void handleSubmitCorrection()}
            data-testid="ops-debug-correct-submit"
          >
            {submittingCorrection ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : null}
            <span>{isZh ? "发送纠偏给母体 Bot" : "Send Correction"}</span>
          </Button>
        </DialogFooter>
      </Dialog>
      {confirmDeleteDialog}
    </div>
  );
}

export default PrecisionOpsDebugTab;
