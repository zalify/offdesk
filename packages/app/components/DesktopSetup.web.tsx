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
import { listSecureDevicesAt, type SecureDevice } from "@/lib/api";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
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
import { AppTitleBar } from "./AppTitleBar.web";
import { QrImage } from "./QrImage";
import { SecurePairingPanel } from "./SecureConnectionPanel";

const IPHONE_URL = "https://testflight.apple.com/join/rV4ktaGv";
const ANDROID_URL = "https://offdesk.dev/apk";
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

function StepIcon({ state }: { state: "done" | "active" | "failed" | "todo" }) {
  if (state === "done") {
    return (
      <span
        role="img"
        aria-label="Done"
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-success/12 text-success-foreground"
      >
        <Check className="size-3" strokeWidth={2.5} aria-hidden="true" />
      </span>
    );
  }
  if (state === "active") {
    return (
      <span
        role="img"
        aria-label="In progress"
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"
      >
        <Loader2 className="size-3 animate-spin" aria-hidden="true" />
      </span>
    );
  }
  if (state === "failed") {
    return (
      <span
        role="img"
        aria-label="Needs attention"
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-destructive/12 text-destructive-foreground"
      >
        <AlertCircle className="size-3" aria-hidden="true" />
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label="Not started"
      className="inline-flex size-5 shrink-0 items-center justify-center text-muted-foreground/50"
    >
      <Circle className="size-3" aria-hidden="true" />
    </span>
  );
}

// ── The gate ──────────────────────────────────────────────────────

/**
 * Wraps the desktop app's whole tree. Decides, from the stored role and the
 * hub's state on this machine, whether to show the first-run question, the
 * install, the code for the phone, the sign-in, or the app itself.
 */
export function DesktopGate({ children }: { children: ReactNode }) {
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
                ? "Could not check this Mac. Retrying…"
                : "Checking this Mac…"}
            </p>
            <Button variant="outline" onClick={() => void pick("client")}>
              Connect to another Hub
            </Button>
          </Screen>
        </DesktopSetupFrame>
      );
    }
    if (!settingUp && isAuthenticated) return <>{children}</>;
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
                  ? "Could not reconnect to your saved Hub address."
                  : "Reconnecting to your Hub…"}
              </p>
            </div>
            {!isSecureConnection() ? (
              <div className="flex flex-col items-center gap-3 text-center">
                <p className="m-0 max-w-md text-xs leading-relaxed text-muted-foreground">
                  This Mac’s network address may have changed. Reconnect using
                  its local Hub to keep working.
                </p>
                <Button
                  variant="primary"
                  disabled={recovering || !status.listening}
                  onClick={() => void reconnectLocalHub()}
                >
                  {recovering ? "Connecting…" : "Reconnect to this Mac"}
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
              Check this Mac’s setup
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
            status={status}
            onStart={() => setSettingUp(true)}
            onReady={(ready, verified) => {
              setLink(ready);
              setSettingUp(false);
              setStatus(verified);
              if (reconnectAfterSetup) {
                setReconnectAfterSetup(false);
                void reconnectLocalHub();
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
              Could not reach your Hub{hubUrl ? ` at ${hubUrl}` : ""}. Still
              trying…
            </p>
          </div>
          {!isSecureConnection() ? (
            <div className="flex flex-col items-center gap-3 text-center">
              <p className="m-0 max-w-md text-xs leading-relaxed text-muted-foreground">
                If its address changed, connect again with the new one. You will
                need to sign in again.
              </p>
              <Button
                variant="outline"
                onClick={() => void logout()}
                data-testid="hub-unreachable-change"
              >
                Connect to a different Hub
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

function DesktopSetupFrame({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background font-sans text-foreground">
      <AppTitleBar isMobile={false} />
      <div className="flex min-h-0 flex-1 flex-col overflow-auto">
        {children}
      </div>
    </div>
  );
}

// ── The frame ─────────────────────────────────────────────────────

const HUB_STEPS = ["Hub or Client", "Set up", "Your phone"];

function SetupFrame({
  step,
  stepDone,
  failed,
  status,
  stacked = false,
  children,
}: {
  step?: number;
  stepDone?: boolean;
  failed?: boolean;
  status?: ReactNode;
  /** One column: the heading above the content, for side-by-side cards. */
  stacked?: boolean;
  children: ReactNode;
}) {
  const framed = step !== undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background text-foreground">
      {framed ? (
        <ol
          aria-label="Setup progress"
          data-testid="setup-steps"
          className="m-0 flex shrink-0 list-none items-center gap-1 overflow-x-auto border-b border-border bg-sidebar px-4 py-2"
        >
          {HUB_STEPS.map((label, index) => {
            const on = index === step;
            const state =
              index < step || (on && stepDone)
                ? "done"
                : !on
                  ? "todo"
                  : failed
                    ? "failed"
                    : "active";
            return (
              <li
                key={label}
                aria-current={on ? "step" : undefined}
                className={cn(
                  "flex shrink-0 items-center gap-2 rounded-lg px-2.5 py-1 text-xs",
                  on
                    ? "bg-card font-medium text-foreground shadow-xs/5"
                    : "text-muted-foreground",
                )}
              >
                <StepIcon state={state} />
                <span className={cn(!on && "hidden sm:inline")}>{label}</span>
              </li>
            );
          })}
        </ol>
      ) : null}

      <div className="min-h-0 flex-1 overflow-auto">
        <div
          className={cn(
            "mx-auto grid min-h-full w-full grid-cols-1 gap-8 px-6 py-8 lg:px-14 lg:py-12",
            stacked
              ? "max-w-[960px] content-center"
              : "max-w-[1160px] lg:grid-cols-[360px_minmax(0,1fr)] lg:gap-14",
          )}
        >
          {children}
        </div>
      </div>

      {framed ? (
        <div
          data-testid="setup-status"
          className="flex h-9 shrink-0 items-center gap-3 border-t border-border bg-sidebar px-4 text-xs text-muted-foreground"
        >
          {status}
        </div>
      ) : null}
    </div>
  );
}

// ── First run ─────────────────────────────────────────────────────

function FirstRun({
  onPick,
}: {
  onPick: (role: DesktopRole) => Promise<void>;
}) {
  const [busy, setBusy] = useState<DesktopRole | null>(null);
  const [error, setError] = useState<FirstRunError | null>(null);

  const choose = useCallback(
    (role: DesktopRole) => {
      setBusy(role);
      setError(null);
      onPick(role).catch((e: unknown) => {
        setError(firstRunError(e));
        setBusy(null);
      });
    },
    [onPick],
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
          <span>Not set up yet</span>
          <span className="flex-1" />
          <span className="font-mono text-foreground">Press 1 or 2</span>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <Wordmark size={16} />
        <div className="flex flex-col gap-2">
          <div>
            <Badge variant="secondary">First run</Badge>
          </div>
          <h1 className="m-0 text-3xl font-semibold tracking-tight text-foreground">
            Is this Mac a Hub or a Client?
          </h1>
          <p className="m-0 max-w-[62ch] text-sm leading-relaxed text-muted-foreground">
            Your agents run on a Hub and keep working while you’re away. Clients,
            like your phone or a laptop, connect to the Hub to see and steer them.
            Same app either way.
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
            tagline="Agents run on this Mac."
            facts={[
              { label: "Your agents", value: "Run here and keep working when you walk away" },
              { label: "In the background", value: "The Hub, started at login. No account, no cloud" },
              { label: "Best for", value: "A Mac that stays on: a Mac mini or a desktop" },
            ]}
            action={
              <Button
                variant="primary"
                className="w-full"
                onClick={() => choose("hub")}
                disabled={busy !== null}
                data-testid="first-run-hub"
              >
                {busy === "hub" ? "One moment…" : "Make this Mac the Hub"}
              </Button>
            }
          />

          <RoleCard
            choice={2}
            icon={<Laptop className="size-4 text-muted-foreground" aria-hidden="true" />}
            title="Client"
            tagline="Agents run on a Hub you already have."
            facts={[
              { label: "Your agents", value: "Run on your Hub: another Mac, a server or a NAS" },
              { label: "In the background", value: "Nothing. This Mac can sleep" },
              { label: "You need", value: "The Hub’s sign-in link, pairing link or address" },
            ]}
            action={
              <Button
                variant="outline"
                className="w-full"
                onClick={() => choose("client")}
                disabled={busy !== null}
                data-testid="first-run-client"
              >
                Connect to a Hub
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
                  Copy details
                </NoticeBannerAction>
              ) : undefined
            }
            data-testid="first-run-error"
          />
        ) : null}

        <div className="flex flex-wrap items-start justify-between gap-3 pt-1 text-xs text-muted-foreground">
          <span className="min-w-[220px] flex-1">
            Not sure? Pick Hub if this Mac is on when you’re away. A laptop you
            close at night is usually a Client.
          </span>
          <span>You can change this later in Settings</span>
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
  return (
    <CardFrame className="h-full" data-testid={`role-card-${title.toLowerCase()}`}>
      <CardFrameHeader className="flex-row items-center justify-between gap-2">
        <CardFrameTitle className="flex items-center gap-2 text-lg">
          {icon}
          <span>{title}</span>
        </CardFrameTitle>
        <div className="flex items-center gap-1.5">
          {recommended ? <Badge variant="brand">Recommended</Badge> : null}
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
}: {
  status: HubStatus;
  onStart?: () => void;
  onReady: (link: HubLink, status: HubStatus) => void;
  onGiveUp: () => void;
  steps?: boolean;
}) {
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<HubPortCheck | null>(null);
  const [port, setPort] = useState<number | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState<HubStatus | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [copied, setCopied] = useState(false);
  const latest = progress ?? status;

  useEffect(() => {
    if (!status.supported) {
      setError(
        "The Hub runs on macOS and Linux. On this machine the app is a client.",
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
          onReady(nextLink, next);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      } while (Date.now() < deadline);
      throw new Error(
        "Setup has not finished. Keep this Mac online and try again. Your existing data is kept.",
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
    ? portFailure(conflict)
    : error
      ? setupFailure(error, latest)
      : null;

  useEffect(() => {
    if (failure) return;
    const timer = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, [failure === null, attempt]);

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
  const active = failure ? failure.step : done.indexOf(false);
  const rows = [
    {
      title: "Start your Hub",
      meta: "offdesk-hub",
      sub: "Starts at login and restarts if it stops.",
    },
    {
      title: "Connect this Mac to your Hub",
      sub: "Runs in the background too, so agents can work on this Mac right away.",
    },
    {
      title: "Wait for this Mac to come online",
      sub: "Checks the live connection, so your phone can reach this Mac.",
    },
    {
      title: "Check what agents need",
      meta: "tmux",
      sub: "Agents run inside tmux, so this checks that it works here.",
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
              Setup stopped
            </span>
            <span>
              Step {failure.step + 1} of {SETUP_STEP_COUNT}
            </span>
          </>
        ) : (
          <>
            <span className="font-medium text-foreground">Setting up</span>
            <span>
              Step {Math.max(active, 0) + 1} of {SETUP_STEP_COUNT}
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
              {failure ? failure.eyebrow : "Setting up the Hub"}
            </Badge>
          </div>
          <h1 className="m-0 text-3xl font-semibold tracking-tight text-foreground">
            {failure
              ? "Let’s finish setting up this Mac"
              : "Getting this Mac ready…"}
          </h1>
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            {!failure
              ? "Takes about a minute. You can leave this window open."
              : failure.step === 0
                ? "One step needs a hand. Nothing else on this Mac has changed."
                : "One step needs a hand. Everything before it is done and stays done."}
          </p>
        </div>

        {failure ? (
          <div className="mt-auto flex flex-col items-start gap-1.5 pt-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => openExternalUrl(SETUP_HELP_URL)}
            >
              <span>Open the troubleshooting guide</span>
              <ExternalLink aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="sm" onClick={onGiveUp}>
              Use this Mac as a client instead
            </Button>
          </div>
        ) : (
          <p className="mt-auto mb-0 text-xs text-muted-foreground">
            This moves on by itself when all four steps are done.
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
                          Retry
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void copyDiagnostics()}
                        data-testid="hub-setup-diagnostics"
                      >
                        {copied ? "Copied" : "Copy diagnostics"}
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

        {!failure ? (
          <Alert variant="info" className="mt-auto">
            <AlertDescription>
              macOS may ask whether Offdesk can accept incoming connections. Choose
              Allow so your phone can reach this Mac.
            </AlertDescription>
          </Alert>
        ) : null}
      </div>
    </SetupFrame>
  );
}

/** Retry pairing when the native hub is briefly unavailable during restart. */
function useHubPhoneLink(initial: HubLink | null = null) {
  const [link, setLink] = useState<HubLink | null>(initial);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (link) return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        const next = await hubLink();
        if (!cancelled) {
          setError(null);
          setLink(next);
        }
      } catch {
        if (!cancelled) {
          setError("Waiting for the Hub to reconnect…");
          retry = setTimeout(() => void read(), 2000);
        }
      }
    };
    void read();
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [link]);
  return { link, setLink, error, setError };
}

function usePairedPhone(link: HubLink | null) {
  const [phone, setPhone] = useState<SecureDevice | null>(null);
  const known = useRef<Set<string> | null>(null);
  const token = tokenFromLink(link?.link);
  const base = link?.local_url ?? link?.url;

  useEffect(() => {
    if (!token || !base || phone) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const devices = (await listSecureDevicesAt(base, token)).filter(
          (device) => !device.revoked_at,
        );
        if (cancelled) return;
        const fresh =
          known.current &&
          devices.find((device) => !known.current?.has(device.id));
        if (fresh) {
          setPhone(fresh);
          return;
        }
        known.current ??= new Set(devices.map((device) => device.id));
      } catch {
        // The hub restarts during setup; the next poll will reach it.
      }
      if (!cancelled) timer = setTimeout(() => void poll(), 2000);
    };
    void poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [token, base, phone]);

  const pairAnother = () => {
    if (phone) known.current?.add(phone.id);
    setPhone(null);
  };
  return { phone, canSeePhone: Boolean(token), pairAnother };
}

// ── Hub ready: the code for the phone ─────────────────────────────

export function HubReadyScreen({
  initial,
  onOpen,
}: {
  initial: HubLink | null;
  onOpen: (link: HubLink) => Promise<void>;
}) {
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
    { label: "This Mac", done: verified?.setup?.node_online ?? false },
    { label: "tmux", done: verified?.setup?.tmux_available ?? false },
  ];
  const address = link ? new URL(link.url).host : "…";

  return (
    <SetupFrame
      step={2}
      stepDone={phone !== null}
      status={
        <>
          <span>Hub</span>
          <span className="font-mono text-foreground">{address}</span>
          <span className="flex-1" />
          <span className="font-medium text-foreground">
            {phone ? "1 phone paired" : "No phone yet"}
          </span>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <Wordmark size={16} />
        <div className="flex flex-col gap-2">
          <div>
            <Badge variant="success">Hub ready</Badge>
          </div>
          <h1 className="m-0 text-3xl font-semibold tracking-tight text-foreground">
            Your agents keep working while you’re away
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
                  <span>Paired</span>
                </Badge>
              </div>
              <h2 className="m-0 text-2xl font-semibold tracking-tight text-foreground">
                {phone.name} is connected
              </h2>
              <p className="m-0 text-sm leading-relaxed text-muted-foreground">
                Chats and agents you start on this Mac show up on your phone,
                and the other way round. Next, give an agent something to do.
              </p>
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-muted-foreground">
                <span>Encrypted end to end · Just now</span>
                <Button variant="outline" size="sm" onClick={pairAnother}>
                  Connect another phone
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
              <span>Waiting for your phone…</span>
            </span>
          ) : null}
          <span className="flex-1" />
          <Button
            variant={phone ? "primary" : "ghost"}
            disabled={!link || opening}
            data-testid="hub-ready-open"
            onClick={open}
          >
            {opening ? "Opening…" : phone ? "Continue" : "Skip for now"}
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
  return (
    <SegmentedControl
      aria-label="Connect using"
      className="grid w-full grid-cols-2"
    >
      <SegmentedControlItem
        aria-pressed={purpose === "app"}
        onClick={() => onChange("app")}
        data-testid="phone-purpose-app"
        aria-label="Offdesk app, recommended"
        className="w-full justify-center"
      >
        Offdesk App
      </SegmentedControlItem>
      <SegmentedControlItem
        aria-pressed={purpose === "browser"}
        onClick={() => onChange("browser")}
        data-testid="phone-purpose-browser"
        aria-label="Browser access"
        className="w-full justify-center"
      >
        Browser access
      </SegmentedControlItem>
    </SegmentedControl>
  );
}

function NoAppYet() {
  return (
    <div className="flex flex-col gap-3">
      <Separator />
      <div className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
        <span>No app yet?</span>
        <Button
          variant="link"
          size="xs"
          onClick={() => openExternalUrl(IPHONE_URL)}
          aria-label="iPhone app"
        >
          iPhone
        </Button>
        <span>·</span>
        <Button
          variant="link"
          size="xs"
          onClick={() => openExternalUrl(ANDROID_URL)}
          aria-label="Android app"
        >
          Android
        </Button>
      </div>
    </div>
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
        <QrImage svg={qr} size={size} label="Phone sign-in QR code" />
      ) : (
        <span
          role={qrError ? "alert" : "status"}
          className="text-center text-xs text-neutral-600"
        >
          {qrError
            ? "Could not generate the QR code. Use Copy link below instead."
            : link
              ? "Generating QR code…"
              : "Waiting for the Hub…"}
        </span>
      )}
    </div>
  );
}

function CopyLink({ link, code }: { link: HubLink | null; code: PhoneCode }) {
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
          aria-label={code.copied ? "Copied" : "Copy link"}
        >
          {code.copied ? (
            <Check aria-hidden="true" />
          ) : (
            <Copy aria-hidden="true" />
          )}
          <span>{code.copied ? "Copied" : "Copy link"}</span>
        </Button>
      </div>
      {link ? (
        <p className="m-0 text-center text-xs text-muted-foreground">
          {link.link
            ? "The link signs in whoever has it. Keep it off shared screens."
            : "This Hub signs in through GitHub or Google, so the code is just the address."}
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
        Your phone reaches this Mac at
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
          ? "Internet address. Keep this Mac awake and online."
          : `${current?.label ? `${current.label}. ` : ""}Your phone has to be on this network.`}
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
  return (
    <CardFrame>
      <CardFrameHeader>
        <CardFrameTitle>Connect your phone</CardFrameTitle>
        <CardFrameDescription>
          Scan with the Offdesk mobile app for end-to-end encryption, or open in a
          browser.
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
                Waiting for the Hub…
              </p>
            )}
            <NoAppYet />
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-start gap-6">
              <BrowserCode link={link} code={code} size={184} />
              <div className="flex min-w-0 flex-1 basis-[200px] flex-col gap-2">
                <h3 className="m-0 text-base font-semibold tracking-tight text-foreground">
                  No app needed
                </h3>
                <p className="m-0 text-sm leading-relaxed text-muted-foreground">
                  Scan with your phone’s camera to sign in in a browser. This
                  does not pair an encrypted device.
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
