import "../global.css";
import {
  getUiUpdateState,
  recoverUi,
  startUiUpdateLifecycle,
} from "../lib/uiUpdates";
import "../lib/legacyStorageMigration";
// Before Expo Router mounts: its popstate listener must come second.
import "../lib/samePagePops";
import {
  Component,
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
import {
  installStaleChunkReloadHandler,
  isStaleChunkError,
  lazyComponent,
  tryReloadForStaleChunk,
} from "../lib/lazyWithReload";
import {
  applyUiFontPreferences,
  subscribeFontPreferences,
} from "../lib/fontPreferences";
import { preventIosFocusZoom } from "../lib/iosFocusZoom";
import { QueryClientProvider } from "@tanstack/react-query";
import { odkQueryClient } from "../lib/queryClient";
import { AuthProvider, useAuth } from "../lib/auth";
import { isDesktopShell } from "../lib/desktopHub";
import { isEmbedChatMode } from "../lib/embedBridge";
import { isBundledOrigin, isTauri, isTauriMobile } from "../lib/platform";
import { useAccountSession } from "../lib/accountSession";
import { startAndroidBackButtonBridge } from "../lib/mobileBackNavigation";
import { resolveRuntimeMode } from "../lib/runtimeMode";
import { ThemeProvider } from "../lib/theme";
import { I18nProvider } from "../lib/i18n";
import HomeScreen from "./index";
import { useOdkUiStore } from "../lib/odkUiStore";

const LoginScreen = lazyComponent(() => import("./login"));
const SpaceInviteAcceptCard = lazyComponent(() =>
  import("../components/SpaceInviteAcceptCard.web").then((module) => ({
    default: module.SpaceInviteAcceptCard,
  })),
);
const CloudWebShell = lazyComponent(() =>
  import("../components/cloud/CloudWebShell.web").then((module) => ({
    default: module.CloudWebShell,
  })),
);
const AccountHome = lazyComponent(() =>
  import("../components/account/AccountHome.web").then((module) => ({
    default: module.AccountHome,
  })),
);
const EmbedChatShell = lazyComponent(() =>
  import("../components/embed/EmbedChatShell.web").then((module) => ({
    default: module.EmbedChatShell,
  })),
);
const DesktopGate = lazyComponent(() =>
  import("../components/DesktopSetup.web").then((module) => ({
    default: module.DesktopGate,
  })),
);
const AndroidUpdateNotification = lazyComponent(() =>
  import("../components/AndroidUpdateNotification").then((module) => ({
    default: module.AndroidUpdateNotification,
  })),
);
const DesktopUpdateNotification = lazyComponent(() =>
  import("../components/DesktopUpdateNotification.web").then((module) => ({
    default: module.DesktopUpdateNotification,
  })),
);
const IosUpdateNotification = lazyComponent(() =>
  import("../components/IosUpdateNotification").then((module) => ({
    default: module.IosUpdateNotification,
  })),
);
import { BootScreen } from "../components/BootScreen.web";
import { WorkspaceNoticeHost } from "../components/WorkspaceNoticeHost.web";
import {
  Badge,
  Button,
  CardFrame,
  CardPanel,
  Wordmark,
} from "@/components/odk-ui";

// Decided once: the shell a page runs in does not change while it is open,
// and Tauri's bridge is there before any script runs. Reading it per render
// would let a bridge installed later (a test's stub) swap the whole tree.
const DESKTOP_SHELL = isDesktopShell();
const RUNTIME_MODE = resolveRuntimeMode();
const EMBED_CHAT_MODE = isEmbedChatMode();
// The phone app on its own bundled screens: no computer is connected yet
const PHONE_WITHOUT_HUB = isTauriMobile() && isBundledOrigin();

preventIosFocusZoom();
installStaleChunkReloadHandler();

/** Only this successfully mounted subtree acknowledges the new UI, not its error boundary. */
function UiUpdateLifecycle() {
  useEffect(() => {
    if (!isTauri()) return;
    return startUiUpdateLifecycle();
  }, []);
  return null;
}

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
  reloadingForUpdate: boolean;
}

class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null, reloadingForUpdate: false };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    if (isStaleChunkError(error) && tryReloadForStaleChunk()) {
      return { error, reloadingForUpdate: true };
    }
    return { error, reloadingForUpdate: false };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("App render failed", error, info.componentStack);
  }

  private reload = () => {
    if (typeof location !== "undefined") {
      location.reload();
    }
  };

  render() {
    const { error, reloadingForUpdate } = this.state;
    if (reloadingForUpdate) {
      return <BootScreen step="hub" />;
    }
    if (!error) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen w-full flex-1 items-center justify-center bg-background px-6 py-10 font-sans text-foreground">
        <div className="flex w-full max-w-2xl flex-col gap-5">
          <div className="flex items-center justify-between gap-2">
            <Wordmark size={16} />
            <Badge variant="error">Unexpected error</Badge>
          </div>
          <div className="flex flex-col gap-1.5">
            <h1 className="m-0 text-2xl font-semibold tracking-tight text-foreground">
              Something went wrong
            </h1>
            <p className="m-0 text-sm text-muted-foreground">
              The interface hit an unexpected error. Reload to continue.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={this.reload}>
              Reload
            </Button>
            {getUiUpdateState().status?.enabled ? (
              <Button
                variant="outline"
                onClick={() => void recoverUi().catch(() => this.reload())}
              >
                Restore previous interface
              </Button>
            ) : null}
          </div>
          <CardFrame>
            <CardPanel className="max-h-72 overflow-auto">
              <pre className="m-0 whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">
                {error.message}
                {error.stack ? `\n\n${error.stack}` : ""}
              </pre>
            </CardPanel>
          </CardFrame>
        </div>
      </div>
    );
  }
}

function AuthGate() {
  const { isLoading, isAuthenticated } = useAuth();
  // Signed in to an Offdesk account with no computer of their own (accountSession.ts)
  const account = useAccountSession();
  const [connectingComputer, setConnectingComputer] = useState(false);
  // A computer this phone was paired with comes first: its screens say why it can't be reached
  const [savedHub, setSavedHub] = useState<boolean | null>(PHONE_WITHOUT_HUB ? null : false);
  useEffect(() => {
    if (!PHONE_WITHOUT_HUB) return;
    let gone = false;
    void import("@tauri-apps/api/core")
      .then(({ invoke }) => invoke<string | null>("mobile_hub_url"))
      .then((url) => !gone && setSavedHub(Boolean(url)))
      .catch(() => !gone && setSavedHub(false));
    return () => {
      gone = true;
    };
  }, []);
  const [spaceInviteToken, setSpaceInviteToken] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("space_invite")?.trim() || null;
  });

  useEffect(() => {
    if (typeof window !== "undefined" && window.location.pathname === "/auth") {
      window.history.replaceState({}, "", "/" + window.location.search + window.location.hash);
    }
  }, []);

  // The desktop app asks which machine this is before anything else, and
  // may have a hub to set up before there is anything to sign in to.
  if (DESKTOP_SHELL) {
    return (
      <Suspense fallback={<BootScreen step="signin" />}>
        <DesktopGate>
          <HomeScreen />
        </DesktopGate>
      </Suspense>
    );
  }

  if (isLoading) {
    return <BootScreen step="signin" />;
  }

  if (spaceInviteToken) {
    return (
      <Suspense fallback={<BootScreen step="signin" />}>
        <SpaceInviteAcceptCard
          token={spaceInviteToken}
          onCancel={() => {
            if (typeof window !== "undefined") {
              const url = new URL(window.location.href);
              url.searchParams.delete("space_invite");
              window.history.replaceState({}, "", url.pathname + url.search + url.hash);
            }
            setSpaceInviteToken(null);
          }}
          onAccepted={(spaceId) => {
            useOdkUiStore.getState().setActiveSpaceId(spaceId);
            setSpaceInviteToken(null);
          }}
        />
      </Suspense>
    );
  }

  if (!isAuthenticated) {
    if (PHONE_WITHOUT_HUB && account) {
      if (savedHub === null) return <BootScreen step="signin" />;
      if (!savedHub && !connectingComputer) {
        return (
          <Suspense fallback={<BootScreen step="signin" />}>
            <AccountHome session={account} onConnectComputer={() => setConnectingComputer(true)} />
          </Suspense>
        );
      }
    }
    return (
      <Suspense fallback={<BootScreen step="signin" />}>
        <LoginScreen
          onBackToAccount={
            PHONE_WITHOUT_HUB && account && !savedHub ? () => setConnectingComputer(false) : undefined
          }
        />
      </Suspense>
    );
  }

  return <HomeScreen />;
}

export default function RootLayout() {
  useLayoutEffect(() => {
    applyUiFontPreferences();
    return subscribeFontPreferences(applyUiFontPreferences);
  }, []);

  useEffect(() => startAndroidBackButtonBridge(), []);

  if (EMBED_CHAT_MODE) {
    return (
      <AppErrorBoundary>
        <QueryClientProvider client={odkQueryClient}>
          <I18nProvider>
            <ThemeProvider>
              <Suspense fallback={<BootScreen step="signin" />}>
                <EmbedChatShell />
              </Suspense>
            </ThemeProvider>
          </I18nProvider>
        </QueryClientProvider>
      </AppErrorBoundary>
    );
  }

  if (RUNTIME_MODE === "cloud-web") {
    return (
      <AppErrorBoundary>
        <QueryClientProvider client={odkQueryClient}>
          <I18nProvider>
            <ThemeProvider>
              <Suspense fallback={<BootScreen step="signin" />}>
                <CloudWebShell />
              </Suspense>
              <WorkspaceNoticeHost />
            </ThemeProvider>
          </I18nProvider>
        </QueryClientProvider>
      </AppErrorBoundary>
    );
  }

  return (
    <AppErrorBoundary>
      <QueryClientProvider client={odkQueryClient}>
        <I18nProvider>
          <ThemeProvider>
            <AuthProvider>
              <AuthGate />
              {isTauri() ? (
                <Suspense fallback={null}>
                  <AndroidUpdateNotification />
                  <IosUpdateNotification />
                  <DesktopUpdateNotification />
                </Suspense>
              ) : null}
              <WorkspaceNoticeHost />
              <UiUpdateLifecycle />
            </AuthProvider>
          </ThemeProvider>
        </I18nProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
