import React, { useCallback, useEffect, useRef, useState } from "react";
import { openCloudAuthPageInApp } from "@/lib/cloudSignIn";
import {
  Activity,
  Cloud,
  Eye,
  EyeOff,
  Link2,
  LogOut,
  RefreshCw,
} from "lucide-react";
import {
  DEFAULT_CLOUD_BASE_URL,
  createCloudClient,
  loadCloudConfig,
  normalizeCloudBaseUrl,
  useCloudWorkspace,
  type CloudHealthResult,
  type CloudWorkspaceState,
  type CloudWorkspaceStatus,
} from "@/lib/cloudClient";
import {
  buildCloudAuthorizeUrl,
  clearPendingPkce,
  exchangeCloudOAuthCode,
  loadPendingPkce,
  parseCloudOAuthCallback,
  parseCloudOAuthCallbackError,
  resolveCloudOAuthRedirectUri,
  savePendingPkce,
} from "@/lib/cloudOAuth";
import { updateSettings } from "@/lib/api";
import { isTauriIos } from "@/lib/platform";
import { openExternalUrl } from "@/lib/openExternalUrl";
import { isTauri } from "@/lib/platform";
import { cn } from "@/lib/cn";
import { useI18n, type Locale } from "@/lib/i18n";
import {
  Badge,
  Button,
  Input,
  NoticeBanner,
  NoticeBannerAction,
  SectionCard,
} from "@/components/odk-ui";

export type CloudConnectValidationErrorKey = "invalidUrl" | "missingToken";

export interface CloudConnectValidationResult {
  ok: boolean;
  normalizedUrl: string;
  errorKey?: CloudConnectValidationErrorKey;
}

export type CloudStatusDotTone = "ok" | "warn" | "danger" | "neutral";

/**
 * Validate and normalize Cloud connection inputs (baseUrl + API token).
 * Blank baseUrl defaults to this build's Cloud (`DEFAULT_CLOUD_URL`).
 */
export function validateCloudConnectInput(
  baseUrl: string,
  token: string,
): CloudConnectValidationResult {
  const rawUrl = baseUrl.trim();
  const trimmedToken = token.trim();

  if (rawUrl.length > 0) {
    if (/\s/.test(rawUrl)) {
      return { ok: false, normalizedUrl: "", errorKey: "invalidUrl" };
    }
    const schemeMatch = rawUrl.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
    if (schemeMatch) {
      const scheme = schemeMatch[1]?.toLowerCase();
      const hasHttpScheme =
        (scheme === "http" || scheme === "https") &&
        /^https?:\/\//i.test(rawUrl);
      if (!hasHttpScheme) {
        return { ok: false, normalizedUrl: "", errorKey: "invalidUrl" };
      }
    }
  }

  const normalizedUrl = normalizeCloudBaseUrl(rawUrl);

  try {
    const parsed = new URL(normalizedUrl);
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      !parsed.hostname ||
      parsed.hostname.startsWith(".") ||
      parsed.hostname.endsWith(".") ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      return { ok: false, normalizedUrl: "", errorKey: "invalidUrl" };
    }
  } catch {
    return { ok: false, normalizedUrl: "", errorKey: "invalidUrl" };
  }

  if (!trimmedToken) {
    return { ok: false, normalizedUrl, errorKey: "missingToken" };
  }

  return { ok: true, normalizedUrl };
}

/**
 * Map CloudWorkspaceStatus to Precision v3 6px status dot tone.
 */
export function resolveCloudStatusDot(
  status: CloudWorkspaceStatus,
): CloudStatusDotTone {
  switch (status) {
    case "connected":
      return "ok";
    case "offline":
      return "warn";
    case "error":
      return "danger";
    case "logged-out":
    case "loading":
    default:
      return "neutral";
  }
}

function dotToneClass(tone: CloudStatusDotTone): string {
  switch (tone) {
    case "ok":
      return "bg-success";
    case "warn":
      return "bg-warning";
    case "danger":
      return "bg-danger";
    case "neutral":
    default:
      return "bg-foreground-muted";
  }
}

interface CloudConnectCopy {
  title: string;
  subtitle: string;
  statusConnectedDefault: string;
  statusConnectedSelfHosted: string;
  statusLoggedOut: string;
  statusOffline: string;
  statusLoading: string;
  statusError: string;
  endpointLabel: string;
  listsLabel: string;
  lastSyncLabel: string;
  neverSynced: string;
  selfHostedTag: string;
  cloudUrlLabel: string;
  cloudUrlPlaceholder: string;
  tokenLabel: string;
  tokenPlaceholder: string;
  showToken: string;
  hideToken: string;
  connectAndSync: string;
  connecting: string;
  testHealth: string;
  testingHealth: string;
  refresh: string;
  disconnect: string;
  healthOk: (latencyMs: number, version?: string) => string;
  healthFailed: string;
  errorInvalidUrl: string;
  errorMissingToken: string;
  localIntactHint: string;
  offlineTitle: string;
  offlineHint: string;
  retryNow: string;
  retrying: string;
}

const COPY: Record<Locale, CloudConnectCopy> = {
  "en-US": {
    title: "Offdesk Cloud",
    subtitle:
      "Connect your Offdesk Cloud or self-hosted workspace to sync multi-list tasks, docs, and canvases.",
    statusConnectedDefault: "Connected to Offdesk Cloud",
    statusConnectedSelfHosted: "Self-hosted · Connected",
    statusLoggedOut: "Logged out · Local ODK-* active",
    statusOffline: "Offline",
    statusLoading: "Syncing…",
    statusError: "Error",
    endpointLabel: "Endpoint",
    listsLabel: "Synced lists",
    lastSyncLabel: "Last sync",
    neverSynced: "Not synced",
    selfHostedTag: "Self-hosted",
    cloudUrlLabel: "Cloud URL",
    cloudUrlPlaceholder: DEFAULT_CLOUD_BASE_URL,
    tokenLabel: "API Token",
    tokenPlaceholder: "Paste personal or workspace API token",
    showToken: "Show token",
    hideToken: "Hide token",
    connectAndSync: "Connect & Sync",
    connecting: "Connecting…",
    testHealth: "Test Health",
    testingHealth: "Checking…",
    refresh: "Refresh",
    disconnect: "Disconnect",
    healthOk: (latencyMs, version) =>
      version ? `Healthy · ${latencyMs} ms · v${version}` : `Healthy · ${latencyMs} ms`,
    healthFailed: "Health check failed — endpoint unreachable or returned an error.",
    errorInvalidUrl: "Enter a valid http:// or https:// Cloud server URL.",
    errorMissingToken: "Enter an API token to connect.",
    localIntactHint:
      "Disconnecting clears Cloud credentials only; local ODK-* sessions remain intact.",
    offlineTitle: "Can't reach Offdesk Cloud. Retrying automatically.",
    offlineHint: "You're still signed in, so there's no need to sign in again.",
    retryNow: "Retry now",
    retrying: "Retrying…",
  },
  "zh-CN": {
    title: "Offdesk Cloud 云端连接",
    subtitle:
      "连接 Offdesk Cloud 或自托管工作区，同步多列表任务与产出。",
    statusConnectedDefault: "已连接 Offdesk Cloud",
    statusConnectedSelfHosted: "自托管 · 已连接",
    statusLoggedOut: "未登录 · 本地 ODK-* 正常运行",
    statusOffline: "离线",
    statusLoading: "同步中…",
    statusError: "连接错误",
    endpointLabel: "服务端点",
    listsLabel: "已同步列表",
    lastSyncLabel: "上次同步",
    neverSynced: "尚未同步",
    selfHostedTag: "自托管",
    cloudUrlLabel: "云端地址",
    cloudUrlPlaceholder: DEFAULT_CLOUD_BASE_URL,
    tokenLabel: "API 令牌",
    tokenPlaceholder: "粘贴个人或工作区 API Token",
    showToken: "显示令牌",
    hideToken: "隐藏令牌",
    connectAndSync: "连接并同步",
    connecting: "连接中…",
    testHealth: "测试连通性",
    testingHealth: "检测中…",
    refresh: "刷新",
    disconnect: "断开连接",
    healthOk: (latencyMs, version) =>
      version ? `连接正常 · ${latencyMs} ms · v${version}` : `连接正常 · ${latencyMs} ms`,
    healthFailed: "健康检查失败：无法连接服务端点或返回异常。",
    errorInvalidUrl: "请输入有效的 http:// 或 https:// 云端服务地址。",
    errorMissingToken: "请输入 API 令牌后再连接。",
    localIntactHint:
      "断开连接仅清除云端凭据，本地 ODK-* 会话不会受到任何影响。",
    offlineTitle: "暂时连不上 Offdesk Cloud，正在自动重试",
    offlineHint: "登录还在，不用重新登录。",
    retryNow: "立即重试",
    retrying: "重试中…",
  },
};

function formatLastSynced(
  lastSyncedAt: number | null,
  locale: Locale,
  neverLabel: string,
): string {
  if (lastSyncedAt === null) return neverLabel;
  try {
    return new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).format(new Date(lastSyncedAt));
  } catch {
    return new Date(lastSyncedAt).toISOString().slice(11, 19);
  }
}

export interface PrecisionCloudConnectPanelProps {
  workspace?: CloudWorkspaceState;
  className?: string;
}

function PrecisionCloudConnectPanelContent({
  workspace,
  className,
}: {
  workspace: CloudWorkspaceState;
  className?: string;
}) {
  const { locale } = useI18n();
  const copy = COPY[locale] ?? COPY["en-US"];

  const [baseUrlInput, setBaseUrlInput] = useState<string>(
    () => workspace.baseUrl || DEFAULT_CLOUD_BASE_URL,
  );
  const [tokenInput, setTokenInput] = useState<string>(
    () => loadCloudConfig()?.token ?? "",
  );
  const [showToken, setShowToken] = useState(false);
  const [validationError, setValidationError] =
    useState<CloudConnectValidationErrorKey | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);
  const [healthResult, setHealthResult] = useState<CloudHealthResult | null>(null);
  const [oauthStarting, setOauthStarting] = useState(false);
  const [oauthAwaitingCallback, setOauthAwaitingCallback] = useState(
    () => Boolean(loadPendingPkce()),
  );
  const [oauthCallbackInput, setOauthCallbackInput] = useState("");
  const [oauthError, setOauthError] = useState<string | null>(null);

  useEffect(() => {
    if (workspace.baseUrl) {
      setBaseUrlInput(workspace.baseUrl);
    }
  }, [workspace.baseUrl]);

  const dotTone = resolveCloudStatusDot(workspace.status);
  const isBusy = workspace.status === "loading";
  const isConnected = workspace.status === "connected";
  const isOffline = workspace.status === "offline";
  const canDisconnect = workspace.status !== "logged-out";

  const statusLabel = (() => {
    switch (workspace.status) {
      case "connected":
        return workspace.isSelfHosted
          ? copy.statusConnectedSelfHosted
          : copy.statusConnectedDefault;
      case "offline":
        return copy.statusOffline;
      case "loading":
        return copy.statusLoading;
      case "error":
        return copy.statusError;
      case "logged-out":
      default:
        return copy.statusLoggedOut;
    }
  })();

  // What the sign-in sheet came back to, when it hands that over itself (iOS)
  const handleCallbackRef = useRef<((rawUrl: string) => void) | null>(null);
  const zh = locale === "zh-CN";
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleCallbackUrl = (rawUrl: string) => {
      const cb = parseCloudOAuthCallback(rawUrl);
      if (!cb) {
        // Cloud sent the sign-in back without a code: say why, in its own words
        const refused = parseCloudOAuthCallbackError(rawUrl);
        if (refused) {
          clearPendingPkce();
          setOauthAwaitingCallback(false);
          setOauthError(
            `${zh ? "Cloud 拒绝了这次登录" : "Cloud refused the sign-in"}: ${refused.description ?? refused.error}`,
          );
        }
        return;
      }
      const pending = loadPendingPkce();
      if (!pending || (cb.state && pending.state !== cb.state)) {
        // An answer to a sign-in this app no longer waits for (an older try, or another device)
        if (isTauri()) {
          setOauthError(
            zh
              ? "这次登录结果对不上当前的登录请求，请重新点「登录 Offdesk Cloud」。"
              : "This answer does not match the sign-in in progress. Tap Sign in to Offdesk Cloud again.",
          );
        }
        return;
      }
      clearPendingPkce();
      setOauthAwaitingCallback(false);
      setOauthCallbackInput("");
      setOauthError(null);
      void exchangeCloudOAuthCode({
        baseUrl: pending.baseUrl,
        code: cb.code,
        verifier: pending.verifier,
        redirectUri: pending.redirectUri,
      })
        .then((tokens) =>
          workspace.connect({
            baseUrl: pending.baseUrl,
            token: tokens.accessToken,
            refreshToken: tokens.refreshToken,
            expiresAt: tokens.expiresAt,
          }),
        )
        .then(() => {
          try {
            const clean = new URL(window.location.href);
            if (clean.searchParams.has("code") || clean.searchParams.has("state")) {
              clean.searchParams.delete("code");
              clean.searchParams.delete("state");
              window.history.replaceState({}, "", clean.toString());
            }
          } catch {
            // Ignore URL cleanup failures
          }
        })
        .catch((err) => {
          setOauthError(
            err instanceof Error ? err.message : "OAuth sign-in failed",
          );
        });
    };

    handleCallbackRef.current = handleCallbackUrl;
    handleCallbackUrl(window.location.href);

    if (!isTauri()) return;
    let unlisten: (() => void) | null = null;
    let disposed = false;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<string>("cloud-oauth-callback", (event) => {
          if (typeof event.payload === "string") {
            handleCallbackUrl(event.payload);
          }
        }),
      )
      .then((fn) => {
        if (disposed) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {});
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [workspace, zh]);

  const handleConnect = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const validation = validateCloudConnectInput(baseUrlInput, tokenInput);
      if (!validation.ok) {
        setValidationError(validation.errorKey ?? "invalidUrl");
        return;
      }
      setValidationError(null);
      setHealthResult(null);
      setBaseUrlInput(validation.normalizedUrl);
      await workspace.connect({
        baseUrl: validation.normalizedUrl,
        token: tokenInput.trim(),
      });
    },
    [baseUrlInput, tokenInput, workspace],
  );

  const handleTestHealth = useCallback(async () => {
    const urlCheck = validateCloudConnectInput(baseUrlInput, "placeholder-token");
    if (!urlCheck.ok && urlCheck.errorKey === "invalidUrl") {
      setValidationError("invalidUrl");
      return;
    }
    setValidationError(null);
    setCheckingHealth(true);
    try {
      const client = createCloudClient({
        baseUrl: urlCheck.normalizedUrl,
        token: tokenInput.trim() || undefined,
      });
      const result = await client.checkHealth();
      setHealthResult(result);
    } catch {
      setHealthResult({ ok: false, latencyMs: 0 });
    } finally {
      setCheckingHealth(false);
    }
  }, [baseUrlInput, tokenInput]);

  const handleRefresh = useCallback(() => {
    setValidationError(null);
    void workspace.refresh();
  }, [workspace]);

  const handleDisconnect = useCallback(() => {
    setValidationError(null);
    setHealthResult(null);
    setTokenInput("");
    workspace.disconnect();
    void updateSettings({ "cloud.config": "" }).catch(() => {});
  }, [workspace]);

  const activeErrorMessage = validationError
    ? validationError === "missingToken"
      ? copy.errorMissingToken
      : copy.errorInvalidUrl
    : isOffline
      ? null // the notice at the top says it
      : workspace.error;

  return (
    <SectionCard
      role="region"
      aria-label={copy.title}
      data-testid="precision-cloud-connect-panel"
      className={cn("text-foreground", className)}
      icon={
        <Cloud
          size={15}
          strokeWidth={1.8}
          aria-hidden="true"
          className="shrink-0 text-foreground-secondary"
        />
      }
      title={copy.title}
      description={copy.subtitle}
      action={
        <Badge
          variant="outline"
          data-testid="cloud-connect-status"
          className="h-6 shrink-0 rounded-full px-2.5 text-[11.5px]"
        >
          <span
            className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dotToneClass(dotTone))}
            data-testid="cloud-status-dot"
            data-tone={dotTone}
            aria-hidden="true"
          />
          <span>{statusLabel}</span>
        </Badge>
      }
      footer={
        <>
          {copy.localIntactHint}
          {locale === "zh-CN"
            ? " · 若要连接团队自建 Hub 或项目邀请链接，请前往左侧「这台设备 → 切换 Hub」。"
            : " · To connect to a self-hosted Hub or project invite link, go to This device → Switch Hub."}
        </>
      }
      actions={
        <>
          {canDisconnect ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isBusy}
              data-testid="cloud-disconnect-btn"
              onClick={handleDisconnect}
              className="text-foreground-secondary"
            >
              <LogOut size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>{copy.disconnect}</span>
            </Button>
          ) : null}

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={checkingHealth || isBusy}
            data-testid="cloud-health-btn"
            onClick={() => {
              void handleTestHealth();
            }}
          >
            <Activity size={13} strokeWidth={1.8} aria-hidden="true" />
            <span>{checkingHealth ? copy.testingHealth : copy.testHealth}</span>
          </Button>

          {isConnected ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isBusy}
              data-testid="cloud-refresh-btn"
              onClick={handleRefresh}
            >
              <RefreshCw size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>{copy.refresh}</span>
            </Button>
          ) : null}

          <Button
            type="submit"
            form="precision-cloud-connect-form"
            variant="default"
            size="sm"
            disabled={isBusy}
            data-testid="cloud-connect-submit"
          >
            <Link2 size={13} strokeWidth={2} aria-hidden="true" />
            <span>{isBusy ? copy.connecting : copy.connectAndSync}</span>
          </Button>
        </>
      }
    >
      {isOffline ? (
        <NoticeBanner
          data-testid="cloud-offline-banner"
          tone="neutral"
          title={copy.offlineTitle}
          description={copy.offlineHint}
          actions={
            <NoticeBannerAction
              actionKey="cloud:retry"
              icon={<RefreshCw size={11} />}
              runningLabel={copy.retrying}
              disableWhenDone={false}
              onAction={() => workspace.refresh({ silent: true })}
            >
              {copy.retryNow}
            </NoticeBannerAction>
          }
        />
      ) : null}

      {/* Sync summary strip (subtle inset surface inside white CardPanel) */}
      <div className="grid grid-cols-1 gap-2.5 rounded-xl border border-border-outline bg-background-secondary/70 px-3.5 py-2.5 @md:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="font-sans text-[11px] text-foreground-muted">
            {copy.endpointLabel}
          </span>
          <span
            className="truncate font-mono text-xs text-foreground"
            title={workspace.baseUrl}
          >
            {workspace.baseUrl}
          </span>
        </div>

        <div className="flex flex-col gap-0.5">
          <span className="font-sans text-[11px] text-foreground-muted">
            {copy.listsLabel}
          </span>
          <span
            data-testid="cloud-synced-lists-count"
            className="font-mono text-xs text-foreground"
          >
            {workspace.lists.length}
            {workspace.status === "connected"
              ? ` · ${workspace.tasks.length}T / ${workspace.docs.length}D`
              : ""}
          </span>
        </div>

        <div className="flex flex-col gap-0.5">
          <span className="font-sans text-[11px] text-foreground-muted">
            {workspace.me?.name ? workspace.me.name : copy.lastSyncLabel}
          </span>
          <span
            data-testid="cloud-last-synced"
            className="truncate font-mono text-xs text-foreground"
            title={workspace.me?.email ?? undefined}
          >
            {workspace.me?.email ??
              formatLastSynced(workspace.lastSyncedAt, locale, copy.neverSynced)}
          </span>
        </div>
      </div>

      {/* OAuth one-click sign-in (not while offline: the sign-in is still good) */}
      {isOffline ? null : (
      <div className="flex flex-col gap-2.5 rounded-lg border border-border-outline bg-surface-muted/40 px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0 flex-[1_1_14rem]">
            <p className="font-sans text-xs font-medium text-foreground">
              {locale === "zh-CN"
                ? "使用 Offdesk 账号一键登录"
                : "Sign in with Offdesk Account"}
            </p>
            <p className="font-sans text-[11px] text-foreground-muted">
              {locale === "zh-CN"
                ? "登录后任务与产出将自动切到 Cloud，并支持一键迁移本地数据"
                : "Switches tasks & outputs to Cloud and enables one-click local migration"}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="default"
              disabled={oauthStarting}
              data-testid="cloud-oauth-signin-btn"
              onClick={() => {
                void (async () => {
                  setOauthStarting(true);
                  setOauthError(null);
                  try {
                    const origin = normalizeCloudBaseUrl(baseUrlInput);
                    const redirectUri = resolveCloudOAuthRedirectUri({
                      isIos: isTauriIos(),
                      webOrigin:
                        !isTauri() && typeof window !== "undefined"
                          ? window.location.origin
                          : undefined,
                    });
                    const built = await buildCloudAuthorizeUrl({
                      baseUrl: origin,
                      redirectUri,
                    });
                    savePendingPkce({
                      baseUrl: origin,
                      verifier: built.verifier,
                      state: built.state,
                      redirectUri: built.redirectUri,
                      createdAt: Date.now(),
                    });
                    // On a phone the page opens in a sheet over the app, never the system browser
                    const cameBackTo = await openCloudAuthPageInApp(built.url).catch(() => false as const);
                    if (cameBackTo === false) {
                      await openExternalUrl(built.url);
                    } else if (cameBackTo) {
                      handleCallbackRef.current?.(cameBackTo);
                      return;
                    } else if (isTauriIos()) {
                      // Closed without signing in
                      clearPendingPkce();
                      return;
                    }
                    if (isTauri()) {
                      setOauthAwaitingCallback(true);
                    }
                  } catch (err) {
                    setOauthError(
                      err instanceof Error
                        ? err.message
                        : locale === "zh-CN"
                          ? "启动登录失败"
                          : "Failed to start sign-in",
                    );
                  } finally {
                    setOauthStarting(false);
                  }
                })();
              }}
            >
              <Cloud size={13} />
              <span>
                {oauthStarting
                  ? locale === "zh-CN"
                    ? "正在打开浏览器…"
                    : "Opening browser…"
                  : locale === "zh-CN"
                    ? "登录 Offdesk Cloud"
                    : "Sign in to Cloud"}
              </span>
            </Button>
          </div>
        </div>

        {/* Right under the button, where it is seen without scrolling */}
        {oauthError ? (
          <p className="font-sans text-[11.5px] text-danger" role="alert" data-testid="cloud-oauth-error">
            {oauthError}
          </p>
        ) : null}
        {oauthAwaitingCallback && !isConnected ? (
          <div className="flex flex-col gap-1.5 border-t border-border-outline/70 pt-2">
            <p className="font-sans text-[11px] text-foreground-muted">
              {locale === "zh-CN"
                ? "在浏览器授权完成后，如果未自动跳回 App，可将地址栏回调链接（dev.offdesk.odk:/oauth/callback?code=…）粘贴到下方完成登录："
                : "After approving in your browser, if the app does not open automatically, paste the callback URL (dev.offdesk.odk:/oauth/callback?code=…) below:"}
            </p>
            <div className="flex items-center gap-1.5">
              <Input
                size="sm"
                type="text"
                value={oauthCallbackInput}
                onChange={(e) => {
                  setOauthCallbackInput(e.target.value);
                  setOauthError(null);
                }}
                placeholder="dev.offdesk.odk:/oauth/callback?code=..."
                className="flex-1 font-mono text-[11.5px]"
                data-testid="cloud-oauth-callback-input"
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!oauthCallbackInput.trim() || oauthStarting}
                onClick={() => {
                  void (async () => {
                    const raw = oauthCallbackInput.trim();
                    const pending = loadPendingPkce();
                    if (!pending) {
                      setOauthError(
                        locale === "zh-CN"
                          ? "登录会话已过期，请重新点击「登录 Offdesk Cloud」。"
                          : "Sign-in session expired. Click Sign in to Cloud again.",
                      );
                      return;
                    }
                    const parsed = parseCloudOAuthCallback(raw);
                    const code = parsed?.code ?? (!raw.includes("://") && !raw.includes("?") ? raw : null);
                    if (!code) {
                      setOauthError(
                        locale === "zh-CN"
                          ? "未识别到授权码（code），请粘贴完整回调链接。"
                          : "Could not find authorization code in the pasted URL.",
                      );
                      return;
                    }
                    setOauthStarting(true);
                    setOauthError(null);
                    try {
                      const tokens = await exchangeCloudOAuthCode({
                        baseUrl: pending.baseUrl,
                        code,
                        verifier: pending.verifier,
                        redirectUri: pending.redirectUri,
                      });
                      clearPendingPkce();
                      setOauthAwaitingCallback(false);
                      setOauthCallbackInput("");
                      await workspace.connect({
                        baseUrl: pending.baseUrl,
                        token: tokens.accessToken,
                        refreshToken: tokens.refreshToken,
                        expiresAt: tokens.expiresAt,
                      });
                    } catch (err) {
                      setOauthError(
                        err instanceof Error
                          ? err.message
                          : locale === "zh-CN"
                            ? "授权码兑换失败，请重试。"
                            : "Failed to exchange authorization code.",
                      );
                    } finally {
                      setOauthStarting(false);
                    }
                  })();
                }}
              >
                {locale === "zh-CN" ? "完成登录" : "Complete"}
              </Button>
            </div>
          </div>
        ) : null}

      </div>
      )}

      {/* Connection form */}
      <form
        onSubmit={(e) => {
          void handleConnect(e);
        }}
        id="precision-cloud-connect-form"
        className="flex flex-col gap-3"
      >
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="precision-cloud-url-input"
            className="font-sans text-xs font-semibold tracking-wide text-foreground-secondary"
          >
            {copy.cloudUrlLabel}
          </label>
          <Input
            id="precision-cloud-url-input"
            data-testid="cloud-url-input"
            size="sm"
            type="text"
            inputMode="url"
            autoComplete="url"
            spellCheck={false}
            value={baseUrlInput}
            onChange={(e) => {
              setBaseUrlInput(e.target.value);
              if (validationError === "invalidUrl") setValidationError(null);
            }}
            placeholder={copy.cloudUrlPlaceholder}
            className="font-mono text-[12.5px]"
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="precision-cloud-token-input"
            className="font-sans text-xs font-semibold tracking-wide text-foreground-secondary"
          >
            {copy.tokenLabel}
          </label>
          <div className="relative flex items-center">
            <Input
              id="precision-cloud-token-input"
              data-testid="cloud-token-input"
              size="sm"
              type={showToken ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              value={tokenInput}
              onChange={(e) => {
                setTokenInput(e.target.value);
                if (validationError === "missingToken") setValidationError(null);
              }}
              placeholder={copy.tokenPlaceholder}
              className="pr-10 font-mono text-[12.5px]"
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-testid="cloud-token-visibility-toggle"
              aria-label={showToken ? copy.hideToken : copy.showToken}
              title={showToken ? copy.hideToken : copy.showToken}
              onClick={() => setShowToken((prev) => !prev)}
              className="absolute right-1 text-foreground-secondary"
            >
              {showToken ? (
                <EyeOff size={14} strokeWidth={1.8} />
              ) : (
                <Eye size={14} strokeWidth={1.8} />
              )}
            </Button>
          </div>
        </div>

        {/* Inline health check result (neutral flat surface + 6px dot) */}
        {healthResult ? (
          <div
            data-testid="cloud-health-result"
            role="status"
            className="flex items-center gap-2 rounded-lg bg-background px-3 py-2 font-sans text-xs text-foreground-secondary"
          >
            <span
              className={cn(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                healthResult.ok ? "bg-success" : "bg-danger",
              )}
              aria-hidden="true"
            />
            <span>
              {healthResult.ok
                ? copy.healthOk(healthResult.latencyMs, healthResult.serverVersion)
                : copy.healthFailed}
            </span>
          </div>
        ) : null}

        {/* Inline error display (neutral flat surface + red 6px dot; NO colored left border) */}
        {activeErrorMessage ? (
          <div
            data-testid="cloud-connect-error"
            role="alert"
            className="flex items-center gap-2 rounded-lg bg-background px-3 py-2 font-sans text-xs leading-relaxed text-foreground-secondary"
          >
            <span
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger"
              aria-hidden="true"
            />
            <span>{activeErrorMessage}</span>
          </div>
        ) : null}
      </form>
    </SectionCard>
  );
}

function ConnectedPrecisionCloudConnectPanel({
  className,
}: {
  className?: string;
}) {
  const workspace = useCloudWorkspace({ fallbackToMock: false });
  return (
    <PrecisionCloudConnectPanelContent
      workspace={workspace}
      className={className}
    />
  );
}

export function PrecisionCloudConnectPanel({
  workspace,
  className,
}: PrecisionCloudConnectPanelProps) {
  if (workspace) {
    return (
      <PrecisionCloudConnectPanelContent
        workspace={workspace}
        className={className}
      />
    );
  }
  return <ConnectedPrecisionCloudConnectPanel className={className} />;
}
