import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Crown,
  GraduationCap,
  Loader2,
  MessageSquare,
  Pencil,
  Pin,
  PinOff,
  Quote,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import {
  acceptSoul,
  bindBotSessionScope,
  confirmRule,
  forgetMemory,
  getSoul,
  getTerminalDossier,
  listBotMemoryScopes,
  listMemories,
  listRules,
  rejectRule,
  rejectSoul,
  removeRule,
  restoreMemory,
  searchBotMemories,
  setMemoryPinned,
  type BotMemoryScope,
  type MemoryRow,
  type RuleRow,
  type SoulRow,
} from "@/lib/botDossierApi";
import { useI18n } from "@/lib/i18n";
import {
  odkQueryClient,
  odkQueryKeys,
  setSharedQueryData,
} from "@/lib/queryClient";
import {
  patchTerminalBot,
  sendToBot,
  type TerminalBot,
} from "@/lib/terminalBotsApi";
import {
  Badge,
  Button,
  Input,
  Popover,
  PopoverDescription,
  PopoverPopup,
  PopoverTitle,
  PopoverTrigger,
  SearchInput,
  SectionCard,
  SegmentedControl,
  SegmentedControlItem,
  Switch,
  useConfirmDelete,
} from "@/components/odk-ui";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import {
  fetchBotLearningSnapshot,
  PrecisionBotLearningTab,
  type BotLearningCache,
} from "./PrecisionBotLearningTab.web";
import { PrecisionBotSharesSection } from "./PrecisionBotShareDialog.web";
import { PrecisionBotSkillsSection } from "./PrecisionBotSkillsSection.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export type DossierSubTab = "soul" | "rules" | "memory" | "learning";

export type DossierPanelSection = "all" | "instructions" | "memory";

export interface PrecisionAgentDossierPanelProps {
  agent: PrecisionAgentMember;
  /** Currently focused terminal session id, used to inspect/bind its customer memory scope. */
  activeTerminalId?: string | null;
  /** Optional title of the currently focused thread. */
  activeThreadTitle?: string | null;
  /** Optional initial/requested sub-tab to focus (e.g. from Bot Settings Drawer). */
  initialTab?: DossierSubTab;
  /** Optional monotonic focus sequence to re-focus the same `initialTab`. */
  initialTabSeq?: number;
  /**
   * Focused section mode for embedding directly inside the unified Agent Settings page:
   * - `"all"` (default): standalone sidebar panel with header, shares, skills, and sub-tabs.
   * - `"instructions"`: stacked SOUL + Rules cards (zero nested sub-tabs).
   * - `"memory"`: stacked Memory + Self-Learning cards (zero nested sub-tabs).
   */
  section?: DossierPanelSection;
  /** Sends a conversational prompt to this Bot so it interviews the user and updates its own dossier via CLI/MCP. */
  onPromptBot?: (prompt: string) => void;
  /** Opens the Edit Agent dialog for name, avatar, role, space, and sleep settings. */
  onEditProfile?: () => void;
  /** Opens @botfather Studio focused on tuning or tidying this Bot's SOUL & Rules. */
  onOpenBotFather?: (opts: {
    botId: string;
    mode?: "debug" | "tidy";
    handoffContext?: string[];
  }) => void;
}

type MemoryScopeFilter = "all" | "global" | string;

interface AgentDossierCache {
  soul: SoulRow | null;
  rules: RuleRow[];
  memories: MemoryRow[];
  scopes: BotMemoryScope[];
}

const EMPTY_DOSSIER: AgentDossierCache = {
  soul: null,
  rules: [],
  memories: [],
  scopes: [],
};

export interface MemoryScopeOption {
  scopeKey: string;
  label: string;
  count: number;
}

export function stripMemoryScopePrefix(scopeKey: string): string {
  const trimmed = scopeKey.trim();
  if (/^customer:/i.test(trimmed)) return trimmed.slice(9);
  if (/^c:/i.test(trimmed)) return trimmed.slice(2);
  return trimmed;
}

export function buildMemoryScopeOptions(
  scopes: readonly BotMemoryScope[],
  activeMemories: readonly MemoryRow[],
): MemoryScopeOption[] {
  const counts = new Map<string, number>();
  for (const mem of activeMemories) {
    const key = mem.scope_key?.trim();
    if (key) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const byKey = new Map<string, MemoryScopeOption>();
  for (const scope of scopes) {
    const key = scope.scope_key.trim();
    if (!key) continue;
    byKey.set(key, {
      scopeKey: key,
      label: scope.label.trim() || stripMemoryScopePrefix(key),
      count: counts.get(key) ?? scope.memory_count ?? 0,
    });
  }
  for (const [key, count] of counts.entries()) {
    if (!byKey.has(key)) {
      byKey.set(key, {
        scopeKey: key,
        label: stripMemoryScopePrefix(key),
        count,
      });
    }
  }
  return Array.from(byKey.values());
}

export function filterMemoriesClientSide(
  memories: readonly MemoryRow[],
  scopeFilter: MemoryScopeFilter,
  query: string,
): MemoryRow[] {
  const trimmed = query.trim().toLowerCase();
  const terms = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
  return memories.filter((mem) => {
    if (scopeFilter === "global") {
      if (mem.scope_key?.trim()) return false;
    } else if (scopeFilter !== "all") {
      if (mem.scope_key?.trim() !== scopeFilter) return false;
    }
    if (terms.length === 0) return true;
    const haystack = `${mem.topic}\n${mem.text}\n${mem.evidence ?? ""}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export function PrecisionAgentDossierPanel({
  agent,
  activeTerminalId,
  activeThreadTitle,
  initialTab,
  initialTabSeq,
  section = "all",
  onPromptBot,
  onEditProfile,
  onOpenBotFather,
}: PrecisionAgentDossierPanelProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [subTab, setSubTab] = useState<DossierSubTab>(initialTab ?? "soul");
  const [learningCountOverride, setLearningCountOverride] = useState<number | null>(
    null,
  );
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (initialTab) {
      setSubTab(initialTab);
    }
  }, [initialTab, initialTabSeq]);
  const [scopeFilter, setScopeFilter] = useState<MemoryScopeFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [serverSearchResults, setServerSearchResults] = useState<MemoryRow[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [expandedEvidenceIds, setExpandedEvidenceIds] = useState<Record<string, boolean>>({});
  const [scopePopoverOpen, setScopePopoverOpen] = useState(false);
  const [newScopeLabel, setNewScopeLabel] = useState("");
  const [bindingScope, setBindingScope] = useState(false);
  const [boundScopeOverrides, setBoundScopeOverrides] = useState<
    Record<string, { scopeKey: string | null; scopeLabel?: string | null }>
  >({});

  const dossierQuery = useQuery<AgentDossierCache>(
    {
      queryKey: odkQueryKeys.agentDossier(agent.id),
      staleTime: 30_000,
      queryFn: async () => {
        const [soulRes, rulesRes, memRes, scopesRes] = await Promise.all([
          getSoul(agent.id).catch(() => null),
          listRules(agent.id).catch(() => [] as RuleRow[]),
          listMemories(agent.id, true).catch(() => [] as MemoryRow[]),
          listBotMemoryScopes(agent.id).catch(() => [] as BotMemoryScope[]),
        ]);
        return {
          soul: soulRes,
          rules: rulesRes.filter(
            (r) => r.status === "active" || r.status === "proposed",
          ),
          memories: memRes,
          scopes: scopesRes,
        };
      },
    },
    odkQueryClient,
  );

  const loading = dossierQuery.isPending && !dossierQuery.data;
  const soul = dossierQuery.data?.soul ?? null;
  const rules = dossierQuery.data?.rules ?? EMPTY_DOSSIER.rules;
  const memories = dossierQuery.data?.memories ?? EMPTY_DOSSIER.memories;
  const scopes = dossierQuery.data?.scopes ?? EMPTY_DOSSIER.scopes;

  const learningSummaryQuery = useQuery<BotLearningCache>(
    {
      queryKey: odkQueryKeys.botLearning(agent.id),
      staleTime: 20_000,
      queryFn: ({ signal }) => fetchBotLearningSnapshot(agent.id, signal),
    },
    odkQueryClient,
  );
  const learningActiveCount =
    learningSummaryQuery.data?.supported
      ? (learningCountOverride ?? learningSummaryQuery.data.counts.active)
      : null;

  const setSoul = useCallback(
    (next: SoulRow | null) => {
      setSharedQueryData<AgentDossierCache>(
        odkQueryKeys.agentDossier(agent.id),
        (prev) => ({ ...prev, soul: next }),
        EMPTY_DOSSIER,
      );
    },
    [agent.id],
  );
  const setRules = useCallback(
    (updater: (prev: RuleRow[]) => RuleRow[]) => {
      setSharedQueryData<AgentDossierCache>(
        odkQueryKeys.agentDossier(agent.id),
        (prev) => ({ ...prev, rules: updater(prev.rules) }),
        EMPTY_DOSSIER,
      );
    },
    [agent.id],
  );
  const setMemories = useCallback(
    (updater: (prev: MemoryRow[]) => MemoryRow[]) => {
      setSharedQueryData<AgentDossierCache>(
        odkQueryKeys.agentDossier(agent.id),
        (prev) => ({ ...prev, memories: updater(prev.memories) }),
        EMPTY_DOSSIER,
      );
    },
    [agent.id],
  );

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2200);
  }, []);

  const triggerGuidedPrompt = useCallback(
    async (kind: "soul" | "rules") => {
      const prompt =
        kind === "soul"
          ? isZh
            ? "请在对话里用 2–3 个简洁问题引导我完善你的人设（SOUL），拿到我的回答后用 `offdesk soul propose` 写入档案。"
            : "Please guide me in chat with 2–3 concise questions to refine your Soul, then update your dossier with `offdesk soul propose`."
          : isZh
            ? "请在对话里引导我补充你的长期工作规则（例如交付格式、边界与偏好），确认后用 `offdesk rule propose` 写入档案。"
            : "Please guide me in chat to add your standing rules (format, boundaries, preferences), then save them with `offdesk rule propose`.";
      if (onPromptBot) {
        onPromptBot(prompt);
      } else {
        await sendToBot(agent.id, prompt).catch(() => {});
      }
      flashNotice(isZh ? "已在对话中发起引导" : "Started in chat");
    },
    [agent.id, flashNotice, isZh, onPromptBot],
  );

  // Reset per-Bot UI filters when switching to another Bot.
  useEffect(() => {
    setScopeFilter("all");
    setSearchQuery("");
    setServerSearchResults(null);
    setExpandedEvidenceIds({});
    setNewScopeLabel("");
    setScopePopoverOpen(false);
    setLearningCountOverride(null);
  }, [agent.id]);

  const activeMemories = useMemo(
    () => memories.filter((m) => !m.forgotten_at),
    [memories],
  );
  const forgottenMemories = useMemo(
    () => memories.filter((m) => Boolean(m.forgotten_at)),
    [memories],
  );
  const globalMemoryCount = useMemo(
    () => activeMemories.filter((m) => !m.scope_key?.trim()).length,
    [activeMemories],
  );
  const scopeOptions = useMemo(
    () => buildMemoryScopeOptions(scopes, activeMemories),
    [scopes, activeMemories],
  );
  const scopeLabelByKey = useMemo(() => {
    const map = new Map<string, string>();
    for (const opt of scopeOptions) {
      map.set(opt.scopeKey, opt.label);
    }
    return map;
  }, [scopeOptions]);

  // Debounced server-side memory search with automatic client-side fallback for older Hubs.
  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!trimmed) {
      setServerSearchResults(null);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    setSearching(true);
    const timer = window.setTimeout(() => {
      const scopeParam =
        scopeFilter === "all"
          ? undefined
          : scopeFilter === "global"
            ? "global"
            : scopeFilter;
      void searchBotMemories(
        agent.id,
        trimmed,
        { limit: 50, scope: scopeParam },
        controller.signal,
      )
        .then((rows) => {
          if (controller.signal.aborted) return;
          setServerSearchResults(rows);
          setSearching(false);
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setServerSearchResults(
            filterMemoriesClientSide(activeMemories, scopeFilter, trimmed),
          );
          setSearching(false);
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [agent.id, searchQuery, scopeFilter, activeMemories]);

  const displayedMemories = useMemo(() => {
    if (searchQuery.trim()) {
      return serverSearchResults ?? filterMemoriesClientSide(activeMemories, scopeFilter, searchQuery);
    }
    return filterMemoriesClientSide(activeMemories, scopeFilter, "");
  }, [activeMemories, scopeFilter, searchQuery, serverSearchResults]);

  const filteredForgottenMemories = useMemo(
    () => filterMemoriesClientSide(forgottenMemories, scopeFilter, searchQuery),
    [forgottenMemories, scopeFilter, searchQuery],
  );

  const targetTerminalId = activeTerminalId ?? agent.terminalId ?? null;
  const [savingInjectNotes, setSavingInjectNotes] = useState(false);
  const injectNotes = agent.injectNotes;
  // What this conversation is given, asked of the Hub: it does the picking.
  const terminalDossierQuery = useQuery(
    {
      queryKey: odkQueryKeys.terminalDossier(agent.id, targetTerminalId ?? ""),
      enabled: subTab === "memory" && injectNotes === true && Boolean(targetTerminalId),
      staleTime: 30_000,
      queryFn: ({ signal }) => getTerminalDossier(targetTerminalId ?? "", signal),
    },
    odkQueryClient,
  );
  const injectedMemoryIds = useMemo(
    () => new Set(injectNotes ? terminalDossierQuery.data?.memory_ids : undefined),
    [injectNotes, terminalDossierQuery.data?.memory_ids],
  );
  const injectedCount = terminalDossierQuery.data?.memory_ids?.length;

  const handleInjectNotesChange = useCallback(
    async (next: boolean) => {
      setSavingInjectNotes(true);
      try {
        const updated = await patchTerminalBot(agent.id, { inject_notes: next });
        setSharedQueryData<TerminalBot[]>(
          odkQueryKeys.hubBots(),
          (prev) => prev.map((b) => (b.id === updated.id ? { ...b, inject_notes: updated.inject_notes } : b)),
          [],
        );
      } catch {
        flashNotice(isZh ? "保存失败，请重试" : "Couldn't save. Try again.");
      } finally {
        setSavingInjectNotes(false);
      }
    },
    [agent.id, flashNotice, isZh],
  );

  const handleTogglePinned = useCallback(
    async (mem: MemoryRow) => {
      try {
        const updated = await setMemoryPinned(agent.id, mem.id, !mem.pinned);
        const replace = (m: MemoryRow) => (m.id === updated.id ? updated : m);
        setMemories((prev) => prev.map(replace));
        setServerSearchResults((prev) => (prev ? prev.map(replace) : prev));
        void odkQueryClient.invalidateQueries({
          queryKey: [...odkQueryKeys.agentDossier(agent.id), "terminal"],
        });
      } catch {
        flashNotice(isZh ? "保存失败，请重试" : "Couldn't save. Try again.");
      }
    },
    [agent.id, flashNotice, isZh, setMemories],
  );

  const boundScopeInfo = useMemo(() => {
    if (!targetTerminalId) return null;
    if (Object.prototype.hasOwnProperty.call(boundScopeOverrides, targetTerminalId)) {
      const ov = boundScopeOverrides[targetTerminalId];
      return ov?.scopeKey
        ? { scopeKey: ov.scopeKey, scopeLabel: ov.scopeLabel ?? scopeLabelByKey.get(ov.scopeKey) ?? ov.scopeKey }
        : null;
    }
    const fromAgent = agent.sessionScopes?.[targetTerminalId];
    if (!fromAgent?.scopeKey) return null;
    return {
      scopeKey: fromAgent.scopeKey,
      scopeLabel:
        fromAgent.scopeLabel ??
        scopeLabelByKey.get(fromAgent.scopeKey) ??
        stripMemoryScopePrefix(fromAgent.scopeKey),
    };
  }, [agent.sessionScopes, boundScopeOverrides, scopeLabelByKey, targetTerminalId]);

  const handleBindSessionScope = useCallback(
    async (input: { scope_key: string | null; label?: string }) => {
      if (!targetTerminalId || bindingScope) return;
      setBindingScope(true);
      try {
        const res = await bindBotSessionScope(agent.id, targetTerminalId, input);
        const resolvedLabel =
          input.label?.trim() ||
          (res.scope_key ? scopeLabelByKey.get(res.scope_key) ?? res.scope_key : null);
        setBoundScopeOverrides((prev) => ({
          ...prev,
          [targetTerminalId]: {
            scopeKey: res.scope_key ?? null,
            scopeLabel: resolvedLabel,
          },
        }));
        setNewScopeLabel("");
        setScopePopoverOpen(false);
        void odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.hubBots() });
        void odkQueryClient.invalidateQueries({ queryKey: odkQueryKeys.agentDossier(agent.id) });
        flashNotice(
          res.scope_key
            ? isZh
              ? `已绑定作用域：${resolvedLabel}`
              : `Scope set: ${resolvedLabel}`
            : isZh
              ? "已恢复通用记忆"
              : "Reset to Global",
        );
      } catch {
        flashNotice(isZh ? "作用域更新失败" : "Failed to update scope");
      } finally {
        setBindingScope(false);
      }
    },
    [agent.id, bindingScope, flashNotice, isZh, scopeLabelByKey, targetTerminalId],
  );

  const { confirmDelete, confirmDeleteDialog } = useConfirmDelete();

  const handleForgetMemory = useCallback(
    async (memId: string) => {
      const updated = await forgetMemory(agent.id, memId);
      setMemories((prev) => prev.map((m) => (m.id === memId ? updated : m)));
      setServerSearchResults((prev) =>
        prev ? prev.filter((m) => m.id !== memId) : prev,
      );
    },
    [agent.id, setMemories],
  );

  const handleRestoreMemory = useCallback(
    async (memId: string) => {
      const updated = await restoreMemory(agent.id, memId);
      setMemories((prev) => prev.map((m) => (m.id === memId ? updated : m)));
    },
    [agent.id, setMemories],
  );

  const toggleEvidence = useCallback((memId: string) => {
    setExpandedEvidenceIds((prev) => ({ ...prev, [memId]: !prev[memId] }));
  }, []);

  const soulText = soul?.text?.trim() ?? "";

  const soulView = (
    <div className="flex flex-col gap-3">
      {soul?.proposed_text ? (
        <div className="flex flex-col gap-2 rounded-xl border border-border-outline bg-background p-3.5">
          <div className="text-sub font-semibold">
            {isZh ? "智能体提议更新人设" : "Proposed Soul Update"}
          </div>
          <div className="whitespace-pre-wrap text-body leading-relaxed text-foreground-secondary">
            {soul.proposed_text}
          </div>
          <div className="flex gap-1.5 pt-1">
            <Button
              variant="default"
              size="sm"
              onClick={async () => {
                const next = await acceptSoul(agent.id);
                setSoul(next);
                flashNotice(isZh ? "已采纳人设" : "Accepted");
              }}
            >
              <Check size={13} />
              <span>{isZh ? "采纳" : "Accept"}</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={async () => {
                const next = await rejectSoul(agent.id);
                setSoul(next);
              }}
            >
              <X size={13} />
              <span>{isZh ? "忽略" : "Dismiss"}</span>
            </Button>
          </div>
        </div>
      ) : null}

      {soulText ? (
        <div className="flex flex-col gap-3 rounded-xl border border-border-outline bg-background p-3.5">
          <div className="whitespace-pre-wrap text-body leading-relaxed text-foreground">
            {soulText}
          </div>
          <div className="flex justify-end border-t border-border-outline pt-2.5">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void triggerGuidedPrompt("soul")}
            >
              <MessageSquare size={13} strokeWidth={1.8} />
              <span>{isZh ? "通过对话调整人设" : "Refine via chat"}</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border-outline bg-background/60 p-4">
          <p className="text-body leading-relaxed text-foreground-muted">
            {isZh
              ? "这位智能体还没有人设（SOUL）。无需手动填表，点击下方让它通过对话向你提问并自动写入档案。"
              : "This Agent has no Soul yet. Let it interview you in chat and populate its profile automatically."}
          </p>
          <Button
            variant="default"
            size="sm"
            onClick={() => void triggerGuidedPrompt("soul")}
          >
            <MessageSquare size={13} strokeWidth={1.8} />
            <span>{isZh ? "通过对话完善人设" : "Set up via chat"}</span>
          </Button>
        </div>
      )}
    </div>
  );

  const rulesView = (
    <div className="flex flex-col gap-2.5">
      {rules.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border-outline bg-background/60 p-4">
          <p className="text-body leading-relaxed text-foreground-muted">
            {isZh
              ? "暂无长期规则。你可以在对话中直接告诉智能体你的偏好与要求，它会通过 CLI 自动沉淀到这里。"
              : "No standing rules yet. Tell this Agent your preferences in chat and it will record them automatically."}
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void triggerGuidedPrompt("rules")}
          >
            <MessageSquare size={13} strokeWidth={1.8} />
            <span>{isZh ? "通过对话补充规则" : "Add rules via chat"}</span>
          </Button>
        </div>
      ) : (
        <>
          {rules.map((rule) => (
            <div
              key={rule.id}
              className="flex items-start justify-between gap-2.5 rounded-lg border border-border-outline bg-background px-3 py-2.5"
            >
              <div className="flex-1 text-body leading-relaxed">
                {rule.status === "proposed" ? (
                  <span className="mr-1.5 inline-block text-tiny font-semibold text-brand">
                    {isZh ? "[提议]" : "[Proposed]"}
                  </span>
                ) : null}
                {rule.text}
              </div>
              <div className="inline-flex shrink-0 gap-1">
                {rule.status === "proposed" ? (
                  <>
                    <Button
                      variant="default"
                      size="xs"
                      onClick={async () => {
                        const updated = await confirmRule(agent.id, rule.id);
                        setRules((prev) =>
                          prev.map((r) => (r.id === rule.id ? updated : r)),
                        );
                      }}
                      title={isZh ? "采纳规则" : "Confirm"}
                    >
                      <Check size={12} />
                    </Button>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={async () => {
                        await rejectRule(agent.id, rule.id);
                        setRules((prev) => prev.filter((r) => r.id !== rule.id));
                      }}
                      title={isZh ? "忽略" : "Reject"}
                    >
                      <X size={12} />
                    </Button>
                  </>
                ) : (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() =>
                      confirmDelete({
                        title: isZh ? "删除这条规则？" : "Delete this rule?",
                        onDelete: async () => {
                          await removeRule(agent.id, rule.id);
                          setRules((prev) => prev.filter((r) => r.id !== rule.id));
                        },
                      })
                    }
                    title={isZh ? "删除规则" : "Remove"}
                  >
                    <Trash2 size={12} />
                  </Button>
                )}
              </div>
            </div>
          ))}
          <div className="flex justify-end pt-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void triggerGuidedPrompt("rules")}
            >
              <MessageSquare size={13} strokeWidth={1.8} />
              <span>{isZh ? "通过对话补充规则" : "Add rules via chat"}</span>
            </Button>
          </div>
        </>
      )}
    </div>
  );

  if (section === "instructions") {
    return (
      <div
        data-testid="precision-agent-dossier"
        className="flex flex-col gap-4"
      >
        {confirmDeleteDialog}
        {notice ? (
          <div className="text-xs font-medium text-brand">{notice}</div>
        ) : null}
        <SectionCard
          icon={<Sparkles size={15} className="shrink-0 text-foreground-secondary" />}
          title={isZh ? "人设与风格 (SOUL)" : "Soul & Persona"}
          description={
            isZh
              ? "定义智能体的角色定位、沟通风格与核心工作方式。"
              : "Defines this agent's identity, tone, and working style."
          }
          action={
            onOpenBotFather ? (
              <Button
                variant="outline"
                size="xs"
                data-testid="dossier-open-botfather-soul-btn"
                onClick={() => onOpenBotFather({ botId: agent.id, mode: "debug" })}
                className="gap-1"
              >
                <Wrench size={12} />
                <span>{isZh ? "调试 / 整理" : "Debug / Tidy"}</span>
              </Button>
            ) : undefined
          }
        >
          {loading ? (
            <div className="flex items-center gap-2 py-3 text-body text-foreground-muted">
              <Loader2 size={14} className="animate-spin" />
              <span>{isZh ? "正在同步档案…" : "Syncing profile…"}</span>
            </div>
          ) : (
            soulView
          )}
        </SectionCard>
        <SectionCard
          icon={<ShieldCheck size={15} className="shrink-0 text-foreground-secondary" />}
          title={isZh ? `常驻规则 (${rules.length})` : `Standing Rules (${rules.length})`}
          description={
            isZh
              ? "高优先级行为红线与交付标准，覆盖默认偏好与自学习经验。"
              : "High-priority standing instructions that override learned defaults."
          }
          action={
            onOpenBotFather ? (
              <Button
                variant="outline"
                size="xs"
                data-testid="dossier-open-botfather-rules-btn"
                onClick={() => onOpenBotFather({ botId: agent.id, mode: "tidy" })}
                className="gap-1"
              >
                <Wrench size={12} />
                <span>{isZh ? "调试 / 整理" : "Debug / Tidy"}</span>
              </Button>
            ) : undefined
          }
        >
          {loading ? (
            <div className="flex items-center gap-2 py-3 text-body text-foreground-muted">
              <Loader2 size={14} className="animate-spin" />
              <span>{isZh ? "正在同步规则…" : "Syncing rules…"}</span>
            </div>
          ) : (
            rulesView
          )}
        </SectionCard>
      </div>
    );
  }

  return (
    <div
      data-testid="precision-agent-dossier"
      className={
        section === "memory"
          ? "flex flex-col gap-4 font-sans text-foreground"
          : "flex h-full min-h-0 flex-col bg-surface font-sans text-foreground"
      }
    >
      {confirmDeleteDialog}
      {section === "all" ? (
        <div className="box-border flex h-10 shrink-0 items-center justify-between gap-2.5 border-b border-border-outline bg-surface px-3.5">
          <div className="flex min-w-0 items-center gap-2">
            <AgentAvatarBadge agent={agent} size="xs" />
            <span className="truncate text-[13.5px] font-semibold">
              {agent.name}
            </span>
            {agent.handle ? (
              <span className="font-mono text-[11px] text-foreground-muted">
                @{agent.handle}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {onOpenBotFather ? (
              <Button
                variant="outline"
                size="xs"
                data-testid="dossier-open-botfather-btn"
                onClick={() =>
                  onOpenBotFather({
                    botId: agent.id,
                    mode: subTab === "rules" ? "tidy" : "debug",
                  })
                }
                className="gap-1"
              >
                <Wrench size={12} />
                <span>{isZh ? "调试 / 整理" : "Debug / Tidy"}</span>
              </Button>
            ) : null}
            {notice ? (
              <span className="shrink-0 text-xs font-medium text-brand">
                {notice}
              </span>
            ) : null}
          </div>
        </div>
      ) : notice ? (
        <div className="text-xs font-medium text-brand">{notice}</div>
      ) : null}

      {/* Scrollable body */}
      <div
        className={
          section === "memory"
            ? "flex flex-col gap-4"
            : "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6 pt-4"
        }
      >
        {section === "all" ? (
          <>
            {/* Identity summary card with direct Edit trigger + current session scope binding */}
            <div className="flex flex-col gap-1.5 rounded-xl border border-border-outline bg-background p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <AgentAvatarBadge agent={agent} size="sm" />
                  <span className="truncate text-[13.5px] font-semibold text-foreground">
                    {agent.name}
                  </span>
                  {agent.isManager ? (
                    <Badge
                      variant="warning"
                      size="sm"
                      data-testid="dossier-manager-badge"
                    >
                      <Crown size={10} className="mr-0.5" />
                      Manager
                    </Badge>
                  ) : null}
                  {boundScopeInfo ? (
                    <Badge
                      variant="brand"
                      size="sm"
                      className="cursor-pointer"
                      onClick={() => setSubTab("memory")}
                      data-testid="dossier-header-scope-badge"
                    >
                      <Tag size={10} className="mr-0.5" />
                      {boundScopeInfo.scopeLabel}
                    </Badge>
                  ) : null}
                </div>
                {onEditProfile ? (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={onEditProfile}
                    data-testid="dossier-edit-profile-btn"
                    className="shrink-0 gap-1"
                  >
                    <Pencil size={11} strokeWidth={1.9} />
                    <span>{isZh ? "编辑资料" : "Edit"}</span>
                  </Button>
                ) : (
                  <span className="text-[11px] text-foreground-muted">
                    {isZh ? "由对话自动维护" : "Maintained via chat"}
                  </span>
                )}
              </div>
              <p className="text-[12.5px] leading-relaxed text-foreground-secondary">
                {agent.role?.trim()
                  ? agent.role
                  : isZh
                    ? "暂未设置职责简介，可通过对话让智能体自动补充。"
                    : "No role summary yet — refine it through chat."}
              </p>
            </div>

            {/* Members of the Space this Bot is shared with (共享 Bot) */}
            <PrecisionBotSharesSection agent={agent} />

            {/* Per-Bot independent skills management & instant workspace sync */}
            <PrecisionBotSkillsSection botId={agent.id} machineId={agent.machineId} />

            {/* Sub-tab switcher: Soul / Rules / Memory / Learning */}
            <SegmentedControl size="sm" className="self-start">
              {(
                [
                  { id: "soul", icon: Sparkles, label: isZh ? "人设" : "Soul" },
                  {
                    id: "rules",
                    icon: ShieldCheck,
                    label: isZh ? `规则 (${rules.length})` : `Rules (${rules.length})`,
                  },
                  {
                    id: "memory",
                    icon: Brain,
                    label: isZh
                      ? `记忆 (${activeMemories.length})`
                      : `Memory (${activeMemories.length})`,
                  },
                  {
                    id: "learning",
                    icon: GraduationCap,
                    label:
                      learningActiveCount !== null
                        ? isZh
                          ? `学习 (${learningActiveCount})`
                          : `Learning (${learningActiveCount})`
                        : isZh
                          ? "学习"
                          : "Learning",
                  },
                ] as const
              ).map(({ id, icon: Icon, label }) => {
                const active = subTab === id;
                return (
                  <SegmentedControlItem
                    key={id}
                    data-checked={active ? "" : undefined}
                    data-testid={`dossier-tab-${id}`}
                    onClick={() => setSubTab(id)}
                    className="text-[12.5px]"
                  >
                    <Icon size={13} strokeWidth={1.8} />
                    <span>{label}</span>
                  </SegmentedControlItem>
                );
              })}
            </SegmentedControl>
          </>
        ) : null}

        {section === "all" && subTab === "learning" ? (
          <PrecisionBotLearningTab
            agent={agent}
            onFlashNotice={flashNotice}
            onCountChange={setLearningCountOverride}
          />
        ) : loading ? (
          <div className="flex items-center gap-2 px-1 py-4 text-[13px] text-foreground-muted">
            <Loader2 size={14} className="animate-spin" />
            <span>
              {isZh ? "正在同步档案与记忆…" : "Syncing profile & memory…"}
            </span>
          </div>
        ) : section === "all" && subTab === "soul" ? (
          soulView
        ) : section === "all" && subTab === "rules" ? (
          rulesView
        ) : (
          <div className="flex flex-col gap-3">
            {/* Which memories go into conversations; hidden on Hubs that can't turn it off */}
            {injectNotes !== undefined ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-border-outline bg-background px-3 py-2">
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span
                    id="dossier-inject-notes-label"
                    className="text-[12.5px] font-medium text-foreground"
                  >
                    {isZh ? "对话自动带入记忆" : "Add memories to conversations"}
                  </span>
                  <span
                    className="text-[11px] leading-relaxed text-foreground-muted"
                    data-testid="dossier-inject-notes-status"
                  >
                    {!injectNotes
                      ? isZh
                        ? "已关闭，智能体需要时仍可自己查。"
                        : "Off. The agent can still look them up."
                      : injectedCount
                        ? isZh
                          ? `当前对话会带入 ${injectedCount} 条：置顶的，或和任务、标题相关的。`
                          : `${injectedCount} for this conversation: pinned, or related to its task or title.`
                        : injectedCount === 0
                          ? isZh
                            ? "当前对话没有要带入的。只带置顶的，或和任务、标题相关的。"
                            : "None for this conversation. Only pinned ones and those related to its task or title are added."
                          : isZh
                            ? "只带置顶的，或和任务、标题相关的。"
                            : "Only pinned ones and those related to the task or title."}
                  </span>
                </div>
                <Switch
                  checked={injectNotes}
                  disabled={savingInjectNotes}
                  onCheckedChange={(checked) => void handleInjectNotesChange(checked)}
                  aria-labelledby="dossier-inject-notes-label"
                  data-testid="dossier-inject-notes-switch"
                />
              </div>
            ) : null}

            {/* Optional per-session memory scope isolation */}
            {targetTerminalId ? (
              <div
                title={activeThreadTitle ?? undefined}
                className="flex items-center justify-between gap-2 rounded-xl border border-border-outline bg-background px-3 py-2"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <Tag size={12} className="shrink-0 text-foreground-muted" />
                  <span className="truncate text-[11.5px] text-foreground-muted">
                    {isZh ? "当前会话作用域" : "Session scope"}
                  </span>
                  <Badge
                    variant={boundScopeInfo ? "brand" : "neutral"}
                    size="sm"
                    data-testid="dossier-session-scope-badge"
                  >
                    {boundScopeInfo
                      ? boundScopeInfo.scopeLabel
                      : isZh
                        ? "通用"
                        : "Global"}
                  </Badge>
                </div>
                <Popover
                  open={scopePopoverOpen}
                  onOpenChange={setScopePopoverOpen}
                >
                  <PopoverTrigger
                    render={
                      <Button
                        variant="outline"
                        size="xs"
                        data-testid="dossier-session-scope-btn"
                      />
                    }
                  >
                    {boundScopeInfo
                      ? isZh
                        ? "切换"
                        : "Change"
                      : isZh
                        ? "设置隔离"
                        : "Isolate"}
                  </PopoverTrigger>
                  <PopoverPopup align="end" className="w-64 p-3">
                    <PopoverTitle className="text-[12.5px] font-semibold">
                      {isZh ? "设置当前会话记忆作用域" : "Session Memory Scope"}
                    </PopoverTitle>
                    <PopoverDescription className="mt-0.5 text-[11px] leading-relaxed text-foreground-muted">
                      {isZh
                        ? "绑定后该对话仅读写此作用域与通用记忆，避免不同项目、客户或主题互相串台。"
                        : "Isolates this session to this scope plus global memories, preventing mixups across projects, clients, or topics."}
                    </PopoverDescription>

                    {scopeOptions.length > 0 ? (
                      <div className="mt-2.5 flex max-h-40 flex-col gap-1 overflow-y-auto">
                        {scopeOptions.map((opt) => {
                          const isSelected =
                            boundScopeInfo?.scopeKey === opt.scopeKey;
                          return (
                            <Button
                              key={opt.scopeKey}
                              variant={isSelected ? "default" : "ghost"}
                              size="xs"
                              fullWidth
                              disabled={bindingScope}
                              className="justify-between"
                              onClick={() =>
                                void handleBindSessionScope({
                                  scope_key: opt.scopeKey,
                                  label: opt.label,
                                })
                              }
                            >
                              <span className="truncate">{opt.label}</span>
                              <span className="font-mono text-[10px] opacity-75">
                                {opt.count}
                              </span>
                            </Button>
                          );
                        })}
                      </div>
                    ) : null}

                    <div className="mt-2.5 flex items-center gap-1.5">
                      <Input
                        size="sm"
                        value={newScopeLabel}
                        onChange={(e) => setNewScopeLabel(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && newScopeLabel.trim()) {
                            e.preventDefault();
                            void handleBindSessionScope({
                              scope_key: null,
                              label: newScopeLabel.trim(),
                            });
                          }
                        }}
                        placeholder={
                          isZh
                            ? "作用域名称（如项目、客户、主题）"
                            : "Scope name (project, client)…"
                        }
                        className="min-w-0 flex-1"
                        data-testid="dossier-new-scope-input"
                      />
                      <Button
                        variant="default"
                        size="xs"
                        disabled={!newScopeLabel.trim() || bindingScope}
                        onClick={() =>
                          void handleBindSessionScope({
                            scope_key: null,
                            label: newScopeLabel.trim(),
                          })
                        }
                        data-testid="dossier-new-scope-submit"
                      >
                        {isZh ? "应用" : "Apply"}
                      </Button>
                    </div>

                    {boundScopeInfo ? (
                      <div className="mt-2 border-t border-border-outline pt-2">
                        <Button
                          variant="outline"
                          size="xs"
                          fullWidth
                          disabled={bindingScope}
                          onClick={() =>
                            void handleBindSessionScope({ scope_key: null })
                          }
                          data-testid="dossier-clear-scope-btn"
                        >
                          {isZh
                            ? "恢复通用（不隔离）"
                            : "Reset to Global"}
                        </Button>
                      </div>
                    ) : null}
                  </PopoverPopup>
                </Popover>
              </div>
            ) : null}

            {/* Search & scope filters */}
            <div className="flex flex-col gap-2">
              <div className="flex items-center gap-1.5">
                <SearchInput
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    isZh
                      ? "搜索记忆（关键词 / 编号 / 偏好）…"
                      : "Search memories (keywords, IDs, notes)…"
                  }
                  groupClassName="flex-1"
                  data-testid="dossier-memory-search"
                />
                {searching ? (
                  <Loader2
                    size={14}
                    className="shrink-0 animate-spin text-foreground-muted"
                  />
                ) : searchQuery ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setSearchQuery("")}
                    title={isZh ? "清空搜索" : "Clear search"}
                  >
                    <X size={12} />
                  </Button>
                ) : null}
              </div>

              <div
                className="flex flex-wrap items-center gap-1.5"
                data-testid="dossier-memory-scope-filters"
              >
                <Button
                  variant={scopeFilter === "all" ? "default" : "outline"}
                  size="xs"
                  className="rounded-full"
                  onClick={() => setScopeFilter("all")}
                  data-testid="memory-scope-filter-all"
                >
                  {isZh
                    ? `全部 (${activeMemories.length})`
                    : `All (${activeMemories.length})`}
                </Button>
                <Button
                  variant={scopeFilter === "global" ? "default" : "outline"}
                  size="xs"
                  className="rounded-full"
                  onClick={() => setScopeFilter("global")}
                  data-testid="memory-scope-filter-global"
                >
                  {isZh
                    ? `通用 (${globalMemoryCount})`
                    : `Global (${globalMemoryCount})`}
                </Button>
                {scopeOptions.map((opt) => (
                  <Button
                    key={opt.scopeKey}
                    variant={
                      scopeFilter === opt.scopeKey ? "default" : "outline"
                    }
                    size="xs"
                    className="rounded-full"
                    onClick={() => setScopeFilter(opt.scopeKey)}
                    data-testid={`memory-scope-filter-${opt.scopeKey}`}
                  >
                    {`${opt.label} (${opt.count})`}
                  </Button>
                ))}
              </div>
            </div>

            {displayedMemories.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border-outline bg-background/60 p-4 text-[13px] leading-relaxed text-foreground-muted">
                {searchQuery.trim()
                  ? isZh
                    ? `没有找到与「${searchQuery.trim()}」匹配的记忆。`
                    : `No memories matching "${searchQuery.trim()}".`
                  : scopeFilter !== "all"
                    ? isZh
                      ? "当前作用域下暂无记忆。"
                      : "No memories in this scope yet."
                    : isZh
                      ? "这位智能体还没有持久记忆。随着你们私聊和协作，它会自动沉淀关键事实。"
                      : "No persistent memories yet. They accumulate as you collaborate."}
              </div>
            ) : (
              displayedMemories.map((mem) => {
                const scopeKey = mem.scope_key?.trim() || null;
                const isCustomerScope = Boolean(
                  scopeKey && /^customer:/i.test(scopeKey),
                );
                const scopeBadgeLabel = scopeKey
                  ? scopeLabelByKey.get(scopeKey) ??
                    stripMemoryScopePrefix(scopeKey)
                  : isZh
                    ? "通用"
                    : "Global";
                const isExtracted = mem.source === "extract";
                const evidence = mem.evidence?.trim() || null;
                const evidenceExpanded = Boolean(expandedEvidenceIds[mem.id]);
                return (
                  <div
                    key={mem.id}
                    data-testid={`memory-card-${mem.id}`}
                    className="flex flex-col gap-1.5 rounded-[10px] border border-border-outline bg-background px-3 py-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-foreground">
                          {mem.topic}
                        </span>
                        <Badge
                          variant={scopeKey ? "brand" : "neutral"}
                          size="sm"
                          data-testid="memory-scope-badge"
                        >
                          {scopeBadgeLabel}
                        </Badge>
                        {isCustomerScope ? (
                          <Badge
                            variant="outline"
                            size="sm"
                            data-testid="memory-customer-scope-badge"
                          >
                            {isZh ? "客户记忆" : "Customer"}
                          </Badge>
                        ) : null}
                        {isExtracted ? (
                          <Badge
                            variant="warning"
                            size="sm"
                            title={
                              evidence ??
                              (isZh
                                ? "由休眠后自动提炼生成"
                                : "Auto-extracted from session transcript")
                            }
                            data-testid="memory-extract-badge"
                          >
                            {isZh ? "自动提炼" : "Auto"}
                          </Badge>
                        ) : null}
                        {mem.pinned ? (
                          <Badge variant="mono" size="sm">
                            <Pin size={10} className="mr-0.5" />
                            {isZh ? "置顶" : "Pinned"}
                          </Badge>
                        ) : null}
                        {injectedMemoryIds.has(mem.id) ? (
                          <Badge
                            variant="outline"
                            size="sm"
                            data-testid="memory-injected-badge"
                          >
                            {isZh ? "会带入" : "Added"}
                          </Badge>
                        ) : null}
                      </div>
                      <div className="flex shrink-0 items-center">
                        {/* Hubs that can't switch injection can't change a pin either */}
                        {injectNotes !== undefined ? (
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => void handleTogglePinned(mem)}
                            title={
                              mem.pinned
                                ? isZh
                                  ? "取消置顶"
                                  : "Unpin"
                                : isZh
                                  ? "置顶：每个对话都带入"
                                  : "Pin: add to every conversation"
                            }
                            data-testid={`memory-pin-${mem.id}`}
                          >
                            {mem.pinned ? <PinOff size={12} /> : <Pin size={12} />}
                          </Button>
                        ) : null}
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() =>
                            confirmDelete({
                              title: isZh ? "忘记这条记忆？" : "Forget this memory?",
                              description: isZh
                                ? "之后可以在「已忘记」里恢复。"
                                : "You can bring it back from the forgotten ones.",
                              action: isZh ? "忘记" : "Forget",
                              onDelete: () => handleForgetMemory(mem.id),
                            })
                          }
                          title={isZh ? "忘记此记忆" : "Forget memory"}
                        >
                          <Trash2 size={12} />
                        </Button>
                      </div>
                    </div>
                    <div className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-foreground-secondary">
                      {mem.text}
                    </div>
                    {evidence ? (
                      <div className="pt-0.5">
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => toggleEvidence(mem.id)}
                          title={evidence}
                          className="-ml-1.5 h-6 gap-1 px-1.5 text-[11px] text-foreground-muted"
                          data-testid={`memory-evidence-toggle-${mem.id}`}
                        >
                          {evidenceExpanded ? (
                            <ChevronDown size={11} />
                          ) : (
                            <ChevronRight size={11} />
                          )}
                          <Quote size={10} />
                          <span>
                            {isZh ? "原文依据" : "Source evidence"}
                          </span>
                        </Button>
                        {evidenceExpanded ? (
                          <div
                            data-testid={`memory-evidence-quote-${mem.id}`}
                            className="mt-1 border-l-2 border-border-outline pl-2.5 text-[11.5px] italic leading-relaxed text-foreground-muted"
                          >
                            “{evidence}”
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}

            {filteredForgottenMemories.length > 0 ? (
              <div className="flex flex-col gap-1.5 pt-2">
                <div className="text-[11.5px] font-medium text-foreground-muted">
                  {isZh
                    ? `已忘记 (${filteredForgottenMemories.length})`
                    : `Forgotten (${filteredForgottenMemories.length})`}
                </div>
                {filteredForgottenMemories.map((mem) => (
                  <div
                    key={mem.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-border-outline px-2.5 py-2 opacity-65"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate text-xs text-foreground-muted line-through">
                        {mem.topic}
                      </span>
                      {mem.source === "extract" ? (
                        <Badge variant="neutral" size="sm">
                          {isZh ? "自动提炼" : "Auto"}
                        </Badge>
                      ) : null}
                    </div>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => void handleRestoreMemory(mem.id)}
                    >
                      <RotateCcw size={12} />
                      <span>{isZh ? "恢复" : "Restore"}</span>
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        )}
        {section === "memory" && !loading ? (
          <SectionCard
            icon={<GraduationCap size={15} className="shrink-0 text-foreground-secondary" />}
            title={
              learningActiveCount !== null
                ? isZh
                  ? `自主学习与经验 (${learningActiveCount})`
                  : `Self-Learning & Lessons (${learningActiveCount})`
                : isZh
                  ? "自主学习与经验"
                  : "Self-Learning & Lessons"
            }
            description={
              isZh
                ? "从反馈与调研中自动沉淀的可复用经验（优先级低于常驻规则）。"
                : "Reusable lessons gathered from feedback and study (lower priority than standing rules)."
            }
          >
            <PrecisionBotLearningTab
              agent={agent}
              onFlashNotice={flashNotice}
              onCountChange={setLearningCountOverride}
            />
          </SectionCard>
        ) : null}
      </div>
    </div>
  );
}

export default PrecisionAgentDossierPanel;
