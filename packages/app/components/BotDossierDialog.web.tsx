// 「档案」: one Bot's dossier — SOUL, rules, memory, journal — plus the user-wide team rules.
// A modal on desktop (like BotCreateDialog), a full-screen sheet with a back arrow on a phone.
// The owner edits directly; what a Bot proposes (a rule, a SOUL) waits here or in Needs-you.

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

import { colors, colorAlpha } from "@/lib/colors";
import { describeBotError } from "@/lib/botErrors";
import { closeBotDialog, useTerminalBots, type DossierTabId } from "@/lib/botsStore";
import {
  acceptSoul,
  confirmRule,
  createRule,
  forgetMemory,
  getDossier,
  getSoul,
  getTeamRules,
  listJournal,
  listMemories,
  listRules,
  putSoul,
  putTeamRules,
  rejectRule,
  rejectSoul,
  removeRule,
  restoreMemory,
  updateRule,
  type JournalRow,
  type MemoryRow,
  type RuleRow,
  type SoulRow,
} from "@/lib/botDossierApi";
import {
  createRoutine,
  deleteRoutine,
  formatSchedule,
  listRoutineRuns,
  listRoutines,
  runRoutineNow,
  updateRoutine,
  type BotRoutine,
  type BotRoutineRun,
} from "@/lib/botRoutinesApi";
import {
  KIND_HINTS,
  KIND_LABELS,
  WEEKDAY_CHIPS,
  buildRoutineInput,
  emptyRoutineForm,
  firstLine,
  hasRunningRun,
  routineToForm,
  runStatusLabel,
  sortRuns,
  type RoutineForm,
} from "@/lib/botRoutinesForm";
import type { TerminalBot } from "@/lib/terminalBotsApi";
import { openExternalUrl } from "@/lib/openExternalUrl";
import { rem } from "@/lib/rem";
import "./Primitives.css";

type TabId = DossierTabId;

const TABS: ReadonlyArray<{ id: TabId; label: string }> = [
  { id: "soul", label: "SOUL" },
  { id: "rules", label: "规矩" },
  { id: "memory", label: "记忆" },
  { id: "journal", label: "日志" },
  { id: "routines", label: "定时任务" },
  { id: "team", label: "团队规矩" },
];

const TOUCH = 44;

/** Fetches on mount and on `reload()`; a failed fetch shows the error, not stale data. */
function useLoad<T>(fetcher: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      setData(await fetcher());
      setError(null);
    } catch (err) {
      setError(describeBotError(err, "加载失败").message);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { data, error, reload };
}

export function BotDossierDialog({ bot: requested, initialTab }: { bot: TerminalBot; initialTab?: TabId }) {
  const { bots } = useTerminalBots();
  const bot = bots.find((b) => b.id === requested.id) ?? requested;
  const [tab, setTab] = useState<TabId>(initialTab ?? "soul");
  const narrow = typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches;
  const dossier = useLoad(() => getDossier(bot.id), [bot.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeBotDialog();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const version = dossier.data?.version ?? bot.dossier_version;
  const delivery =
    bot.dossier_notices === false
      ? "档案由钩子自动注入"
      : "档案通过一条提示送达（需要 Bot 运行 offdesk dossier）";

  const header = (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      {narrow ? (
        <button
          type="button"
          data-testid="dossier-back"
          aria-label="返回"
          onClick={closeBotDialog}
          className="odk-btn odk-btn--ghost odk-btn--sm"
          style={{ minHeight: TOUCH, minWidth: TOUCH, padding: 0 }}
        >
          <ArrowLeft size={18} aria-hidden />
        </button>
      ) : null}
      <div
        id="bot-dossier-title"
        style={{ flex: 1, fontSize: rem(17), fontWeight: 600, letterSpacing: "-0.02em", color: colors.fg0 }}
      >
        {bot.name} 的档案
      </div>
      {!narrow ? (
        <button type="button" onClick={closeBotDialog} className="odk-btn odk-btn--ghost odk-btn--sm" data-testid="dossier-close">
          关闭
        </button>
      ) : null}
    </div>
  );

  const body = (
    <>
      <div data-testid="dossier-hint" style={{ fontSize: rem(12), color: colors.fg2 }}>
        {version != null ? <span data-testid="dossier-version">v{version} · </span> : null}
        {delivery}
      </div>
      <div role="tablist" style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            data-testid={`dossier-tab-${t.id}`}
            onClick={() => setTab(t.id)}
            className={`odk-btn odk-btn--sm ${tab === t.id ? "odk-btn--primary" : "odk-btn--secondary"}`}
            style={{ textTransform: "none", ...(narrow ? { minHeight: TOUCH } : null) }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 0 }}>
        {tab === "soul" ? <SoulTab botId={bot.id} narrow={narrow} onChanged={dossier.reload} /> : null}
        {tab === "rules" ? <RulesTab botId={bot.id} narrow={narrow} onChanged={dossier.reload} /> : null}
        {tab === "memory" ? <MemoryTab botId={bot.id} narrow={narrow} onChanged={dossier.reload} /> : null}
        {tab === "journal" ? <JournalTab botId={bot.id} /> : null}
        {tab === "routines" ? <RoutinesTab botId={bot.id} narrow={narrow} /> : null}
        {tab === "team" ? <TeamTab narrow={narrow} onChanged={dossier.reload} /> : null}
      </div>
    </>
  );

  if (narrow) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="bot-dossier-title"
        data-testid="bot-dossier-dialog"
        style={{
          position: "fixed",
          inset: 0,
          zIndex: 1000,
          background: colors.bg1,
          color: colors.fg0,
          display: "flex",
          flexDirection: "column",
          gap: 12,
          padding: "12px 16px 24px",
          boxSizing: "border-box",
          overflowY: "auto",
        }}
      >
        {header}
        {body}
      </div>
    );
  }
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bot-dossier-title"
      data-testid="bot-dossier-dialog"
      onClick={closeBotDialog}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1000,
        background: colorAlpha.overlay,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: 16,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="odk-float"
        style={{
          minWidth: 300,
          maxWidth: 640,
          width: "100%",
          maxHeight: "100%",
          overflowY: "auto",
          boxSizing: "border-box",
          padding: 24,
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        {header}
        {body}
      </div>
    </div>
  );
}

// --- shared bits ---------------------------------------------------------------------------

function fieldStyle(narrow: boolean): CSSProperties {
  return {
    boxSizing: "border-box",
    width: "100%",
    padding: "8px 12px",
    border: `1px solid ${colors.line}`,
    borderRadius: 4,
    background: colors.bg1,
    color: colors.fg0,
    fontFamily: "inherit",
    fontSize: narrow ? 16 : rem(13),
    lineHeight: 1.5,
    resize: "vertical",
  };
}

function btn(narrow: boolean): CSSProperties {
  return { textTransform: "none", ...(narrow ? { minHeight: TOUCH } : null) };
}

function ErrorLine({ error }: { error: string | null }) {
  return error ? (
    <div role="alert" data-testid="dossier-error" style={{ fontSize: rem(12), color: colors.err }}>
      {error}
    </div>
  ) : null;
}

function Muted({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <div data-testid={testId} style={{ fontSize: rem(12), color: colors.fg3 }}>
      {children}
    </div>
  );
}

function Card({ children, testId, dim }: { children: ReactNode; testId?: string; dim?: boolean }) {
  return (
    <div
      data-testid={testId}
      style={{
        border: `1px solid ${colors.lineSoft}`,
        borderRadius: 6,
        padding: 10,
        display: "flex",
        flexDirection: "column",
        gap: 8,
        opacity: dim ? 0.6 : 1,
      }}
    >
      {children}
    </div>
  );
}

const textStyle: CSSProperties = {
  fontSize: rem(13),
  color: colors.fg0,
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};

/** Run a mutation, then refresh; failures show through `describeBotError`. */
function useAct(onDone: () => Promise<void> | void) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>, fallback: string): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onDone();
      return true;
    } catch (err) {
      setError(describeBotError(err, fallback).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { act, busy, error };
}

// --- SOUL ----------------------------------------------------------------------------------

function SoulTab({ botId, narrow, onChanged }: { botId: string; narrow: boolean; onChanged: () => void }) {
  const soul = useLoad<SoulRow>(() => getSoul(botId), [botId]);
  const [draft, setDraft] = useState<string | null>(null);
  const { act, busy, error } = useAct(async () => {
    setDraft(null);
    await soul.reload();
    onChanged();
  });
  if (!soul.data) return soul.error ? <ErrorLine error={soul.error} /> : <Muted>加载中…</Muted>;
  const text = draft ?? soul.data.text;
  const proposal = soul.data.proposed_text;
  return (
    <>
      <Muted>SOUL 是这个 Bot 对自己身份的描述，每次启动都会带上。你可以直接改；Bot 只能提议，由你决定。</Muted>
      <textarea
        data-testid="dossier-soul-text"
        value={text}
        rows={narrow ? 8 : 7}
        placeholder="还没有 SOUL。写几句：它是谁、负责什么、怎么做事。"
        onChange={(e) => setDraft(e.target.value)}
        style={fieldStyle(narrow)}
      />
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button
          type="button"
          data-testid="dossier-soul-save"
          className="odk-btn odk-btn--primary odk-btn--sm"
          style={btn(narrow)}
          disabled={busy || draft == null || draft === soul.data.text}
          onClick={() => void act(() => putSoul(botId, text), "保存失败")}
        >
          保存
        </button>
      </div>
      {proposal ? (
        <Card testId="dossier-soul-proposal">
          <div style={{ fontSize: rem(12), fontWeight: 600, color: colors.fg1 }}>Bot 起草了新的 SOUL</div>
          <div data-testid="dossier-soul-proposal-text" style={textStyle}>
            {proposal}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              data-testid="dossier-soul-accept"
              className="odk-btn odk-btn--primary odk-btn--sm"
              style={btn(narrow)}
              disabled={busy}
              onClick={() => void act(() => acceptSoul(botId), "采纳失败")}
            >
              采纳
            </button>
            <button
              type="button"
              data-testid="dossier-soul-reject"
              className="odk-btn odk-btn--secondary odk-btn--sm"
              style={btn(narrow)}
              disabled={busy}
              onClick={() => void act(() => rejectSoul(botId), "操作失败")}
            >
              不要
            </button>
          </div>
        </Card>
      ) : null}
      <ErrorLine error={error} />
    </>
  );
}

// --- rules ---------------------------------------------------------------------------------

function RulesTab({ botId, narrow, onChanged }: { botId: string; narrow: boolean; onChanged: () => void }) {
  const rules = useLoad<RuleRow[]>(() => listRules(botId), [botId]);
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const { act, busy, error } = useAct(async () => {
    await rules.reload();
    onChanged();
  });
  const active = useMemo(() => (rules.data ?? []).filter((r) => r.status === "active"), [rules.data]);
  const proposed = useMemo(() => (rules.data ?? []).filter((r) => r.status === "proposed"), [rules.data]);

  const add = async () => {
    const value = text.trim();
    if (!value) return;
    if (await act(() => createRule(botId, value), "添加失败")) setText("");
  };

  return (
    <>
      <Muted>这里的规矩立刻生效，Bot 每次都必须遵守。</Muted>
      <textarea
        data-testid="dossier-rule-add"
        value={text}
        rows={2}
        placeholder="新增一条规矩，例如：回客户前先给我看双语预览"
        onChange={(e) => setText(e.target.value)}
        style={fieldStyle(narrow)}
      />
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button
          type="button"
          data-testid="dossier-rule-submit"
          className="odk-btn odk-btn--primary odk-btn--sm"
          style={btn(narrow)}
          disabled={busy || !text.trim()}
          onClick={() => void add()}
        >
          添加
        </button>
      </div>
      <ErrorLine error={error ?? rules.error} />

      {proposed.length > 0 ? (
        <div data-testid="dossier-rules-proposed" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: rem(12), fontWeight: 600, color: colors.fg1 }}>Bot 提议的规矩</div>
          {proposed.map((rule) => (
            <Card key={rule.id} testId="dossier-rule-proposed">
              <div style={textStyle}>{rule.text}</div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  data-testid="dossier-rule-confirm"
                  className="odk-btn odk-btn--primary odk-btn--sm"
                  style={btn(narrow)}
                  disabled={busy}
                  onClick={() => void act(() => confirmRule(botId, rule.id), "确认失败")}
                >
                  确认
                </button>
                <button
                  type="button"
                  data-testid="dossier-rule-reject"
                  className="odk-btn odk-btn--secondary odk-btn--sm"
                  style={btn(narrow)}
                  disabled={busy}
                  onClick={() => void act(() => rejectRule(botId, rule.id), "操作失败")}
                >
                  不要
                </button>
              </div>
            </Card>
          ))}
        </div>
      ) : null}

      <div style={{ fontSize: rem(12), fontWeight: 600, color: colors.fg1 }}>生效中的规矩</div>
      {rules.data && active.length === 0 ? <Muted testId="dossier-rules-empty">还没有规矩。</Muted> : null}
      {active.map((rule) => (
        <Card key={rule.id} testId="dossier-rule">
          {editing?.id === rule.id ? (
            <>
              <textarea
                data-testid="dossier-rule-edit-text"
                value={editing.text}
                rows={2}
                onChange={(e) => setEditing({ id: rule.id, text: e.target.value })}
                style={fieldStyle(narrow)}
              />
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  data-testid="dossier-rule-edit-save"
                  className="odk-btn odk-btn--primary odk-btn--sm"
                  style={btn(narrow)}
                  disabled={busy || !editing.text.trim()}
                  onClick={async () => {
                    if (await act(() => updateRule(botId, rule.id, editing.text.trim()), "保存失败")) setEditing(null);
                  }}
                >
                  保存
                </button>
                <button
                  type="button"
                  className="odk-btn odk-btn--secondary odk-btn--sm"
                  style={btn(narrow)}
                  onClick={() => setEditing(null)}
                >
                  取消
                </button>
              </div>
            </>
          ) : (
            <>
              <div data-testid="dossier-rule-text" style={textStyle}>
                {rule.text}
              </div>
              <div style={{ display: "flex", gap: 8 }}>
                <button
                  type="button"
                  data-testid="dossier-rule-edit"
                  className="odk-btn odk-btn--secondary odk-btn--sm"
                  style={btn(narrow)}
                  onClick={() => setEditing({ id: rule.id, text: rule.text })}
                >
                  编辑
                </button>
                <button
                  type="button"
                  data-testid="dossier-rule-delete"
                  className="odk-btn odk-btn--secondary odk-btn--sm"
                  style={btn(narrow)}
                  disabled={busy}
                  onClick={() => void act(() => removeRule(botId, rule.id), "删除失败")}
                >
                  删除
                </button>
              </div>
            </>
          )}
        </Card>
      ))}
    </>
  );
}

// --- memory --------------------------------------------------------------------------------

function MemoryTab({ botId, narrow, onChanged }: { botId: string; narrow: boolean; onChanged: () => void }) {
  const [showForgotten, setShowForgotten] = useState(false);
  const memories = useLoad<MemoryRow[]>(() => listMemories(botId, showForgotten), [botId, showForgotten]);
  const { act, busy, error } = useAct(async () => {
    await memories.reload();
    onChanged();
  });
  const groups = useMemo(() => {
    const byTopic = new Map<string, MemoryRow[]>();
    for (const m of memories.data ?? []) {
      const list = byTopic.get(m.topic) ?? [];
      list.push(m);
      byTopic.set(m.topic, list);
    }
    return [...byTopic.entries()];
  }, [memories.data]);

  return (
    <>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <Muted>Bot 自己记下的笔记，按主题分组。忘掉的不会再带给 Bot，可以恢复。</Muted>
        <button
          type="button"
          data-testid="dossier-memory-show-forgotten"
          aria-pressed={showForgotten}
          className={`odk-btn odk-btn--sm ${showForgotten ? "odk-btn--primary" : "odk-btn--secondary"}`}
          style={{ ...btn(narrow), flexShrink: 0 }}
          onClick={() => setShowForgotten((v) => !v)}
        >
          显示已忘掉
        </button>
      </div>
      <ErrorLine error={error ?? memories.error} />
      {memories.data && groups.length === 0 ? <Muted testId="dossier-memory-empty">还没有记忆。</Muted> : null}
      {groups.map(([topic, rows]) => (
        <div key={topic} data-testid="dossier-memory-topic" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: rem(12), fontWeight: 600, color: colors.fg1 }}>{topic}</div>
          {rows.map((m) => {
            const forgotten = m.forgotten_at != null;
            return (
              <Card key={m.id} testId={forgotten ? "dossier-memory-forgotten" : "dossier-memory"} dim={forgotten}>
                <div data-testid="dossier-memory-text" style={textStyle}>
                  {m.text}
                </div>
                <div>
                  <button
                    type="button"
                    data-testid={forgotten ? "dossier-memory-restore" : "dossier-memory-forget"}
                    className="odk-btn odk-btn--secondary odk-btn--sm"
                    style={btn(narrow)}
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () => (forgotten ? restoreMemory(botId, m.id) : forgetMemory(botId, m.id)),
                        forgotten ? "恢复失败" : "操作失败",
                      )
                    }
                  >
                    {forgotten ? "恢复" : "忘掉"}
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      ))}
    </>
  );
}

// --- journal -------------------------------------------------------------------------------

const URL_RE = /(https?:\/\/[^\s<>"'）)]+)/g;

function ExternalLink({ url }: { url: string }) {
  return (
    <a
      href={url}
      data-testid="dossier-journal-link"
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => {
        e.preventDefault();
        openExternalUrl(url);
      }}
      style={{ color: colors.info, textDecoration: "underline" }}
    >
      {url}
    </a>
  );
}

/** The line with every URL in it clickable. */
function Linkified({ text }: { text: string }) {
  const parts = text.split(URL_RE);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? <ExternalLink key={i} url={part} /> : <span key={i}>{part}</span>,
      )}
    </>
  );
}

function JournalTab({ botId }: { botId: string }) {
  const journal = useLoad<JournalRow[]>(() => listJournal(botId), [botId]);
  const rows = useMemo(() => [...(journal.data ?? [])].sort((a, b) => b.at - a.at), [journal.data]);
  return (
    <>
      <Muted>事项收尾时系统自动记一行（编号、标题、收尾说明、链接），新的在上。</Muted>
      <ErrorLine error={journal.error} />
      {journal.data && rows.length === 0 ? <Muted testId="dossier-journal-empty">还没有日志。</Muted> : null}
      {rows.map((row) => (
        <Card key={row.id} testId="dossier-journal-line">
          <div style={textStyle}>
            <Linkified text={row.line} />
            {row.link && !row.line.includes(row.link) ? (
              <>
                {" "}
                <ExternalLink url={row.link} />
              </>
            ) : null}
          </div>
          <div style={{ fontSize: rem(11), color: colors.fg3 }}>{new Date(row.at).toLocaleString()}</div>
        </Card>
      ))}
    </>
  );
}

// --- team rules ----------------------------------------------------------------------------

function TeamTab({ narrow, onChanged }: { narrow: boolean; onChanged: () => void }) {
  const team = useLoad(() => getTeamRules(), []);
  const [draft, setDraft] = useState<string | null>(null);
  const { act, busy, error } = useAct(async () => {
    setDraft(null);
    await team.reload();
    onChanged();
  });
  if (!team.data) return team.error ? <ErrorLine error={team.error} /> : <Muted>加载中…</Muted>;
  const text = draft ?? team.data.text;
  return (
    <>
      <Muted testId="dossier-team-note">适用于所有 Bot，并替代你个人的规矩（比如 ~/.claude/CLAUDE.md）对它们生效。</Muted>
      <textarea
        data-testid="dossier-team-text"
        value={text}
        rows={narrow ? 8 : 7}
        placeholder="例如：所有改动先开 PR，不直接推 main。"
        onChange={(e) => setDraft(e.target.value)}
        style={fieldStyle(narrow)}
      />
      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button
          type="button"
          data-testid="dossier-team-save"
          className="odk-btn odk-btn--primary odk-btn--sm"
          style={btn(narrow)}
          disabled={busy || draft == null || draft === team.data.text}
          onClick={() => void act(() => putTeamRules(text), "保存失败")}
        >
          保存
        </button>
      </div>
      <ErrorLine error={error} />
    </>
  );
}

// --- routines ------------------------------------------------------------------------------

const RUN_POLL_MS = 2_000;
const RUN_POLL_MAX_MS = 60_000;

const timeText = (ms: number | null | undefined) => (ms ? new Date(ms).toLocaleString() : "");

const chipStyle = (on: boolean, narrow: boolean): CSSProperties => ({
  ...btn(narrow),
  minWidth: narrow ? TOUCH : 36,
  padding: "0 8px",
  ...(on ? null : { opacity: 0.85 }),
});

function RoutineFormCard({
  initial,
  narrow,
  busy,
  error,
  onSubmit,
  onCancel,
}: {
  initial: RoutineForm;
  narrow: boolean;
  busy: boolean;
  error: string | null;
  onSubmit: (form: RoutineForm) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<RoutineForm>(initial);
  const [advanced, setAdvanced] = useState(false);
  const set = (patch: Partial<RoutineForm>) => setForm((f) => ({ ...f, ...patch }));
  const label: CSSProperties = { fontSize: rem(12), fontWeight: 600, color: colors.fg1 };
  const toggleDay = (d: number) =>
    set({ weekdays: form.weekdays.includes(d) ? form.weekdays.filter((x) => x !== d) : [...form.weekdays, d] });
  return (
    <Card testId="routine-form">
      <div style={label}>名称</div>
      <input
        data-testid="routine-form-name"
        value={form.name}
        maxLength={60}
        placeholder="例如：早上看收件箱"
        onChange={(e) => set({ name: e.target.value })}
        style={{ ...fieldStyle(narrow), ...(narrow ? { minHeight: TOUCH } : null) }}
      />
      <div style={label}>类型</div>
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {(["remind", "patrol", "tidy"] as const).map((k) => (
          <button
            key={k}
            type="button"
            data-testid={`routine-form-kind-${k}`}
            aria-pressed={form.kind === k}
            className={`odk-btn odk-btn--sm ${form.kind === k ? "odk-btn--primary" : "odk-btn--secondary"}`}
            style={btn(narrow)}
            onClick={() => set({ kind: k })}
          >
            {KIND_LABELS[k]}
          </button>
        ))}
      </div>
      <Muted>{KIND_HINTS[form.kind]}</Muted>
      <div style={label}>什么时候</div>
      <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
        {(["daily", "every_hours"] as const).map((k) => (
          <button
            key={k}
            type="button"
            data-testid={`routine-form-schedule-${k}`}
            aria-pressed={form.scheduleKind === k}
            className={`odk-btn odk-btn--sm ${form.scheduleKind === k ? "odk-btn--primary" : "odk-btn--secondary"}`}
            style={btn(narrow)}
            onClick={() => set({ scheduleKind: k })}
          >
            {k === "daily" ? "每天定点" : "每隔几小时"}
          </button>
        ))}
      </div>
      {form.scheduleKind === "daily" ? (
        <>
          <input
            data-testid="routine-form-at"
            type="time"
            value={form.at}
            onChange={(e) => set({ at: e.target.value })}
            style={{ ...fieldStyle(narrow), width: "auto", ...(narrow ? { minHeight: TOUCH } : null) }}
          />
          <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
            {WEEKDAY_CHIPS.map((name, d) => {
              const on = form.weekdays.includes(d);
              return (
                <button
                  key={d}
                  type="button"
                  data-testid={`routine-form-day-${d}`}
                  aria-pressed={on}
                  className={`odk-btn odk-btn--sm ${on ? "odk-btn--primary" : "odk-btn--secondary"}`}
                  style={chipStyle(on, narrow)}
                  onClick={() => toggleDay(d)}
                >
                  周{name}
                </button>
              );
            })}
          </div>
        </>
      ) : (
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: rem(13), color: colors.fg1 }}>每</span>
          <input
            data-testid="routine-form-every"
            inputMode="numeric"
            value={form.everyHours}
            onChange={(e) => set({ everyHours: e.target.value })}
            style={{ ...fieldStyle(narrow), width: 80, ...(narrow ? { minHeight: TOUCH } : null) }}
          />
          <span style={{ fontSize: rem(13), color: colors.fg1 }}>小时（从 0 点起算）</span>
        </div>
      )}
      {form.kind !== "tidy" ? (
        <>
          <div style={label}>{form.kind === "remind" ? "提醒内容" : "巡查要做什么"}</div>
          <textarea
            data-testid="routine-form-prompt"
            value={form.prompt}
            rows={narrow ? 4 : 3}
            placeholder={form.kind === "remind" ? "例如：看一下收件箱" : "例如：检查有没有失败的 CI，有就 offdesk ask 我"}
            onChange={(e) => set({ prompt: e.target.value })}
            style={fieldStyle(narrow)}
          />
        </>
      ) : null}
      <button
        type="button"
        data-testid="routine-form-advanced"
        aria-expanded={advanced}
        className="odk-btn odk-btn--ghost odk-btn--sm"
        style={{ ...btn(narrow), alignSelf: "flex-start" }}
        onClick={() => setAdvanced((v) => !v)}
      >
        {advanced ? "收起高级选项" : "高级选项"}
      </button>
      {advanced ? (
        <>
          <div style={label}>补跑宽限（分钟）</div>
          <input
            data-testid="routine-form-grace"
            inputMode="numeric"
            value={form.graceMinutes}
            onChange={(e) => set({ graceMinutes: e.target.value })}
            style={{ ...fieldStyle(narrow), width: 120, ...(narrow ? { minHeight: TOUCH } : null) }}
          />
          <Muted>Hub 或机器停机后，最晚多久之内还会补跑一次；更久的记为「错过」。</Muted>
        </>
      ) : null}
      <ErrorLine error={error} />
      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          data-testid="routine-form-save"
          className="odk-btn odk-btn--primary odk-btn--sm"
          style={btn(narrow)}
          disabled={busy}
          onClick={() => onSubmit(form)}
        >
          保存
        </button>
        <button
          type="button"
          data-testid="routine-form-cancel"
          className="odk-btn odk-btn--secondary odk-btn--sm"
          style={btn(narrow)}
          onClick={onCancel}
        >
          取消
        </button>
      </div>
    </Card>
  );
}

function RunList({ routine, runs, error }: { routine: BotRoutine; runs: BotRoutineRun[] | null; error: string | null }) {
  const mono = routine.kind !== "remind";
  return (
    <div data-testid="routine-runs" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      <ErrorLine error={error} />
      {runs && runs.length === 0 ? <Muted testId="routine-runs-empty">还没有运行记录。</Muted> : null}
      {!runs && !error ? <Muted>加载中…</Muted> : null}
      {runs ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 260, overflowY: "auto" }}>
          {sortRuns(runs).map((run) => (
            <div
              key={run.id}
              data-testid="routine-run"
              data-status={run.status}
              style={{ borderTop: `1px solid ${colors.lineSoft}`, paddingTop: 6 }}
            >
              <div style={{ display: "flex", gap: 8, fontSize: rem(12), color: colors.fg2 }}>
                <span data-testid="routine-run-status" style={{ fontWeight: 600, color: run.status === "failed" ? colors.err : colors.fg1 }}>
                  {runStatusLabel(run.status)}
                </span>
                <span>{timeText(run.started_at)}</span>
              </div>
              {run.result ? (
                <div
                  data-testid="routine-run-result"
                  style={{
                    ...textStyle,
                    fontSize: rem(12),
                    ...(mono ? { fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace" } : null),
                    maxHeight: 180,
                    overflowY: "auto",
                  }}
                >
                  {run.result}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function RoutineCard({
  routine,
  narrow,
  busy,
  act,
  onEdit,
  onChanged,
}: {
  routine: BotRoutine;
  narrow: boolean;
  busy: boolean;
  act: (fn: () => Promise<unknown>, fallback: string) => Promise<boolean>;
  onEdit: () => void;
  onChanged: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [runs, setRuns] = useState<BotRoutineRun[] | null>(null);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [polling, setPolling] = useState(false);
  const alive = useRef(true);
  useEffect(() => () => void (alive.current = false), []);

  const loadRuns = useCallback(async () => {
    try {
      const list = await listRoutineRuns(routine.id);
      if (!alive.current) return [] as BotRoutineRun[];
      setRuns(list);
      setRunsError(null);
      return list;
    } catch (err) {
      if (alive.current) setRunsError(describeBotError(err, "加载运行记录失败").message);
      return null;
    }
  }, [routine.id]);

  useEffect(() => {
    if (open) void loadRuns();
  }, [open, loadRuns, routine.last_run_at]);

  // After 「立即运行」: refresh every ~2 s until nothing is running, for at most ~60 s.
  useEffect(() => {
    if (!polling) return;
    let stopped = false;
    const started = Date.now();
    const tick = async () => {
      const list = await loadRuns();
      if (stopped) return;
      await onChanged();
      if ((list && !hasRunningRun(list)) || Date.now() - started >= RUN_POLL_MAX_MS) {
        setPolling(false);
        return;
      }
      timer = setTimeout(() => void tick(), RUN_POLL_MS);
    };
    let timer = setTimeout(() => void tick(), 0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [polling, loadRuns]);

  const running = polling || hasRunningRun(runs);
  const result = firstLine(routine.last_result);
  return (
    <Card testId="routine" dim={!routine.enabled}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span data-testid="routine-name" style={{ ...textStyle, fontWeight: 600, flex: 1, minWidth: 120 }}>
          {routine.name}
        </span>
        <span
          data-testid="routine-kind"
          style={{ fontSize: rem(11), color: colors.fg2, border: `1px solid ${colors.lineSoft}`, borderRadius: 4, padding: "1px 6px" }}
        >
          {KIND_LABELS[routine.kind]}
        </span>
      </div>
      <div data-testid="routine-schedule" style={{ fontSize: rem(12), color: colors.fg1 }}>
        {formatSchedule(routine)}
      </div>
      {routine.last_run_at ? (
        <div data-testid="routine-last" style={{ fontSize: rem(12), color: colors.fg2, overflowWrap: "anywhere" }}>
          上次 {timeText(routine.last_run_at)}
          {result ? ` · ${result}` : ""}
        </div>
      ) : (
        <Muted testId="routine-last-none">还没有运行过。</Muted>
      )}
      {routine.missed_count > 0 ? (
        <div data-testid="routine-missed" style={{ fontSize: rem(12), color: colors.warn }}>
          错过 {routine.missed_count} 次
        </div>
      ) : null}
      {running ? (
        <div data-testid="routine-running" style={{ fontSize: rem(12), color: colors.info }}>
          运行中…
        </div>
      ) : null}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          data-testid="routine-toggle"
          role="switch"
          aria-checked={routine.enabled}
          className={`odk-btn odk-btn--sm ${routine.enabled ? "odk-btn--primary" : "odk-btn--secondary"}`}
          style={btn(narrow)}
          disabled={busy}
          onClick={() => void act(() => updateRoutine(routine.id, { enabled: !routine.enabled }), "操作失败")}
        >
          {routine.enabled ? "已启用" : "已停用"}
        </button>
        <button
          type="button"
          data-testid="routine-run-now"
          className="odk-btn odk-btn--secondary odk-btn--sm"
          style={btn(narrow)}
          disabled={busy || running}
          onClick={async () => {
            const ok = await act(() => runRoutineNow(routine.id), "运行失败");
            if (ok) {
              setOpen(true);
              setPolling(true);
            }
          }}
        >
          立即运行
        </button>
        <button
          type="button"
          data-testid="routine-runs-toggle"
          aria-expanded={open}
          className="odk-btn odk-btn--secondary odk-btn--sm"
          style={btn(narrow)}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? "收起记录" : "运行记录"}
        </button>
        <button
          type="button"
          data-testid="routine-edit"
          className="odk-btn odk-btn--secondary odk-btn--sm"
          style={btn(narrow)}
          onClick={onEdit}
        >
          编辑
        </button>
        {confirming ? (
          <>
            <button
              type="button"
              data-testid="routine-delete-confirm"
              className="odk-btn odk-btn--primary odk-btn--sm"
              style={btn(narrow)}
              disabled={busy}
              onClick={() => void act(() => deleteRoutine(routine.id), "删除失败")}
            >
              确认删除
            </button>
            <button
              type="button"
              className="odk-btn odk-btn--secondary odk-btn--sm"
              style={btn(narrow)}
              onClick={() => setConfirming(false)}
            >
              取消
            </button>
          </>
        ) : (
          <button
            type="button"
            data-testid="routine-delete"
            className="odk-btn odk-btn--secondary odk-btn--sm"
            style={btn(narrow)}
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            删除
          </button>
        )}
      </div>
      {open ? <RunList routine={routine} runs={runs} error={runsError} /> : null}
    </Card>
  );
}

function RoutinesTab({ botId, narrow }: { botId: string; narrow: boolean }) {
  const routines = useLoad<BotRoutine[]>(() => listRoutines(botId), [botId]);
  const [editing, setEditing] = useState<{ id: string | null; form: RoutineForm } | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { act, busy, error } = useAct(async () => {
    await routines.reload();
  });

  const submit = async (form: RoutineForm) => {
    const built = buildRoutineInput(form);
    if (!built.ok) {
      setFormError(built.error);
      return;
    }
    setFormError(null);
    const id = editing?.id ?? null;
    const ok = await act(
      () => (id ? updateRoutine(id, built.input) : createRoutine(botId, built.input)),
      "保存失败",
    );
    if (ok) setEditing(null);
  };

  return (
    <>
      <Muted>让 Bot 按时做事：到点提醒它、让它后台巡查、或整理自己的记忆。时间按这台设备的时区。</Muted>
      <div>
        <button
          type="button"
          data-testid="routine-add"
          className="odk-btn odk-btn--primary odk-btn--sm"
          style={btn(narrow)}
          disabled={editing != null}
          onClick={() => {
            setFormError(null);
            setEditing({ id: null, form: emptyRoutineForm() });
          }}
        >
          新增定时任务
        </button>
      </div>
      <ErrorLine error={error ?? routines.error} />
      {editing && editing.id == null ? (
        <RoutineFormCard
          initial={editing.form}
          narrow={narrow}
          busy={busy}
          error={formError}
          onSubmit={(f) => void submit(f)}
          onCancel={() => setEditing(null)}
        />
      ) : null}
      {routines.data && routines.data.length === 0 && !editing ? (
        <Muted testId="routines-empty">还没有定时任务。</Muted>
      ) : null}
      {(routines.data ?? []).map((r) =>
        editing?.id === r.id ? (
          <RoutineFormCard
            key={r.id}
            initial={editing.form}
            narrow={narrow}
            busy={busy}
            error={formError}
            onSubmit={(f) => void submit(f)}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <RoutineCard
            key={r.id}
            routine={r}
            narrow={narrow}
            busy={busy}
            act={act}
            onEdit={() => {
              setFormError(null);
              setEditing({ id: r.id, form: routineToForm(r) });
            }}
            onChanged={routines.reload}
          />
        ),
      )}
    </>
  );
}
