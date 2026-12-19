import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Activity, Braces, KeyRound, Plus, Server, Trash2 } from "lucide-react";
import { PrecisionMcpLoginDialog } from "@/components/PrecisionMcpLoginDialog.web";
import {
  Badge,
  Button,
  CardFrame,
  CardFrameDescription,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  NoticeBanner,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Spinner,
  StatusDot,
  Textarea,
} from "@/components/odk-ui";
import { cn } from "@/lib/cn";
import {
  addMcpServer,
  importMcpJson,
  joinCommandLine,
  listMcpServers,
  MCP_SERVER_NAME_RE,
  mcpErrorText,
  mcpServerTarget,
  parsePairs,
  removeMcpServer,
  splitCommandLine,
  type McpAgent,
  type McpAgentServers,
  type McpServerEntry,
  type McpServerSpec,
  type McpServersSnapshot,
  type McpTransport,
} from "@/lib/mcpServersApi";
import type { FilesMachineOption } from "@/lib/precisionFilesHelpers";
import { odkQueryKeys, setSharedQueryData } from "@/lib/queryClient";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";

const AGENT_LABEL: Record<McpAgent, string> = { claude: "Claude Code", codex: "Codex" };

const EMPTY: McpServersSnapshot = { agents: [], checked: false };

/**
 * Settings › MCP 服务: the MCP servers each machine's Claude Code and Codex load in
 * every folder (Claude's user scope, Codex's config.toml). See, check, add and remove
 * them from any device; the node edits the agents' own config, so a new session (and
 * `claude`/`codex` in a terminal) picks the change up.
 */
export function PrecisionMcpServersView({
  isZh,
  machines,
  machineId: fixedMachineId,
}: {
  isZh: boolean;
  machines: readonly FilesMachineOption[];
  /** Embedded in the 电脑 page: that page picks the computer, so no picker here. */
  machineId?: string;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const machine =
    machines.find((m) => m.id === (fixedMachineId ?? picked)) ??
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
    onSuccess: (next) => setSharedQueryData(queryKey, next, EMPTY),
  });
  const remove = useMutation({
    mutationFn: (v: { agent: McpAgent; name: string }) => removeMcpServer(machineId, v.agent, v.name),
    onSuccess: (next) => setSharedQueryData(queryKey, next, EMPTY),
  });

  const [adding, setAdding] = useState(false);
  const [signingIn, setSigningIn] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<{ agent: McpAgent; name: string } | null>(
    null,
  );

  const snapshot = query.data;
  const installed = (snapshot?.agents ?? []).filter((a) => a.installed).map((a) => a.agent);
  const error = query.error ?? check.error ?? remove.error;

  if (machines.length === 0) {
    return (
      <div className="py-10 text-center text-sm text-muted-foreground">
        {isZh ? "还没有连上的电脑" : "No computers connected yet"}
      </div>
    );
  }

  const machineItems = Object.fromEntries(machines.map((m) => [m.id, m.label]));

  return (
    <div className="flex flex-col gap-4" data-testid="precision-mcp-servers">
      <div className="flex flex-wrap items-center gap-2">
        {fixedMachineId ? null : machines.length > 1 ? (
          <Select
            items={machineItems}
            value={machineId}
            onValueChange={(v) => {
              if (typeof v === "string") setPicked(v);
            }}
          >
            <SelectTrigger className="w-full sm:w-64" data-testid="precision-mcp-machine">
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
            {check.isPending ? <Spinner className="size-3.5" /> : <Activity />}
            {check.isPending ? (isZh ? "检查中…" : "Checking…") : isZh ? "检查连接" : "Check"}
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!snapshot || installed.length === 0}
            onClick={() => setAdding(true)}
            data-testid="precision-mcp-add"
          >
            <Plus />
            {isZh ? "添加" : "Add"}
          </Button>
        </div>
      </div>

      {!machine?.online ? (
        <NoticeBanner
          tone="neutral"
          title={isZh ? "这台电脑离线，连上后才能查看和修改" : "This computer is offline"}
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
          removing={remove.isPending ? remove.variables : undefined}
          onRemove={(name) => setConfirmRemove({ agent: agent.agent, name })}
          onLogin={agent.agent === "claude" ? (name) => setSigningIn(name) : undefined}
        />
      ))}

      {snapshot ? (
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">
          {isZh
            ? "这里是各智能体的用户级 MCP 服务，在这台电脑的所有文件夹里都能用；新开的对话生效。共享给成员的 Bot 不会用到这些服务。"
            : "User-level servers: every folder on this computer uses them, from the next new session. Bots shared with members never use them."}
        </p>
      ) : null}

      <PrecisionMcpLoginDialog
        isZh={isZh}
        open={signingIn !== null}
        machineId={machineId}
        name={signingIn ?? ""}
        onClose={() => setSigningIn(null)}
        onSignedIn={(next) => setSharedQueryData(queryKey, next, EMPTY)}
      />

      <AddMcpServerDialog
        isZh={isZh}
        open={adding}
        installed={installed}
        onClose={() => setAdding(false)}
        onAdd={async (agents, name, spec) => {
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
          <Button size="sm" variant="outline" onClick={() => setConfirmRemove(null)}>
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
}

function AgentServers({
  isZh,
  agent,
  checked,
  removing,
  onRemove,
  onLogin,
}: {
  isZh: boolean;
  agent: McpAgentServers;
  checked: boolean;
  removing?: { agent: McpAgent; name: string };
  onRemove: (name: string) => void;
  /** Claude Code's servers: sign in to one that needs it. */
  onLogin?: (name: string) => void;
}) {
  return (
    <CardFrame data-testid={`precision-mcp-agent-${agent.agent}`}>
      <CardFrameHeader>
        <CardFrameTitle className="flex items-center gap-2">
          {AGENT_LABEL[agent.agent]}
          {!agent.installed ? (
            <Badge size="sm" variant="neutral">
              {isZh ? "未安装" : "Not installed"}
            </Badge>
          ) : null}
        </CardFrameTitle>
        <CardFrameDescription>
          {agent.agent === "claude" ? "~/.claude.json · user" : "~/.codex/config.toml"}
        </CardFrameDescription>
      </CardFrameHeader>
      <CardPanel className="p-0">
        {agent.error ? (
          <div className="px-4 py-3 text-xs text-destructive">{agent.error}</div>
        ) : null}
        {agent.servers.length === 0 && !agent.error ? (
          <div className="px-4 py-5 text-center text-xs text-muted-foreground">
            {isZh ? "还没有 MCP 服务" : "No MCP servers yet"}
          </div>
        ) : null}
        {agent.servers.map((server, i) => (
          <ServerRow
            key={server.name}
            isZh={isZh}
            server={server}
            checked={checked && agent.agent === "claude"}
            first={i === 0}
            busy={removing?.agent === agent.agent && removing.name === server.name}
            onRemove={() => onRemove(server.name)}
            onLogin={onLogin ? () => onLogin(server.name) : undefined}
          />
        ))}
      </CardPanel>
    </CardFrame>
  );
}

function HealthBadge({ isZh, server }: { isZh: boolean; server: McpServerEntry }) {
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
          {isZh ? "需要登录" : "Needs sign-in"}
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
  server,
  checked,
  first,
  busy,
  onRemove,
  onLogin,
}: {
  isZh: boolean;
  server: McpServerEntry;
  checked: boolean;
  first: boolean;
  busy: boolean;
  onRemove: () => void;
  onLogin?: () => void;
}) {
  const secrets = [...(server.env_keys ?? []), ...(server.header_keys ?? [])];
  return (
    <div
      className={cn("flex items-start gap-3 px-4 py-3", !first && "border-t border-border/60")}
      data-testid={`precision-mcp-server-${server.name}`}
    >
      <Server className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-sm font-medium text-foreground">{server.name}</span>
          <Badge size="sm" variant="outline">
            {server.transport === "stdio" ? (isZh ? "命令" : "stdio") : server.transport.toUpperCase()}
          </Badge>
          {!server.enabled ? (
            <Badge size="sm" variant="neutral">
              {isZh ? "已停用" : "Off"}
            </Badge>
          ) : null}
          {checked ? <HealthBadge isZh={isZh} server={server} /> : null}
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
        {checked && server.detail ? (
          <span className="text-xs break-words text-destructive">{server.detail}</span>
        ) : null}
      </div>
      {onLogin && checked && server.health === "needs_auth" ? (
        <Button
          size="xs"
          variant="outline"
          data-testid={`precision-mcp-login-${server.name}`}
          onClick={onLogin}
        >
          <KeyRound />
          {isZh ? "登录" : "Sign in"}
        </Button>
      ) : null}
      <IconButton
        size="icon-sm"
        variant="ghost"
        aria-label={isZh ? `移除 ${server.name}` : `Remove ${server.name}`}
        disabled={busy}
        onClick={onRemove}
      >
        {busy ? <Spinner className="size-3.5" /> : <Trash2 />}
      </IconButton>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-foreground">{label}</span>
      {children}
      {hint ? <span className="text-[11.5px] text-muted-foreground">{hint}</span> : null}
    </div>
  );
}

type AgentChoice = McpAgent | "both";

function AddMcpServerDialog({
  isZh,
  open,
  installed,
  onClose,
  onAdd,
}: {
  isZh: boolean;
  open: boolean;
  installed: McpAgent[];
  onClose: () => void;
  onAdd: (agents: McpAgent[], name: string, spec: McpServerSpec) => Promise<void>;
}) {
  const [choice, setChoice] = useState<AgentChoice>("claude");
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

  useDialogOpenInit(open, open ? "add" : null, () => {
    setChoice(installed.length > 1 ? "both" : (installed[0] ?? "claude"));
    setName("");
    setTransport("stdio");
    setCommandLine("");
    setEnvText("");
    setUrl("");
    setHeadersText("");
    setJsonOpen(false);
    setJsonText("");
    setSaving(false);
    setError(null);
  });

  const agents: McpAgent[] = choice === "both" ? ["claude", "codex"] : [choice];
  const codexPicked = agents.includes("codex");

  const built = useMemo((): { spec?: McpServerSpec; problem?: string } => {
    if (!MCP_SERVER_NAME_RE.test(name.trim())) {
      return { problem: isZh ? "名称只能用字母、数字、- 和 _" : "Name: letters, digits, - and _" };
    }
    if (transport === "stdio") {
      const words = splitCommandLine(commandLine);
      if (words.length === 0) return { problem: isZh ? "填写启动命令" : "Enter the command" };
      const env = parsePairs(envText, "=");
      if (env.bad.length) {
        return { problem: (isZh ? "环境变量格式不对：" : "Bad variable: ") + env.bad[0] };
      }
      return { spec: { transport, command: words[0], args: words.slice(1), env: env.pairs } };
    }
    if (!/^https?:\/\//.test(url.trim())) {
      return { problem: isZh ? "地址以 https:// 开头" : "The address starts with https://" };
    }
    if (transport === "sse" && codexPicked) {
      return { problem: isZh ? "Codex 只支持 HTTP，不支持 SSE" : "Codex doesn't support SSE" };
    }
    const headers = parsePairs(headersText, ":");
    if (headers.bad.length) {
      return { problem: (isZh ? "请求头格式不对：" : "Bad header: ") + headers.bad[0] };
    }
    return { spec: { transport, url: url.trim(), headers: headers.pairs } };
  }, [codexPicked, commandLine, envText, headersText, isZh, name, transport, url]);

  const applyJson = () => {
    const imported = importMcpJson(jsonText);
    if (!imported) {
      setError(isZh ? "没读出 MCP 配置，检查一下 JSON" : "Couldn't read an MCP server from that JSON");
      return;
    }
    setError(null);
    setName(imported.name);
    setTransport(imported.spec.transport);
    if (imported.spec.transport === "stdio") {
      setCommandLine(joinCommandLine([imported.spec.command ?? "", ...(imported.spec.args ?? [])]));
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
        <DialogTitle>{isZh ? "添加 MCP 服务" : "Add an MCP server"}</DialogTitle>
        <DialogDescription>
          {isZh
            ? "加到智能体的用户级配置，这台电脑上新开的对话都能用。"
            : "Added to the agent's user config: every new session on this computer gets it."}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="gap-3.5">
        {installed.length > 1 ? (
          <Field label={isZh ? "加给" : "Add to"}>
            <SegmentedControl aria-label={isZh ? "加给" : "Add to"} className="grid w-full grid-cols-3">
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
            hint={isZh ? "服务说明里的 mcpServers 片段" : "The mcpServers snippet from the server's README"}
          >
            <Textarea
              rows={6}
              className="font-mono text-xs"
              value={jsonText}
              onChange={(e) => setJsonText(e.target.value)}
              placeholder={'{\n  "mcpServers": {\n    "name": { "command": "npx", "args": ["-y", "pkg"] }\n  }\n}'}
              data-testid="precision-mcp-json"
            />
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setJsonOpen(false)}>
                {isZh ? "取消" : "Cancel"}
              </Button>
              <Button size="sm" variant="primary" onClick={applyJson} disabled={!jsonText.trim()}>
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
              <Button size="sm" variant="outline" onClick={() => setJsonOpen(true)}>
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
                    {t === "stdio" ? (isZh ? "本地命令" : "Command") : t.toUpperCase()}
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
                  hint={isZh ? "每行一个 KEY=value，值只保存在那台电脑上" : "One KEY=value per line; kept on that computer only"}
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
                      ? "每行一个 Name: value。要 OAuth 登录的服务不用填，在终端里跑一次 /mcp 登录"
                      : "One Name: value per line. For OAuth servers leave empty and sign in once with /mcp"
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
          <div className="text-xs whitespace-pre-line text-destructive" role="alert">
            {error}
          </div>
        ) : !jsonOpen && built.problem && name ? (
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
          disabled={saving || jsonOpen || !built.spec}
          onClick={() => void submit()}
          data-testid="precision-mcp-add-confirm"
        >
          {saving ? <Spinner className="size-3.5" /> : null}
          {isZh ? "添加" : "Add"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
