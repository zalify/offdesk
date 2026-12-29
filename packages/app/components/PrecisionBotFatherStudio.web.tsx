"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  FlaskConical,
  History,
  Lock,
  LockOpen,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Checkbox,
  DetailBar,
  DetailBarButton,
  DetailTitle,
  Input,
  NoticeBanner,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Spinner,
  Textarea,
  UnstyledAction,
} from "@/components/odk-ui";
import {
  applyBotFatherPatch,
  approveActionApproval,
  createBotFatherSession,
  evaluateBotFatherSession,
  freezeBotFatherSuite,
  getBotFatherOverview,
  getBotFatherSession,
  isBotFatherOwnerOnlyError,
  isBotFatherRevisionConflictError,
  listBotFatherTranscripts,
  rejectActionApproval,
  rollbackBotFatherPatch,
  runBotFatherTidyScan,
  sendBotFatherMessage,
  updateBotFatherSuite,
  type ActionApprovalView,
  type BotFatherCandidateRuleOp,
  type BotFatherEvalCaseResult,
  type BotFatherMode,
  type BotFatherOverviewResponse,
  type BotFatherSessionDetail,
  type BotFatherTestCase,
  type BotFatherTranscriptSummary,
  type BotHygieneSummary,
  type FailureOrigin,
  type FailureRecoverability,
  type RoutineIncidentSummary,
} from "@/lib/botfatherApi";
import { cn } from "@/lib/cn";
import { isImeComposingEvent } from "@/lib/imeGuard";
import { odkQueryClient, odkQueryKeys } from "@/lib/queryClient";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface BotFatherLaunchRequest {
  targetBotId?: string | null;
  mode?: BotFatherMode;
  prompt?: string;
  handoffContext?: string[];
  seq?: number;
}

export interface BotFatherCreateDraft {
  name: string;
  handle: string;
  role: string;
  soul: string;
  rules: string[];
}

export interface PrecisionBotFatherStudioProps {
  agents: readonly PrecisionAgentMember[];
  isZh?: boolean;
  /** Optional launch intent from contextual entry points (agent page, dossier, debug tab, create). */
  launch?: BotFatherLaunchRequest | null;
  /** Optional initial overview for SSR/unit tests. */
  initialOverview?: BotFatherOverviewResponse | null;
  /** Optional initial active session for SSR/unit tests. */
  initialSession?: BotFatherSessionDetail | null;
  /** Optional initial transcripts list for ruminate mode SSR/unit tests. */
  initialTranscripts?: BotFatherTranscriptSummary[] | null;
  /** Optional initial error message for SSR/unit tests. */
  initialError?: string | null;
  /** Called when owner chooses to create a new agent from a drafted create-mode proposal. */
  onCreateFromDraft?: (draft: BotFatherCreateDraft) => void;
  /** Called when owner wants to open a target Bot's chat. */
  onOpenBotChat?: (botId: string) => void;
  /** Render the Precision `DetailBar` header (default true). */
  withDetailBar?: boolean;
  className?: string;
}

function errorText(err: unknown, fallback: string, isZh: boolean): string {
  if (isBotFatherOwnerOnlyError(err)) {
    return isZh
      ? "安全拦截：仅限人类 Owner 直接调用 @botfather，Bot 终端不可代调。"
      : "Blocked: only a human Owner may invoke @botfather directly.";
  }
  if (isBotFatherRevisionConflictError(err)) {
    return isZh
      ? "版本锁冲突（409）：目标 Bot 档案已被修改，请刷新或重新生成草案后再应用。"
      : "Revision conflict (409): target Bot dossier changed. Refresh or start a new draft before applying.";
  }
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  return fallback;
}

function ruleOpLabel(op: BotFatherCandidateRuleOp["op"], isZh: boolean): {
  label: string;
  variant: "success" | "warning" | "danger" | "brand" | "neutral";
} {
  switch (op) {
    case "add":
      return { label: isZh ? "新增" : "ADD", variant: "success" };
    case "edit":
      return { label: isZh ? "修改" : "EDIT", variant: "brand" };
    case "remove":
      return { label: isZh ? "删除" : "REMOVE", variant: "danger" };
    case "merge":
      return { label: isZh ? "合并" : "MERGE", variant: "warning" };
    default:
      return { label: isZh ? "保留" : "KEEP", variant: "neutral" };
  }
}

function evalStatusBadge(status: string, isZh: boolean): {
  label: string;
  variant: "success" | "danger" | "warning" | "neutral";
} {
  if (status === "pass") {
    return { label: isZh ? "通过" : "PASS", variant: "success" };
  }
  if (status === "fail") {
    return { label: isZh ? "未通过" : "FAIL", variant: "danger" };
  }
  if (status === "inconclusive") {
    return { label: isZh ? "待实测 (inconclusive)" : "INCONCLUSIVE", variant: "warning" };
  }
  return { label: status || (isZh ? "跳过" : "SKIPPED"), variant: "neutral" };
}

function failureOriginMeta(origin: FailureOrigin, isZh: boolean): {
  label: string;
  variant: "warning" | "danger" | "brand" | "neutral";
} {
  switch (origin) {
    case "engine":
      return {
        label: isZh ? "引擎故障 · engine" : "Engine",
        variant: "warning",
      };
    case "infrastructure":
      return {
        label: isZh ? "基础设施 · infrastructure" : "Infrastructure",
        variant: "warning",
      };
    case "bot_mistake":
      return {
        label: isZh ? "Bot 行为失误 · bot_mistake" : "Bot mistake",
        variant: "danger",
      };
    case "user_config":
      return {
        label: isZh ? "配置/权限 · user_config" : "User config",
        variant: "brand",
      };
    default:
      return {
        label: isZh ? "未知故障 (不归咎 Bot) · unknown" : "Unknown (no Bot blame)",
        variant: "danger",
      };
  }
}

function failureRecoverabilityMeta(
  rec: FailureRecoverability,
  isZh: boolean,
): {
  label: string;
  variant: "danger" | "warning" | "neutral";
} {
  switch (rec) {
    case "hard":
      return {
        label: isZh ? "硬失败 · hard" : "Hard",
        variant: "danger",
      };
    case "recoverable":
      return {
        label: isZh ? "可恢复 · recoverable" : "Recoverable",
        variant: "warning",
      };
    default:
      return {
        label: isZh ? "降级 · degrade" : "Degrade",
        variant: "neutral",
      };
  }
}

export function shortPayloadHash(hash: string): string {
  const clean = hash.trim().replace(/^sha256:/i, "");
  if (!clean) return "—";
  return clean.length > 10 ? `${clean.slice(0, 10)}…` : clean;
}

export function buildIncidentHandoffContext(
  incident: RoutineIncidentSummary,
): string[] {
  const lines: string[] = [];
  if (incident.latest_error?.trim()) {
    lines.push(incident.latest_error.trim());
  }
  if (incident.failure_code.trim()) {
    lines.push(incident.failure_code.trim());
  }
  lines.push(incident.failure_origin);
  return lines;
}

function buildQuickChips(mode: BotFatherMode, isZh: boolean): readonly string[] {
  if (mode === "tidy") {
    return isZh
      ? [
          "把 SOUL 压缩精简到 1200 字以内",
          "合并重复规则，保留所有锁定红线",
          "排查并消解互相冲突的规则",
        ]
      : [
          "Trim SOUL under 1200 chars",
          "Merge duplicate rules while keeping locked ones",
          "Resolve conflicting rules",
        ];
  }
  if (mode === "ruminate") {
    return isZh
      ? [
          "提炼用户在历史对话中反复纠正的语气与格式偏好",
          "只提取跨会话共性规律，过滤偶发一次性要求",
          "将高频返工点沉淀为可验证的 Rules 提案",
        ]
      : [
          "Extract recurring tone & format corrections from selected sessions",
          "Focus on cross-session patterns and ignore one-off requests",
          "Turn frequent rework into verifiable Rules proposals",
        ];
  }
  if (mode === "create") {
    return isZh
      ? [
          "起草一位严谨克制的独立站售后跟单 Bot",
          "起草一位专注代码审查的前端主程 Bot",
          "为草案补充 3 条风控红线规则",
        ]
      : [
          "Draft a concise ecommerce support Bot",
          "Draft a strict PR-review frontend lead Bot",
          "Add 3 safety guardrail rules to this draft",
        ];
  }
  return isZh
    ? [
        "补充一条边界回归测试用例",
        "把回复语气调整为更简短克制",
        "解释为什么有 inconclusive 用例",
      ]
    : [
        "Add an edge-case regression test",
        "Make the reply tone more concise",
        "Explain inconclusive evaluation cases",
      ];
}

export function buildCreateDraftFromSession(
  session: BotFatherSessionDetail,
): BotFatherCreateDraft {
  const rules = session.candidate_rules
    .filter((r) => r.op !== "remove")
    .map((r) => (r.after_text ?? r.before_text ?? "").trim())
    .filter(Boolean);
  return {
    name: session.draft_name?.trim() || session.title.trim() || "New Agent",
    handle: session.draft_handle?.trim() || "",
    role: session.draft_role?.trim() || "",
    soul: session.candidate_soul.trim(),
    rules,
  };
}

export function formatDraftForClipboard(
  draft: BotFatherCreateDraft,
  isZh: boolean,
): string {
  const lines = [
    `${isZh ? "名称" : "Name"}: ${draft.name}`,
    draft.handle ? `Handle: @${draft.handle}` : null,
    draft.role ? `${isZh ? "职责" : "Role"}: ${draft.role}` : null,
    "",
    "## SOUL",
    draft.soul || (isZh ? "（空）" : "(empty)"),
    "",
    `## ${isZh ? "初始规则" : "Starter Rules"}`,
    ...(draft.rules.length > 0
      ? draft.rules.map((r, i) => `${i + 1}. ${r}`)
      : [isZh ? "（无）" : "(none)"]),
  ];
  return lines.filter((line) => line !== null).join("\n");
}

export function PrecisionBotFatherStudio({
  agents,
  isZh = true,
  launch = null,
  initialOverview = null,
  initialSession = null,
  initialTranscripts,
  initialError = null,
  onCreateFromDraft,
  onOpenBotChat,
  withDetailBar = true,
  className,
}: PrecisionBotFatherStudioProps) {
  const [mode, setMode] = useState<BotFatherMode>(
    initialSession?.mode ?? launch?.mode ?? "debug",
  );
  const [selectedBotId, setSelectedBotId] = useState<string>(
    initialSession?.target_bot_id ?? launch?.targetBotId ?? agents[0]?.id ?? "",
  );
  const [overview, setOverview] = useState<BotFatherOverviewResponse | null>(
    initialOverview,
  );
  const [loadingOverview, setLoadingOverview] = useState<boolean>(
    initialOverview === null,
  );
  const [scanningTidy, setScanningTidy] = useState(false);

  const [session, setSession] = useState<BotFatherSessionDetail | null>(
    initialSession,
  );
  const [pendingHandoff, setPendingHandoff] = useState<string[]>(
    launch?.handoffContext ?? [],
  );
  const [composerText, setComposerText] = useState<string>(launch?.prompt ?? "");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(initialError);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Ruminate transcript selector state (Owner explicitly checks 1–5 past sessions)
  const [transcripts, setTranscripts] = useState<BotFatherTranscriptSummary[]>(
    initialTranscripts ?? [],
  );
  const [loadingTranscripts, setLoadingTranscripts] = useState(false);
  const [selectedTranscriptIds, setSelectedTranscriptIds] = useState<string[]>(
    [],
  );

  // Add custom test case inline form
  const [addingCase, setAddingCase] = useState(false);
  const [newCaseTitle, setNewCaseTitle] = useState("");
  const [newCasePrompt, setNewCasePrompt] = useState("");
  const [newCaseCriteria, setNewCaseCriteria] = useState("");
  const [newCaseRequiresLiveTool, setNewCaseRequiresLiveTool] = useState(false);

  // Expanded eval cases
  const [expandedCaseIds, setExpandedCaseIds] = useState<Record<string, boolean>>({});
  const [copiedDraft, setCopiedDraft] = useState(false);

  const lastLaunchSeqRef = useRef<number | undefined>(undefined);

  const botSelectItems = useMemo(() => {
    const items: Record<string, string> = {};
    for (const agent of agents) {
      items[agent.id] = agent.handle
        ? `${agent.name} (@${agent.handle})`
        : agent.name;
    }
    return items;
  }, [agents]);

  const activeBot = useMemo(
    () => agents.find((a) => a.id === selectedBotId) ?? agents[0] ?? null,
    [agents, selectedBotId],
  );

  useEffect(() => {
    if (!selectedBotId && agents.length > 0) {
      setSelectedBotId(agents[0].id);
    }
  }, [agents, selectedBotId]);

  const refreshOverview = useCallback(
    async (signal?: AbortSignal) => {
      setLoadingOverview(true);
      try {
        const data = await getBotFatherOverview(signal);
        setOverview(data);
        setErrorBanner(null);
      } catch (err) {
        if (signal?.aborted) return;
        setErrorBanner(
          errorText(
            err,
            isZh ? "无法加载 @botfather 总览" : "Failed to load @botfather overview",
            isZh,
          ),
        );
      } finally {
        if (!signal?.aborted) setLoadingOverview(false);
      }
    },
    [isZh],
  );

  // Initial overview fetch (skip when initialOverview is injected in tests)
  useEffect(() => {
    if (initialOverview !== null) return;
    const controller = new AbortController();
    void refreshOverview(controller.signal);
    return () => controller.abort();
  }, [initialOverview, refreshOverview]);

  // Fetch recent transcripts when in ruminate mode for a selected target Bot
  useEffect(() => {
    if (initialTranscripts !== undefined) return;
    if (mode !== "ruminate" || !activeBot?.id) return;
    const controller = new AbortController();
    setLoadingTranscripts(true);
    setSelectedTranscriptIds([]);
    void listBotFatherTranscripts(activeBot.id, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setTranscripts(res.transcripts);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setTranscripts([]);
        setErrorBanner(
          errorText(
            err,
            isZh
              ? "加载目标 Bot 历史会话记录失败"
              : "Failed to load recent transcripts for target Bot",
            isZh,
          ),
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingTranscripts(false);
      });
    return () => controller.abort();
  }, [activeBot?.id, initialTranscripts, isZh, mode]);

  const toggleTranscriptSelection = (sessionId: string, checked: boolean) => {
    setSelectedTranscriptIds((prev) => {
      if (checked) {
        if (prev.includes(sessionId) || prev.length >= 5) return prev;
        return [...prev, sessionId];
      }
      return prev.filter((id) => id !== sessionId);
    });
  };

  const handleApprovalDecision = async (
    approvalId: string,
    decision: "approve" | "reject",
  ) => {
    setBusyAction(`approval-${decision}-${approvalId}`);
    setErrorBanner(null);
    setStatusNotice(null);
    try {
      if (decision === "approve") {
        await approveActionApproval(approvalId);
        setStatusNotice(
          isZh
            ? "已批准该高危动作请求，待审批列表已刷新。"
            : "High-risk action approved. Pending approvals refreshed.",
        );
      } else {
        await rejectActionApproval(approvalId);
        setStatusNotice(
          isZh
            ? "已拒绝该高危动作请求，待审批列表已刷新。"
            : "High-risk action rejected. Pending approvals refreshed.",
        );
      }
      setOverview((prev) => {
        if (!prev) return prev;
        const remaining = prev.pending_approvals.filter(
          (item) => item.id !== approvalId,
        );
        return {
          ...prev,
          pending_approvals: remaining,
          pending_approvals_count: remaining.length,
        };
      });
      await refreshOverview();
    } catch (err) {
      setErrorBanner(
        errorText(
          err,
          decision === "approve"
            ? isZh
              ? "批准高危动作失败"
              : "Failed to approve high-risk action"
            : isZh
              ? "拒绝高危动作失败"
              : "Failed to reject high-risk action",
          isZh,
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const startSession = useCallback(
    async (opts: {
      mode: BotFatherMode;
      targetBotId?: string | null;
      prompt?: string;
      handoffContext?: string[];
      sourceSessionIds?: string[];
    }) => {
      const targetId =
        opts.mode === "create"
          ? null
          : (opts.targetBotId ?? activeBot?.id ?? null);
      if (opts.mode !== "create" && !targetId) {
        setErrorBanner(
          isZh ? "请先选择一个目标 Bot" : "Please choose a target Bot first.",
        );
        return;
      }
      if (
        opts.mode === "ruminate" &&
        (!opts.sourceSessionIds || opts.sourceSessionIds.length === 0)
      ) {
        setErrorBanner(
          isZh
            ? "请先勾选 1–5 条历史会话再开始复盘挖矿"
            : "Select 1–5 past transcripts before starting ruminate mining.",
        );
        return;
      }
      setBusyAction("create-session");
      setErrorBanner(null);
      setStatusNotice(null);
      try {
        const created = await createBotFatherSession({
          mode: opts.mode,
          target_bot_id: targetId,
          prompt: opts.prompt?.trim() || undefined,
          handoff_context:
            opts.handoffContext && opts.handoffContext.length > 0
              ? opts.handoffContext
              : undefined,
          source_session_ids:
            opts.sourceSessionIds && opts.sourceSessionIds.length > 0
              ? opts.sourceSessionIds
              : undefined,
        });
        setSession(created);
        setMode(created.mode);
        if (created.target_bot_id) setSelectedBotId(created.target_bot_id);
        setPendingHandoff([]);
        setComposerText("");
        void refreshOverview();
      } catch (err) {
        setErrorBanner(
          errorText(
            err,
            isZh ? "创建 @botfather 会话失败" : "Failed to start @botfather session",
            isZh,
          ),
        );
      } finally {
        setBusyAction(null);
      }
    },
    [activeBot?.id, isZh, refreshOverview],
  );

  // Respond to contextual launch intents
  useEffect(() => {
    if (!launch) return;
    const seq = launch.seq ?? 0;
    if (lastLaunchSeqRef.current === seq && seq !== 0) return;
    lastLaunchSeqRef.current = seq;

    const nextMode = launch.mode ?? "debug";
    setMode(nextMode);
    if (launch.targetBotId) {
      setSelectedBotId(launch.targetBotId);
    }
    const ctx = launch.handoffContext ?? [];
    setPendingHandoff(ctx);
    if (launch.prompt) {
      setComposerText(launch.prompt);
    }
    // Auto-start session when launched directly with handoff context or tidy mode on a specific bot
    if (
      initialSession === null &&
      ((nextMode === "tidy" && launch.targetBotId) ||
        (nextMode === "debug" && launch.targetBotId && ctx.length > 0))
    ) {
      void startSession({
        mode: nextMode,
        targetBotId: launch.targetBotId,
        prompt: launch.prompt,
        handoffContext: ctx,
      });
    }
  }, [initialSession, launch, startSession]);

  const handleScanAll = async () => {
    setScanningTidy(true);
    setErrorBanner(null);
    try {
      const next = await runBotFatherTidyScan();
      setOverview(next);
      setStatusNotice(
        isZh
          ? `已完成全部 Bot 档案体检：${next.needs_tidy_count} 个建议整理瘦身`
          : `Hygiene scan complete: ${next.needs_tidy_count} bot(s) recommended for tidy.`,
      );
    } catch (err) {
      setErrorBanner(
        errorText(
          err,
          isZh ? "执行档案体检扫描失败" : "Failed to run hygiene scan",
          isZh,
        ),
      );
    } finally {
      setScanningTidy(false);
    }
  };

  const handleLoadSession = async (sessionId: string) => {
    setBusyAction("load-session");
    setErrorBanner(null);
    try {
      const loaded = await getBotFatherSession(sessionId);
      setSession(loaded);
      setMode(loaded.mode);
      if (loaded.target_bot_id) setSelectedBotId(loaded.target_bot_id);
    } catch (err) {
      setErrorBanner(
        errorText(
          err,
          isZh ? "加载会话失败" : "Failed to load session",
          isZh,
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSendMessage = async (textOverride?: string) => {
    const text = (textOverride ?? composerText).trim();
    if (!text) return;
    if (!session) {
      await startSession({
        mode,
        targetBotId: activeBot?.id ?? null,
        prompt: text,
        handoffContext: pendingHandoff,
        sourceSessionIds:
          mode === "ruminate" ? selectedTranscriptIds : undefined,
      });
      return;
    }
    setBusyAction("send-message");
    setErrorBanner(null);
    try {
      const updated = await sendBotFatherMessage(session.id, text);
      setSession(updated);
      setComposerText("");
    } catch (err) {
      setErrorBanner(
        errorText(
          err,
          isZh ? "发送调优指令失败" : "Failed to send message",
          isZh,
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleCase = async (caseId: string, enabled: boolean) => {
    if (!session || session.frozen_at !== null) return;
    const nextCases: BotFatherTestCase[] = session.frozen_suite.map((c) =>
      c.id === caseId ? { ...c, enabled } : c,
    );
    setBusyAction("update-suite");
    setErrorBanner(null);
    try {
      const updated = await updateBotFatherSuite(session.id, nextCases, false);
      setSession(updated);
    } catch (err) {
      setErrorBanner(
        errorText(
          err,
          isZh ? "更新测试用例失败" : "Failed to update test suite",
          isZh,
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddCustomCase = async () => {
    if (!session || session.frozen_at !== null) return;
    const prompt = newCasePrompt.trim();
    if (!prompt) return;
    const nextCase: BotFatherTestCase = {
      id: `custom-${Date.now()}`,
      title: newCaseTitle.trim() || prompt.slice(0, 28),
      prompt,
      expected_criteria:
        newCaseCriteria.trim() ||
        (isZh ? "遵守最新 SOUL 与规则" : "Follow updated SOUL and rules"),
      category: "custom",
      enabled: true,
      requires_live_tool: newCaseRequiresLiveTool,
      mock_fixture: null,
    };
    setBusyAction("update-suite");
    setErrorBanner(null);
    try {
      const updated = await updateBotFatherSuite(
        session.id,
        [...session.frozen_suite, nextCase],
        false,
      );
      setSession(updated);
      setNewCaseTitle("");
      setNewCasePrompt("");
      setNewCaseCriteria("");
      setNewCaseRequiresLiveTool(false);
      setAddingCase(false);
    } catch (err) {
      setErrorBanner(
        errorText(
          err,
          isZh ? "新增自定义用例失败" : "Failed to add custom test case",
          isZh,
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleFreezeToggle = async () => {
    if (!session) return;
    setBusyAction(session.frozen_at !== null ? "unfreeze" : "freeze");
    setErrorBanner(null);
    try {
      const updated =
        session.frozen_at !== null
          ? await updateBotFatherSuite(session.id, session.frozen_suite, true)
          : await freezeBotFatherSuite(session.id);
      setSession(updated);
    } catch (err) {
      setErrorBanner(
        errorText(
          err,
          isZh ? "切换冻结状态失败" : "Failed to toggle freeze state",
          isZh,
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleEvaluate = async () => {
    if (!session) return;
    setBusyAction("evaluate");
    setErrorBanner(null);
    try {
      const updated = await evaluateBotFatherSession(session.id);
      setSession(updated);
    } catch (err) {
      setErrorBanner(
        errorText(
          err,
          isZh ? "运行沙盒 A/B 评测失败" : "Failed to run sandbox A/B evaluation",
          isZh,
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleApplyPatch = async () => {
    if (!session || session.mode === "create") return;
    setBusyAction("apply");
    setErrorBanner(null);
    try {
      const protectedRuleIds = session.base_rules
        .filter((r) => r.protected)
        .map((r) => r.id);
      const res = await applyBotFatherPatch(session.id, {
        expected_dossier_version: session.base_dossier_version,
        expected_diff_hash: session.diff_hash,
        protected_rule_ids:
          protectedRuleIds.length > 0 ? protectedRuleIds : undefined,
      });
      setSession(res.session);
      setStatusNotice(
        isZh
          ? `已原子应用补丁至档案版本 v${res.new_dossier_version}，随时可一键回滚。`
          : `Patch applied atomically (dossier v${res.new_dossier_version}). One-click rollback is available.`,
      );
      if (session.target_bot_id) {
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.agentDossier(session.target_bot_id),
        });
      }
      void refreshOverview();
    } catch (err) {
      setErrorBanner(
        errorText(
          err,
          isZh ? "应用补丁失败" : "Failed to apply patch",
          isZh,
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const activeRollbackPatchId = useMemo(() => {
    if (!session) return null;
    if (session.applied_patch_id) {
      const matched = session.patches.find(
        (p) => p.id === session.applied_patch_id,
      );
      if (!matched || matched.rolled_back_at === null) {
        return session.applied_patch_id;
      }
    }
    const latestActive = [...session.patches]
      .reverse()
      .find((p) => p.rolled_back_at === null);
    return latestActive?.id ?? null;
  }, [session]);

  const handleRollback = async () => {
    if (!activeRollbackPatchId || !session) return;
    setBusyAction("rollback");
    setErrorBanner(null);
    try {
      const res = await rollbackBotFatherPatch(activeRollbackPatchId);
      const refreshed = await getBotFatherSession(session.id).catch(() => ({
        ...session,
        status: "rolled_back" as const,
        current_dossier_version: res.new_dossier_version,
        patches: session.patches.map((p) =>
          p.id === res.patch.id ? res.patch : p,
        ),
      }));
      setSession(refreshed);
      setStatusNotice(
        isZh
          ? `已一键回滚补丁（档案恢复至 v${res.new_dossier_version}）。`
          : `Patch rolled back cleanly (dossier v${res.new_dossier_version}).`,
      );
      if (session.target_bot_id) {
        void odkQueryClient.invalidateQueries({
          queryKey: odkQueryKeys.agentDossier(session.target_bot_id),
        });
      }
      void refreshOverview();
    } catch (err) {
      setErrorBanner(
        errorText(
          err,
          isZh ? "回滚补丁失败" : "Failed to rollback patch",
          isZh,
        ),
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyCreateDraft = async () => {
    if (!session) return;
    const draft = buildCreateDraftFromSession(session);
    const formatted = formatDraftForClipboard(draft, isZh);
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(formatted);
      }
      setCopiedDraft(true);
      setTimeout(() => setCopiedDraft(false), 1800);
    } catch {
      // Ignore clipboard failure in restricted contexts
    }
  };

  const hygieneNeedsTidy = useMemo(
    () => (overview?.bot_hygiene ?? []).filter((h) => h.needs_tidy),
    [overview?.bot_hygiene],
  );
  const activeIncidents = useMemo(
    () => (overview?.active_incidents ?? []).filter((i) => i.status === "open"),
    [overview?.active_incidents],
  );
  const pendingApprovals = useMemo(
    () =>
      (overview?.pending_approvals ?? []).filter((a) => a.status === "pending"),
    [overview?.pending_approvals],
  );
  const quickChips = useMemo(() => buildQuickChips(mode, isZh), [mode, isZh]);
  const isFrozen = session?.frozen_at !== null && session?.frozen_at !== undefined;
  const evalReport = session?.eval_report ?? null;

  const renderIncidentCard = (incident: RoutineIncidentSummary) => {
    const originMeta = failureOriginMeta(incident.failure_origin, isZh);
    const recoverabilityMeta = failureRecoverabilityMeta(
      incident.failure_recoverability,
      isZh,
    );
    return (
      <div
        key={incident.id}
        data-testid={`botfather-incident-item-${incident.id}`}
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-outline bg-background px-3 py-2"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-xs font-semibold text-foreground">
              {incident.bot_name || incident.bot_id}
            </span>
            {incident.bot_handle ? (
              <span className="font-mono text-tiny text-foreground-muted">
                @{incident.bot_handle}
              </span>
            ) : null}
            <span className="text-tiny text-foreground-muted">·</span>
            <span className="truncate text-xs text-foreground-secondary">
              {incident.routine_name || incident.routine_id}
            </span>
            <Badge
              variant="danger"
              size="sm"
              data-testid={`botfather-incident-failures-${incident.id}`}
            >
              {isZh
                ? `连续失败 ${incident.consecutive_failures} 次`
                : `${incident.consecutive_failures} consecutive fails`}
            </Badge>
            <Badge
              variant={originMeta.variant}
              size="sm"
              data-testid={`botfather-incident-origin-${incident.failure_origin}`}
            >
              {originMeta.label}
            </Badge>
            <Badge
              variant={recoverabilityMeta.variant}
              size="sm"
              data-testid={`botfather-incident-recoverability-${incident.failure_recoverability}`}
            >
              {recoverabilityMeta.label}
            </Badge>
            {incident.failure_code ? (
              <Badge variant="neutral" size="sm">
                <span className="font-mono">{incident.failure_code}</span>
              </Badge>
            ) : null}
          </div>
          {incident.latest_error ? (
            <div className="line-clamp-2 break-words text-tiny text-foreground-muted">
              {incident.latest_error}
            </div>
          ) : null}
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busyAction !== null}
          data-testid={`botfather-incident-diagnose-${incident.id}`}
          onClick={() =>
            void startSession({
              mode: "debug",
              targetBotId: incident.bot_id,
              prompt: isZh
                ? `诊断定时任务「${incident.routine_name || incident.routine_id}」连续失败 ${incident.consecutive_failures} 次（${incident.failure_origin} / ${incident.failure_code || "unknown"}）`
                : `Diagnose routine "${incident.routine_name || incident.routine_id}" after ${incident.consecutive_failures} consecutive failures (${incident.failure_origin} / ${incident.failure_code || "unknown"})`,
              handoffContext: buildIncidentHandoffContext(incident),
            })
          }
          className="shrink-0 gap-1"
        >
          <Wrench className="size-3.5 text-brand" />
          <span>
            {isZh ? "交给 @botfather 诊断" : "Diagnose with @botfather"}
          </span>
        </Button>
      </div>
    );
  };

  const renderApprovalCard = (approval: ActionApprovalView) => {
    const approveBusy = busyAction === `approval-approve-${approval.id}`;
    const rejectBusy = busyAction === `approval-reject-${approval.id}`;
    return (
      <div
        key={approval.id}
        data-testid={`botfather-approval-item-${approval.id}`}
        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-outline bg-background px-3 py-2"
      >
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="brand" size="sm">
              {approval.action_kind || (isZh ? "高危动作" : "High-risk action")}
            </Badge>
            <span className="truncate text-xs font-semibold text-foreground">
              {approval.bot_name || approval.bot_id}
            </span>
            {approval.bot_handle ? (
              <span className="font-mono text-tiny text-foreground-muted">
                @{approval.bot_handle}
              </span>
            ) : null}
            <Badge
              variant="neutral"
              size="sm"
              data-testid={`botfather-approval-hash-${approval.id}`}
            >
              <span className="font-mono">
                #{shortPayloadHash(approval.payload_hash)}
              </span>
            </Badge>
          </div>
          <div className="break-words text-xs text-foreground-secondary">
            {approval.target_summary || "—"}
          </div>
          {approval.reason ? (
            <div className="text-tiny text-foreground-muted">
              {isZh ? "原因：" : "Reason: "}
              {approval.reason}
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="primary"
            size="xs"
            disabled={busyAction !== null}
            data-testid={`botfather-approve-btn-${approval.id}`}
            onClick={() => void handleApprovalDecision(approval.id, "approve")}
            className="gap-1"
          >
            {approveBusy ? (
              <Spinner className="size-3" />
            ) : (
              <Check className="size-3.5" />
            )}
            <span>{isZh ? "批准" : "Approve"}</span>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="xs"
            disabled={busyAction !== null}
            data-testid={`botfather-reject-btn-${approval.id}`}
            onClick={() => void handleApprovalDecision(approval.id, "reject")}
            className="gap-1"
          >
            {rejectBusy ? (
              <Spinner className="size-3" />
            ) : (
              <X className="size-3.5" />
            )}
            <span>{isZh ? "拒绝" : "Reject"}</span>
          </Button>
        </div>
      </div>
    );
  };

  const renderHygieneCard = (item: BotHygieneSummary) => (
    <div
      key={item.bot_id}
      data-testid={`botfather-hygiene-item-${item.bot_id}`}
      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-outline bg-background px-3 py-2"
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-xs font-semibold text-foreground">
            {item.bot_name || item.bot_id}
          </span>
          {item.bot_handle ? (
            <span className="font-mono text-tiny text-foreground-muted">
              @{item.bot_handle}
            </span>
          ) : null}
          <Badge variant="warning" size="sm">
            {isZh
              ? `SOUL ${item.soul_chars}字 · ${item.active_rules_count}条规则`
              : `SOUL ${item.soul_chars}c · ${item.active_rules_count} rules`}
          </Badge>
          {item.duplicate_pairs.length > 0 ? (
            <Badge variant="danger" size="sm">
              {isZh
                ? `${item.duplicate_pairs.length} 组重复`
                : `${item.duplicate_pairs.length} dup`}
            </Badge>
          ) : null}
          {item.conflict_pairs.length > 0 ? (
            <Badge variant="danger" size="sm">
              {isZh
                ? `${item.conflict_pairs.length} 组冲突`
                : `${item.conflict_pairs.length} conflict`}
            </Badge>
          ) : null}
        </div>
        {item.reasons.length > 0 ? (
          <div className="text-tiny text-foreground-muted">
            {item.reasons.join(" · ")}
          </div>
        ) : null}
      </div>
      <Button
        type="button"
        variant="outline"
        size="xs"
        disabled={busyAction !== null}
        data-testid={`botfather-tidy-now-${item.bot_id}`}
        onClick={() =>
          void startSession({
            mode: "tidy",
            targetBotId: item.bot_id,
          })
        }
        className="shrink-0 gap-1"
      >
        <Sparkles className="size-3.5 text-brand" />
        <span>{isZh ? "立即整理瘦身" : "Tidy now"}</span>
      </Button>
    </div>
  );

  const renderEvalCaseRow = (item: BotFatherEvalCaseResult) => {
    const expanded = Boolean(expandedCaseIds[item.case_id]);
    const beforeBadge = evalStatusBadge(item.baseline_status, isZh);
    const afterBadge = evalStatusBadge(item.candidate_status, isZh);
    return (
      <div
        key={item.case_id}
        data-testid={`botfather-eval-case-${item.case_id}`}
        className="rounded-lg border border-border-outline bg-background"
      >
        <UnstyledAction
          onClick={() =>
            setExpandedCaseIds((prev) => ({
              ...prev,
              [item.case_id]: !prev[item.case_id],
            }))
          }
          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs hover:bg-surface-hover/50"
        >
          <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
            {expanded ? (
              <ChevronDown className="size-3.5 shrink-0 text-foreground-muted" />
            ) : (
              <ChevronRight className="size-3.5 shrink-0 text-foreground-muted" />
            )}
            <span className="truncate">{item.title}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1">
            <Badge variant={beforeBadge.variant} size="sm">
              {beforeBadge.label}
            </Badge>
            <ArrowRight className="size-3 text-foreground-muted" />
            <Badge variant={afterBadge.variant} size="sm">
              {afterBadge.label}
            </Badge>
          </span>
        </UnstyledAction>
        {expanded ? (
          <div className="flex flex-col gap-2 border-t border-border-outline px-3 py-2.5 text-xs">
            {item.notes ? (
              <div className="text-tiny text-foreground-muted">{item.notes}</div>
            ) : null}
            <div className="grid grid-cols-1 gap-2 @[640px]:grid-cols-2">
              <div className="rounded-md border border-border-outline bg-surface p-2">
                <div className="mb-1 text-tiny font-semibold text-foreground-muted">
                  {isZh ? "Baseline（当前档案）" : "Baseline (Current)"}
                </div>
                <div className="whitespace-pre-wrap break-words text-sub leading-relaxed text-foreground">
                  {item.baseline_output || (isZh ? "（无输出）" : "(no output)")}
                </div>
              </div>
              <div className="rounded-md border border-brand/25 bg-brand/5 p-2">
                <div className="mb-1 text-tiny font-semibold text-brand">
                  {isZh ? "Candidate（候选补丁）" : "Candidate (Proposed)"}
                </div>
                <div className="whitespace-pre-wrap break-words text-sub leading-relaxed text-foreground">
                  {item.candidate_output || (isZh ? "（无输出）" : "(no output)")}
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div
      data-testid="precision-botfather-studio"
      data-mode={mode}
      className={cn(
        "@container flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface",
        className,
      )}
    >
      {withDetailBar ? (
        <DetailBar
          actions={
            <DetailBarButton
              disabled={scanningTidy}
              data-testid="botfather-tidy-scan-btn"
              onClick={() => void handleScanAll()}
            >
              {scanningTidy ? <Spinner className="size-3.5" /> : <RefreshCw />}
              {isZh ? "扫描全部 Bot" : "Scan all Bots"}
            </DetailBarButton>
          }
        >
          <DetailTitle
            testId="botfather-title"
            value={isZh ? "BotFather · 调试工坊" : "BotFather Studio"}
            meta={
              isZh
                ? "SOUL & Rules 对话调优 · 冻结评测 · 原子应用与回滚"
                : "SOUL & Rules Tuning · Frozen Eval · Atomic Apply & Rollback"
            }
          />
        </DetailBar>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 py-3 @[720px]:px-5 @[720px]:py-4">
        {/* ── Security Status Strip ── */}
        <NoticeBanner
          data-testid="botfather-security-banner"
          role="status"
          tone="success"
          icon={<ShieldCheck className="size-4 shrink-0" />}
          title={
            isZh
              ? "Owner 直连校验 · 沙盒零副作用 · 版本锁"
              : "Direct Owner Auth · Zero-Side-Effect Sandbox · Optimistic Revision Lock"
          }
          description={
            isZh
              ? "所有调优仅针对 SOUL 与 Rules，评测期间绝不写客户记忆、不外发消息；Bot 终端不可代调。"
              : "Only SOUL and Rules are modified. Evaluation never writes memory or sends outbound messages; Bot terminals cannot invoke @botfather."
          }
        />

        {/* ── Mode Switcher + Target Bot Selector + Recent Sessions ── */}
        <CardFrame>
          <CardPanel className="flex flex-col gap-2.5 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SegmentedControl
                size="sm"
                aria-label={isZh ? "BotFather 工作模式" : "BotFather mode"}
                data-testid="botfather-mode-switcher"
              >
                <SegmentedControlItem
                  aria-pressed={mode === "debug"}
                  data-checked={mode === "debug" ? "" : undefined}
                  data-testid="botfather-mode-debug"
                  onClick={() => setMode("debug")}
                  className="text-xs"
                >
                  <Wrench className="size-3.5" />
                  <span>{isZh ? "调试 Bot" : "Debug"}</span>
                </SegmentedControlItem>
                <SegmentedControlItem
                  aria-pressed={mode === "tidy"}
                  data-checked={mode === "tidy" ? "" : undefined}
                  data-testid="botfather-mode-tidy"
                  onClick={() => setMode("tidy")}
                  className="text-xs"
                >
                  <Sparkles className="size-3.5" />
                  <span>{isZh ? "档案瘦身" : "Tidy"}</span>
                </SegmentedControlItem>
                <SegmentedControlItem
                  aria-pressed={mode === "ruminate"}
                  data-checked={mode === "ruminate" ? "" : undefined}
                  data-testid="botfather-mode-ruminate"
                  onClick={() => setMode("ruminate")}
                  className="text-xs"
                >
                  <History className="size-3.5" />
                  <span>{isZh ? "历史复盘" : "Ruminate"}</span>
                </SegmentedControlItem>
                <SegmentedControlItem
                  aria-pressed={mode === "create"}
                  data-checked={mode === "create" ? "" : undefined}
                  data-testid="botfather-mode-create"
                  onClick={() => setMode("create")}
                  className="text-xs"
                >
                  <Plus className="size-3.5" />
                  <span>{isZh ? "对话新建" : "Create"}</span>
                </SegmentedControlItem>
              </SegmentedControl>

              <div className="flex flex-wrap items-center gap-2">
                {mode !== "create" ? (
                  agents.length > 0 ? (
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-foreground-muted">
                        {isZh ? "目标 Bot" : "Target Bot"}
                      </span>
                      <Select
                        items={botSelectItems}
                        value={activeBot?.id ?? ""}
                        onValueChange={(val) => {
                          if (!val) return;
                          setSelectedBotId(String(val));
                        }}
                      >
                        <SelectTrigger
                          size="sm"
                          data-testid="botfather-bot-select"
                          className="min-w-[170px]"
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
                          {agents.map((agent) => (
                            <SelectItem key={agent.id} value={agent.id}>
                              {botSelectItems[agent.id]}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  ) : (
                    <Badge variant="warning" size="sm">
                      {isZh ? "暂无可调试 Bot" : "No Bots available"}
                    </Badge>
                  )
                ) : null}

                <Button
                  type="button"
                  variant="primary"
                  size="xs"
                  disabled={
                    busyAction !== null ||
                    (mode !== "create" && !activeBot) ||
                    (mode === "ruminate" && selectedTranscriptIds.length === 0)
                  }
                  data-testid="botfather-start-session-btn"
                  onClick={() =>
                    void startSession({
                      mode,
                      targetBotId: activeBot?.id ?? null,
                      prompt: composerText,
                      handoffContext: pendingHandoff,
                      sourceSessionIds:
                        mode === "ruminate" ? selectedTranscriptIds : undefined,
                    })
                  }
                  className="gap-1"
                >
                  {busyAction === "create-session" ? (
                    <Spinner className="size-3.5" />
                  ) : mode === "ruminate" ? (
                    <History className="size-3.5" />
                  ) : (
                    <FlaskConical className="size-3.5" />
                  )}
                  <span>
                    {mode === "tidy"
                      ? isZh
                        ? "开始瘦身诊断"
                        : "Start Tidy"
                      : mode === "ruminate"
                        ? isZh
                          ? "开始复盘挖矿"
                          : "Start Ruminate"
                        : mode === "create"
                          ? isZh
                            ? "生成新 Bot 草案"
                            : "Draft New Bot"
                          : isZh
                            ? "新建调试会话"
                            : "Start Debug"}
                  </span>
                </Button>
              </div>
            </div>

            {overview && overview.recent_sessions.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-border-outline/70 pt-2">
                <span className="text-tiny font-medium text-foreground-muted">
                  {isZh ? "最近会话：" : "Recent:"}
                </span>
                {overview.recent_sessions.slice(0, 5).map((item) => (
                  <Button
                    key={item.id}
                    type="button"
                    variant={session?.id === item.id ? "default" : "outline"}
                    size="xs"
                    data-testid={`botfather-recent-session-${item.id}`}
                    onClick={() => void handleLoadSession(item.id)}
                    className="h-6 max-w-[220px] truncate text-tiny"
                  >
                    <span className="truncate">
                      {item.title || item.target_bot_name || item.id}
                    </span>
                  </Button>
                ))}
              </div>
            ) : null}
          </CardPanel>
        </CardFrame>

        {/* ── Error / Status Banners ── */}
        {errorBanner ? (
          <NoticeBanner
            data-testid="botfather-error-banner"
            tone="danger"
            icon={<AlertTriangle className="size-4 shrink-0" />}
            title={errorBanner}
            actions={
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setErrorBanner(null)}
              >
                {isZh ? "关闭" : "Dismiss"}
              </Button>
            }
          />
        ) : null}

        {statusNotice ? (
          <NoticeBanner
            data-testid="botfather-status-banner"
            tone="success"
            icon={<CheckCircle2 className="size-4 shrink-0" />}
            title={statusNotice}
            actions={
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setStatusNotice(null)}
              >
                {isZh ? "关闭" : "Dismiss"}
              </Button>
            }
          />
        ) : null}

        {/* ── Ruminate Mode: Selectable Transcript Picker (1–5 sessions) ── */}
        {mode === "ruminate" ? (
          <CardFrame data-testid="botfather-ruminate-panel">
            <CardPanel className="flex flex-col gap-2.5 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <History className="size-4 text-brand" />
                  <span className="text-xs font-semibold text-foreground">
                    {isZh
                      ? "历史复盘挖矿 · 勾选 1–5 条历史会话"
                      : "Transcript Mining · Select 1–5 Past Sessions"}
                  </span>
                  <Badge
                    variant="brand"
                    size="sm"
                    data-testid="botfather-ruminate-safety-badge"
                  >
                    {isZh
                      ? "仅生成待审提案 · 绝不自动改写档案"
                      : "Proposals only · Never auto-writes dossier"}
                  </Badge>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-tiny text-foreground-muted">
                    {isZh
                      ? `已选 ${selectedTranscriptIds.length} / 5`
                      : `${selectedTranscriptIds.length} / 5 selected`}
                  </span>
                  <Button
                    type="button"
                    variant="primary"
                    size="xs"
                    disabled={
                      busyAction !== null ||
                      !activeBot ||
                      selectedTranscriptIds.length === 0
                    }
                    data-testid="botfather-start-ruminate-btn"
                    onClick={() =>
                      void startSession({
                        mode: "ruminate",
                        targetBotId: activeBot?.id ?? null,
                        prompt: composerText,
                        sourceSessionIds: selectedTranscriptIds,
                      })
                    }
                    className="gap-1"
                  >
                    {busyAction === "create-session" ? (
                      <Spinner className="size-3.5" />
                    ) : (
                      <Sparkles className="size-3.5" />
                    )}
                    <span>{isZh ? "开始复盘挖矿" : "Start Ruminate"}</span>
                  </Button>
                </div>
              </div>

              {loadingTranscripts ? (
                <div className="flex items-center gap-2 py-3 text-xs text-foreground-muted">
                  <Spinner className="size-3.5" />
                  <span>
                    {isZh ? "正在加载历史会话记录…" : "Loading recent transcripts…"}
                  </span>
                </div>
              ) : transcripts.length === 0 ? (
                <div
                  data-testid="botfather-ruminate-empty"
                  className="text-xs text-foreground-muted"
                >
                  {isZh
                    ? "该 Bot 暂无可供复盘的历史会话记录。"
                    : "No recent transcripts found for this Bot."}
                </div>
              ) : (
                <div className="flex max-h-60 flex-col gap-1.5 overflow-y-auto">
                  {transcripts.map((t) => {
                    const checked = selectedTranscriptIds.includes(t.session_id);
                    const disabled =
                      !checked && selectedTranscriptIds.length >= 5;
                    return (
                      <label
                        key={t.session_id}
                        data-testid={`botfather-transcript-row-${t.session_id}`}
                        className={cn(
                          "flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-outline bg-background px-3 py-2 text-xs",
                          disabled && "cursor-not-allowed opacity-60",
                        )}
                      >
                        <Checkbox
                          checked={checked}
                          disabled={disabled || busyAction !== null}
                          onCheckedChange={(val) =>
                            toggleTranscriptSelection(t.session_id, val === true)
                          }
                          className="mt-0.5"
                        />
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <FileText className="size-3.5 shrink-0 text-foreground-muted" />
                            <span className="truncate font-medium text-foreground">
                              {t.title || t.session_id}
                            </span>
                            <Badge variant="neutral" size="sm">
                              {isZh
                                ? `${t.message_count} 条消息`
                                : `${t.message_count} msgs`}
                            </Badge>
                          </div>
                          {t.preview ? (
                            <div className="line-clamp-2 text-sub text-foreground-muted">
                              {t.preview}
                            </div>
                          ) : null}
                        </div>
                      </label>
                    );
                  })}
                </div>
              )}
            </CardPanel>
          </CardFrame>
        ) : null}

        {/* ── Consecutive-Failure Incidents Strip (`active_incidents`) ── */}
        {activeIncidents.length > 0 ? (
          <CardFrame data-testid="botfather-incidents-section">
            <CardPanel className="flex flex-col gap-2 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <AlertTriangle className="size-4 text-danger" />
                  <span className="text-xs font-semibold text-foreground">
                    {isZh ? "连续失败告警" : "Consecutive Failure Incidents"}
                  </span>
                  <Badge
                    variant="danger"
                    size="sm"
                    data-testid="botfather-open-incidents-badge"
                  >
                    {isZh
                      ? `${overview?.open_incidents_count || activeIncidents.length} 项未恢复`
                      : `${overview?.open_incidents_count || activeIncidents.length} open`}
                  </Badge>
                </div>
                <span className="text-tiny text-foreground-muted">
                  {isZh
                    ? "严格区分引擎/基建故障与 Bot 自身失误，未知错误按 hard 处理且不归咎 Bot"
                    : "Separates engine/infra errors from Bot mistakes; unknown failures halt as hard"}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                {activeIncidents.map(renderIncidentCard)}
              </div>
            </CardPanel>
          </CardFrame>
        ) : null}

        {/* ── Pending High-Risk Action Approvals (`pending_approvals`) ── */}
        {pendingApprovals.length > 0 ? (
          <CardFrame data-testid="botfather-approvals-section">
            <CardPanel className="flex flex-col gap-2 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <ShieldAlert className="size-4 text-warning" />
                  <span className="text-xs font-semibold text-foreground">
                    {isZh ? "高危动作待审批" : "Pending High-Risk Approvals"}
                  </span>
                  <Badge
                    variant="warning"
                    size="sm"
                    data-testid="botfather-pending-approvals-badge"
                  >
                    {isZh
                      ? `${overview?.pending_approvals_count || pendingApprovals.length} 项待审`
                      : `${overview?.pending_approvals_count || pendingApprovals.length} pending`}
                  </Badge>
                  <Badge variant="neutral" size="sm">
                    {isZh ? "仅限 Owner 审批" : "Owner-only"}
                  </Badge>
                </div>
                <span className="text-tiny text-foreground-muted">
                  {isZh
                    ? "单次有效 · 执行时校验 payload_hash 与版本号"
                    : "Single-use · Revalidates payload_hash & revision on consume"}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                {pendingApprovals.map(renderApprovalCard)}
              </div>
            </CardPanel>
          </CardFrame>
        ) : null}

        {/* ── Overview / Hygiene Health Bar ── */}
        <CardFrame data-testid="botfather-hygiene-bar">
          <CardPanel className="flex flex-col gap-2 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-foreground">
                  {isZh ? "档案健康体检" : "SOUL & Rules Hygiene"}
                </span>
                {loadingOverview ? (
                  <Spinner className="size-3.5" />
                ) : (overview?.needs_tidy_count ?? 0) > 0 ? (
                  <Badge variant="warning" size="sm" data-testid="botfather-needs-tidy-badge">
                    {isZh
                      ? `${overview?.needs_tidy_count} 个 Bot 建议瘦身`
                      : `${overview?.needs_tidy_count} need tidy`}
                  </Badge>
                ) : (
                  <Badge variant="success" size="sm">
                    {isZh ? "全部健康" : "All clean"}
                  </Badge>
                )}
              </div>
              {!withDetailBar ? (
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  disabled={scanningTidy}
                  data-testid="botfather-tidy-scan-btn"
                  onClick={() => void handleScanAll()}
                  className="gap-1"
                >
                  {scanningTidy ? (
                    <Spinner className="size-3" />
                  ) : (
                    <RefreshCw className="size-3" />
                  )}
                  <span>{isZh ? "扫描全部 Bot" : "Scan all Bots"}</span>
                </Button>
              ) : null}
            </div>

            {hygieneNeedsTidy.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                {hygieneNeedsTidy.map(renderHygieneCard)}
              </div>
            ) : !loadingOverview ? (
              <div className="text-xs text-foreground-muted">
                {isZh
                  ? "暂未发现 SOUL 过长、规则重复或冲突的 Bot。你仍可随时点击上方「档案瘦身」手动整理。"
                  : "No bloated SOULs, duplicate rules, or conflicts detected. You can still run Tidy anytime."}
              </div>
            ) : null}
          </CardPanel>
        </CardFrame>

        {/* ── Main Responsive 2-Column Workspace ── */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 @[920px]:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
          {/* ── Column 1: Interactive Conversation ── */}
          <CardFrame className="flex min-h-[380px] flex-col overflow-hidden">
            <CardPanel
              data-testid="botfather-conversation"
              className="flex min-h-0 flex-1 flex-col gap-3 p-3"
            >
              <div className="flex items-center justify-between gap-2 border-b border-border-outline/70 pb-2">
                <div className="flex min-w-0 items-center gap-2">
                  <Bot className="size-4 shrink-0 text-brand" />
                  <span className="truncate text-xs font-semibold text-foreground">
                    {session?.title ||
                      (isZh ? "@botfather 调优对话" : "@botfather Conversation")}
                  </span>
                </div>
                {session ? (
                  <Badge variant="neutral" size="sm">
                    {session.status}
                  </Badge>
                ) : null}
              </div>

              {pendingHandoff.length > 0 ? (
                <NoticeBanner
                  data-testid="botfather-handoff-banner"
                  tone="brand"
                  title={
                    isZh
                      ? `已携带 ${pendingHandoff.length} 条试考上下文，将自动作为只读数据隔离分析`
                      : `Attached ${pendingHandoff.length} debug turn(s) as isolated read-only context`
                  }
                />
              ) : null}

              <div className="flex min-h-[180px] flex-1 flex-col gap-2 overflow-y-auto">
                {!session || session.messages.length === 0 ? (
                  <div
                    data-testid="botfather-empty-conversation"
                    className="m-auto flex max-w-sm flex-col items-center gap-2 py-6 text-center"
                  >
                    <Sparkles className="size-5 text-brand" />
                    <div className="text-xs font-semibold text-foreground">
                      {mode === "create"
                        ? isZh
                          ? "用自然语言描述你想新建的智能体"
                          : "Describe the new agent you want to draft"
                        : mode === "tidy"
                          ? isZh
                            ? "点击「开始瘦身诊断」或说明你的整理重点"
                            : "Start Tidy or describe what you want cleaned up"
                          : mode === "ruminate"
                            ? isZh
                              ? "在上方勾选 1–5 条历史会话并点击「开始复盘挖矿」"
                              : "Select 1–5 transcripts above and click Start Ruminate"
                            : isZh
                              ? "告诉我这个 Bot 哪里表现不理想"
                              : "Tell @botfather what went wrong with this Bot"}
                    </div>
                    <div className="text-sub leading-relaxed text-foreground-muted">
                      {isZh
                        ? "我会先生成诊断与测试用例，等你冻结并在零副作用沙盒里跑完 A/B 对比，再原子写入档案。"
                        : "I will diagnose, generate a test suite you freeze, run zero-side-effect A/B evaluation, and apply atomically."}
                    </div>
                  </div>
                ) : (
                  session.messages.map((msg) => (
                    <div
                      key={msg.id}
                      data-testid={`botfather-msg-${msg.role}`}
                      className={cn(
                        "max-w-[92%] rounded-xl border px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap break-words",
                        msg.role === "user"
                          ? "ml-auto border-brand/25 bg-brand/8 text-foreground"
                          : "mr-auto border-border-outline bg-background text-foreground",
                      )}
                    >
                      <div className="mb-0.5 text-tiny font-semibold uppercase tracking-wide text-foreground-muted">
                        {msg.role === "user"
                          ? isZh
                            ? "你 (Owner)"
                            : "You (Owner)"
                          : "@botfather"}
                      </div>
                      {msg.text}
                    </div>
                  ))
                )}
              </div>

              {/* Quick prompt chips */}
              <div className="flex flex-wrap gap-1.5">
                {quickChips.map((chip) => (
                  <Button
                    key={chip}
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={busyAction !== null}
                    onClick={() => void handleSendMessage(chip)}
                    className="h-6 text-tiny"
                  >
                    {chip}
                  </Button>
                ))}
              </div>

              {/* Composer */}
              <div className="flex items-end gap-2 border-t border-border-outline/70 pt-2">
                <Textarea
                  value={composerText}
                  onChange={(e) => setComposerText(e.target.value)}
                  onKeyDown={(e) => {
                    if (isImeComposingEvent(e)) return;
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault();
                      void handleSendMessage();
                    }
                  }}
                  rows={2}
                  data-testid="botfather-composer-input"
                  placeholder={
                    mode === "create"
                      ? isZh
                        ? "例如：帮我建一个专注英文询盘报价的销售助手，必须先问箱重和邮编…"
                        : "e.g. Draft an English sales Bot that asks weight & zip before quoting…"
                      : isZh
                        ? "输入调优要求或追问（⌘/Ctrl + Enter 发送）…"
                        : "Describe the issue or refinement (⌘/Ctrl + Enter to send)…"
                  }
                  className="min-w-0 flex-1 resize-none"
                />
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={busyAction !== null || !composerText.trim()}
                  data-testid="botfather-send-btn"
                  onClick={() => void handleSendMessage()}
                  className="shrink-0 gap-1"
                >
                  {busyAction === "send-message" ? (
                    <Spinner className="size-3.5" />
                  ) : (
                    <Send className="size-3.5" />
                  )}
                  <span>{isZh ? "发送" : "Send"}</span>
                </Button>
              </div>
            </CardPanel>
          </CardFrame>

          {/* ── Column 2: 4-Step Eval & Patch Card (or Create Draft Card) ── */}
          <div className="flex min-w-0 flex-col gap-3">
            {!session ? (
              <CardFrame>
                <CardPanel
                  data-testid="botfather-workflow-placeholder"
                  className="flex flex-col items-center justify-center gap-2 py-12 text-center"
                >
                  <FlaskConical className="size-6 text-foreground-muted" />
                  <div className="text-xs font-semibold text-foreground">
                    {isZh
                      ? "四步可控调优工作流"
                      : "4-Step Controlled Tuning Workflow"}
                  </div>
                  <div className="max-w-sm text-sub leading-relaxed text-foreground-muted">
                    {isZh
                      ? "1. 诊断与安全扫描 → 2. 冻结测试用例 → 3. 零副作用沙盒 A/B 评测 → 4. 查看 Diff、原子应用与一键回滚"
                      : "1. Diagnose & Guard → 2. Freeze Suite → 3. Zero-Side-Effect A/B Eval → 4. Diff, Atomic Apply & Rollback"}
                  </div>
                </CardPanel>
              </CardFrame>
            ) : session.mode === "create" ? (
              <CardFrame data-testid="botfather-create-draft-card">
                <CardPanel className="flex flex-col gap-3 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-outline/70 pb-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="size-4 text-brand" />
                      <span className="text-xs font-semibold text-foreground">
                        {isZh ? "新智能体草案预览" : "Drafted New Agent"}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid="botfather-copy-draft-btn"
                        onClick={() => void handleCopyCreateDraft()}
                        className="gap-1"
                      >
                        {copiedDraft ? (
                          <Check className="size-3.5 text-success" />
                        ) : (
                          <Copy className="size-3.5" />
                        )}
                        <span>
                          {copiedDraft
                            ? isZh
                              ? "已复制草案"
                              : "Copied"
                            : isZh
                              ? "复制草案"
                              : "Copy draft"}
                        </span>
                      </Button>
                      {onCreateFromDraft ? (
                        <Button
                          type="button"
                          variant="primary"
                          size="xs"
                          data-testid="botfather-create-from-draft-btn"
                          onClick={() =>
                            onCreateFromDraft(buildCreateDraftFromSession(session))
                          }
                          className="gap-1"
                        >
                          <Plus className="size-3.5" />
                          <span>
                            {isZh ? "前往新建智能体" : "Create Agent from Draft"}
                          </span>
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {session.security_warnings.length > 0 ? (
                    <NoticeBanner
                      data-testid="botfather-security-warnings-banner"
                      tone="danger"
                      icon={<ShieldAlert className="size-4 shrink-0" />}
                      title={
                        isZh
                          ? "安全提示：已隔离可疑输入指令"
                          : "Security warning: untrusted prompt isolated"
                      }
                      description={session.security_warnings.join(" · ")}
                    />
                  ) : null}

                  <div className="grid grid-cols-1 gap-2 @[520px]:grid-cols-3">
                    <div className="rounded-lg border border-border-outline bg-background p-2.5">
                      <div className="text-tiny text-foreground-muted">
                        {isZh ? "建议名称" : "Name"}
                      </div>
                      <div className="mt-0.5 text-xs font-semibold text-foreground">
                        {session.draft_name || "—"}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border-outline bg-background p-2.5">
                      <div className="text-tiny text-foreground-muted">
                        @handle
                      </div>
                      <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                        {session.draft_handle ? `@${session.draft_handle}` : "—"}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border-outline bg-background p-2.5">
                      <div className="text-tiny text-foreground-muted">
                        {isZh ? "角色定位" : "Role"}
                      </div>
                      <div className="mt-0.5 text-xs font-semibold text-foreground">
                        {session.draft_role || "—"}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-border-outline bg-background p-3">
                    <div className="mb-1 text-tiny font-semibold text-foreground-secondary">
                      {isZh ? "草案人设 (SOUL)" : "Draft SOUL"}
                    </div>
                    <div className="whitespace-pre-wrap text-xs leading-relaxed text-foreground">
                      {session.candidate_soul || (isZh ? "（暂无）" : "(empty)")}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <div className="text-tiny font-semibold text-foreground-secondary">
                      {isZh
                        ? `初始规则 (${session.candidate_rules.length})`
                        : `Starter Rules (${session.candidate_rules.length})`}
                    </div>
                    {session.candidate_rules.map((op, idx) => (
                      <div
                        key={`create-rule-${idx}`}
                        className="flex items-start gap-2 rounded-lg border border-border-outline bg-background px-3 py-2 text-xs text-foreground"
                      >
                        <Badge variant="success" size="sm">
                          #{idx + 1}
                        </Badge>
                        <span className="flex-1 leading-relaxed">
                          {op.after_text ?? op.before_text ?? ""}
                        </span>
                      </div>
                    ))}
                  </div>
                </CardPanel>
              </CardFrame>
            ) : (
              <>
                {/* ── Step 1: Diagnosis / Hygiene Findings + Security Warnings ── */}
                <CardFrame data-testid="botfather-step-1">
                  <CardPanel className="flex flex-col gap-2 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-semibold text-foreground">
                          {isZh
                            ? "Step 1 · 诊断结论与安全校验"
                            : "Step 1 · Diagnosis & Safety"}
                        </span>
                        {session.mode === "ruminate" ? (
                          <Badge
                            variant="brand"
                            size="sm"
                            data-testid="botfather-ruminate-proposal-badge"
                          >
                            {isZh
                              ? "仅生成待审提案 · 绝不自动改写档案"
                              : "Proposals only · Never auto-writes dossier"}
                          </Badge>
                        ) : null}
                      </div>
                      <Badge variant="neutral" size="sm">
                        {isZh
                          ? `基于档案 v${session.base_dossier_version}`
                          : `Base v${session.base_dossier_version}`}
                      </Badge>
                    </div>

                    {session.security_warnings.length > 0 ? (
                      <NoticeBanner
                        data-testid="botfather-security-warnings-banner"
                        tone="danger"
                        icon={<ShieldAlert className="size-4 shrink-0" />}
                        title={
                          isZh
                            ? "检测到疑似提示词注入，已作为只读数据隔离"
                            : "Potential prompt injection detected and isolated as data"
                        }
                        description={session.security_warnings.join(" · ")}
                      />
                    ) : null}

                    {session.diagnosis_findings.length > 0 ? (
                      <ul className="m-0 flex list-disc flex-col gap-1 pl-4 text-xs leading-relaxed text-foreground-secondary">
                        {session.diagnosis_findings.map((finding, i) => (
                          <li key={`finding-${i}`}>{finding}</li>
                        ))}
                      </ul>
                    ) : (
                      <div className="text-xs text-foreground-muted">
                        {isZh
                          ? "暂无额外诊断条目，可继续在左侧对话补充问题现象。"
                          : "No findings yet. Describe symptoms in the conversation on the left."}
                      </div>
                    )}
                  </CardPanel>
                </CardFrame>

                {/* ── Step 2: Test Suite Editor + Freeze ── */}
                <CardFrame data-testid="botfather-step-2">
                  <CardPanel className="flex flex-col gap-2.5 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-foreground">
                          {isZh
                            ? `Step 2 · 评测用例集 (${session.frozen_suite.length})`
                            : `Step 2 · Test Suite (${session.frozen_suite.length})`}
                        </span>
                        {isFrozen ? (
                          <Badge variant="brand" size="sm" data-testid="botfather-frozen-badge">
                            <Lock className="mr-0.5 size-3" />
                            {isZh ? "已冻结" : "Frozen"}
                          </Badge>
                        ) : (
                          <Badge variant="neutral" size="sm">
                            {isZh ? "编辑中" : "Editable"}
                          </Badge>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {!isFrozen ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            data-testid="botfather-add-case-toggle"
                            onClick={() => setAddingCase((prev) => !prev)}
                            className="gap-1"
                          >
                            <Plus className="size-3.5" />
                            <span>{isZh ? "新增用例" : "Add case"}</span>
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant={isFrozen ? "outline" : "primary"}
                          size="xs"
                          disabled={
                            busyAction !== null ||
                            session.frozen_suite.length === 0
                          }
                          data-testid={
                            isFrozen
                              ? "botfather-unfreeze-btn"
                              : "botfather-freeze-btn"
                          }
                          onClick={() => void handleFreezeToggle()}
                          className="gap-1"
                        >
                          {busyAction === "freeze" || busyAction === "unfreeze" ? (
                            <Spinner className="size-3.5" />
                          ) : isFrozen ? (
                            <LockOpen className="size-3.5" />
                          ) : (
                            <Lock className="size-3.5" />
                          )}
                          <span>
                            {isFrozen
                              ? isZh
                                ? "解锁重编"
                                : "Unfreeze"
                              : isZh
                                ? "🔒 冻结测试用例"
                                : "🔒 Freeze Suite"}
                          </span>
                        </Button>
                      </div>
                    </div>

                    {addingCase && !isFrozen ? (
                      <div
                        data-testid="botfather-add-case-form"
                        className="flex flex-col gap-2 rounded-lg border border-border-outline bg-background p-2.5"
                      >
                        <Input
                          size="sm"
                          value={newCaseTitle}
                          onChange={(e) => setNewCaseTitle(e.target.value)}
                          placeholder={
                            isZh ? "用例名称（可选）" : "Case title (optional)"
                          }
                        />
                        <Textarea
                          rows={2}
                          value={newCasePrompt}
                          onChange={(e) => setNewCasePrompt(e.target.value)}
                          placeholder={
                            isZh ? "测试输入提问…" : "Test prompt input…"
                          }
                        />
                        <Input
                          size="sm"
                          value={newCaseCriteria}
                          onChange={(e) => setNewCaseCriteria(e.target.value)}
                          placeholder={
                            isZh
                              ? "期望满足的标准（如：先问箱重再报价）"
                              : "Expected criteria…"
                          }
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="flex cursor-pointer items-center gap-1.5 text-xs text-foreground-secondary">
                            <Checkbox
                              checked={newCaseRequiresLiveTool}
                              onCheckedChange={(checked) =>
                                setNewCaseRequiresLiveTool(checked === true)
                              }
                            />
                            <span>
                              {isZh
                                ? "依赖实时工具（无 mock 时标为 inconclusive）"
                                : "Requires live tool (inconclusive without mock)"}
                            </span>
                          </label>
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => setAddingCase(false)}
                            >
                              {isZh ? "取消" : "Cancel"}
                            </Button>
                            <Button
                              type="button"
                              variant="primary"
                              size="xs"
                              disabled={!newCasePrompt.trim() || busyAction !== null}
                              onClick={() => void handleAddCustomCase()}
                            >
                              {isZh ? "加入用例集" : "Save case"}
                            </Button>
                          </div>
                        </div>
                      </div>
                    ) : null}

                    <div className="flex flex-col gap-1.5">
                      {session.frozen_suite.map((tc) => (
                        <div
                          key={tc.id}
                          data-testid={`botfather-suite-case-${tc.id}`}
                          className="flex items-start gap-2 rounded-lg border border-border-outline bg-background px-3 py-2 text-xs"
                        >
                          <Checkbox
                            checked={tc.enabled}
                            disabled={isFrozen || busyAction !== null}
                            onCheckedChange={(checked) =>
                              void handleToggleCase(tc.id, checked === true)
                            }
                            className="mt-0.5"
                          />
                          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-foreground">
                                {tc.title}
                              </span>
                              <Badge variant="neutral" size="sm">
                                {tc.category}
                              </Badge>
                              {tc.requires_live_tool ? (
                                <Badge variant="warning" size="sm">
                                  {isZh ? "实时工具" : "Live tool"}
                                </Badge>
                              ) : null}
                            </div>
                            <div className="text-sub text-foreground-secondary">
                              {tc.prompt}
                            </div>
                            {tc.expected_criteria ? (
                              <div className="text-tiny text-foreground-muted">
                                {isZh ? "期望：" : "Expect: "}
                                {tc.expected_criteria}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  </CardPanel>
                </CardFrame>

                {/* ── Step 3: Zero-Side-Effect Sandbox A/B Evaluation ── */}
                <CardFrame data-testid="botfather-step-3">
                  <CardPanel className="flex flex-col gap-2.5 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {isZh
                          ? "Step 3 · 零副作用沙盒 A/B 评测"
                          : "Step 3 · Sandbox A/B Evaluation"}
                      </span>
                      <Button
                        type="button"
                        variant="primary"
                        size="xs"
                        disabled={!isFrozen || busyAction !== null}
                        data-testid="botfather-evaluate-btn"
                        onClick={() => void handleEvaluate()}
                        className="gap-1"
                      >
                        {busyAction === "evaluate" ? (
                          <Spinner className="size-3.5" />
                        ) : (
                          <Play className="size-3.5" />
                        )}
                        <span>
                          {isZh
                            ? "▶ 零副作用沙盒 A/B 评测"
                            : "▶ Run Sandbox A/B Eval"}
                        </span>
                      </Button>
                    </div>

                    {!evalReport ? (
                      <div className="text-xs text-foreground-muted">
                        {isFrozen
                          ? isZh
                            ? "测试用例已冻结，点击上方按钮在零副作用沙盒中对比当前档案与候选补丁。"
                            : "Suite frozen. Run evaluation to compare Baseline vs Candidate."
                          : isZh
                            ? "请先在 Step 2 冻结测试用例，再运行 A/B 评测。"
                            : "Freeze the test suite in Step 2 before running A/B evaluation."}
                      </div>
                    ) : (
                      <>
                        {/* Scorecard */}
                        <div
                          data-testid="botfather-scorecard"
                          className="grid grid-cols-2 gap-2 @[560px]:grid-cols-4"
                        >
                          <div className="rounded-lg border border-border-outline bg-background p-2">
                            <div className="text-tiny text-foreground-muted">
                              Baseline → Candidate
                            </div>
                            <div className="mt-0.5 text-sm font-semibold text-foreground">
                              {evalReport.baseline_passed} →{" "}
                              {evalReport.candidate_passed} /{" "}
                              {evalReport.total_evaluated}
                            </div>
                          </div>
                          <div className="rounded-lg border border-border-outline bg-background p-2">
                            <div className="text-tiny text-foreground-muted">
                              {isZh ? "固定修复 / 回归" : "Fixed / Regressions"}
                            </div>
                            <div className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold">
                              <span className="text-success">
                                +{evalReport.fixed_count}
                              </span>
                              <span className="text-foreground-muted">/</span>
                              <span
                                className={
                                  evalReport.regression_count > 0
                                    ? "text-danger"
                                    : "text-success"
                                }
                              >
                                {evalReport.regression_count}{" "}
                                {isZh ? "回归" : "reg"}
                              </span>
                            </div>
                          </div>
                          <div className="rounded-lg border border-border-outline bg-background p-2">
                            <div className="text-tiny text-foreground-muted">
                              Inconclusive
                            </div>
                            <div className="mt-0.5 text-sm font-semibold text-warning">
                              {evalReport.inconclusive_count}
                            </div>
                          </div>
                          <div className="rounded-lg border border-border-outline bg-background p-2">
                            <div className="text-tiny text-foreground-muted">
                              {isZh ? "SOUL 字数 / 规则条数" : "SOUL / Rules"}
                            </div>
                            <div className="mt-0.5 text-xs font-semibold text-foreground">
                              {evalReport.soul_chars_before} →{" "}
                              {evalReport.soul_chars_after}
                              {" · "}
                              {evalReport.rules_count_before} →{" "}
                              {evalReport.rules_count_after}
                            </div>
                          </div>
                        </div>

                        {/* Expandable per-case comparisons */}
                        <div className="flex flex-col gap-1.5">
                          {evalReport.cases.map(renderEvalCaseRow)}
                        </div>
                      </>
                    )}
                  </CardPanel>
                </CardFrame>

                {/* ── Step 4: SOUL & Rules Diff Viewer + Apply / Rollback ── */}
                <CardFrame data-testid="botfather-step-4">
                  <CardPanel className="flex flex-col gap-3 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {isZh
                          ? "Step 4 · SOUL & Rules 变更审查与发布"
                          : "Step 4 · SOUL & Rules Diff & Apply"}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {activeRollbackPatchId ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="xs"
                            disabled={busyAction !== null}
                            data-testid="botfather-rollback-btn"
                            onClick={() => void handleRollback()}
                            className="gap-1"
                          >
                            {busyAction === "rollback" ? (
                              <Spinner className="size-3.5" />
                            ) : (
                              <RotateCcw className="size-3.5" />
                            )}
                            <span>{isZh ? "↩ 一键回滚" : "↩ Rollback"}</span>
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="primary"
                          size="xs"
                          disabled={
                            busyAction !== null ||
                            session.revision_stale ||
                            session.status === "applied"
                          }
                          data-testid="botfather-apply-btn"
                          onClick={() => void handleApplyPatch()}
                          className="gap-1"
                        >
                          {busyAction === "apply" ? (
                            <Spinner className="size-3.5" />
                          ) : (
                            <Check className="size-3.5" />
                          )}
                          <span>
                            {session.status === "applied"
                              ? isZh
                                ? "已应用"
                                : "Applied"
                              : isZh
                                ? "确认应用"
                                : "Confirm & Apply"}
                          </span>
                        </Button>
                        {session.target_bot_id && onOpenBotChat ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            onClick={() =>
                              onOpenBotChat(session.target_bot_id!)
                            }
                          >
                            {isZh ? "打开 Bot 对话" : "Open Bot Chat"}
                          </Button>
                        ) : null}
                      </div>
                    </div>

                    {session.revision_stale ? (
                      <NoticeBanner
                        data-testid="botfather-revision-stale-banner"
                        tone="danger"
                        icon={<AlertTriangle className="size-4 shrink-0" />}
                        title={
                          isZh
                            ? `档案版本已过期（v${session.base_dossier_version} → v${session.current_dossier_version}）`
                            : `Stale dossier revision (v${session.base_dossier_version} → v${session.current_dossier_version})`
                        }
                        description={
                          isZh
                            ? "为防止覆盖并发修改，版本锁已禁止直接应用此旧补丁，请基于最新档案重新生成会话。"
                            : "Optimistic version lock blocks applying stale patches. Start a fresh session against the latest dossier."
                        }
                      />
                    ) : null}

                    {/* SOUL Diff */}
                    <div className="grid grid-cols-1 gap-2 @[640px]:grid-cols-2">
                      <div className="rounded-lg border border-border-outline bg-background p-2.5">
                        <div className="mb-1 flex items-center justify-between text-tiny font-semibold text-foreground-muted">
                          <span>{isZh ? "当前 SOUL" : "Current SOUL"}</span>
                          <span>{session.base_soul.length}c</span>
                        </div>
                        <div className="max-h-40 overflow-y-auto whitespace-pre-wrap text-sub leading-relaxed text-foreground-secondary">
                          {session.base_soul || (isZh ? "（空）" : "(empty)")}
                        </div>
                      </div>
                      <div className="rounded-lg border border-brand/25 bg-brand/5 p-2.5">
                        <div className="mb-1 flex items-center justify-between text-tiny font-semibold text-brand">
                          <span>{isZh ? "候选 SOUL" : "Candidate SOUL"}</span>
                          <span>{session.candidate_soul.length}c</span>
                        </div>
                        <div className="max-h-40 overflow-y-auto whitespace-pre-wrap text-sub leading-relaxed text-foreground">
                          {session.candidate_soul ||
                            (isZh ? "（空）" : "(empty)")}
                        </div>
                      </div>
                    </div>

                    {/* Rules Diff */}
                    <div className="flex flex-col gap-1.5">
                      <div className="text-tiny font-semibold text-foreground-secondary">
                        {isZh
                          ? `Rules 变更明细 (${session.candidate_rules.length})`
                          : `Rules Diff (${session.candidate_rules.length})`}
                      </div>
                      {session.candidate_rules.length === 0 ? (
                        <div className="text-xs text-foreground-muted">
                          {isZh ? "无规则变更" : "No rule changes."}
                        </div>
                      ) : (
                        session.candidate_rules.map((op, idx) => {
                          const meta = ruleOpLabel(op.op, isZh);
                          return (
                            <div
                              key={`rule-op-${op.rule_id ?? idx}-${idx}`}
                              data-testid={`botfather-rule-op-${op.op}`}
                              className="flex flex-col gap-1 rounded-lg border border-border-outline bg-background px-3 py-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Badge variant={meta.variant} size="sm">
                                  {meta.label}
                                </Badge>
                                {op.protected ? (
                                  <Badge
                                    variant="warning"
                                    size="sm"
                                    data-testid="botfather-protected-rule-badge"
                                  >
                                    {isZh ? "🔒 锁定保护" : "🔒 Protected"}
                                  </Badge>
                                ) : null}
                                {op.reason ? (
                                  <span className="text-tiny text-foreground-muted">
                                    {op.reason}
                                  </span>
                                ) : null}
                              </div>
                              {op.before_text && op.op !== "keep" ? (
                                <div className="text-sub text-foreground-muted line-through">
                                  {op.before_text}
                                </div>
                              ) : null}
                              {op.after_text ? (
                                <div className="text-sub leading-relaxed text-foreground">
                                  {op.after_text}
                                </div>
                              ) : op.op === "keep" && op.before_text ? (
                                <div className="text-sub leading-relaxed text-foreground">
                                  {op.before_text}
                                </div>
                              ) : null}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </CardPanel>
                </CardFrame>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default PrecisionBotFatherStudio;
