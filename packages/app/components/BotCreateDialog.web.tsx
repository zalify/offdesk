// 「新建 Bot」 (and, internally, the dispatcher variant): starts a coding agent in a new terminal (agent-runs) and then turns
// that terminal into a Bot. Two steps on purpose: if adopting fails after the run started the
// terminal is kept (never killed) and the person can retry just the adopt step.

import { useEffect, useMemo, useRef, useState } from "react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import type { InstalledAgent, MachineInfo, SpaceInfo, TerminalInfo } from "@offdesk/shared";

import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "@/components/odk-ui";
import { describeBotError } from "@/lib/botErrors";
import { closeBotDialog, refreshBots } from "@/lib/botsStore";
import { updateSpace } from "@/lib/api";
import {
  adoptTerminalBot,
  listMachineAgents,
  startAgentRun,
} from "@/lib/terminalBotsApi";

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

  const disabledForm = busy || Boolean(started);

  const engineItems = useMemo(
    () =>
      ENGINES.map((e) => ({
        value: e.id,
        label: `${e.label}${engineAvailable(e.id) ? "" : "（未安装）"}`,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [installed],
  );
  const selectedEngineLabel =
    engineItems.find((item) => item.value === engine)?.label ?? engine;

  const machineItems = useMemo(
    () =>
      onlineMachines.length === 0
        ? [{ value: "", label: "没有在线的机器" }]
        : onlineMachines.map((m) => ({ value: m.id, label: m.name })),
    [onlineMachines],
  );
  const selectedMachineLabel =
    machineItems.find((item) => item.value === machineId)?.label ??
    (onlineMachines.length === 0 ? "没有在线的机器" : machineId);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeBotDialog();
      }}
      maxWidth="sm"
      data-testid="bot-create-dialog"
    >
      <DialogHeader>
        <DialogTitle id="bot-create-title">
          {isManager ? "新建调度" : "新建 Bot"}
        </DialogTitle>
        <DialogDescription>
          {isManager
            ? "调度是这个 Space 里常驻的终端，负责统筹其他 Bot。"
            : "Bot 是一个常驻的终端：有名字、有职责，能用 offdesk 向你提问。"}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">名字（必填）</span>
          <Input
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
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">职责（一行，可选）</span>
          <Input
            type="text"
            data-testid="bot-create-role"
            value={role}
            maxLength={120}
            disabled={disabledForm}
            placeholder="例如：负责后端重构"
            onChange={(e) => setRole(e.target.value)}
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">引擎</span>
          <Select
            items={engineItems}
            value={engine}
            disabled={disabledForm}
            onValueChange={(value) => {
              if (value) setEngine(value as Engine);
            }}
          >
            <SelectTrigger data-testid="bot-create-engine">
              <SelectValue>{selectedEngineLabel}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {ENGINES.map((e) => (
                <SelectItem key={e.id} value={e.id} disabled={!engineAvailable(e.id)}>
                  {e.label}
                  {engineAvailable(e.id) ? "" : "（未安装）"}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">目录（必填）</span>
          <Input
            type="text"
            data-testid="bot-create-cwd"
            value={cwd}
            disabled={disabledForm}
            placeholder="/path/to/project"
            onChange={(e) => setCwd(e.target.value)}
            spellCheck={false}
          />
        </label>
        <div className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">机器</span>
          <Select
            items={machineItems}
            value={machineId}
            disabled={disabledForm || onlineMachines.length === 0}
            onValueChange={(value) => {
              if (value !== null) setMachineId(value);
            }}
          >
            <SelectTrigger data-testid="bot-create-machine">
              <SelectValue>{selectedMachineLabel}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {onlineMachines.length === 0 ? (
                <SelectItem value="">没有在线的机器</SelectItem>
              ) : (
                onlineMachines.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.name}
                  </SelectItem>
                ))
              )}
            </SelectPopup>
          </Select>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground-secondary">
          <Checkbox
            data-testid="bot-create-worktree"
            checked={worktree}
            disabled={disabledForm}
            onCheckedChange={(checked) => setWorktree(Boolean(checked))}
          />
          <span>独立 worktree（适合写代码）</span>
        </label>
        {error ? (
          <div role="alert" data-testid="bot-create-error" className="text-xs text-destructive-foreground">
            {error}
          </div>
        ) : null}
        {started && adoptError ? (
          <div role="alert" data-testid="bot-create-adopt-error" className="text-xs text-destructive-foreground">
            终端已创建，但设为 Bot 失败：{adoptError}
          </div>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={closeBotDialog}>
          {started ? "稍后" : "取消"}
        </Button>
        {started ? (
          <Button
            variant="primary"
            size="sm"
            data-testid="bot-create-retry-adopt"
            disabled={busy}
            onClick={() => void retryAdopt()}
          >
            {busy ? "…" : "重试设为 Bot"}
          </Button>
        ) : (
          <Button
            variant="primary"
            size="sm"
            data-testid="bot-create-submit"
            disabled={!canSubmit}
            onClick={() => void submit()}
          >
            {busy ? "创建中…" : "创建"}
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}
