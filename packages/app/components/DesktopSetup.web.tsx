// The desktop app's first run, and the machine that stays on.
//
// One question — is this the machine that stays on? — and two answers. "Yes"
// runs the bundled hub install and lands on the code the phone scans; "no"
// is the client the app has always been. The Tauri side is role.rs; the
// typed calls are lib/desktopHub.ts.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import * as QRCode from "qrcode";
import {
  AlertCircle,
  Check,
  Circle,
  Copy,
  ExternalLink,
  Laptop,
  Loader2,
  Server,
  ShieldCheck,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { useReloadBlocker } from "@/lib/reloadGuard";
import { useSetupText } from "@/lib/setupText";
import { useHubPhoneLink, usePairedPhone } from "@/lib/hubPhone";
import { MAX_PREFERRED_NAME } from "@/lib/preferredName";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Input,
  CardFrame,
  CardFrameDescription,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  NoticeBanner,
  NoticeBannerAction,
  SegmentedControl,
  SegmentedControlItem,
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
  Separator,
  Spinner,
  StatusDot,
  UnstyledAction,
  Wordmark,
} from "@/components/odk-ui";
import { useAuth } from "@/lib/auth";
import {
  hubAddressOptions,
  desktopRole,
  hubInstall,
  hubIsReady,
  hubLink,
  hubPortCheck,
  firstRunError,
  hubStatus,
  isRefusedByShell,
  setDesktopRole,
  tokenFromLink,
  type DesktopRole,
  type FirstRunError,
  type HubLink,
  type HubPortCheck,
  type HubStatus,
} from "@/lib/desktopHub";
import {
  portFailure,
  setupDiagnostics,
  setupFailure,
  setupProgress,
  SETUP_STEP_COUNT,
} from "@/lib/hubSetup";
import { detectOS } from "@/lib/platform";
import { openExternalUrl } from "@/lib/openExternalUrl";
import { getServerUrl, setServerUrl } from "@/lib/serverUrl";
import { isSecureConnection } from "@/lib/secureTransport";
import LoginScreen from "../app/login";
import { QrImage } from "./QrImage";
import { SecurePairingPanel } from "./SecureConnectionPanel";
import { GetPhoneApp } from "./ConnectPhonePanel.web";
import { FirstTaskGate } from "./FirstTaskScreen.web";
import { DesktopSetupFrame, SetupFrame, StepIcon } from "./SetupFrame.web";

const SETUP_HELP_URL =
  "https://github.com/zalify/offdesk/blob/main/docs/setup-lan.md";

async function copyText(text: string) {
  try {
    const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
    await writeText(text);
  } catch {
    await navigator.clipboard.writeText(text);
  }
}

// ── The gate ──────────────────────────────────────────────────────

/**
 * Wraps the desktop app's whole tree. Decides, from the stored role and the
 * hub's state on this machine, whether to show the first-run question, the
 * install, the code for the phone, the sign-in, or the app itself.
 */
export function DesktopGate({ children }: { children: ReactNode }) {
  const tr = useSetupText();
  const { isLoading, isAuthenticated, login, loginWithToken, logout } =
    useAuth();
  // undefined: not read yet. null: never answered.
  const [role, setRole] = useState<DesktopRole | null | undefined>(undefined);
  const [status, setStatus] = useState<HubStatus | null>(null);
  const [link, setLink] = useState<HubLink | null>(null);
  const [settingUp, setSettingUp] = useState(false);
  const [reconnectAfterSetup, setReconnectAfterSetup] = useState(false);
  const [statusError, setStatusError] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [reconnectExpired, setReconnectExpired] = useState(false);
  // Setup just finished here, and its link is signing this app in
  const [signingIn, setSigningIn] = useState(false);
  const [fresh, setFresh] = useState(false);
  const [name, setName] = useState("");
  const windows = detectOS() === "windows";

  useEffect(() => {
    setReconnectExpired(false);
    if (!isLoading) return;
    const timer = setTimeout(() => setReconnectExpired(true), 10_000);
    return () => clearTimeout(timer);
  }, [isLoading, recovering]);

  useEffect(() => {
    desktopRole()
      .then((stored) => {
        if (stored) {
          setRole(stored);
          return;
        }
        if (getServerUrl()) {
          setRole("client");
          void setDesktopRole("client").catch(() => {});
          return;
        }
        if (windows) {
          setRole("client");
          return;
        }
        setRole(null);
      })
      .catch(() => setRole(null));
  }, [windows]);

  useEffect(() => {
    if (role !== "hub") return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const next = await hubStatus();
        if (!cancelled) {
          setStatus(next);
          setStatusError(false);
        }
      } catch {
        if (!cancelled) setStatusError(true);
      } finally {
        if (!cancelled) timer = setTimeout(() => void refresh(), 2000);
      }
    };
    void refresh();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [role]);

  // A Hub that doesn't answer leaves the phone screen, which can sign in too
  useEffect(() => {
    if (!signingIn) return;
    if (isAuthenticated) {
      setSigningIn(false);
      return;
    }
    const timer = setTimeout(() => setSigningIn(false), 15_000);
    return () => clearTimeout(timer);
  }, [signingIn, isAuthenticated]);

  const pick = useCallback(async (picked: DesktopRole) => {
    try {
      await setDesktopRole(picked);
    } catch (error) {
      // A shell that won't store the answer can still connect this Mac to a
      // Hub: nothing after this needs the shell, and a saved Hub address
      // makes it a client again on the next launch. Becoming the Hub needs
      // the shell for every step after this one, so that stops here.
      if (picked !== "client" || !isRefusedByShell(error)) throw error;
    }
    setStatus(null);
    setSettingUp(picked === "hub");
    setReconnectAfterSetup(false);
    setRole(picked);
  }, []);

  const openTerminal = useCallback(
    async (current: HubLink) => {
      const token = tokenFromLink(current.link);
      if (token) {
        await loginWithToken(current.local_url ?? current.url, token);
        return;
      }
      setServerUrl(current.local_url ?? current.url);
      await login();
    },
    [login, loginWithToken],
  );

  const reconnectLocalHub = async () => {
    if (isSecureConnection()) return;
    setRecovering(true);
    setRecoveryError(null);
    try {
      const local = await hubLink();
      if (!isSecureConnection()) await openTerminal(local);
    } catch (error) {
      setRecoveryError(String(error));
    } finally {
      setRecovering(false);
    }
  };

  if (isSecureConnection() && !isLoading) {
    return isAuthenticated ? (
      <>{children}</>
    ) : (
      <DesktopSetupFrame>
        <LoginScreen />
      </DesktopSetupFrame>
    );
  }
  if (role === undefined) {
    return (
      <DesktopSetupFrame>
        <LoadingScreen />
      </DesktopSetupFrame>
    );
  }
  if (role === null) {
    return (
      <DesktopSetupFrame>
        <FirstRun onPick={pick} />
      </DesktopSetupFrame>
    );
  }

  if (role === "hub") {
    if (!status) {
      return (
        <DesktopSetupFrame>
          <Screen>
            <Spinner className="size-5" />
            <p className="m-0 text-sm text-muted-foreground">
              {statusError
                ? tr("Could not check this Mac. Retrying…", "无法检查这台 Mac，正在重试…")
                : tr("Checking this Mac…", "正在检查这台 Mac…")}
            </p>
            <Button variant="outline" onClick={() => void pick("client")}>
              {tr("Connect to another Hub", "连接其他 Hub")}
            </Button>
          </Screen>
        </DesktopSetupFrame>
      );
    }
    if (!settingUp && isAuthenticated) {
      return (
        <FirstTaskGate fresh={fresh} name={name}>
          {children}
        </FirstTaskGate>
      );
    }
    if (signingIn) {
      return (
        <DesktopSetupFrame>
          <LoadingScreen />
        </DesktopSetupFrame>
      );
    }
    if (
      !settingUp &&
      status.hub_installed &&
      status.node_installed &&
      isLoading
    ) {
      return (
        <DesktopSetupFrame>
          <Screen>
            <div
              role="status"
              className="flex flex-col items-center gap-3 text-center"
            >
              {!reconnectExpired ? <Spinner className="size-5" /> : null}
              <p className="m-0 text-sm font-medium text-foreground">
                {reconnectExpired
                  ? tr("Could not reconnect to your saved Hub address.", "无法连接到保存的 Hub 地址。")
                  : tr("Reconnecting to your Hub…", "正在重新连接 Hub…")}
              </p>
            </div>
            {!isSecureConnection() ? (
              <div className="flex flex-col items-center gap-3 text-center">
                <p className="m-0 max-w-md text-xs leading-relaxed text-muted-foreground">
                  {tr("This Mac’s network address may have changed. Reconnect using its local Hub to keep working.", "这台 Mac 的网络地址可能变了。通过本机 Hub 重新连接即可继续使用。")}
                </p>
                <Button
                  variant="primary"
                  disabled={recovering || !status.listening}
                  onClick={() => void reconnectLocalHub()}
                >
                  {recovering ? tr("Connecting…", "正在连接…") : tr("Reconnect to this Mac", "重新连接这台 Mac")}
                </Button>
              </div>
            ) : null}
            {recoveryError ? (
              <Alert variant="error" className="max-w-md">
                <AlertCircle aria-hidden="true" />
                <AlertDescription>{recoveryError}</AlertDescription>
              </Alert>
            ) : null}
            <Button
              variant="outline"
              disabled={recovering}
              onClick={() => {
                setReconnectAfterSetup(true);
                setSettingUp(true);
              }}
            >
              {tr("Check this Mac’s setup", "检查这台 Mac 的设置")}
            </Button>
          </Screen>
        </DesktopSetupFrame>
      );
    }
    if (settingUp || !hubIsReady(status)) {
      return (
        <DesktopSetupFrame>
          <HubSetup
            steps
            name={name}
            onName={setName}
            status={status}
            onStart={() => setSettingUp(true)}
            onReady={(ready, verified) => {
              setLink(ready);
              setSettingUp(false);
              setStatus(verified);
              if (reconnectAfterSetup) {
                setReconnectAfterSetup(false);
                void reconnectLocalHub();
              } else if (!isAuthenticated && tokenFromLink(ready.link)) {
                setFresh(true);
                setSigningIn(true);
                openTerminal(ready).catch(() => setSigningIn(false));
              }
            }}
            onGiveUp={() => void pick("client")}
          />
        </DesktopSetupFrame>
      );
    }
    if (isLoading) {
      return (
        <DesktopSetupFrame>
          <LoadingScreen />
        </DesktopSetupFrame>
      );
    }
    if (!isAuthenticated) {
      return (
        <DesktopSetupFrame>
          <HubReadyScreen initial={link} onOpen={openTerminal} />
        </DesktopSetupFrame>
      );
    }
    return <>{children}</>;
  }

  if (isLoading) {
    if (!reconnectExpired) {
      return (
        <DesktopSetupFrame>
          <LoadingScreen />
        </DesktopSetupFrame>
      );
    }
    const hubUrl = getServerUrl();
    return (
      <DesktopSetupFrame>
        <Screen>
          <div role="status" className="text-center">
            <p className="m-0 text-sm font-medium text-foreground">
              {tr(
                `Could not reach your Hub${hubUrl ? ` at ${hubUrl}` : ""}. Still trying…`,
                `无法连接 Hub${hubUrl ? `（${hubUrl}）` : ""}，正在重试…`,
              )}
            </p>
          </div>
          {!isSecureConnection() ? (
            <div className="flex flex-col items-center gap-3 text-center">
              <p className="m-0 max-w-md text-xs leading-relaxed text-muted-foreground">
                {tr("If its address changed, connect again with the new one. You will need to sign in again.", "如果地址变了，请用新地址重新连接，届时需要重新登录。")}
              </p>
              <Button
                variant="outline"
                onClick={() => void logout()}
                data-testid="hub-unreachable-change"
              >
                {tr("Connect to a different Hub", "连接其他 Hub")}
              </Button>
            </div>
          ) : null}
        </Screen>
      </DesktopSetupFrame>
    );
  }
  if (!isAuthenticated) {
    return (
      <DesktopSetupFrame>
        <LoginScreen
          onBecomeHub={windows ? undefined : () => void pick("hub")}
          onBackToSetup={windows ? undefined : () => setRole(null)}
        />
      </DesktopSetupFrame>
    );
  }
  return <>{children}</>;
}

function LoadingScreen() {
  return (
    <Screen>
      <Spinner className="size-5" />
    </Screen>
  );
}

// ── First run ─────────────────────────────────────────────────────

function FirstRun({
  onPick,
}: {
  onPick: (role: DesktopRole) => Promise<void>;
}) {
  const tr = useSetupText();
  const [busy, setBusy] = useState<DesktopRole | null>(null);
  const [error, setError] = useState<FirstRunError | null>(null);

  const choose = useCallback(
    (role: DesktopRole) => {
      setBusy(role);
      setError(null);
      onPick(role).catch((e: unknown) => {
        setError(firstRunError(e, tr));
        setBusy(null);
      });
    },
    [onPick, tr],
  );

  useEffect(() => {
    if (busy) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "1") choose("hub");
      if (event.key === "2") choose("client");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, choose]);

  return (
    <SetupFrame
      step={0}
      stacked
      status={
        <>
          <span>{tr("Not set up yet", "尚未设置")}</span>
          <span className="flex-1" />
          <span className="font-mono text-foreground">{tr("Press 1 or 2", "按 1 或 2 选择")}</span>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <Wordmark size={16} />
        <div className="flex flex-col gap-2">
          <div>
            <Badge variant="secondary">{tr("First run", "首次使用")}</Badge>
          </div>
          <h1 className="m-0 text-3xl font-semibold tracking-tight text-foreground">
            {tr("Is this Mac a Hub or a Client?", "这台 Mac 用作 Hub 还是 Client？")}
          </h1>
          <p className="m-0 max-w-[62ch] text-sm leading-relaxed text-muted-foreground">
            {tr("Your agents run on a Hub and keep working while you’re away. Clients, like your phone or a laptop, connect to the Hub to see and steer them. Same app either way.", "智能体在 Hub 上运行，你离开后也会继续工作。手机、笔记本等 Client 连接到 Hub，用来查看和指挥智能体。两种用法是同一个 App。")}
          </p>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <RoleCard
            choice={1}
            recommended
            icon={<Server className="size-4 text-muted-foreground" aria-hidden="true" />}
            title="Hub"
            tagline={tr("Agents run on this Mac.", "智能体在这台 Mac 上运行。")}
            facts={[
              { label: tr("Your agents", "你的智能体"), value: tr("Run here and keep working when you walk away", "在这里运行，你离开后继续工作") },
              { label: tr("In the background", "后台运行"), value: tr("The Hub, started at login. No account, no cloud", "Hub，登录后自动启动。不需要账号，不经过云端") },
              { label: tr("Best for", "适合"), value: tr("A Mac that stays on: a Mac mini or a desktop", "一直开着的 Mac，例如 Mac mini 或台式机") },
            ]}
            action={
              <Button
                variant="primary"
                className="w-full"
                onClick={() => choose("hub")}
                disabled={busy !== null}
                data-testid="first-run-hub"
              >
                {busy === "hub" ? tr("One moment…", "请稍候…") : tr("Make this Mac the Hub", "把这台 Mac 设为 Hub")}
              </Button>
            }
          />

          <RoleCard
            choice={2}
            icon={<Laptop className="size-4 text-muted-foreground" aria-hidden="true" />}
            title="Client"
            tagline={tr("Agents run on a Hub you already have.", "智能体在你已有的 Hub 上运行。")}
            facts={[
              { label: tr("Your agents", "你的智能体"), value: tr("Run on your Hub: another Mac, a server or a NAS", "在你的 Hub 上运行：另一台 Mac、服务器或 NAS") },
              { label: tr("In the background", "后台运行"), value: tr("Nothing. This Mac can sleep", "无。这台 Mac 可以休眠") },
              { label: tr("You need", "你需要"), value: tr("The Hub’s sign-in link, pairing link or address", "Hub 的登录链接、配对链接或地址") },
            ]}
            action={
              <Button
                variant="outline"
                className="w-full"
                onClick={() => choose("client")}
                disabled={busy !== null}
                data-testid="first-run-client"
              >
                {tr("Connect to a Hub", "连接到 Hub")}
              </Button>
            }
          />
        </div>

        {error ? (
          <NoticeBanner
            tone="danger"
            icon={<AlertCircle className="size-[15px] text-danger" aria-hidden="true" />}
            title={error.title}
            description={
              error.details ? (
                <>
                  {error.help}
                  <span
                    className="mt-1.5 block select-all break-all font-mono text-[11px]"
                    data-testid="first-run-error-details"
                  >
                    {error.details}
                  </span>
                </>
              ) : undefined
            }
            actions={
              error.details ? (
                <NoticeBannerAction
                  actionKey="desktop-first-run:copy-error-details"
                  icon={<Copy aria-hidden="true" />}
                  onAction={() => navigator.clipboard.writeText(error.details ?? "")}
                >
                  {tr("Copy details", "复制详情")}
                </NoticeBannerAction>
              ) : undefined
            }
            data-testid="first-run-error"
          />
        ) : null}

        <div className="flex flex-wrap items-start justify-between gap-3 pt-1 text-xs text-muted-foreground">
          <span className="min-w-[220px] flex-1">
            {tr("Not sure? Pick Hub if this Mac is on when you’re away. A laptop you close at night is usually a Client.", "不确定？如果你离开时这台 Mac 仍然开着，选 Hub。晚上会合上的笔记本通常选 Client。")}
          </span>
          <span>{tr("You can change this later in Settings", "以后可以在设置中更改")}</span>
        </div>
      </div>
    </SetupFrame>
  );
}

function RoleCard({
  choice,
  recommended = false,
  icon,
  title,
  tagline,
  facts,
  action,
}: {
  choice: number;
  recommended?: boolean;
  icon: ReactNode;
  title: string;
  tagline: string;
  facts: { label: string; value: string }[];
  action: ReactNode;
}) {
  const tr = useSetupText();
  return (
    <CardFrame className="h-full" data-testid={`role-card-${title.toLowerCase()}`}>
      <CardFrameHeader className="flex-row items-center justify-between gap-2">
        <CardFrameTitle className="flex items-center gap-2 text-lg">
          {icon}
          <span>{title}</span>
        </CardFrameTitle>
        <div className="flex items-center gap-1.5">
          {recommended ? <Badge variant="brand">{tr("Recommended", "推荐")}</Badge> : null}
          <Badge variant="outline" className="font-mono">
            {choice}
          </Badge>
        </div>
      </CardFrameHeader>
      <CardPanel className="flex flex-1 flex-col gap-4">
        <p className="m-0 text-sm font-medium text-foreground">{tagline}</p>
        <dl className="m-0 flex flex-col gap-3">
          {facts.map((fact) => (
            <div key={fact.label} className="flex flex-col gap-0.5">
              <dt className="text-xs text-muted-foreground">{fact.label}</dt>
              <dd className="m-0 text-sm leading-snug text-foreground">{fact.value}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-auto pt-1">{action}</div>
      </CardPanel>
    </CardFrame>
  );
}

// ── Becoming the hub ──────────────────────────────────────────────

export function HubSetup({
  status,
  onReady,
  onGiveUp,
  onStart,
  steps: framed = false,
  name,
  onName,
}: {
  status: HubStatus;
  onStart?: () => void;
  onReady: (link: HubLink, status: HubStatus) => void;
  onGiveUp: () => void;
  steps?: boolean;
  /** First run: ask what agents should call the person while they wait. */
  name?: string;
  onName?: (name: string) => void;
}) {
  const tr = useSetupText();
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<HubPortCheck | null>(null);
  const [port, setPort] = useState<number | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState<HubStatus | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [copied, setCopied] = useState(false);
  // Setup finished while the name was being typed: wait for the person to go on
  const typing = useRef(false);
  const [held, setHeld] = useState<{ link: HubLink; status: HubStatus } | null>(null);
  const latest = progress ?? status;

  useEffect(() => {
    if (!status.supported) {
      setError(
        tr("The Hub runs on macOS and Linux. On this machine the app is a client.", "Hub 支持 macOS 和 Linux。在这台电脑上，App 只能作为 Client 使用。"),
      );
      return;
    }
    let cancelled = false;
    onStart?.();
    setError(null);
    setConflict(null);
    setSeconds(0);
    const prepare = async () => {
      const current = await hubStatus();
      if (cancelled) return;
      setProgress(current);
      const ready = hubIsReady(current);
      if (!ready && port === undefined) {
        const check = await hubPortCheck();
        if (cancelled) return;
        if (check?.conflict) {
          setConflict(check);
          return;
        }
      }
      const nextLink = ready
        ? await hubLink()
        : await hubInstall(undefined, port);
      const deadline = Date.now() + 30000;
      do {
        if (cancelled) return;
        const next = await hubStatus();
        if (cancelled) return;
        setProgress(next);
        if (hubIsReady(next)) {
          if (typing.current) setHeld({ link: nextLink, status: next });
          else onReady(nextLink, next);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      } while (Date.now() < deadline);
      throw new Error(
        tr("Setup has not finished. Keep this Mac online and try again. Your existing data is kept.", "设置尚未完成。请保持这台 Mac 联网后重试，现有数据不受影响。"),
      );
    };
    void prepare().catch((e: unknown) => {
      if (!cancelled) setError(String(e));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, status.supported]);

  const failure = conflict
    ? portFailure(conflict, tr)
    : error
      ? setupFailure(error, latest, tr)
      : null;

  useEffect(() => {
    if (failure || held) return;
    const timer = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [failure === null, held === null, attempt]);

  const retry = (nextPort?: number) => {
    if (nextPort !== undefined) setPort(nextPort);
    setCopied(false);
    setAttempt((n) => n + 1);
  };

  const copyDiagnostics = async () => {
    if (!failure) return;
    const version = await import("@tauri-apps/api/app")
      .then(({ getVersion }) => getVersion())
      .catch(() => null);
    await copyText(setupDiagnostics(latest, failure, version));
    setCopied(true);
  };

  const done = conflict ? [false, false, false, false] : setupProgress(latest);
  // An interface update reloads the page by itself: not halfway through this
  useReloadBlocker("hub-setup", !failure);
  const active = failure ? failure.step : done.indexOf(false);
  const current = active < 0 ? SETUP_STEP_COUNT : active + 1;
  const rows = [
    {
      title: tr("Start your Hub", "启动 Hub"),
      meta: "offdesk-hub",
      sub: tr("Starts at login and restarts if it stops.", "登录后自动启动，意外停止时自动重启。"),
    },
    {
      title: tr("Connect this Mac to your Hub", "把这台 Mac 连接到 Hub"),
      sub: tr("Runs in the background too, so agents can work on this Mac right away.", "同样在后台运行，智能体可以马上在这台 Mac 上工作。"),
    },
    {
      title: tr("Wait for this Mac to come online", "等待这台 Mac 上线"),
      sub: tr("Checks the live connection, so your phone can reach this Mac.", "检查实时连接，确保手机能连到这台 Mac。"),
    },
    {
      title: tr("Check what agents need", "检查智能体的运行环境"),
      meta: "tmux",
      sub: tr("Agents run inside tmux, so this checks that it works here.", "智能体在 tmux 中运行，这一步确认它在本机可用。"),
    },
  ];

  return (
    <SetupFrame
      step={framed ? 1 : undefined}
      failed={failure !== null}
      status={
        failure ? (
          <>
            <span className="font-medium text-destructive-foreground">
              {tr("Setup stopped", "设置已停止")}
            </span>
            <span>
              {tr(
                `Step ${failure.step + 1} of ${SETUP_STEP_COUNT}`,
                `第 ${failure.step + 1} 步，共 ${SETUP_STEP_COUNT} 步`,
              )}
            </span>
          </>
        ) : (
          <>
            <span className="font-medium text-foreground">
              {held ? tr("Ready", "已就绪") : tr("Setting up", "正在设置")}
            </span>
            <span>
              {tr(
                `Step ${current} of ${SETUP_STEP_COUNT}`,
                `第 ${current} 步，共 ${SETUP_STEP_COUNT} 步`,
              )}
            </span>
          </>
        )
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <Wordmark size={16} />
        <div className="flex flex-col gap-2">
          <div>
            <Badge variant={failure ? "error" : "secondary"}>
              {failure
                ? failure.eyebrow
                : held
                  ? tr("Hub ready", "Hub 已就绪")
                  : tr("Setting up the Hub", "正在设置 Hub")}
            </Badge>
          </div>
          <h1 className="m-0 text-3xl font-semibold tracking-tight text-foreground">
            {failure
              ? tr("Let’s finish setting up this Mac", "继续完成这台 Mac 的设置")
              : held
                ? tr("This Mac is ready", "这台 Mac 已就绪")
                : tr("Getting this Mac ready…", "正在准备这台 Mac…")}
          </h1>
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            {!failure
              ? held
                ? tr("Next, give an agent its first task.", "接下来，交给智能体第一件事。")
                : tr("Takes about a minute. You can leave this window open.", "大约需要一分钟，保持窗口打开即可。")
              : failure.step === 0
                ? tr("One step needs a hand. Nothing else on this Mac has changed.", "有一步需要你处理。这台 Mac 上的其他内容没有改动。")
                : tr("One step needs a hand. Everything before it is done and stays done.", "有一步需要你处理。前面的步骤已经完成并保留。")}
          </p>
        </div>

        {failure ? (
          <div className="mt-auto flex flex-col items-start gap-1.5 pt-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => openExternalUrl(SETUP_HELP_URL)}
            >
              <span>{tr("Open the troubleshooting guide", "打开故障排查指南")}</span>
              <ExternalLink aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="sm" onClick={onGiveUp}>
              {tr("Use this Mac as a client instead", "改为把这台 Mac 用作 Client")}
            </Button>
          </div>
        ) : held ? null : (
          <p className="mt-auto mb-0 text-xs text-muted-foreground">
            {tr("This moves on by itself when all four steps are done.", "四步完成后会自动进入下一步。")}
          </p>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        <CardFrame>
          <CardPanel className="divide-y divide-border p-0">
            {rows.map((row, index) => {
              if (failure?.step === index) {
                return (
                  <div
                    key={row.title}
                    role="alert"
                    className="flex flex-col gap-3 bg-destructive/4 p-4"
                  >
                    <div className="flex items-center gap-3 text-sm font-medium text-foreground">
                      <StepIcon state="failed" />
                      <span className="flex-1">{row.title}</span>
                      {row.meta ? (
                        <Badge variant="outline" className="font-mono">
                          {row.meta}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="break-words pl-8 text-sm font-medium text-destructive-foreground">
                      {failure.title}
                    </div>
                    {failure.detail ? (
                      <p className="m-0 pl-8 text-xs leading-relaxed text-muted-foreground">
                        {failure.detail}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap gap-2 pl-8 pt-1">
                      {failure.fix ? (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => retry(failure.fix?.port)}
                          data-testid="hub-setup-fix"
                        >
                          {failure.fix.label}
                        </Button>
                      ) : null}
                      {status.supported &&
                      !(failure.fix && failure.fix.port === undefined) ? (
                        <Button
                          size="sm"
                          variant={failure.fix ? "outline" : "primary"}
                          onClick={() => retry()}
                          data-testid="hub-setup-retry"
                        >
                          {tr("Retry", "重试")}
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void copyDiagnostics()}
                        data-testid="hub-setup-diagnostics"
                      >
                        {copied ? tr("Copied", "已复制") : tr("Copy diagnostics", "复制诊断信息")}
                      </Button>
                    </div>
                  </div>
                );
              }

              const state = done[index]
                ? "done"
                : index === active && !failure
                  ? "active"
                  : "todo";
              return (
                <div key={row.title} className="flex flex-col gap-1 px-4 py-3.5">
                  <div className="flex items-center gap-3 text-sm">
                    <StepIcon state={state} />
                    <span
                      className={cn(
                        "flex-1",
                        state === "todo"
                          ? "text-muted-foreground"
                          : "font-medium text-foreground",
                      )}
                    >
                      {row.title}
                    </span>
                    {state === "active" ? (
                      <span className="font-mono text-xs text-primary tabular-nums">
                        {seconds} s
                      </span>
                    ) : row.meta ? (
                      <Badge variant="outline" className="font-mono">
                        {row.meta}
                      </Badge>
                    ) : null}
                  </div>
                  {state === "active" ? (
                    <p className="m-0 pl-8 text-xs leading-relaxed text-muted-foreground">
                      {row.sub}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </CardPanel>
        </CardFrame>

        {!failure && latest.setup?.error ? (
          <div
            role="status"
            className="rounded-xl border border-border bg-muted px-3.5 py-2.5 font-mono text-xs text-foreground"
          >
            {latest.setup.error}
          </div>
        ) : null}

        {onName && !failure ? (
          <CardFrame>
            <CardPanel className="p-4">
              <form
                className="flex flex-col gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (held) onReady(held.link, held.status);
                }}
              >
                <label
                  htmlFor="setup-preferred-name"
                  className="text-sm font-medium text-foreground"
                >
                  {tr("What should agents call you?", "智能体该怎么称呼你？")}
                </label>
                <div className="flex items-center gap-2">
                  <Input
                    id="setup-preferred-name"
                    value={name ?? ""}
                    maxLength={MAX_PREFERRED_NAME}
                    placeholder={tr("e.g. Ryan", "例如：Ryan")}
                    onChange={(event) => onName(event.target.value)}
                    onFocus={() => {
                      typing.current = true;
                    }}
                    onBlur={() => {
                      typing.current = false;
                    }}
                    data-testid="setup-preferred-name"
                  />
                  {held ? (
                    <Button type="submit" variant="primary" data-testid="hub-setup-continue">
                      {tr("Continue", "继续")}
                    </Button>
                  ) : null}
                </div>
                <span className="text-xs text-muted-foreground">
                  {held
                    ? tr("This Mac is ready.", "这台 Mac 已就绪。")
                    : tr(
                        "Optional. You can change it later in Settings.",
                        "可以不填，以后在设置中更改。",
                      )}
                </span>
              </form>
            </CardPanel>
          </CardFrame>
        ) : null}

        {!failure ? (
          <Alert variant="info" className="mt-auto">
            <AlertDescription>
              {tr("macOS may ask whether Offdesk can accept incoming connections. Choose Allow so your phone can reach this Mac.", "macOS 可能会询问是否允许 Offdesk 接受传入连接。请选择「允许」，手机才能连到这台 Mac。")}
            </AlertDescription>
          </Alert>
        ) : null}
      </div>
    </SetupFrame>
  );
}

// ── Hub ready: the code for the phone ─────────────────────────────

export function HubReadyScreen({
  initial,
  onOpen,
}: {
  initial: HubLink | null;
  onOpen: (link: HubLink) => Promise<void>;
}) {
  const tr = useSetupText();
  const { link, setLink, error, setError } = useHubPhoneLink(initial);
  const [opening, setOpening] = useState(false);
  const [purpose, setPurpose] = useState<PhonePurpose>("app");
  const [verified, setVerified] = useState<HubStatus | null>(null);
  const code = usePhoneCode(link, setLink, setError);
  const { phone, canSeePhone, pairAnother } = usePairedPhone(link);

  useEffect(() => {
    let cancelled = false;
    void hubStatus()
      .then((value) => {
        if (!cancelled) setVerified(value);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const open = () => {
    if (!link) return;
    setOpening(true);
    onOpen(link).catch((e: unknown) => {
      setError(String(e));
      setOpening(false);
    });
  };

  const checks = [
    {
      label: "Hub",
      done: verified?.setup?.hub_running ?? verified?.listening ?? false,
    },
    { label: tr("This Mac", "这台 Mac"), done: verified?.setup?.node_online ?? false },
    { label: "tmux", done: verified?.setup?.tmux_available ?? false },
  ];
  const address = link ? new URL(link.url).host : "…";

  return (
    <SetupFrame
      step={3}
      stepDone={phone !== null}
      status={
        <>
          <span>Hub</span>
          <span className="font-mono text-foreground">{address}</span>
          <span className="flex-1" />
          <span className="font-medium text-foreground">
            {phone ? tr("1 phone paired", "已配对 1 部手机") : tr("No phone yet", "尚未连接手机")}
          </span>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <Wordmark size={16} />
        <div className="flex flex-col gap-2">
          <div>
            <Badge variant="success">{tr("Hub ready", "Hub 已就绪")}</Badge>
          </div>
          <h1 className="m-0 text-3xl font-semibold tracking-tight text-foreground">
            {tr("Your agents keep working while you’re away", "你离开时，智能体继续工作")}
          </h1>
        </div>

        <div className="flex flex-wrap gap-2">
          {checks.map((check) => (
            <Badge
              key={check.label}
              variant={check.done ? "success" : "outline"}
            >
              <StatusDot tone={check.done ? "ok" : "idle"} size="xs" />
              <span>{check.label}</span>
            </Badge>
          ))}
        </div>

        {error ? (
          <Alert variant="error">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        {phone ? null : purpose === "browser" || !link?.secure_url ? (
          <AddressField link={link} code={code} />
        ) : null}
      </div>

      <div className="flex min-w-0 flex-col gap-4">
        {phone ? (
          <CardFrame>
            <CardPanel className="flex min-h-[340px] flex-col justify-center gap-4 p-7">
              <div>
                <Badge variant="success">
                  <ShieldCheck className="size-3" aria-hidden="true" />
                  <span>{tr("Paired", "已配对")}</span>
                </Badge>
              </div>
              <h2 className="m-0 text-2xl font-semibold tracking-tight text-foreground">
                {tr(`${phone.name} is connected`, `${phone.name} 已连接`)}
              </h2>
              <p className="m-0 text-sm leading-relaxed text-muted-foreground">
                {tr("Chats and agents you start on this Mac show up on your phone, and the other way round. Next, give an agent something to do.", "在这台 Mac 上开始的对话和智能体会同步到手机，反过来也一样。接下来给智能体一件事做。")}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-muted-foreground">
                <span>{tr("Encrypted end to end · Just now", "端到端加密 · 刚刚")}</span>
                <Button variant="outline" size="sm" onClick={pairAnother}>
                  {tr("Connect another phone", "连接另一部手机")}
                </Button>
              </div>
            </CardPanel>
          </CardFrame>
        ) : (
          <PhonePairingCard
            link={link}
            purpose={purpose}
            onPurpose={setPurpose}
            code={code}
          />
        )}

        <div className="mt-auto flex items-center gap-3 pt-2">
          {!phone && purpose === "app" && canSeePhone ? (
            <span className="inline-flex items-center gap-2 text-xs text-muted-foreground">
              <Spinner className="size-3.5" />
              <span>{tr("Waiting for your phone…", "等待手机连接…")}</span>
            </span>
          ) : null}
          <span className="flex-1" />
          <Button
            variant={phone ? "primary" : "ghost"}
            disabled={!link || opening}
            data-testid="hub-ready-open"
            onClick={open}
          >
            {opening ? tr("Opening…", "正在打开…") : phone ? tr("Continue", "继续") : tr("Skip for now", "稍后再连")}
          </Button>
        </div>
      </div>
    </SetupFrame>
  );
}

type PhonePurpose = "app" | "browser";

function usePhoneCode(
  link: HubLink | null,
  onLink: (link: HubLink) => void,
  onError?: (message: string) => void,
) {
  const [qr, setQr] = useState<string | null>(null);
  const [qrError, setQrError] = useState(false);
  const [copied, setCopied] = useState(false);
  const [picking, setPicking] = useState(false);

  const encoded = link?.short ?? link?.link ?? link?.url ?? "";
  useEffect(() => {
    let cancelled = false;
    setQr(null);
    setQrError(false);
    if (!encoded) return;
    QRCode.toString(encoded, {
      type: "svg",
      margin: 4,
      errorCorrectionLevel: "M",
      color: { dark: "#0c0c0b", light: "#ffffff" },
    })
      .then((svg) => {
        if (!cancelled) setQr(svg);
      })
      .catch(() => {
        if (!cancelled) {
          setQr(null);
          setQrError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [encoded]);

  const options = useMemo(() => (link ? hubAddressOptions(link) : []), [link]);

  const pickAddress = (url: string) => {
    if (!url || url === link?.url) return;
    setPicking(true);
    hubLink(url)
      .then(onLink)
      .catch((e: unknown) => onError?.(String(e)))
      .finally(() => setPicking(false));
  };

  const copy = () => {
    const text = link?.link ?? link?.url;
    if (!text) return;
    void copyText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return { qr, qrError, copied, picking, options, pickAddress, copy };
}
type PhoneCode = ReturnType<typeof usePhoneCode>;

function PurposeSwitch({
  purpose,
  onChange,
}: {
  purpose: PhonePurpose;
  onChange: (purpose: PhonePurpose) => void;
}) {
  const tr = useSetupText();
  return (
    <SegmentedControl
      aria-label={tr("Connect using", "连接方式")}
      className="grid w-full grid-cols-2"
    >
      <SegmentedControlItem
        aria-pressed={purpose === "app"}
        onClick={() => onChange("app")}
        data-testid="phone-purpose-app"
        aria-label={tr("Offdesk app, recommended", "Offdesk App，推荐")}
        className="w-full justify-center"
      >
        {tr("Offdesk App", "Offdesk App")}
      </SegmentedControlItem>
      <SegmentedControlItem
        aria-pressed={purpose === "browser"}
        onClick={() => onChange("browser")}
        data-testid="phone-purpose-browser"
        aria-label={tr("Browser access", "浏览器访问")}
        className="w-full justify-center"
      >
        {tr("Browser access", "浏览器访问")}
      </SegmentedControlItem>
    </SegmentedControl>
  );
}

function BrowserCode({
  link,
  code,
  size,
}: {
  link: HubLink | null;
  code: PhoneCode;
  size: number;
}) {
  const tr = useSetupText();
  const { qr, qrError, picking } = code;
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center rounded-xl border border-border bg-white p-3 shadow-xs/5",
        picking && "opacity-50",
      )}
      style={{ width: size + 26, height: size + 26 }}
    >
      {qr ? (
        <QrImage svg={qr} size={size} label={tr("Phone sign-in QR code", "手机登录二维码")} />
      ) : (
        <span
          role={qrError ? "alert" : "status"}
          className="text-center text-xs text-neutral-600"
        >
          {qrError
            ? tr("Could not generate the QR code. Use Copy link below instead.", "无法生成二维码，请使用下方的「复制链接」。")
            : link
              ? tr("Generating QR code…", "正在生成二维码…")
              : tr("Waiting for the Hub…", "等待 Hub…")}
        </span>
      )}
    </div>
  );
}

function CopyLink({ link, code }: { link: HubLink | null; code: PhoneCode }) {
  const tr = useSetupText();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 py-1.5 pr-1.5 pl-3">
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
          {link?.link
            ? link.link.replace(/token=.{6}.*$/, "token=…")
            : (link?.url ?? "…")}
        </span>
        <Button
          onClick={code.copy}
          disabled={!link}
          size="sm"
          variant="outline"
          data-testid="hub-copy-link"
          aria-label={code.copied ? tr("Copied", "已复制") : tr("Copy link", "复制链接")}
        >
          {code.copied ? (
            <Check aria-hidden="true" />
          ) : (
            <Copy aria-hidden="true" />
          )}
          <span>{code.copied ? tr("Copied", "已复制") : tr("Copy link", "复制链接")}</span>
        </Button>
      </div>
      {link ? (
        <p className="m-0 text-center text-xs text-muted-foreground">
          {link.link
            ? tr("The link signs in whoever has it. Keep it off shared screens.", "持有此链接的人都可以登录，请勿在共享屏幕上展示。")
            : tr("This Hub signs in through GitHub or Google, so the code is just the address.", "此 Hub 通过 GitHub 或 Google 登录，二维码只包含地址。")}
        </p>
      ) : null}
    </div>
  );
}

function AddressField({
  link,
  code,
}: {
  link: HubLink | null;
  code: PhoneCode;
}) {
  const tr = useSetupText();
  const current = code.options.find((option) => option.url === link?.url);
  const internet = link?.public_url && link.public_url === link.url;
  const items = useMemo(
    () =>
      code.options.map((option) => ({
        value: option.url,
        label: `${option.url} · ${option.label}`,
      })),
    [code.options],
  );
  const displayLabel = link ? new URL(link.url).host : "…";

  return (
    <div className="flex flex-col gap-1.5 pt-2">
      <span className="text-xs font-medium text-foreground">
        {tr("Your phone reaches this Mac at", "手机通过以下地址连接这台 Mac")}
      </span>
      <Select
        items={items}
        value={link?.url ?? ""}
        disabled={!link || code.picking}
        onValueChange={(value) => {
          if (value) code.pickAddress(value);
        }}
      >
        <SelectTrigger data-testid="hub-address-picker" className="font-mono">
          <SelectValue>{displayLabel}</SelectValue>
        </SelectTrigger>
        <SelectPopup>
          {code.options.map((option) => (
            <SelectItem key={option.url} value={option.url}>
              {option.url} · {option.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
      <span className="text-xs text-muted-foreground">
        {internet
          ? tr("Internet address. Keep this Mac awake and online.", "公网地址。请保持这台 Mac 唤醒并联网。")
          : tr(
              `${current?.label ? `${current.label}. ` : ""}Your phone has to be on this network.`,
              `${current?.label ? `${current.label}。` : ""}手机需要连接同一个网络。`,
            )}
      </span>
    </div>
  );
}

function PhonePairingCard({
  link,
  purpose,
  onPurpose,
  code,
}: {
  link: HubLink | null;
  purpose: PhonePurpose;
  onPurpose: (purpose: PhonePurpose) => void;
  code: PhoneCode;
}) {
  const tr = useSetupText();
  return (
    <CardFrame>
      <CardFrameHeader>
        <CardFrameTitle>{tr("Connect your phone", "连接手机")}</CardFrameTitle>
        <CardFrameDescription>
          {tr("Scan with the Offdesk mobile app for end-to-end encryption, or open in a browser.", "用 Offdesk 手机 App 扫码可端到端加密，也可以在浏览器中打开。")}
        </CardFrameDescription>
      </CardFrameHeader>
      <CardPanel className="flex flex-col gap-5">
        <PurposeSwitch purpose={purpose} onChange={onPurpose} />
        {purpose === "app" ? (
          <>
            {link ? (
              <SecurePairingPanel
                auto
                baseUrl={link.secure_url ?? link.url}
                managed={Boolean(link.secure_url)}
              />
            ) : (
              <p className="m-0 text-sm text-muted-foreground">
                {tr("Waiting for the Hub…", "等待 Hub…")}
              </p>
            )}
            <GetPhoneApp />
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-start gap-6">
              <BrowserCode link={link} code={code} size={184} />
              <div className="flex min-w-0 flex-1 basis-[200px] flex-col gap-2">
                <h3 className="m-0 text-base font-semibold tracking-tight text-foreground">
                  {tr("No app needed", "无需安装 App")}
                </h3>
                <p className="m-0 text-sm leading-relaxed text-muted-foreground">
                  {tr("Scan with your phone’s camera to sign in in a browser. This does not pair an encrypted device.", "用手机相机扫码，在浏览器中登录。这种方式不会配对加密设备。")}
                </p>
              </div>
            </div>
            <CopyLink link={link} code={code} />
          </>
        )}
      </CardPanel>
    </CardFrame>
  );
}

function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col overflow-auto bg-background text-foreground">
      <div className="mx-auto my-auto flex w-full max-w-[640px] flex-col items-center gap-5 px-6 py-10">
        {children}
      </div>
    </div>
  );
}
