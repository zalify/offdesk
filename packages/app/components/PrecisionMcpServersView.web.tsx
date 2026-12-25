import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Activity,
  Braces,
  KeyRound,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Wrench,
} from "lucide-react";
import { PrecisionMcpLoginDialog } from "@/components/PrecisionMcpLoginDialog.web";
import {
  Badge,
  Button,
  DetailBar,
  DetailBarAction,
  DetailBarButton,
  DetailBody,
  DetailStep,
  DetailTitle,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  NoticeBanner,
  SectionCard,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Spinner,
  StatusDot,
  Switch,
  Textarea,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import {
  addMcpServer,
  describeMcpFailure,
  importMcpJson,
  joinCommandLine,
  listMcpServers,
  MCP_SERVER_NAME_RE,
  mcpCanSignInAgain,
  mcpErrorText,
  mcpServerFix,
  mcpServerTarget,
  mcpUrlHost,
  parsePairs,
  removeMcpServer,
  splitCommandLine,
  updateMcpServer,
  type McpAgent,
  type McpAgentServers,
  type McpServerEntry,
  type McpServerSpec,
  type McpServersSnapshot,
  type McpServerUpdate,
  type McpTransport,
} from "@/lib/mcpServersApi";
import {
  mcpCatalogHeaderTemplate,
  type McpCatalogEntry,
} from "@/lib/mcpMarketplace";
import {
  PrecisionMcpCatalogPage,
  type McpAgentChoice,
} from "./PrecisionMcpCatalogPage.web";
import { useOdkUiStore } from "@/lib/odkUiStore";
import type { FilesMachineOption } from "@/lib/precisionFilesHelpers";
import {
  odkQueryClient,
  odkQueryKeys,
  setSharedQueryData,
} from "@/lib/queryClient";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";

const AGENT_LABEL: Record<McpAgent, string> = {
  claude: "Claude Code",
  codex: "Codex",
};

const EMPTY: McpServersSnapshot = { agents: [], checked: false };

/**
 * Settings › MCP 服务: the MCP servers each machine's Claude Code and Codex load in
 * every folder (Claude's user scope, Codex's config.toml). See, check, add and remove
 * them from any device; the node edits the agents' own config, so a new session (and
 * `claude`/`codex` in a terminal) picks the change up. A server can be edited (its
 * address or command), turned off and on, signed in to again, and fixed in one tap
 * when the check finds it moved (`moved_to`, e.g. offdesk.so → app.offdesk.so).
 * A conversation whose MCP server failed opens this page (`openMcpServers`).
 */
export function PrecisionMcpServersView({
  isZh,
  machines,
  machineId: fixedMachineId,
}: {
  isZh: boolean;
  machines: readonly FilesMachineOption[];
  /** A detail of the 电脑 page, with its own bar: that page picks the computer. */
  machineId?: string;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const focus = useOdkUiStore((s) => s.mcpServersFocus);
  const clearFocus = useOdkUiStore((s) => s.clearMcpServersFocus);
  const [highlight, setHighlight] = useState<string | null>(null);
  const focusMachine =
    !fixedMachineId &&
    focus?.machineId &&
    machines.some((m) => m.id === focus.machineId)
      ? focus.machineId
      : null;
  const machine =
    machines.find((m) => m.id === (fixedMachineId ?? picked ?? focusMachine)) ??
    (fixedMachineId ? null : (machines.find((m) => m.online) ?? machines[0])) ??
    null;
  const machineId = machine?.id ?? "";
  const queryKey = odkQueryKeys.mcpServers(machineId);

  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => listMcpServers(machineId, false, signal),
    enabled: Boolean(machineId) && Boolean(machine?.online),
    staleTime: 30_000,
    retry: false,
  });
  const check = useMutation({
    mutationFn: () => listMcpServers(machineId, true),
    onSuccess: (next) => shareSnapshot(next),
  });
  /** Keeps a conversation's MCP error card in step: it turns into "fixed" from a checked snapshot. */
  const shareSnapshot = (next: McpServersSnapshot) => {
    setSharedQueryData(queryKey, next, EMPTY);
    const healthKey = odkQueryKeys.mcpServersHealth(machineId);
    if (next.checked) setSharedQueryData(healthKey, next, EMPTY);
    else void odkQueryClient.invalidateQueries({ queryKey: healthKey });
  };
  const remove = useMutation({
    mutationFn: (v: { agent: McpAgent; name: string }) =>
      removeMcpServer(machineId, v.agent, v.name),
    onSuccess: (next) => setSharedQueryData(queryKey, next, EMPTY),
  });
  const update = useMutation({
    mutationFn: (v: {
      agent: McpAgent;
      name: string;
      update: McpServerUpdate;
    }) => updateMcpServer(machineId, v.agent, v.name, v.update),
    onSuccess: (next) => setSharedQueryData(queryKey, next, EMPTY),
  });

  /** The catalog page is open in place of the list. */
  const [browsing, setBrowsing] = useState(false);
  const [choice, setChoice] = useState<McpAgentChoice>("both");
  /** The manual form: open, filled in from a catalog entry that needs a key. */
  const [adding, setAdding] = useState<{
    prefill: McpCatalogEntry | null;
  } | null>(null);
  const [editing, setEditing] = useState<{
    agent: McpAgent;
    server: McpServerEntry;
  } | null>(null);
  const [signingIn, setSigningIn] = useState<{
    name: string;
    fresh: boolean;
  } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<{
    agent: McpAgent;
    name: string;
  } | null>(null);

  const snapshot = query.data;
  const installed = (snapshot?.agents ?? [])
    .filter((a) => a.installed)
    .map((a) => a.agent);
  const error = query.error ?? check.error ?? remove.error ?? update.error;

  // Opened from a conversation: show that computer, point at the server, check once
  const handledFocus = useRef(0);
  useEffect(() => {
    if (!focus || focus.seq === handledFocus.current) return;
    setBrowsing(false);
    // Keep that computer once the focus is cleared
    if (focusMachine && picked !== focusMachine) {
      setPicked(focusMachine);
      return;
    }
    if (!machine?.online) {
      handledFocus.current = focus.seq;
      clearFocus();
      return;
    }
    if (!snapshot) return;
    handledFocus.current = focus.seq;
    setHighlight(focus.serverName?.toLowerCase() ?? null);
    clearFocus();
    check.mutate();
    // `check` is a new object every render; the seq is what matters
  }, [focus?.seq, focusMachine, picked, Boolean(snapshot), machine?.online]);

  /** Moves a server to the address it says it lives at; a Claude Code OAuth server then signs in there. */
  const fixMoved = async (agent: McpAgent, server: McpServerEntry) => {
    if (!server.moved_to) return;
    await update.mutateAsync({
      agent,
      name: server.name,
      update: { url: server.moved_to },
    });
    if (mcpCanSignInAgain(agent, server))
      setSigningIn({ name: server.name, fresh: true });
    else check.mutate();
  };

  const addToAgents = async (
    agents: McpAgent[],
    name: string,
    spec: McpServerSpec,
  ) => {
    let last: McpServersSnapshot | null = null;
    const failed: string[] = [];
    for (const agent of agents) {
      try {
        last = await addMcpServer(machineId, agent, name, spec);
      } catch (err) {
        failed.push(`${AGENT_LABEL[agent]}：${mcpErrorText(err, isZh)}`);
      }
    }
    if (last) setSharedQueryData(queryKey, last, EMPTY);
    if (failed.length) throw new Error(failed.join("\n"));
  };

  if (machines.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-muted-foreground">
        {isZh ? "还没有连上的电脑" : "No computers connected yet"}
      </div>
    );
  }

  const machineItems = Object.fromEntries(machines.map((m) => [m.id, m.label]));

  const openCatalog = () => {
    setChoice(installed.length > 1 ? "both" : (installed[0] ?? "claude"));
    setBrowsing(true);
  };

  const view = (
    <div className="flex flex-col gap-5" data-testid="precision-mcp-servers">
      {browsing && snapshot ? (
        <PrecisionMcpCatalogPage
          isZh={isZh}
          installed={installed}
          configured={snapshot.agents}
          choice={choice}
          onChoice={setChoice}
          onBack={fixedMachineId ? undefined : () => setBrowsing(false)}
          onAdd={addToAgents}
          onCustom={(entry) => setAdding({ prefill: entry ?? null })}
          onSignIn={(name) => setSigningIn({ name, fresh: false })}
        />
      ) : (
        <>
          {fixedMachineId ? null : (
            <div className="flex flex-wrap items-center gap-2">
              {machines.length > 1 ? (
                <Select
                  items={machineItems}
                  value={machineId}
                  onValueChange={(v) => {
                    if (typeof v === "string") setPicked(v);
                  }}
                >
                  <SelectTrigger
                    className="min-w-44 flex-1 @3xl:max-w-64"
                    data-testid="precision-mcp-machine"
                  >
                    <SelectValue>{machine?.label ?? ""}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {machines.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.label}
                        {m.online ? "" : isZh ? "（离线）" : " (offline)"}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              ) : (
                <span className="flex min-w-0 items-center gap-2 text-sm font-medium text-foreground">
                  <StatusDot tone={machine?.online ? "online" : "offline"} />
                  <span className="truncate">{machine?.label}</span>
                </span>
              )}
              <div className="ml-auto flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!snapshot || check.isPending}
                  onClick={() => check.mutate()}
                  data-testid="precision-mcp-check"
                >
                  {check.isPending ? (
                    <Spinner className="size-3.5" />
                  ) : (
                    <Activity />
                  )}
                  {check.isPending
                    ? isZh
                      ? "检查中…"
                      : "Checking…"
                    : isZh
                      ? "检查连接"
                      : "Check"}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!snapshot || installed.length === 0}
                  onClick={openCatalog}
                  data-testid="precision-mcp-add"
                >
                  <Plus />
                  {isZh ? "添加" : "Add"}
                </Button>
              </div>
            </div>
          )}

          {!machine?.online ? (
            <NoticeBanner
              tone="neutral"
              title={
                isZh
                  ? "这台电脑离线，连上后才能查看和修改"
                  : "This computer is offline"
              }
            />
          ) : null}
          {error ? (
            <NoticeBanner
              tone="danger"
              data-testid="precision-mcp-error-banner"
              title={mcpErrorText(error, isZh)}
            />
          ) : null}

          {query.isLoading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Spinner className="size-4" />
              {isZh ? "正在读取…" : "Loading…"}
            </div>
          ) : null}

          {(snapshot?.agents ?? []).map((agent) => (
            <AgentServers
              key={agent.agent}
              isZh={isZh}
              agent={agent}
              checked={Boolean(snapshot?.checked)}
              highlight={highlight}
              busy={
                remove.isPending
                  ? remove.variables
                  : update.isPending
                    ? {
                        agent: update.variables.agent,
                        name: update.variables.name,
                      }
                    : undefined
              }
              onRemove={(name) =>
                setConfirmRemove({ agent: agent.agent, name })
              }
              onEdit={(server) => setEditing({ agent: agent.agent, server })}
              onToggle={(name, enabled) =>
                update.mutate({ agent: agent.agent, name, update: { enabled } })
              }
              onFixMoved={(server) =>
                void fixMoved(agent.agent, server).catch(() => undefined)
              }
              onLogin={
                agent.agent === "claude"
                  ? (name, fresh) => setSigningIn({ name, fresh })
                  : undefined
              }
            />
          ))}

          {snapshot ? (
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">
              {isZh
                ? "这里是各智能体的用户级 MCP 服务，在这台电脑的所有文件夹里都能用；新开的对话生效。共享给成员的 Bot 不会用到这些服务。"
                : "User-level servers: every folder on this computer uses them, from the next new session. Bots shared with members never use them."}
            </p>
          ) : null}
        </>
      )}

      <PrecisionMcpLoginDialog
        isZh={isZh}
        open={signingIn !== null}
        machineId={machineId}
        name={signingIn?.name ?? ""}
        fresh={signingIn?.fresh ?? false}
        onClose={() => setSigningIn(null)}
        onSignedIn={shareSnapshot}
      />

      <EditMcpServerDialog
        isZh={isZh}
        target={editing}
        onClose={() => setEditing(null)}
        onSave={async (next) => {
          if (!editing) return;
          await update.mutateAsync({
            agent: editing.agent,
            name: editing.server.name,
            update: next,
          });
          check.mutate();
        }}
      />

      <AddMcpServerDialog
        isZh={isZh}
        open={adding !== null}
        prefill={adding?.prefill ?? null}
        installed={installed}
        initialChoice={choice}
        onClose={() => setAdding(null)}
        onAdd={async (agents, name, spec) => {
          await addToAgents(agents, name, spec);
          setBrowsing(false);
        }}
      />

      <Dialog
        open={confirmRemove !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmRemove(null);
        }}
        maxWidth="sm"
        data-testid="precision-mcp-remove-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            {isZh
              ? `移除「${confirmRemove?.name ?? ""}」？`
              : `Remove ${confirmRemove?.name ?? ""}?`}
          </DialogTitle>
          <DialogDescription>
            {confirmRemove
              ? isZh
                ? `${AGENT_LABEL[confirmRemove.agent]} 之后新开的对话不再加载它，配置里的密钥也会一起删掉。`
                : `New ${AGENT_LABEL[confirmRemove.agent]} sessions won't load it; its keys are deleted with it.`
              : null}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setConfirmRemove(null)}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            size="sm"
            variant="destructive"
            data-testid="precision-mcp-remove-confirm"
            onClick={() => {
              if (confirmRemove) remove.mutate(confirmRemove);
              setConfirmRemove(null);
            }}
          >
            {isZh ? "移除" : "Remove"}
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );

  if (!fixedMachineId) return view;
  return (
    <>
      {browsing && snapshot ? (
        <DetailStep onBack={() => setBrowsing(false)}>
          <DetailBar>
            <DetailTitle value={isZh ? "添加 MCP 服务" : "Add an MCP server"} />
          </DetailBar>
        </DetailStep>
      ) : (
        <DetailBar
          actions={
            <>
              <DetailBarAction
                label={
                  check.isPending
                    ? isZh
                      ? "正在检查连接"
                      : "Checking"
                    : isZh
                      ? "检查连接"
                      : "Check connections"
                }
                disabled={!snapshot || check.isPending}
                onClick={() => check.mutate()}
                data-testid="precision-mcp-check"
              >
                {check.isPending ? <Spinner /> : <Activity />}
              </DetailBarAction>
              <DetailBarButton
                disabled={!snapshot || installed.length === 0}
                onClick={openCatalog}
                data-testid="precision-mcp-add"
              >
                <Plus />
                {isZh ? "添加" : "Add"}
              </DetailBarButton>
            </>
          }
        >
          <DetailTitle value={isZh ? "MCP 服务" : "MCP servers"} />
        </DetailBar>
      )}
      <DetailBody>{view}</DetailBody>
    </>
  );
}

function AgentServers({
  isZh,
  agent,
  checked,
  highlight,
  busy,
  onRemove,
  onEdit,
  onToggle,
  onFixMoved,
  onLogin,
}: {
  isZh: boolean;
  agent: McpAgentServers;
  checked: boolean;
  /** A server's name to point at (lower case), from a conversation. */
  highlight: string | null;
  busy?: { agent: McpAgent; name: string };
  onRemove: (name: string) => void;
  onEdit: (server: McpServerEntry) => void;
  onToggle: (name: string, enabled: boolean) => void;
  onFixMoved: (server: McpServerEntry) => void;
  /** Claude Code's servers: sign in (again, `fresh`). */
  onLogin?: (name: string, fresh: boolean) => void;
}) {
  return (
    <SectionCard
      data-testid={`precision-mcp-agent-${agent.agent}`}
      title={AGENT_LABEL[agent.agent]}
      description={
        agent.agent === "claude" ? "~/.claude.json · user" : "~/.codex/config.toml"
      }
      action={
        agent.installed ? null : (
          <Badge size="sm" variant="neutral">
            {isZh ? "未安装" : "Not installed"}
          </Badge>
        )
      }
      rows
    >
      {agent.error ? (
        <div className="px-4 py-3 text-xs text-destructive">
          {agent.error}
        </div>
      ) : null}
      {agent.servers.length === 0 && !agent.error ? (
        <div className="px-4 py-5 text-center text-xs text-muted-foreground">
          {isZh ? "还没有 MCP 服务" : "No MCP servers yet"}
        </div>
      ) : null}
      {agent.servers.map((server) => (
        <ServerRow
          key={server.name}
          isZh={isZh}
          agent={agent.agent}
          server={server}
          checked={checked && agent.agent === "claude"}
          highlighted={
            highlight !== null && server.name.toLowerCase() === highlight
          }
          busy={busy?.agent === agent.agent && busy.name === server.name}
          onRemove={() => onRemove(server.name)}
          onEdit={() => onEdit(server)}
          onToggle={(enabled) => onToggle(server.name, enabled)}
          onFixMoved={() => onFixMoved(server)}
          onLogin={
            onLogin ? (fresh) => onLogin(server.name, fresh) : undefined
          }
        />
      ))}
    </SectionCard>
  );
}

function HealthBadge({
  isZh,
  server,
}: {
  isZh: boolean;
  server: McpServerEntry;
}) {
  switch (server.health) {
    case "connected":
      return (
        <Badge size="sm" variant="success">
          {isZh ? "已连接" : "Connected"}
        </Badge>
      );
    case "needs_auth":
      return (
        <Badge size="sm" variant="warning">
          {isZh ? "需授权" : "Needs sign-in"}
        </Badge>
      );
    case "failed":
      return (
        <Badge size="sm" variant="danger">
          {isZh ? "连接失败" : "Failed"}
        </Badge>
      );
    case "unknown":
      return (
        <Badge size="sm" variant="neutral">
          {isZh ? "未检查" : "Not checked"}
        </Badge>
      );
    default:
      return null;
  }
}

function ServerRow({
  isZh,
  agent,
  server,
  checked,
  highlighted,
  busy,
  onRemove,
  onEdit,
  onToggle,
  onFixMoved,
  onLogin,
}: {
  isZh: boolean;
  agent: McpAgent;
  server: McpServerEntry;
  checked: boolean;
  highlighted: boolean;
  busy: boolean;
  onRemove: () => void;
  onEdit: () => void;
  onToggle: (enabled: boolean) => void;
  onFixMoved: () => void;
  onLogin?: (fresh: boolean) => void;
}) {
  const secrets = [...(server.env_keys ?? []), ...(server.header_keys ?? [])];
  const fix = mcpServerFix(agent, server, checked);
  const failed = checked && server.health === "failed";
  const reason =
    (checked || server.moved_to) && server.enabled
      ? describeMcpFailure(server, isZh)
      : null;
  // The agent's own words, unless the move already says it all
  const rawDetail =
    checked && server.enabled && !server.moved_to ? server.detail : undefined;
  const signInAgain =
    onLogin && mcpCanSignInAgain(agent, server) && fix !== "sign_in";
  return (
    <div
      className={cn(
        "flex items-start gap-3 px-4 py-3",
        highlighted && "bg-warning/8",
      )}
      data-testid={`precision-mcp-server-${server.name}`}
      data-highlighted={highlighted ? "true" : undefined}
    >
      <Server
        className={cn(
          "mt-0.5 size-4 shrink-0 text-muted-foreground",
          !server.enabled && "opacity-50",
        )}
      />
      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col gap-1",
          !server.enabled && "opacity-70",
        )}
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-medium text-foreground">
            {server.name}
          </span>
          <Badge size="sm" variant="outline">
            {server.transport === "stdio"
              ? isZh
                ? "命令"
                : "stdio"
              : server.transport.toUpperCase()}
          </Badge>
          {!server.enabled ? (
            <Badge size="sm" variant="neutral">
              {isZh ? "已停用" : "Off"}
            </Badge>
          ) : null}
          {checked && server.enabled ? (
            <HealthBadge isZh={isZh} server={server} />
          ) : null}
          {server.moved_to && server.enabled ? (
            <Badge size="sm" variant="warning">
              {isZh ? "地址已迁移" : "Moved"}
            </Badge>
          ) : null}
        </div>
        <span className="truncate font-mono text-xs text-muted-foreground">
          {mcpServerTarget(server)}
        </span>
        {secrets.length > 0 ? (
          <span className="truncate text-xs text-muted-foreground">
            {isZh ? "密钥：" : "Keys: "}
            {secrets.join(", ")}
          </span>
        ) : null}
        {reason ? (
          <span
            className={cn(
              "text-xs break-words",
              failed || server.moved_to
                ? "text-destructive"
                : "text-muted-foreground",
            )}
            data-testid={`precision-mcp-reason-${server.name}`}
          >
            {reason}
          </span>
        ) : null}
        {rawDetail ? (
          <span
            className={cn(
              "font-mono text-[11px] break-words",
              reason ? "text-muted-foreground" : "text-destructive",
            )}
          >
            {rawDetail}
          </span>
        ) : null}
        {server.moved_to && server.enabled ? (
          <span className="truncate font-mono text-xs text-foreground">
            {isZh ? "新地址：" : "New address: "}
            {server.moved_to}
          </span>
        ) : null}
        <div className="mt-1 flex flex-wrap items-center gap-1.5">
          {fix === "move" ? (
            <Button
              size="xs"
              variant="primary"
              disabled={busy}
              data-testid={`precision-mcp-fix-${server.name}`}
              onClick={onFixMoved}
            >
              <Wrench />
              {isZh
                ? `改用 ${mcpUrlHost(server.moved_to ?? "")}`
                : `Use ${mcpUrlHost(server.moved_to ?? "")}`}
            </Button>
          ) : null}
          {onLogin && fix === "sign_in" ? (
            <Button
              size="xs"
              variant="primary"
              data-testid={`precision-mcp-login-${server.name}`}
              onClick={() => onLogin(false)}
            >
              <KeyRound />
              {isZh ? "登录授权" : "Sign in"}
            </Button>
          ) : null}
          {signInAgain && fix !== "move" ? (
            <Button
              size="xs"
              variant={fix === "sign_in_again" ? "primary" : "outline"}
              data-testid={`precision-mcp-relogin-${server.name}`}
              onClick={() => onLogin(true)}
            >
              <RefreshCw />
              {isZh ? "重新授权" : "Sign in again"}
            </Button>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            data-testid={`precision-mcp-edit-${server.name}`}
            onClick={onEdit}
          >
            <Pencil />
            {isZh ? "编辑" : "Edit"}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            disabled={busy}
            aria-label={isZh ? `移除 ${server.name}` : `Remove ${server.name}`}
            onClick={onRemove}
          >
            <Trash2 />
            {isZh ? "移除" : "Remove"}
          </Button>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2 pt-0.5">
        {busy ? <Spinner className="size-3.5" /> : null}
        <Switch
          checked={server.enabled}
          disabled={busy}
          onCheckedChange={(next) => onToggle(next)}
          aria-label={isZh ? `启用 ${server.name}` : `Use ${server.name}`}
          data-testid={`precision-mcp-toggle-${server.name}`}
        />
      </div>
    </div>
  );
}

/** Changes where a server is: its address, or its command line. Its keys are kept. */
function EditMcpServerDialog({
  isZh,
  target,
  onClose,
  onSave,
}: {
  isZh: boolean;
  target: { agent: McpAgent; server: McpServerEntry } | null;
  onClose: () => void;
  onSave: (update: McpServerUpdate) => Promise<void>;
}) {
  const server = target?.server ?? null;
  const remote = server ? server.transport !== "stdio" : false;
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = target !== null;

  useDialogOpenInit(
    open,
    target ? `${target.agent}/${target.server.name}` : null,
    () => {
      setValue(target ? mcpServerTarget(target.server) : "");
      setSaving(false);
      setError(null);
    },
  );

  const built = useMemo((): { update?: McpServerUpdate; problem?: string } => {
    if (!server) return {};
    if (remote) {
      const url = value.trim();
      if (!/^https?:\/\/[^\s/]+/.test(url)) {
        return {
          problem: isZh
            ? "地址以 https:// 开头"
            : "The address starts with https://",
        };
      }
      if (url === (server.url ?? "")) return {};
      return { update: { url } };
    }
    const words = splitCommandLine(value);
    if (words.length === 0)
      return { problem: isZh ? "填写启动命令" : "Enter the command" };
    if (value.trim() === mcpServerTarget(server)) return {};
    return { update: { command: words[0]!, args: words.slice(1) } };
  }, [isZh, remote, server, value]);

  const submit = async () => {
    if (!built.update) return;
    setSaving(true);
    setError(null);
    try {
      await onSave(built.update);
      onClose();
    } catch (err) {
      setError(mcpErrorText(err, isZh));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !saving) onClose();
      }}
      data-testid="precision-mcp-edit-dialog"
    >
      <DialogHeader>
        <DialogTitle>
          {isZh
            ? `编辑「${server?.name ?? ""}」`
            : `Edit ${server?.name ?? ""}`}
        </DialogTitle>
        <DialogDescription>
          {isZh
            ? `${target ? AGENT_LABEL[target.agent] : ""} 新开的对话用新的设置；密钥保持不变。`
            : `New ${target ? AGENT_LABEL[target.agent] : ""} sessions use it; keys stay as they are.`}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="gap-3.5">
        <Field
          label={
            remote ? (isZh ? "服务地址" : "URL") : isZh ? "启动命令" : "Command"
          }
          hint={
            remote && target?.agent === "claude"
              ? isZh
                ? "改了地址后要重新授权一次"
                : "Sign in again after changing the address"
              : undefined
          }
        >
          <Input
            className="font-mono"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            inputMode={remote ? "url" : undefined}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            data-testid="precision-mcp-edit-value"
          />
        </Field>
        {error ? (
          <div
            className="text-xs whitespace-pre-line text-destructive"
            role="alert"
          >
            {error}
          </div>
        ) : built.problem ? (
          <div className="text-xs text-muted-foreground">{built.problem}</div>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <Button size="sm" variant="outline" disabled={saving} onClick={onClose}>
          {isZh ? "取消" : "Cancel"}
        </Button>
        <Button
          size="sm"
          variant="primary"
          disabled={saving || !built.update}
          onClick={() => void submit()}
          data-testid="precision-mcp-edit-confirm"
        >
          {saving ? <Spinner className="size-3.5" /> : null}
          {isZh ? "保存" : "Save"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-foreground">{label}</span>
      {children}
      {hint ? (
        <span className="text-[11.5px] text-muted-foreground">{hint}</span>
      ) : null}
    </div>
  );
}

/** 手动添加: a server by address or command, or a catalog entry that needs its key typed in. */
function AddMcpServerDialog({
  isZh,
  open,
  prefill,
  installed,
  initialChoice,
  onClose,
  onAdd,
}: {
  isZh: boolean;
  open: boolean;
  /** A catalog entry that needs a key: its name, address and header are filled in. */
  prefill: McpCatalogEntry | null;
  installed: McpAgent[];
  /** The catalog page's 加给 choice. */
  initialChoice: McpAgentChoice;
  onClose: () => void;
  onAdd: (
    agents: McpAgent[],
    name: string,
    spec: McpServerSpec,
  ) => Promise<void>;
}) {
  const [choice, setChoice] = useState<McpAgentChoice>("claude");
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<McpTransport>("stdio");
  const [commandLine, setCommandLine] = useState("");
  const [envText, setEnvText] = useState("");
  const [url, setUrl] = useState("");
  const [headersText, setHeadersText] = useState("");
  const [jsonOpen, setJsonOpen] = useState(false);
  const [jsonText, setJsonText] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useDialogOpenInit(open, open ? (prefill?.key ?? "add") : null, () => {
    setChoice(
      installed.length > 1
        ? initialChoice
        : (installed[0] ??
            (initialChoice === "both" ? "claude" : initialChoice)),
    );
    setName(prefill?.key ?? "");
    setTransport(prefill?.transport ?? "stdio");
    setCommandLine("");
    setEnvText("");
    setUrl(prefill?.url ?? "");
    setHeadersText(prefill ? mcpCatalogHeaderTemplate(prefill) : "");
    setJsonOpen(false);
    setJsonText("");
    setSaving(false);
    setError(null);
  });

  const agents: McpAgent[] = choice === "both" ? ["claude", "codex"] : [choice];
  const codexPicked = agents.includes("codex");

  const built = useMemo((): { spec?: McpServerSpec; problem?: string } => {
    if (!MCP_SERVER_NAME_RE.test(name.trim())) {
      return {
        problem: isZh
          ? "名称只能用字母、数字、- 和 _"
          : "Name: letters, digits, - and _",
      };
    }
    if (transport === "stdio") {
      const words = splitCommandLine(commandLine);
      if (words.length === 0)
        return { problem: isZh ? "填写启动命令" : "Enter the command" };
      const env = parsePairs(envText, "=");
      if (env.bad.length) {
        return {
          problem:
            (isZh ? "环境变量格式不对：" : "Bad variable: ") + env.bad[0],
        };
      }
      return {
        spec: {
          transport,
          command: words[0],
          args: words.slice(1),
          env: env.pairs,
        },
      };
    }
    if (!/^https?:\/\//.test(url.trim())) {
      return {
        problem: isZh
          ? "地址以 https:// 开头"
          : "The address starts with https://",
      };
    }
    if (transport === "sse" && codexPicked) {
      return {
        problem: isZh
          ? "Codex 只支持 HTTP，不支持 SSE"
          : "Codex doesn't support SSE",
      };
    }
    const headers = parsePairs(headersText, ":");
    if (headers.bad.length) {
      return {
        problem: (isZh ? "请求头格式不对：" : "Bad header: ") + headers.bad[0],
      };
    }
    return { spec: { transport, url: url.trim(), headers: headers.pairs } };
  }, [
    codexPicked,
    commandLine,
    envText,
    headersText,
    isZh,
    name,
    transport,
    url,
  ]);

  const applyJson = () => {
    const imported = importMcpJson(jsonText);
    if (!imported) {
      setError(
        isZh
          ? "没读出 MCP 配置，检查一下 JSON"
          : "Couldn't read an MCP server from that JSON",
      );
      return;
    }
    setError(null);
    setName(imported.name);
    setTransport(imported.spec.transport);
    if (imported.spec.transport === "stdio") {
      setCommandLine(
        joinCommandLine([
          imported.spec.command ?? "",
          ...(imported.spec.args ?? []),
        ]),
      );
      setEnvText(
        Object.entries(imported.spec.env ?? {})
          .map(([k, v]) => `${k}=${v}`)
          .join("\n"),
      );
    } else {
      setUrl(imported.spec.url ?? "");
      setHeadersText(
        Object.entries(imported.spec.headers ?? {})
          .map(([k, v]) => `${k}: ${v}`)
          .join("\n"),
      );
    }
    setJsonOpen(false);
  };

  const submit = async () => {
    if (!built.spec) return;
    setSaving(true);
    setError(null);
    try {
      await onAdd(agents, name.trim(), built.spec);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !saving) onClose();
      }}
      data-testid="precision-mcp-add-dialog"
    >
      <DialogHeader>
        <DialogTitle>
          {prefill
            ? isZh
              ? `添加 ${prefill.title}`
              : `Add ${prefill.title}`
            : isZh
              ? "手动添加 MCP 服务"
              : "Add an MCP server by hand"}
        </DialogTitle>
        <DialogDescription>
          {prefill
            ? isZh
              ? "它要用密钥连接：在请求头里填上你的密钥。"
              : "It connects with a key: put yours in the headers."
            : isZh
              ? "加到智能体的用户级配置，这台电脑上新开的对话都能用。"
              : "Added to the agent's user config: every new session on this computer gets it."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="gap-3.5">
        {installed.length > 1 ? (
          <Field label={isZh ? "加给" : "Add to"}>
            <SegmentedControl
              aria-label={isZh ? "加给" : "Add to"}
              className="grid w-full grid-cols-3"
            >
              {(["both", "claude", "codex"] as const).map((c) => (
                <SegmentedControlItem
                  key={c}
                  aria-pressed={choice === c}
                  onClick={() => setChoice(c)}
                  className="w-full justify-center"
                >
                  {c === "both" ? (isZh ? "两个都加" : "Both") : AGENT_LABEL[c]}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          </Field>
        ) : null}

        {jsonOpen ? (
          <Field
            label={isZh ? "粘贴 JSON 配置" : "Paste JSON config"}
            hint={
              isZh
                ? "服务说明里的 mcpServers 片段"
                : "The mcpServers snippet from the server's README"
            }
          >
            <Textarea
              rows={6}
              className="font-mono text-xs"
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              placeholder={
                '{\n  "mcpServers": {\n    "name": { "command": "npx", "args": ["-y", "pkg"] }\n  }\n}'
              }
              data-testid="precision-mcp-json"
            />
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setJsonOpen(false)}
              >
                {isZh ? "取消" : "Cancel"}
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={applyJson}
                disabled={!jsonText.trim()}
              >
                {isZh ? "读取" : "Read"}
              </Button>
            </div>
          </Field>
        ) : (
          <>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field label={isZh ? "名称" : "Name"}>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="github"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    data-testid="precision-mcp-name"
                  />
                </Field>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setJsonOpen(true)}
              >
                <Braces />
                {isZh ? "粘贴 JSON" : "Paste JSON"}
              </Button>
            </div>

            <Field label={isZh ? "连接方式" : "Transport"}>
              <SegmentedControl
                aria-label={isZh ? "连接方式" : "Transport"}
                className="grid w-full grid-cols-3"
              >
                {(["stdio", "http", "sse"] as const).map((t) => (
                  <SegmentedControlItem
                    key={t}
                    aria-pressed={transport === t}
                    onClick={() => setTransport(t)}
                    className="w-full justify-center"
                  >
                    {t === "stdio"
                      ? isZh
                        ? "本地命令"
                        : "Command"
                      : t.toUpperCase()}
                  </SegmentedControlItem>
                ))}
              </SegmentedControl>
            </Field>

            {transport === "stdio" ? (
              <>
                <Field label={isZh ? "启动命令" : "Command"}>
                  <Input
                    className="font-mono"
                    value={commandLine}
                    onChange={(e) => setCommandLine(e.target.value)}
                    placeholder="npx -y @modelcontextprotocol/server-github"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    data-testid="precision-mcp-command"
                  />
                </Field>
                <Field
                  label={isZh ? "环境变量（可选）" : "Environment (optional)"}
                  hint={
                    isZh
                      ? "每行一个 KEY=value，值只保存在那台电脑上"
                      : "One KEY=value per line; kept on that computer only"
                  }
                >
                  <Textarea
                    rows={3}
                    className="font-mono text-xs"
                    value={envText}
                    onChange={(e) => setEnvText(e.target.value)}
                    placeholder="GITHUB_TOKEN=ghp_…"
                    spellCheck={false}
                  />
                </Field>
              </>
            ) : (
              <>
                <Field label={isZh ? "服务地址" : "URL"}>
                  <Input
                    className="font-mono"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    placeholder="https://example.com/mcp"
                    inputMode="url"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    data-testid="precision-mcp-url"
                  />
                </Field>
                <Field
                  label={isZh ? "请求头（可选）" : "Headers (optional)"}
                  hint={
                    isZh
                      ? "每行一个 Name: value。要 OAuth 登录的服务不用填，添加后点「检查连接」，再点「登录授权」"
                      : "One Name: value per line. For OAuth servers leave empty: after adding, Check, then Sign in"
                  }
                >
                  <Textarea
                    rows={2}
                    className="font-mono text-xs"
                    value={headersText}
                    onChange={(e) => setHeadersText(e.target.value)}
                    placeholder="Authorization: Bearer …"
                    spellCheck={false}
                  />
                </Field>
              </>
            )}
          </>
        )}

        {error ? (
          <div
            className="text-xs whitespace-pre-line text-destructive"
            role="alert"
          >
            {error}
          </div>
        ) : !jsonOpen && built.problem && name ? (
          <div className="text-xs text-muted-foreground">{built.problem}</div>
        ) : null}
      </DialogBody>
      <DialogFooter>
        <>
          <Button
            size="sm"
            variant="outline"
            disabled={saving}
            onClick={onClose}
          >
            {isZh ? "取消" : "Cancel"}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={saving || jsonOpen || !built.spec}
            onClick={() => void submit()}
            data-testid="precision-mcp-add-confirm"
          >
            {saving ? <Spinner className="size-3.5" /> : null}
            {isZh ? "添加" : "Add"}
          </Button>
        </>
      </DialogFooter>
    </Dialog>
  );
}
