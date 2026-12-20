import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Badge, Button } from "@/components/odk-ui";
import {
  isMcpDiagnosticResolved,
  mcpDiagnosticKey,
  type McpDisconnectDiagnostic,
} from "@/lib/chatApprovalAndMcp";
import { dismissMcpCard, useMcpCardDismissals } from "@/lib/mcpCardDismissals";
import { listMcpServers, type McpAgent, type McpServersSnapshot } from "@/lib/mcpServersApi";
import { odkQueryKeys } from "@/lib/queryClient";

/** The coding agent a conversation runs (`agentKind` is free text: "Claude Code", "codex"…). */
export function mcpAgentOf(agentKind: string | null | undefined): McpAgent | null {
  if (!agentKind) return null;
  if (/codex/i.test(agentKind)) return "codex";
  if (/claude/i.test(agentKind)) return "claude";
  return null;
}

/** Whether a checked snapshot shows the card's server(s) connected again. */
export function mcpSnapshotResolves(
  snapshot: McpServersSnapshot | undefined,
  serverName: string | null,
  agent: McpAgent | null,
): boolean {
  if (!snapshot?.checked) return false;
  const servers = snapshot.agents
    .filter((a) => a.installed && (!agent || a.agent === agent))
    .flatMap((a) => a.servers);
  return isMcpDiagnosticResolved(serverName, servers);
}

/**
 * A conversation's MCP error. It checks the computer's MCP servers (again on focus,
 * every minute while failing, and whenever MCP 服务 runs a check), turns into a green
 * "fixed" card once they connect, and "知道了" hides it for good (kept in the Hub).
 */
export function PrecisionMcpErrorCard({
  diagnostic,
  threadId,
  machineId,
  agentKind,
  isZh,
  onManageMcp,
  onOpenTerminal,
}: {
  diagnostic: McpDisconnectDiagnostic;
  threadId: string | null;
  machineId: string | null;
  agentKind?: string | null;
  isZh: boolean;
  onManageMcp?: (serverName: string | null) => void;
  onOpenTerminal?: () => void;
}) {
  const cardKey = mcpDiagnosticKey(diagnostic);
  const dismissals = useMcpCardDismissals(Boolean(threadId));
  const dismissed = Boolean(threadId) && dismissals[threadId ?? ""] === cardKey;
  const [dismissError, setDismissError] = useState<string | null>(null);
  const [dismissing, setDismissing] = useState(false);

  const agent = mcpAgentOf(agentKind);
  const health = useQuery({
    queryKey: odkQueryKeys.mcpServersHealth(machineId ?? ""),
    queryFn: ({ signal }) => listMcpServers(machineId ?? "", true, signal),
    enabled: Boolean(machineId) && !dismissed,
    staleTime: 15_000,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: (query) =>
      mcpSnapshotResolves(query.state.data, diagnostic.serverName, agent) ? false : 60_000,
  });
  const resolved = mcpSnapshotResolves(health.data, diagnostic.serverName, agent);

  if (dismissed) return null;

  return (
    <div
      className={
        resolved
          ? "flex flex-col gap-2.5 rounded-xl border border-success/40 bg-success/5 p-3.5"
          : "flex flex-col gap-2.5 rounded-xl border border-border-outline bg-background p-3.5"
      }
      role={resolved ? "status" : "alert"}
      data-testid="chat-mcp-disconnect-card"
      data-state={resolved ? "resolved" : "failing"}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-xs font-semibold text-foreground">
          <span
            className={`inline-block h-2 w-2 shrink-0 rounded-full ${resolved ? "bg-success" : "bg-danger"}`}
            aria-hidden="true"
          />
          {resolved
            ? isZh
              ? "已修复"
              : "Fixed"
            : isZh
              ? "MCP 服务连不上或需要授权"
              : "An MCP server failed or needs sign-in"}
        </span>
        {diagnostic.serverName ? (
          <Badge variant="outline" size="sm" className="font-mono">
            {diagnostic.serverName}
          </Badge>
        ) : null}
      </div>
      {resolved ? (
        <p className="m-0 text-xs text-foreground-secondary">
          {diagnostic.serverName
            ? isZh
              ? `${diagnostic.serverName} 已重新连上。`
              : `${diagnostic.serverName} is connected again.`
            : isZh
              ? "MCP 服务都已重新连上。"
              : "The MCP servers are connected again."}
        </p>
      ) : (
        <pre className="m-0 overflow-x-auto rounded-lg border border-border-outline bg-surface px-2.5 py-2 font-mono text-[11.5px] leading-[1.45] whitespace-pre-wrap break-words text-foreground-secondary">
          <code>{diagnostic.errorSummary}</code>
        </pre>
      )}
      {dismissError ? (
        <span className="text-xs text-danger" role="alert">
          {dismissError}
        </span>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {resolved ? (
          threadId ? (
            <Button
              variant="primary"
              size="xs"
              disabled={dismissing}
              data-testid="chat-mcp-ack-btn"
              onClick={() => {
                setDismissing(true);
                setDismissError(null);
                dismissMcpCard(threadId, cardKey)
                  .catch((err: unknown) => {
                    setDismissError(
                      err instanceof Error
                        ? err.message
                        : isZh
                          ? "没能保存，请重试"
                          : "Couldn't save, try again",
                    );
                  })
                  .finally(() => setDismissing(false));
              }}
            >
              {isZh ? "知道了" : "Got it"}
            </Button>
          ) : null
        ) : (
          <>
            {onOpenTerminal ? (
              <Button variant="outline" size="xs" onClick={onOpenTerminal}>
                {isZh ? "打开终端排查" : "Open terminal"}
              </Button>
            ) : null}
            {onManageMcp ? (
              <Button
                variant="primary"
                size="xs"
                onClick={() => onManageMcp(diagnostic.serverName)}
                data-testid="chat-manage-mcp-btn"
              >
                {isZh ? "去 MCP 服务修复" : "Fix in MCP servers"}
              </Button>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
