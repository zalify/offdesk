import React, { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Crown, Plus } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import { useI18n } from "@/lib/i18n";
import { formatThreadActivityAge } from "@/lib/precisionThreadGrouping";
import {
  Badge,
  Button,
  SearchInput,
  SegmentedControl,
  SegmentedControlItem,
  UnstyledAction,
} from "@/components/odk-ui";
import { AgentAvatarBadge } from "./PrecisionAgentDialogs.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";

export type AgentRosterFilter = "all" | "working" | "waiting" | "idle" | "offline";

export interface AgentRosterRow {
  agent: PrecisionAgentMember;
  threadCount: number;
  lastActivityAt: number | null;
  state: Exclude<AgentRosterFilter, "all">;
}

function agentState(agent: PrecisionAgentMember): AgentRosterRow["state"] {
  if (agent.status === "offline" || agent.machineOnline === false) return "offline";
  if ((agent.waitingCount ?? 0) > 0 || agent.status === "waiting") return "waiting";
  if ((agent.runningCount ?? 0) > 0 || agent.status === "working") return "working";
  return "idle";
}

/** One row per Agent: its state, how many threads it has and when it last moved. */
export function buildAgentRosterRows(
  agents: readonly PrecisionAgentMember[],
  threads: readonly LocalAgentTaskRecord[],
): AgentRosterRow[] {
  const byId = new Map(threads.map((t) => [t.id, t] as const));
  return agents.map((agent) => {
    const ids = new Set<string>([agent.terminalId, ...(agent.sessionIds ?? [])].filter(Boolean));
    let threadCount = 0;
    let lastActivityAt: number | null = null;
    for (const id of ids) {
      const rec = byId.get(id);
      if (!rec) continue;
      threadCount += 1;
      if (lastActivityAt === null || rec.updatedAt > lastActivityAt) lastActivityAt = rec.updatedAt;
    }
    return { agent, threadCount, lastActivityAt, state: agentState(agent) };
  });
}

export function filterAgentRosterRows(
  rows: readonly AgentRosterRow[],
  filter: AgentRosterFilter,
  query: string,
): AgentRosterRow[] {
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (filter !== "all" && row.state !== filter) return false;
    if (!q) return true;
    const { name, handle, role } = row.agent;
    return [name, handle, role].some((v) => v?.toLowerCase().includes(q));
  });
}

function formatEngine(engine?: string | null): string {
  const raw = (engine ?? "").toLowerCase();
  if (raw.includes("codex")) return "Codex";
  if (raw.includes("antigravity") || raw === "agy") return "Antigravity";
  if (raw.includes("claude")) return "Claude Code";
  return engine?.trim() || "Claude Code";
}

export interface PrecisionAgentRosterProps {
  agents: readonly PrecisionAgentMember[];
  threads: readonly LocalAgentTaskRecord[];
  /** Opens the Agent's page (its thread feed). */
  onOpenAgent: (agent: PrecisionAgentMember) => void;
  onNewAgent?: () => void;
}

/**
 * Managing Agents on desktop: one table to compare them (state, engine, threads,
 * open decisions, last activity). The sidebar already lists every Agent to open,
 * so this page never repeats that list.
 */
export function PrecisionAgentRoster({
  agents,
  threads,
  onOpenAgent,
  onNewAgent,
}: PrecisionAgentRosterProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [filter, setFilter] = useState<AgentRosterFilter>("all");
  const [query, setQuery] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const rows = useMemo(() => buildAgentRosterRows(agents, threads), [agents, threads]);
  const counts = useMemo(() => {
    const c: Record<AgentRosterFilter, number> = { all: rows.length, working: 0, waiting: 0, idle: 0, offline: 0 };
    for (const r of rows) c[r.state] += 1;
    return c;
  }, [rows]);
  const visible = useMemo(() => filterAgentRosterRows(rows, filter, query), [rows, filter, query]);

  const stateLabel: Record<AgentRosterFilter, string> = isZh
    ? { all: "全部", working: "工作中", waiting: "待决定", idle: "空闲", offline: "离线" }
    : { all: "All", working: "Working", waiting: "Needs you", idle: "Idle", offline: "Offline" };
  const stateBadge = (state: AgentRosterRow["state"]) => {
    const variant =
      state === "working" ? "success" : state === "waiting" ? "warning" : state === "offline" ? "secondary" : "outline";
    return (
      <Badge variant={variant} size="sm">
        {stateLabel[state]}
      </Badge>
    );
  };

  return (
    <div
      className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-background-secondary"
      data-testid="precision-agent-roster"
    >
      <header className="flex h-12 shrink-0 items-center gap-3 px-5">
        <h1 className="text-[14px] font-semibold tracking-tight text-foreground">
          {isZh ? "管理智能体" : "Manage Agents"}
        </h1>
        <span className="text-[12px] text-foreground-muted">
          {isZh ? `${rows.length} 个` : `${rows.length}`}
        </span>
        <span className="flex-1" />
        {onNewAgent ? (
          <Button variant="primary" size="xs" onClick={onNewAgent} className="gap-1">
            <Plus size={13} strokeWidth={2.2} />
            <span>{isZh ? "新建智能体" : "New Agent"}</span>
          </Button>
        ) : null}
      </header>
      <div className="-mx-px -mb-px flex min-h-0 flex-1 flex-col overflow-hidden rounded-t-xl border-t border-border-outline bg-surface">
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-outline/70 px-5 py-2.5">
          <SearchInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={isZh ? "搜索智能体…" : "Search Agents…"}
            groupClassName="w-[240px]"
            data-testid="agent-roster-search"
          />
          <SegmentedControl size="sm">
            {(["all", "working", "waiting", "idle", "offline"] as const).map((f) => (
              <SegmentedControlItem
                key={f}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
                className="gap-1 px-2 text-[11.5px]"
                data-testid={`agent-roster-filter-${f}`}
              >
                <span>{stateLabel[f]}</span>
                <span className="font-mono text-[10px] text-foreground-muted">{counts[f]}</span>
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
        </div>
        <div className="min-h-0 flex-1 overflow-auto px-5 py-2">
          <table className="w-full border-collapse text-[12.5px]">
            <thead>
              <tr className="border-b border-border-outline text-left text-[11.5px] text-foreground-muted">
                <th className="py-2 pr-3 font-medium">{isZh ? "智能体" : "Agent"}</th>
                <th className="py-2 pr-3 font-medium">{isZh ? "状态" : "State"}</th>
                <th className="py-2 pr-3 font-medium">{isZh ? "引擎" : "Engine"}</th>
                <th className="py-2 pr-3 text-right font-medium">{isZh ? "进行中" : "Running"}</th>
                <th className="py-2 pr-3 text-right font-medium">{isZh ? "待决定" : "Needs you"}</th>
                <th className="py-2 pr-3 text-right font-medium">{isZh ? "话题" : "Threads"}</th>
                <th className="py-2 pr-3 font-medium">{isZh ? "最近活动" : "Last active"}</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr
                  key={row.agent.id}
                  className="border-b border-border-outline/50 hover:bg-surface-hover/40"
                  data-testid={`agent-roster-row-${row.agent.id}`}
                >
                  <td className="py-2 pr-3">
                    <UnstyledAction
                      onClick={() => onOpenAgent(row.agent)}
                      className="flex min-w-0 items-center gap-2.5 text-left"
                    >
                      <AgentAvatarBadge agent={row.agent} size="sm" />
                      <span className="flex min-w-0 flex-col">
                        <span className="flex items-center gap-1 font-medium text-foreground">
                          <span className="truncate">{row.agent.name}</span>
                          {row.agent.isManager ? (
                            <Crown size={11} className="shrink-0 text-amber-500" aria-label="Manager" />
                          ) : null}
                          {row.agent.handle ? (
                            <span className="font-mono text-[11px] font-normal text-foreground-muted">
                              @{row.agent.handle}
                            </span>
                          ) : null}
                        </span>
                        {row.agent.role ? (
                          <span className="max-w-[320px] truncate text-[11.5px] text-foreground-muted">
                            {row.agent.role}
                          </span>
                        ) : null}
                      </span>
                    </UnstyledAction>
                  </td>
                  <td className="py-2 pr-3">{stateBadge(row.state)}</td>
                  <td className="py-2 pr-3 text-foreground-secondary">{formatEngine(row.agent.engine)}</td>
                  <td className="py-2 pr-3 text-right font-mono">{row.agent.runningCount ?? 0}</td>
                  <td className="py-2 pr-3 text-right font-mono">
                    {(row.agent.waitingCount ?? 0) > 0 ? row.agent.waitingCount : "—"}
                  </td>
                  <td className="py-2 pr-3 text-right font-mono">{row.threadCount}</td>
                  <td className="py-2 pr-3 text-foreground-muted">
                    {formatThreadActivityAge(row.lastActivityAt, nowMs, isZh) ?? "—"}
                  </td>
                  <td className="py-2 text-right">
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => onOpenAgent(row.agent)}
                      className="gap-1"
                      data-testid={`agent-roster-open-${row.agent.id}`}
                    >
                      <span>{isZh ? "打开" : "Open"}</span>
                      <ArrowUpRight size={12} />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {visible.length === 0 ? (
            <p className="py-10 text-center text-[12.5px] text-foreground-muted">
              {isZh ? "没有符合条件的智能体" : "No Agents match"}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
