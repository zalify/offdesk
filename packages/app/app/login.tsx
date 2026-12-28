import { useEffect, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ExternalLink,
  QrCode,
  Server,
  UserRound,
} from "lucide-react";
import { HubPickerPanel } from "../components/HubPickerPanel";
import { OldHubNotice } from "../components/OldHubNotice.web";
import { ConnectionRoutesPanel } from "../components/ConnectionRoutesPanel";
import { SpaceInviteAcceptCard } from "../components/SpaceInviteAcceptCard.web";
import { parseSpaceInviteLink } from "../lib/chatSenderAttribution";
import { useOdkUiStore } from "../lib/odkUiStore";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Input,
  Separator,
  StatusDot,
  Wordmark,
} from "@/components/odk-ui";
import {
  hubHost,
  plainScanVerdict,
  probeHubVersion,
} from "../lib/hubVersionCheck";
import { scanWithCleanup } from "../lib/scanLifecycle";
import {
  isPairingUri,
  isSecureConnection,
  secureConnectionStatus,
  secureConnectionError,
  forgetSecureConnection,
} from "../lib/secureTransport";
import {
  getAuthProviders,
  redeemLoginCode,
  type AuthProviders,
} from "../lib/api";
import { useAuth } from "../lib/auth";
import { saveAccountSession } from "../lib/accountSession";
import { DEFAULT_CLOUD_BASE_URL } from "../lib/cloudClient";
import {
  canSignInToCloudInApp,
  CloudSignInCancelled,
  signInToCloudInApp,
} from "../lib/cloudSignIn";
import { useI18n } from "../lib/i18n";
import { codeFromLink, tokenFromLink } from "../lib/desktopHub";
import { openExternalUrl } from "../lib/openExternalUrl";
import { isBackForwardNavigation } from "../lib/mobileBackNavigation";
import { isBundledOrigin, isTauri, isTauriMobile } from "../lib/platform";
import { getServerUrl, setServerUrl } from "../lib/serverUrl";
import { useMobileHubSwitch } from "../lib/useMobileHubSwitch";

// The LAN setup guide's sign-in step: where the link comes from.
const SIGN_IN_DOC_URL =
  "https://github.com/zalify/offdesk/blob/main/docs/setup-lan.md#3-open-it-on-your-phone";

type OAuthProvider = "github" | "google";

const PROVIDERS: { value: OAuthProvider; label: string }[] = [
  { value: "github", label: "Sign in with GitHub" },
  { value: "google", label: "Sign in with Google" },
];

function formatHost(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }
}

export default function LoginScreen({
  onBecomeHub,
  onBackToSetup,
  onBackToAccount,
}: {
  /** Desktop app only: the other answer to the first-run question. */
  onBecomeHub?: () => void;
  onBackToSetup?: () => void;
  /** Phone, already signed in to an account: back to it instead of signing in again. */
  onBackToAccount?: () => void;
} = {}) {
  const { login, loginWithToken } = useAuth();
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  // Signing in to an Offdesk account from the phone, in a sheet over the app
  const [accountBusy, setAccountBusy] = useState<AbortController | null>(null);
  const [accountError, setAccountError] = useState<string | null>(null);
  const handleAccountSignIn = () => {
    if (accountBusy) return;
    const controller = new AbortController();
    setAccountBusy(controller);
    setAccountError(null);
    void signInToCloudInApp({ baseUrl: DEFAULT_CLOUD_BASE_URL, signal: controller.signal })
      .then((tokens) => {
        // The gate above shows the account's home as soon as there is a sign-in
        saveAccountSession(DEFAULT_CLOUD_BASE_URL, tokens);
      })
      .catch((err) => {
        if (err instanceof CloudSignInCancelled) return;
        setAccountError(
          isZh ? "登录没有完成，请再试一次。" : "Sign-in didn’t finish. Please try again.",
        );
      })
      .finally(() => setAccountBusy(null));
  };
  const [connecting, setConnecting] = useState(false);
  const [activeProvider, setActiveProvider] = useState<OAuthProvider | null>(
    null,
  );
  const [serverUrlInput, setServerUrlInput] = useState(getServerUrl());
  const [hubError, setHubError] = useState<string | null>(null);
  // Tauri-on-mobile (Android/iOS WebView) takes the same provider-button
  // path as plain mobile-web; only Tauri desktop uses the loopback flow.
  const isDesktop = isTauri() && !isTauriMobile();
  // The mobile app boots into its own bundled screens and knows no hub until
  // someone names one. Once it has, it navigates to the hub and this screen
  // is never seen again — the sign-in below is served by the hub itself.
  const needsHub = isTauriMobile() && isBundledOrigin();

  // Reaching this screen with a hub already stored means either the app tried
  // it on launch and could not get there, OR Android WebView popped history
  // back here from a live remote Hub. In the back_forward case, step forward
  // back to the Hub instead of falsely showing "Not reached on launch".
  const [savedHub, setSavedHub] = useState<string | null>(null);
  useEffect(() => {
    if (!needsHub) return;
    let cancelled = false;
    let fallbackTimer: number | null = null;
    void import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke<string | null>("mobile_hub_url"))
      .then((url) => {
        if (cancelled || !url) return;
        if (isBackForwardNavigation()) {
          try {
            window.history.forward();
          } catch {
            // Fall through to showing the retry card if forward fails.
          }
          fallbackTimer = window.setTimeout(() => {
            if (cancelled) return;
            setSavedHub(url);
            setServerUrlInput(url);
          }, 500);
          return;
        }
        setSavedHub(url);
        setServerUrlInput(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
      }
    };
  }, [needsHub]);

  // What this hub can actually sign you in with. Until the answer arrives
  // nothing is drawn: a button that appears and then vanishes is worse than a
  // moment of nothing, and a button that fails when pressed is worse still.
  const [providers, setProviders] = useState<AuthProviders | null>(null);
  const [providersError, setProvidersError] = useState<string | null>(null);
  const [providersAttempt, setProvidersAttempt] = useState(0);
  useEffect(() => {
    if (isDesktop || needsHub) return;
    let cancelled = false;
    setProvidersError(null);
    getAuthProviders()
      .then((result) => {
        if (!cancelled) setProviders(result);
      })
      .catch(() => {
        // No answer means no hub behind this page (a dev server, a hub
        // that is down) — not "assume GitHub and Google", which drew two
        // buttons that could not work.
        if (!cancelled) {
          setProviders({ github: false, google: false, link: false });
          setProvidersError(
            "Could not ask this Hub how it signs people in. Is it running?",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [isDesktop, needsHub, providersAttempt]);

  const [pairingUri, setPairingUri] = useState<string | null>(null);
  const [showSavedHubs, setShowSavedHubs] = useState(false);
  const [pendingSpaceInvite, setPendingSpaceInvite] = useState<{
    token: string;
    origin: string | null;
  } | null>(null);
  const pair = async (uri: string) => {
    setPairingUri(uri);
  };
  const handleHubConnect = () => {
    if (isPairingUri(serverUrlInput)) {
      void pair(serverUrlInput.trim());
      return;
    }
    setConnecting(true);
    setHubError(null);
    void import("@tauri-apps/api/core")
      .then(({ invoke }) =>
        invoke("set_mobile_hub_url", { url: serverUrlInput.trim() }),
      )
      // On success the WebView is already loading the hub, so there is
      // nothing to do here but wait for it.
      .catch((error: unknown) => {
        setHubError(String(error));
        setConnecting(false);
      });
  };

  // The link the hub printed, pasted here. Same origin as this page means
  // this hub: loading it is the sign-in — the app reads `?token=`, stores it
  // and strips it. A link for another hub cannot be followed from a page the
  // first hub served; the mobile app can let go of this hub and take the
  // whole link on its own setup screen instead.
  const inMobileApp = isTauriMobile() && !isBundledOrigin();
  const [pastedLink, setPastedLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const handleOpenLink = () => openLink(pastedLink.trim());
  const openLink = (raw: string) => {
    if (isPairingUri(raw)) {
      setLinkError(
        "This is an encrypted pairing code. Open the Offdesk app’s connection screen and choose Scan QR Code, or paste the pairing link there. It cannot sign in to this browser page.",
      );
      return;
    }
    const spaceInvite = parseSpaceInviteLink(raw);
    if (spaceInvite) {
      if (!spaceInvite.origin || spaceInvite.origin === window.location.origin) {
        setPendingSpaceInvite({
          token: spaceInvite.token,
          origin: spaceInvite.origin ?? window.location.origin,
        });
        return;
      }
      setLinkError(
        inMobileApp
          ? `That invite link is for ${spaceInvite.origin}, not this Hub. Switch Hub, then paste it there.`
          : `That invite link is for ${spaceInvite.origin}, not this Hub. Open it in the browser instead.`,
      );
      return;
    }
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      setLinkError(
        "That is not a link. Paste the whole thing, starting with http.",
      );
      return;
    }
    if (!url.searchParams.has("token") && !url.searchParams.has("code")) {
      setLinkError(
        "That link has no ?token= or ?code= in it. Copy the whole line the Hub printed.",
      );
      return;
    }
    if (url.origin === window.location.origin) {
      window.location.assign(url.toString());
      return;
    }
    setLinkError(
      inMobileApp
        ? `That link is for ${url.origin}, not this Hub. Switch Hub, then paste it there.`
        : `That link is for ${url.origin}, not this Hub. Open it in the browser instead.`,
    );
  };

  // iOS keeps the local-network switch in the app's Settings page; the
  // scanner plugin already knows how to open it, and the app's own origin
  // is allowed to ask.
  const openSettings = async () => {
    try {
      const { openAppSettings } = await import(
        "@tauri-apps/plugin-barcode-scanner"
      );
      await openAppSettings();
    } catch {
      // Nothing to do: the message already says where the switch is.
    }
  };
  const {
    switchHub: handleSwitchHub,
    switching: switchingHub,
    error: switchHubError,
  } = useMobileHubSwitch();

  const [scanError, setScanError] = useState<string | null>(null);
  const describe = (error: unknown): string => {
    if (error instanceof Error) return error.message;
    if (typeof error === "string") return error;
    if (error && typeof error === "object" && "message" in error) {
      return String((error as { message: unknown }).message);
    }
    try {
      return JSON.stringify(error);
    } catch {
      return "unknown error";
    }
  };
  const scanCode = async (): Promise<string | null> => {
    setScanError(null);
    try {
      const {
        scan,
        cancel,
        Format,
        checkPermissions,
        requestPermissions,
        openAppSettings,
      } = await import("@tauri-apps/plugin-barcode-scanner");
      let permission = await checkPermissions();
      if (permission !== "granted") {
        permission = await requestPermissions();
      }
      if (permission !== "granted") {
        setScanError(
          "The camera is off for this app. Allow it in the app's settings, then try again.",
        );
        void openAppSettings().catch(() => {});
        return null;
      }
      const result = await scanWithCleanup(
        () => scan({ windowed: false, formats: [Format.QRCode] }),
        cancel,
      );
      return result.content?.trim() || null;
    } catch (error) {
      const text = describe(error);
      setScanError(/cancel/i.test(text) ? null : `Could not scan: ${text}`);
      return null;
    }
  };

  const openScannedHub = (url: string) => {
    setConnecting(true);
    setHubError(null);
    void import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke("set_mobile_hub_url", { url }))
      .catch((error: unknown) => {
        setHubError(String(error));
        setConnecting(false);
      });
  };

  const [oldHub, setOldHub] = useState<{
    url: string;
    host: string;
    hub: string | null;
    target: string;
  } | null>(null);
  const [appVersion, setAppVersion] = useState<string | null>(null);
  useEffect(() => {
    if (!needsHub) return;
    void import("@tauri-apps/api/app")
      .then(({ getVersion }) => getVersion())
      .then(setAppVersion)
      .catch(() => {});
  }, [needsHub]);

  const connectScanned = async (content: string) => {
    setServerUrlInput(content);
    if (isPairingUri(content)) {
      await pair(content);
      return;
    }
    setConnecting(true);
    setHubError(null);
    const verdict = plainScanVerdict(await probeHubVersion(content));
    if (verdict.kind === "older") {
      setConnecting(false);
      setOldHub({
        url: content,
        host: hubHost(content),
        hub: verdict.hub,
        target: verdict.target,
      });
      return;
    }
    openScannedHub(content);
  };

  const handleScanForHub = async () => {
    const content = await scanCode();
    if (content) await connectScanned(content);
  };
  const handleScanEncrypted = async () => {
    const content = await scanCode();
    if (!content) return;
    if (!isPairingUri(content) && oldHub && hubHost(content) === oldHub.host) {
      setScanError(
        `That is the browser code again. On ${oldHub.host}, open Settings → Phone and scan the encrypted code.`,
      );
      return;
    }
    setOldHub(null);
    await connectScanned(content);
  };
  const handleScanForLink = async () => {
    const content = await scanCode();
    if (!content) return;
    setPastedLink(content);
    openLink(content);
  };

  const handleDesktopConnect = () => {
    setServerUrl(serverUrlInput.trim());
    setConnecting(true);
    void login().catch(() => {
      setConnecting(false);
    });
  };

  const [desktopLink, setDesktopLink] = useState("");
  const [desktopLinkError, setDesktopLinkError] = useState<string | null>(null);
  const handleDesktopLink = () => {
    const raw = desktopLink.trim();
    if (isPairingUri(raw)) {
      void pair(raw);
      return;
    }
    const spaceInvite = parseSpaceInviteLink(raw);
    if (spaceInvite) {
      const origin = spaceInvite.origin || serverUrlInput.trim() || null;
      if (!origin) {
        setDesktopLinkError(
          "请粘贴完整的 Space 邀请链接（包含 https://Hub域名/?space_invite=...）。",
        );
        return;
      }
      setDesktopLinkError(null);
      setPendingSpaceInvite({ token: spaceInvite.token, origin });
      return;
    }
    let origin: string;
    try {
      origin = new URL(raw).origin;
    } catch {
      setDesktopLinkError(
        "That is not a link. Paste the whole thing, starting with http.",
      );
      return;
    }
    const token = tokenFromLink(raw);
    const code = codeFromLink(raw);
    if (!token && !code) {
      setDesktopLinkError(
        "That link has no ?token= or ?code= in it. Copy the whole line the Hub printed.",
      );
      return;
    }
    setDesktopLinkError(null);
    setConnecting(true);
    const signIn = token
      ? loginWithToken(origin, token)
      : redeemLoginCode(origin, code as string).then((redeemed) =>
          loginWithToken(origin, redeemed),
        );
    signIn.catch((error: unknown) => {
      setDesktopLinkError(String(error));
      setConnecting(false);
    });
  };

  const handleWebLogin = (provider: OAuthProvider) => {
    setActiveProvider(provider);
    void login(provider).catch(() => {
      setActiveProvider(null);
    });
  };

  const frame = (children: ReactNode) => (
    <div className="flex min-h-screen flex-1 flex-col overflow-auto bg-background font-sans text-foreground">
      <div className="mx-auto my-auto w-full max-w-[460px] px-4 pt-[calc(env(safe-area-inset-top)+20px)] pb-[calc(env(safe-area-inset-bottom)+28px)] sm:px-6 sm:py-10">
        <div className="flex flex-col gap-5 sm:rounded-2xl sm:border sm:border-border sm:bg-card sm:p-7 sm:shadow-xs/5">
          {children}
        </div>
      </div>
    </div>
  );

  const rule = (text: string) => (
    <div className="my-1 flex items-center gap-3">
      <Separator className="flex-1" />
      <span className="shrink-0 text-xs text-muted-foreground">{text}</span>
      <Separator className="flex-1" />
    </div>
  );

  const errorBanner = (text: string) => (
    <Alert variant="error">
      <AlertCircle aria-hidden="true" />
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  );

  const [retyping, setRetyping] = useState(false);
  const blockedMessage = hubError ?? (savedHub && !retyping ? "launch" : null);
  const permissionBlocked =
    blockedMessage !== null && /Local Network/.test(blockedMessage);
  const handleRetry = () => {
    setHubError(null);
    handleHubConnect();
  };

  if (pendingSpaceInvite !== null) {
    return (
      <SpaceInviteAcceptCard
        token={pendingSpaceInvite.token}
        hubOrigin={pendingSpaceInvite.origin}
        onCancel={() => setPendingSpaceInvite(null)}
        onAccepted={(spaceId) => {
          useOdkUiStore.getState().setActiveSpaceId(spaceId);
          setPendingSpaceInvite(null);
        }}
      />
    );
  }

  if (pairingUri !== null || showSavedHubs) {
    return frame(
      <>
        <div className="flex items-center justify-between gap-2">
          <Wordmark size={16} />
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setPairingUri(null);
              setShowSavedHubs(false);
            }}
          >
            <ArrowLeft aria-hidden="true" />
            <span>Back</span>
          </Button>
        </div>
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-xl font-semibold tracking-tight text-foreground">
            Hubs &amp; connections
          </h1>
        </div>
        <HubPickerPanel initialUri={pairingUri ?? ""} />
      </>,
    );
  }

  if (needsHub && oldHub) {
    return (
      <OldHubNotice
        host={oldHub.host}
        appVersion={appVersion}
        hub={oldHub.hub}
        target={oldHub.target}
        busy={connecting}
        error={scanError}
        onBack={() => {
          setOldHub(null);
          setScanError(null);
        }}
        onScanEncrypted={() => void handleScanEncrypted()}
        onOpenAnyway={() => {
          const { url } = oldHub;
          setOldHub(null);
          setScanError(null);
          openScannedHub(url);
        }}
      />
    );
  }

  if (isSecureConnection()) {
    const hubUrl = secureConnectionStatus()?.endpoint.hub_url ?? null;
    const statusErr =
      secureConnectionError() ??
      "Could not reconnect. Check that your Hub is running, then try again.";

    return frame(
      <>
        <div className="flex items-center justify-between gap-2">
          <Wordmark size={16} />
          <Badge variant="warning">
            <StatusDot tone="wa" size="xs" />
            <span>Reconnecting</span>
          </Badge>
        </div>

        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-2xl font-semibold tracking-tight text-foreground">
            Encrypted connection
          </h1>
          <p
            className="m-0 truncate font-mono text-xs text-muted-foreground"
            title={hubUrl ?? undefined}
          >
            {hubUrl ? formatHost(hubUrl) : "Your paired Hub"}
          </p>
        </div>

        <Alert variant="error">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{statusErr}</AlertDescription>
        </Alert>

        <ConnectionRoutesPanel
          onSwitched={() => {
            const url = secureConnectionStatus()?.endpoint.hub_url;
            if (url) {
              void loginWithToken(url, "secure-session").catch((error) =>
                setHubError(String(error)),
              );
            }
          }}
        />

        <div className="flex flex-col gap-2 pt-1">
          <Button
            variant="primary"
            size="lg"
            fullWidth
            onClick={() => window.location.reload()}
          >
            Try again
          </Button>
          <Button
            variant="outline"
            size="lg"
            fullWidth
            onClick={() => setShowSavedHubs(true)}
          >
            Choose another Hub
          </Button>
          <Button
            variant="ghost"
            fullWidth
            disabled={connecting}
            onClick={() => {
              setConnecting(true);
              void forgetSecureConnection()
                .then(async () => {
                  localStorage.removeItem("offdesk:server_url");
                  if (isTauriMobile()) {
                    const { invoke } = await import("@tauri-apps/api/core");
                    await invoke("clear_mobile_hub_url");
                  } else {
                    window.location.reload();
                  }
                })
                .catch((error) => {
                  setHubError(String(error));
                  setConnecting(false);
                });
            }}
          >
            Forget connection and pair again
          </Button>
        </div>

        {hubError ? errorBanner(hubError) : null}
      </>,
    );
  }

  if (
    needsHub &&
    blockedMessage &&
    !retyping &&
    !isPairingUri(serverUrlInput)
  ) {
    const address = (() => {
      try {
        return new URL(
          serverUrlInput.includes("://")
            ? serverUrlInput
            : `http://${serverUrlInput}`,
        ).host;
      } catch {
        return serverUrlInput;
      }
    })();

    const stepRow = (n: string, title: string, sub: string) => (
      <div className="flex items-start gap-3">
        <Badge variant="secondary" className="mt-0.5 shrink-0 font-mono">
          {n}
        </Badge>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="text-sm font-medium text-foreground">{title}</div>
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">
            {sub}
          </p>
        </div>
      </div>
    );

    return frame(
      <>
        <div className="flex items-center justify-between gap-2">
          <Wordmark size={16} />
          <Badge variant="error">Can’t reach Hub</Badge>
        </div>

        <div className="flex flex-col gap-2">
          <h1 className="m-0 text-2xl font-semibold tracking-tight text-foreground">
            {permissionBlocked
              ? "The Hub is there. This phone isn’t allowed to see it yet."
              : "Nothing answered at that address."}
          </h1>
          <div className="inline-flex max-w-full items-center gap-2 self-start rounded-lg border border-dashed border-border bg-muted/40 px-3 py-1.5 font-mono text-xs text-muted-foreground">
            <StatusDot tone="offline" size="xs" />
            <span className="truncate">{address}</span>
            <span className="shrink-0">
              ·{" "}
              {blockedMessage === "launch"
                ? "Not reached on launch"
                : "Not reached"}
            </span>
          </div>
        </div>

        {permissionBlocked ? (
          <CardFrame>
            <CardPanel className="flex flex-col gap-3">
              <p className="m-0 text-xs text-muted-foreground">
                Two switches on a phone can block a Hub on your own Wi-Fi:
              </p>
              {stepRow(
                "1",
                "Allow Local Network",
                "Settings → Apps → Offdesk → Local Network. iOS asks once, and a No sticks until you flip it here.",
              )}
              {stepRow(
                "2",
                "Allow Wi-Fi and mobile data",
                "On phones sold in China: Settings → Offdesk → Wireless Data → WLAN & Cellular.",
              )}
            </CardPanel>
          </CardFrame>
        ) : (
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            {blockedMessage === "launch"
              ? "Check that the Hub is running and that this phone is on the same network as it."
              : blockedMessage}
          </p>
        )}

        <div className="flex flex-col gap-2 pt-1">
          {permissionBlocked ? (
            <Button
              variant="primary"
              size="lg"
              fullWidth
              onClick={() => void openSettings()}
            >
              Open Settings
            </Button>
          ) : null}
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant={permissionBlocked ? "outline" : "primary"}
              size="lg"
              onClick={handleRetry}
              disabled={connecting}
            >
              {connecting ? "Trying…" : "Try again"}
            </Button>
            <Button
              variant="ghost"
              size="lg"
              onClick={() => setRetyping(true)}
            >
              Use another address
            </Button>
          </div>
        </div>
      </>,
    );
  }

  if (needsHub) {
    const canUseAccount = canSignInToCloudInApp();
    return frame(
      <>
        <div className="flex items-center justify-between gap-2">
          <Wordmark size={16} />
          {onBackToAccount ? (
            <Button variant="ghost" size="sm" onClick={onBackToAccount}>
              <ArrowLeft aria-hidden="true" />
              <span>{isZh ? "返回" : "Back"}</span>
            </Button>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <h1 className="m-0 text-2xl font-semibold tracking-tight text-foreground">
            {isZh ? "你的 AI 员工，随身带着。" : "Your agents, wherever you are."}
          </h1>
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            {onBackToAccount || !canUseAccount
              ? isZh
                ? "用手机对准电脑上 Offdesk 显示的码：在屏幕上，或菜单栏的「显示手机配对码」里。扫一下就连上，不用输入任何东西。"
                : "Point this at the code your Hub shows: on the Mac’s screen, or in its menu bar under Show the phone code. That’s the sign-in, nothing to type."
              : isZh
                ? "登录账号，就能用别人分享给你的 AI 员工。自己的电脑在跑 Offdesk，就扫码连上它。"
                : "Sign in to use the AI employees others share with you. If Offdesk runs on your own computer, scan its code to connect."}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          {canUseAccount && !onBackToAccount ? (
            <Button
              variant="primary"
              size="lg"
              fullWidth
              data-testid="login-account-signin"
              onClick={handleAccountSignIn}
              disabled={connecting || accountBusy !== null}
            >
              <UserRound aria-hidden="true" />
              <span>
                {accountBusy
                  ? isZh ? "正在登录…" : "Signing in…"
                  : isZh ? "登录 Offdesk 账号" : "Sign in to Offdesk"}
              </span>
            </Button>
          ) : null}
          {accountBusy ? (
            <Button variant="ghost" size="sm" onClick={() => accountBusy.abort()}>
              {isZh ? "取消" : "Cancel"}
            </Button>
          ) : null}
          <Button
            variant={canUseAccount && !onBackToAccount ? "outline" : "primary"}
            size="lg"
            fullWidth
            data-testid="login-scan-code"
            onClick={() => void handleScanForHub()}
            disabled={connecting || accountBusy !== null}
          >
            <QrCode aria-hidden="true" />
            <span>
              {canUseAccount && !onBackToAccount
                ? isZh ? "扫码连接我的电脑" : "Scan to connect my computer"
                : isZh ? "扫码" : "Scan the code"}
            </span>
          </Button>
          <Button
            variant={canUseAccount && !onBackToAccount ? "ghost" : "outline"}
            size="lg"
            fullWidth
            onClick={() => setShowSavedHubs(true)}
          >
            <Server aria-hidden="true" />
            <span>{isZh ? "已保存的电脑" : "Saved Hubs"}</span>
          </Button>
        </div>

        {accountError ? errorBanner(accountError) : null}
        {scanError ? errorBanner(scanError) : null}
        {hubError ? errorBanner(hubError) : null}

        {rule(isZh ? "手边没有码？" : "No code handy?")}

        <div className="flex flex-col gap-2">
          <label
            htmlFor="hub-address"
            className="text-xs font-medium text-foreground"
          >
            {isZh ? "电脑地址或配对链接" : "Hub address or pairing link"}
          </label>
          <div className="flex items-center gap-2">
            <Input
              id="hub-address"
              type="url"
              value={serverUrlInput}
              onChange={(event) => setServerUrlInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") handleHubConnect();
              }}
              placeholder={isZh ? "电脑地址或 offdesk://pair?…" : "Hub address or offdesk://pair?…"}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              inputMode="url"
              className="min-w-0 flex-1"
            />
            <Button
              variant="outline"
              onClick={handleHubConnect}
              disabled={connecting || !serverUrlInput.trim()}
            >
              {connecting ? (isZh ? "连接中…" : "Connecting…") : isZh ? "连接" : "Connect"}
            </Button>
          </div>
        </div>
      </>,
    );
  }

  if (isDesktop) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center overflow-auto bg-background px-6 py-10 font-sans text-foreground">
        <div className="mx-auto mb-auto flex w-full max-w-[560px] shrink-0 flex-col gap-5">
          {onBackToSetup ? (
            <div>
              <Button
                variant="ghost"
                size="sm"
                onClick={onBackToSetup}
                disabled={connecting}
                data-testid="login-back-to-setup"
              >
                <ArrowLeft aria-hidden="true" />
                <span>Back to setup</span>
              </Button>
            </div>
          ) : null}

          {onBecomeHub ? (
            <CardFrame>
              <CardPanel className="flex flex-wrap items-center justify-between gap-3 py-3">
                <span className="min-w-[200px] flex-1 text-xs text-muted-foreground">
                  Want agents to run on this Mac instead?
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onBecomeHub}
                  disabled={connecting}
                  data-testid="login-become-hub"
                >
                  Make this Mac the Hub
                </Button>
              </CardPanel>
            </CardFrame>
          ) : null}

          <div className="flex flex-col gap-1.5">
            <div>
              <Badge variant="secondary">Client</Badge>
            </div>
            <h1 className="m-0 text-2xl font-semibold tracking-tight text-foreground">
              Connect to your Hub
            </h1>
            <p className="m-0 text-sm leading-relaxed text-muted-foreground">
              Your agents run on the Hub. This Mac shows them and lets you
              steer them; nothing runs in the background here.
            </p>
          </div>

          <CardFrame>
            <CardPanel className="flex flex-col gap-4">
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="desktop-link"
                  className="text-xs font-medium text-foreground"
                >
                  Hub sign-in link, Space invite link, or pairing link
                </label>
                <Input
                  id="desktop-link"
                  type="text"
                  value={desktopLink}
                  onChange={(event) => {
                    setDesktopLink(event.target.value);
                    setDesktopLinkError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") handleDesktopLink();
                  }}
                  placeholder="https://hub…/?space_invite=… or offdesk://pair?…"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  data-testid="desktop-link-input"
                />
                <p className="m-0 text-xs text-muted-foreground">
                  The Hub’s menu bar icon shows it, or run{" "}
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-foreground">
                    offdesk link
                  </code>{" "}
                  on the Hub.
                </p>
              </div>

              {desktopLinkError ? errorBanner(desktopLinkError) : null}

              <div>
                <Button
                  variant="primary"
                  onClick={handleDesktopLink}
                  disabled={connecting || !desktopLink.trim()}
                  data-testid="desktop-link-connect"
                >
                  {connecting ? "Connecting…" : "Connect"}
                </Button>
              </div>

              {rule("Or a Hub address and an account")}

              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <label
                    htmlFor="desktop-address"
                    className="text-xs font-medium text-foreground"
                  >
                    Hub address
                  </label>
                  <Input
                    id="desktop-address"
                    type="text"
                    value={serverUrlInput}
                    onChange={(event) => setServerUrlInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") handleDesktopConnect();
                    }}
                    placeholder="https://hub.example.dev"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    data-testid="desktop-server-url"
                  />
                </div>
                <Button
                  variant="outline"
                  onClick={handleDesktopConnect}
                  disabled={connecting || !serverUrlInput.trim()}
                >
                  Sign in in the browser
                </Button>
              </div>

              <p className="m-0 text-xs text-muted-foreground">
                Only Hubs reachable from outside your network have GitHub or
                Google sign-in. At home, the link is the sign-in.
              </p>
            </CardPanel>
          </CardFrame>
        </div>
      </div>
    );
  }

  const link = providers?.link ? (
    <div className="flex flex-col gap-4">
      <p className="m-0 text-sm leading-relaxed text-muted-foreground">
        The Hub address alone does not sign you in. Get the sign-in link from
        the computer running the Hub:
      </p>
      <ol
        data-testid="sign-in-link-steps"
        className="m-0 flex list-decimal flex-col gap-1.5 pl-5 text-sm leading-relaxed text-muted-foreground"
      >
        <li>
          In the Offdesk app, open Settings → Phone and choose{" "}
          <strong className="font-medium text-foreground">
            browser access
          </strong>
          . Scan its QR code with your phone’s camera, or choose Copy link and
          paste it below.
        </li>
        <li>
          Installed the Hub from the command line? Run{" "}
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">
            offdesk-hub link
          </code>{" "}
          on that computer.
        </li>
      </ol>
      <a
        href={SIGN_IN_DOC_URL}
        target="_blank"
        rel="noreferrer"
        onClick={(event) => {
          event.preventDefault();
          openExternalUrl(SIGN_IN_DOC_URL);
        }}
        className="inline-flex items-center gap-1.5 self-start text-xs font-medium text-primary hover:underline"
      >
        <span>Learn how to sign in on your phone</span>
        <ExternalLink className="size-3.5" aria-hidden="true" />
      </a>
      <div className="flex flex-col gap-2">
        <label
          htmlFor="sign-in-link-input"
          className="text-xs font-medium text-foreground"
        >
          Paste the complete link, including the token or code
        </label>
        <Input
          id="sign-in-link-input"
          type="url"
          value={pastedLink}
          onChange={(event) => {
            setPastedLink(event.target.value);
            setLinkError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") handleOpenLink();
          }}
          placeholder="http://192.168.1.10:4317/?token=…"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          inputMode="url"
          aria-label="Sign-in link"
        />
      </div>
      {linkError ? errorBanner(linkError) : null}
      <Button
        variant="primary"
        size="lg"
        fullWidth
        onClick={handleOpenLink}
        disabled={!pastedLink.trim()}
      >
        Open the link
      </Button>
      <p className="m-0 text-xs leading-relaxed text-muted-foreground">
        For an end-to-end encrypted connection, use Scan QR Code on the Offdesk
        app’s connection screen. The encrypted pairing code cannot sign in to a
        browser.
      </p>
      {inMobileApp ? (
        <Button
          variant="outline"
          size="lg"
          fullWidth
          onClick={() => void handleScanForLink()}
        >
          <QrCode aria-hidden="true" />
          <span>Scan the code instead</span>
        </Button>
      ) : null}
      {scanError && inMobileApp ? errorBanner(scanError) : null}
      {switchHubError && inMobileApp ? errorBanner(switchHubError) : null}
      {inMobileApp ? (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void handleSwitchHub()}
          disabled={switchingHub}
          className="self-center"
        >
          {switchingHub ? "Switching…" : "Use a different Hub"}
        </Button>
      ) : null}
    </div>
  ) : null;

  const oauth = PROVIDERS.filter((provider) =>
    providers === null ? false : providers[provider.value],
  );

  return frame(
    <>
      <Wordmark size={16} />
      <div className="flex flex-col gap-1.5">
        <h1 className="m-0 text-2xl font-semibold tracking-tight text-foreground">
          Your agents, wherever you are.
        </h1>
        {providers === null ? (
          <p className="m-0 text-sm text-muted-foreground">
            Asking this Hub how it signs people in…
          </p>
        ) : null}
        {providersError ? (
          errorBanner(providersError)
        ) : providers && !providers.link && oauth.length === 0 ? (
          <p className="m-0 text-sm leading-relaxed text-muted-foreground">
            This Hub offers no way to sign in here. Ask the Hub administrator to
            enable GitHub or Google sign-in, or share a sign-in link.
          </p>
        ) : null}
      </div>

      {providersError ? (
        <Button
          variant="outline"
          fullWidth
          onClick={() => setProvidersAttempt((n) => n + 1)}
        >
          Try again
        </Button>
      ) : null}

      {link}

      {oauth.length > 0 ? (
        <div className="flex flex-col gap-2.5">
          {oauth.map((provider, index) => {
            const active = activeProvider === provider.value;
            return (
              <Button
                key={provider.value}
                variant={index === 0 ? "primary" : "outline"}
                size="lg"
                fullWidth
                onClick={() => handleWebLogin(provider.value)}
                disabled={activeProvider !== null}
              >
                {active ? "Opening…" : provider.label}
              </Button>
            );
          })}
        </div>
      ) : null}
    </>,
  );
}
