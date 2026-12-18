import React, { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  Check,
  Globe,
  HelpCircle,
  Laptop,
  Loader2,
  RefreshCw,
  Wifi,
  WifiOff,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import {
  connectionRoutesSnapshot,
  isSecureConnection,
  refreshConnectionRoutes,
  routeLatencyLabel,
  subscribeConnectionRoutes,
  switchConnectionRoute,
  useSecureConnectionStatus,
  type CheckedRoute,
} from "@/lib/secureTransport";
import {
  Badge,
  Button,
  Dialog,
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  MachineModelUsagePanel,
} from "@/components/odk-ui";
import { useMachineModelUsage } from "@/lib/useMachineModelUsage";

export interface PrecisionConnectionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machines?: readonly { id: string; name: string; online: boolean }[];
}

export function isLocalHubUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return true;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host.endsWith(".local") ||
      host.endsWith(".ts.net")
    ) {
      return true;
    }
    if (
      host.startsWith("192.168.") ||
      host.startsWith("10.") ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^100\.(6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\./.test(host)
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function normalizeManualLanUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (!parsed.hostname) return null;
    if (!parsed.port && !/^https:\/\//i.test(trimmed)) {
      parsed.port = "4317";
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function formatHost(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function PrecisionConnectionDialog({
  open,
  onOpenChange,
  machines = [],
}: PrecisionConnectionDialogProps) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";

  const secureStatus = useSecureConnectionStatus();
  const report = useSyncExternalStore(
    subscribeConnectionRoutes,
    connectionRoutesSnapshot,
    () => null,
  );
  const secure = isSecureConnection();

  const [checking, setChecking] = useState(false);
  const [switchingUrl, setSwitchingUrl] = useState<string | null>(null);
  const [showManualLan, setShowManualLan] = useState(false);
  const [manualLanInput, setManualLanInput] = useState("");
  const modelUsage = useMachineModelUsage(open);
  const [error, setError] = useState<string | null>(null);

  const activeUrl =
    secureStatus?.endpoint.hub_url ??
    (typeof window !== "undefined" ? window.location.origin : "");
  const activeIsLocal = isLocalHubUrl(activeUrl);

  const handleCheck = useCallback(async () => {
    if (!secure) return;
    setChecking(true);
    setError(null);
    try {
      await refreshConnectionRoutes();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "测速失败，请重试"
            : "Failed to check connection routes",
      );
    } finally {
      setChecking(false);
    }
  }, [isZh, secure]);

  // Auto-probe routes whenever dialog opens in encrypted App mode
  useEffect(() => {
    if (open && secure) {
      void handleCheck();
    }
  }, [handleCheck, open, secure]);

  const handleSwitch = async (route: CheckedRoute) => {
    if (switchingUrl || route.hub_url === activeUrl) return;
    setSwitchingUrl(route.hub_url);
    setError(null);
    try {
      await switchConnectionRoute(route.hub_url);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "切换线路失败"
            : "Failed to switch route",
      );
    } finally {
      setSwitchingUrl(null);
    }
  };

  const handleManualLanConnect = async () => {
    const normalized = normalizeManualLanUrl(manualLanInput);
    if (!normalized) {
      setError(
        isZh
          ? "请输入有效的局域网地址，例如 192.168.1.229:4317"
          : "Enter a valid LAN address, e.g. 192.168.1.229:4317",
      );
      return;
    }
    setSwitchingUrl(normalized);
    setError(null);
    try {
      await switchConnectionRoute(normalized);
      setShowManualLan(false);
      setManualLanInput("");
      await refreshConnectionRoutes().catch(() => {});
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isZh
            ? "无法连接到该局域网地址，请确认手机与电脑在同一 Wi-Fi 且 Hub 正在运行"
            : "Could not reach that LAN address. Check Wi-Fi and make sure the Hub is running.",
      );
    } finally {
      setSwitchingUrl(null);
    }
  };

  const routes = report?.routes ?? [];
  const localRoutes = routes.filter((r) => r.kind === "local");
  const remoteRoutes = routes.filter((r) => r.kind === "remote");
  const lanUnavailable =
    !checking &&
    (localRoutes.length === 0 || localRoutes.every((r) => !r.available));

  const renderRouteGroup = (
    kind: "local" | "remote",
    groupRoutes: CheckedRoute[],
  ) => {
    const isLocal = kind === "local";
    return (
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary">
            {isLocal ? (
              <Wifi size={13} strokeWidth={1.9} />
            ) : (
              <Globe size={13} strokeWidth={1.9} />
            )}
            <span>
              {isLocal
                ? isZh
                  ? "WLAN / 局域网直连"
                  : "Local Network (WLAN / LAN)"
                : isZh
                  ? "云端加密中继 (Cloud Relay)"
                  : "Cloud Encrypted Relay"}
            </span>
          </span>
          <span className="text-[11px] text-foreground-muted">
            {isLocal
              ? isZh
                ? "同 Wi-Fi 下最快"
                : "Fastest on same Wi-Fi"
              : isZh
                ? "外网 / 5G 可用"
                : "Works anywhere"}
          </span>
        </div>

        {groupRoutes.length === 0 ? (
          <div className="rounded-xl border border-border-outline bg-background px-3 py-2.5 text-xs text-foreground-muted">
            {checking
              ? isZh
                ? "正在探测可用线路…"
                : "Probing routes…"
              : isLocal
                ? isZh
                  ? "未发现局域网直连地址（请确认手机与 Mac mini 在同一局域网，或重新测速）。"
                  : "No local network route discovered."
                : isZh
                  ? "未配置云端中继地址。"
                  : "No remote relay route configured."}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            {groupRoutes.map((route) => {
              const isCurrent =
                route.hub_url.replace(/\/+$/, "") ===
                activeUrl.replace(/\/+$/, "");
              const latency = routeLatencyLabel(route, routes);
              const isBusy = switchingUrl === route.hub_url;
              return (
                <div
                  key={route.hub_url}
                  className={cn(
                    "flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 transition-colors",
                    isCurrent
                      ? "border-brand bg-card ring-1 ring-brand/20 shadow-xs/5"
                      : "border-border-outline bg-background",
                  )}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={cn(
                          "h-2 w-2 shrink-0 rounded-full",
                          route.available
                            ? "bg-success"
                            : "bg-foreground-muted/50",
                        )}
                      />
                      <span className="truncate font-mono text-xs font-medium text-foreground">
                        {formatHost(route.hub_url)}
                      </span>
                    </div>
                    <span className="pl-3.5 text-[11px] text-foreground-muted">
                      {!route.available
                        ? isZh
                          ? "当前网络不可达"
                          : "Unreachable on this network"
                        : latency
                          ? `${latency}`
                          : isZh
                            ? "可用"
                            : "Reachable"}
                    </span>
                  </div>

                  {isCurrent ? (
                    <Badge variant="neutral" className="shrink-0 gap-1">
                      <Check size={11} strokeWidth={2.5} />
                      <span>{isZh ? "当前使用" : "Active"}</span>
                    </Badge>
                  ) : (
                    <Button
                      variant={isLocal ? "default" : "outline"}
                      size="xs"
                      disabled={!route.available || Boolean(switchingUrl)}
                      onClick={() => void handleSwitch(route)}
                    >
                      {isBusy ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : null}
                      <span>
                        {isBusy
                          ? isZh
                            ? "切换中…"
                            : "Switching…"
                          : isLocal
                            ? isZh
                              ? "切到直连"
                              : "Use LAN"
                            : isZh
                              ? "切到中继"
                              : "Use Relay"}
                      </span>
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {isLocal && lanUnavailable ? (
          <div
            data-testid="lan-reconnect-guidance"
            className="flex flex-col gap-2.5 rounded-xl border border-warning/30 bg-warning/5 p-3 text-xs"
          >
            <div className="flex items-start gap-2">
              <WifiOff
                size={14}
                strokeWidth={1.9}
                className="mt-0.5 shrink-0 text-warning"
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="font-semibold text-foreground">
                  {isZh
                    ? "局域网直连不可用？按以下步骤重连"
                    : "LAN direct unreachable? How to reconnect"}
                </span>
                <ol className="m-0 list-decimal space-y-1 pl-4 text-[11.5px] leading-relaxed text-foreground-secondary">
                  <li>
                    {isZh
                      ? "确认手机与电脑已连入同一个 Wi-Fi（当前如在 5G / 蜂窝网络，请先切回 Wi-Fi）。"
                      : "Connect your phone and computer to the same Wi-Fi network (switch off 5G/cellular-only)."}
                  </li>
                  <li>
                    {isZh
                      ? "确认电脑端 Offdesk Hub 正在运行，且手机已开启 Offdesk 的「本地网络」权限。"
                      : "Ensure Offdesk Hub is running on your computer and Local Network permission is enabled."}
                  </li>
                  <li>
                    {isZh
                      ? "若电脑局域网 IP 已变化，点击下方「重新检测」或直接输入新 IP 连接（也可在设置中重新扫码配对）。"
                      : "If your computer's LAN IP changed, tap Re-check, enter the new IP below, or re-pair via QR in Settings."}
                  </li>
                </ol>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pl-5">
              <Button
                type="button"
                variant="outline"
                size="xs"
                disabled={checking}
                onClick={() => void handleCheck()}
                className="gap-1 bg-surface"
              >
                <RefreshCw
                  size={11}
                  className={cn(checking && "animate-spin")}
                />
                <span>{isZh ? "重新检测直连" : "Re-check LAN"}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => {
                  setShowManualLan((prev) => !prev);
                  if (!manualLanInput && localRoutes[0]) {
                    setManualLanInput(formatHost(localRoutes[0].hub_url));
                  }
                }}
                className="gap-1 text-foreground-secondary"
              >
                <HelpCircle size={11} />
                <span>
                  {showManualLan
                    ? isZh
                      ? "收起手动输入"
                      : "Hide manual IP"
                    : isZh
                      ? "手动输入局域网 IP"
                      : "Enter LAN IP manually"}
                </span>
              </Button>
            </div>

            {showManualLan ? (
              <div className="flex items-center gap-2 pl-5">
                <div className="min-w-0 flex-1">
                  <Input
                    size="sm"
                    value={manualLanInput}
                    onChange={(e) => setManualLanInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        void handleManualLanConnect();
                      }
                    }}
                    placeholder="192.168.1.229:4317"
                    className="font-mono text-xs"
                  />
                </div>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  disabled={Boolean(switchingUrl) || !manualLanInput.trim()}
                  onClick={() => void handleManualLanConnect()}
                  className="shrink-0"
                >
                  {switchingUrl ? (
                    <Loader2 size={12} className="animate-spin" />
                  ) : null}
                  <span>{isZh ? "连接" : "Connect"}</span>
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      className="max-w-lg"
      data-testid="precision-connection-dialog"
    >
      <DialogHeader>
        <DialogTitle>{isZh ? "Hub 连接与线路切换" : "Hub Connection & Routes"}</DialogTitle>
        <DialogDescription>
          {isZh
            ? "在同局域网 Wi-Fi 下推荐切到 WLAN 直连，传大文件速度更快、延迟更低。"
            : "Switch to Local Network (WLAN) on the same Wi-Fi for fastest file transfers and lowest latency."}
        </DialogDescription>
      </DialogHeader>

      <DialogBody>
        {/* Active connection summary */}
        <div className="flex items-center justify-between gap-2.5 rounded-xl border border-border-outline bg-background px-3.5 py-2.5">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[11px] font-medium text-foreground-muted">
              {isZh ? "当前连接模式" : "Active connection"}
            </span>
            <span className="truncate font-mono text-xs font-semibold text-foreground">
              {activeUrl ? formatHost(activeUrl) : isZh ? "本地 Hub" : "Local Hub"}
            </span>
          </div>
          <Badge variant="neutral" className="shrink-0 gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-success" />
            <span>
              {activeIsLocal
                ? isZh
                  ? "WLAN 直连"
                  : "LAN Direct"
                : isZh
                  ? "云端中继"
                  : "Cloud Relay"}
            </span>
          </Badge>
        </div>

        {error ? (
          <div className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </div>
        ) : null}

        {secure ? (
          <>
            {renderRouteGroup("local", localRoutes)}
            {renderRouteGroup("remote", remoteRoutes)}
          </>
        ) : (
          <div className="rounded-xl border border-border-outline bg-background px-3.5 py-2.5 text-xs text-foreground-secondary">
            {isZh
              ? "当前通过标准 HTTP/LAN 地址直连 Hub。"
              : "Connected directly to the Hub over standard HTTP/LAN."}
          </div>
        )}

        {/* Connected machines & LLM remaining usage */}
        {modelUsage.snapshots.length > 0 || machines.length > 0 ? (
          <div className="flex flex-col gap-2 border-t border-border-outline pt-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground-secondary">
                <Laptop size={13} strokeWidth={1.8} />
                <span>
                  {isZh
                    ? `机器与模型余量 (${(modelUsage.snapshots.length > 0 ? modelUsage.snapshots : machines).filter((m) => m.online).length})`
                    : `Machines & Model Quota (${(modelUsage.snapshots.length > 0 ? modelUsage.snapshots : machines).filter((m) => m.online).length})`}
                </span>
              </span>
              {modelUsage.snapshots.some((m) => m.online) ? (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={modelUsage.refreshing}
                  onClick={() => void modelUsage.refresh()}
                >
                  <RefreshCw
                    size={12}
                    className={cn(modelUsage.refreshing && "animate-spin")}
                  />
                  <span>{isZh ? "刷新余量" : "Refresh quota"}</span>
                </Button>
              ) : null}
            </div>
            {modelUsage.snapshots.length > 0 || modelUsage.error ? (
              <MachineModelUsagePanel
                snapshots={modelUsage.snapshots}
                loading={modelUsage.loading}
                refreshing={modelUsage.refreshing}
                error={modelUsage.error}
                latestVersion={modelUsage.latestVersion}
                upgradingMachines={modelUsage.upgradingMachines}
                cliUpgradeStates={modelUsage.cliUpgradeStates}
                onRefresh={modelUsage.refresh}
                onUpgradeMachine={modelUsage.upgradeMachine}
                onUpgradeAgentCli={modelUsage.upgradeAgentCli}
                locale={isZh ? "zh" : "en"}
                compact
              />
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {machines.map((m) => (
                  <Badge key={m.id} variant="mono" className="gap-1.5">
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        m.online ? "bg-success" : "bg-foreground-muted",
                      )}
                    />
                    <span>{m.name}</span>
                  </Badge>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </DialogBody>

      <DialogFooter>
        {secure ? (
          <Button
            variant="outline"
            size="sm"
            disabled={checking}
            onClick={() => void handleCheck()}
          >
            <RefreshCw
              size={13}
              className={cn(checking && "animate-spin")}
            />
            <span>{isZh ? "重新测速" : "Re-check"}</span>
          </Button>
        ) : null}
        <Button variant="default" size="sm" onClick={() => onOpenChange(false)}>
          {isZh ? "完成" : "Done"}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export default PrecisionConnectionDialog;
