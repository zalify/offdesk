import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AlertCircle, Globe, RefreshCw, Wifi } from "lucide-react";
import { cn } from "@/lib/cn";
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
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";
import {
  connectionRoutesSnapshot,
  refreshConnectionRoutes,
  routeLatencyLabel,
  secureConnectionStatus,
  subscribeConnectionRoutes,
  switchConnectionRoute,
  type CheckedRoute,
} from "../lib/secureTransport";

function formatRouteHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host || url;
  } catch {
    return url.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }
}

/** Also lives on recovery: a dead LAN connection must not hide remote access. */
export function ConnectionRoutesPanel({ onSwitched }: { onSwitched?: () => void }) {
  const report = useSyncExternalStore(
    subscribeConnectionRoutes,
    connectionRoutesSnapshot,
    connectionRoutesSnapshot,
  );
  const [checking, setChecking] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  const busy = useRef(false);

  const refresh = async () => {
    if (busy.current) return;
    busy.current = true;
    setChecking(true);
    setError(null);
    try {
      await refreshConnectionRoutes();
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      busy.current = false;
      if (mounted.current) setChecking(false);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const visible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const online = () => void refresh();
    window.addEventListener("online", online);
    window.addEventListener("offline", online);
    document.addEventListener("visibilitychange", visible);
    return () => {
      mounted.current = false;
      window.removeEventListener("online", online);
      window.removeEventListener("offline", online);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);

  const current =
    report?.status.endpoint.hub_url ??
    secureConnectionStatus()?.endpoint.hub_url;
  const routes: CheckedRoute[] =
    report?.routes ??
    (secureConnectionStatus()?.routes ?? []).map((route) => ({
      ...route,
      available: false,
    }));

  const choose = async (url: string) => {
    if (busy.current) return;
    busy.current = true;
    setSwitching(true);
    setError(null);
    try {
      await switchConnectionRoute(url);
      onSwitched?.();
    } catch (e) {
      if (mounted.current) setError(String(e));
    } finally {
      busy.current = false;
      if (mounted.current) setSwitching(false);
    }
  };

  return (
    <div
      data-testid="connection-routes"
      className="flex flex-col gap-3 font-sans text-foreground"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="m-0 text-sm font-semibold text-foreground">
          Connection method
        </h2>
        <Button
          variant="outline"
          size="sm"
          disabled={checking || switching}
          onClick={() => void refresh()}
        >
          <RefreshCw
            className={cn(checking && "animate-spin")}
            aria-hidden="true"
          />
          <span>{checking ? "Checking…" : "Check again"}</span>
        </Button>
      </div>

      {(["local", "remote"] as const).map((kind) => {
        const isLocal = kind === "local";
        const candidates = routes.filter((route) => route.kind === kind);
        const label = isLocal ? "Local network" : "Remote connection";
        const description = isLocal
          ? "Use when your phone and computer are on the same network."
          : "Use with mobile data or another Wi-Fi network.";

        return (
          <CardFrame key={kind}>
            <CardFrameHeader>
              <CardFrameTitle className="flex items-center gap-2">
                {isLocal ? (
                  <Wifi
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                ) : (
                  <Globe
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
                <span>{label}</span>
              </CardFrameTitle>
              <CardFrameDescription>{description}</CardFrameDescription>
            </CardFrameHeader>

            <CardPanel className="overflow-hidden p-0">
              {candidates.length === 0 ? (
                <div className="px-4 py-3 text-xs text-muted-foreground">
                  {checking
                    ? "Checking…"
                    : report?.discovery_available
                      ? "Not configured"
                      : "No saved address"}
                </div>
              ) : (
                <div className="divide-y divide-border">
                  {candidates.map((route) => {
                    const active =
                      route.hub_url.replace(/\/$/, "") ===
                      current?.replace(/\/$/, "");
                    // Latency from this check shows as its routes land; the last check's stays hidden meanwhile.
                    const latency =
                      checking && !report?.partial
                        ? null
                        : routeLatencyLabel(route, routes);
                    const disabled =
                      checking ||
                      switching ||
                      !route.available ||
                      (active && !onSwitched);
                    const hostLabel = formatRouteHost(route.hub_url);

                    return (
                      <UnstyledAction
                        key={route.hub_url}
                        disabled={disabled}
                        onClick={() => void choose(route.hub_url)}
                        aria-label={`${label}: ${route.hub_url}`}
                        aria-current={active ? "true" : undefined}
                        title={route.hub_url}
                        className={cn(
                          "flex min-h-12 w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition-colors",
                          active && route.available
                            ? "bg-muted/50"
                            : "bg-card",
                          !disabled && "hover:bg-accent/60",
                          disabled && "cursor-default",
                        )}
                      >
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <div className="flex min-w-0 items-center gap-2">
                            <StatusDot
                              tone={
                                checking
                                  ? "idle"
                                  : route.available
                                    ? "ok"
                                    : "offline"
                              }
                              size="xs"
                            />
                            <span
                              className={cn(
                                "truncate font-mono text-xs leading-snug",
                                route.available
                                  ? "font-medium text-foreground"
                                  : "font-normal text-muted-foreground",
                              )}
                            >
                              {hostLabel}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 pl-3.5 text-xs text-muted-foreground tabular-nums">
                            {checking && !report?.partial ? (
                              <span>Checking…</span>
                            ) : latency ? (
                              <span data-testid="route-latency">{latency}</span>
                            ) : !route.available ? (
                              <span>
                                {isLocal
                                  ? "Not reachable on this network"
                                  : "Not reachable"}
                              </span>
                            ) : (
                              <span>Reachable</span>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0">
                          {checking ? (
                            <Badge variant="outline">Checking…</Badge>
                          ) : !route.available ? (
                            active ? (
                              <Badge variant="warning">
                                Selected · Unreachable
                              </Badge>
                            ) : (
                              <Badge
                                variant="outline"
                                className="text-muted-foreground"
                              >
                                Unreachable
                              </Badge>
                            )
                          ) : active ? (
                            <Badge variant="default">Current</Badge>
                          ) : (
                            <Badge variant="success">Available</Badge>
                          )}
                        </div>
                      </UnstyledAction>
                    );
                  })}
                </div>
              )}
            </CardPanel>
          </CardFrame>
        );
      })}

      <p role="status" className="m-0 text-xs leading-relaxed text-muted-foreground">
        {switching
          ? "Switching connection…"
          : "Switch without pairing again. Your terminals stay running."}
      </p>

      {report && !report.discovery_available ? (
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">
          Showing saved addresses. To find new connections, make sure your Hub
          is reachable and up to date.
        </p>
      ) : null}

      {error ? (
        <Alert variant="error">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
