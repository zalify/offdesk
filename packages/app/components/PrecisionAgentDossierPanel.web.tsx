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
import { useI18n } from "@/lib/i18n";
import { patchTerminalBot } from "@/lib/terminalBotsApi";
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

  // Identity
  const [nameDraft, setNameDraft] = useState(agent.name);
  const [roleDraft, setRoleDraft] = useState(agent.role ?? "");

  // Soul
  const [soul, setSoul] = useState<SoulRow | null>(null);
  const [soulDraft, setSoulDraft] = useState("");

  // Rules
  const [rules, setRules] = useState<RuleRow[]>([]);
  const [newRuleText, setNewRuleText] = useState("");

  // Memories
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
      setRules(rulesRes.filter((r) => r.status === "active" || r.status === "proposed"));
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
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        background: "rgb(var(--color-bg-2))",
        color: "rgb(var(--color-fg-0))",
      }}
    >
      {/* 40px flush sub-header matching Chat context strip */}
      <div
        style={{
          boxSizing: "border-box",
          height: 40,
          flexShrink: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          padding: "0 14px",
          borderBottom: "1px solid rgb(var(--color-line-soft))",
          background: "rgb(var(--color-bg-2))",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
          <span
            style={{
              width: 22,
              height: 22,
              borderRadius: 7,
              background: "var(--color-brand-soft, rgb(79 70 229 / 0.12))",
              color: "var(--color-brand, #4F46E5)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 11.5,
              fontWeight: 600,
              flexShrink: 0,
            }}
          >
            {initial}
          </span>
          <span
            style={{
              fontSize: 13.5,
              fontWeight: 600,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {agent.name}
          </span>
          {agent.handle ? (
            <span
              style={{
                fontFamily: "var(--font-mono)",
                fontSize: 11,
                color: "rgb(var(--color-fg-3))",
              }}
            >
              @{agent.handle}
            </span>
          ) : null}
        </div>
        {notice ? (
          <span
            style={{
              fontSize: 12,
              fontWeight: 500,
              color: "var(--color-brand, #4F46E5)",
              flexShrink: 0,
            }}
          >
            {notice}
          </span>
        ) : null}
      </div>

      {/* Scrollable body */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "16px 16px 24px",
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        {/* Identity editor */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 8,
            padding: 12,
            borderRadius: 12,
            border: "1px solid rgb(var(--color-line-soft))",
            background: "rgb(var(--color-bg-0))",
          }}
        >
          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="text"
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder={isZh ? "AI 同事名称" : "AI member name"}
              style={{
                flex: 1,
                minWidth: 0,
                height: 32,
                padding: "0 10px",
                borderRadius: 8,
                border: "1px solid rgb(var(--color-line-soft))",
                background: "rgb(var(--color-bg-2))",
                color: "rgb(var(--color-fg-0))",
                fontSize: 13,
                fontFamily: "var(--font-sans)",
              }}
            />
            <button
              type="button"
              className="odk-btn odk-btn--sm"
              disabled={saving || !nameDraft.trim()}
              onClick={() => void handleSaveIdentity()}
            >
              <Save size={13} />
              <span>{isZh ? "保存" : "Save"}</span>
            </button>
          </div>
          <input
            type="text"
            value={roleDraft}
            onChange={(e) => setRoleDraft(e.target.value)}
            placeholder={isZh ? "职责简介（例如：负责生成合同与审阅条款）" : "Role summary…"}
            style={{
              width: "100%",
              boxSizing: "border-box",
              height: 32,
              padding: "0 10px",
              borderRadius: 8,
              border: "1px solid rgb(var(--color-line-soft))",
              background: "rgb(var(--color-bg-2))",
              color: "rgb(var(--color-fg-0))",
              fontSize: 13,
              fontFamily: "var(--font-sans)",
            }}
          />
        </div>

        {/* Sub-tab switcher: Soul / Rules / Memory */}
        <div
          style={{
            display: "inline-flex",
            alignSelf: "flex-start",
            gap: 2,
            padding: 3,
            borderRadius: 9,
            background: "rgb(var(--color-bg-0))",
            border: "1px solid rgb(var(--color-line-soft))",
          }}
        >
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
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                  height: 28,
                  padding: "0 10px",
                  borderRadius: 7,
                  border: active
                    ? "1px solid rgb(var(--color-line-soft))"
                    : "1px solid transparent",
                  background: active ? "rgb(var(--color-bg-2))" : "transparent",
                  color: active ? "rgb(var(--color-fg-0))" : "rgb(var(--color-fg-2))",
                  fontSize: 12.5,
                  fontWeight: 500,
                  cursor: "pointer",
                }}
              >
                <Icon size={13} strokeWidth={1.8} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {loading ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "16px 4px",
              fontSize: 13,
              color: "rgb(var(--color-fg-3))",
            }}
          >
            <Loader2 size={14} className="animate-spin" />
            <span>{isZh ? "正在同步档案与记忆…" : "Syncing profile & memory…"}</span>
          </div>
        ) : subTab === "soul" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {soul?.proposed_text ? (
              <div
                style={{
                  padding: 12,
                  borderRadius: 12,
                  border: "1px solid rgb(var(--color-line-soft))",
                  background: "rgb(var(--color-bg-0))",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                }}
              >
                <div style={{ fontSize: 12.5, fontWeight: 600 }}>
                  {isZh ? "AI 同事提议更新人设" : "Proposed Soul Update"}
                </div>
                <div
                  style={{
                    fontSize: 13,
                    lineHeight: 1.55,
                    whiteSpace: "pre-wrap",
                    color: "rgb(var(--color-fg-1))",
                  }}
                >
                  {soul.proposed_text}
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="odk-btn odk-btn--sm odk-btn--primary"
                    onClick={async () => {
                      const next = await acceptSoul(agent.id);
                      setSoul(next);
                      setSoulDraft(next.text);
                      flashNotice(isZh ? "已采纳人设" : "Accepted");
                    }}
                  >
                    <Check size={13} />
                    <span>{isZh ? "采纳" : "Accept"}</span>
                  </button>
                  <button
                    type="button"
                    className="odk-btn odk-btn--sm"
                    onClick={async () => {
                      const next = await rejectSoul(agent.id);
                      setSoul(next);
                    }}
                  >
                    <X size={13} />
                    <span>{isZh ? "忽略" : "Dismiss"}</span>
                  </button>
                </div>
              </div>
            ) : null}

            <textarea
              value={soulDraft}
              onChange={(e) => setSoulDraft(e.target.value)}
              rows={10}
              placeholder={
                isZh
                  ? "写下这位 AI 同事的性格、工作风格、擅长领域和交付标准…"
                  : "Describe this AI member's persona, tone, domain expertise, and standards…"
              }
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: 12,
                borderRadius: 12,
                border: "1px solid rgb(var(--color-line-soft))",
                background: "rgb(var(--color-bg-2))",
                color: "rgb(var(--color-fg-0))",
                fontFamily: "var(--font-sans)",
                fontSize: 13.5,
                lineHeight: 1.6,
                resize: "vertical",
              }}
            />

            <div style={{ display: "flex", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="odk-btn odk-btn--sm odk-btn--primary"
                disabled={saving}
                onClick={() => void handleSaveSoul()}
              >
                <Save size={13} />
                <span>{isZh ? "保存人设" : "Save Soul"}</span>
              </button>
            </div>
          </div>
        ) : subTab === "rules" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", gap: 6 }}>
              <input
                type="text"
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
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: 34,
                  padding: "0 10px",
                  borderRadius: 8,
                  border: "1px solid rgb(var(--color-line-soft))",
                  background: "rgb(var(--color-bg-2))",
                  color: "rgb(var(--color-fg-0))",
                  fontSize: 13,
                }}
              />
              <button
                type="button"
                className="odk-btn odk-btn--sm"
                disabled={saving || !newRuleText.trim()}
                onClick={() => void handleAddRule()}
              >
                <Plus size={14} />
                <span>{isZh ? "添加" : "Add"}</span>
              </button>
            </div>

            {rules.length === 0 ? (
              <div style={{ fontSize: 13, color: "rgb(var(--color-fg-3))", padding: "8px 2px" }}>
                {isZh ? "暂无规则，添加后会持久注入到这位 AI 同事的上下文。" : "No standing rules yet."}
              </div>
            ) : (
              rules.map((rule) => (
                <div
                  key={rule.id}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgb(var(--color-line-soft))",
                    background: "rgb(var(--color-bg-0))",
                  }}
                >
                  <div style={{ fontSize: 13, lineHeight: 1.5, flex: 1 }}>
                    {rule.status === "proposed" ? (
                      <span
                        style={{
                          display: "inline-block",
                          marginRight: 6,
                          fontSize: 11,
                          fontWeight: 600,
                          color: "var(--color-brand, #4F46E5)",
                        }}
                      >
                        {isZh ? "[提议]" : "[Proposed]"}
                      </span>
                    ) : null}
                    {rule.text}
                  </div>
                  <div style={{ display: "inline-flex", gap: 4, flexShrink: 0 }}>
                    {rule.status === "proposed" ? (
                      <>
                        <button
                          type="button"
                          className="odk-btn odk-btn--xs odk-btn--primary"
                          onClick={async () => {
                            const updated = await confirmRule(agent.id, rule.id);
                            setRules((prev) =>
                              prev.map((r) => (r.id === rule.id ? updated : r)),
                            );
                          }}
                          title={isZh ? "采纳规则" : "Confirm"}
                        >
                          <Check size={12} />
                        </button>
                        <button
                          type="button"
                          className="odk-btn odk-btn--xs"
                          onClick={async () => {
                            await rejectRule(agent.id, rule.id);
                            setRules((prev) => prev.filter((r) => r.id !== rule.id));
                          }}
                          title={isZh ? "拒绝规则" : "Reject"}
                        >
                          <X size={12} />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="odk-btn odk-btn--xs odk-btn--ghost"
                        onClick={async () => {
                          await removeRule(agent.id, rule.id);
                          setRules((prev) => prev.filter((r) => r.id !== rule.id));
                        }}
                        title={isZh ? "移除规则" : "Remove"}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {activeMemories.length === 0 ? (
              <div style={{ fontSize: 13, color: "rgb(var(--color-fg-3))", padding: "8px 2px" }}>
                {isZh
                  ? "这位 AI 同事还没有持久记忆。随着你们私聊和协作，它会自动沉淀关键事实。"
                  : "No saved memories yet."}
              </div>
            ) : (
              activeMemories.map((mem) => (
                <div
                  key={mem.id}
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "10px 12px",
                    borderRadius: 10,
                    border: "1px solid rgb(var(--color-line-soft))",
                    background: "rgb(var(--color-bg-0))",
                  }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {mem.topic ? (
                      <div
                        style={{
                          fontSize: 11.5,
                          fontWeight: 600,
                          color: "rgb(var(--color-fg-2))",
                          marginBottom: 3,
                        }}
                      >
                        {mem.topic}
                      </div>
                    ) : null}
                    <div style={{ fontSize: 13, lineHeight: 1.5 }}>{mem.text}</div>
                  </div>
                  <button
                    type="button"
                    className="odk-btn odk-btn--xs odk-btn--ghost"
                    onClick={async () => {
                      const updated = await forgetMemory(agent.id, mem.id);
                      setMemories((prev) =>
                        prev.map((m) => (m.id === mem.id ? updated : m)),
                      );
                    }}
                    title={isZh ? "遗忘此记忆" : "Forget memory"}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))
            )}

            {forgottenMemories.length > 0 ? (
              <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ fontSize: 12, color: "rgb(var(--color-fg-3))" }}>
                  {isZh
                    ? `已遗忘 (${forgottenMemories.length})`
                    : `Forgotten (${forgottenMemories.length})`}
                </div>
                {forgottenMemories.map((mem) => (
                  <div
                    key={mem.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 10,
                      padding: "8px 12px",
                      borderRadius: 10,
                      border: "1px dashed rgb(var(--color-line-soft))",
                      color: "rgb(var(--color-fg-3))",
                      fontSize: 12.5,
                    }}
                  >
                    <span style={{ textDecoration: "line-through", flex: 1 }}>
                      {mem.text}
                    </span>
                    <button
                      type="button"
                      className="odk-btn odk-btn--xs"
                      onClick={async () => {
                        const updated = await restoreMemory(agent.id, mem.id);
                        setMemories((prev) =>
                          prev.map((m) => (m.id === mem.id ? updated : m)),
                        );
                      }}
                    >
                      <RotateCcw size={12} />
                      <span>{isZh ? "恢复" : "Restore"}</span>
                    </button>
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
