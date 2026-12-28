import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, FolderPlus, Folder, GitBranch, Laptop, Sparkles, Terminal } from "lucide-react";
import type { LocalAgentTaskRecord } from "@offdesk/shared";
import {
  Button,
  ComposerChoice,
  ComposerFootChoice,
  ComposerChoiceMore,
  ComposerChoices,
  ComposerStart,
  DetailBar,
  DetailPane,
  ListAvatar,
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
  NameDialog,
  type DetailPlace,
} from "@/components/odk-ui";
import {
  agentStartEngine,
  newThreadComposerKey,
  readThreadComposerPrefs,
  startOptionsFromPrefs,
  type ThreadComposerPrefs,
} from "@/lib/composerEngineControls";
import { errorDetail } from "@/lib/api";
import {
  folderName,
  lastNewChatTool,
  newChatFolders,
  newChatTitle,
  newChatTools,
  type NewChatTool,
} from "@/lib/newChat";
import { useOdkUiStore } from "@/lib/odkUiStore";
import { listMachineAgents } from "@/lib/terminalBotsApi";
import { AgentFigure } from "./AgentFigure.web";
import { AgentPortrait } from "./AgentPortrait.web";
import { PrecisionChatComposer, type ChatQueuedPrompt } from "./PrecisionChatComposer.web";
import type { PrecisionAgentMember } from "./PrecisionDesktopShell.web";
import type { NewChatMachineOption } from "./PrecisionNewAgentDialog.web";

const NO_QUEUED_PROMPTS: readonly ChatQueuedPrompt[] = [];
/** The message being written, whoever it goes to. */
const NEW_CHAT_DRAFT_KEY = "new:chat";
/** Rows of who it can go to before 更多: two on a phone. */
const SHOWN_AGENTS = 8;

export type NewChatSessionMode = "pty" | "structured";

export interface NewChatStart {
  machineId: string;
  tool: NewChatTool;
  cwd: string;
  worktree: boolean;
  prompt: string;
  title?: string;
  model?: string;
  effort?: string;
  sessionMode?: NewChatSessionMode;
}

/**
 * 新对话: write, and it starts. It goes straight to a tool in the last folder, unless an Agent is
 * picked under the box; an Agent has its own tool and folder.
 */
export function PrecisionNewChatPage({
  place,
  agents,
  spaceId,
  spaceNameById,
  projectFolder,
  inProject,
  chats,
  machines,
  defaultMachineId,
  onStart,
  onStartWithAgent,
  isZh,
}: {
  /** Where the page stands; not needed `inProject`. */
  place?: DetailPlace;
  /**
   * On a project's page: only the box, with the project's AI employees to pick from (the first
   * of them picked). `spaceId` is the project's.
   */
  inProject?: { id: string; name: string };
  agents: readonly PrecisionAgentMember[];
  /** Its Agents come first. */
  spaceId: string | null;
  spaceNameById?: Readonly<Record<string, string>>;
  /** The folder of the project that is open: conversations start there unless another is picked. */
  projectFolder?: string | null;
  chats: readonly LocalAgentTaskRecord[];
  machines: readonly NewChatMachineOption[];
  defaultMachineId: string | null;
  onStart: (start: NewChatStart) => Promise<void>;
  onStartWithAgent: (
    agent: PrecisionAgentMember,
    options: ThreadComposerPrefs & { initialPrompt: string; title?: string },
  ) => Promise<void>;
  isZh: boolean;
}) {
  // A project keeps what was typed on its own page
  const DRAFT_KEY = inProject ? `new:project:${inProject.id}` : NEW_CHAT_DRAFT_KEY;
  const draft = useOdkUiStore((s) => s.composerDraftsByThread[DRAFT_KEY]) ?? "";
  const setDraft = useOdkUiStore((s) => s.setComposerDraft);
  const [agentId, setAgentId] = useState<string | null>(() =>
    inProject ? (agents.find((a) => (a.spaceId ?? null) === spaceId)?.id ?? null) : null,
  );
  const [allShown, setAllShown] = useState(false);
  const [pickedTool, setPickedTool] = useState<NewChatTool | null>(null);
  const [pickedMachine, setPickedMachine] = useState<string | null>(null);
  const [pickedFolder, setPickedFolder] = useState<string | null>(null);
  const [sessionMode, setSessionMode] = useState<NewChatSessionMode>("pty");
  const [worktree, setWorktree] = useState(false);
  const [namingFolder, setNamingFolder] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attachNotice, setAttachNotice] = useState<string | null>(null);

  const known = (id: string | null) => (machines.some((m) => m.id === id) ? id : null);
  const machineId = known(pickedMachine) ?? known(defaultMachineId) ?? machines[0]?.id ?? "";
  const { data: installed } = useQuery({
    queryKey: ["offdesk", "machine-agents", machineId],
    queryFn: ({ signal }) => listMachineAgents(machineId, signal),
    enabled: Boolean(machineId),
    staleTime: 120_000,
    retry: 1,
  });
  const agentChatIds = useMemo(
    () => new Set(agents.flatMap((a) => [a.terminalId, ...(a.sessionIds ?? [])])),
    [agents],
  );
  const lastTool = useMemo(() => lastNewChatTool(chats, agentChatIds), [agentChatIds, chats]);
  const folders = useMemo(() => {
    const used = newChatFolders(chats, machineId);
    const own = projectFolder?.trim();
    return own ? [own, ...used.filter((dir) => dir !== own)] : used;
  }, [chats, machineId, projectFolder]);
  const tools = newChatTools(installed);
  const tool =
    [pickedTool, lastTool].find((id) => tools.some((t) => t.id === id)) ?? tools[0].id;
  const cwd = pickedFolder ?? folders[0] ?? "~";

  const sortedAgents = useMemo(
    () => [
      ...agents.filter((a) => (a.spaceId ?? null) === spaceId),
      // On a project's page only its own are offered
      ...(inProject ? [] : agents.filter((a) => (a.spaceId ?? null) !== spaceId)),
    ],
    [agents, inProject, spaceId],
  );
  const agent = agents.find((a) => a.id === agentId) ?? null;
  const folds = !allShown && sortedAgents.length > SHOWN_AGENTS + 1;
  const shownAgents = folds ? sortedAgents.slice(0, SHOWN_AGENTS) : sortedAgents;
  const prefsKey = agent
    ? newThreadComposerKey(agent.id, agent.engine)
    : newThreadComposerKey("direct", tool);

  const pick = (id: string | null) => {
    setAgentId(id);
    // What went wrong was with who it went to before
    setError(null);
  };

  const start = async (to: PrecisionAgentMember | null, text: string): Promise<boolean> => {
    if (starting) return false;
    if (!to && !machineId) {
      setError(isZh ? "没有连接电脑" : "No computer is connected");
      return false;
    }
    setStarting(true);
    setError(null);
    // The words as typed, without the attachments' lines
    const title = newChatTitle(draft || text);
    try {
      if (to) {
        await onStartWithAgent(to, {
          initialPrompt: text,
          title,
          ...startOptionsFromPrefs(
            readThreadComposerPrefs(newThreadComposerKey(to.id, to.engine)),
          ),
        });
      } else {
        await onStart({
          machineId,
          tool,
          cwd,
          worktree: sessionMode === "pty" ? worktree : false,
          prompt: text,
          title,
          sessionMode,
          ...startOptionsFromPrefs(readThreadComposerPrefs(prefsKey)),
        });
      }
      // Starting takes a moment: keep what was typed meanwhile
      setDraft(DRAFT_KEY, (prev) => (prev === draft ? "" : prev));
      return true;
    } catch (err) {
      const detail = errorDetail(err);
      if (to) setDraft(DRAFT_KEY, (prev) => prev || draft);
      setError(isZh ? `没能开始：${detail}` : `Couldn't start: ${detail}`);
      return false;
    } finally {
      setStarting(false);
    }
  };

  const composer = (
          <PrecisionChatComposer
            newThread
            threadKey={`new:${agent?.machineId || machineId}`}
            prefsKey={prefsKey}
            machineId={agent?.machineId || machineId}
            displayRef={agent?.name ?? ""}
            placeholder={
              inProject
                ? isZh
                  ? "在这个项目里说点什么，或交代一件事…"
                  : "Say something in this project, or hand over a job…"
                : agent
                  ? isZh
                    ? `给${agent.name}发消息`
                    : `Message ${agent.name}`
                  : agents.length > 0
                  ? isZh
                    ? "直接说，不用选人"
                    : "Just say it, no need to pick anyone"
                  : isZh
                    ? "直接说"
                    : "Just say it"
            }
            isZh={isZh}
            agentBrand={agent ? agentStartEngine(agent.engine) : tool}
            agentActivity={{ busy: false, phase: "idle", sending: starting, sendError: error }}
            queuedPrompts={NO_QUEUED_PROMPTS}
            composerValue={draft}
            onComposerChange={(next) => {
              setDraft(DRAFT_KEY, next);
              setError(null);
            }}
            onSend={(text) => start(agent, text)}
            agents={agents}
            activeAgentId={agent?.id ?? null}
            currentSpaceId={spaceId}
            spaceNameById={spaceNameById}
            onDispatchToAgent={(to, body) => void start(to, body)}
            tools={
              agent
                ? undefined
                : { value: tool, options: tools, onChange: (id) => setPickedTool(id as NewChatTool) }
            }
            place={
              // Nothing to choose: no foot at all
              !(inProject && sortedAgents.length > 0) && agent ? null : (
              <>
              {inProject && sortedAgents.length > 0 ? (
                <WhoMenu
                  agents={sortedAgents}
                  agent={agent}
                  tool={tool}
                  onPick={pick}
                  isZh={isZh}
                />
              ) : null}
              {agent ? null : (
                <PlaceMenu
                  cwd={cwd}
                  folders={folders}
                  machines={machines}
                  machineId={machineId}
                  sessionMode={sessionMode}
                  worktree={worktree}
                  onFolder={setPickedFolder}
                  onOtherFolder={() => setNamingFolder(true)}
                  onMachine={(id) => {
                    setPickedMachine(id);
                    setPickedFolder(null);
                  }}
                  onSessionMode={setSessionMode}
                  onWorktree={setWorktree}
                  isZh={isZh}
                />
              )}
              </>
              )
            }
            attachNotice={attachNotice}
            onAttachNoticeChange={setAttachNotice}
            contentClassName={inProject ? "max-w-none" : undefined}
            dockClassName={
        inProject ? "px-2 pt-0 pb-0 sm:px-2 sm:pt-0 sm:pb-0" : "pt-0 sm:pt-0"
      }
            autoFocus={!inProject && place?.density === "dense"}
          />
  );
  const choices = (
    <>
        {sortedAgents.length > 0 ? (
          <ComposerChoices label={isZh ? "交给谁" : "Who gets it"}>
            <ComposerChoice
              testId="new-chat-to-direct"
              label={isZh ? "直接聊" : "Just chat"}
              picture={
                <ListAvatar>
                  <AgentFigure tool={tool} />
                </ListAvatar>
              }
              chosen={!agent}
              onChoose={() => pick(null)}
            />
            {shownAgents.map((item) => (
              <ComposerChoice
                key={item.id}
                testId={`new-chat-to-${item.id}`}
                label={item.name}
                picture={
                  <ListAvatar>
                    <AgentPortrait agent={item} />
                  </ListAvatar>
                }
                chosen={item.id === agent?.id}
                onChoose={() => pick(item.id)}
              />
            ))}
            {folds ? (
              <ComposerChoiceMore
                label={isZh ? "更多" : "More"}
                onMore={() => setAllShown(true)}
              />
            ) : null}
          </ComposerChoices>
        ) : null}
    </>
  );
  const folderDialog = (
      <NameDialog
        testId="new-chat-folder"
        title={isZh ? "其他文件夹" : "Another folder"}
        label={isZh ? "文件夹路径" : "Folder path"}
        placeholder="~/projects/shop"
        value={cwd === "~" ? "" : cwd}
        action={isZh ? "用这个" : "Use it"}
        open={namingFolder}
        onClose={() => setNamingFolder(false)}
        onSubmit={(path) => {
          setPickedFolder(path.trim() || null);
          setNamingFolder(false);
        }}
      />
  );

  if (inProject) {
    return (
      <div data-testid="project-composer" className="flex shrink-0 flex-col text-foreground">
        {composer}
        {folderDialog}
      </div>
    );
  }

  return (
    <div
      data-testid="precision-new-chat"
      className="flex h-full min-h-0 flex-col bg-surface text-foreground"
    >
      <DetailPane {...(place ?? { density: "dense" as const })}>
        <DetailBar>
          <span className="min-w-0 truncate text-[15px] font-semibold text-foreground">
            {isZh ? "新对话" : "New chat"}
          </span>
        </DetailBar>
      </DetailPane>
      <ComposerStart
        title={isZh ? "今天要做什么？" : "What should we work on?"}
        figure={
          <AgentFigure
            key={agent?.id ?? tool}
            agent={agent}
            tool={tool}
            className="rounded-t-[22px] rounded-b-none"
          />
        }
        composer={composer}
      >
        {choices}
      </ComposerStart>
      {folderDialog}
    </div>
  );
}

/** Who gets what is said on a project's page: one of its AI employees, or a tool directly. */
function WhoMenu({
  agents,
  agent,
  tool,
  onPick,
  isZh,
}: {
  agents: readonly PrecisionAgentMember[];
  agent: PrecisionAgentMember | null;
  tool: NewChatTool;
  onPick: (id: string | null) => void;
  isZh: boolean;
}) {
  const direct = isZh ? "直接聊" : "Just chat";
  return (
    <Menu>
      <MenuTrigger
        render={
          <ComposerFootChoice
            data-testid="project-composer-who"
            aria-label={isZh ? `交给谁：${agent?.name ?? direct}` : `Who gets it: ${agent?.name ?? direct}`}
            className="max-w-[150px]"
          />
        }
      >
        <ListAvatar size="line">
          {agent ? <AgentPortrait agent={agent} /> : <AgentFigure tool={tool} />}
        </ListAvatar>
        <span className="min-w-0 truncate font-medium text-foreground">{agent?.name ?? direct}</span>
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-[min(440px,60dvh)] w-[240px] max-w-[calc(100vw-1rem)]">
        <MenuGroup>
          <MenuGroupLabel>{isZh ? "交给谁" : "Who gets it"}</MenuGroupLabel>
          {agents.map((item) => (
            <MenuItem
              key={item.id}
              data-testid={`new-chat-to-${item.id}`}
              onClick={() => onPick(item.id)}
            >
              <ListAvatar size="line">
                <AgentPortrait agent={item} />
              </ListAvatar>
              <span className="min-w-0 flex-1 truncate">{item.name}</span>
              {item.id === agent?.id ? <Check aria-hidden="true" /> : null}
            </MenuItem>
          ))}
          <MenuItem data-testid="new-chat-to-direct" onClick={() => onPick(null)}>
            <ListAvatar size="line">
              <AgentFigure tool={tool} />
            </ListAvatar>
            <span className="min-w-0 flex-1 truncate">{direct}</span>
            {agent ? null : <Check aria-hidden="true" />}
          </MenuItem>
        </MenuGroup>
      </MenuPopup>
    </Menu>
  );
}

/** Where it runs: a folder, on which computer, and whether apart from what is there. */
function PlaceMenu({
  cwd,
  folders,
  machines,
  machineId,
  sessionMode,
  worktree,
  onFolder,
  onOtherFolder,
  onMachine,
  onSessionMode,
  onWorktree,
  isZh,
}: {
  cwd: string;
  folders: readonly string[];
  machines: readonly NewChatMachineOption[];
  machineId: string;
  sessionMode: NewChatSessionMode;
  worktree: boolean;
  onFolder: (cwd: string) => void;
  onOtherFolder: () => void;
  onMachine: (id: string) => void;
  onSessionMode: (mode: NewChatSessionMode) => void;
  onWorktree: (next: boolean) => void;
  isZh: boolean;
}) {
  const shown = folders.includes(cwd) ? folders : [cwd, ...folders];
  const Icon = sessionMode === "structured" ? Sparkles : worktree ? GitBranch : Folder;
  return (
    <Menu>
      <MenuTrigger
        render={
          <ComposerFootChoice
            data-testid="new-chat-place"
            aria-label={isZh ? `在哪做：${cwd}` : `Where: ${cwd}`}
            title={cwd}
            className="max-w-[160px]"
          />
        }
      >
        <Icon aria-hidden="true" />
        <span className="min-w-0 truncate font-medium text-foreground">{folderName(cwd, isZh)}</span>
      </MenuTrigger>
      <MenuPopup align="start" className="max-h-[min(440px,60dvh)] w-[280px] max-w-[calc(100vw-1rem)]">
        <MenuGroup>
          <MenuGroupLabel>{isZh ? "运行模式" : "Session mode"}</MenuGroupLabel>
          <MenuItem
            data-testid="new-chat-mode-structured"
            onClick={() => onSessionMode("structured")}
          >
            <Sparkles aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              {isZh ? "原生结构化模式（免终端，秒切模型）" : "Structured Native (no PTY)"}
            </span>
            {sessionMode === "structured" ? <Check aria-hidden="true" /> : null}
          </MenuItem>
          <MenuItem
            data-testid="new-chat-mode-pty"
            onClick={() => onSessionMode("pty")}
          >
            <Terminal aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              {isZh ? "终端 PTY 模式" : "Terminal PTY"}
            </span>
            {sessionMode === "pty" ? <Check aria-hidden="true" /> : null}
          </MenuItem>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>{isZh ? "文件夹" : "Folder"}</MenuGroupLabel>
          {shown.map((path) => (
            <MenuItem key={path} title={path} onClick={() => onFolder(path)}>
              <Folder aria-hidden="true" />
              <span className="shrink-0">{folderName(path, isZh)}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{path}</span>
              {path === cwd ? <Check aria-hidden="true" /> : null}
            </MenuItem>
          ))}
          <MenuItem data-testid="new-chat-other-folder" onClick={onOtherFolder}>
            <FolderPlus aria-hidden="true" />
            {isZh ? "其他文件夹…" : "Another folder…"}
          </MenuItem>
        </MenuGroup>
        {machines.length > 1 ? (
          <>
            <MenuSeparator />
            <MenuGroup>
              <MenuGroupLabel>{isZh ? "电脑" : "Computer"}</MenuGroupLabel>
              {machines.map((m) => (
                <MenuItem
                  key={m.id}
                  disabled={!m.online}
                  data-testid={`new-chat-machine-${m.id}`}
                  onClick={() => onMachine(m.id)}
                >
                  <Laptop aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{m.name}</span>
                  {m.id === machineId ? (
                    <Check aria-hidden="true" />
                  ) : m.online ? null : (
                    <span className="text-xs text-muted-foreground">{isZh ? "离线" : "Offline"}</span>
                  )}
                </MenuItem>
              ))}
            </MenuGroup>
          </>
        ) : null}
        {sessionMode === "pty" ? (
          <>
            <MenuSeparator />
            <MenuCheckboxItem
              checked={worktree}
              onCheckedChange={onWorktree}
              data-testid="new-chat-worktree"
            >
              {isZh ? "单独开一份代码来改" : "Work in a separate copy"}
            </MenuCheckboxItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
