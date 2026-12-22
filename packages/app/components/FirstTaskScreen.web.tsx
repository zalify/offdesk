// The first thing to ask an agent, between this computer becoming a Hub and the app
// itself: which agent, which folder, which task. Starting it opens the app on that
// conversation, with the phone panel beside it (ConnectPhonePanel).

import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowUp,
  Bot,
  Check,
  Download,
  Folder,
  FolderOpen,
  LogIn,
  PencilLine,
} from "lucide-react";
import {
  createTerminal,
  destroyTerminal,
  getDeviceId,
  listDirectory,
  listMachines,
  requestControl,
  terminalWsUrl,
} from "@/lib/api";
import type { TerminalInfo } from "@offdesk/shared";
import {
  FIRST_TASK_AGENTS,
  FIRST_TASK_SHOWN_TIP,
  FIRST_TASK_TIP,
  firstTaskOptions,
  markFirstRunTip,
  preferredAgent,
  recentProjectFolders,
  shortPath,
  shouldOfferFirstTask,
  startFirstTask,
  type FirstTaskAgent,
} from "@/lib/firstTask";
import { useI18n } from "@/lib/i18n";
import { useOdkUiStore } from "@/lib/odkUiStore";
import {
  finishPreferredNameQuestion,
  savePreferredName,
  useHubOnboarding,
} from "@/lib/preferredName";
import { odkQueryKeys } from "@/lib/queryClient";
import { useReloadBlocker } from "@/lib/reloadGuard";
import { useSetupText } from "@/lib/setupText";
import {
  listMachineAgents,
  listMachineSessions,
  refreshMachineAgents,
} from "@/lib/terminalBotsApi";
import { useDialogOpenInit } from "@/lib/useDialogOpenInit";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  NavRow,
  NoticeBanner,
  SelectableCard,
  Spinner,
  Textarea,
  Wordmark,
} from "@/components/odk-ui";
import { PrecisionTerminalSlot } from "./PrecisionTerminalSlot.web";
import { DesktopSetupFrame, SetupFrame } from "./SetupFrame.web";

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/**
 * Shows the first-task step before the app when the Hub says it hasn't been done, else the
 * app. `fresh`: setup just finished, so wait for that answer rather than flash the app.
 */
export function FirstTaskGate({
  fresh,
  name,
  children,
}: {
  fresh: boolean;
  /** What the person typed during setup. */
  name: string;
  children: ReactNode;
}) {
  const onboarding = useHubOnboarding(true);
  const [offered, setOffered] = useState(false);
  const [finished, setFinished] = useState(false);
  const offer = shouldOfferFirstTask(onboarding.data);

  // Kept once shown: installing an agent opens a terminal, and that is a session
  useEffect(() => {
    if (!offer) return;
    setOffered(true);
    void markFirstRunTip(FIRST_TASK_SHOWN_TIP).catch(() => {});
  }, [offer]);

  useEffect(() => {
    if (!name.trim()) return;
    void savePreferredName(name)
      .then(finishPreferredNameQuestion)
      .catch(() => {});
    // Once, with what was typed by the time setup finished
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (offered && !finished) {
    return (
      <DesktopSetupFrame>
        <FirstTaskScreen onDone={() => setFinished(true)} />
      </DesktopSetupFrame>
    );
  }
  if (!finished && (offer || (fresh && onboarding.isPending))) {
    return (
      <DesktopSetupFrame>
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <Spinner className="size-5" />
        </div>
      </DesktopSetupFrame>
    );
  }
  return <>{children}</>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 p-4">
      <h2 className="m-0 text-sm font-medium text-foreground">{title}</h2>
      {children}
    </section>
  );
}

function SelectedMark({ on }: { on: boolean }) {
  return (
    <Check
      className={on ? "size-4 shrink-0 text-brand" : "invisible size-4 shrink-0"}
      aria-hidden="true"
    />
  );
}

function FirstTaskScreen({ onDone }: { onDone: () => void }) {
  const tr = useSetupText();
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const options = useMemo(() => firstTaskOptions(isZh), [isZh]);
  // An interface update reloads the page by itself, which would cut off an install
  useReloadBlocker("first-task", true);

  const [pickedAgent, setPickedAgent] = useState<FirstTaskAgent | null>(null);
  const [pickedFolder, setPickedFolder] = useState<string | null>(null);
  const [task, setTask] = useState<string>(options[0].id);
  const [own, setOwn] = useState("");
  const [terminal, setTerminal] = useState<{
    agent: FirstTaskAgent;
    install: boolean;
  } | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const machines = useQuery({
    queryKey: odkQueryKeys.machines(),
    queryFn: listMachines,
    refetchInterval: (query) => (query.state.data?.length ? false : 2000),
  });
  const machine = machines.data?.[0];
  const machineId = machine?.id ?? "";
  const home = machine?.home_dir ?? "";

  const agents = useQuery({
    queryKey: ["offdesk", "machine-agents", machineId],
    enabled: Boolean(machineId),
    // The machine looks for agents right after it connects, and again while one installs
    queryFn: async ({ signal }) => {
      if (terminal?.install) await refreshMachineAgents(machineId).catch(() => {});
      return listMachineAgents(machineId, signal);
    },
    refetchInterval: (query) =>
      terminal?.install || !query.state.data?.length ? 2000 : false,
  });
  const sessions = useQuery({
    queryKey: odkQueryKeys.machineSessions(machineId),
    enabled: Boolean(machineId),
    queryFn: ({ signal }) => listMachineSessions(machineId, 90, signal),
  });

  const installed = agents.data ?? [];
  // A machine that just came online lists none until it has looked: give it a moment
  // before saying there are none
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!machineId) return;
    const timer = setTimeout(() => setWaited(true), 8000);
    return () => clearTimeout(timer);
  }, [machineId]);
  const looking = !machineId || agents.isPending || (installed.length === 0 && !waited);
  const recent = sessions.data ?? [];
  const isInstalled = (id: string) => installed.some((entry) => entry.agent === id);
  const agent =
    pickedAgent && isInstalled(pickedAgent)
      ? pickedAgent
      : preferredAgent(installed, recent);
  const agentLabel = FIRST_TASK_AGENTS.find((entry) => entry.id === agent)?.label ?? "";
  // Offdesk can't tell whether an agent is signed in; one never used here may not be
  const maybeSignedOut =
    agent !== null &&
    !sessions.isPending &&
    !recent.some((session) => session.agent === agent);

  const recentFolders = useMemo(
    () => recentProjectFolders(sessions.data ?? [], home),
    [sessions.data, home],
  );
  const folders =
    pickedFolder && !recentFolders.includes(pickedFolder)
      ? [pickedFolder, ...recentFolders]
      : recentFolders;
  const folder = pickedFolder ?? recentFolders[0] ?? null;

  const chosen = options.find((option) => option.id === task);
  const prompt = chosen ? chosen.prompt : own.trim();
  const ready = Boolean(agent && folder && prompt);

  const finish = async () => {
    // The step is over either way; a Hub that missed the mark only asks again
    await markFirstRunTip(FIRST_TASK_TIP).catch(() => {});
    onDone();
  };

  const start = async () => {
    if (!agent || !folder || !prompt || busy) return;
    setBusy(true);
    setError(null);
    try {
      const started = await startFirstTask({
        machineId,
        agent,
        cwd: folder,
        prompt,
        label: chosen?.label,
      });
      const ui = useOdkUiStore.getState();
      ui.setActiveNav("chat");
      ui.setStageOpen(false);
      ui.setActiveThreadId(started.terminal.id);
      ui.setSentTurn({ threadId: started.terminal.id, text: prompt });
      await finish();
    } catch (cause) {
      setError(errorText(cause));
      setBusy(false);
    }
  };

  const missing = !agent
    ? tr("Install an agent first", "请先安装一个智能体")
    : !folder
      ? tr("Choose a folder", "请选择一个文件夹")
      : !prompt
        ? tr("Write what you want done", "请写下要做的事")
        : null;

  return (
    <SetupFrame
      step={2}
      status={
        <span>
          {(looking ? tr("Looking for agents…", "正在查找智能体…") : missing) ??
            tr(
              `${agentLabel} will work in ${shortPath(folder ?? "", home)}`,
              `${agentLabel} 将在 ${shortPath(folder ?? "", home)} 中工作`,
            )}
        </span>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <Wordmark size={16} />
        <div className="flex flex-col gap-2">
          <div>
            <Badge variant="success">{tr("This Mac is ready", "这台 Mac 已就绪")}</Badge>
          </div>
          <h1 className="m-0 text-3xl font-semibold tracking-tight text-foreground">
            {tr("Give an agent its first task", "交给智能体第一件事")}
          </h1>
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            {tr(
              "It works on this Mac and asks when it needs you to decide. Next, connect your phone and answer from there.",
              "它在这台 Mac 上工作，需要你决定时会问你。下一步连接手机，在手机上就能回答。",
            )}
          </p>
        </div>
        <div className="mt-auto pt-2">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => void finish()}
            data-testid="first-task-skip"
          >
            {tr("Skip and look around", "跳过，先进去看看")}
          </Button>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-4" data-testid="first-task">
        <CardFrame>
          <CardPanel className="divide-y divide-border p-0">
            <Section title={tr("Agent", "智能体")}>
              {looking ? (
                <span role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Spinner className="size-3.5" />
                  {tr("Looking for agents on this Mac…", "正在查找这台 Mac 上的智能体…")}
                </span>
              ) : (
                <>
                  {installed.length === 0 ? (
                    <p className="m-0 text-sm leading-relaxed text-muted-foreground">
                      {tr(
                        "Offdesk puts agents to work. The agent itself is installed separately and uses your own account.",
                        "Offdesk 负责让智能体工作。智能体本身需要单独安装，并用你自己的账号登录。",
                      )}
                    </p>
                  ) : null}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {FIRST_TASK_AGENTS.map((entry) => {
                      if (isInstalled(entry.id)) {
                        return (
                          <SelectableCard
                            key={entry.id}
                            selected={agent === entry.id}
                            aria-pressed={agent === entry.id}
                            onClick={() => setPickedAgent(entry.id)}
                            data-testid={`first-task-agent-${entry.id}`}
                          >
                            <span className="flex min-w-0 items-center gap-2 text-sm">
                              <Bot className="size-4 shrink-0" aria-hidden="true" />
                              <span className="truncate font-medium">{entry.label}</span>
                            </span>
                            <SelectedMark on={agent === entry.id} />
                          </SelectableCard>
                        );
                      }
                      if (!entry.install) return null;
                      return (
                        <Button
                          key={entry.id}
                          variant="outline"
                          onClick={() => setTerminal({ agent: entry.id, install: true })}
                          data-testid={`first-task-install-${entry.id}`}
                        >
                          <Download aria-hidden="true" />
                          <span>{tr(`Install ${entry.label}`, `安装 ${entry.label}`)}</span>
                        </Button>
                      );
                    })}
                  </div>
                  {maybeSignedOut ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>
                        {tr(
                          `First time using ${agentLabel} on this Mac? Sign in first.`,
                          `第一次在这台 Mac 上使用 ${agentLabel}？请先登录。`,
                        )}
                      </span>
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => agent && setTerminal({ agent, install: false })}
                        data-testid="first-task-sign-in"
                      >
                        <LogIn aria-hidden="true" />
                        <span>{tr("Sign in", "登录")}</span>
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
            </Section>

            <Section title={tr("Folder it works in", "在哪个文件夹工作")}>
              {folders.length > 0 ? (
                <div className="flex flex-col gap-2">
                  {folders.map((path) => (
                    <SelectableCard
                      key={path}
                      selected={folder === path}
                      aria-pressed={folder === path}
                      onClick={() => setPickedFolder(path)}
                    >
                      <span className="flex min-w-0 items-center gap-2 text-sm">
                        <Folder className="size-4 shrink-0" aria-hidden="true" />
                        <span className="truncate">{shortPath(path, home)}</span>
                      </span>
                      <SelectedMark on={folder === path} />
                    </SelectableCard>
                  ))}
                </div>
              ) : null}
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!machineId}
                  onClick={() => setBrowsing(true)}
                  data-testid="first-task-browse"
                >
                  <FolderOpen aria-hidden="true" />
                  <span>
                    {folders.length > 0
                      ? tr("Choose another folder", "选择其他文件夹")
                      : tr("Choose a folder", "选择文件夹")}
                  </span>
                </Button>
              </div>
            </Section>

            <Section title={tr("What to do", "做什么")}>
              <div className="flex flex-col gap-2">
                {options.map((option, index) => (
                  <SelectableCard
                    key={option.id}
                    selected={task === option.id}
                    aria-pressed={task === option.id}
                    onClick={() => setTask(option.id)}
                    data-testid={`first-task-${option.id}`}
                  >
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="text-sm font-medium text-foreground">
                        {option.title}
                      </span>
                      <span className="text-xs text-muted-foreground">{option.hint}</span>
                    </span>
                    {index === 0 ? (
                      <Badge variant="brand" className="ml-auto shrink-0">
                        {tr("Recommended", "推荐")}
                      </Badge>
                    ) : null}
                    <SelectedMark on={task === option.id} />
                  </SelectableCard>
                ))}
                <SelectableCard
                  selected={task === "own"}
                  aria-pressed={task === "own"}
                  onClick={() => setTask("own")}
                  data-testid="first-task-own"
                >
                  <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <PencilLine className="size-4 shrink-0" aria-hidden="true" />
                    {tr("Write my own", "自己写")}
                  </span>
                  <SelectedMark on={task === "own"} />
                </SelectableCard>
                {task === "own" ? (
                  <Textarea
                    autoFocus
                    rows={3}
                    value={own}
                    onChange={(event) => setOwn(event.target.value)}
                    aria-label={tr("What to do", "做什么")}
                    placeholder={tr(
                      "For example: write a README for this project",
                      "例如：给这个项目写一份 README",
                    )}
                    data-testid="first-task-own-text"
                  />
                ) : null}
              </div>
            </Section>
          </CardPanel>
        </CardFrame>

        {error ? (
          <NoticeBanner
            tone="danger"
            icon={<AlertCircle className="size-[15px] text-danger" aria-hidden="true" />}
            title={tr("The task didn’t start", "任务未能开始")}
            description={error}
          />
        ) : null}

        <div className="flex items-center justify-end gap-3">
          {missing && !looking ? (
            <span className="text-xs text-muted-foreground">{missing}</span>
          ) : null}
          <Button
            variant="primary"
            disabled={!ready || busy}
            onClick={() => void start()}
            data-testid="first-task-start"
          >
            {busy ? <Spinner className="size-3.5" /> : <ArrowUp aria-hidden="true" />}
            <span>{busy ? tr("Starting…", "正在开始…") : tr("Start", "开始")}</span>
          </Button>
        </div>
      </div>

      {machine && terminal ? (
        <AgentTerminalDialog
          key={`${terminal.agent}:${terminal.install}`}
          machineId={machineId}
          home={home}
          agent={terminal.agent}
          install={terminal.install}
          installed={isInstalled(terminal.agent)}
          onClose={(done) => {
            if (done) setPickedAgent(terminal.agent);
            setTerminal(null);
          }}
        />
      ) : null}
      {machine ? (
        <FolderDialog
          open={browsing}
          machineId={machineId}
          home={home}
          onClose={() => setBrowsing(false)}
          onChoose={(path) => {
            setPickedFolder(path);
            setBrowsing(false);
          }}
        />
      ) : null}
    </SetupFrame>
  );
}

/** Installs an agent, or signs in to one, in a real terminal on this computer. */
function AgentTerminalDialog({
  machineId,
  home,
  agent,
  install,
  installed,
  onClose,
}: {
  machineId: string;
  home: string;
  agent: FirstTaskAgent;
  install: boolean;
  installed: boolean;
  onClose: (done: boolean) => void;
}) {
  const tr = useSetupText();
  const { locale } = useI18n();
  const entry = FIRST_TASK_AGENTS.find((item) => item.id === agent);
  const [terminal, setTerminal] = useState<TerminalInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let opened: string | null = null;
    const device = getDeviceId();
    const close = (id: string) =>
      void destroyTerminal(machineId, id, device).catch(() => {});
    void (async () => {
      await requestControl(machineId, device).catch(() => {});
      if (cancelled) return;
      const next = await createTerminal(
        machineId,
        home || "~",
        device,
        install ? entry?.install : entry?.signIn,
      );
      if (cancelled) {
        close(next.id);
        return;
      }
      opened = next.id;
      useOdkUiStore.getState().requestFitOnOpen(next.id);
      setTerminal(next);
    })().catch((cause: unknown) => {
      if (!cancelled) setError(errorText(cause));
    });
    // Only this step needs it: closing the dialog ends it
    return () => {
      cancelled = true;
      if (opened) close(opened);
    };
  }, [entry?.install, entry?.signIn, home, install, machineId]);

  const label = entry?.label ?? "";
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose(false);
      }}
      maxWidth="xl"
      data-testid="first-task-terminal"
    >
      <DialogHeader>
        <DialogTitle>
          {install ? tr(`Install ${label}`, `安装 ${label}`) : tr(`Sign in to ${label}`, `登录 ${label}`)}
        </DialogTitle>
        <DialogDescription>
          {install
            ? tr(
                "It installs, then opens and asks you to sign in with your own account. Click Done once you’re signed in.",
                "安装完成后会自动打开，并请你用自己的账号登录。登录成功后点「完成」。",
              )
            : tr(
                "Follow the steps below to sign in with your own account, then click Done.",
                "按下方提示用你自己的账号登录，然后点「完成」。",
              )}
        </DialogDescription>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-3">
        {error ? <NoticeBanner tone="danger" title={error} /> : null}
        <div className="h-[380px] overflow-hidden rounded-lg border border-border">
          {terminal ? (
            <PrecisionTerminalSlot
              machineId={machineId}
              terminalId={terminal.id}
              wsUrl={terminalWsUrl(machineId, terminal.id, getDeviceId())}
              cols={terminal.cols}
              rows={terminal.rows}
              cwd={terminal.cwd}
              isZh={locale === "zh-CN"}
              autoFocus
            />
          ) : (
            <div className="flex h-full items-center justify-center">
              {error ? null : <Spinner className="size-5" />}
            </div>
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={() => onClose(false)}>
          {tr("Cancel", "取消")}
        </Button>
        <Button
          variant="primary"
          disabled={!installed}
          onClick={() => onClose(true)}
          data-testid="first-task-terminal-done"
        >
          {installed ? tr("Done", "完成") : tr("Installing…", "正在安装…")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function FolderDialog({
  open,
  machineId,
  home,
  onClose,
  onChoose,
}: {
  open: boolean;
  machineId: string;
  home: string;
  onClose: () => void;
  onChoose: (path: string) => void;
}) {
  const tr = useSetupText();
  const [path, setPath] = useState(home || "/");
  useDialogOpenInit(open, "first-task-folder", () => setPath(home || "/"));

  const listing = useQuery({
    queryKey: odkQueryKeys.remoteFilesDir(machineId, path, false),
    enabled: open,
    queryFn: () => listDirectory(machineId, path),
  });
  const folders = (listing.data ?? []).filter((entry) => entry.is_dir);
  const parent = path === "/" ? null : path.replace(/\/[^/]+\/*$/, "") || "/";

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      data-testid="first-task-folders"
    >
      <DialogHeader>
        <DialogTitle>{tr("Choose a folder", "选择文件夹")}</DialogTitle>
        <DialogDescription className="break-all font-mono">
          {shortPath(path, home)}
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <div className="flex h-[320px] flex-col overflow-y-auto rounded-lg border border-border p-1">
          {parent ? (
            <NavRow
              leading={<ArrowUp className="size-4 text-muted-foreground" aria-hidden="true" />}
              onClick={() => setPath(parent)}
            >
              {tr("Up one level", "上一级")}
            </NavRow>
          ) : null}
          {listing.isPending ? (
            <div className="flex flex-1 items-center justify-center">
              <Spinner className="size-5" />
            </div>
          ) : listing.isError ? (
            <NoticeBanner
              tone="danger"
              className="m-1"
              title={tr("Couldn’t read this folder", "无法读取这个文件夹")}
              description={tr(
                "macOS may be asking on this Mac whether Offdesk can read it. Click Allow, then open the folder again.",
                "macOS 可能正在询问是否允许 Offdesk 读取。请点「允许」，然后重新打开这个文件夹。",
              )}
            />
          ) : folders.length === 0 ? (
            <p className="m-0 p-3 text-sm text-muted-foreground">
              {tr("No folders inside", "里面没有其他文件夹")}
            </p>
          ) : (
            folders.map((entry) => (
              <NavRow
                key={entry.path}
                leading={<Folder className="size-4 text-muted-foreground" aria-hidden="true" />}
                onClick={() => setPath(entry.path)}
              >
                <span className="truncate">{entry.name}</span>
              </NavRow>
            ))
          )}
        </div>
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {tr("Cancel", "取消")}
        </Button>
        <Button
          variant="primary"
          disabled={listing.isError || path === home}
          onClick={() => onChoose(path)}
          data-testid="first-task-choose-folder"
        >
          {tr("Use this folder", "使用这个文件夹")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
