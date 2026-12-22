// OFF-176: the facts a problem report carries on its own (App and system
// versions, device, page, Hub and computers), shown to the person before they
// send it. Nothing here identifies them or opens their Hub: addresses are
// reduced to scheme and host, and every value is masked (feedbackRedact.ts).

import { redactSecrets, safeOrigin, safeRoute } from "./feedbackRedact";

export type FeedbackPlatform = "ios" | "ipados" | "android" | "macos" | "windows" | "linux" | "web";

export interface FeedbackNode {
  name: string;
  version: string | null;
  online: boolean;
}

/** What is sent as `environment` (Offdesk Cloud POST /api/feedback). */
export interface FeedbackEnvironment {
  platform: FeedbackPlatform;
  /** "desktop" | "mobile" | "web": which client. */
  client: "desktop" | "mobile" | "web";
  appVersion: string | null;
  uiVersion: string | null;
  os: string | null;
  device: string | null;
  screen: string | null;
  page: string;
  hubUrl: string | null;
  hubVersion: string | null;
  connection: string | null;
  language: string | null;
  timeZone: string | null;
  submittedAt: string;
  signedInToCloud: boolean;
  nodes: FeedbackNode[];
}

export interface FeedbackEnvironmentInput {
  userAgent: string;
  /** navigator.maxTouchPoints, to tell iPadOS (which says Macintosh) from a Mac. */
  maxTouchPoints?: number;
  /** In the Tauri app (desktop or phone). */
  inApp: boolean;
  appVersion?: string | null;
  uiVersion?: string | null;
  screen?: { width: number; height: number; dpr: number } | null;
  /** The view open in the app, e.g. "settings › device"; else the URL path. */
  page?: string | null;
  pathname?: string | null;
  hubUrl?: string | null;
  hubVersion?: string | null;
  connection?: FeedbackConnectionMode | null;
  language?: string | null;
  timeZone?: string | null;
  now?: Date;
  signedInToCloud?: boolean;
  nodes?: ReadonlyArray<{ machine_name: string; node_version?: string | null; online: boolean }>;
}

export function detectFeedbackPlatform(userAgent: string, maxTouchPoints = 0, inApp = false): FeedbackPlatform {
  const ua = userAgent;
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && maxTouchPoints > 1)) return "ipados";
  if (/iPhone|iPod/i.test(ua)) return "ios";
  if (/Android/i.test(ua)) return "android";
  if (!inApp) return "web";
  if (/Mac OS X|Macintosh/i.test(ua)) return "macos";
  if (/Windows/i.test(ua)) return "windows";
  if (/Linux|X11/i.test(ua)) return "linux";
  return "web";
}

/** The system and its version, as far as the user agent tells. */
export function describeOs(userAgent: string, platform: FeedbackPlatform): string | null {
  const ua = userAgent;
  const ios = /(?:CPU (?:iPhone )?OS|iPhone OS) (\d+(?:_\d+){0,2})/i.exec(ua);
  if (ios) return `${platform === "ipados" ? "iPadOS" : "iOS"} ${ios[1].replace(/_/g, ".")}`;
  const android = /Android (\d+(?:\.\d+){0,2})/i.exec(ua);
  if (android) return `Android ${android[1]}`;
  const mac = /Mac OS X (\d+(?:[._]\d+){0,2})/i.exec(ua);
  if (mac) {
    // Safari and WebKit freeze this at 10.15.7; say so rather than claim it.
    const version = mac[1].replace(/_/g, ".");
    if (platform === "ipados") return "iPadOS";
    return version === "10.15.7" ? "macOS (WebKit 只报 10.15.7)" : `macOS ${version}`;
  }
  const windows = /Windows NT (\d+\.\d+)/i.exec(ua);
  if (windows) return windows[1] === "10.0" ? "Windows 10/11" : `Windows NT ${windows[1]}`;
  if (/CrOS/i.test(ua)) return "ChromeOS";
  if (/Linux/i.test(ua)) return "Linux";
  return null;
}

/** The device model, as far as the user agent tells (Android names it; Apple doesn't). */
export function describeDevice(userAgent: string, platform: FeedbackPlatform): string | null {
  if (platform === "ios") return "iPhone";
  if (platform === "ipados") return "iPad";
  if (platform === "android") {
    const model = /Android [^;)]*;\s*(?:[a-z]{2}[-_][A-Za-z]{2};\s*)?([^;)]+?)(?:\s+Build\/[^;)]*)?[;)]/.exec(userAgent);
    const name = model?.[1]?.trim();
    return name && name !== "K" ? name : "Android";
  }
  if (platform === "macos") return "Mac";
  if (platform === "windows") return "PC (Windows)";
  if (platform === "linux") return "PC (Linux)";
  const browser =
    /Edg\/(\d+)/.exec(userAgent)?.[0]?.replace("/", " ") ??
    /Chrome\/(\d+)/.exec(userAgent)?.[0]?.replace("/", " ") ??
    /Firefox\/(\d+)/.exec(userAgent)?.[0]?.replace("/", " ") ??
    (/Version\/(\d+)[^ ]* Safari/.exec(userAgent) ? `Safari ${/Version\/(\d+)/.exec(userAgent)?.[1]}` : null);
  return browser ? `浏览器 · ${browser}` : "浏览器";
}

/** How this device reaches the Hub (PrecisionRelayMode). */
export type FeedbackConnectionMode = "direct" | "encrypted" | "autoSwitch" | "remoteApproval" | "offline";

const CONNECTION_LABELS: Record<FeedbackConnectionMode, string> = {
  direct: "局域网直连",
  encrypted: "云端加密中继",
  autoSwitch: "自动切换（局域网 / 中继）",
  remoteApproval: "远程访问待批准",
  offline: "未连接",
};

export function buildFeedbackEnvironment(input: FeedbackEnvironmentInput): FeedbackEnvironment {
  const platform = detectFeedbackPlatform(input.userAgent, input.maxTouchPoints ?? 0, input.inApp);
  const client: FeedbackEnvironment["client"] = !input.inApp
    ? "web"
    : platform === "ios" || platform === "ipados" || platform === "android"
      ? "mobile"
      : "desktop";
  const clean = (value: string | null | undefined, max = 120) =>
    value ? redactSecrets(value).slice(0, max) : null;
  return {
    platform,
    client,
    appVersion: clean(input.appVersion) ?? (input.inApp ? null : "web"),
    uiVersion: clean(input.uiVersion),
    os: describeOs(input.userAgent, platform),
    device: describeDevice(input.userAgent, platform),
    screen: input.screen
      ? `${Math.round(input.screen.width)}×${Math.round(input.screen.height)} @${Math.round(input.screen.dpr * 100) / 100}x`
      : null,
    page: clean(input.page) ?? safeRoute(input.pathname),
    hubUrl: safeOrigin(input.hubUrl),
    hubVersion: clean(input.hubVersion),
    connection: input.connection ? CONNECTION_LABELS[input.connection] : null,
    language: clean(input.language, 40),
    timeZone: clean(input.timeZone, 60),
    submittedAt: (input.now ?? new Date()).toISOString(),
    signedInToCloud: Boolean(input.signedInToCloud),
    nodes: (input.nodes ?? []).slice(0, 30).map((node) => ({
      name: redactSecrets(node.machine_name).slice(0, 80),
      version: node.node_version ? redactSecrets(node.node_version).slice(0, 40) : null,
      online: node.online,
    })),
  };
}

/** Rows for showing the environment before it is sent, in the order sent. */
export function feedbackEnvironmentRows(
  env: FeedbackEnvironment,
  isZh: boolean,
): Array<{ key: string; label: string; value: string }> {
  const rows: Array<[keyof FeedbackEnvironment, string, string, string | null]> = [
    ["platform", "平台", "Platform", `${env.platform} · ${env.client}`],
    ["appVersion", "App 版本", "App version", env.appVersion],
    ["uiVersion", "界面版本", "UI build", env.uiVersion],
    ["os", "系统", "System", env.os],
    ["device", "设备", "Device", env.device],
    ["screen", "屏幕", "Screen", env.screen],
    ["page", "当前页面", "Page", env.page],
    ["hubUrl", "Hub 地址", "Hub address", env.hubUrl],
    ["hubVersion", "Hub 版本", "Hub version", env.hubVersion],
    ["connection", "连接方式", "Connection", env.connection],
    ["language", "语言", "Language", env.language],
    ["timeZone", "时区", "Time zone", env.timeZone],
    ["signedInToCloud", "已登录 Cloud", "Signed in to Cloud", env.signedInToCloud ? (isZh ? "是" : "Yes") : (isZh ? "否" : "No")],
  ];
  const out: Array<{ key: string; label: string; value: string }> = rows
    .filter(([, , , value]) => value)
    .map(([key, zh, en, value]) => ({ key, label: isZh ? zh : en, value: value as string }));
  for (const node of env.nodes) {
    out.push({
      key: `node:${node.name}`,
      label: isZh ? "节点" : "Node",
      value: `${node.name} · offdesk-node ${node.version ? `v${node.version.replace(/^v/, "")}` : isZh ? "版本未知" : "version unknown"}${
        node.online ? "" : isZh ? " · 离线" : " · offline"
      }`,
    });
  }
  return out;
}

/** One line for the collapsed view: platform, App, Hub and how many nodes. */
export function feedbackEnvironmentSummary(env: FeedbackEnvironment, isZh: boolean): string {
  return [
    env.os ?? env.platform,
    env.appVersion && env.appVersion !== "web" ? `App ${env.appVersion}` : env.client === "web" ? (isZh ? "网页版" : "Web") : null,
    env.hubVersion ? `Hub v${env.hubVersion.replace(/^v/, "")}` : isZh ? "未连接 Hub" : "no Hub",
    env.nodes.length ? (isZh ? `${env.nodes.length} 个节点` : `${env.nodes.length} node(s)`) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
