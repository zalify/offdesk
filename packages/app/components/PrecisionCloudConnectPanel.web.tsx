import React, { useCallback, useEffect, useState } from "react";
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
import { colors } from "@/lib/colors";
import { useI18n, type Locale } from "@/lib/i18n";
import { rem } from "@/lib/rem";
import "./Primitives.css";

export type CloudConnectValidationErrorKey = "invalidUrl" | "missingToken";

export interface CloudConnectValidationResult {
  ok: boolean;
  normalizedUrl: string;
  errorKey?: CloudConnectValidationErrorKey;
}

export type CloudStatusDotTone = "ok" | "warn" | "danger" | "neutral";

/**
 * Validate and normalize Cloud connection inputs (baseUrl + API token).
 * Blank baseUrl defaults to `https://offdesk.so`.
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

function dotClassForTone(tone: CloudStatusDotTone): string {
  switch (tone) {
    case "ok":
      return "odk-dot ok";
    case "warn":
      return "odk-dot wa";
    case "danger":
      return "odk-dot err";
    case "neutral":
    default:
      return "odk-dot";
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
}

const COPY: Record<Locale, CloudConnectCopy> = {
  "en-US": {
    title: "offdesk.so Cloud",
    subtitle:
      "Connect your offdesk.so or self-hosted workspace to sync multi-list tasks, docs, and canvases.",
    statusConnectedDefault: "Connected to offdesk.so",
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
  },
  "zh-CN": {
    title: "offdesk.so 云端连接",
    subtitle:
      "连接 offdesk.so 或自托管工作区，同步多列表任务、文档与画布。",
    statusConnectedDefault: "已连接 offdesk.so",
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

  useEffect(() => {
    if (workspace.baseUrl) {
      setBaseUrlInput(workspace.baseUrl);
    }
  }, [workspace.baseUrl]);

  const dotTone = resolveCloudStatusDot(workspace.status);
  const isBusy = workspace.status === "loading";
  const isConnected = workspace.status === "connected";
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
  }, [workspace]);

  const activeErrorMessage = validationError
    ? validationError === "missingToken"
      ? copy.errorMissingToken
      : copy.errorInvalidUrl
    : workspace.error;

  const fieldLabelStyle: React.CSSProperties = {
    fontFamily: "var(--font-display)",
    fontSize: rem(12),
    fontWeight: 600,
    letterSpacing: "0.01em",
    color: colors.fg2,
  };

  const inputStyle: React.CSSProperties = {
    boxSizing: "border-box",
    width: "100%",
    height: 36,
    padding: "0 12px",
    borderRadius: 6,
    border: `1px solid ${colors.line}`,
    background: colors.bg1,
    color: colors.fg0,
    fontFamily: "var(--font-mono)",
    fontSize: rem(12.5),
    outline: "none",
  };

  const ghostButtonStyle: React.CSSProperties = {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 34,
    padding: "0 12px",
    borderRadius: 6,
    border: `1px solid ${colors.line}`,
    background: "transparent",
    color: colors.fg1,
    fontFamily: "var(--font-sans)",
    fontSize: rem(12.5),
    fontWeight: 500,
    cursor: isBusy ? "default" : "pointer",
    opacity: isBusy ? 0.5 : 1,
    whiteSpace: "nowrap",
  };

  return (
    <section
      data-testid="precision-cloud-connect-panel"
      aria-label={copy.title}
      className={className}
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 16,
        padding: 16,
        borderRadius: 12,
        background: `var(--surface-panel, ${colors.bg2})`,
        border: `1px solid var(--border-subtle, ${colors.lineSoft})`,
        color: colors.fg0,
      }}
    >
      {/* Header */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Cloud size={15} strokeWidth={1.8} aria-hidden="true" style={{ color: colors.fg1 }} />
            <h3
              style={{
                margin: 0,
                fontFamily: "var(--font-display)",
                fontSize: rem(15),
                fontWeight: 600,
                letterSpacing: "-0.015em",
                color: colors.fg0,
              }}
            >
              {copy.title}
            </h3>
          </div>
          <p
            style={{
              margin: 0,
              fontFamily: "var(--font-sans)",
              fontSize: rem(12),
              lineHeight: 1.45,
              color: colors.fg3,
            }}
          >
            {copy.subtitle}
          </p>
        </div>

        {/* Neutral hairline status indicator with 6px .odk-dot */}
        <div
          data-testid="cloud-connect-status"
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            height: 28,
            padding: "0 10px",
            borderRadius: 6,
            background: `var(--surface-card, ${colors.bg1})`,
            border: `1px solid var(--border-subtle, ${colors.lineSoft})`,
            fontFamily: "var(--font-sans)",
            fontSize: rem(12),
            fontWeight: 500,
            color: colors.fg1,
            whiteSpace: "nowrap",
          }}
        >
          <span
            className={dotClassForTone(dotTone)}
            data-testid="cloud-status-dot"
            data-tone={dotTone}
            aria-hidden="true"
          />
          <span>{statusLabel}</span>
        </div>
      </div>

      {/* Sync summary strip */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))",
          gap: 10,
          padding: "10px 12px",
          borderRadius: 8,
          background: `var(--surface-card, ${colors.bg1})`,
          border: `1px solid var(--border-subtle, ${colors.lineSoft})`,
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
          <span
            style={{
              fontFamily: "var(--font-display)",
              fontSize: rem(11),
              color: colors.fg3,
            }}
          >
            {copy.endpointLabel}
          </span>
          <span
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: rem(12),
              color: colors.fg0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
            title={workspace.baseUrl}
          >
            {workspace.baseUrl}
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span
            style={{
              fontFamily: "var(--font-display)",
              fontSize: rem(11),
              color: colors.fg3,
            }}
          >
            {copy.listsLabel}
          </span>
          <span
            data-testid="cloud-synced-lists-count"
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: rem(12),
              color: colors.fg0,
            }}
          >
            {workspace.lists.length}
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          <span
            style={{
              fontFamily: "var(--font-display)",
              fontSize: rem(11),
              color: colors.fg3,
            }}
          >
            {copy.lastSyncLabel}
          </span>
          <span
            data-testid="cloud-last-synced"
            style={{
              fontFamily: "var(--font-mono)",
              fontSize: rem(12),
              color: colors.fg0,
            }}
          >
            {formatLastSynced(workspace.lastSyncedAt, locale, copy.neverSynced)}
          </span>
        </div>
      </div>

      {/* Connection form */}
      <form
        onSubmit={(e) => {
          void handleConnect(e);
        }}
        style={{ display: "flex", flexDirection: "column", gap: 12 }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label htmlFor="precision-cloud-url-input" style={fieldLabelStyle}>
            {copy.cloudUrlLabel}
          </label>
          <input
            id="precision-cloud-url-input"
            data-testid="cloud-url-input"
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
            style={inputStyle}
          />
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <label htmlFor="precision-cloud-token-input" style={fieldLabelStyle}>
            {copy.tokenLabel}
          </label>
          <div style={{ position: "relative", display: "flex", alignItems: "center" }}>
            <input
              id="precision-cloud-token-input"
              data-testid="cloud-token-input"
              type={showToken ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              value={tokenInput}
              onChange={(e) => {
                setTokenInput(e.target.value);
                if (validationError === "missingToken") setValidationError(null);
              }}
              placeholder={copy.tokenPlaceholder}
              style={{ ...inputStyle, paddingRight: 38 }}
            />
            <button
              type="button"
              data-testid="cloud-token-visibility-toggle"
              aria-label={showToken ? copy.hideToken : copy.showToken}
              title={showToken ? copy.hideToken : copy.showToken}
              onClick={() => setShowToken((prev) => !prev)}
              style={{
                position: "absolute",
                right: 4,
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                width: 28,
                height: 28,
                border: "none",
                borderRadius: 4,
                background: "transparent",
                color: colors.fg2,
                cursor: "pointer",
              }}
            >
              {showToken ? (
                <EyeOff size={14} strokeWidth={1.8} />
              ) : (
                <Eye size={14} strokeWidth={1.8} />
              )}
            </button>
          </div>
        </div>

        {/* Inline health check result (neutral hairline surface + 6px dot) */}
        {healthResult ? (
          <div
            data-testid="cloud-health-result"
            role="status"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "9px 12px",
              borderRadius: 8,
              background: `var(--surface-card, ${colors.bg1})`,
              border: `1px solid var(--border-subtle, ${colors.lineSoft})`,
              fontFamily: "var(--font-sans)",
              fontSize: rem(12),
              color: colors.fg1,
            }}
          >
            <span
              className={healthResult.ok ? "odk-dot ok" : "odk-dot err"}
              aria-hidden="true"
            />
            <span>
              {healthResult.ok
                ? copy.healthOk(healthResult.latencyMs, healthResult.serverVersion)
                : copy.healthFailed}
            </span>
          </div>
        ) : null}

        {/* Inline error display (neutral hairline surface + red 6px dot; NO colored left border) */}
        {activeErrorMessage ? (
          <div
            data-testid="cloud-connect-error"
            role="alert"
            style={{
              display: "flex",
              alignItems: "center",
              gap: 8,
              padding: "9px 12px",
              borderRadius: 8,
              background: `var(--surface-card, ${colors.bg1})`,
              border: `1px solid var(--border-subtle, ${colors.lineSoft})`,
              fontFamily: "var(--font-sans)",
              fontSize: rem(12),
              lineHeight: 1.45,
              color: colors.fg1,
            }}
          >
            <span className="odk-dot err" aria-hidden="true" />
            <span>{activeErrorMessage}</span>
          </div>
        ) : null}

        {/* Actions */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
            paddingTop: 2,
          }}
        >
          <button
            type="submit"
            disabled={isBusy}
            data-testid="cloud-connect-submit"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              height: 34,
              padding: "0 14px",
              borderRadius: 6,
              border: "1px solid transparent",
              background: "var(--color-brand, #4F46E5)",
              color: "var(--color-on-brand, #FFFFFF)",
              fontFamily: "var(--font-sans)",
              fontSize: rem(12.5),
              fontWeight: 600,
              cursor: isBusy ? "default" : "pointer",
              opacity: isBusy ? 0.55 : 1,
              whiteSpace: "nowrap",
            }}
          >
            <Link2 size={13} strokeWidth={2} aria-hidden="true" />
            <span>{isBusy ? copy.connecting : copy.connectAndSync}</span>
          </button>

          <button
            type="button"
            disabled={checkingHealth || isBusy}
            data-testid="cloud-health-btn"
            onClick={() => {
              void handleTestHealth();
            }}
            style={{
              ...ghostButtonStyle,
              cursor: checkingHealth || isBusy ? "default" : "pointer",
              opacity: checkingHealth || isBusy ? 0.5 : 1,
            }}
          >
            <Activity size={13} strokeWidth={1.8} aria-hidden="true" />
            <span>{checkingHealth ? copy.testingHealth : copy.testHealth}</span>
          </button>

          {isConnected ? (
            <button
              type="button"
              disabled={isBusy}
              data-testid="cloud-refresh-btn"
              onClick={handleRefresh}
              style={ghostButtonStyle}
            >
              <RefreshCw size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>{copy.refresh}</span>
            </button>
          ) : null}

          {canDisconnect ? (
            <button
              type="button"
              disabled={isBusy}
              data-testid="cloud-disconnect-btn"
              onClick={handleDisconnect}
              style={{
                ...ghostButtonStyle,
                marginLeft: "auto",
                color: colors.fg2,
              }}
            >
              <LogOut size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>{copy.disconnect}</span>
            </button>
          ) : null}
        </div>
      </form>

      {/* Local-first guarantee note */}
      <div
        style={{
          paddingTop: 12,
          borderTop: `1px solid var(--border-subtle, ${colors.lineSoft})`,
          fontFamily: "var(--font-sans)",
          fontSize: rem(11.5),
          color: colors.fg3,
        }}
      >
        {copy.localIntactHint}
      </div>
    </section>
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
