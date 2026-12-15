// 「新建 Bot」 (and, internally, the dispatcher variant): starts a coding agent in a new terminal (agent-runs) and then turns
// that terminal into a Bot. Two steps on purpose: if adopting fails after the run started the
// terminal is kept (never killed) and the person can retry just the adopt step.

import { useEffect, useMemo, useRef, useState } from "react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import type { InstalledAgent, MachineInfo, SpaceInfo, TerminalInfo } from "@offdesk/shared";

import { colors, colorAlpha } from "@/lib/colors";
import { describeBotError } from "@/lib/botErrors";
import { closeBotDialog, refreshBots } from "@/lib/botsStore";
import { updateSpace } from "@/lib/api";
import {
  adoptTerminalBot,
  listMachineAgents,
  startAgentRun,
} from "@/lib/terminalBotsApi";
import { rem } from "@/lib/rem";
import "./Primitives.css";

type Engine = "claude" | "codex" | "antigravity";

const ENGINES: ReadonlyArray<{ id: Engine; label: string }> = [
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity" },
];

export interface BotCreateContext {
  spaces: SpaceInfo[];
  activeSpaceId: string | null;
  machines: MachineInfo[];
  machineOnline: Record<string, boolean>;
  activeMachineId: string | null;
  deviceId: string | null;
  /** Take the machine's control lease if this device doesn't hold it. */
  ensureControl: (machineId: string) => Promise<void>;
  /** Put the freshly started terminal (and its tab) into the workbench. */
  onTerminalStarted: (terminal: TerminalInfo) => Promise<void>;
  /** Focus the Bot's terminal in chat view. */
  onOpenTerminal: (terminal: { id: string; machine_id: string }) => void;
}

export function BotCreateDialog({
  isManager,
  ctx,
}: {
  isManager: boolean;
  ctx: BotCreateContext;
}) {
  const { spaces, activeSpaceId, machines, machineOnline, activeMachineId } = ctx;
  const space = activeSpaceId ? spaces.find((s) => s.id === activeSpaceId) ?? null : null;

  const onlineMachines = useMemo(
    () => machines.filter((m) => Boolean(machineOnline[m.id])),
    [machines, machineOnline],
  );
  const defaultMachine =
    onlineMachines.find((m) => m.id === activeMachineId)?.id ?? onlineMachines[0]?.id ?? "";

  const [name, setName] = useState(isManager ? "调度" : "");
  const [role, setRole] = useState("");
  const [machineId, setMachineId] = useState(defaultMachine);
  const [cwd, setCwd] = useState(space?.default_cwd ?? "");
  const [engine, setEngine] = useState<Engine>("claude");
  const [worktree, setWorktree] = useState(false);
  const [installed, setInstalled] = useState<InstalledAgent[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set once the terminal exists but adopting failed: the retry only re-runs the adopt step.
  const [started, setStarted] = useState<TerminalInfo | null>(null);
  const [adoptError, setAdoptError] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!machineId && defaultMachine) setMachineId(defaultMachine);
  }, [machineId, defaultMachine]);

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeBotDialog();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Which agent CLIs the chosen machine has; an empty list means "not reported yet", which
  // leaves every engine selectable rather than blocking creation.
  useEffect(() => {
    if (!machineId) return;
    const controller = new AbortController();
    setInstalled(null);
    listMachineAgents(machineId, controller.signal)
      .then((agents) => {
        setInstalled(agents);
        if (agents.length > 0 && !agents.some((a) => a.agent === engine)) {
          const first = ENGINES.find((e) => agents.some((a) => a.agent === e.id));
          if (first) setEngine(first.id);
        }
      })
      .catch(() => setInstalled([]));
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [machineId]);

  const engineAvailable = (id: Engine) =>
    !installed || installed.length === 0 || installed.some((a) => a.agent === id);

  const trimmedName = name.trim();
  const trimmedCwd = cwd.trim();
  const canSubmit =
    !busy && !started && trimmedName.length > 0 && trimmedCwd.length > 0 && Boolean(machineId);

  const adopt = async (terminal: TerminalInfo) => {
    await adoptTerminalBot({
      terminal_id: terminal.id,
      name: trimmedName,
      role: role.trim(),
      space_id: activeSpaceId,
      is_manager: isManager,
    });
    await refreshBots();
    closeBotDialog();
    ctx.onOpenTerminal(terminal);
  };

  const submit = async () => {
    if (!canSubmit || !ctx.deviceId) {
      if (!ctx.deviceId) setError("设备还没准备好，请稍后再试。");
      return;
    }
    setBusy(true);
    setError(null);
    let terminal: TerminalInfo;
    try {
      if (space && !space.default_cwd) {
        // The Space had no directory: remember this one for the next Bot.
        await updateSpace(space.id, { default_cwd: trimmedCwd }).catch(() => undefined);
      }
      await ctx.ensureControl(machineId);
      const result = await startAgentRun({
        machine_id: machineId,
        agent: engine,
        cwd: trimmedCwd,
        space_id: activeSpaceId ?? undefined,
        label: trimmedName,
        permission_mode: "auto",
        device_id: ctx.deviceId,
        bot: true,
        worktree,
        manager: isManager,
      });
      terminal = result.terminal;
      await ctx.onTerminalStarted(terminal);
    } catch (err) {
      setError(describeBotError(err, "启动失败").message);
      setBusy(false);
      return;
    }
    setStarted(terminal);
    try {
      await adopt(terminal);
    } catch (err) {
      setAdoptError(describeBotError(err, "设为 Bot 失败").message);
      setBusy(false);
    }
  };

  const retryAdopt = async () => {
    if (!started) return;
    setBusy(true);
    setAdoptError(null);
    try {
      await adopt(started);
    } catch (err) {
      setAdoptError(describeBotError(err, "设为 Bot 失败").message);
      setBusy(false);
    }
  };

  const label = { fontSize: rem(12), color: colors.fg2 } as const;
  const field = { display: "flex", flexDirection: "column", gap: 4 } as const;
  const disabledForm = busy || Boolean(started);
  // Phones: 16px inputs (iOS zooms the page on focus below that) and 44px buttons.
  const narrow = typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches;
  const inputStyle = narrow ? ({ fontSize: 16, minHeight: 44 } as const) : undefined;
  const buttonStyle = { textTransform: "none", ...(narrow ? { minHeight: 44 } : null) } as const;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="bot-create-title"
      data-testid="bot-create-dialog"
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
          maxWidth: 460,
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
        <div
          id="bot-create-title"
          style={{ fontSize: rem(17), fontWeight: 600, letterSpacing: "-0.02em", color: colors.fg0 }}
        >
          {isManager ? "新建调度" : "新建 Bot"}
        </div>
        <div style={{ fontSize: rem(12), color: colors.fg2 }}>
          {isManager
            ? "调度是这个 Space 里常驻的终端，负责统筹其他 Bot。"
            : "Bot 是一个常驻的终端：有名字、有职责，能用 offdesk 向你提问。"}
        </div>
        <label style={field}>
          <span style={label}>名字（必填）</span>
          <input
            ref={nameRef}
            type="text"
            data-testid="bot-create-name"
            value={name}
            maxLength={40}
            disabled={disabledForm}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposingEvent(e)) return;
              if (e.key === "Enter") {
                e.preventDefault();
                void submit();
              }
            }}
            className="odk-input"
            style={inputStyle}
          />
        </label>
        <label style={field}>
          <span style={label}>职责（一行，可选）</span>
          <input
            type="text"
            data-testid="bot-create-role"
            value={role}
            maxLength={120}
            disabled={disabledForm}
            placeholder="例如：负责后端重构"
            onChange={(e) => setRole(e.target.value)}
            className="odk-input"
            style={inputStyle}
          />
        </label>
        <label style={field}>
          <span style={label}>引擎</span>
          <select
            data-testid="bot-create-engine"
            value={engine}
            disabled={disabledForm}
            onChange={(e) => setEngine(e.target.value as Engine)}
            className="odk-input"
            style={inputStyle}
          >
            {ENGINES.map((e) => (
              <option key={e.id} value={e.id} disabled={!engineAvailable(e.id)}>
                {e.label}
                {engineAvailable(e.id) ? "" : "（未安装）"}
              </option>
            ))}
          </select>
        </label>
        <label style={field}>
          <span style={label}>目录（必填）</span>
          <input
            type="text"
            data-testid="bot-create-cwd"
            value={cwd}
            disabled={disabledForm}
            placeholder="/path/to/project"
            onChange={(e) => setCwd(e.target.value)}
            className="odk-input"
            style={inputStyle}
            spellCheck={false}
          />
        </label>
        <label style={field}>
          <span style={label}>机器</span>
          <select
            data-testid="bot-create-machine"
            value={machineId}
            disabled={disabledForm || onlineMachines.length === 0}
            onChange={(e) => setMachineId(e.target.value)}
            className="odk-input"
            style={inputStyle}
          >
            {onlineMachines.length === 0 ? <option value="">没有在线的机器</option> : null}
            {onlineMachines.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: rem(12), color: colors.fg1 }}>
          <input
            type="checkbox"
            data-testid="bot-create-worktree"
            checked={worktree}
            disabled={disabledForm}
            onChange={(e) => setWorktree(e.target.checked)}
            style={{ marginTop: 2 }}
          />
          <span>独立 worktree（适合写代码）</span>
        </label>
        {error ? (
          <div role="alert" data-testid="bot-create-error" style={{ fontSize: rem(12), color: colors.err }}>
            {error}
          </div>
        ) : null}
        {started && adoptError ? (
          <div role="alert" data-testid="bot-create-adopt-error" style={{ fontSize: rem(12), color: colors.err }}>
            终端已创建，但设为 Bot 失败：{adoptError}
          </div>
        ) : null}
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
          <button type="button" onClick={closeBotDialog} className="odk-btn odk-btn--secondary odk-btn--sm" style={buttonStyle}>
            {started ? "稍后" : "取消"}
          </button>
          {started ? (
            <button
              type="button"
              data-testid="bot-create-retry-adopt"
              disabled={busy}
              onClick={() => void retryAdopt()}
              className="odk-btn odk-btn--primary odk-btn--sm"
              style={buttonStyle}
            >
              {busy ? "…" : "重试设为 Bot"}
            </button>
          ) : (
            <button
              type="button"
              data-testid="bot-create-submit"
              disabled={!canSubmit}
              onClick={() => void submit()}
              className="odk-btn odk-btn--primary odk-btn--sm"
              style={buttonStyle}
            >
              {busy ? "创建中…" : "创建"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
