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
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useState,
  type ErrorInfo,
  type ReactNode,
} from "react";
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
import { isTauri } from "../lib/platform";
import { resolveRuntimeMode } from "../lib/runtimeMode";
import { ThemeProvider } from "../lib/theme";
import { I18nProvider } from "../lib/i18n";
import HomeScreen from "./index";
import LoginScreen from "./login";
import { SpaceInviteAcceptCard } from "../components/SpaceInviteAcceptCard.web";
import { useOdkUiStore } from "../lib/odkUiStore";

const CloudWebShell = lazy(() =>
  import("../components/cloud/CloudWebShell.web").then((module) => ({
    default: module.CloudWebShell,
  })),
);
const EmbedChatShell = lazy(() =>
  import("../components/embed/EmbedChatShell.web").then((module) => ({
    default: module.EmbedChatShell,
  })),
);
import { DesktopGate } from "../components/DesktopSetup.web";
import { BootScreen } from "../components/BootScreen.web";
import { AndroidUpdateNotification } from "../components/AndroidUpdateNotification";
import { DesktopUpdateNotification } from "../components/DesktopUpdateNotification.web";
import { IosUpdateNotification } from "../components/IosUpdateNotification";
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

preventIosFocusZoom();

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
}

class AppErrorBoundary extends Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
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
    const { error } = this.state;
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
      <DesktopGate>
        <HomeScreen />
      </DesktopGate>
    );
  }

  if (isLoading) {
    return <BootScreen step="signin" />;
  }

  if (spaceInviteToken) {
    return (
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
    );
  }

  if (!isAuthenticated) {
    return <LoginScreen />;
  }

  return <HomeScreen />;
}

export default function RootLayout() {
  useLayoutEffect(() => {
    applyUiFontPreferences();
    return subscribeFontPreferences(applyUiFontPreferences);
  }, []);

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
              <AndroidUpdateNotification />
              <IosUpdateNotification />
              <DesktopUpdateNotification />
              <WorkspaceNoticeHost />
              <UiUpdateLifecycle />
            </AuthProvider>
          </ThemeProvider>
        </I18nProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
