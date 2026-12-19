import React, { useEffect, useState } from "react";
import { CheckCircle2, KeyRound, Mail, ShieldCheck, Users } from "lucide-react";
import {
  CloudWebApiError,
  type CloudOAuthPublicClient,
  type CloudTeamInvitation,
  type CloudWebClient,
  type CloudWebMe,
} from "@/lib/cloudWebApi";
import { useI18n } from "@/lib/i18n";
import { CloudWebPublicChrome } from "./CloudWebPublicChrome.web";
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
  Input,
  Skeleton,
  StatusDot,
} from "@/components/odk-ui";

const SCOPE_LABELS_EN: Record<string, string> = {
  openid: "Identify your Offdesk account",
  profile: "Read your name and profile details",
  email: "Read your email address",
  offline_access: "Stay connected while you're away from the desk",
};

const SCOPE_LABELS_ZH: Record<string, string> = {
  openid: "识别你的 Offdesk 账号身份",
  profile: "读取你的姓名与个人资料",
  email: "读取你的邮箱地址",
  offline_access: "在你离开工位时保持长期授权连接",
};

export function CloudWebOAuthConsentView({
  client,
  me,
  clientId,
  scopes,
  onNavigate,
}: {
  client: CloudWebClient;
  me: CloudWebMe | null;
  clientId: string | null;
  scopes: string[];
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [appInfo, setAppInfo] = useState<CloudOAuthPublicClient | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!me || !clientId) return;
    let cancelled = false;
    client
      .getOAuthPublicClient(clientId)
      .then((data) => {
        if (!cancelled) setAppInfo(data);
      })
      .catch(() => {
        if (!cancelled) setAppInfo({});
      });
    return () => {
      cancelled = true;
    };
  }, [client, clientId, me]);

  // Signed out: sign in with the same signed request, and the server resumes the
  // authorization after it (back here, or straight to the app).
  const signInHref = typeof window !== "undefined" ? `/sign-in${window.location.search}` : "/sign-in";

  const respond = async (accept: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const res = await client.respondOAuthConsent(accept);
      const target = res.url ?? res.redirectURI;
      if (target) {
        window.location.assign(target);
        return;
      }
      onNavigate("/");
    } catch (err) {
      setError(
        err instanceof CloudWebApiError
          ? err.message
          : isZh
            ? "授权未能完成，请重试。"
            : "Authorization couldn't finish. Please try again.",
      );
      setBusy(false);
    }
  };

  const appName = appInfo?.client_name || (isZh ? "一个外部 AI 应用" : "An application");
  const scopeMap = isZh ? SCOPE_LABELS_ZH : SCOPE_LABELS_EN;

  return (
    <CloudWebPublicChrome onNavigate={onNavigate} centered>
      <div className="w-full max-w-[460px]">
        <div className="mb-5 text-center">
          <Badge variant="outline">
            <ShieldCheck className="size-3.5" />
            {isZh ? "MCP / OAuth 授权确认" : "MCP & OAuth authorization"}
          </Badge>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-foreground">
            {isZh ? "允许应用接入你的 Offdesk？" : "Connect to your Offdesk workspace?"}
          </h1>
        </div>

        <CardFrame>
          <CardPanel className="space-y-4 p-5">
            {!me ? (
              <div className="space-y-3 text-center">
                <p className="m-0 text-sm text-muted-foreground">
                  {isZh
                    ? "请先登录你的 Offdesk 账号，再确认此次授权请求。"
                    : "Sign in to your Offdesk account first to review and approve this connection."}
                </p>
                <Button variant="primary" fullWidth onClick={() => onNavigate(signInHref)}>
                  {isZh ? "前往登录" : "Sign in to continue"}
                </Button>
              </div>
            ) : (
              <>
                <p className="m-0 text-sm leading-relaxed text-foreground">
                  <span className="font-semibold">{appName}</span>{" "}
                  {isZh ? "请求以 " : "wants to connect as "}
                  <span className="font-semibold">{me.user.email}</span>
                  {isZh ? " 的身份访问你的 Offdesk 工作空间：" : " to your Offdesk workspace:"}
                </p>

                <ul className="m-0 list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
                  <li>{isZh ? "查看、创建与更新任务、文档和评论" : "Read, create, and update tasks, docs, and comments"}</li>
                  <li>{isZh ? "发起「待你处理」提问并汇报工作进展" : "Post updates and send Needs You decision cards"}</li>
                  {scopes
                    .filter((s) => scopeMap[s])
                    .map((s) => (
                      <li key={s}>{scopeMap[s]}</li>
                    ))}
                </ul>

                {appInfo?.client_uri && (
                  <p className="m-0 truncate font-mono text-xs text-muted-foreground">
                    {appInfo.client_uri}
                  </p>
                )}

                {error && (
                  <Alert variant="error">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                <div className="flex gap-2 pt-1">
                  <Button variant="primary" className="flex-1" disabled={busy} onClick={() => void respond(true)}>
                    {busy ? (isZh ? "授权中…" : "Authorizing…") : isZh ? "允许连接" : "Allow access"}
                  </Button>
                  <Button variant="outline" className="flex-1" disabled={busy} onClick={() => void respond(false)}>
                    {isZh ? "拒绝" : "Deny"}
                  </Button>
                </div>
              </>
            )}
          </CardPanel>
        </CardFrame>
      </div>
    </CloudWebPublicChrome>
  );
}

export function CloudWebTeamInviteView({
  client,
  me,
  inviteId,
  onNavigate,
  onAccepted,
  onSignOut,
}: {
  client: CloudWebClient;
  me: CloudWebMe | null;
  inviteId: string;
  onNavigate: (path: string) => void;
  onAccepted: () => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [invitation, setInvitation] = useState<CloudTeamInvitation | null>(null);
  const [loading, setLoading] = useState(Boolean(me));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loginHref = `/sign-in?next=${encodeURIComponent(`/invite/${inviteId}`)}`;

  useEffect(() => {
    if (!me) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    client
      .getTeamInvitation(inviteId)
      .then((data) => {
        if (!cancelled) {
          setInvitation(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof CloudWebApiError
              ? err.message
              : isZh
                ? "邀请链接无效或已过期。"
                : "This invitation link is invalid or has expired.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [client, inviteId, isZh, me]);

  const handleAccept = async () => {
    setBusy(true);
    setError(null);
    try {
      await client.acceptTeamInvitation(inviteId);
      await onAccepted();
      onNavigate("/");
    } catch (err) {
      setError(
        err instanceof CloudWebApiError
          ? err.message
          : isZh
            ? "接受邀请失败，请重试。"
            : "Couldn't accept invitation. Please try again.",
      );
      setBusy(false);
    }
  };

  const handleDecline = async () => {
    setBusy(true);
    try {
      await client.rejectTeamInvitation(inviteId).catch(() => undefined);
      onNavigate("/");
    } finally {
      setBusy(false);
    }
  };

  return (
    <CloudWebPublicChrome onNavigate={onNavigate} centered>
      <div className="w-full max-w-[440px]">
        <div className="mb-5 text-center">
          <Badge variant="outline">
            <Users className="size-3.5" />
            {isZh ? "空间协作邀请" : "Workspace invitation"}
          </Badge>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-foreground">
            {isZh ? "加入 Offdesk 团队空间" : "Join an Offdesk Space"}
          </h1>
        </div>

        <CardFrame>
          <CardPanel className="space-y-4 p-5">
            {!me ? (
              <div className="space-y-3 text-center">
                <p className="m-0 text-sm text-muted-foreground">
                  {isZh
                    ? "登录或注册账号后即可接受这份团队邀请（受邀成员无需额外内测邀请码）。"
                    : "Sign in or create an account to accept this team invitation."}
                </p>
                <Button variant="primary" fullWidth onClick={() => onNavigate(loginHref)}>
                  {isZh ? "登录以接受邀请" : "Sign in to accept"}
                </Button>
              </div>
            ) : loading ? (
              <div className="space-y-2.5">
                <Skeleton className="h-5 w-3/4" />
                <Skeleton className="h-9 w-full" />
              </div>
            ) : error ? (
              <div className="space-y-3">
                <Alert variant="error">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
                <p className="m-0 text-xs text-muted-foreground">
                  {isZh
                    ? `当前登录邮箱为 ${me.user.email}。如果这份邀请发给了你的另一个邮箱，请切换账号后再试。`
                    : `Signed in as ${me.user.email}. If this invite was sent to another address, switch accounts first.`}
                </p>
                <Button
                  variant="outline"
                  fullWidth
                  onClick={async () => {
                    await onSignOut();
                    onNavigate(loginHref);
                  }}
                >
                  {isZh ? "切换其他账号" : "Use a different account"}
                </Button>
              </div>
            ) : invitation ? (
              <div className="space-y-4">
                <p className="m-0 text-sm leading-relaxed text-foreground">
                  <span className="font-semibold">{invitation.inviterEmail}</span>{" "}
                  {isZh ? "邀请你加入 " : "invited you to join "}
                  <span className="font-semibold">{invitation.organizationName}</span>
                  {isZh ? " 共同协作。" : "."}
                </p>
                <div className="flex gap-2">
                  <Button variant="primary" className="flex-1" disabled={busy} onClick={() => void handleAccept()}>
                    {busy ? (isZh ? "加入中…" : "Joining…") : isZh ? "接受邀请" : "Accept invite"}
                  </Button>
                  <Button variant="outline" className="flex-1" disabled={busy} onClick={() => void handleDecline()}>
                    {isZh ? "暂不加入" : "Decline"}
                  </Button>
                </div>
              </div>
            ) : null}
          </CardPanel>
        </CardFrame>
      </div>
    </CloudWebPublicChrome>
  );
}

export function CloudWebForgotPasswordView({
  client,
  onNavigate,
}: {
  client: CloudWebClient;
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes("@")) {
      setError(isZh ? "请输入有效的邮箱地址。" : "Please enter a valid email address.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await client.requestPasswordReset({ email: trimmed, redirectTo: "/reset-password" });
      setSentTo(trimmed);
    } catch (err) {
      setError(
        err instanceof CloudWebApiError
          ? err.message
          : isZh
            ? "发送重置邮件失败，请稍后再试。"
            : "Couldn't send reset link. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <CloudWebPublicChrome onNavigate={onNavigate} centered>
      <div className="w-full max-w-[420px]">
        <CardFrame>
          <CardFrameHeader>
            <CardFrameTitle>
              {sentTo
                ? isZh
                  ? "请查收重置邮件"
                  : "Check your inbox"
                : isZh
                  ? "重置登录密码"
                  : "Reset your password"}
            </CardFrameTitle>
            <CardFrameDescription>
              {sentTo
                ? isZh
                  ? `如果 ${sentTo} 对应已注册账号，我们已将密码重置链接发送至该邮箱。`
                  : `If ${sentTo} has an Offdesk account, a password reset link is on its way.`
                : isZh
                  ? "输入你的注册邮箱，我们会发送一封一次性密码重置链接。"
                  : "Enter your email address and we'll send you a one-time reset link."}
            </CardFrameDescription>
          </CardFrameHeader>
          <CardPanel className="space-y-4 p-5">
            {sentTo ? (
              <div className="space-y-3">
                <Alert variant="success">
                  <CheckCircle2 className="size-4" />
                  <AlertDescription>{isZh ? "邮件已发送" : "Reset email sent"}</AlertDescription>
                </Alert>
                <Button variant="outline" fullWidth onClick={() => onNavigate("/sign-in")}>
                  {isZh ? "返回登录" : "Back to sign in"}
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3.5">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    {isZh ? "邮箱" : "Email"}
                  </label>
                  <Input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@company.com"
                    autoComplete="email"
                  />
                </div>
                {error && (
                  <Alert variant="error">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
                <Button type="submit" variant="primary" fullWidth disabled={busy}>
                  <Mail className="size-4" />
                  {busy ? (isZh ? "发送中…" : "Sending…") : isZh ? "发送重置链接" : "Send reset link"}
                </Button>
                <Button variant="ghost" size="sm" fullWidth onClick={() => onNavigate("/sign-in")}>
                  {isZh ? "返回登录" : "Back to sign in"}
                </Button>
              </form>
            )}
          </CardPanel>
        </CardFrame>
      </div>
    </CloudWebPublicChrome>
  );
}

export function CloudWebResetPasswordView({
  client,
  token,
  urlError,
  onNavigate,
}: {
  client: CloudWebClient;
  token: string | null;
  urlError: string | null;
  onNavigate: (path: string) => void;
}) {
  const { locale } = useI18n();
  const isZh = locale === "zh-CN";
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const expired = !token || Boolean(urlError);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (password.length < 8) {
      setError(isZh ? "新密码至少需要 8 位字符。" : "Password must be at least 8 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await client.resetPassword({ token, newPassword: password });
      setDone(true);
    } catch (err) {
      setError(
        err instanceof CloudWebApiError
          ? err.message
          : isZh
            ? "重置密码失败，链接可能已过期。"
            : "Couldn't reset password. The link may have expired.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <CloudWebPublicChrome onNavigate={onNavigate} centered>
      <div className="w-full max-w-[420px]">
        <CardFrame>
          <CardFrameHeader>
            <CardFrameTitle>
              {expired
                ? isZh
                  ? "重置链接已失效"
                  : "Reset link expired"
                : done
                  ? isZh
                    ? "密码已更新"
                    : "Password updated"
                  : isZh
                    ? "设置新密码"
                    : "Choose a new password"}
            </CardFrameTitle>
            <CardFrameDescription>
              {expired
                ? isZh
                  ? "该重置链接已过期或已被使用，请重新获取一封。"
                  : "This link has expired or was already used. Request a fresh one."
                : done
                  ? isZh
                    ? "你现在可以用新密码登录 Offdesk Cloud 了。"
                    : "You can now sign in with your new password."
                  : isZh
                    ? "输入至少 8 位的新密码。"
                    : "Enter a new password of at least 8 characters."}
            </CardFrameDescription>
          </CardFrameHeader>
          <CardPanel className="space-y-4 p-5">
            {expired ? (
              <Button variant="primary" fullWidth onClick={() => onNavigate("/forgot-password")}>
                {isZh ? "重新发送重置链接" : "Send a new reset link"}
              </Button>
            ) : done ? (
              <div className="space-y-3">
                <Alert variant="success">
                  <StatusDot tone="ok" size="xs" />
                  <AlertDescription>{isZh ? "新密码已生效" : "Your password has been changed."}</AlertDescription>
                </Alert>
                <Button variant="primary" fullWidth onClick={() => onNavigate("/sign-in")}>
                  {isZh ? "前往登录" : "Sign in"}
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-3.5">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-foreground">
                    {isZh ? "新密码" : "New password"}
                  </label>
                  <Input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={isZh ? "至少 8 位字符" : "At least 8 characters"}
                    autoComplete="new-password"
                  />
                </div>
                {error && (
                  <Alert variant="error">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
                <Button type="submit" variant="primary" fullWidth disabled={busy}>
                  <KeyRound className="size-4" />
                  {busy ? (isZh ? "保存中…" : "Saving…") : isZh ? "更新密码" : "Update password"}
                </Button>
              </form>
            )}
          </CardPanel>
        </CardFrame>
      </div>
    </CloudWebPublicChrome>
  );
}
