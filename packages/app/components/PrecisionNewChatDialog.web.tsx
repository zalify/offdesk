import React, { useEffect, useMemo, useState } from "react";
import { isImeComposingEvent } from "@/lib/imeGuard";
import {
  isValidCompactAgentHandle,
  MAX_AGENT_HANDLE_LENGTH,
  normalizeCompactAgentHandle,
  suggestCompactAgentHandle,
} from "@/lib/agentHandle";
import {
  ArrowUpCircle,
  Cpu,
  FolderOpen,
  Gauge,
  GitBranch,
  Laptop,
  Loader2,
  Sparkles,
} from "lucide-react";
import type { InstalledAgent } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import { getComposerEngineSpec } from "@/lib/composerEngineControls";
import { useI18n } from "@/lib/i18n";
import { listMachineAgents, upgradeMachineAgentCli } from "@/lib/terminalBotsApi";
import { useMachineModelUsage } from "@/lib/useMachineModelUsage";
import {
  ActionChip,
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  InlineMachineUsageStrip,
  Input,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  SelectableCard,
} from "@/components/odk-ui";

export type NewChatEngine = "antigravity" | "claude" | "codex";

export interface NewChatMachineOption {
  id: string;
  name: string;
  online: boolean;
}

export interface NewChatSubmitPayload {
  machineId: string;
  engine: NewChatEngine;
  cwd: string;
  label?: string;
  worktree?: boolean;
  model?: string;
  effort?: string;
  asAgent?: {
    name: string;
    handle?: string;
    role?: string;
  };
}

export interface PrecisionNewChatDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machines: readonly NewChatMachineOption[];
  recentCwds: readonly string[];
  defaultMachineId?: string | null;
  defaultCwd?: string | null;
  /** When true, pre-checks "Pin as Agent" on dialog open (e.g. from the Agents bar `+` button). */
  defaultPinAsAgent?: boolean;
  onLaunch: (payload: NewChatSubmitPayload) => Promise<void>;
}

const ENGINE_OPTIONS: readonly {
  id: NewChatEngine;
  label: string;
  hint: string;
}[] = [
  { id: "antigravity", label: "Antigravity (agy)", hint: "Gemini / multi-agent" },
  { id: "claude", label: "Claude Code", hint: "Anthropic CLI" },
  { id: "codex", label: "Codex", hint: "OpenAI CLI" },
];

export function PrecisionNewChatDialog({
  open,
  onOpenChange,
  machines,
  recentCwds,
  defaultMachineId,
  defaultCwd,
  defaultPinAsAgent = false,
  onLaunch,
}: PrecisionNewChatDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const onlineMachines = useMemo(
    () => machines.filter((m) => m.online),
    [machines],
  );
  const selectableMachines =
    onlineMachines.length > 0 ? onlineMachines : machines;

  const [machineId, setMachineId] = useState<string>(
    defaultMachineId || selectableMachines[0]?.id || "",
  );
  const modelUsage = useMachineModelUsage(open);
  const [engine, setEngine] = useState<NewChatEngine>("antigravity");
  const [cwd, setCwd] = useState<string>(defaultCwd || recentCwds[0] || "~");
  const [label, setLabel] = useState<string>("");
  const [worktree, setWorktree] = useState<boolean>(false);
  const [createAsAgent, setCreateAsAgent] = useState<boolean>(false);
  const [agentName, setAgentName] = useState<string>("");
  const [agentHandle, setAgentHandle] = useState<string>("");
  const [agentHandleDirty, setAgentHandleDirty] = useState<boolean>(false);
  const [agentRole, setAgentRole] = useState<string>("");

  const [installedAgents, setInstalledAgents] = useState<InstalledAgent[]>([]);
  const [loadingAgents, setLoadingAgents] = useState<boolean>(false);
  const [selectedModel, setSelectedModel] = useState<string>("");
  const [selectedEffort, setSelectedEffort] = useState<string>("");
  const [upgradingCli, setUpgradingCli] = useState<NewChatEngine | null>(null);
  const [cliUpgradeNotice, setCliUpgradeNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const wasOpenRef = React.useRef(false);

  // Reset form defaults ONLY on false -> true transition of `open`
  // (never on background Hub poll re-renders while the user is filling the form!)
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    setError(null);
    setSubmitting(false);
    setLabel("");
    setWorktree(false);
    setCreateAsAgent(Boolean(defaultPinAsAgent));
    setAgentName("");
    setAgentHandle("");
    setAgentHandleDirty(false);
    setAgentRole("");
    const nextMachine =
      (defaultMachineId &&
      selectableMachines.some((m) => m.id === defaultMachineId)
        ? defaultMachineId
        : selectableMachines[0]?.id) || "";
    setMachineId(nextMachine);
    setCwd(defaultCwd || recentCwds[0] || "~");
  }, [defaultCwd, defaultMachineId, defaultPinAsAgent, open, recentCwds, selectableMachines]);

  // Query installed agent CLIs on the selected machine
  useEffect(() => {
    if (!open || !machineId) return;
    let cancelled = false;
    setLoadingAgents(true);
    void listMachineAgents(machineId)
      .then((list) => {
        if (cancelled) return;
        setInstalledAgents(list);
        if (list.length > 0 && !list.some((a) => a.agent === engine)) {
          const supported = list.filter(
            (a): a is InstalledAgent & { agent: NewChatEngine } =>
              a.agent === "antigravity" ||
              a.agent === "claude" ||
              a.agent === "codex",
          );
          const preferred =
            supported.find((a) => a.agent === "antigravity")?.agent ??
            supported.find((a) => a.agent === "claude")?.agent ??
            supported[0]?.agent;
          if (preferred) setEngine(preferred);
        }
      })
      .catch(() => {
        if (!cancelled) setInstalledAgents([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingAgents(false);
      });
    return () => {
      cancelled = true;
    };
  }, [machineId, open]);

  const installedByEngine = useMemo(() => {
    const map = new Map<string, InstalledAgent>();
    for (const item of installedAgents) {
      map.set(item.agent, item);
    }
    return map;
  }, [installedAgents]);

  const activeAgentMeta = installedByEngine.get(engine);
  const activeEngineSpec = useMemo(
    () =>
      getComposerEngineSpec(
        engine,
        activeAgentMeta?.models,
        selectedModel || null,
      ),
    [activeAgentMeta?.models, engine, selectedModel],
  );

  // Keep selectedModel & selectedEffort valid when switching machine or engine.
  useEffect(() => {
    if (!activeEngineSpec) return;
    const validModel = activeEngineSpec.models.find((m) => m.id === selectedModel);
    const nextModel = validModel ?? activeEngineSpec.models[0];
    if (nextModel && nextModel.id !== selectedModel) {
      setSelectedModel(nextModel.id);
    }
    const validEffort = activeEngineSpec.efforts.find((e) => e.id === selectedEffort);
    if (!validEffort) {
      const def =
        nextModel?.defaultEffort &&
        activeEngineSpec.efforts.some((e) => e.id === nextModel.defaultEffort)
          ? nextModel.defaultEffort
          : activeEngineSpec.efforts.find((e) => e.id === "medium")?.id ||
            activeEngineSpec.efforts[0]?.id ||
            "";
      setSelectedEffort(def);
    }
  }, [activeEngineSpec, selectedEffort, selectedModel]);

  const handleUpgradeSelectedCli = async () => {
    if (!machineId || upgradingCli) return;
    setUpgradingCli(engine);
    setCliUpgradeNotice(null);
    try {
      await upgradeMachineAgentCli(machineId, engine);
      setCliUpgradeNotice(
        isZh
          ? `已通知目标机器更新 ${engine === "antigravity" ? "agy" : engine} CLI，稍后自动刷新版本与模型列表`
          : `Triggered ${engine === "antigravity" ? "agy" : engine} CLI update on machine; refreshing soon`,
      );
      window.setTimeout(() => {
        void listMachineAgents(machineId)
          .then((list) => setInstalledAgents(list))
          .catch(() => {});
      }, 6000);
    } catch (err) {
      setCliUpgradeNotice(
        err instanceof Error
          ? err.message
          : isZh
            ? "触发 CLI 更新失败（节点需升级至最新版本）"
            : "Failed to trigger CLI update",
      );
    } finally {
      setUpgradingCli(null);
    }
  };

  const quickCwds = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const dir of recentCwds) {
      const trimmed = dir.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      out.push(trimmed);
      if (out.length >= 4) break;
    }
    return out;
  }, [recentCwds]);

  const canSubmit =
    !submitting &&
    Boolean(machineId.trim()) &&
    Boolean(cwd.trim()) &&
    (!createAsAgent ||
      (Boolean(agentName.trim()) && isValidCompactAgentHandle(agentHandle)));

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      await onLaunch({
        machineId: machineId.trim(),
        engine,
        cwd: cwd.trim(),
        label: label.trim() || undefined,
        worktree: worktree || undefined,
        model: selectedModel || undefined,
        effort: selectedEffort || undefined,
        asAgent: createAsAgent
          ? {
              name: agentName.trim(),
              handle: normalizeCompactAgentHandle(agentHandle) || undefined,
              role: agentRole.trim() || undefined,
            }
          : undefined,
      });
      onOpenChange(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "启动对话失败，请检查目标机器是否在线"
            : "Failed to start conversation",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!submitting) onOpenChange(next);
      }}
      data-testid="precision-new-chat-dialog"
      maxWidth="md"
    >
      <DialogHeader>
        <DialogTitle>
          {createAsAgent
            ? isZh
              ? "新建智能体"
              : "New Agent"
            : isZh
              ? "发起新对话"
              : "New chat"}
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? "选择目标机器、工作目录和引擎，直接在远端拉起真实会话并进入对话模式。"
            : "Pick a machine, working directory, and engine to launch a live session in chat mode."}
        </DialogDescription>
      </DialogHeader>

      <DialogBody>
        {/* Machine selector */}
        <div className="flex flex-col gap-1.5">
          <label className="flex items-center gap-1.5 text-xs font-medium text-foreground-secondary">
            <Laptop size={13} strokeWidth={1.8} />
            <span>{isZh ? "运行机器" : "Machine"}</span>
          </label>
          {selectableMachines.length === 0 ? (
            <div className="rounded-lg bg-background px-3 py-2 text-xs text-foreground-muted">
              {isZh ? "暂无在线机器，将创建本地草稿会话" : "No online machines detected"}
            </div>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {selectableMachines.map((m) => {
                const selected = machineId === m.id;
                return (
                  <ActionChip
                    key={m.id}
                    active={selected}
                    tone={selected ? "brand" : "default"}
                    onClick={() => setMachineId(m.id)}
                    className={cn(
                      "h-8 rounded-lg px-2.5 text-[13px]",
                      selected
                        ? "border-brand bg-brand-soft text-brand"
                        : "border-border-outline bg-surface text-foreground-secondary hover:bg-background hover:text-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        m.online ? "bg-success" : "bg-foreground-muted",
                      )}
                    />
                    <span>{m.name}</span>
                  </ActionChip>
                );
              })}
            </div>
          )}
          {machineId ? (
            <InlineMachineUsageStrip
              snapshot={modelUsage.byMachineId[machineId]}
              loading={modelUsage.loading}
              locale={isZh ? "zh" : "en"}
              className="pt-0.5"
            />
          ) : null}
        </div>

        {/* Engine selector */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-xs font-medium text-foreground-secondary">
              <Sparkles size={13} strokeWidth={1.8} />
              <span>{isZh ? "引擎" : "Engine"}</span>
            </label>
            {loadingAgents ? (
              <span className="inline-flex items-center gap-1 text-[11px] text-foreground-muted">
                <Loader2 size={11} className="animate-spin" />
                {isZh ? "检测已安装 CLI…" : "Detecting CLIs…"}
              </span>
            ) : machineId ? (
              <Button
                variant="ghost"
                size="xs"
                disabled={upgradingCli !== null}
                onClick={() => void handleUpgradeSelectedCli()}
              >
                {upgradingCli === engine ? (
                  <Loader2 size={11} className="animate-spin" />
                ) : (
                  <ArrowUpCircle size={12} strokeWidth={1.8} />
                )}
                <span>
                  {isZh
                    ? `更新 ${engine === "antigravity" ? "agy" : engine} CLI`
                    : `Update ${engine === "antigravity" ? "agy" : engine} CLI`}
                </span>
              </Button>
            ) : null}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {ENGINE_OPTIONS.map((opt) => {
              const selected = engine === opt.id;
              const installed = installedByEngine.get(opt.id);
              const shortVersion = installed?.version
                ? `v${(installed.version.match(/\d+\.\d+(?:\.\d+)?/)?.[0] ?? installed.version.replace(/^v/i, ""))}`
                : opt.hint;
              return (
                <SelectableCard
                  key={opt.id}
                  selected={selected}
                  onClick={() => setEngine(opt.id)}
                  className={cn(
                    "min-w-0 flex-col items-start justify-start gap-0.5 overflow-hidden rounded-xl px-2.5 py-2",
                    selected
                      ? "border-brand bg-brand-soft text-foreground ring-0 shadow-none"
                      : "border-border-outline bg-background text-foreground-secondary hover:bg-surface-hover/50 hover:text-foreground",
                  )}
                >
                  <span className="w-full truncate text-[12.5px] font-semibold leading-tight">
                    {opt.id === "antigravity"
                      ? "Antigravity"
                      : opt.id === "claude"
                        ? "Claude"
                        : "Codex"}
                  </span>
                  <span className="w-full truncate text-[11px] text-foreground-muted">
                    {shortVersion}
                  </span>
                </SelectableCard>
              );
            })}
          </div>
          {cliUpgradeNotice ? (
            <span className="text-[11px] text-foreground-muted">
              {cliUpgradeNotice}
            </span>
          ) : null}
        </div>

        {/* Model & Effort selectors (populated dynamically from the selected machine's CLI) */}
        {activeEngineSpec && activeEngineSpec.models.length > 0 ? (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label className="flex items-center justify-between gap-1.5 text-xs font-medium text-foreground-secondary">
                <span className="inline-flex items-center gap-1.5">
                  <Cpu size={13} strokeWidth={1.8} />
                  <span>{isZh ? "模型" : "Model"}</span>
                </span>
                {activeAgentMeta?.models && activeAgentMeta.models.length > 0 ? (
                  <Badge variant="neutral" size="sm">
                    CLI
                  </Badge>
                ) : null}
              </label>
              <Select
                value={selectedModel}
                onValueChange={(val) => {
                  if (typeof val === "string") setSelectedModel(val);
                }}
              >
                <SelectTrigger size="sm" data-testid="new-chat-model-select">
                  <SelectValue
                    placeholder={isZh ? "选择模型" : "Select model"}
                  >
                    {(val: string | null) =>
                      activeEngineSpec.models.find((m) => m.id === val)?.label ||
                      val ||
                      (isZh ? "选择模型" : "Select model")
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  {activeEngineSpec.models.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>

            {activeEngineSpec.efforts.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <label className="flex items-center gap-1.5 text-xs font-medium text-foreground-secondary">
                  <Gauge size={13} strokeWidth={1.8} />
                  <span>{isZh ? "推理强度" : "Effort"}</span>
                </label>
                <Select
                  value={selectedEffort}
                  onValueChange={(val) => {
                    if (typeof val === "string") setSelectedEffort(val);
                  }}
                >
                  <SelectTrigger size="sm" data-testid="new-chat-effort-select">
                    <SelectValue
                      placeholder={isZh ? "选择强度" : "Select effort"}
                    >
                      {(val: string | null) =>
                        activeEngineSpec.efforts.find((e) => e.id === val)?.label ||
                        val ||
                        (isZh ? "选择强度" : "Select effort")
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {activeEngineSpec.efforts.map((eff) => (
                      <SelectItem key={eff.id} value={eff.id}>
                        {eff.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Working directory */}
        <div className="flex flex-col gap-1.5">
          <label className="flex items-center gap-1.5 text-xs font-medium text-foreground-secondary">
            <FolderOpen size={13} strokeWidth={1.8} />
            <span>{isZh ? "工作目录" : "Working directory"}</span>
          </label>
          <Input
            size="sm"
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            onKeyDown={(e) => {
              if (isImeComposingEvent(e)) return;
              if (e.key === "Enter" && !createAsAgent) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder="/Users/you/workspaces/project"
            className="font-mono text-[12.5px]"
          />
          {quickCwds.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {quickCwds.map((dir) => (
                <ActionChip
                  key={dir}
                  active={cwd === dir}
                  tone={cwd === dir ? "brand" : "default"}
                  onClick={() => setCwd(dir)}
                  title={dir}
                  className={cn(
                    "max-w-full truncate rounded-md px-2 py-0.5 font-mono text-[11px] font-normal sm:max-w-[200px]",
                    cwd === dir
                      ? "border-brand bg-brand-soft text-brand"
                      : "border-border-outline bg-background text-foreground-muted hover:text-foreground",
                  )}
                >
                  <span className="truncate">
                    {dir.split("/").filter(Boolean).slice(-2).join("/") || dir}
                  </span>
                </ActionChip>
              ))}
            </div>
          ) : null}
        </div>

        {/* Optional title + toggles */}
        <div className="flex flex-col gap-2">
          <Input
            size="sm"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={
              isZh
                ? "对话标题（可选，默认按目录自动命名）"
                : "Conversation title (optional)"
            }
          />

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <ActionChip
              active={createAsAgent}
              tone={createAsAgent ? "brand" : "default"}
              onClick={() => setCreateAsAgent((v) => !v)}
              className={cn(
                "h-7 rounded-lg px-2.5 text-xs",
                createAsAgent
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-border-outline bg-background text-foreground-secondary hover:text-foreground",
              )}
            >
              <Sparkles size={13} strokeWidth={1.8} />
              <span>{isZh ? "设为常驻智能体" : "Pin as Agent"}</span>
            </ActionChip>

            <ActionChip
              active={worktree}
              tone={worktree ? "brand" : "default"}
              onClick={() => setWorktree((v) => !v)}
              className={cn(
                "h-7 rounded-lg px-2.5 text-xs",
                worktree
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-border-outline bg-background text-foreground-secondary hover:text-foreground",
              )}
            >
              <GitBranch size={13} strokeWidth={1.8} />
              <span>{isZh ? "独立 Git Worktree" : "Isolated Git Worktree"}</span>
            </ActionChip>
          </div>
        </div>

        {/* Extra Agent fields when createAsAgent is toggled */}
        {createAsAgent ? (
          <div className="flex flex-col gap-2 rounded-xl bg-background p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                {isZh ? "智能体身份信息" : "Agent identity"}
              </span>
              <Badge variant="neutral">{isZh ? "固定在智能体列表" : "Pinned in Agents"}</Badge>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_148px]">
              <Input
                size="sm"
                value={agentName}
                onChange={(e) => {
                  const next = e.target.value;
                  setAgentName(next);
                  if (!agentHandleDirty) {
                    setAgentHandle(suggestCompactAgentHandle(next));
                  }
                }}
                placeholder={isZh ? "名称（例如：前端架构师）" : "Agent name"}
              />
              <div className="relative">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute top-1/2 left-2.5 z-10 -translate-y-1/2 font-mono text-xs text-foreground-muted"
                >
                  @
                </span>
                <Input
                  size="sm"
                  maxLength={MAX_AGENT_HANDLE_LENGTH}
                  value={agentHandle}
                  onChange={(e) => {
                    setAgentHandleDirty(true);
                    setAgentHandle(normalizeCompactAgentHandle(e.target.value));
                  }}
                  placeholder={isZh ? "短代号≤6位" : "handle ≤6"}
                  className="pl-6 font-mono text-xs"
                  data-testid="new-agent-handle-input"
                />
              </div>
            </div>
            <div className="text-[11px] text-foreground-muted">
              {isZh
                ? "短代号必填（1–6 位小写字母或数字，如 @odk / @sales），用于在侧边栏精简展示。"
                : "Required 1–6 char handle (a–z, 0–9, e.g. @odk) shown compactly in the sidebar."}
            </div>
            <Input
              size="sm"
              value={agentRole}
              onChange={(e) => setAgentRole(e.target.value)}
              placeholder={isZh ? "职责简介（可选）" : "Role summary (optional)"}
            />
          </div>
        ) : null}

        {error ? (
          <div className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </div>
        ) : null}
      </DialogBody>

      <DialogFooter>
        <Button
          variant="outline"
          size="sm"
          disabled={submitting}
          onClick={() => onOpenChange(false)}
        >
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          variant="default"
          size="sm"
          disabled={!canSubmit}
          onClick={() => void handleSubmit()}
          data-testid="precision-new-chat-submit"
        >
          {submitting ? (
            <>
              <Loader2 size={13} className="animate-spin" />
              <span>{isZh ? "正在启动…" : "Starting…"}</span>
            </>
          ) : (
            <span>
              {createAsAgent
                ? isZh
                  ? "创建并启动智能体"
                  : "Create & Start Agent"
                : isZh
                  ? "启动新对话"
                  : "Start chat"}
            </span>
          )}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export default PrecisionNewChatDialog;
