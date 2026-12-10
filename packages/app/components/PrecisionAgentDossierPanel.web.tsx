import React, { useCallback, useEffect, useState } from "react";
import {
  Brain,
  Check,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  acceptSoul,
  confirmRule,
  createRule,
  forgetMemory,
  getSoul,
  listMemories,
  listRules,
  putSoul,
  rejectRule,
  rejectSoul,
  removeRule,
  restoreMemory,
  type MemoryRow,
  type RuleRow,
  type SoulRow,
} from "@/lib/botDossierApi";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { patchTerminalBot } from "@/lib/terminalBotsApi";
import { Button, Input, Textarea } from "./ui";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export interface PrecisionAgentDossierPanelProps {
  agent: PrecisionAgentMember;
  onAgentUpdated?: (patch: { name: string; role: string }) => void;
}

type DossierSubTab = "soul" | "rules" | "memory";

export function PrecisionAgentDossierPanel({
  agent,
  onAgentUpdated,
}: PrecisionAgentDossierPanelProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const [subTab, setSubTab] = useState<DossierSubTab>("soul");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [nameDraft, setNameDraft] = useState(agent.name);
  const [roleDraft, setRoleDraft] = useState(agent.role ?? "");

  const [soul, setSoul] = useState<SoulRow | null>(null);
  const [soulDraft, setSoulDraft] = useState("");

  const [rules, setRules] = useState<RuleRow[]>([]);
  const [newRuleText, setNewRuleText] = useState("");

  const [memories, setMemories] = useState<MemoryRow[]>([]);

  useEffect(() => {
    setNameDraft(agent.name);
    setRoleDraft(agent.role ?? "");
  }, [agent.id, agent.name, agent.role]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [soulRes, rulesRes, memRes] = await Promise.all([
        getSoul(agent.id).catch(() => null),
        listRules(agent.id).catch(() => [] as RuleRow[]),
        listMemories(agent.id, true).catch(() => [] as MemoryRow[]),
      ]);
      setSoul(soulRes);
      setSoulDraft(soulRes?.text ?? "");
      setRules(
        rulesRes.filter((r) => r.status === "active" || r.status === "proposed"),
      );
      setMemories(memRes);
    } finally {
      setLoading(false);
    }
  }, [agent.id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2200);
  }, []);

  const handleSaveIdentity = async () => {
    const trimmedName = nameDraft.trim();
    if (!trimmedName || saving) return;
    setSaving(true);
    try {
      await patchTerminalBot(agent.id, {
        name: trimmedName,
        role: roleDraft.trim(),
      });
      onAgentUpdated?.({ name: trimmedName, role: roleDraft.trim() });
      flashNotice(isZh ? "已保存身份信息" : "Profile saved");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSoul = async () => {
    if (saving) return;
    setSaving(true);
    try {
      const updated = await putSoul(agent.id, soulDraft);
      setSoul(updated);
      flashNotice(isZh ? "已保存人设" : "Soul saved");
    } finally {
      setSaving(false);
    }
  };

  const handleAddRule = async () => {
    const text = newRuleText.trim();
    if (!text || saving) return;
    setSaving(true);
    try {
      const created = await createRule(agent.id, text);
      setRules((prev) => [created, ...prev]);
      setNewRuleText("");
      flashNotice(isZh ? "已添加规则" : "Rule added");
    } finally {
      setSaving(false);
    }
  };

  const initial = (agent.name.trim()[0] ?? "A").toUpperCase();
  const activeMemories = memories.filter((m) => !m.forgotten_at);
  const forgottenMemories = memories.filter((m) => Boolean(m.forgotten_at));

  return (
    <div
      data-testid="precision-agent-dossier"
      className="flex h-full min-h-0 flex-col bg-surface font-sans text-foreground"
    >
      {/* 40px flush sub-header matching Chat context strip */}
      <div className="box-border flex h-10 shrink-0 items-center justify-between gap-2.5 border-b border-border-outline bg-surface px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand">
            {initial}
          </span>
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
        {/* Identity editor */}
        <div className="flex flex-col gap-2 rounded-xl border border-border-outline bg-background p-3">
          <div className="flex items-center gap-2">
            <Input
              inputSize="sm"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder={isZh ? "Agent 名称" : "Agent name"}
              className="flex-1"
            />
            <Button
              variant="outline"
              size="sm"
              disabled={saving || !nameDraft.trim()}
              onClick={() => void handleSaveIdentity()}
            >
              <Save size={13} strokeWidth={1.8} />
              <span>{isZh ? "保存" : "Save"}</span>
            </Button>
          </div>
          <Input
            inputSize="sm"
            value={roleDraft}
            onChange={(e) => setRoleDraft(e.target.value)}
            placeholder={
              isZh
                ? "职责简介（例如：负责生成合同与审阅条款）"
                : "Role summary…"
            }
          />
        </div>

        {/* Sub-tab switcher: Soul / Rules / Memory */}
        <div className="inline-flex self-start gap-0.5 rounded-[9px] border border-border-outline bg-background p-[3px]">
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
              <button
                key={id}
                type="button"
                onClick={() => setSubTab(id)}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[7px] border px-2.5 text-[12.5px] font-medium transition-colors",
                  active
                    ? "border-border-outline bg-surface text-foreground shadow-sm"
                    : "border-transparent bg-transparent text-foreground-secondary hover:text-foreground",
                )}
              >
                <Icon size={13} strokeWidth={1.8} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {loading ? (
          <div className="flex items-center gap-2 px-1 py-4 text-[13px] text-foreground-muted">
            <Loader2 size={14} className="animate-spin" />
            <span>
              {isZh ? "正在同步档案与记忆…" : "Syncing profile & memory…"}
            </span>
          </div>
        ) : subTab === "soul" ? (
          <div className="flex flex-col gap-2.5">
            {soul?.proposed_text ? (
              <div className="flex flex-col gap-2 rounded-xl border border-border-outline bg-background p-3">
                <div className="text-[12.5px] font-semibold">
                  {isZh ? "Agent 提议更新人设" : "Proposed Soul Update"}
                </div>
                <div className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground-secondary">
                  {soul.proposed_text}
                </div>
                <div className="flex gap-1.5">
                  <Button
                    variant="default"
                    size="sm"
                    onClick={async () => {
                      const next = await acceptSoul(agent.id);
                      setSoul(next);
                      setSoulDraft(next.text);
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

            <Textarea
              value={soulDraft}
              onChange={(e) => setSoulDraft(e.target.value)}
              rows={10}
              placeholder={
                isZh
                  ? "写下这位 Agent 的性格、工作风格、擅长领域和交付标准…"
                  : "Describe this Agent's persona, tone, domain expertise, and standards…"
              }
              className="resize-y"
            />

            <div className="flex justify-end">
              <Button
                variant="default"
                size="sm"
                disabled={saving}
                onClick={() => void handleSaveSoul()}
              >
                <Save size={13} strokeWidth={1.8} />
                <span>{isZh ? "保存人设" : "Save Soul"}</span>
              </Button>
            </div>
          </div>
        ) : subTab === "rules" ? (
          <div className="flex flex-col gap-2.5">
            <div className="flex items-center gap-2">
              <Input
                inputSize="sm"
                value={newRuleText}
                onChange={(e) => setNewRuleText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleAddRule();
                  }
                }}
                placeholder={
                  isZh
                    ? "添加一条长期规则（例如：输出合同统一使用 Markdown + docx）"
                    : "Add a standing rule…"
                }
                className="flex-1"
              />
              <Button
                variant="outline"
                size="sm"
                disabled={saving || !newRuleText.trim()}
                onClick={() => void handleAddRule()}
              >
                <Plus size={14} strokeWidth={1.8} />
                <span>{isZh ? "添加" : "Add"}</span>
              </Button>
            </div>

            {rules.length === 0 ? (
              <div className="px-0.5 py-2 text-[13px] text-foreground-muted">
                {isZh
                  ? "暂无规则，添加后会持久注入到这位 Agent 的上下文。"
                  : "No standing rules yet."}
              </div>
            ) : (
              rules.map((rule) => (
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
                            setRules((prev) =>
                              prev.filter((r) => r.id !== rule.id),
                            );
                          }}
                          title={isZh ? "拒绝规则" : "Reject"}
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
                        title={isZh ? "移除规则" : "Remove"}
                      >
                        <Trash2 size={12} />
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {activeMemories.length === 0 ? (
              <div className="px-0.5 py-2 text-[13px] text-foreground-muted">
                {isZh
                  ? "这位 Agent 还没有持久记忆。随着你们私聊和协作，它会自动沉淀关键事实。"
                  : "No saved memories yet."}
              </div>
            ) : (
              activeMemories.map((mem) => (
                <div
                  key={mem.id}
                  className="flex items-start justify-between gap-2.5 rounded-[10px] border border-border-outline bg-background px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    {mem.topic ? (
                      <div className="mb-0.5 text-[11.5px] font-semibold text-foreground-secondary">
                        {mem.topic}
                      </div>
                    ) : null}
                    <div className="text-[13px] leading-relaxed">{mem.text}</div>
                  </div>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={async () => {
                      const updated = await forgetMemory(agent.id, mem.id);
                      setMemories((prev) =>
                        prev.map((m) => (m.id === mem.id ? updated : m)),
                      );
                    }}
                    title={isZh ? "遗忘此记忆" : "Forget memory"}
                  >
                    <Trash2 size={12} />
                  </Button>
                </div>
              ))
            )}

            {forgottenMemories.length > 0 ? (
              <div className="mt-1.5 flex flex-col gap-1.5">
                <div className="text-xs text-foreground-muted">
                  {isZh
                    ? `已遗忘 (${forgottenMemories.length})`
                    : `Forgotten (${forgottenMemories.length})`}
                </div>
                {forgottenMemories.map((mem) => (
                  <div
                    key={mem.id}
                    className="flex items-center justify-between gap-2.5 rounded-[10px] border border-dashed border-border-outline px-3 py-2 text-[12.5px] text-foreground-muted"
                  >
                    <span className="flex-1 line-through">{mem.text}</span>
                    <Button
                      variant="outline"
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
