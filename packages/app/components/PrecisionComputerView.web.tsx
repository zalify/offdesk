import React, { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { CornerDownLeft, Folder, Globe, Plug, Plus, SquareTerminal } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  DetailBar,
  DetailMessage,
  DetailTitle,
  ListBody,
  ListDetailPage,
  ListEmpty,
  ListHeader,
  ListHeaderAction,
  ListHost,
  ListLink,
  ListLinks,
  ListRow,
  ListSectionHeading,
  ListTitleMenu,
  MenuRadioGroup,
  MenuRadioItem,
  StatusDot,
  usePageFrame,
} from "@/components/odk-ui";
import { createTerminal, getDeviceId, requestControl } from "@/lib/api";
import {
  computerAgents,
  groupComputerTerminals,
  insertTerminalIntoHubSnapshotCache,
  machineBrowsers,
  normalizeTerminalLaunchCwd,
  saveComputerSection,
  useComputerSections,
  useHubBotsCache,
  useHubSnapshotCache,
  type ComputerSection,
} from "@/lib/computerView";
import { browserNeedsPerson } from "@/lib/agentBrowserOverlay";
import { useLiveMachineStats } from "@/lib/liveMetricsStore";
import { listMcpServers } from "@/lib/mcpServersApi";
import { useOdkUiStore } from "@/lib/odkUiStore";
import {
  looksLikeRemotePathQuery,
  type FilesMachineOption,
  type PinnedFolderItem,
} from "@/lib/precisionFilesHelpers";
import type { ThreadLiveActivity } from "@/lib/threadLiveActivity";
import { odkQueryKeys } from "@/lib/queryClient";
import { markTerminalThread } from "@/lib/terminalThreads";
import { AgentFigure } from "./AgentFigure.web";
import {
  ComputerBrowsers,
  ComputerStatus,
  ComputerTerminals,
  connectionLabel,
  resourceMeters,
  terminalMeta,
} from "./PrecisionComputerParts.web";
import { PrecisionMcpServersView } from "./PrecisionMcpServersView.web";

export interface PrecisionComputerViewProps {
  machines: readonly FilesMachineOption[];
  initialMachineId?: string;
  /** The folders conversations work in, on every computer. */
  folders?: readonly PinnedFolderItem[];
  threads: readonly LocalAgentTaskRecord[];
  threadLiveActivityById?: ReadonlyMap<string, ThreadLiveActivity>;
  hubConnected: boolean;
  isZh: boolean;
  /** The files of one computer, as a detail with its own bar. */
  renderFiles: (
    machineId: string,
    opts: {
      goTo: { path: string; typed?: boolean; seq: number } | null;
      onOpenTerminalHere?: (dirPath: string) => void;
    },
  ) => ReactNode;
  onOpenThread: (threadId: string) => void;
}

type LinkedSection = Exclude<ComputerSection, "status">;

/** How the computer is doing is on its card, over these. */
const SECTIONS: readonly {
  id: LinkedSection;
  zh: string;
  en: string;
  icon: ReactNode;
}[] = [
  { id: "files", zh: "文件", en: "Files", icon: <Folder /> },
  { id: "browser", zh: "浏览器", en: "Browser", icon: <Globe /> },
  { id: "mcp", zh: "MCP 服务", en: "MCP servers", icon: <Plug /> },
  { id: "terminals", zh: "终端", en: "Terminals", icon: <SquareTerminal /> },
];

function agentsLabel(agents: readonly { working: boolean }[], isZh: boolean): string | null {
  const working = agents.filter((agent) => agent.working).length;
  if (working > 0) return isZh ? `${working} 个智能体在工作` : `${working} working`;
  if (agents.length === 0) return null;
  return isZh ? `${agents.length} 个智能体` : `${agents.length} agents`;
}

/**
 * 电脑 (Computer): the parts of one computer and the folders worked in, and what is picked:
 * its files, terminals, browser pages, MCP servers, or how it is doing. The nav id stays "files".
 */
export function PrecisionComputerView({
  machines,
  initialMachineId,
  folders = [],
  threads,
  threadLiveActivityById,
  hubConnected,
  isZh,
  renderFiles,
  onOpenThread,
}: PrecisionComputerViewProps) {
  const [pickedMachineId, setPickedMachineId] = useState(initialMachineId ?? "");
  const machine = machines.find((m) => m.id === pickedMachineId) ?? machines[0] ?? null;
  const machineId = machine?.id ?? "";

  // Beside the list something is always open: what was last used on that computer
  const { split } = usePageFrame();
  const savedSections = useComputerSections(hubConnected);
  const [picked, setPicked] = useState<ComputerSection | null>(null);
  const section = picked ?? (split ? (savedSections[machineId] ?? "files") : null);
  const [goTo, setGoTo] = useState<{ path: string; typed?: boolean; seq: number } | null>(null);
  const [terminalId, setTerminalId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const openSection = useCallback(
    (next: ComputerSection) => {
      setPicked(next);
      setGoTo(null);
      setTerminalId(null);
      setCreateError(null);
      if (machineId) void saveComputerSection(machineId, next).catch(() => undefined);
    },
    [machineId],
  );
  const openPath = (path: string, typed = false) => {
    if (section !== "files") openSection("files");
    setGoTo((prev) => ({ path, typed, seq: (prev?.seq ?? 0) + 1 }));
  };
  const openTerminal = (id: string) => {
    openSection("terminals");
    setTerminalId(id);
  };
  const switchMachine = (id: string) => {
    if (id === machineId) return;
    setPickedMachineId(id);
    setPicked(null);
    setGoTo(null);
    setTerminalId(null);
    setCreateError(null);
  };

  const newTerminal = async (dirPath?: string) => {
    if (!machineId || creating) return;
    openSection("terminals");
    setCreating(true);
    try {
      const deviceId = getDeviceId();
      // The Hub may already have given this device control
      if (deviceId) await requestControl(machineId, deviceId).catch(() => undefined);
      const terminal = await createTerminal(
        machineId,
        normalizeTerminalLaunchCwd(dirPath),
        deviceId || undefined,
      );
      insertTerminalIntoHubSnapshotCache(terminal);
      useOdkUiStore.getState().requestFitOnOpen(terminal.id);
      void markTerminalThread(terminal.id).catch(() => undefined);
      setTerminalId(terminal.id);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : String(err));
    } finally {
      setCreating(false);
    }
  };

  const snapshot = useHubSnapshotCache();
  const bots = useHubBotsCache();
  const groups = useMemo(
    () =>
      groupComputerTerminals({ machineId, terminals: snapshot?.terminals ?? [], bots, threads }),
    [bots, machineId, snapshot?.terminals, threads],
  );
  const terminals = useMemo(
    () => [...groups.agents, ...groups.chats, ...groups.background],
    [groups],
  );
  const browsers = useMemo(
    () => machineBrowsers(snapshot?.agent_browsers, machineId),
    [machineId, snapshot?.agent_browsers],
  );
  const mcp = useQuery({
    queryKey: odkQueryKeys.mcpServers(machineId),
    queryFn: ({ signal }) => listMcpServers(machineId, false, signal),
    enabled: Boolean(machine?.online),
    staleTime: 30_000,
    retry: false,
  });
  const mcpCount = new Set(
    (mcp.data?.agents ?? []).flatMap((agent) => agent.servers.map((server) => server.name)),
  ).size;
  const liveStats = useLiveMachineStats();
  const stats =
    liveStats[machineId] ??
    snapshot?.machine_stats?.find((s) => s.machine_id === machineId)?.stats ??
    null;
  const agents = useMemo(
    () =>
      computerAgents({
        machineId,
        bots,
        isWorking: (id) => threadLiveActivityById?.get(id)?.state === "working",
      }),
    [bots, machineId, threadLiveActivityById],
  );

  const values: Record<LinkedSection, { value?: string; danger?: boolean }> = {
    files: {},
    terminals:
      groups.waiting > 0
        ? {
            value: isZh ? `${groups.waiting} 个等你回复` : `${groups.waiting} waiting`,
            danger: true,
          }
        : groups.total > 0
          ? { value: isZh ? `${groups.total} 个在运行` : `${groups.total} running` }
          : {},
    browser: browsers.some(browserNeedsPerson)
      ? { value: isZh ? "等你操作" : "Needs you", danger: true }
      : browsers.length > 0
        ? { value: isZh ? `${browsers.length} 个网页` : `${browsers.length} open` }
        : {},
    mcp: mcpCount > 0 ? { value: isZh ? `${mcpCount} 个` : String(mcpCount) } : {},
  };

  const machineFolders = folders.filter((folder) => folder.machineId === machineId);
  const q = query.trim().toLowerCase();
  const isPath = looksLikeRemotePathQuery(query);
  const foundFolders = machineFolders.filter((f) => f.path.toLowerCase().includes(q));
  const foundTerminals = terminals.filter((row) =>
    `${row.name} ${row.cwd}`.toLowerCase().includes(q),
  );

  const folderLinks = (items: readonly PinnedFolderItem[]) => (
    <ListLinks label={isZh ? "常用文件夹" : "Folders you use"}>
      {items.map((folder) => (
        <ListLink
          key={folder.id}
          testId={`computer-folder-${folder.label}`}
          icon={<Folder />}
          title={folder.label}
          hint={folder.path}
          // Two folders with the same name: the one above tells them apart
          value={
            items.some((other) => other !== folder && other.label === folder.label)
              ? folder.path.split("/").filter(Boolean).at(-2)
              : undefined
          }
          active={section === "files" && goTo?.path === folder.path}
          onOpen={() => openPath(folder.path)}
        />
      ))}
    </ListLinks>
  );

  const list = (
    <>
      <ListHeader
        testId="computer"
        title={
          <ListTitleMenu
            testId="computer-machine"
            label={isZh ? "切换电脑" : "Switch computer"}
            title={isZh ? "电脑" : "Computer"}
          >
            {machines.length > 1 ? (
              <MenuRadioGroup value={machineId} onValueChange={(id) => switchMachine(String(id))}>
                {machines.map((m) => (
                  <MenuRadioItem key={m.id} value={m.id} closeOnClick>
                    <span className="flex min-w-0 items-center gap-2">
                      <StatusDot tone={m.online ? "online" : "offline"} size="xs" />
                      <span className="min-w-0 truncate">{m.label}</span>
                      <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground">
                        {connectionLabel(m, isZh)}
                      </span>
                    </span>
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            ) : null}
          </ListTitleMenu>
        }
        search={
          machine
            ? {
                label: isZh ? "搜索终端、文件夹，或输入路径" : "Terminals, folders, or a path",
                query,
                onQueryChange: setQuery,
              }
            : undefined
        }
      >
        {machine ? (
          <ListHeaderAction
            label={isZh ? "新建终端" : "New terminal"}
            disabled={!machine.online || creating}
            data-testid="computer-new-terminal"
            onClick={() => void newTerminal()}
          >
            <Plus />
          </ListHeaderAction>
        ) : null}
      </ListHeader>
      <ListBody testId="computer-list">
        {!machine ? (
          <ListEmpty testId="computer-empty">
            {isZh ? "还没有连接电脑" : "No computer is connected yet"}
          </ListEmpty>
        ) : q ? (
          <>
            {isPath ? (
              <ListLinks label={isZh ? "路径" : "Path"}>
                <ListLink
                  testId="computer-open-path"
                  icon={<CornerDownLeft />}
                  title={isZh ? `打开 ${query.trim()}` : `Open ${query.trim()}`}
                  onOpen={() => openPath(query, true)}
                />
              </ListLinks>
            ) : null}
            {foundFolders.length > 0 ? (
              <>
                <ListSectionHeading label={isZh ? "文件夹" : "Folders"} />
                {folderLinks(foundFolders)}
              </>
            ) : null}
            {foundTerminals.length > 0 ? (
              <>
                <ListSectionHeading label={isZh ? "终端" : "Terminals"} />
                {foundTerminals.map((row) => (
                  <ListRow
                    key={row.terminal.id}
                    icon={<SquareTerminal />}
                    title={row.name}
                    meta={terminalMeta(row, isZh)}
                    active={terminalId === row.terminal.id}
                    onOpen={() => openTerminal(row.terminal.id)}
                  />
                ))}
              </>
            ) : null}
            {!isPath && foundFolders.length === 0 && foundTerminals.length === 0 ? (
              <ListEmpty testId="computer-no-match">
                {isZh
                  ? "没有找到。要打开某个文件，可以输入它的完整路径。"
                  : "Nothing found. To open a file, type its full path."}
              </ListEmpty>
            ) : null}
          </>
        ) : (
          <>
            <ListHost
              testId="computer-section-status"
              figures={agents.slice(0, 3).map(({ bot, working }) => (
                <AgentFigure
                  key={bot.id}
                  agent={bot}
                  pose={working && machine.online ? "working" : "idle"}
                />
              ))}
              title={machine.label}
              meta={[connectionLabel(machine, isZh), machine.online ? agentsLabel(agents, isZh) : null]
                .filter(Boolean)
                .join(" · ")}
              tone={machine.online ? "default" : "off"}
              meters={machine.online ? resourceMeters(stats, isZh) : undefined}
              active={section === "status"}
              onOpen={() => openSection("status")}
            />
            <ListLinks label={isZh ? "在这台电脑上" : "On this computer"}>
              {SECTIONS.map(({ id, zh, en, icon }) => (
                <ListLink
                  key={id}
                  testId={`computer-section-${id}`}
                  icon={icon}
                  title={isZh ? zh : en}
                  value={values[id].value}
                  tone={values[id].danger ? "danger" : "default"}
                  active={
                    section === id &&
                    !(id === "files" && machineFolders.some((f) => f.path === goTo?.path))
                  }
                  onOpen={() => openSection(id)}
                />
              ))}
            </ListLinks>
            {machineFolders.length > 0 ? (
              <>
                <ListSectionHeading label={isZh ? "常用文件夹" : "Folders you use"} />
                {folderLinks(machineFolders)}
              </>
            ) : null}
          </>
        )}
      </ListBody>
    </>
  );

  let detail: ReactNode = null;
  if (machine && section === "files") {
    detail = machine.online ? (
      renderFiles(machine.id, { goTo, onOpenTerminalHere: (dir) => void newTerminal(dir) })
    ) : (
      <OfflineDetail title={isZh ? "文件" : "Files"} machine={machine} isZh={isZh} />
    );
  } else if (machine && section === "terminals") {
    detail = (
      <ComputerTerminals
        machine={machine}
        groups={groups}
        openId={terminalId}
        onOpenIdChange={setTerminalId}
        creating={creating}
        createError={createError}
        isZh={isZh}
        onCreate={() => void newTerminal()}
        onOpenThread={onOpenThread}
      />
    );
  } else if (machine && section === "browser") {
    detail = (
      <ComputerBrowsers
        key={machine.id}
        machineId={machine.id}
        browsers={browsers}
        openers={terminals}
        isZh={isZh}
        onOpenThread={onOpenThread}
      />
    );
  } else if (machine && section === "mcp") {
    detail = (
      <PrecisionMcpServersView
        key={machine.id}
        isZh={isZh}
        machines={machines}
        machineId={machine.id}
      />
    );
  } else if (machine && section === "status") {
    detail = <ComputerStatus machine={machine} stats={stats} isZh={isZh} />;
  }

  return (
    <ListDetailPage
      label={isZh ? "电脑" : "Computer"}
      testId="precision-computer-view"
      list={list}
      detail={detail}
      placeholder={
        isZh ? "连接电脑后，在这里看它的内容" : "Connect a computer to see what is on it"
      }
      onCloseDetail={() => {
        setPicked(null);
        setGoTo(null);
        setTerminalId(null);
      }}
    />
  );
}

function OfflineDetail({
  title,
  machine,
  isZh,
}: {
  title: string;
  machine: FilesMachineOption;
  isZh: boolean;
}) {
  return (
    <>
      <DetailBar>
        <DetailTitle value={title} />
      </DetailBar>
      <DetailMessage>
        {isZh
          ? `${machine.label} 离线了，连上后就能看`
          : `${machine.label} is offline. Its files show once it is back.`}
      </DetailMessage>
    </>
  );
}
