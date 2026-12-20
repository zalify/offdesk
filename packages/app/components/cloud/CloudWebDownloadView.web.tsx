import React, { useEffect, useMemo, useState } from "react";
import { cloudHostLabel } from "@/lib/cloudEndpoints";
import { Check, Copy, Download, ExternalLink, Smartphone } from "lucide-react";
import type {
  CloudReleaseAsset,
  CloudUnifiedAppRelease,
  CloudWebClient,
} from "@/lib/cloudWebApi";
import { useI18n } from "@/lib/i18n";
import { CloudWebPublicChrome } from "./CloudWebPublicChrome.web";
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

type DetectedOS = "mac" | "windows" | "linux" | "ios" | "android" | null;

function detectOS(): DetectedOS {
  if (typeof navigator === "undefined") return null;
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  if (/Android/i.test(ua)) return "android";
  if (/Mac/i.test(ua)) return "mac";
  if (/Windows/i.test(ua)) return "windows";
  if (/Linux|X11/i.test(ua)) return "linux";
  return null;
}

function formatSize(bytes: number | null | undefined): string | null {
  if (!bytes || !Number.isFinite(bytes)) return null;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const SELF_HOST_CMD = "curl -fsSL https://offdesk.dev/install | sh";

const FALLBACK_RELEASE: CloudUnifiedAppRelease = {
  version: null,
  tag: null,
  releasedAt: null,
  // GitHub's "Latest" is the Hub-only release; offdesk.dev/desktop is the
  // newest release that has the apps.
  releaseUrl: "https://offdesk.dev/desktop",
  iosTestFlightUrl: "https://testflight.apple.com/join/rV4ktaGv",
  fallback: true,
  files: {
    mac: { name: "Offdesk_universal.dmg", size: null, url: "https://offdesk.dev/mac" },
    windows: { name: "Offdesk-setup.msi", size: null, url: "https://offdesk.dev/windows" },
    linuxAppImage: { name: "Offdesk.AppImage", size: null, url: "https://offdesk.dev/linux" },
    androidArm64: { name: "offdesk-arm64-v8a.apk", size: null, url: "https://offdesk.dev/apk" },
    androidUniversal: { name: "offdesk-universal.apk", size: null, url: "https://offdesk.dev/apk/universal" },
  },
};

export function CloudWebDownloadView({
  client,
  androidOnly = false,
  onNavigate,
}: {
  client: CloudWebClient;
  androidOnly?: boolean;
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const detected = useMemo(() => detectOS(), []);
  const [release, setRelease] = useState<CloudUnifiedAppRelease | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    client
      .getUnifiedAppRelease()
      .then((res) => {
        if (!cancelled) setRelease(res);
      })
      .catch(() => {
        if (!cancelled) setRelease(FALLBACK_RELEASE);
      });
    return () => {
      cancelled = true;
    };
  }, [client]);

  const data: CloudUnifiedAppRelease = {
    ...FALLBACK_RELEASE,
    ...(release ?? {}),
    releaseUrl: release?.releaseUrl || FALLBACK_RELEASE.releaseUrl,
    iosTestFlightUrl: release?.iosTestFlightUrl || FALLBACK_RELEASE.iosTestFlightUrl,
    files: {
      ...FALLBACK_RELEASE.files,
      ...(release?.files ?? {}),
    },
  };
  const releasedDate = data.releasedAt
    ? new Date(data.releasedAt).toLocaleDateString(isZh ? "zh-CN" : "en-US", { dateStyle: "medium" })
    : null;

  const openUrl = (url: string, external = false) => {
    if (external) {
      window.open(url, "_blank", "noopener,noreferrer");
    } else {
      window.location.assign(url);
    }
  };

  if (androidOnly) {
    const arm64 = data.files.androidArm64 ?? FALLBACK_RELEASE.files.androidArm64!;
    const universal = data.files.androidUniversal ?? FALLBACK_RELEASE.files.androidUniversal!;

    return (
      <CloudWebPublicChrome onNavigate={onNavigate} showDownloadAction={false} showSignInAction>
        <div className="mx-auto max-w-xl px-4 py-12 sm:px-6 sm:py-16">
          <div className="text-center">
            <Badge variant="outline">
              <StatusDot tone="ok" size="xs" />
              {data.version ? `Offdesk v${data.version} · Android` : "Offdesk · Android"}
            </Badge>
            <h1 className="mt-4 text-3xl font-semibold tracking-tight text-foreground">
              {isZh ? "下载 Offdesk Android 版" : "Offdesk for Android"}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {isZh
                ? "离开工位也能收到 AI 队友的「待你处理」推送，轻点拍板、随时读文档。"
                : "Get Needs You push notifications away from your desk—tap once to approve and review briefs anywhere."}
            </p>
          </div>

          <CardFrame className="mt-8">
            <CardPanel className="space-y-4 p-6">
              <Button variant="primary" size="lg" fullWidth onClick={() => openUrl(arm64.url)}>
                <Download className="size-4" />
                {isZh
                  ? `下载 Android 版（推荐${formatSize(arm64.size) ? ` · ${formatSize(arm64.size)}` : ""}）`
                  : `Download APK (arm64${formatSize(arm64.size) ? ` · ${formatSize(arm64.size)}` : ""})`}
              </Button>
              <Button variant="outline" fullWidth onClick={() => openUrl(universal.url)}>
                {isZh
                  ? `下载全架构通用包（Universal${formatSize(universal.size) ? ` · ${formatSize(universal.size)}` : ""}）`
                  : `Download universal APK${formatSize(universal.size) ? ` (${formatSize(universal.size)})` : ""}`}
              </Button>
              <p className="m-0 text-center text-xs text-muted-foreground">
                {[isZh ? "Android 8.0 及以上" : "Android 8.0 or later", releasedDate].filter(Boolean).join(" · ")}
              </p>

              <div className="border-t border-border pt-4">
                <h2 className="m-0 text-sm font-semibold text-foreground">
                  {isZh ? "安装步骤" : "How to install"}
                </h2>
                <ol className="mt-2.5 list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-muted-foreground">
                  <li>{isZh ? "在 Android 手机浏览器打开此页面，点击上方按钮下载 APK。" : "Open this page on your Android phone and download the APK."}</li>
                  <li>
                    {isZh
                      ? "点击已下载的 APK。如国产系统（ColorOS / HyperOS / 鸿蒙等）提示来源未验证，允许本次安装即可。"
                      : "Open the APK. Allow installing from your browser or Files if Android asks."}
                  </li>
                  <li>{isZh ? "打开 Offdesk，扫码连上你的电脑或登录 Offdesk Cloud 即可使用。" : "Open Offdesk, scan your desktop QR code, or sign in to Offdesk Cloud."}</li>
                </ol>
              </div>

              <div className="flex justify-center gap-3 border-t border-border pt-4">
                <Button variant="ghost" size="sm" onClick={() => onNavigate("/download")}>
                  {isZh ? "查看全平台下载" : "All platforms"}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => openUrl(data.iosTestFlightUrl, true)}>
                  <Smartphone className="size-3.5" />
                  iPhone (TestFlight)
                </Button>
              </div>
            </CardPanel>
          </CardFrame>
        </div>
      </CloudWebPublicChrome>
    );
  }

  const primary = (() => {
    const f = data.files;
    if (detected === "ios") {
      return {
        label: isZh ? "通过 TestFlight 安装 iPhone 版" : "Install iPhone via TestFlight",
        url: data.iosTestFlightUrl,
        external: true,
        meta: isZh ? "原生 iOS · Apple TestFlight 公测" : "Native iOS · Apple TestFlight",
      };
    }
    if (detected === "android" && f.androidArm64) {
      return {
        label: isZh ? "下载 Android 安装包（APK）" : "Download for Android (.apk)",
        url: f.androidArm64.url,
        external: false,
        meta: [data.version ? `Offdesk v${data.version}` : "Offdesk", "arm64-v8a", formatSize(f.androidArm64.size)].filter(Boolean).join(" · "),
      };
    }
    if (detected === "windows" && (f.windows || f.windowsMsi)) {
      const target = f.windows ?? f.windowsMsi!;
      return {
        label: isZh ? "下载 Windows 版" : "Download for Windows",
        url: target.url,
        external: false,
        meta: [data.version ? `Offdesk v${data.version}` : "Offdesk", formatSize(target.size), releasedDate].filter(Boolean).join(" · "),
      };
    }
    if (detected === "linux" && (f.linuxAppImage || f.linuxDeb)) {
      const target = f.linuxAppImage ?? f.linuxDeb!;
      return {
        label: isZh ? "下载 Linux 版" : "Download for Linux",
        url: target.url,
        external: false,
        meta: [data.version ? `Offdesk v${data.version}` : "Offdesk", formatSize(target.size), releasedDate].filter(Boolean).join(" · "),
      };
    }
    const mac = f.mac ?? FALLBACK_RELEASE.files.mac!;
    return {
      label: isZh ? "下载 macOS 版" : "Download for macOS",
      url: mac.url,
      external: false,
      meta: [
        data.version ? `Offdesk v${data.version}` : "Offdesk",
        isZh ? "Apple 芯片与 Intel 通用" : "Apple silicon & Intel",
        formatSize(mac.size),
        releasedDate,
      ]
        .filter(Boolean)
        .join(" · "),
    };
  })();

  const copyCli = () => {
    navigator.clipboard?.writeText(SELF_HOST_CMD).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <CloudWebPublicChrome onNavigate={onNavigate} showDownloadAction={false} showSignInAction>
      <div className="mx-auto max-w-5xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="mx-auto max-w-2xl text-center">
          <Badge variant="outline">
            <StatusDot tone="ok" size="xs" />
            {data.version
              ? isZh
                ? `最新版本 v${data.version} · 全平台统一应用`
                : `Latest v${data.version} · Unified Offdesk app`
              : isZh
                ? "全平台统一应用 · 自动更新"
                : "One unified Offdesk app · Auto-updates"}
          </Badge>
          <h1 className="mt-4 text-3xl font-semibold tracking-tight text-foreground sm:text-5xl">
            {isZh ? "下载 Offdesk" : "Download Offdesk"}
          </h1>
          <p className="mt-4 text-base leading-relaxed text-muted-foreground">
            {isZh
              ? "AI 同事不用坐在电脑前，你也不用。一个统一的 Offdesk 应用，打通桌面端、手机端与网页版。"
              : "Your AI teammates don't sit at a desk. Neither should you. One unified app across desktop, phone, and web."}
          </p>

          <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
            <Button variant="primary" size="lg" onClick={() => openUrl(primary.url, primary.external)}>
              <Download className="size-4" />
              {primary.label}
            </Button>
            <Button variant="outline" size="lg" onClick={() => openUrl(data.releaseUrl, true)}>
              <ExternalLink className="size-4" />
              {isZh ? "更新日志 (GitHub)" : "Release notes"}
            </Button>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">{primary.meta}</p>
        </div>

        {/* Desktop */}
        <div className="mt-12 space-y-3">
          <h2 className="m-0 text-xs font-semibold text-muted-foreground">
            {isZh ? "桌面端" : "Desktop"}
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            <AssetCard
              title="macOS"
              subtitle={isZh ? "macOS 12+ · Apple 芯片与 Intel 通用" : "macOS 12+ · Apple silicon & Intel"}
              note={isZh ? "打开 .dmg，拖入「应用程序」文件夹即可；支持静默自动更新。" : "Open .dmg and drag to Applications. Auto-updates."}
              assets={data.files.mac ? [{ label: ".dmg", asset: data.files.mac, primary: true }] : []}
              onOpen={openUrl}
            />
            <AssetCard
              title="Windows"
              subtitle={isZh ? "Windows 10 / 11 · x64" : "Windows 10 & 11 · x64"}
              note={isZh ? "如遇 SmartScreen 拦截，点「更多信息 → 仍要运行」即可。" : "If SmartScreen prompts, click More info → Run anyway."}
              assets={[
                data.files.windows ? { label: isZh ? "安装程序 .exe" : "Setup .exe", asset: data.files.windows, primary: true } : null,
                data.files.windowsMsi ? { label: ".msi", asset: data.files.windowsMsi } : null,
              ].filter(Boolean) as AssetChoice[]}
              onOpen={openUrl}
            />
            <AssetCard
              title="Linux"
              subtitle="x64 · AppImage / .deb / .rpm"
              note={isZh ? "AppImage 添加可执行权限后运行，或安装 .deb / .rpm。" : "Run AppImage with chmod +x, or install .deb / .rpm."}
              assets={[
                data.files.linuxAppImage ? { label: "AppImage", asset: data.files.linuxAppImage, primary: true } : null,
                data.files.linuxDeb ? { label: ".deb", asset: data.files.linuxDeb } : null,
                data.files.linuxRpm ? { label: ".rpm", asset: data.files.linuxRpm } : null,
              ].filter(Boolean) as AssetChoice[]}
              onOpen={openUrl}
            />
          </div>
        </div>

        {/* Mobile & Web */}
        <div className="mt-10 space-y-3">
          <h2 className="m-0 text-xs font-semibold text-muted-foreground">
            {isZh ? "移动端与网页版" : "Mobile & Web"}
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            <CardFrame>
              <CardFrameHeader>
                <div className="flex items-center justify-between">
                  <CardFrameTitle>iPhone</CardFrameTitle>
                  <Badge variant="success" size="sm">TestFlight</Badge>
                </div>
                <CardFrameDescription>{isZh ? "原生 iOS · iOS 16+" : "Native iOS · iOS 16+"}</CardFrameDescription>
              </CardFrameHeader>
              <CardPanel className="flex flex-col justify-between gap-4 p-4">
                <p className="m-0 text-xs leading-relaxed text-muted-foreground">
                  {isZh
                    ? "安装 Apple TestFlight 后点击下方按钮加入 Offdesk 公开测试。"
                    : "Install Apple TestFlight from the App Store, then join the Offdesk iOS beta."}
                </p>
                <Button variant="primary" size="sm" fullWidth onClick={() => openUrl(data.iosTestFlightUrl, true)}>
                  {isZh ? "打开 TestFlight 安装" : "Join iOS TestFlight"}
                </Button>
              </CardPanel>
            </CardFrame>

            <CardFrame>
              <CardFrameHeader>
                <div className="flex items-center justify-between">
                  <CardFrameTitle>Android</CardFrameTitle>
                  <Badge variant="outline" size="sm">APK</Badge>
                </div>
                <CardFrameDescription>{isZh ? "Android 8.0+ · 国内镜像直装" : "Android 8.0+ · Direct APK"}</CardFrameDescription>
              </CardFrameHeader>
              <CardPanel className="flex flex-col justify-between gap-3 p-4">
                <div className="flex flex-wrap gap-2">
                  {data.files.androidArm64 && (
                    <Button variant="primary" size="xs" onClick={() => openUrl(data.files.androidArm64!.url)}>
                      arm64-v8a{formatSize(data.files.androidArm64.size) ? ` · ${formatSize(data.files.androidArm64.size)}` : ""}
                    </Button>
                  )}
                  {data.files.androidUniversal && (
                    <Button variant="outline" size="xs" onClick={() => openUrl(data.files.androidUniversal!.url)}>
                      {isZh ? "通用包" : "Universal"}
                      {formatSize(data.files.androidUniversal.size) ? ` · ${formatSize(data.files.androidUniversal.size)}` : ""}
                    </Button>
                  )}
                </div>
                <Button variant="ghost" size="xs" className="self-start px-0" onClick={() => onNavigate("/download/android")}>
                  {isZh ? "查看 Android 安装说明 →" : "Android install guide →"}
                </Button>
              </CardPanel>
            </CardFrame>

            <CardFrame>
              <CardFrameHeader>
                <div className="flex items-center justify-between">
                  <CardFrameTitle>{isZh ? "网页版 & Cloud" : "Web & Cloud"}</CardFrameTitle>
                  <Badge variant="warning" size="sm">{isZh ? "邀请制内测" : "Invite-only"}</Badge>
                </div>
                <CardFrameDescription>{isZh ? `浏览器直接打开 ${cloudHostLabel()}` : `Open ${cloudHostLabel()} in any browser`}</CardFrameDescription>
              </CardFrameHeader>
              <CardPanel className="flex flex-col justify-between gap-4 p-4">
                <p className="m-0 text-xs leading-relaxed text-muted-foreground">
                  {isZh
                    ? "Offdesk Cloud 目前为邀请制内测，可先加入 Waitlist 或直接登录。"
                    : "Offdesk Cloud is invite-only for now. Join the waitlist or sign in."}
                </p>
                <div className="flex gap-2">
                  <Button variant="primary" size="sm" onClick={() => onNavigate("/sign-in")}>
                    {isZh ? "登录 / Waitlist" : "Sign in / Waitlist"}
                  </Button>
                </div>
              </CardPanel>
            </CardFrame>
          </div>
        </div>

        {/* Self-hosted Hub CLI */}
        <div className="mx-auto mt-10 max-w-2xl">
          <CardFrame>
            <CardFrameHeader>
              <CardFrameTitle className="text-sm">
                {isZh ? "给技术团队：无界面服务器 / NAS 一键安装本地 Hub" : "For technical teams: self-hosted Hub CLI"}
              </CardFrameTitle>
            </CardFrameHeader>
            <CardPanel className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
              <code className="overflow-x-auto font-mono text-xs text-foreground">{SELF_HOST_CMD}</code>
              <Button variant="outline" size="xs" onClick={copyCli}>
                {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                {copied ? (isZh ? "已复制" : "Copied") : isZh ? "复制" : "Copy"}
              </Button>
            </CardPanel>
          </CardFrame>
        </div>
      </div>
    </CloudWebPublicChrome>
  );
}

type AssetChoice = { label: string; asset: CloudReleaseAsset; primary?: boolean };

function AssetCard({
  title,
  subtitle,
  note,
  assets,
  onOpen,
}: {
  title: string;
  subtitle: string;
  note: string;
  assets: AssetChoice[];
  onOpen: (url: string, external?: boolean) => void;
}) {
  return (
    <CardFrame>
      <CardFrameHeader>
        <CardFrameTitle>{title}</CardFrameTitle>
        <CardFrameDescription>{subtitle}</CardFrameDescription>
      </CardFrameHeader>
      <CardPanel className="flex flex-col justify-between gap-4 p-4">
        <div className="flex flex-wrap gap-2">
          {assets.map((item) => {
            const sz = formatSize(item.asset.size);
            return (
              <Button
                key={item.asset.url}
                variant={item.primary ? "primary" : "outline"}
                size="xs"
                onClick={() => onOpen(item.asset.url)}
              >
                {sz ? `${item.label} · ${sz}` : item.label}
              </Button>
            );
          })}
        </div>
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">{note}</p>
      </CardPanel>
    </CardFrame>
  );
}
