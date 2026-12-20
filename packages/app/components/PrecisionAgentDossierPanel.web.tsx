import React, { useCallback, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Brain,
  Check,
  Crown,
  Loader2,
  MessageSquare,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  acceptSoul,
  confirmRule,
  forgetMemory,
  getSoul,
  listMemories,
  listRules,
  rejectRule,
  rejectSoul,
  removeRule,
  restoreMemory,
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
import { sendToBot } from "@/lib/terminalBotsApi";
import {
  Badge,
  Button,
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/odk-ui";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import { PrecisionBotSharesSection } from "./PrecisionBotShareDialog.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionAgentDossierPanelProps {
  agent: PrecisionAgentMember;
  /** Sends a conversational prompt to this Bot so it interviews the user and updates its own dossier via CLI/MCP. */
  onPromptBot?: (prompt: string) => void;
  /** Opens the Edit Agent dialog for name, avatar, role, space, and sleep settings. */
  onEditProfile?: () => void;
}

type DossierSubTab = "soul" | "rules" | "memory";

interface AgentDossierCache {
  soul: SoulRow | null;
  rules: RuleRow[];
  memories: MemoryRow[];
}

const EMPTY_DOSSIER: AgentDossierCache = {
  soul: null,
  rules: [],
  memories: [],
};

export function PrecisionAgentDossierPanel({
  agent,
  onPromptBot,
  onEditProfile,
}: PrecisionAgentDossierPanelProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [subTab, setSubTab] = useState<DossierSubTab>("soul");
  const [notice, setNotice] = useState<string | null>(null);

  const dossierQuery = useQuery<AgentDossierCache>(
    {
      queryKey: odkQueryKeys.agentDossier(agent.id),
      staleTime: 30_000,
      queryFn: async () => {
        const [soulRes, rulesRes, memRes] = await Promise.all([
          getSoul(agent.id).catch(() => null),
          listRules(agent.id).catch(() => [] as RuleRow[]),
          listMemories(agent.id, true).catch(() => [] as MemoryRow[]),
        ]);
        return {
          soul: soulRes,
          rules: rulesRes.filter(
            (r) => r.status === "active" || r.status === "proposed",
          ),
          memories: memRes,
        };
      },
    },
    odkQueryClient,
  );

  const loading = dossierQuery.isPending && !dossierQuery.data;
  const soul = dossierQuery.data?.soul ?? null;
  const rules = dossierQuery.data?.rules ?? EMPTY_DOSSIER.rules;
  const memories = dossierQuery.data?.memories ?? EMPTY_DOSSIER.memories;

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
            ? "请用 2–3 个简洁问题（可用 offdesk ask 或直接对话）引导我完善你的人设（SOUL），拿到我的回答后用 `offdesk soul propose` 写入档案。"
            : "Please guide me with 2–3 concise questions (via chat or offdesk ask) to refine your Soul, then update your dossier with `offdesk soul propose`."
          : isZh
            ? "请通过对话或 offdesk ask 引导我补充你的长期工作规则（例如交付格式、边界与偏好），确认后用 `offdesk rule propose` 写入档案。"
            : "Please guide me via chat or offdesk ask to add your standing rules (format, boundaries, preferences), then save them with `offdesk rule propose`.";
      if (onPromptBot) {
        onPromptBot(prompt);
      } else {
        await sendToBot(agent.id, prompt).catch(() => {});
      }
      flashNotice(isZh ? "已在对话中发起引导" : "Started in chat");
    },
    [agent.id, flashNotice, isZh, onPromptBot],
  );

  const activeMemories = memories.filter((m) => !m.forgotten_at);
  const forgottenMemories = memories.filter((m) => Boolean(m.forgotten_at));
  const soulText = soul?.text?.trim() ?? "";

  return (
    <div
      data-testid="precision-agent-dossier"
      className="flex h-full min-h-0 flex-col bg-surface font-sans text-foreground"
    >
      {/* 40px flush sub-header */}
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
        {notice ? (
          <span className="shrink-0 text-xs font-medium text-brand">
            {notice}
          </span>
        ) : null}
      </div>

      {/* Scrollable body */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-6 pt-4">
        {/* Identity summary card with direct Edit trigger */}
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

        {/* Sub-tab switcher: Soul / Rules / Memory */}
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
            ] as const
          ).map(({ id, icon: Icon, label }) => {
            const active = subTab === id;
            return (
              <SegmentedControlItem
                key={id}
                data-checked={active ? "" : undefined}
                onClick={() => setSubTab(id)}
                className="text-[12.5px]"
              >
                <Icon size={13} strokeWidth={1.8} />
                <span>{label}</span>
              </SegmentedControlItem>
            );
          })}
        </SegmentedControl>

        {loading ? (
          <div className="flex items-center gap-2 px-1 py-4 text-[13px] text-foreground-muted">
            <Loader2 size={14} className="animate-spin" />
            <span>
              {isZh ? "正在同步档案与记忆…" : "Syncing profile & memory…"}
            </span>
          </div>
        ) : subTab === "soul" ? (
          <div className="flex flex-col gap-3">
            {soul?.proposed_text ? (
              <div className="flex flex-col gap-2 rounded-xl border border-border-outline bg-background p-3.5">
                <div className="text-[12.5px] font-semibold">
                  {isZh ? "智能体提议更新人设" : "Proposed Soul Update"}
                </div>
                <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground-secondary">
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
                <div className="whitespace-pre-wrap text-[13px] leading-[1.65] text-foreground">
                  {soulText}
                </div>
                <div className="flex justify-end border-t border-border-outline pt-2.5">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void triggerGuidedPrompt("soul")}
                  >
                    <MessageSquare size={13} strokeWidth={1.8} />
                    <span>
                      {isZh ? "通过对话调整人设" : "Refine via chat"}
                    </span>
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border-outline bg-background/60 p-4">
                <p className="text-[13px] leading-relaxed text-foreground-muted">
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
                  <span>
                    {isZh ? "通过对话完善人设" : "Set up via chat"}
                  </span>
                </Button>
              </div>
            )}
          </div>
        ) : subTab === "rules" ? (
          <div className="flex flex-col gap-2.5">
            {rules.length === 0 ? (
              <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border-outline bg-background/60 p-4">
                <p className="text-[13px] leading-relaxed text-foreground-muted">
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
                  <span>
                    {isZh ? "通过对话补充规则" : "Add rules via chat"}
                  </span>
                </Button>
              </div>
            ) : (
              <>
                {rules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex items-start justify-between gap-2.5 rounded-[10px] border border-border-outline bg-background px-3 py-2.5"
                  >
                    <div className="flex-1 text-[13px] leading-relaxed">
                      {rule.status === "proposed" ? (
                        <span className="mr-1.5 inline-block text-[11px] font-semibold text-brand">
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
                              const updated = await confirmRule(
                                agent.id,
                                rule.id,
                              );
                              setRules((prev) =>
                                prev.map((r) =>
                                  r.id === rule.id ? updated : r,
                                ),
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
                              setRules((prev) =>
                                prev.filter((r) => r.id !== rule.id),
                              );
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
                          onClick={async () => {
                            await removeRule(agent.id, rule.id);
                            setRules((prev) =>
                              prev.filter((r) => r.id !== rule.id),
                            );
                          }}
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
                    <span>
                      {isZh ? "通过对话补充规则" : "Add rules via chat"}
                    </span>
                  </Button>
                </div>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {activeMemories.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border-outline bg-background/60 p-4 text-[13px] leading-relaxed text-foreground-muted">
                {isZh
                  ? "这位智能体还没有持久记忆。随着你们私聊和协作，它会自动沉淀关键事实。"
                  : "No persistent memories yet. They accumulate as you collaborate."}
              </div>
            ) : (
              activeMemories.map((mem) => (
                <div
                  key={mem.id}
                  className="flex flex-col gap-1.5 rounded-[10px] border border-border-outline bg-background px-3 py-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-foreground">
                      {mem.topic}
                    </span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={async () => {
                        const updated = await forgetMemory(agent.id, mem.id);
                        setMemories((prev) =>
                          prev.map((m) => (m.id === mem.id ? updated : m)),
                        );
                      }}
                      title={isZh ? "忘记此记忆" : "Forget memory"}
                    >
                      <Trash2 size={12} />
                    </Button>
                  </div>
                  <div className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-foreground-secondary">
                    {mem.text}
                  </div>
                </div>
              ))
            )}

            {forgottenMemories.length > 0 ? (
              <div className="flex flex-col gap-1.5 pt-2">
                <div className="text-[11.5px] font-medium text-foreground-muted">
                  {isZh
                    ? `已忘记 (${forgottenMemories.length})`
                    : `Forgotten (${forgottenMemories.length})`}
                </div>
                {forgottenMemories.map((mem) => (
                  <div
                    key={mem.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-border-outline px-2.5 py-2 opacity-65"
                  >
                    <span className="truncate text-xs text-foreground-muted line-through">
                      {mem.topic}
                    </span>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={async () => {
                        const updated = await restoreMemory(agent.id, mem.id);
                        setMemories((prev) =>
                          prev.map((m) => (m.id === mem.id ? updated : m)),
                        );
                      }}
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
      </div>
    </div>
  );
}

export default PrecisionAgentDossierPanel;
