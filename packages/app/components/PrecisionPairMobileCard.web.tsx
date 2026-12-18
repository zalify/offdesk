import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as QRCode from "qrcode";
import {
  Check,
  CheckCircle2,
  Copy,
  Globe,
  Loader2,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wifi,
} from "lucide-react";
import {
  ApiError,
  createSecurePairingCode,
  listSecureDevices,
  revokeSecureDevice,
  type SecureDevice,
  type SecurePairingRoute,
} from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { isTauri, isTauriMobile } from "@/lib/platform";
import { QrImage } from "./QrImage";
import {
  Badge,
  Button,
  CardFrame,
  CardFrameDescription,
  CardFrameHeader,
  CardFrameTitle,
  CardPanel,
  StatusDot,
} from "@/components/odk-ui";

interface PairingPayload {
  pairing_uri: string;
  hub_url: string;
  expires_at: number;
  routes?: SecurePairingRoute[];
  connection_check?: {
    identity_verified: boolean;
    handshake_ms: number | null;
    legacy_routes_hidden: boolean;
  };
}

async function copyText(text: string) {
  try {
    const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
    await writeText(text);
  } catch {
    await navigator.clipboard.writeText(text);
  }
}

function formatRouteHost(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host;
  } catch {
    return url;
  }
}

/**
 * Pick concise selectable routes for the QR card: primary remote route (Cloud
 * Relay / tunnel) plus local LAN routes, avoiding redundant regional relay
 * aliases in the picker.
 */
function pickSelectableRoutes(
  routes: SecurePairingRoute[],
  activeHubUrl?: string,
): SecurePairingRoute[] {
  const result: SecurePairingRoute[] = [];
  let addedRemote = false;
  for (const route of routes) {
    if (result.some((existing) => existing.hub_url === route.hub_url)) continue;
    if (route.kind === "remote") {
      if (!addedRemote || route.hub_url === activeHubUrl) {
        result.push(route);
        addedRemote = true;
      }
    } else {
      result.push(route);
    }
  }
  return result;
}

/**
 * Coss UI Settings card for generating an `offdesk://pair?...` encrypted QR code
 * from ANY signed-in client (iOS, Android, Foldable, Desktop, or Web) so another
 * device can scan and pair directly with the same Hub without opening a computer.
 */
export function PrecisionPairMobileCard() {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const canInvokeLocalHubPair = isTauri() && !isTauriMobile();

  const [pairing, setPairing] = useState<PairingPayload | null>(null);
  const [qrSvg, setQrSvg] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [devices, setDevices] = useState<SecureDevice[]>([]);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [newlyPairedDevice, setNewlyPairedDevice] = useState<string | null>(null);
  const reqIdRef = useRef(0);
  const baselineDeviceIdsRef = useRef<Set<string> | null>(null);

  const loadDevices = useCallback(async (): Promise<SecureDevice[] | null> => {
    try {
      const list = await listSecureDevices();
      if (Array.isArray(list)) {
        const active = list.filter((d) => !d.revoked_at);
        setDevices(active);
        return active;
      }
    } catch {
      // Optional on older hubs or non-secure sessions
    }
    return null;
  }, []);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    if (!pairing) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [pairing]);

  const expired = pairing !== null && now >= pairing.expires_at;
  const secondsLeft = pairing
    ? Math.max(0, Math.ceil((pairing.expires_at - now) / 1000))
    : 0;
  const clock = `${Math.floor(secondsLeft / 60)}:${String(secondsLeft % 60).padStart(2, "0")}`;

  // While a QR code is visible and unexpired, watch for the newly paired device
  // so the user gets immediate confirmation on the displaying phone.
  useEffect(() => {
    if (!pairing || expired || newlyPairedDevice) return;
    const timer = window.setInterval(() => {
      void loadDevices().then((active) => {
        if (!active || !baselineDeviceIdsRef.current) return;
        const added = active.find((d) => !baselineDeviceIdsRef.current?.has(d.id));
        if (added) {
          setNewlyPairedDevice(added.name || added.id);
          baselineDeviceIdsRef.current = new Set(active.map((d) => d.id));
        }
      });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [pairing, expired, newlyPairedDevice, loadDevices]);

  const selectableRoutes = useMemo(
    () => pickSelectableRoutes(pairing?.routes ?? [], pairing?.hub_url),
    [pairing],
  );

  const handleGenerate = async (preferredHubUrl?: string) => {
    if (busy) return;
    const id = ++reqIdRef.current;
    setBusy(true);
    setError(null);
    setNewlyPairedDevice(null);
    if (!preferredHubUrl) {
      setPairing(null);
      setQrSvg("");
    }
    try {
      const currentActive = (await loadDevices()) ?? devices;
      baselineDeviceIdsRef.current = new Set(currentActive.map((d) => d.id));

      let next: PairingPayload;
      try {
        next = await createSecurePairingCode(preferredHubUrl);
      } catch (apiErr) {
        const isNotSupported =
          apiErr instanceof ApiError &&
          (apiErr.status === 404 || apiErr.status === 405);
        if (isNotSupported && canInvokeLocalHubPair) {
          const { invoke } = await import("@tauri-apps/api/core");
          next = await invoke<PairingPayload>("hub_pair", { baseUrl: null });
        } else if (isNotSupported) {
          throw new Error(
            isZh
              ? "当前连接的 Hub 版本较旧，暂不支持在其他设备上生成配对码，请先升级 Hub。"
              : "The connected Hub is on an older version that does not yet support in-app pairing codes. Please update your Hub.",
          );
        } else {
          throw apiErr;
        }
      }

      if (id !== reqIdRef.current) return;
      const svg = await QRCode.toString(next.pairing_uri, {
        type: "svg",
        margin: 4,
        color: { dark: "#0c0c0b", light: "#ffffff" },
      });
      if (id !== reqIdRef.current) return;
      setNow(Date.now());
      setPairing(next);
      setQrSvg(svg);
    } catch (err) {
      if (id === reqIdRef.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (id === reqIdRef.current) setBusy(false);
    }
  };

  const handleCopy = async () => {
    if (!pairing) return;
    try {
      await copyText(pairing.pairing_uri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError(isZh ? "复制配对链接失败" : "Failed to copy pairing link");
    }
  };

  const handleRevoke = async (deviceId: string) => {
    try {
      await revokeSecureDevice(deviceId);
      setDevices((prev) => prev.filter((d) => d.id !== deviceId));
      setConfirmRevokeId(null);
    } catch {
      setError(isZh ? "撤销设备配对失败" : "Failed to revoke device");
    }
  };

  return (
    <CardFrame data-testid="precision-pair-mobile-card">
      <CardFrameHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone size={15} strokeWidth={1.8} className="text-foreground-secondary" />
            <CardFrameTitle>
              {isZh ? "配对新设备（端到端加密）" : "Pair Another Device (E2E Encrypted)"}
            </CardFrameTitle>
          </div>
          <Badge variant="outline">
            <StatusDot tone="ok" size="xs" />
            offdesk://pair
          </Badge>
        </div>
        <CardFrameDescription>
          {isZh
            ? "无需打开电脑：在任意已登录设备上亮出一次性加密二维码，用另一台 iOS / Android 设备的 Offdesk「扫码连接」直接接入当前 Hub。"
            : "No computer needed: display a one-time encrypted QR code on any signed-in device and scan it from Offdesk on another iOS or Android phone."}
        </CardFrameDescription>
      </CardFrameHeader>

      <CardPanel className="flex flex-col gap-4">
        {newlyPairedDevice ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-700 dark:text-emerald-300"
          >
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 size={15} className="shrink-0" />
              <span>
                {isZh
                  ? `新设备「${newlyPairedDevice}」已配对成功！`
                  : `New device "${newlyPairedDevice}" paired successfully!`}
              </span>
            </div>
            <Button
              variant="outline"
              size="xs"
              disabled={busy}
              onClick={() => void handleGenerate(pairing?.hub_url)}
            >
              <QrCode size={12} />
              <span>{isZh ? "继续配对另一台" : "Pair another"}</span>
            </Button>
          </div>
        ) : null}

        {pairing && !expired && qrSvg ? (
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start sm:gap-5">
            <div className="flex h-[212px] w-[212px] shrink-0 items-center justify-center rounded-xl border border-border-outline bg-white p-2.5 shadow-xs">
              <QrImage
                svg={qrSvg}
                size={192}
                label="Encrypted device pairing QR code"
              />
            </div>

            <div className="flex w-full min-w-[200px] flex-1 flex-col gap-2.5">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <ShieldCheck size={15} strokeWidth={1.8} className="text-success" />
                <span>
                  {isZh ? "用另一台设备的 Offdesk App 扫描" : "Scan with Offdesk on your other device"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-foreground-muted">
                <span>
                  {isZh ? `有效倒计时 ${clock}` : `Expires in ${clock}`}
                </span>
                <Badge variant="mono">{formatRouteHost(pairing.hub_url)}</Badge>
                {pairing.connection_check?.identity_verified ? (
                  <Badge variant="mono">
                    {pairing.connection_check.handshake_ms != null
                      ? `${pairing.connection_check.handshake_ms}ms`
                      : "verified"}
                  </Badge>
                ) : null}
              </div>

              {selectableRoutes.length > 1 ? (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  {selectableRoutes.map((route) => {
                    const active = route.hub_url === pairing.hub_url;
                    return (
                      <Button
                        key={route.hub_url}
                        type="button"
                        variant={active ? "secondary" : "outline"}
                        size="xs"
                        disabled={busy || active}
                        onClick={() => void handleGenerate(route.hub_url)}
                        data-testid={`precision-pair-route-${route.kind}`}
                      >
                        {route.kind === "remote" ? (
                          <Globe size={12} />
                        ) : (
                          <Wifi size={12} />
                        )}
                        <span>
                          {route.kind === "remote"
                            ? isZh
                              ? "云端中继（跨网可用）"
                              : "Cloud Relay"
                            : isZh
                              ? `局域网直连 (${formatRouteHost(route.hub_url)})`
                              : `LAN (${formatRouteHost(route.hub_url)})`}
                        </span>
                      </Button>
                    );
                  })}
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <Button variant="outline" size="sm" onClick={() => void handleCopy()}>
                  {copied ? <Check size={13} className="text-success" /> : <Copy size={13} />}
                  <span>
                    {copied
                      ? isZh
                        ? "已复制链接"
                        : "Copied"
                      : isZh
                        ? "复制配对链接"
                        : "Copy pairing link"}
                  </span>
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => void handleGenerate(pairing.hub_url)}
                >
                  {busy ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <RotateCcw size={13} />
                  )}
                  <span>{isZh ? "重新生成" : "Regenerate"}</span>
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-background px-4 py-3">
            <div className="flex flex-col gap-0.5">
              <span className="text-[13.5px] font-medium text-foreground">
                {expired
                  ? isZh
                    ? "配对二维码已过期"
                    : "Pairing code expired"
                  : isZh
                    ? "生成一次性配对二维码"
                    : "Create a one-time pairing QR code"}
              </span>
              <span className="text-xs text-foreground-muted">
                {isZh
                  ? "支持 iPhone / Android / 折叠屏互扫直连或通过云端中继加密接入"
                  : "Works across iPhone, Android, and foldables over LAN or Cloud Relay"}
              </span>
            </div>
            <Button
              variant="default"
              size="sm"
              disabled={busy}
              onClick={() => void handleGenerate()}
              data-testid="precision-generate-pair-qr-btn"
            >
              {busy ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <QrCode size={14} strokeWidth={1.8} />
              )}
              <span>
                {busy
                  ? isZh
                    ? "生成中…"
                    : "Generating…"
                  : isZh
                    ? "生成配对二维码"
                    : "Generate QR code"}
              </span>
            </Button>
          </div>
        )}

        {error ? (
          <div className="rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger">
            {error}
          </div>
        ) : null}

        {devices.length > 0 ? (
          <div className="flex flex-col gap-1.5 border-t border-border-outline pt-3">
            <div className="text-xs font-medium text-foreground-muted">
              {isZh
                ? `已配对设备 (${devices.length})`
                : `Paired devices (${devices.length})`}
            </div>
            {devices.map((dev) => (
              <div
                key={dev.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-background px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-foreground">
                    {dev.name || dev.id}
                  </div>
                </div>
                {confirmRevokeId === dev.id ? (
                  <div className="flex items-center gap-1">
                    <Button
                      variant="destructive"
                      size="xs"
                      onClick={() => void handleRevoke(dev.id)}
                    >
                      {isZh ? "确认撤销" : "Confirm"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => setConfirmRevokeId(null)}
                    >
                      {isZh ? "取消" : "Cancel"}
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => setConfirmRevokeId(dev.id)}
                    title={isZh ? "撤销配对" : "Revoke device"}
                  >
                    <Trash2 size={12} />
                  </Button>
                )}
              </div>
            ))}
          </div>
        ) : null}
      </CardPanel>
    </CardFrame>
  );
}

export default PrecisionPairMobileCard;
