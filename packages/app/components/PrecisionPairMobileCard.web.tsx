import React, { useCallback, useEffect, useRef, useState } from "react";
import * as QRCode from "qrcode";
import {
  Check,
  Copy,
  Loader2,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Trash2,
} from "lucide-react";
import {
  listSecureDevices,
  revokeSecureDevice,
  type SecureDevice,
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

/**
 * Coss UI Settings card for generating an `offdesk://pair?...` encrypted QR code
 * to pair the ODK iOS / Android mobile app directly with the connected Hub.
 */
export function PrecisionPairMobileCard() {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const canInvokeHubPair = isTauri() && !isTauriMobile();

  const [pairing, setPairing] = useState<PairingPayload | null>(null);
  const [qrSvg, setQrSvg] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [devices, setDevices] = useState<SecureDevice[]>([]);
  const reqIdRef = useRef(0);

  const loadDevices = useCallback(async () => {
    try {
      const list = await listSecureDevices();
      if (Array.isArray(list)) setDevices(list);
    } catch {
      // Optional on older hubs
    }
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

  const handleGenerate = async () => {
    if (!canInvokeHubPair || busy) return;
    const id = ++reqIdRef.current;
    setBusy(true);
    setError(null);
    setPairing(null);
    setQrSvg("");
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const next = await invoke<PairingPayload>("hub_pair", { baseUrl: null });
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
    } catch {
      // ignore
    }
  };

  if (!canInvokeHubPair) return null;

  return (
    <CardFrame data-testid="precision-pair-mobile-card">
      <CardFrameHeader>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Smartphone size={15} strokeWidth={1.8} className="text-foreground-secondary" />
            <CardFrameTitle>
              {isZh ? "配对手机 App（端到端加密）" : "Pair Mobile App (E2E Encrypted)"}
            </CardFrameTitle>
          </div>
          <Badge variant="outline">
            <StatusDot tone="ok" size="xs" />
            offdesk://pair
          </Badge>
        </div>
        <CardFrameDescription>
          {isZh
            ? "生成加密配对二维码，打开手机 ODK App 内的「扫码连接」直接配对当前 Hub（请勿用系统相机或微信扫）。"
            : "Generate an encrypted pairing QR code, then scan it with the ODK iOS or Android app's built-in scanner."}
        </CardFrameDescription>
      </CardFrameHeader>

      <CardPanel className="flex flex-col gap-4">
        {pairing && !expired && qrSvg ? (
          <div className="flex flex-wrap items-center gap-5">
            <div className="flex h-[200px] w-[200px] shrink-0 items-center justify-center rounded-xl border border-border-outline bg-white p-2.5 shadow-xs">
              <QrImage
                svg={qrSvg}
                size={180}
                label="Encrypted device pairing QR code"
              />
            </div>

            <div className="flex min-w-[200px] flex-1 flex-col gap-2.5">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <ShieldCheck size={15} strokeWidth={1.8} className="text-success" />
                <span>
                  {isZh ? "请在手机 ODK App 中扫描" : "Scan with ODK mobile app"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-foreground-muted">
                <span>
                  {isZh ? `有效倒计时 ${clock}` : `Expires in ${clock}`}
                </span>
                {pairing.connection_check?.identity_verified ? (
                  <Badge variant="mono">
                    {pairing.connection_check.handshake_ms != null
                      ? `${pairing.connection_check.handshake_ms}ms`
                      : "verified"}
                  </Badge>
                ) : null}
              </div>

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
                  onClick={() => void handleGenerate()}
                >
                  <RotateCcw size={13} />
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
                    ? "生成一次性手机配对二维码"
                    : "Create a one-time mobile pairing code"}
              </span>
              <span className="text-xs text-foreground-muted">
                {isZh
                  ? "支持 Android / 折叠屏与 iPhone 客户端直连当前 Hub"
                  : "Works with ODK Android, foldable, and iPhone apps"}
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
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={() => void handleRevoke(dev.id)}
                  title={isZh ? "撤销配对" : "Revoke device"}
                >
                  <Trash2 size={12} />
                </Button>
              </div>
            ))}
          </div>
        ) : null}
      </CardPanel>
    </CardFrame>
  );
}

export default PrecisionPairMobileCard;
