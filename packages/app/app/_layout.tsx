import "../global.css";
import { UiUpdateLifecycle } from "../components/UiUpdateNotification";
import { getUiUpdateState, recoverUi } from "../lib/uiUpdates";
import "../lib/legacyStorageMigration";
// Before Expo Router mounts: its popstate listener must come second.
import "../lib/samePagePops";
import { Component, useLayoutEffect, type ErrorInfo, type ReactNode } from "react";
import { applyUiFontPreferences, subscribeFontPreferences } from "../lib/fontPreferences";
import { preventIosFocusZoom } from "../lib/iosFocusZoom";
import { installGlobalFileDropGuard } from "../lib/fileDropGuard";
import { Slot } from "expo-router";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { QueryClientProvider } from "@tanstack/react-query";
import { odkQueryClient } from "../lib/queryClient";
import { AuthProvider, useAuth } from "../lib/auth";
import { isDesktopShell } from "../lib/desktopHub";
import { ThemeProvider } from "../lib/theme";
import { I18nProvider } from "../lib/i18n";
import LoginScreen from "./login";
import { DesktopGate } from "../components/DesktopSetup.web";
import { BootScreen } from "../components/BootScreen.web";
import { AndroidUpdateNotification } from "../components/AndroidUpdateNotification";
import { IosUpdateNotification } from "../components/IosUpdateNotification";

// Decided once: the shell a page runs in does not change while it is open,
// and Tauri's bridge is there before any script runs. Reading it per render
// would let a bridge installed later (a test's stub) swap the whole tree.
const DESKTOP_SHELL = isDesktopShell();

preventIosFocusZoom();
installGlobalFileDropGuard();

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
        <div className="flex w-full max-w-2xl flex-col gap-4">
          <div className="font-display text-sm text-danger">
            error: the app stopped
          </div>
          <div className="font-display text-3xl font-semibold tracking-tight text-foreground">
            Something went wrong
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="cursor-pointer rounded-lg border-0 bg-brand px-5 py-2.5 font-sans text-sm font-semibold text-on-brand"
              onClick={this.reload}
            >
              Reload
            </button>
            {getUiUpdateState().status?.enabled ? (
              <button
                type="button"
                className="cursor-pointer rounded-lg border border-border bg-surface px-5 py-2.5 font-sans text-sm text-foreground"
                onClick={() => void recoverUi().catch(() => this.reload())}
              >
                Restore previous interface
              </button>
            ) : null}
          </div>
          <div className="mt-4 w-full overflow-auto rounded-lg border border-border-outline bg-surface p-4">
            <pre className="m-0 whitespace-pre-wrap font-mono text-xs text-foreground-muted">
              {error.message}
              {error.stack ? `\n\n${error.stack}` : ""}
            </pre>
          </div>
        </div>
      </div>
    );
  }
}

function AuthGate() {
  const { isLoading, isAuthenticated } = useAuth();

  // The desktop app asks which machine this is before anything else, and
  // may have a hub to set up before there is anything to sign in to.
  if (DESKTOP_SHELL) {
    return (
      <DesktopGate>
        <Slot />
      </DesktopGate>
    );
  }

  if (isLoading) {
    return <BootScreen step="signin" />;
  }

  if (!isAuthenticated) {
    return <LoginScreen />;
  }

  return <Slot />;
}

export default function RootLayout() {
  useLayoutEffect(() => {
    applyUiFontPreferences();
    return subscribeFontPreferences(applyUiFontPreferences);
  }, []);
  return (
    <AppErrorBoundary>
      <QueryClientProvider client={odkQueryClient}>
        <SafeAreaProvider>
          <I18nProvider>
            <ThemeProvider>
              <AuthProvider>
                <AuthGate />
                <AndroidUpdateNotification />
                <IosUpdateNotification />
                <UiUpdateLifecycle />
              </AuthProvider>
            </ThemeProvider>
          </I18nProvider>
        </SafeAreaProvider>
      </QueryClientProvider>
    </AppErrorBoundary>
  );
}
