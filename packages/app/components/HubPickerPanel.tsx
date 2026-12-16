import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Globe,
  Plus,
  QrCode,
  RefreshCw,
  Server,
  Wifi,
} from "lucide-react";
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
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
  Input,
  NavRow,
  Spinner,
  StatusDot,
  UnstyledAction,
} from "@/components/odk-ui";
import { isTauriMobile } from "../lib/platform";
import { scanWithCleanup } from "../lib/scanLifecycle";
import {
  checkSavedHub,
  openSavedHub,
  withCheckedRoute,
  pairAndOpenHub,
  pairingIdentity,
  removeSavedHub,
  renameSavedHub,
  routeLatencyLabel,
  savedHubs,
  secureConnectionStatus,
  type RouteReport,
  type SavedHub,
  type SecureStatus,
} from "../lib/secureTransport";

const errorText = (error: unknown) =>
  error instanceof Error
    ? error.message
    : typeof error === "string"
      ? error
      : "Could not complete this action. Try again.";

function formatHost(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  }
}

/** A name that's only an address (the default, kept by older pairings after the Hub moved)
 * shows where the Hub is now; a name the person gave shows as is. */
function hubLabel(hub: SavedHub) {
  return /^https?:\/\//.test(hub.name)
    ? formatHost(hub.status.endpoint.hub_url)
    : hub.name;
}

/** Bundled App only. The picker remains usable when the active Hub is offline. */
export function HubPickerPanel({ initialUri = "" }: { initialUri?: string }) {
  const [hubs, setHubs] = useState<SavedHub[]>([]);
  const [selected, setSelected] = useState<SavedHub | null>(null);
  const [adding, setAdding] = useState(Boolean(initialUri));
  const [uri, setUri] = useState(initialUri);
  const [identity, setIdentity] = useState<SecureStatus["endpoint"] | null>(
    null,
  );
  const [report, setReport] = useState<RouteReport | null>(null);
  const [name, setName] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>("Loading saved Hubs…");
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  const operation = useRef(false);
  const active = secureConnectionStatus()?.endpoint.public_key;

  const run = async (statusLabel: string, action: () => Promise<void>) => {
    if (operation.current) return;
    operation.current = true;
    setBusy(statusLabel);
    setError(null);
    try {
      await action();
    } catch (cause) {
      if (mounted.current) setError(errorText(cause));
    } finally {
      operation.current = false;
      if (mounted.current) setBusy(null);
    }
  };

  useEffect(() => {
    mounted.current = true;
    void run("Loading saved Hubs…", async () => {
      const result = await savedHubs();
      if (mounted.current) setHubs(Array.isArray(result) ? result : []);
      if (initialUri) {
        const endpoint = await pairingIdentity(initialUri);
        if (mounted.current) setIdentity(endpoint);
      }
    });
    return () => {
      mounted.current = false;
    };
  }, []);

  const check = (hub: SavedHub) =>
    run("Checking connections…", async () => {
      setReport(null);
      const result = await checkSavedHub(
        hub.status.endpoint.public_key,
        (route) => {
          if (mounted.current) {
            setReport((partial) =>
              withCheckedRoute(
                partial ?? {
                  status: hub.status,
                  discovery_available: false,
                  routes: [],
                },
                route,
              ),
            );
          }
        },
      );
      if (mounted.current) setReport(result);
    });

  const back = () => {
    setSelected(null);
    setAdding(false);
    setIdentity(null);
    setUri("");
    setError(null);
    setReport(null);
    setConfirmRemove(false);
    setManageOpen(false);
  };

  const scan = () =>
    run("Opening camera…", async () => {
      const { scan: runScan, cancel, Format, checkPermissions, requestPermissions } =
        await import("@tauri-apps/plugin-barcode-scanner");
      let permission = await checkPermissions();
      if (permission !== "granted") permission = await requestPermissions();
      if (permission !== "granted") {
        throw new Error(
          "Allow Camera in your phone’s app settings, or paste the pairing link below.",
        );
      }
      const result = await scanWithCleanup(
        () => runScan({ windowed: false, formats: [Format.QRCode] }),
        cancel,
      );
      const scanned = result.content?.trim();
      if (!scanned || !mounted.current) return;
      setUri(scanned);
      setIdentity(null);
      const endpoint = await pairingIdentity(scanned);
      if (mounted.current) setIdentity(endpoint);
    });

  return (
    <div
      data-testid="hub-picker"
      className="flex flex-col gap-4 font-sans text-foreground"
    >
      {adding || selected ? (
        <div>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy !== null}
            onClick={back}
          >
            <ArrowLeft aria-hidden="true" />
            <span>Saved Hubs</span>
          </Button>
        </div>
      ) : null}

      {!adding && !selected ? (
        <>
          <p className="m-0 text-xs leading-relaxed text-muted-foreground">
            Choose a Hub, then its connection. Your terminals keep running when
            you switch.
          </p>

          {hubs.length > 0 ? (
            <CardFrame>
              <CardPanel className="flex flex-col gap-1 p-1.5">
                {hubs.map((hub) => {
                  const current = hub.status.endpoint.public_key === active;
                  return (
                    <NavRow
                      key={hub.status.endpoint.public_key}
                      active={current}
                      density="comfortable"
                      disabled={busy !== null}
                      onClick={() => {
                        setSelected(hub);
                        setName(hub.name);
                        void check(hub);
                      }}
                      leading={
                        <StatusDot
                          tone={current ? "ok" : "idle"}
                          size="sm"
                        />
                      }
                      trailing={
                        <ChevronRight
                          className="size-4 shrink-0 text-muted-foreground"
                          aria-hidden="true"
                        />
                      }
                    >
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate font-medium text-foreground">
                          {hubLabel(hub)}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {current ? "Current Hub · " : "Saved · "}Encrypted
                          pairing
                        </span>
                      </span>
                    </NavRow>
                  );
                })}
              </CardPanel>
            </CardFrame>
          ) : null}

          {!hubs.length && !busy ? (
            <CardFrame>
              <CardPanel className="text-xs leading-relaxed text-muted-foreground">
                No saved Hubs yet. Open Settings → Phone on your Hub’s computer
                to get its encrypted pairing code.
              </CardPanel>
            </CardFrame>
          ) : null}

          <Button
            variant="outline"
            fullWidth
            disabled={busy !== null}
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden="true" />
            <span>Add a Hub</span>
          </Button>
        </>
      ) : null}

      {selected ? (
        <>
          <div className="flex flex-col gap-1">
            <h2 className="m-0 truncate text-lg font-semibold tracking-tight text-foreground">
              {selected.name === selected.status.endpoint.hub_url
                ? formatHost(selected.name)
                : selected.name}
            </h2>
            <p className="m-0 text-xs leading-relaxed text-muted-foreground">
              Select a reachable connection. We verify the saved Hub identity
              before switching.
            </p>
          </div>

          {(["local", "remote"] as const).map((kind) => {
            const isLocal = kind === "local";
            const routes =
              report?.routes.filter((route) => route.kind === kind) ?? [];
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
                    <span>
                      {isLocal ? "Local network" : "Remote connection"}
                    </span>
                  </CardFrameTitle>
                  <CardFrameDescription>
                    {isLocal
                      ? "Your phone and Hub must share a network."
                      : "Use mobile data or another Wi-Fi network."}
                  </CardFrameDescription>
                </CardFrameHeader>
                <CardPanel className="overflow-hidden p-0">
                  {!routes.length ? (
                    <div className="px-4 py-3 text-xs text-muted-foreground">
                      {busy
                        ? "Checking…"
                        : !report
                          ? "Check connections to see available addresses."
                          : report.discovery_available
                            ? "Not configured on this Hub."
                            : "No saved address. Reconnect to your Hub to discover one."}
                    </div>
                  ) : (
                    <div className="divide-y divide-border">
                      {routes.map((route) => {
                        const latency = routeLatencyLabel(
                          route,
                          report?.routes ?? [],
                        );
                        const disabled = busy !== null || !route.available;
                        return (
                          <UnstyledAction
                            key={route.hub_url}
                            disabled={disabled}
                            title={route.hub_url}
                            onClick={() =>
                              void run("Connecting to Hub…", () =>
                                openSavedHub(
                                  selected.status.endpoint.public_key,
                                  route.hub_url,
                                ),
                              )
                            }
                            className={cn(
                              "flex min-h-12 w-full items-center justify-between gap-2.5 px-3.5 py-2.5 text-left transition-colors",
                              !disabled && "hover:bg-accent/60",
                              disabled && "cursor-default",
                            )}
                          >
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <div className="flex min-w-0 items-center gap-2">
                                <StatusDot
                                  tone={route.available ? "ok" : "offline"}
                                  size="xs"
                                />
                                <span
                                  className={cn(
                                    "truncate font-mono text-xs",
                                    route.available
                                      ? "font-medium text-foreground"
                                      : "text-muted-foreground",
                                  )}
                                >
                                  {formatHost(route.hub_url)}
                                </span>
                              </div>
                              <div className="pl-3.5 text-xs text-muted-foreground tabular-nums">
                                {latency ? (
                                  <span data-testid="route-latency">
                                    {latency}
                                  </span>
                                ) : route.available ? (
                                  <span>Reachable</span>
                                ) : (
                                  <span>Unreachable on this network</span>
                                )}
                              </div>
                            </div>
                            <Badge
                              variant={route.available ? "default" : "outline"}
                              className={cn(
                                !route.available && "text-muted-foreground",
                              )}
                            >
                              {route.available ? "Connect" : "Unreachable"}
                            </Badge>
                          </UnstyledAction>
                        );
                      })}
                    </div>
                  )}
                </CardPanel>
              </CardFrame>
            );
          })}

          {report?.machines?.length ? (
            <CardFrame>
              <CardFrameHeader>
                <CardFrameTitle className="flex items-center gap-2">
                  <Server
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span>Machines in this Hub</span>
                </CardFrameTitle>
                <CardFrameDescription>
                  After connecting, choose a machine from the switcher.
                </CardFrameDescription>
              </CardFrameHeader>
              <CardPanel className="flex flex-col gap-1.5">
                {report.machines.map((machine, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="truncate font-medium text-foreground">
                      {machine.name}
                    </span>
                    <Badge variant="secondary">{machine.os}</Badge>
                  </div>
                ))}
              </CardPanel>
            </CardFrame>
          ) : null}

          <Button
            variant="outline"
            fullWidth
            disabled={busy !== null}
            onClick={() => void check(selected)}
          >
            <RefreshCw aria-hidden="true" />
            <span>Check again</span>
          </Button>

          <CardFrame>
            <Collapsible open={manageOpen} onOpenChange={setManageOpen}>
              <CollapsibleTrigger
                render={
                  <UnstyledAction className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left text-xs font-medium text-foreground" />
                }
              >
                <span>Hub name and saved pairing</span>
                <ChevronDown
                  className={cn(
                    "size-4 shrink-0 text-muted-foreground transition-transform",
                    manageOpen && "rotate-180",
                  )}
                  aria-hidden="true"
                />
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <CardPanel className="flex flex-col gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="saved-hub-name"
                      className="text-xs font-medium text-foreground"
                    >
                      Hub name
                    </label>
                    <Input
                      id="saved-hub-name"
                      value={name}
                      maxLength={60}
                      onChange={(e) => setName(e.target.value)}
                    />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy !== null || !name.trim()}
                    onClick={() =>
                      void run("Saving name…", async () => {
                        await renameSavedHub(
                          selected.status.endpoint.public_key,
                          name,
                        );
                        const result = await savedHubs();
                        if (mounted.current) {
                          setHubs(result);
                          setSelected(
                            result.find(
                              (h) =>
                                h.status.endpoint.public_key ===
                                selected.status.endpoint.public_key,
                            ) ?? null,
                          );
                        }
                      })
                    }
                  >
                    Save name
                  </Button>
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">
                      Hub identity
                    </span>
                    <code className="break-all rounded-md bg-muted px-2.5 py-1.5 font-mono text-[11px] text-foreground">
                      {selected.status.endpoint.public_key}
                    </code>
                  </div>
                  {selected.status.endpoint.public_key !== active &&
                  !confirmRemove ? (
                    <Button
                      variant="destructive-outline"
                      size="sm"
                      disabled={busy !== null}
                      onClick={() => setConfirmRemove(true)}
                    >
                      Remove saved Hub
                    </Button>
                  ) : null}
                  {confirmRemove ? (
                    <div className="flex flex-col gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3">
                      <p className="m-0 text-xs leading-relaxed text-muted-foreground">
                        Remove this pairing from this device? You’ll need to
                        pair again to return. Running terminals and other
                        devices stay connected.
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="destructive"
                          size="sm"
                          disabled={busy !== null}
                          onClick={() =>
                            void run("Removing saved Hub…", async () => {
                              await removeSavedHub(
                                selected.status.endpoint.public_key,
                              );
                              const result = await savedHubs();
                              if (mounted.current) {
                                setHubs(result);
                                back();
                              }
                            })
                          }
                        >
                          Remove from this device
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy !== null}
                          onClick={() => setConfirmRemove(false)}
                        >
                          Keep Hub
                        </Button>
                      </div>
                    </div>
                  ) : null}
                </CardPanel>
              </CollapsiblePanel>
            </Collapsible>
          </CardFrame>
        </>
      ) : null}

      {adding ? (
        <>
          <h2 className="m-0 text-lg font-semibold tracking-tight text-foreground">
            {identity ? "Confirm your Hub" : "Add a Hub"}
          </h2>

          {identity ? (
            <>
              <CardFrame>
                <CardPanel className="flex flex-col gap-2">
                  <div className="truncate font-mono text-sm font-medium text-foreground" title={identity.hub_url}>
                    {formatHost(identity.hub_url)}
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">
                      Hub identity
                    </span>
                    <code className="break-all rounded-md bg-muted px-2.5 py-1.5 font-mono text-xs text-foreground">
                      {identity.public_key}
                    </code>
                  </div>
                </CardPanel>
              </CardFrame>

              <p className="m-0 text-xs leading-relaxed text-muted-foreground">
                Check this address and identity against the pairing screen on
                your computer. Pairing gives this device access to its
                terminals.
              </p>

              {hubs.some(
                (hub) =>
                  hub.status.endpoint.public_key === identity.public_key,
              ) ? (
                <Alert variant="info">
                  <AlertDescription>
                    This Hub is already saved. Pairing again replaces its saved
                    pairing on this device.
                  </AlertDescription>
                </Alert>
              ) : null}

              <div className="flex flex-col gap-2">
                <Button
                  variant="primary"
                  fullWidth
                  disabled={busy !== null}
                  onClick={() =>
                    void run("Pairing with Hub…", () => pairAndOpenHub(uri))
                  }
                >
                  Pair and connect
                </Button>
                <Button
                  variant="ghost"
                  fullWidth
                  disabled={busy !== null}
                  onClick={() => {
                    setIdentity(null);
                    setUri("");
                  }}
                >
                  Use another code
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="m-0 text-xs leading-relaxed text-muted-foreground">
                On the Hub computer, open Settings → Phone. Use the encrypted
                App code. Your existing Hubs stay saved.
              </p>

              {isTauriMobile() ? (
                <Button
                  variant="primary"
                  fullWidth
                  disabled={busy !== null}
                  onClick={() => void scan()}
                >
                  <QrCode aria-hidden="true" />
                  <span>Scan QR Code</span>
                </Button>
              ) : null}

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="hub-picker-pairing-uri"
                  className="text-xs font-medium text-foreground"
                >
                  Or paste the pairing link
                </label>
                <Input
                  id="hub-picker-pairing-uri"
                  type="text"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={uri}
                  onChange={(e) => setUri(e.target.value)}
                  placeholder="offdesk://pair?…"
                />
              </div>

              <Button
                variant="outline"
                fullWidth
                disabled={busy !== null || !uri.trim()}
                onClick={() =>
                  void run("Reading pairing code…", async () => {
                    const cleaned = uri.replace(/\s+/g, "");
                    const result = await pairingIdentity(cleaned);
                    if (mounted.current) {
                      setUri(cleaned);
                      setIdentity(result);
                    }
                  })
                }
              >
                Continue
              </Button>
            </>
          )}
        </>
      ) : null}

      {busy ? (
        <div
          role="status"
          className="flex items-center gap-2 text-xs text-muted-foreground"
        >
          <Spinner className="size-3.5" />
          <span>{busy}</span>
        </div>
      ) : null}

      {error ? (
        <Alert variant="error">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>
            {error}
            {active ? " Your current Hub is still selected." : ""}
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
