import React, { useEffect, useMemo, useState } from "react";
import {
  Bot,
  FolderOpen,
  GitBranch,
  Laptop,
  Loader2,
  Sparkles,
} from "lucide-react";
import type { InstalledAgent } from "@offdesk/shared";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { listMachineAgents } from "@/lib/terminalBotsApi";
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "./ui";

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
  asAgent?: {
    name: string;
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
  const [engine, setEngine] = useState<NewChatEngine>("antigravity");
  const [cwd, setCwd] = useState<string>(defaultCwd || recentCwds[0] || "~");
  const [label, setLabel] = useState<string>("");
  const [worktree, setWorktree] = useState<boolean>(false);
  const [createAsAgent, setCreateAsAgent] = useState<boolean>(false);
  const [agentName, setAgentName] = useState<string>("");
  const [agentRole, setAgentRole] = useState<string>("");

  const [installedAgents, setInstalledAgents] = useState<InstalledAgent[]>([]);
  const [loadingAgents, setLoadingAgents] = useState<boolean>(false);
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
    (!createAsAgent || Boolean(agentName.trim()));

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
        asAgent: createAsAgent
          ? {
              name: agentName.trim(),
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
      testId="precision-new-chat-dialog"
      className="max-w-[480px]"
    >
      <DialogHeader>
        <DialogTitle>
          {createAsAgent
            ? isZh
              ? "新建 Agent"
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

      <DialogBody className="gap-3.5">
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
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setMachineId(m.id)}
                    className={cn(
                      "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[13px] font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-foreground/[0.08]",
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
                  </button>
                );
              })}
            </div>
          )}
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
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setEngine(opt.id)}
                  className={cn(
                    "flex min-w-0 cursor-pointer flex-col items-start gap-0.5 overflow-hidden rounded-xl border px-2.5 py-2 text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-foreground/[0.08]",
                    selected
                      ? "border-brand bg-brand-soft text-foreground"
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
                </button>
              );
            })}
          </div>
        </div>

        {/* Working directory */}
        <div className="flex flex-col gap-1.5">
          <label className="flex items-center gap-1.5 text-xs font-medium text-foreground-secondary">
            <FolderOpen size={13} strokeWidth={1.8} />
            <span>{isZh ? "工作目录" : "Working directory"}</span>
          </label>
          <Input
            inputSize="sm"
            value={cwd}
            onChange={(e) => setCwd(e.target.value)}
            onKeyDown={(e) => {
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
                <button
                  key={dir}
                  type="button"
                  onClick={() => setCwd(dir)}
                  title={dir}
                  className={cn(
                    "max-w-full cursor-pointer truncate rounded-md border px-2 py-0.5 font-mono text-[11px] outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-foreground/[0.08] sm:max-w-[200px]",
                    cwd === dir
                      ? "border-brand bg-brand-soft text-brand"
                      : "border-border-outline bg-background text-foreground-muted hover:text-foreground",
                  )}
                >
                  {dir.split("/").filter(Boolean).slice(-2).join("/") || dir}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Optional title + toggles */}
        <div className="flex flex-col gap-2">
          <Input
            inputSize="sm"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={
              isZh
                ? "对话标题（可选，默认按目录自动命名）"
                : "Conversation title (optional)"
            }
          />

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={() => setCreateAsAgent((v) => !v)}
              className={cn(
                "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-foreground/[0.08]",
                createAsAgent
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-border-outline bg-background text-foreground-secondary hover:text-foreground",
              )}
            >
              <Bot size={13} strokeWidth={1.8} />
              <span>{isZh ? "设为常驻 Agent" : "Pin as Agent"}</span>
            </button>

            <button
              type="button"
              onClick={() => setWorktree((v) => !v)}
              className={cn(
                "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-foreground/[0.08]",
                worktree
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-border-outline bg-background text-foreground-secondary hover:text-foreground",
              )}
            >
              <GitBranch size={13} strokeWidth={1.8} />
              <span>{isZh ? "独立 Git Worktree" : "Isolated Git Worktree"}</span>
            </button>
          </div>
        </div>

        {/* Extra Agent fields when createAsAgent is toggled */}
        {createAsAgent ? (
          <div className="flex flex-col gap-2 rounded-xl bg-background p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                {isZh ? "Agent 身份信息" : "Agent identity"}
              </span>
              <Badge variant="muted">{isZh ? "固定在左侧 Agents 横排" : "Pinned in Agents"}</Badge>
            </div>
            <Input
              inputSize="sm"
              value={agentName}
              onChange={(e) => setAgentName(e.target.value)}
              placeholder={isZh ? "名称（例如：前端架构师 / 合同审阅）" : "Agent name"}
            />
            <Input
              inputSize="sm"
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
                  ? "创建并启动 Agent"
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
